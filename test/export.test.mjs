import fs from 'node:fs';
import assert from 'node:assert/strict';
import { cabinetDoc } from '../src/model/cabinet.js';
import { panelSchedule, otherItems, sheetSummary, outlineLoops } from '../src/export/panels.js';
import { quotePdf, dxfZip } from '../src/export/pack.js';

// outline with a corner notch is an L-shape of 6 points
const L = outlineLoops(100, 50, [{ u0: 0, v0: 0, u1: 20, v1: 10 }]);
assert.equal(L.outer.length, 6); assert.equal(L.inner.length, 0);
const O = outlineLoops(100, 50, [{ u0: 40, v0: 20, u1: 60, v1: 30 }]);
assert.equal(O.outer.length, 4); assert.equal(O.inner.length, 1);

const doc = cabinetDoc();
const sch = panelSchedule(doc);
for (const g of sch) console.log(g.id, g.names.join('; ').slice(0, 50).padEnd(50), g.matName, g.T, g.Lu, 'x', g.Lv, 'qty', g.qty, '|', g.work.join('; '));
console.log(otherItems(doc));
console.log(sheetSummary(sch));
const find = n => sch.find(g => g.names.includes(n));
const tvShelf = find('TV shelf (box top)');
assert.ok(tvShelf.pockets.some(p => p.depth === 6 && p.face === 'B'), 'TV shelf has the angle rebate underneath');
assert.ok(tvShelf.holes.filter(h => h.d === 10).length === 3, 'three 10 mm lead holes');
assert.ok(find('Back panel 1 (toy storage)').notched, 'back panel notch');
assert.ok(find('TV bay back board').holes.length === 3, 'board holes');
const out = process.argv[2] || '/tmp';
const { bytes } = quotePdf(doc, { link: 'https://claude.ai/artifact/example' });
fs.writeFileSync(out + '/pack.pdf', bytes);
fs.writeFileSync(out + '/panels.zip', dxfZip(doc));
console.log('export ok', bytes.length, 'bytes pdf');
