// Document model. Coordinates in mm: x right, y depth (toward the wall), z up.
import { MATERIALS } from '../fe/materials.js';

export const GROUPS = {
  carcass:   { label: 'Carcass',          color: '#ece7d9' },
  box:       { label: 'Box / shelves',    color: '#e4dcc6' },
  back:      { label: 'Back panels',      color: '#9b9382' },
  steel:     { label: 'Steel',            color: '#5b6168' },
  door:      { label: 'Doors',            color: '#f3eee2' },
  trim:      { label: 'Mouldings',        color: '#f0ebde' },
  custom:    { label: 'New parts',        color: '#cfe0f2' },
  reference: { label: 'Reference items',  color: '#2a2c31' },
  service:   { label: 'Cables and lights',color: '#9aa0a6' },
  load:      { label: 'Load blocks',      color: '#e07a5f' },
  cut:       { label: 'Holes and cuts',   color: '#1b1b1b' },
};

let counter = 1;
export function newId(prefix = 'p') {
  return `${prefix}${Date.now().toString(36)}${(counter++).toString(36)}`;
}

export function makePart(o) {
  const p = Object.assign({
    id: newId(), name: 'Part', kind: 'box', group: 'custom', op: 'solid',
    pos: [0, 0, 0], size: [100, 100, 100], material: 'mdf', structural: true, mass: 0,
    notes: '', hidden: false, locked: false,
  }, o);
  if (p.kind === 'cyl' && p.axis === undefined) p.axis = 2;
  return p;
}

export function emptyDoc() {
  return { version: 1, name: 'Untitled', parts: [], loads: [], supports: [], fe: defaultFE(), hiddenGroups: [] };
}
export function defaultFE() { return { h: 100, selfWeight: true, floor: true, joints: 'rigid', scale: 0 }; }

export const clone = o => JSON.parse(JSON.stringify(o));

export function bbox(p) {
  if (p.kind === 'path') {
    const r = p.radius || 3;
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (const q of p.pts) for (let i = 0; i < 3; i++) { min[i] = Math.min(min[i], q[i] - r); max[i] = Math.max(max[i], q[i] + r); }
    return { min, max };
  }
  return { min: p.pos.slice(), max: p.pos.map((v, i) => v + p.size[i]) };
}

export function setBox(p, min, max) {
  if (p.kind === 'path') {
    const b = bbox(p);
    const d = [0, 1, 2].map(i => min[i] - b.min[i]);
    p.pts = p.pts.map(q => q.map((v, i) => v + d[i]));
    return;
  }
  for (let i = 0; i < 3; i++) {
    p.pos[i] = round(min[i]);
    p.size[i] = Math.max(1, round(max[i] - min[i]));
  }
}
export function translate(p, d) {
  if (p.kind === 'path') { p.pts = p.pts.map(q => q.map((v, i) => round(v + d[i]))); return; }
  for (let i = 0; i < 3; i++) p.pos[i] = round(p.pos[i] + d[i]);
}
export const round = v => Math.round(v * 100) / 100;

export function isBoard(p) { return p.op === 'solid' && p.kind !== 'path' && p.group !== 'reference' && p.group !== 'load' && p.group !== 'service'; }
// riders follow the part they sit on or are applied to and never hold a neighbour in place (items, cables, mouldings)
export function isRider(p) { return p.op === 'solid' && (p.group === 'reference' || p.group === 'load' || p.group === 'service' || p.kind === 'path' || p.kind === 'profile'); }

export function partColor(p) {
  if (p.color) return p.color;
  if (p.op === 'cut') return GROUPS.cut.color;
  if (p.group === 'reference' || p.group === 'service' || p.group === 'load' || p.group === 'door' || p.group === 'trim' || p.group === 'back') return GROUPS[p.group].color;
  const m = MATERIALS[p.material];
  if (p.group === 'custom' && m) return '#' + m.color.toString(16).padStart(6, '0');
  return (GROUPS[p.group] || GROUPS.custom).color;
}

export function fmtSize(p) {
  const b = bbox(p);
  return [0, 1, 2].map(i => fmtNum(b.max[i] - b.min[i])).join(' × ') + ' mm';
}
export function fmtNum(v) { return (Math.round(v * 10) / 10).toString(); }

/** Volume-ish thickness: smallest dimension of a box. */
export function thickness(p) { return Math.min(...p.size); }
