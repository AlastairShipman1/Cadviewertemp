// Editing operations on a document (mutate in place; callers handle undo snapshots).
import { bbox, setBox, translate, isRider, isBoard, makePart, newId, clone, round } from './doc.js';

export const TOL = 0.6;
const others = a => [0, 1, 2].filter(i => i !== a);
const ovl = (a0, a1, b0, b1) => Math.min(a1, b1) - Math.max(a0, b0);
const byId = (doc, id) => doc.parts.find(p => p.id === id);

function overlapsOn(pb, qb, axes, tol = TOL) {
  return axes.every(i => ovl(pb.min[i], pb.max[i], qb.min[i], qb.max[i]) > tol);
}

/** Parts whose face lies on P's face (axis a, side +1 = max face) and sits outside it. */
export function neighborsAtFace(doc, P, pb, a, side, skip) {
  const X = side > 0 ? pb.max[a] : pb.min[a];
  const out = [];
  for (const Q of doc.parts) {
    if (Q === P || skip.has(Q.id) || Q.op === 'cut') continue;
    const qb = bbox(Q);
    const f = side > 0 ? qb.min[a] : qb.max[a];
    if (Math.abs(f - X) > TOL) continue;
    if (!overlapsOn(pb, qb, others(a))) continue;
    out.push(Q);
  }
  return out;
}

class Mover {
  constructor(doc, connected) {
    this.doc = doc; this.connected = connected;
    this.visited = new Set();
    this.moved = new Set();   // translated
    this.stretched = new Set();
  }
  moveWhole(P, a, d) {
    if (this.visited.has(P.id) || P.locked) return;
    this.visited.add(P.id);
    const pb = bbox(P);
    const v = [0, 0, 0]; v[a] = d;
    translate(P, v);
    this.moved.add(P.id);
    for (const L of [...this.doc.loads, ...this.doc.supports]) if (L.partId === P.id) L.pos = L.pos.map((x, i) => round(x + v[i]));
    if (!this.connected) return;
    for (const side of [1, -1]) for (const N of neighborsAtFace(this.doc, P, pb, a, side, this.visited)) this.follow(N, a, -side, d);
    // riders sitting on top, and holes wholly inside this part, come along
    for (const Q of this.doc.parts) {
      if (this.visited.has(Q.id)) continue;
      const qb = bbox(Q);
      if (Q.op === 'cut') {
        if ([0, 1, 2].every(i => qb.min[i] >= pb.min[i] - 2 && qb.max[i] <= pb.max[i] + 2)) this.moveWhole(Q, a, d);
      } else if (!isRider(Q) && Q.kind !== 'path' && [0, 1, 2].every(i => qb.min[i] >= pb.min[i] - 0.01 && qb.max[i] <= pb.max[i] + 0.01)) {
        this.moveWhole(Q, a, d); // embedded in this part (e.g. a steel leg let into a rebate)
      } else if (isRider(Q) && Math.abs(qb.min[2] - pb.max[2]) <= TOL && overlapsOn(pb, qb, [0, 1])) {
        this.moveWhole(Q, a, d);
      }
    }
    // applied mouldings touching this part, even only along an edge: a run along the move stretches at
    // the end nearest this part; any other run moves with it
    for (const Q of this.doc.parts) {
      if (Q.kind !== 'profile' || this.visited.has(Q.id) || Q.locked) continue;
      const qb = bbox(Q);
      if (![0, 1, 2].every(i => qb.min[i] <= pb.max[i] + TOL && qb.max[i] >= pb.min[i] - TOL)) continue;
      if (Q.profile && Q.profile.run === a) {
        const side = (qb.min[a] + qb.max[a]) / 2 < (pb.min[a] + pb.max[a]) / 2 ? 1 : -1;
        this.moveFace(Q, a, side, d);
      } else this.moveWhole(Q, a, d);
    }
  }
  moveFace(P, a, side, d) {
    if (P.locked) return;
    this.visited.add(P.id);
    const pb = bbox(P);
    const min = pb.min.slice(), max = pb.max.slice();
    if (side > 0) max[a] = Math.max(min[a] + 1, max[a] + d); else min[a] = Math.min(max[a] - 1, min[a] + d);
    const real = side > 0 ? max[a] - pb.max[a] : min[a] - pb.min[a];
    setBox(P, min, max);
    this.stretched.add(P.id);
    if (!this.connected || real === 0) return;
    for (const N of neighborsAtFace(this.doc, P, pb, a, side, this.visited)) this.follow(N, a, -side, real);
  }
  /** N touches a moving face with its face on `nSide`; decide stretch vs translate. */
  follow(N, a, nSide, d) {
    if (this.visited.has(N.id) || N.locked) return;
    if (isRider(N) || N.kind === 'path') return this.moveWhole(N, a, d);
    const nb = bbox(N);
    // is the far face anchored to something that is not moving?
    const anchored = neighborsAtFace(this.doc, N, nb, a, -nSide, this.visited).some(Q => !isRider(Q));
    if (anchored) this.moveFace(N, a, nSide, d);
    else this.moveWhole(N, a, d);
  }
}

/** Move parts along axis a by d. Returns the Mover (sets of affected ids). */
export function moveParts(doc, ids, a, d, connected) {
  const m = new Mover(doc, connected);
  const parts = ids.map(id => byId(doc, id)).filter(Boolean);
  // move selected parts first so they don't stretch each other
  for (const P of parts) m.visited.add(P.id);
  for (const P of parts) { m.visited.delete(P.id); m.moveWhole(P, a, d); }
  return m;
}
export function moveFace(doc, id, a, side, d, connected) {
  const m = new Mover(doc, connected);
  const P = byId(doc, id);
  if (P) m.moveFace(P, a, side, d);
  return m;
}

/** Cast a ray from o along axis a (sign s) against board bounding boxes. Returns {t, part} or null. */
export function castAxis(doc, o, a, s, skipIds = new Set()) {
  let best = null;
  for (const Q of doc.parts) {
    if (skipIds.has(Q.id) || !isBoard(Q) || Q.hidden) continue;
    const qb = bbox(Q);
    if (!others(a).every(i => o[i] > qb.min[i] + 0.01 && o[i] < qb.max[i] - 0.01)) continue;
    const t = s > 0 ? qb.min[a] - o[a] : o[a] - qb.max[a];
    if (t < -0.01) continue;
    if (!best || t < best.t) best = { t: Math.max(0, t), part: Q, face: s > 0 ? qb.min[a] : qb.max[a] };
  }
  return best;
}

/** Extent between the nearest boards on either side of point p along axis a. */
function span(doc, p, a, fallback) {
  const lo = castAxis(doc, p, a, -1), hi = castAxis(doc, p, a, 1);
  return [lo ? lo.face : p[a] - fallback / 2, hi ? hi.face : p[a] + fallback / 2, lo, hi];
}

/**
 * Point-and-click placement. hit = {point, normal (axis-aligned, scad), partId}.
 * Returns a new part (not yet added) or a load/support record, or {error}.
 */
export function smartPlace(doc, tool, hit, settings = {}) {
  const T = settings.thickness || 18;
  const n = hit.normal.map(v => Math.round(v));
  const na = n.findIndex(v => v !== 0);
  const ns = na >= 0 ? n[na] : 1;
  const host = byId(doc, hit.partId);
  const p = hit.point.map((v, i) => v + n[i] * 1.0); // just off the clicked face
  const snap = v => Math.round(v);
  if (tool === 'shelf' || tool === 'divider') {
    const thin = tool === 'shelf' ? 2 : 0;
    const longA = tool === 'shelf' ? 0 : 2;
    const [l0, l1] = span(doc, p, longA, 400);
    let [d0, d1, dlo, dhi] = span(doc, p, 1, 300);
    if (!dlo) { // open front: match the depth of what bounds it
      const b = castAxis(doc, p, longA, -1) || castAxis(doc, p, longA, 1);
      d0 = b ? bbox(b.part).min[1] : d1 - 300;
    }
    const min = [0, 0, 0], max = [0, 0, 0];
    min[longA] = l0; max[longA] = l1;
    min[1] = d0; max[1] = d1;
    const c = snap(hit.point[thin]);
    min[thin] = c - T / 2; max[thin] = c + T / 2;
    if (max[longA] - min[longA] < 5) return { error: 'No room here' };
    return makePart({ name: tool === 'shelf' ? 'New shelf' : 'New divider', pos: min, size: max.map((v, i) => v - min[i]), material: settings.material || 'mdf' });
  }
  if (tool === 'beam') {
    const S = settings.section || 40;
    const longA = na === 0 ? 1 : 0;
    const [l0, l1] = span(doc, p, longA, 600);
    const min = [0, 0, 0], max = [0, 0, 0];
    min[longA] = l0; max[longA] = l1;
    const face = hit.point[na];
    min[na] = ns > 0 ? face : face - S; max[na] = min[na] + S;
    const third = 3 - longA - na;
    const c = snap(hit.point[third]);
    min[third] = c - S / 2; max[third] = c + S / 2;
    return makePart({ name: 'New beam', pos: min, size: max.map((v, i) => v - min[i]), material: settings.beamMaterial || 'pine' });
  }
  if (tool === 'box') {
    const S = 100, min = [0, 0, 0];
    for (let i = 0; i < 3; i++) min[i] = i === na ? (ns > 0 ? hit.point[i] : hit.point[i] - S) : snap(hit.point[i]) - S / 2;
    return makePart({ name: 'New block', pos: min, size: [S, S, S] });
  }
  if (tool === 'hole') {
    if (!host || na < 0) return { error: 'Click on a board face' };
    const d = settings.diameter || 35;
    const hb = bbox(host);
    const min = [0, 0, 0], size = [d, d, d];
    for (let i = 0; i < 3; i++) min[i] = snap(hit.point[i]) - d / 2;
    min[na] = hb.min[na] - 1; size[na] = hb.max[na] - hb.min[na] + 2;
    return makePart({ name: `Hole ${d} mm`, kind: 'cyl', axis: na, op: 'cut', group: 'cut', structural: false, pos: min, size });
  }
  if (tool === 'load') {
    if (!host || !(na === 2 && ns > 0)) return { error: 'Click the top face of a shelf to load it' };
    const hb = bbox(host);
    return makePart({ name: 'Load block', group: 'load', structural: false, mass: settings.mass || 20,
      pos: [hb.min[0], hb.min[1], hb.max[2]], size: [hb.max[0] - hb.min[0], hb.max[1] - hb.min[1], 60], color: '#e07a5f' });
  }
  if (tool === 'pointload') {
    if (!host) return { error: 'Click on a part' };
    const N = settings.force || 200;
    return { load: { id: newId('l'), name: 'Point load', pos: hit.point.map(round), partId: host.id, F: [0, 0, -N] } };
  }
  if (tool === 'support') {
    if (!host) return { error: 'Click on a part' };
    return { support: { id: newId('s'), name: 'Wall fixing', pos: hit.point.map(round), partId: host.id, type: 'pin' } };
  }
  return { error: 'Unknown tool' };
}

export function deleteParts(doc, ids) {
  const s = new Set(ids);
  doc.parts = doc.parts.filter(p => !s.has(p.id));
  doc.loads = doc.loads.filter(l => !s.has(l.id) && !s.has(l.partId));
  doc.supports = doc.supports.filter(l => !s.has(l.id) && !s.has(l.partId));
}

export function duplicate(doc, ids) {
  const out = [];
  for (const id of ids) {
    const P = byId(doc, id);
    if (!P) continue;
    const Q = clone(P);
    Q.id = newId();
    Q.name = P.name + ' copy';
    Q.asm = undefined;
    const b = bbox(P);
    const s = [0, 1, 2].map(i => b.max[i] - b.min[i]);
    const a = s.indexOf(Math.min(...s));
    const v = [0, 0, 0]; v[a] = s[a] + 100;
    translate(Q, v);
    doc.parts.push(Q);
    out.push(Q.id);
  }
  return out;
}

export function arrayCopy(doc, id, a, count, pitch) {
  const P = byId(doc, id), out = [];
  for (let k = 1; k < count; k++) {
    const Q = clone(P); Q.id = newId(); Q.name = `${P.name} ${k + 1}`;
    const v = [0, 0, 0]; v[a] = pitch * k; translate(Q, v);
    doc.parts.push(Q); out.push(Q.id);
  }
  return out;
}

/** Mirror copies of parts about the plane x = c (axis a). */
export function mirror(doc, ids, a, c) {
  const out = [];
  for (const id of ids) {
    const P = byId(doc, id);
    const Q = clone(P); Q.id = newId(); Q.name = P.name + ' (mirror)';
    if (Q.kind === 'path') Q.pts = Q.pts.map(q => { const r = q.slice(); r[a] = round(2 * c - r[a]); return r; });
    else {
      Q.pos[a] = round(2 * c - (P.pos[a] + P.size[a]));
      if (Q.kind === 'profile') {
        if (Q.profile.run === a) Q.profile.mitre = [Q.profile.mitre[1], Q.profile.mitre[0]];
        else if (a !== 2) Q.profile.out = -Q.profile.out;
      }
    }
    doc.parts.push(Q); out.push(Q.id);
  }
  return out;
}

/** Rotate a part 90 degrees about axis a through its centre (boxes swap dimensions). */
export function rotate90(doc, id, a) {
  const P = byId(doc, id);
  if (!P || P.kind === 'path' || P.kind === 'profile') return false;
  const [u, v] = others(a);
  const c = [0, 1, 2].map(i => P.pos[i] + P.size[i] / 2);
  const s = P.size.slice();
  [s[u], s[v]] = [s[v], s[u]];
  P.size = s;
  P.pos = c.map((x, i) => round(x - s[i] / 2));
  if (P.kind === 'cyl' && P.axis !== a) P.axis = P.axis === u ? v : u;
  return true;
}

/** Union of axis-aligned boxes is itself a box? */
export function unionIsBox(boxes) {
  const ax = [0, 1, 2].map(i => [...new Set(boxes.flatMap(b => [b.min[i], b.max[i]]))].sort((p, q) => p - q));
  for (let i = 0; i < ax[0].length - 1; i++) for (let j = 0; j < ax[1].length - 1; j++) for (let k = 0; k < ax[2].length - 1; k++) {
    const c = [(ax[0][i] + ax[0][i + 1]) / 2, (ax[1][j] + ax[1][j + 1]) / 2, (ax[2][k] + ax[2][k + 1]) / 2];
    if (!boxes.some(b => [0, 1, 2].every(d => c[d] > b.min[d] && c[d] < b.max[d]))) return false;
  }
  return true;
}

export function merge(doc, ids) {
  const parts = ids.map(id => byId(doc, id)).filter(Boolean);
  if (parts.length < 2) return { error: 'Select two or more parts to merge' };
  if (parts.some(p => p.kind !== 'box' || p.op !== 'solid')) return { error: 'Only plain boxes can be merged into one board' };
  const boxes = parts.map(bbox);
  const min = [0, 1, 2].map(i => Math.min(...boxes.map(b => b.min[i])));
  const max = [0, 1, 2].map(i => Math.max(...boxes.map(b => b.max[i])));
  if (!unionIsBox(boxes)) return { error: 'These parts do not form a single rectangular board. Use Group instead to keep them together.', canGroup: true };
  const keep = parts[0];
  setBox(keep, min, max);
  keep.notes = [...new Set(parts.map(p => p.notes).filter(Boolean))].join('; ');
  for (const p of parts.slice(1)) for (const L of [...doc.loads, ...doc.supports]) if (L.partId === p.id) L.partId = keep.id;
  doc.parts = doc.parts.filter(p => !parts.slice(1).includes(p));
  return { id: keep.id };
}

export function group(doc, ids) {
  const g = newId('g');
  for (const id of ids) { const p = byId(doc, id); if (p) p.asm = g; }
  return g;
}
export function ungroup(doc, ids) { for (const id of ids) { const p = byId(doc, id); if (p) delete p.asm; } }

export function split(doc, id, a, at) {
  const P = byId(doc, id);
  if (!P || (P.kind !== 'box' && P.kind !== 'cyl')) return { error: 'Only boxes and rods can be split' };
  const b = bbox(P);
  if (at <= b.min[a] + 1 || at >= b.max[a] - 1) return { error: 'Split position is outside the part' };
  const Q = clone(P); Q.id = newId();
  P.name = P.name + ' (1)'; Q.name = Q.name + ' (2)';
  const m1 = b.max.slice(); m1[a] = at; setBox(P, b.min, m1);
  const m0 = b.min.slice(); m0[a] = at; setBox(Q, m0, b.max);
  doc.parts.splice(doc.parts.indexOf(P) + 1, 0, Q);
  return { ids: [P.id, Q.id] };
}

/** Space selected parts evenly along axis a between their nearest bounding boards. */
export function distribute(doc, ids, a) {
  const parts = ids.map(id => byId(doc, id)).filter(Boolean).sort((p, q) => bbox(p).min[a] - bbox(q).min[a]);
  if (!parts.length) return { error: 'Nothing selected' };
  const skip = new Set(parts.map(p => p.id));
  const b0 = bbox(parts[0]), b1 = bbox(parts[parts.length - 1]);
  const c0 = b0.min.map((v, i) => (v + b0.max[i]) / 2), c1 = b1.min.map((v, i) => (v + b1.max[i]) / 2);
  const o0 = c0.slice(); o0[a] = b0.min[a] - 0.5;
  const o1 = c1.slice(); o1[a] = b1.max[a] + 0.5;
  const lo = castAxis(doc, o0, a, -1, skip), hi = castAxis(doc, o1, a, 1, skip);
  if (!lo || !hi) return { error: 'Need a board on both sides to distribute between' };
  const total = parts.reduce((s, p) => { const b = bbox(p); return s + b.max[a] - b.min[a]; }, 0);
  const gap = (hi.face - lo.face - total) / (parts.length + 1);
  if (gap < 0) return { error: 'Not enough room' };
  let x = lo.face + gap;
  for (const p of parts) {
    const b = bbox(p);
    const v = [0, 0, 0]; v[a] = x - b.min[a];
    translate(p, v);
    x += b.max[a] - b.min[a] + gap;
  }
  return { gap };
}

/** Distances from part P's faces to the nearest board in each direction: [{axis, side, gap, from, to}] */
export function gaps(doc, P) {
  const b = bbox(P), out = [];
  const c = b.min.map((v, i) => (v + b.max[i]) / 2);
  const skip = new Set([P.id]);
  for (let a = 0; a < 3; a++) for (const s of [-1, 1]) {
    const o = c.slice(); o[a] = s > 0 ? b.max[a] - 0.01 : b.min[a] + 0.01;
    // cast from several points on the face and take the nearest hit
    const [u, v] = others(a);
    let best = null;
    for (const fu of [0.5, 0.15, 0.85]) for (const fv of [0.5, 0.15, 0.85]) {
      const q = o.slice();
      q[u] = b.min[u] + (b.max[u] - b.min[u]) * fu; q[v] = b.min[v] + (b.max[v] - b.min[v]) * fv;
      const h = castAxis(doc, q, a, s, skip);
      if (!h || h.t <= 0.5) continue;
      if (fu === 0.5 && fv === 0.5) { best = { ...h, at: q }; break; } // the centre ray wins
      if (!best || h.t < best.t) best = { ...h, at: q };
    }
    if (best && best.t > 0.5) out.push({ axis: a, side: s, gap: best.t - 0.01, from: s > 0 ? b.max[a] : b.min[a], to: best.face, at: best.at, part: best.part });
  }
  return out;
}

export { byId, others };
