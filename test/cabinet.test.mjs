import { cabinetDoc } from '../src/model/cabinet.js';
import { buildInput } from '../src/fe/run.js';
import { analyze } from '../src/fe/analysis.js';
import { moveParts, merge, split, smartPlace, gaps, distribute } from '../src/model/ops.js';
import { bbox, clone } from '../src/model/doc.js';
import assert from 'node:assert/strict';

const doc = cabinetDoc();
const P = (d, n) => d.parts.find(p => p.name === n);
console.log(doc.name, 'parts', doc.parts.length, 'loads', doc.loads.length);
assert.equal(P(doc, 'Side L (upper)').panel, 'Side L', 'L-shaped side marked as one panel');

// --- FE on the full cabinet
for (const h of [100]) {
  doc.fe.h = h;
  const res = analyze(buildInput(doc));
  console.log(`h=${h}`, res.ok, res.stats, 'max', res.maxDisp?.toFixed(3), 'mm on', res.parts[res.maxDispPart]?.name, 'load N', res.totalLoad.toFixed(0));
  assert.ok(res.ok); assert.deepEqual(res.warnings, []);
  assert.equal(res.parts[res.maxDispPart].name, 'TV bay back board', 'the arm load governs');
  assert.ok(res.maxDisp > 0.2 && res.maxDisp < 1.5);
  for (const r of Object.values(res.parts).sort((a, b) => b.maxDisp - a.maxDisp).slice(0, 6)) console.log(' ', r.name.padEnd(46), r.maxDisp.toFixed(3), 'mm', r.maxStress.toFixed(2), 'MPa sf', r.sf.toFixed(1));
}

// --- connected move: TV shelf up 50
{
  const d = clone(doc);
  moveParts(d, [P(d, 'TV shelf (box top)').id], 2, 50, true);
  assert.equal(P(d, 'Box rear web').size[2], 260, 'web stretches');
  assert.equal(P(d, 'Column divider L').pos[2], 1034, 'divider bottom follows');
  assert.equal(P(d, 'Column divider L').size[2], 710);
  assert.equal(P(d, 'TV bay back board').pos[2], 1034);
  assert.equal(P(d, 'Soundbar (1200 x 115 x 87 ref)').pos[2], 1034, 'soundbar rides');
  assert.equal(P(d, 'LED strip - box (under TV shelf)').pos[2], 1010);
  assert.equal(P(d, 'Steel angle L100x50x6 - box: horizontal leg').pos[2], 1016, 'embedded steel leg moves with the shelf');
  assert.equal(P(d, 'Box bottom shelf').pos[2], 738, 'box bottom stays');
  console.log('TV shelf move ok');
}
// --- widen: drag the upper right side +100 (the whole right side follows)
{
  const d = clone(doc);
  moveParts(d, [P(d, 'Side R (upper)').id], 0, 100, true);
  assert.equal(P(d, 'Top panel').size[0], 1764);
  assert.equal(P(d, 'Side R (lower)').pos[0], 1782, 'lower half of the L follows');
  assert.equal(P(d, 'Box bottom shelf').size[0], 1764);
  assert.equal(P(d, 'Column R shelf 1').size[0], 272);
  assert.equal(P(d, 'Cornice (right)').pos[0], 1800);
  console.log('widen ok');
}
// --- merge / split
{
  const d = clone(doc);
  const r = split(d, P(d, 'TV shelf (box top)').id, 0, 850);
  assert.ok(r.ids);
  const m = merge(d, r.ids);
  assert.ok(m.id);
  assert.equal(d.parts.find(p => p.id === m.id).size[0], 1664);
  assert.ok(merge(d, [P(d, 'Side L (lower)').id, P(d, 'Top panel').id]).error);
  console.log('merge/split ok');
}
// --- smart shelf in the right column, gaps and distribute
{
  const d = clone(doc);
  const s = smartPlace(d, 'shelf', { point: [1510, 300, 1200], normal: [1, 0, 0], partId: P(d, 'Column divider R').id });
  const b = bbox(s);
  console.log('new shelf', b.min, b.max);
  assert.deepEqual([b.min[0], b.max[0]], [1510, 1682]);
  const g = gaps(d, P(d, 'Column R shelf 1'));
  console.log('gaps', g.map(x => `${'xyz'[x.axis]}${x.side > 0 ? '+' : '-'} ${x.gap.toFixed(1)}`).join(', '));
  const r = distribute(d, [P(d, 'Column R shelf 1').id, P(d, 'Column R shelf 2').id], 2);
  console.log('distribute gap', r.gap);
}
{
  const d = clone(doc);
  moveParts(d, [P(d, 'Side R (upper)').id], 0, 100, true);
  assert.equal(P(d, 'Cornice (front)').size[0], 1850, 'front cornice stretches');
  assert.equal(P(d, 'Skirting (front)').size[0], 1836, 'front skirting stretches');
  assert.equal(P(d, 'Skirting (right)').pos[0], 1800);
  assert.equal(P(d, 'Cornice (left)').pos[0], -25, 'left cornice stays');
  console.log('mouldings follow ok');
}
console.log('cabinet tests passed');
