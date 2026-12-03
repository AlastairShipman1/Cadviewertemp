// Builds a shell/beam finite element model from axis-aligned parts and solves it.
// Boards become MITC4 shells on their mid-planes; slender parts become beams.
// Parts are joined by penalty "tie" constraints wherever their faces/edges touch.
import { shellRectLocal, shellRectStress, beamLocal, beamStress, rectSection, roundSection, toGlobal, vecToLocal } from './elements.js';
import { ndOrder, BlockLDL } from './sparse.js';

const TOL = 0.6;
const AX = ['x', 'y', 'z'];
const others = n => [0, 1, 2].filter(i => i !== n);
const ovl = (a0, a1, b0, b1) => Math.min(a1, b1) - Math.max(a0, b0);

function uniqSorted(vals, lo, hi, mergeTol = 1.0) {
  const v = vals.filter(x => x >= lo - 1e-6 && x <= hi + 1e-6).map(x => Math.min(hi, Math.max(lo, x)));
  v.push(lo, hi);
  v.sort((a, b) => a - b);
  const out = [];
  for (const x of v) {
    if (!out.length || x - out[out.length - 1] > mergeTol) out.push(x);
    else if (x === hi) out[out.length - 1] = hi; // keep the true end
  }
  if (out[0] !== lo) out[0] = lo;
  return out;
}
function subdivide(lines, h) {
  const out = [lines[0]];
  for (let i = 1; i < lines.length; i++) {
    const a = lines[i - 1], b = lines[i], n = Math.max(1, Math.ceil((b - a) / h - 1e-6));
    for (let k = 1; k <= n; k++) out.push(a + (b - a) * k / n);
  }
  return out;
}
function locate(grid, x) { // returns [i, w] with x between grid[i], grid[i+1]
  if (x < grid[0] - TOL || x > grid[grid.length - 1] + TOL) return null;
  let i = 0;
  while (i < grid.length - 2 && grid[i + 1] < x) i++;
  const span = grid[i + 1] - grid[i];
  const w = span > 0 ? Math.min(1, Math.max(0, (x - grid[i]) / span)) : 0;
  return [i, w];
}
function insideCut(c, p) {
  if (c.kind === 'cyl') {
    const a = c.axis, [u, v] = others(a);
    if (p[a] < c.min[a] - 1e-6 || p[a] > c.max[a] + 1e-6) return false;
    const cu = (c.min[u] + c.max[u]) / 2, cv = (c.min[v] + c.max[v]) / 2;
    const r = Math.min(c.max[u] - c.min[u], c.max[v] - c.min[v]) / 2;
    return (p[u] - cu) ** 2 + (p[v] - cv) ** 2 < r * r;
  }
  for (let i = 0; i < 3; i++) if (p[i] < c.min[i] - 1e-6 || p[i] > c.max[i] + 1e-6) return false;
  return true;
}

/**
 * input: { parts:[{id,name,kind,axis,min,max,mat}], cuts:[{kind,axis,min,max}],
 *          masses:[{id,name,min,max,mass}], pointLoads:[{pos,F,partId}], supports:[{pos,partId,type}],
 *          options:{h,selfWeight,floor,floorZ,joints,g} }
 */
export function analyze(input, onProgress = () => {}) {
  const t0 = Date.now();
  const opt = Object.assign({ h: 75, selfWeight: true, floor: true, floorZ: 0, joints: 'rigid', g: 9.81 }, input.options || {});
  const warnings = [];
  const members = [];
  const byId = new Map();

  // ---------- classify ----------
  for (const part of input.parts) {
    const s = [0, 1, 2].map(i => part.max[i] - part.min[i]);
    let m;
    if (part.kind === 'cyl') {
      const l = part.axis, c = others(l), d = Math.min(s[c[0]], s[c[1]]);
      if (s[l] < 2 * d) { warnings.push(`${part.name}: too stubby to model, skipped`); continue; }
      m = { type: 'beam', l, c, sec: roundSection(d) };
    } else {
      const ord = [0, 1, 2].sort((a, b) => s[a] - s[b]);
      if (s[ord[0]] < 0.5) { warnings.push(`${part.name}: zero thickness, skipped`); continue; }
      if (s[ord[1]] <= 3 * s[ord[0]] && s[ord[2]] >= 4 * s[ord[1]]) {
        const l = ord[2], c = others(l);
        m = { type: 'beam', l, c, sec: rectSection(s[c[0]], s[c[1]]) };
      } else {
        const n = ord[0];
        m = { type: 'plate', n, pq: others(n), t: s[n] };
      }
    }
    m.part = part;
    m.idx = members.length;
    m.min = part.min.slice();
    m.max = part.max.slice();
    m.ext = { lo: part.min.slice(), hi: part.max.slice() };
    if (m.type === 'plate') m.mid = (m.min[m.n] + m.max[m.n]) / 2;
    else m.cc = m.c.map(i => (m.min[i] + m.max[i]) / 2);
    m.lines = [[], [], []];
    members.push(m);
    byId.set(part.id, m);
  }
  const plates = members.filter(m => m.type === 'plate');

  // ---------- joints ----------
  const joints = []; // {S, P, type, axis, side}
  for (const S of members) {
    const inplane = S.type === 'plate' ? S.pq : [S.l];
    for (const e of inplane) for (const side of ['lo', 'hi']) {
      const X = side === 'lo' ? S.min[e] : S.max[e];
      let best = null, bestD = Infinity;
      for (const P of members) {
        if (P === S || X < P.min[e] - TOL || X > P.max[e] + TOL) continue;
        if (S.type === 'plate') {
          const o = S.pq.find(i => i !== e);
          if (P.type === 'plate' && P.n === e) {
            // T-joint: S's mid-plane must pass through P, edges overlap along o
            if (S.mid < P.min[S.n] - TOL || S.mid > P.max[S.n] + TOL) continue;
            if (ovl(S.min[o], S.max[o], P.min[o], P.max[o]) <= TOL) continue;
            const d = Math.abs(P.mid - X);
            if (d < bestD) { bestD = d; best = { P, type: 'T', target: P.mid }; }
          } else if (P.type === 'plate' && P.n === S.n) {
            // coplanar butt joint: P's edge face coincides with X
            const pe = Math.abs(P.min[e] - X) <= TOL ? P.min[e] : Math.abs(P.max[e] - X) <= TOL ? P.max[e] : null;
            if (pe === null || ovl(S.min[o], S.max[o], P.min[o], P.max[o]) <= TOL) continue;
            if (ovl(S.min[S.n], S.max[S.n], P.min[S.n], P.max[S.n]) <= TOL) continue;
            if (S.idx > P.idx && joints.some(j => j.S === P && j.P === S)) continue;
            if (!best) { best = { P, type: 'E', target: X }; bestD = 1e9; }
          } else if (P.type === 'beam' && P.l === o) {
            // board edge against a beam running along the edge
            if (S.mid < P.min[S.n] - TOL || S.mid > P.max[S.n] + TOL) continue;
            const ce = P.cc[P.c.indexOf(e)];
            const d = Math.abs(ce - X);
            if (d < bestD) { bestD = d; best = { P, type: 'T', target: ce }; }
          }
        } else if (P.type === 'plate' && P.n === e) {
          // beam end into a board
          const [c0, c1] = S.c;
          if (S.cc[0] < P.min[c0] - TOL || S.cc[0] > P.max[c0] + TOL) continue;
          if (S.cc[1] < P.min[c1] - TOL || S.cc[1] > P.max[c1] + TOL) continue;
          const d = Math.abs(P.mid - X);
          if (d < bestD) { bestD = d; best = { P, type: 'T', target: P.mid }; }
        }
      }
      if (best) {
        if (best.type === 'T') S.ext[side][e] = best.target;
        joints.push({ S, P: best.P, type: best.type, axis: e, side });
      }
    }
  }
  // face-to-face laminations
  for (let i = 0; i < members.length; i++) for (let j = i + 1; j < members.length; j++) {
    const A = members[i], B = members[j];
    for (let k = 0; k < 3; k++) {
      const touch = Math.abs(A.max[k] - B.min[k]) <= TOL || Math.abs(B.max[k] - A.min[k]) <= TOL;
      if (!touch) continue;
      const [u, v] = others(k);
      if (ovl(A.min[u], A.max[u], B.min[u], B.max[u]) <= TOL || ovl(A.min[v], A.max[v], B.min[v], B.max[v]) <= TOL) continue;
      const Ap = A.type === 'plate' && A.n === k, Bp = B.type === 'plate' && B.n === k;
      // master must be a plate lying in the contact plane
      let S = null, P = null;
      if (Ap && Bp) { const aA = (A.max[u] - A.min[u]) * (A.max[v] - A.min[v]), aB = (B.max[u] - B.min[u]) * (B.max[v] - B.min[v]); [S, P] = aA <= aB ? [A, B] : [B, A]; }
      else if (Ap && B.type === 'beam' && B.l !== k) { S = B; P = A; }
      else if (Bp && A.type === 'beam' && A.l !== k) { S = A; P = B; }
      if (!S) continue;
      if (joints.some(jt => (jt.S === S && jt.P === P) || (jt.S === P && jt.P === S))) continue;
      joints.push({ S, P, type: 'L', axis: k, rect: [u, v, Math.max(A.min[u], B.min[u]), Math.min(A.max[u], B.max[u]), Math.max(A.min[v], B.min[v]), Math.min(A.max[v], B.max[v])] });
    }
  }

  // ---------- grid lines ----------
  const addLine = (m, axis, val) => { m.lines[axis].push(val); };
  for (const m of members) {
    for (let i = 0; i < 3; i++) { addLine(m, i, m.min[i]); addLine(m, i, m.max[i]); }
  }
  for (const j of joints) {
    const { S, P } = j;
    if (j.type === 'T' && S.type === 'plate' && P.type === 'plate') {
      addLine(P, S.n, S.mid);
      const o = S.pq.find(i => i !== j.axis);
      addLine(P, o, S.min[o]); addLine(P, o, S.max[o]);
      addLine(S, o, P.min[o]); addLine(S, o, P.max[o]);
    } else if (j.type === 'T' && S.type === 'beam' && P.type === 'plate') {
      S.c.forEach((c, k) => addLine(P, c, S.cc[k]));
    } else if (j.type === 'T' && S.type === 'plate' && P.type === 'beam') {
      const o = P.l; addLine(P, o, S.min[o]); addLine(P, o, S.max[o]);
    } else if (j.type === 'E') {
      const o = S.pq.find(i => i !== j.axis);
      addLine(P, o, S.min[o]); addLine(P, o, S.max[o]);
      addLine(S, o, P.min[o]); addLine(S, o, P.max[o]);
    } else if (j.type === 'L') {
      const [u, v, u0, u1, v0, v1] = j.rect;
      for (const m of [S, P]) { addLine(m, u, u0); addLine(m, u, u1); addLine(m, v, v0); addLine(m, v, v1); }
      if (S.type === 'beam') { const k = S.c.indexOf(u) >= 0 ? u : v; addLine(P, k, S.cc[S.c.indexOf(k)]); }
    }
  }
  const pointsOn = [];
  for (const L of input.pointLoads || []) pointsOn.push(L);
  for (const s of input.supports || []) pointsOn.push(s);
  for (const L of pointsOn) {
    const m = byId.get(L.partId);
    if (m) for (let i = 0; i < 3; i++) addLine(m, i, L.pos[i]);
  }
  for (const ms of input.masses || []) {
    for (const m of members) {
      if (Math.abs(m.max[2] - ms.min[2]) > 2) continue;
      for (let i = 0; i < 2; i++) { addLine(m, i, ms.min[i]); addLine(m, i, ms.max[i]); }
    }
  }

  // ---------- nodes and elements ----------
  const pos = [];       // xyz per node
  const nodePart = [];  // member index per node
  const newNode = (p, m) => { pos.push(p[0], p[1], p[2]); nodePart.push(m.idx); return nodePart.length - 1; };
  const shells = [], beams = [];
  const cuts = input.cuts || [];
  const kcache = new Map();
  for (const m of members) {
    const mat = m.part.mat;
    if (m.type === 'plate') {
      const [p, q] = m.pq;
      m.grid = {};
      for (const a of [p, q]) m.grid[a] = subdivide(uniqSorted(m.lines[a], m.ext.lo[a], m.ext.hi[a]), opt.h);
      const gp = m.grid[p], gq = m.grid[q];
      m.nodes = gp.map(() => new Int32Array(gq.length).fill(-1));
      m.alive = gp.map(() => new Uint8Array(gq.length));
      const myCuts = cuts.filter(c => [0, 1, 2].every(i => c.max[i] > m.min[i] - TOL && c.min[i] < m.max[i] + TOL));
      const node = (i, j) => {
        if (m.nodes[i][j] < 0) { const x = [0, 0, 0]; x[m.n] = m.mid; x[p] = gp[i]; x[q] = gq[j]; m.nodes[i][j] = newNode(x, m); }
        return m.nodes[i][j];
      };
      const R = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
      R[0][p] = 1; R[1][q] = 1;
      const e3 = [R[0][1] * R[1][2] - R[0][2] * R[1][1], R[0][2] * R[1][0] - R[0][0] * R[1][2], R[0][0] * R[1][1] - R[0][1] * R[1][0]];
      R[2] = e3;
      for (let i = 0; i < gp.length - 1; i++) for (let j = 0; j < gq.length - 1; j++) {
        const c = [0, 0, 0]; c[m.n] = m.mid; c[p] = (gp[i] + gp[i + 1]) / 2; c[q] = (gq[j] + gq[j + 1]) / 2;
        // only keep cells within the real board or its joint extensions
        if (myCuts.some(ct => insideCut(ct, c))) continue;
        const a = (gp[i + 1] - gp[i]) / 2, b = (gq[j + 1] - gq[j]) / 2;
        const key = `${m.n}|${a.toFixed(3)}|${b.toFixed(3)}|${m.t}|${mat.E}|${mat.nu}`;
        let K = kcache.get(key);
        if (!K) { K = toGlobal(shellRectLocal(a, b, m.t, mat.E, mat.nu), R); kcache.set(key, K); }
        const ns = [node(i, j), node(i + 1, j), node(i + 1, j + 1), node(i, j + 1)];
        m.alive[i][j] = 1;
        shells.push({ m, nodes: ns, K, a, b, R, area: 4 * a * b, cell: [i, j] });
      }
    } else {
      const l = m.l;
      m.grid = subdivide(uniqSorted(m.lines[l], m.ext.lo[l], m.ext.hi[l]), opt.h);
      m.nodes = m.grid.map(v => { const x = [0, 0, 0]; x[l] = v; x[m.c[0]] = m.cc[0]; x[m.c[1]] = m.cc[1]; return newNode(x, m); });
      const R = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
      R[0][l] = 1; R[1][m.c[0]] = 1;
      R[2] = [R[0][1] * R[1][2] - R[0][2] * R[1][1], R[0][2] * R[1][0] - R[0][0] * R[1][2], R[0][0] * R[1][1] - R[0][1] * R[1][0]];
      const G = mat.E / (2 * (1 + mat.nu));
      for (let i = 0; i < m.grid.length - 1; i++) {
        const L = m.grid[i + 1] - m.grid[i];
        if (L <= 1e-6) continue;
        const K = toGlobal(beamLocal(L, mat.E, G, m.sec.A, m.sec.Iy, m.sec.Iz, m.sec.J), R);
        beams.push({ m, nodes: [m.nodes[i], m.nodes[i + 1]], K, L, R, G });
      }
    }
  }
  const nN = nodePart.length;
  const hasEl = new Uint8Array(nN);
  for (const e of shells) for (const n of e.nodes) hasEl[n] = 1;
  for (const e of beams) for (const n of e.nodes) hasEl[n] = 1;
  const P3 = n => [pos[3 * n], pos[3 * n + 1], pos[3 * n + 2]];

  // interpolation of a point on a member's reference surface/line: [{node,w}] or null
  function interp(m, x) {
    if (m.type === 'plate') {
      const [p, q] = m.pq;
      const a = locate(m.grid[p], x[p]), b = locate(m.grid[q], x[q]);
      if (!a || !b) return null;
      const [i, wu] = a, [j, wv] = b;
      const out = [];
      const add = (ii, jj, w) => { if (w > 1e-9) out.push({ node: m.nodes[ii][jj], w }); };
      add(i, j, (1 - wu) * (1 - wv)); add(i + 1, j, wu * (1 - wv)); add(i + 1, j + 1, wu * wv); add(i, j + 1, (1 - wu) * wv);
      if (out.some(o => o.node < 0 || !hasEl[o.node])) return null;
      return out;
    }
    const a = locate(m.grid, x[m.l]);
    if (!a) return null;
    const [i, w] = a;
    const out = [];
    if (1 - w > 1e-9) out.push({ node: m.nodes[i], w: 1 - w });
    if (w > 1e-9) out.push({ node: m.nodes[i + 1], w });
    return out;
  }
  function refPoint(m, x) { // project onto reference surface / axis
    const y = x.slice();
    if (m.type === 'plate') y[m.n] = m.mid;
    else { y[m.c[0]] = m.cc[0]; y[m.c[1]] = m.cc[1]; }
    return y;
  }

  // ---------- ties ----------
  const ties = []; // {s, masters, r, rot}
  function tie(s, m, rot) {
    if (s < 0 || !hasEl[s]) return;
    const x = P3(s);
    const y = refPoint(m, x);
    const ms = interp(m, y);
    if (!ms || !ms.length) return;
    ties.push({ s, ms, r: [x[0] - y[0], x[1] - y[1], x[2] - y[2]], rot });
  }
  const rigid = opt.joints !== 'pinned';
  for (const j of joints) {
    const { S, P } = j;
    if (j.type === 'T' || j.type === 'E') {
      if (S.type === 'plate') {
        const e = j.axis, o = S.pq.find(i => i !== e);
        const ge = S.grid[e], gi = j.side === 'lo' ? 0 : ge.length - 1;
        const oIsP = S.pq[0] === o;
        const go = S.grid[o];
        for (let k = 0; k < go.length; k++) {
          const n = oIsP ? S.nodes[k][gi] : S.nodes[gi][k];
          if (j.type === 'E') {
            // tie to P's nearest edge line
            const x = P3(n);
            const y = x.slice();
            y[P.n] = P.mid;
            y[e] = Math.abs(P.min[e] - x[e]) < Math.abs(P.max[e] - x[e]) ? P.min[e] : P.max[e];
            const ms = interp(P, y);
            if (ms && hasEl[n]) ties.push({ s: n, ms, r: [x[0] - y[0], x[1] - y[1], x[2] - y[2]], rot: rigid });
          } else tie(n, P, rigid);
        }
      } else {
        const n = S.nodes[j.side === 'lo' ? 0 : S.nodes.length - 1];
        tie(n, P, rigid);
      }
    } else if (j.type === 'L') {
      const [u, v, u0, u1, v0, v1] = j.rect;
      const inRect = x => x[u] >= u0 - TOL && x[u] <= u1 + TOL && x[v] >= v0 - TOL && x[v] <= v1 + TOL;
      const list = S.type === 'plate' ? S.nodes.flatMap(r => Array.from(r)) : S.nodes;
      for (const n of list) if (n >= 0 && inRect(P3(n))) tie(n, P, true);
    }
  }

  // ---------- supports ----------
  const fixed = new Uint8Array(nN * 6);
  const supported = new Uint8Array(nN);
  const fixNode = (n, all) => { if (n < 0 || !hasEl[n]) return; for (let k = 0; k < (all ? 6 : 3); k++) fixed[6 * n + k] = 1; supported[n] = 1; };
  if (opt.floor) {
    for (const m of members) {
      if (m.min[2] > opt.floorZ + TOL) continue;
      if (m.type === 'plate') {
        const [p, q] = m.pq;
        if (m.n === 2) { for (const r of m.nodes) for (const n of r) fixNode(n, false); }
        else { const zi = 0; for (let i = 0; i < m.grid[p].length; i++) fixNode(m.nodes[i][zi], false); }
      } else if (m.l === 2) fixNode(m.nodes[0], false);
      else for (const n of m.nodes) fixNode(n, false);
    }
  }
  for (const s of input.supports || []) {
    const m = byId.get(s.partId) || nearestMember(s.pos);
    if (!m) { warnings.push('A support is not on a structural part, ignored'); continue; }
    fixNode(nearestNode(m, s.pos), s.type === 'fix');
  }
  function nearestMember(x) {
    let best = null, bd = Infinity;
    for (const m of members) {
      let d = 0;
      for (let i = 0; i < 3; i++) d += Math.max(0, m.min[i] - x[i], x[i] - m.max[i]) ** 2;
      if (d < bd) { bd = d; best = m; }
    }
    return bd < 25 ? best : null;
  }
  function nearestNode(m, x) {
    let best = -1, bd = Infinity;
    for (let n = 0; n < nN; n++) {
      if (nodePart[n] !== m.idx || !hasEl[n]) continue;
      const d = (pos[3 * n] - x[0]) ** 2 + (pos[3 * n + 1] - x[1]) ** 2 + (pos[3 * n + 2] - x[2]) ** 2;
      if (d < bd) { bd = d; best = n; }
    }
    return best;
  }

  // ---------- loads ----------
  const F = new Float64Array(nN * 6);
  let totalLoad = 0;
  const gN = opt.g; // N per kg
  if (opt.selfWeight) {
    for (const e of shells) {
      const w = e.m.part.mat.rho * 1e-9 * e.m.t * e.area * gN;
      for (const n of e.nodes) F[6 * n + 2] -= w / 4;
      totalLoad += w;
    }
    for (const e of beams) {
      const w = e.m.part.mat.rho * 1e-9 * e.m.sec.A * e.L * gN;
      for (const n of e.nodes) F[6 * n + 2] -= w / 2;
      totalLoad += w;
    }
  }
  // masses: highest first, pass weight down to whatever they rest on
  const masses = (input.masses || []).map(m => ({ ...m, load: m.mass || 0 })).sort((a, b) => b.min[2] - a.min[2]);
  const loadReport = [];
  for (const ms of masses) {
    if (ms.load <= 0) continue;
    const below = [];
    for (const m of members) {
      if (Math.abs(m.max[2] - ms.min[2]) > 2) continue;
      const a = Math.max(0, ovl(ms.min[0], ms.max[0], m.min[0], m.max[0])) * Math.max(0, ovl(ms.min[1], ms.max[1], m.min[1], m.max[1]));
      if (a > 0) below.push({ m, a });
    }
    const belowMass = [];
    for (const o of masses) {
      if (o === ms || Math.abs(o.max[2] - ms.min[2]) > 2) continue;
      const a = Math.max(0, ovl(ms.min[0], ms.max[0], o.min[0], o.max[0])) * Math.max(0, ovl(ms.min[1], ms.max[1], o.min[1], o.max[1]));
      if (a > 0) belowMass.push({ o, a });
    }
    const tot = below.reduce((s, b) => s + b.a, 0) + belowMass.reduce((s, b) => s + b.a, 0);
    if (!tot) { warnings.push(`${ms.name}: not resting on anything, its ${ms.load.toFixed(1)} kg is ignored`); continue; }
    for (const b of belowMass) b.o.load += ms.load * b.a / tot;
    for (const b of below) {
      const W = ms.load * gN * b.a / tot;
      applyPatch(b.m, [Math.max(ms.min[0], b.m.min[0]), Math.min(ms.max[0], b.m.max[0]), Math.max(ms.min[1], b.m.min[1]), Math.min(ms.max[1], b.m.max[1])], W);
      totalLoad += W;
      loadReport.push({ from: ms.name, to: b.m.part.name, N: W });
    }
  }
  function applyPatch(m, rect, W) {
    const [x0, x1, y0, y1] = rect;
    if (m.type === 'plate' && m.n === 2) {
      const gx = m.grid[0], gy = m.grid[1];
      let shares = [], tot = 0;
      for (let i = 0; i < gx.length - 1; i++) for (let j = 0; j < gy.length - 1; j++) {
        if (!m.alive[i][j]) continue;
        const a = Math.max(0, ovl(gx[i], gx[i + 1], x0, x1)) * Math.max(0, ovl(gy[j], gy[j + 1], y0, y1));
        if (a > 1e-9) { shares.push([i, j, a]); tot += a; }
      }
      if (!tot) { const n = nearestNode(m, [(x0 + x1) / 2, (y0 + y1) / 2, m.mid]); if (n >= 0) F[6 * n + 2] -= W; return; }
      for (const [i, j, a] of shares) {
        const f = W * a / tot / 4;
        for (const n of [m.nodes[i][j], m.nodes[i + 1][j], m.nodes[i + 1][j + 1], m.nodes[i][j + 1]]) F[6 * n + 2] -= f;
      }
    } else {
      // vertical board edge or beam: spread over its top nodes inside the footprint
      const ns = [];
      for (let n = 0; n < nN; n++) {
        if (nodePart[n] !== m.idx || !hasEl[n]) continue;
        const x = P3(n);
        if (x[0] >= x0 - TOL && x[0] <= x1 + TOL && x[1] >= y0 - TOL && x[1] <= y1 + TOL) ns.push(n);
      }
      let zt = -Infinity;
      for (const n of ns) zt = Math.max(zt, pos[3 * n + 2]);
      const top = ns.filter(n => pos[3 * n + 2] >= zt - TOL);
      if (!top.length) { const n = nearestNode(m, [(x0 + x1) / 2, (y0 + y1) / 2, m.max[2]]); if (n >= 0) F[6 * n + 2] -= W; return; }
      for (const n of top) F[6 * n + 2] -= W / top.length;
    }
  }
  for (const L of input.pointLoads || []) {
    const m = byId.get(L.partId) || nearestMember(L.pos);
    if (!m) { warnings.push('A point load is not on a structural part, ignored'); continue; }
    const n = nearestNode(m, L.pos);
    if (n < 0) continue;
    for (let k = 0; k < 3; k++) F[6 * n + k] += L.F[k];
    totalLoad += Math.hypot(...L.F);
  }
  onProgress(0.05, 'Model built');

  // ---------- connectivity ----------
  const parent = new Int32Array(nN).map((_, i) => i);
  const find = x => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  const union = (a, b) => { a = find(a); b = find(b); if (a !== b) parent[a] = b; };
  for (const e of shells) for (let k = 1; k < 4; k++) union(e.nodes[0], e.nodes[k]);
  for (const e of beams) union(e.nodes[0], e.nodes[1]);
  for (const t of ties) for (const mm of t.ms) union(t.s, mm.node);
  const compSupported = new Set();
  for (let n = 0; n < nN; n++) if (supported[n]) compSupported.add(find(n));
  const active = new Uint8Array(nN);
  const floating = new Set();
  for (let n = 0; n < nN; n++) {
    if (!hasEl[n]) continue;
    if (compSupported.has(find(n))) active[n] = 1;
    else floating.add(nodePart[n]);
  }
  for (const mi of floating) warnings.push(`${members[mi].part.name}: not connected to anything supported, left out`);
  for (let n = 0; n < nN; n++) if (!active[n] && (F[6 * n] || F[6 * n + 1] || F[6 * n + 2])) {
    totalLoad -= Math.hypot(F[6 * n], F[6 * n + 1], F[6 * n + 2]);
  }

  // ---------- numbering (nested dissection over nodes) ----------
  const actNodes = [];
  const loc = new Int32Array(nN).fill(-1);
  for (let n = 0; n < nN; n++) if (active[n]) { loc[n] = actNodes.length; actNodes.push(n); }
  const nA = actNodes.length;
  if (nA === 0) return { ok: false, error: 'Nothing to analyse: no supported structural parts.', warnings };
  const adjS = Array.from({ length: nA }, () => new Set());
  const link = ns => { for (const a of ns) for (const b of ns) if (a !== b) adjS[loc[a]].add(loc[b]); };
  const elList = [...shells, ...beams].filter(e => e.nodes.every(n => active[n]));
  for (const e of elList) link(e.nodes);
  const liveTies = ties.filter(t => active[t.s]);
  for (const t of liveTies) link([t.s, ...t.ms.map(m => m.node)]);
  const adjL = adjS.map(s => [...s]);
  const xyzL = new Float64Array(3 * nA);
  actNodes.forEach((n, i) => { xyzL[3 * i] = pos[3 * n]; xyzL[3 * i + 1] = pos[3 * n + 1]; xyzL[3 * i + 2] = pos[3 * n + 2]; });
  const order = ndOrder(adjL, xyzL);
  const S = new BlockLDL(adjL, order);
  const nd = S.n;
  onProgress(0.1, `Assembling ${nd} equations`);
  for (const e of elList) {
    const ns = e.nodes.map(n => loc[n]), Ke = e.K, m = ns.length;
    for (let a = 0; a < m; a++) for (let b2 = 0; b2 < m; b2++) {
      const I = ns[a], J = ns[b2], pI = S.pos[I], pJ = S.pos[J];
      if (pI > pJ) continue;
      for (let r = 0; r < 6; r++) {
        const row = Ke[6 * a + r];
        for (let c = (pI === pJ ? r : 0); c < 6; c++) {
          const v = row[6 * b2 + c];
          if (v !== 0) S.add(I, r, J, c, v);
        }
      }
    }
  }
  // penalty stiffness is scaled to the parts each tie joins (keeps thin parts well conditioned)
  const D0 = new Float64Array(6 * nA);
  for (let i = 0; i < nA; i++) for (let k = 0; k < 6; k++) D0[6 * i + k] = S.Ax[S.diagIndex(6 * S.pos[i] + k)];
  const diag = (n, k) => D0[6 * loc[n] + k];
  for (const t of liveTies) {
    const [rx, ry, rz] = t.r;
    const rows = [];
    for (let d = 0; d < 3; d++) {
      const c = [[t.s, d, 1]];
      for (const { node: i, w } of t.ms) {
        c.push([i, d, -w]);
        if (d === 0) { c.push([i, 4, -w * rz]); c.push([i, 5, w * ry]); }
        if (d === 1) { c.push([i, 5, -w * rx]); c.push([i, 3, w * rz]); }
        if (d === 2) { c.push([i, 3, -w * ry]); c.push([i, 4, w * rx]); }
      }
      let mx = diag(t.s, d);
      for (const { node: i } of t.ms) mx = Math.max(mx, diag(i, d));
      rows.push([c, 1e4 * mx]);
    }
    if (t.rot) for (let d = 3; d < 6; d++) {
      const c = [[t.s, d, 1]];
      let mx = diag(t.s, d);
      for (const { node: i, w } of t.ms) { c.push([i, d, -w]); mx = Math.max(mx, diag(i, d)); }
      rows.push([c, 1e4 * mx]);
    }
    for (const [c0, k] of rows) {
      const c = c0.filter(x => Math.abs(x[2]) > 1e-12);
      for (let a = 0; a < c.length; a++) for (let b2 = a; b2 < c.length; b2++) {
        const [na, ra, va] = c[a], [nb, rb, vb] = c[b2];
        const same = na === nb && ra === rb;
        S.add(loc[na], ra, loc[nb], rb, k * va * vb * (same && a !== b2 ? 2 : 1));
      }
    }
  }
  const fixList = [];
  for (let i = 0; i < nA; i++) for (let k = 0; k < 6; k++) if (fixed[6 * actNodes[i] + k]) fixList.push(6 * S.pos[i] + k);
  S.fix(fixList);
  const b = new Float64Array(nd);
  for (let i = 0; i < nA; i++) for (let k = 0; k < 6; k++) if (!fixed[6 * actNodes[i] + k]) b[6 * S.pos[i] + k] = F[6 * actNodes[i] + k];

  onProgress(0.15, `Solving ${nd} equations`);
  const bad = S.factor(f => onProgress(0.15 + 0.8 * f, `Solving ${nd} equations`));
  const x = S.solve(b);
  const U = new Float64Array(nN * 6);
  for (let i = 0; i < nA; i++) for (let k = 0; k < 6; k++) U[6 * actNodes[i] + k] = x[6 * S.pos[i] + k];
  if (bad.length) {
    const ps = new Set();
    for (const d of bad) ps.add(members[nodePart[actNodes[order[Math.floor(d / 6)]]]].part.name);
    warnings.push(`Unstable (a mechanism) near: ${[...ps].slice(0, 6).join(', ')}. Results there are not meaningful; add a support or a joint.`);
  }
  const K = { size: S.nnzL };

  // ---------- results ----------
  const disp = new Float64Array(nN);
  let maxDisp = 0, maxDispNode = -1;
  for (let n = 0; n < nN; n++) {
    if (!active[n]) continue;
    const d = Math.hypot(U[6 * n], U[6 * n + 1], U[6 * n + 2]);
    disp[n] = d;
    if (d > maxDisp) { maxDisp = d; maxDispNode = n; }
  }
  const partRes = {};
  for (const m of members) partRes[m.part.id] = { name: m.part.name, maxDisp: 0, maxStress: 0, sf: Infinity, type: m.type, kdef: m.part.mat.kdef, strength: m.part.mat.strength };
  const outShells = [], outBeams = [];
  for (const e of elList) {
    const dg = new Float64Array(e.nodes.length * 6);
    e.nodes.forEach((n, i) => { for (let k = 0; k < 6; k++) dg[6 * i + k] = U[6 * n + k]; });
    const dl = vecToLocal(dg, e.R);
    const mat = e.m.part.mat;
    const s = e.L ? beamStress(e.L, mat.E, e.G, e.m.sec, dl) : shellRectStress(e.a, e.b, e.m.t, mat.E, mat.nu, dl);
    const pr = partRes[e.m.part.id];
    pr.maxStress = Math.max(pr.maxStress, s.vm);
    for (const n of e.nodes) pr.maxDisp = Math.max(pr.maxDisp, disp[n]);
    (e.L ? outBeams : outShells).push({ part: e.m.part.id, nodes: e.nodes, vm: s.vm });
  }
  for (const id in partRes) { const r = partRes[id]; r.sf = r.maxStress > 0 ? r.strength / r.maxStress : Infinity; r.longTerm = r.maxDisp * (1 + r.kdef); }
  const sumF = [0, 0, 0];
  for (let n = 0; n < nN; n++) if (active[n]) for (let k = 0; k < 3; k++) sumF[k] += F[6 * n + k];
  onProgress(1, 'Done');
  return {
    ok: true, warnings, loadReport,
    pos: Float64Array.from(pos), U, disp, maxDisp, maxDispAt: maxDispNode >= 0 ? P3(maxDispNode) : null,
    maxDispPart: maxDispNode >= 0 ? members[nodePart[maxDispNode]].part.id : null,
    shells: outShells, beams: outBeams, parts: partRes,
    totalLoad: -sumF[2], nodePart, memberPart: members.map(m => m.part.id),
    supports: [...supported.keys()].filter(n => supported[n] && active[n]).map(n => P3(n)),
    stats: { nodes: actNodes.length, dofs: nd, shells: outShells.length, beams: outBeams.length, ties: ties.length, stored: K.size, ms: Date.now() - t0, bad: bad.length },
  };
}
