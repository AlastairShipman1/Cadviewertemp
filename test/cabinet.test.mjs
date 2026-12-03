import { cabinetDoc } from '../src/model/cabinet.js';
import { buildInput } from '../src/fe/run.js';
import { analyze } from '../src/fe/analysis.js';
import { moveParts, moveFace, merge, split, smartPlace, gaps, distribute } from '../src/model/ops.js';
import { bbox, clone } from '../src/model/doc.js';
import assert from 'node:assert/strict';

const doc = cabinetDoc();
const P = n => doc.parts.find(p => p.name === n);
console.log('parts', doc.parts.length);

// --- FE on the full cabinet at a few mesh sizes
for (const h of [100, 75]) {
  doc.fe.h = h;
  const res = analyze(buildInput(doc));
  console.log(`h=${h}`, res.ok, res.stats, 'max', res.maxDisp?.toFixed(3), 'mm on', res.parts[res.maxDispPart]?.name, 'load N', res.totalLoad.toFixed(0));
  if (h === 75) {
    console.log(res.warnings);
    const worst = Object.values(res.parts).sort((a, b) => b.maxDisp - a.maxDisp).slice(0, 6);
    for (const r of worst) console.log(' ', r.name.padEnd(40), r.maxDisp.toFixed(3), 'mm', r.maxStress.toFixed(2), 'MPa sf', r.sf.toFixed(1));
  }
}

// --- connected move: TV shelf up 50
{
  const d = clone(doc);
  const tv = d.parts.find(p => p.name === 'TV shelf (box top)');
  const m = moveParts(d, [tv.id], 2, 50, true);
  const g = n => d.parts.find(p => p.name === n);
  const names = [...m.moved, ...m.stretched].map(id => d.parts.find(p => p.id === id).name);
  console.log('moved/stretched:', names.join(' | '));
  assert.equal(g('Box rear web').size[2], 260, 'web stretches');
  assert.equal(g('Column divider L').pos[2], 1034, 'divider bottom follows');
  assert.equal(g('Column divider L').size[2], 710);
  assert.equal(g('Steel angle 80x40x6 - horizontal leg').pos[2], 1010, 'angle leg rides');
  assert.equal(g('TV stand foot').pos[2], 1034, 'TV foot rides');
  assert.equal(g('TV body (50in ref)').pos[2], 1074, 'TV rides on foot');
  assert.equal(g('LED strip - box (under TV shelf)').pos[2], 1010);
}
// --- widen: drag right side face +100
{
  const d = clone(doc);
  const sr = d.parts.find(p => p.name === 'Side R');
  moveParts(d, [sr.id], 0, 100, true);
  const g = n => d.parts.find(p => p.name === n);
  assert.equal(g('Top panel').size[0], 1714);
  assert.equal(g('Back panel B').size[0], 907);
  assert.equal(g('Column R shelf 1').size[0], 266);
  assert.equal(g('Cornice (right)').pos[0], 1750);
  console.log('widen ok');
}
// --- merge / split
{
  const d = clone(doc);
  const tv = d.parts.find(p => p.name === 'TV shelf (box top)');
  const r = split(d, tv.id, 0, 825);
  assert.ok(r.ids);
  const m = merge(d, r.ids);
  assert.ok(m.id);
  assert.equal(d.parts.find(p => p.id === m.id).size[0], 1614);
  const bad = merge(d, [d.parts.find(p => p.name === 'Side L').id, d.parts.find(p => p.name === 'Top panel').id]);
  assert.ok(bad.error);
  console.log('merge/split ok');
}
// --- smart shelf in the right column between shelves
{
  const d = clone(doc);
  const div = d.parts.find(p => p.name === 'Column divider R');
  const s = smartPlace(d, 'shelf', { point: [1466, 150, 1200], normal: [1, 0, 0], partId: div.id });
  const b = bbox(s);
  console.log('new shelf', b.min, b.max);
  assert.deepEqual([b.min[0], b.max[0]], [1466, 1632]);
  assert.equal(b.max[1], 364);
  const g = gaps(d, P('Column R shelf 1') && d.parts.find(p => p.name === 'Column R shelf 1'));
  console.log('gaps', g.map(x => `${'xyz'[x.axis]}${x.side > 0 ? '+' : '-'} ${x.gap.toFixed(1)}`).join(', '));
  const r = distribute(d, [d.parts.find(p => p.name === 'Column R shelf 1').id, d.parts.find(p => p.name === 'Column R shelf 2').id], 2);
  console.log('distribute gap', r.gap);
}
console.log('cabinet tests passed');
