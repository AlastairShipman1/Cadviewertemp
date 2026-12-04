// Flattens sheet-material parts into 2D panels for joiners: outline (with notches and cut-outs),
// drilled holes and rebates/pockets, then groups identical panels.
import { bbox } from '../model/doc.js';
import { MATERIALS } from '../fe/materials.js';

export const SHEET_MATERIALS = new Set(['mdf', 'ply', 'chipboard', 'hardboard']);
const NOT_MADE = new Set(['reference', 'service', 'load', 'trim', 'cut']);
const EPS = 1.01; // overlaps of a millimetre or so are modelling tolerance, not machining

export function isPanel(p) {
  return p.kind === 'box' && p.op === 'solid' && SHEET_MATERIALS.has(p.material) && !NOT_MADE.has(p.group);
}

// For each thin axis: the drawing's horizontal and vertical axes, and the side the drawing is seen from.
// Face A is the face shown in the drawing; face B is the one behind it.
const VIEW = {
  0: { u: 1, v: 2, shownAtMax: true, faceA: 'right-hand face (+x)', faceB: 'left-hand face (-x)' },
  1: { u: 0, v: 2, shownAtMax: false, faceA: 'front face', faceB: 'back face' },
  2: { u: 0, v: 1, shownAtMax: true, faceA: 'top face', faceB: 'underside' },
};

const r1 = v => Math.round(v * 10) / 10;

/** One part, or several coplanar parts cut as one piece (same `panel` name), as a flat panel. */
export function flattenPart(p, doc, members = [p]) {
  const bs = members.map(bbox);
  const b = { min: [0, 1, 2].map(i => Math.min(...bs.map(x => x.min[i]))), max: [0, 1, 2].map(i => Math.max(...bs.map(x => x.max[i]))) };
  const t = [0, 1, 2].reduce((m, i) => (p.size[i] < p.size[m] - 1e-9 ? i : m), 2);
  const { u, v, shownAtMax, faceA, faceB } = VIEW[t];
  const T = b.max[t] - b.min[t], Lu = b.max[u] - b.min[u], Lv = b.max[v] - b.min[v];
  const holes = [], pockets = [], through = [], edgeBores = [];
  for (const q of doc.parts) {
    if (members.includes(q) || q.kind === 'path' || q.kind === 'profile') continue;
    const cutter = q.op === 'cut';
    // embedded hardware (steel angles, plates) and other non-panel solids leave a rebate in the panel
    const embedded = !cutter && q.op === 'solid' && !isPanel(q) && !['reference', 'service', 'load'].includes(q.group);
    if (!cutter && !embedded) continue;
    const c = bbox(q);
    let lo, hi;
    for (const mb of bs) {
      const l = [0, 1, 2].map(i => Math.max(mb.min[i], c.min[i])), h = [0, 1, 2].map(i => Math.min(mb.max[i], c.max[i]));
      if ([0, 1, 2].every(i => h[i] - l[i] > EPS)) { lo = lo ? lo.map((x, i) => Math.min(x, l[i])) : l; hi = hi ? hi.map((x, i) => Math.max(x, h[i])) : h; }
    }
    if (!lo) continue;
    const depth = hi[t] - lo[t];
    const isThrough = depth >= T - 0.01;
    const atMin = lo[t] <= b.min[t] + 0.01, atMax = hi[t] >= b.max[t] - 0.01;
    const face = isThrough ? 'through' : (atMax === shownAtMax ? 'A' : (atMin || atMax) ? 'B' : null);
    if (q.kind === 'cyl') {
      if (q.axis === t) {
        holes.push({ u: r1((c.min[u] + c.max[u]) / 2 - b.min[u]), v: r1((c.min[v] + c.max[v]) / 2 - b.min[v]), d: r1(q.size[u]),
          depth: r1(depth), face: face || 'B', name: q.name });
      } else edgeBores.push({ name: q.name, d: r1(Math.min(q.size[(q.axis + 1) % 3], q.size[(q.axis + 2) % 3])) });
      continue;
    }
    const rect = { u0: r1(lo[u] - b.min[u]), v0: r1(lo[v] - b.min[v]), u1: r1(hi[u] - b.min[u]), v1: r1(hi[v] - b.min[v]), name: q.name };
    if (isThrough) through.push(rect);
    else if (face) pockets.push({ ...rect, depth: r1(depth), face });
  }
  const solids = members.length > 1 ? bs.map(mb => ({ u0: mb.min[u] - b.min[u], v0: mb.min[v] - b.min[v], u1: mb.max[u] - b.min[u], v1: mb.max[v] - b.min[v] })) : null;
  const loops = outlineLoops(Lu, Lv, through, solids);
  return { part: p, name: members.length > 1 ? p.panel : p.name, members: members.map(m => m.name), material: p.material, matName: (MATERIALS[p.material] || {}).name || p.material,
    T: r1(T), Lu: r1(Lu), Lv: r1(Lv), thinAxis: t, faceA, faceB, outer: loops.outer, cutouts: loops.inner,
    notched: loops.outer.length > 4, holes, pockets: mergePockets(pockets), edgeBores };
}

/** Joins rebates that continue one another (same depth and face, sharing a whole edge). */
function mergePockets(list) {
  const a = list.map(k => ({ ...k }));
  for (let changed = true; changed;) {
    changed = false;
    outer: for (let i = 0; i < a.length; i++) for (let j = i + 1; j < a.length; j++) {
      const p = a[i], q = a[j];
      if (p.depth !== q.depth || p.face !== q.face) continue;
      const sameU = p.u0 === q.u0 && p.u1 === q.u1, sameV = p.v0 === q.v0 && p.v1 === q.v1;
      const touchV = p.v1 >= q.v0 && q.v1 >= p.v0, touchU = p.u1 >= q.u0 && q.u1 >= p.u0;
      if ((sameU && touchV) || (sameV && touchU)) {
        a[i] = { ...p, u0: Math.min(p.u0, q.u0), v0: Math.min(p.v0, q.v0), u1: Math.max(p.u1, q.u1), v1: Math.max(p.v1, q.v1), name: p.name + ' + ' + q.name };
        a.splice(j, 1); changed = true; break outer;
      }
    }
  }
  return a;
}

/** Rectangle minus through-cuts, as rectilinear loops (outer counter-clockwise, inner cut-outs clockwise). */
export function outlineLoops(W, H, rects, solids = null) {
  const clip = (x, m) => Math.min(Math.max(x, 0), m);
  const all = [...rects, ...(solids || [])];
  const xs = [...new Set([0, W, ...all.flatMap(r => [clip(r.u0, W), clip(r.u1, W)])])].sort((a, b) => a - b);
  const ys = [...new Set([0, H, ...all.flatMap(r => [clip(r.v0, H), clip(r.v1, H)])])].sort((a, b) => a - b);
  const nx = xs.length - 1, ny = ys.length - 1;
  const keep = (i, j) => {
    if (i < 0 || j < 0 || i >= nx || j >= ny) return false;
    const cx = (xs[i] + xs[i + 1]) / 2, cy = (ys[j] + ys[j + 1]) / 2;
    const inside = r => cx > r.u0 && cx < r.u1 && cy > r.v0 && cy < r.v1;
    return (!solids || solids.some(inside)) && !rects.some(inside);
  };
  const edges = new Map(); // start key -> list of [start, end]
  const key = (x, y) => `${x},${y}`;
  const addE = (a, bb) => { const k = key(...a); if (!edges.has(k)) edges.set(k, []); edges.get(k).push([a, bb]); };
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
    if (!keep(i, j)) continue;
    const x0 = xs[i], x1 = xs[i + 1], y0 = ys[j], y1 = ys[j + 1];
    if (!keep(i, j - 1)) addE([x0, y0], [x1, y0]);
    if (!keep(i + 1, j)) addE([x1, y0], [x1, y1]);
    if (!keep(i, j + 1)) addE([x1, y1], [x0, y1]);
    if (!keep(i - 1, j)) addE([x0, y1], [x0, y0]);
  }
  const loops = [];
  for (;;) {
    const first = [...edges.values()].find(l => l.length);
    if (!first) break;
    const loop = [];
    let e = first.pop();
    const startK = key(...e[0]);
    for (let guard = 0; guard < 100000; guard++) {
      loop.push(e[0]);
      const k = key(...e[1]);
      if (k === startK) break;
      const nxt = edges.get(k);
      if (!nxt || !nxt.length) break;
      e = nxt.pop();
    }
    // drop collinear points
    const pts = loop.filter((p, i) => {
      const a = loop[(i - 1 + loop.length) % loop.length], c = loop[(i + 1) % loop.length];
      return !((a[0] === p[0] && p[0] === c[0]) || (a[1] === p[1] && p[1] === c[1]));
    });
    if (pts.length >= 3) loops.push(pts);
  }
  const area = l => l.reduce((s, p, i) => { const q = l[(i + 1) % l.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2;
  loops.sort((a, b) => Math.abs(area(b)) - Math.abs(area(a)));
  const outer = loops.find(l => area(l) > 0) || [[0, 0], [W, 0], [W, H], [0, H]];
  return { outer, inner: loops.filter(l => l !== outer) };
}

/** Machining summary in words. */
export function machining(f) {
  const out = [];
  const byD = new Map();
  for (const h of f.holes) {
    const k = `${h.d}|${h.face === 'through' ? 'thru' : h.depth + ' deep, face ' + h.face}`;
    byD.set(k, (byD.get(k) || 0) + 1);
  }
  for (const [k, n] of byD) { const [d, how] = k.split('|'); out.push(`${n} x Ø${d} hole${n > 1 ? 's' : ''} (${how})`); }
  for (const pk of f.pockets) out.push(`rebate ${r1(pk.u1 - pk.u0)} x ${r1(pk.v1 - pk.v0)}, ${pk.depth} deep, face ${pk.face}`);
  if (f.notched) out.push('shaped outline (notch)');
  if (f.cutouts.length) out.push(`${f.cutouts.length} cut-out${f.cutouts.length > 1 ? 's' : ''}`);
  for (const e of f.edgeBores) out.push(`edge bore Ø${e.d}: check (${e.name})`);
  return out;
}

/** All panels, identical ones grouped, numbered P01, P02... */
export function panelSchedule(doc) {
  const flat = [], seen = new Set();
  for (const p of doc.parts.filter(isPanel)) {
    if (seen.has(p)) continue;
    let members = [p];
    if (p.panel) {
      const t = [0, 1, 2].reduce((m, i) => (p.size[i] < p.size[m] - 1e-9 ? i : m), 2), b = bbox(p);
      members = doc.parts.filter(q => isPanel(q) && q.panel === p.panel && q.material === p.material
        && Math.abs(bbox(q).min[t] - b.min[t]) < 0.01 && Math.abs(q.size[t] - p.size[t]) < 0.01);
    }
    members.forEach(m => seen.add(m));
    flat.push(flattenPart(p, doc, members));
  }
  const sig = f => JSON.stringify([f.material, f.T, f.Lu, f.Lv, f.outer, f.cutouts, f.holes.map(h => [h.u, h.v, h.d, h.depth, h.face]), f.pockets.map(k => [k.u0, k.v0, k.u1, k.v1, k.depth, k.face])]);
  const groups = new Map();
  for (const f of flat) {
    const k = sig(f);
    if (groups.has(k)) { const g = groups.get(k); g.qty++; g.names.push(f.name); g.parts.push(...f.members); } else groups.set(k, { ...f, qty: 1, names: [f.name], parts: [...f.members] });
  }
  const list = [...groups.values()].sort((a, b) => a.matName.localeCompare(b.matName) || b.T - a.T || b.Lu * b.Lv - a.Lu * a.Lv);
  list.forEach((g, i) => { g.id = 'P' + String(i + 1).padStart(2, '0'); g.work = machining(g); });
  return list;
}

/** Steel, mouldings and other non-panel items a joiner or fabricator needs to price. */
export function otherItems(doc) {
  const rows = new Map();
  for (const p of doc.parts) {
    if (p.op !== 'solid' || isPanel(p) || ['reference', 'service', 'load', 'cut'].includes(p.group) || p.kind === 'path') continue;
    let item, size;
    if (p.kind === 'profile') { item = p.name.replace(/\s*\(.*\)$/, '') + ' moulding'; size = `${r1(Math.max(...p.size))} long`; }
    else { item = p.name; size = p.size.slice().sort((a, b) => b - a).map(r1).join(' x '); }
    const mat = (MATERIALS[p.material] || {}).name || p.material;
    const k = `${item}|${size}|${mat}`;
    const r = rows.get(k) || { item, size, mat, qty: 0, notes: p.notes || '' };
    r.qty++; rows.set(k, r);
  }
  // an angle drawn as two legs is one piece of steel
  const legs = new Map();
  for (const [k, r] of rows) {
    const m = /^(.*?)\s*[-:–]\s*(?:(.*?):\s*)?(vertical|horizontal) leg$/i.exec(r.item);
    if (!m) continue;
    const stem = (m[1] + (m[2] ? ' (' + m[2] + ')' : '')).trim();
    if (!legs.has(stem)) legs.set(stem, []);
    legs.get(stem).push(k);
  }
  for (const [stem, keys] of legs) {
    if (keys.length !== 2) continue;
    const [a, b] = keys.map(k => rows.get(k));
    const len = Math.max(...[a, b].map(r => parseFloat(r.size)));
    rows.set(stem, { item: stem, size: `${len} long`, mat: a.mat, qty: Math.min(a.qty, b.qty), notes: [a.notes, b.notes].filter(Boolean).join(' ') });
    keys.forEach(k => rows.delete(k));
  }
  return [...rows.values()];
}

/** Sheet area per material and thickness, with a rough count of 2440 x 1220 sheets. */
export function sheetSummary(schedule) {
  const m = new Map();
  for (const g of schedule) {
    const k = `${g.matName} ${g.T} mm`;
    m.set(k, (m.get(k) || 0) + g.Lu * g.Lv * g.qty / 1e6);
  }
  return [...m].map(([k, a]) => ({ what: k, area: Math.round(a * 100) / 100, sheets: Math.ceil(a * 1.2 / (2.44 * 1.22)) }));
}
