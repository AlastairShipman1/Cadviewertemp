// Converts the original TV cabinet viewer data into an editable document.
import DATA from './cabinet-data.json';
import { emptyDoc, makePart, newId } from './doc.js';

const REF_MASS = { // kg, rough estimates for the analysis (edit them in the inspector)
  'TV body (50in ref)': 13, 'TV stand foot': 2, 'Xbox One S (upright on vertical stand, left column)': 3,
  'Soundbar (1200 x 115 x 87 ref)': 3, 'Mains power block (6-way, flat plug)': 0.6, 'LED driver 24 V': 0.5,
  'Cable trunking 16 x 16 (child-proof cover, screwed)': 0.2, 'Games stack': 3, 'DVD stack': 4,
};
const CABLE_COLOR = { mains: '#d1452f', hdmi: '#1f5fa8', led: '#e0a21a' };

export function cabinetDoc(data = DATA) {
  const L = data;
  const doc = emptyDoc();
  doc.name = 'TV cabinet';
  doc.hiddenGroups = ['door'];
  const add = o => { const p = makePart(o); doc.parts.push(p); return p; };

  for (const p of L.parts || []) {
    const material = p.group === 'steel' ? 'steel' : p.group === 'back' ? 'hardboard' : 'mdf';
    add({ name: p.name, pos: p.pos.slice(), size: p.size.slice(), group: p.group, material, notes: p.notes || '',
      structural: p.group !== 'door' });
  }
  // mouldings: profile normalised to the bounding box
  const prof = (pts) => {
    const um = Math.max(...pts.map(q => q[0])), vm = Math.max(...pts.map(q => q[1]));
    return { pts: pts.map(([u, v]) => [u / um, v / vm]), um, vm };
  };
  const W = L.W, D = L.D;
  const trims = [];
  if (L.cornice_profile && L.z && L.z.corn0 != null) trims.push(['Cornice', L.cornice_profile, L.z.corn0]);
  if (L.skirting_profile) trims.push(['Skirting', L.skirting_profile, 0]);
  for (const [label, pts, z0] of trims) {
    const { pts: np, um, vm } = prof(pts);
    add({ name: `${label} (front)`, kind: 'profile', group: 'trim', structural: false, material: 'mdf',
      pos: [-um, -um, z0], size: [W + 2 * um, um, vm], profile: { pts: np, run: 0, out: -1, mitre: [true, true] } });
    add({ name: `${label} (left)`, kind: 'profile', group: 'trim', structural: false, material: 'mdf',
      pos: [-um, -um, z0], size: [um, D + um, vm], profile: { pts: np, run: 1, out: -1, mitre: [true, false] } });
    add({ name: `${label} (right)`, kind: 'profile', group: 'trim', structural: false, material: 'mdf',
      pos: [W, -um, z0], size: [um, D + um, vm], profile: { pts: np, run: 1, out: 1, mitre: [true, false] } });
  }
  for (const r of L.refs || []) {
    const svc = r.kind === 'svc';
    add({ name: r.name, pos: r.pos.slice(), size: r.size.slice(), group: svc ? 'service' : 'reference', structural: false,
      mass: REF_MASS[r.name] || 0, material: 'mdf', color: { tv: '#15161a', xbox: '#1d1f24', dvd: '#3a5fa0', soundbar: '#2a2c31', svc: '#9aa0a6' }[r.kind] });
  }
  for (const l of L.leds || []) add({ name: l.name, pos: l.pos.slice(), size: l.size.slice(), group: 'service', structural: false, color: '#ffe08a' });
  for (const h of L.holes || []) {
    if (h.axis === 'x') add({ name: h.name, kind: 'cyl', axis: 0, op: 'cut', group: 'cut', structural: false,
      pos: [h.x0 - 1, h.y - h.d / 2, h.z - h.d / 2], size: [h.x1 - h.x0 + 2, h.d, h.d] });
    else add({ name: h.name, kind: 'cyl', axis: 2, op: 'cut', group: 'cut', structural: false,
      pos: [h.x - h.d / 2, h.y - h.d / 2, h.z0 - 1], size: [h.d, h.d, h.z1 - h.z0 + 2] });
  }
  if (L.notch) add({ name: 'Back-panel notch (80 x 60)', op: 'cut', group: 'cut', structural: false, pos: L.notch.pos.slice(), size: L.notch.size.slice() });
  for (const c of L.cables || []) add({ name: c.name, kind: 'path', group: 'service', structural: false, pts: c.pts.map(q => q.slice()), radius: 3.2, color: CABLE_COLOR[c.kind], pos: [0, 0, 0], size: [1, 1, 1] });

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
