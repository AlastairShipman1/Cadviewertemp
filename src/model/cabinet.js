// Converts the original TV cabinet viewer data into an editable document.
import DATA from './cabinet-data.json';
import { emptyDoc, makePart, newId } from './doc.js';

const REF_MASS = { // kg, rough estimates for the analysis (edit them in the inspector)
  'TV body (50in ref)': 13, 'TV (50 in reference)': 0, 'TV stand foot': 2, 'Xbox One S (upright on vertical stand, left column)': 3,
  'Soundbar (1200 x 115 x 87 ref)': 3, 'Mains power block (6-way, flat plug)': 0.6, 'LED driver 24 V': 0.5,
  'Cable trunking 16 x 16 (child-proof cover, screwed)': 0.2, 'Games stack': 3, 'DVD stack': 4,
};
const KNOWN_GROUPS = new Set(['carcass', 'box', 'back', 'steel', 'door', 'trim']);
const CABLE_COLOR = { mains: '#d1452f', hdmi: '#1f5fa8', led: '#e0a21a' };

export function cabinetDoc(data = DATA) {
  const L = data;
  const doc = emptyDoc();
  doc.name = L.title || 'TV cabinet';
  doc.hiddenGroups = ['door'];
  const add = o => { const p = makePart(o); doc.parts.push(p); return p; };

  for (const p of L.parts || []) {
    const material = p.group === 'steel' ? 'steel' : p.group === 'back' ? 'hardboard' : 'mdf';
    const group = KNOWN_GROUPS.has(p.group) ? p.group : 'carcass'; // e.g. 'divider'
    const part = add({ name: p.name, pos: p.pos.slice(), size: p.size.slice(), group, material, notes: p.notes || '',
      structural: p.group !== 'door' });
    // the viewer draws an L-shaped board as two boxes; mark them to be cut as one piece
    const m = /^(.*) \((lower|upper)\)$/.exec(p.name);
    if (m && /L-shaped/i.test(p.notes || '')) part.panel = m[1];
  }
  // mouldings: profile normalised to the bounding box
  const prof = (pts) => {
    const um = Math.max(...pts.map(q => q[0])), vm = Math.max(...pts.map(q => q[1]));
    return { pts: pts.map(([u, v]) => [u / um, v / vm]), um, vm };
  };
  const W = L.W, D = L.D;
  const trims = [];
  // the cornice sits on the (possibly set-back) upper carcass; the skirting on the lower front
  const UP = L.UP_SET || 0;
  if (L.cornice_profile && L.z && L.z.corn0 != null) trims.push(['Cornice', L.cornice_profile, L.z.corn0, UP]);
  if (L.skirting_profile) trims.push(['Skirting', L.skirting_profile, 0, 0]);
  for (const [label, pts, z0, y0] of trims) {
    const { pts: np, um, vm } = prof(pts);
    add({ name: `${label} (front)`, kind: 'profile', group: 'trim', structural: false, material: 'mdf',
      pos: [-um, y0 - um, z0], size: [W + 2 * um, um, vm], profile: { pts: np, run: 0, out: -1, mitre: [true, true] } });
    add({ name: `${label} (left)`, kind: 'profile', group: 'trim', structural: false, material: 'mdf',
      pos: [-um, y0 - um, z0], size: [um, D - y0 + um, vm], profile: { pts: np, run: 1, out: -1, mitre: [true, false] } });
    add({ name: `${label} (right)`, kind: 'profile', group: 'trim', structural: false, material: 'mdf',
      pos: [W, y0 - um, z0], size: [um, D - y0 + um, vm], profile: { pts: np, run: 1, out: 1, mitre: [true, false] } });
  }
  for (const r of L.refs || []) {
    const svc = r.kind === 'svc';
    add({ name: r.name, pos: r.pos.slice(), size: r.size.slice(), group: svc ? 'service' : 'reference', structural: false,
      mass: REF_MASS[r.name] || 0, material: 'mdf', color: { tv: '#15161a', xbox: '#1d1f24', dvd: '#3a5fa0', soundbar: '#2a2c31', svc: '#9aa0a6' }[r.kind] });
  }
  for (const l of L.leds || []) add({ name: l.name, pos: l.pos.slice(), size: l.size.slice(), group: 'service', structural: false, color: '#ffe08a' });
  for (const h of L.holes || []) {
    if (h.axis === 'y') add({ name: h.name, kind: 'cyl', axis: 1, op: 'cut', group: 'cut', structural: false,
      pos: [h.x - h.d / 2, h.y0 - 1, h.z - h.d / 2], size: [h.d, h.y1 - h.y0 + 2, h.d] });
    else if (h.axis === 'x') add({ name: h.name, kind: 'cyl', axis: 0, op: 'cut', group: 'cut', structural: false,
      pos: [h.x0 - 1, h.y - h.d / 2, h.z - h.d / 2], size: [h.x1 - h.x0 + 2, h.d, h.d] });
    else add({ name: h.name, kind: 'cyl', axis: 2, op: 'cut', group: 'cut', structural: false,
      pos: [h.x - h.d / 2, h.y - h.d / 2, h.z0 - 1], size: [h.d, h.d, h.z1 - h.z0 + 2] });
  }
  if (L.notch) add({ name: 'Back-panel notch (80 x 60)', op: 'cut', group: 'cut', structural: false, pos: L.notch.pos.slice(), size: L.notch.size.slice() });
  for (const c of L.cables || []) add({ name: c.name, kind: 'path', group: 'service', structural: false, pts: c.pts.map(q => q.slice()), radius: 3.2, color: CABLE_COLOR[c.kind], pos: [0, 0, 0], size: [1, 1, 1] });

  // TV on a swing arm bolted to the TV bay back board (drawn folded, at its shortest reach)
  if (L.arm && L.tv) {
    const A = L.arm, tv = L.tv, zc = tv.z0 + tv.h / 2;
    const board = doc.parts.find(p => p.group !== 'back' && p.size[1] <= 25 && p.pos[1] + p.size[1] > A.face - 1 && p.pos[1] <= A.face + 1
      && p.pos[2] < zc && p.pos[2] + p.size[2] > zc && p.pos[0] < A.x && p.pos[0] + p.size[0] > A.x);
    add({ name: 'Arm wall plate', group: 'service', structural: false, color: '#5b6168', pos: [A.x - 60, A.face - 8, zc - 110], size: [120, 8, 220],
      notes: 'bolts into the 18 mm TV bay back board only' });
    const s = Math.sqrt(A.L * A.L - (A.dmin / 2) ** 2);
    add({ name: 'Swing arm (folded)', group: 'reference', structural: false, color: '#5b6168', pos: [A.x, A.face - A.dmin, zc - 25], size: [Math.round(s), A.dmin - 8, 50],
      notes: `2 links, ${A.L} mm each; reach ${A.dmin} to ${A.dmax} mm. Use a bracket rated for the TV.` });
    add({ name: 'TV (50 in reference)', group: 'reference', structural: false, color: '#15161a',
      pos: [A.x - tv.w / 2, A.face - A.dmin - tv.d, tv.z0], size: [tv.w, tv.d, tv.h],
      notes: `hangs on the arm; its ${A.mass} kg reaches the board through the arm-load point loads` });
    if (board) {
      // worst case: arm at full reach. Moment = m g (reach + centre of mass), taken by a couple over a 200 mm plate.
      const Fv = A.mass * 9.81, M = Fv * (A.dmax + A.com) / 1000, Fc = M / 0.2;
      const y = board.pos[1], r = v => Math.round(v * 10) / 10;
      doc.loads.push({ id: newId('l'), name: `TV arm, full reach: top bolts (pull-out ${r(Fc)} N)`, pos: [A.x, y, zc + 100], partId: board.id, F: [0, -r(Fc), -r(Fv / 2)] });
      doc.loads.push({ id: newId('l'), name: `TV arm, full reach: bottom of plate (bearing ${r(Fc)} N)`, pos: [A.x, y, zc - 100], partId: board.id, F: [0, r(Fc), -r(Fv / 2)] });
    }
  }
  for (const k of L.knobs || []) {
    const door = doc.parts.find(p => p.name === k.name), d = L.KNOB_D || 35, pr = L.KNOB_P || 30;
    if (door) add({ name: `Door knob (${d} mm)`, notes: `on ${k.name}`, kind: 'cyl', axis: 1, group: 'door', structural: false, material: 'oak',
      pos: [k.x - d / 2, door.pos[1] - pr, k.z - d / 2], size: [d, pr, d] });
  }

  if (data === DATA) doc.meta = { viewerLink: 'https://claude.ai/artifact/NykUpyYGcLjzELjL1UHMw7' }; // the steel-angle viewer

  // a default anti-tip fixing at the top rear, as the notes describe
  const top = doc.parts.find(p => p.name === 'Top panel');
  if (top) doc.supports.push({ id: newId('s'), name: 'Anti-tip bracket', pos: [top.pos[0] + top.size[0] / 2, top.pos[1] + top.size[1] - 4, top.pos[2] + top.size[2] / 2], partId: top.id, type: 'pin' });
  return doc;
}

/** Reads a design from pasted text: this tool's design file, the viewer's DATA object, or the whole viewer page. */
export function parseDesign(text) {
  text = String(text || '').trim();
  let obj = null;
  try { obj = JSON.parse(text); } catch {
    const m = /\bDATA\s*=\s*\{/.exec(text);
    if (!m) throw new Error('No design found');
    const start = m.index + m[0].length - 1;
    let depth = 0, inStr = false, esc = false, end = -1;
    for (let i = start; i < text.length; i++) {
      const ch = text[i];
      if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; }
      if (ch === '"') inStr = true; else if (ch === '{') depth++; else if (ch === '}') { if (--depth === 0) { end = i + 1; break; } }
    }
    if (end < 0) throw new Error('The viewer data is cut off');
    obj = JSON.parse(text.slice(start, end));
  }
  if (obj && Array.isArray(obj.parts) && (obj.refs || obj.cornice_profile || obj.W)) return cabinetDoc(obj);
  return obj;
}
