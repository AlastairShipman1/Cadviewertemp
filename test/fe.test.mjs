import { analyze } from '../src/fe/analysis.js';
import assert from 'node:assert/strict';

const steel = { E: 210000, nu: 0.3, rho: 7850, strength: 275, kdef: 0 };
let fails = 0;
function check(name, got, want, tol) {
  const err = Math.abs(got - want) / Math.abs(want);
  const ok = err <= tol;
  if (!ok) fails++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}: got ${got.toFixed(4)}, expected ${want.toFixed(4)} (${(err * 100).toFixed(2)}%)`);
}
const box = (id, min, max, extra = {}) => ({ id, name: id, kind: 'box', min, max, mat: steel, ...extra });
const fixLine = (partId, y, xs, z = 0) => xs.map(x => ({ pos: [x, y, z], partId, type: 'fix' }));
const opts = { h: 25, selfWeight: false, floor: false };
const tipNode = (r, p) => {
  // displacement at node nearest p
  let best = 0, bd = Infinity;
  for (let n = 0; n < r.disp.length; n++) {
    const d = (r.pos[3 * n] - p[0]) ** 2 + (r.pos[3 * n + 1] - p[1]) ** 2 + (r.pos[3 * n + 2] - p[2]) ** 2;
    if (d < bd) { bd = d; best = n; }
  }
  return [r.U[6 * best], r.U[6 * best + 1], r.U[6 * best + 2]];
};
const xs = [0, 25, 50, 75, 100];

// 1. Out-of-plane cantilever: 100 wide, 10 thick, 1000 long
{
  const r = analyze({ parts: [box('P', [0, 0, 0], [100, 10, 1000])], supports: fixLine('P', 5, xs), pointLoads: [{ pos: [50, 5, 1000], F: [0, 100, 0], partId: 'P' }], options: opts });
  const I = 100 * 10 ** 3 / 12;
  check('plate cantilever, out of plane', tipNode(r, [50, 5, 1000])[1], 100 * 1000 ** 3 / (3 * 210000 * I), 0.03);
}
// 2. In-plane cantilever (membrane bending, Q6)
{
  const r = analyze({ parts: [box('P', [0, 0, 0], [100, 10, 1000])], supports: fixLine('P', 5, xs), pointLoads: [{ pos: [50, 5, 1000], F: [1000, 0, 0], partId: 'P' }], options: opts });
  const I = 10 * 100 ** 3 / 12, G = 210000 / 2.6;
  check('plate cantilever, in plane', tipNode(r, [50, 5, 1000])[0], 1000 * 1000 ** 3 / (3 * 210000 * I) + 1000 * 1000 / (5 / 6 * G * 1000), 0.03);
}
// 3. Beam cantilever 40x40
{
  const r = analyze({ parts: [box('B', [0, 0, 0], [40, 40, 1000])], supports: [{ pos: [20, 20, 0], partId: 'B', type: 'fix' }], pointLoads: [{ pos: [20, 20, 1000], F: [100, 0, 0], partId: 'B' }], options: opts });
  assert.equal(r.stats.beams > 0, true);
  check('beam cantilever', tipNode(r, [20, 20, 1000])[0], 100 * 1e9 / (3 * 210000 * 40 ** 4 / 12), 0.01);
}
// 4. Simply supported square plate, uniform load (Timoshenko: w = 0.00406 q a^4 / D)
{
  const sup = [];
  for (let s = 0; s <= 1000; s += 50) for (const [x, y] of [[s, 0], [s, 1000], [0, s], [1000, s]]) sup.push({ pos: [x, y, 5], partId: 'S', type: 'pin' });
  const r = analyze({ parts: [box('S', [0, 0, 0], [1000, 1000, 10])], supports: sup, masses: [{ id: 'm', name: 'load', min: [0, 0, 10], max: [1000, 1000, 100], mass: 100 }], options: { ...opts, h: 50 } });
  const q = 100 * 9.81 / 1e6, D = 210000 * 1000 / (12 * (1 - 0.09));
  check('SS square plate, uniform load', -tipNode(r, [500, 500, 5])[2], 0.00406 * q * 1e12 / D, 0.03);
  check('load total', r.totalLoad, 981, 1e-6);
}
// 5. Same cantilever as 1, built from two boards butt-jointed at z=500 (tests edge ties)
{
  const r = analyze({ parts: [box('A', [0, 0, 0], [100, 10, 500]), box('B', [0, 0, 500], [100, 10, 1000])], supports: fixLine('A', 5, xs), pointLoads: [{ pos: [50, 5, 1000], F: [0, 100, 0], partId: 'B' }], options: opts });
  check('butt-jointed cantilever', tipNode(r, [50, 5, 1000])[1], 100 * 1e9 / (3 * 210000 * 100 * 1000 / 12), 0.03);
}
// 6. Two 5 mm boards laminated face to face act as one 10 mm board (tests offset ties)
{
  const r = analyze({ parts: [box('A', [0, 0, 0], [100, 5, 1000]), box('B', [0, 5, 0], [100, 10, 1000])], supports: [...fixLine('A', 2.5, xs), ...fixLine('B', 7.5, xs)], pointLoads: [{ pos: [50, 7.5, 1000], F: [0, 100, 0], partId: 'B' }], options: opts });
  check('laminated pair = single board', tipNode(r, [50, 7.5, 1000])[1], 100 * 1e9 / (3 * 210000 * 100 * 1000 / 12), 0.04);
}
// 7. T-joint: shelf cantilevered rigidly off a stiff wall; compare to plain cantilever 400 long
{
  const wall = box('W', [0, 0, 0], [20, 200, 600], { mat: { ...steel, E: 210000 * 1000 } });
  const sup = [];
  for (let y = 0; y <= 200; y += 25) for (const z of [0, 300, 600]) sup.push({ pos: [10, y, z], partId: 'W', type: 'fix' });
  const shelf = box('S', [20, 0, 290], [420, 200, 300]);
  const r = analyze({ parts: [wall, shelf], supports: sup, pointLoads: [{ pos: [420, 100, 295], F: [0, 0, -100], partId: 'S' }], options: opts });
  // shelf effectively spans 410 (extended to the wall mid-plane at x=10)
  const I = 200 * 10 ** 3 / 12;
  check('T-joint cantilever shelf', -tipNode(r, [420, 100, 295])[2], 100 * 410 ** 3 / (3 * 210000 * I), 0.05);
}
// 8. Floating part is reported, not fatal
{
  const r = analyze({ parts: [box('A', [0, 0, 0], [100, 10, 500]), box('F', [300, 0, 0], [400, 10, 500])], supports: fixLine('A', 5, xs), pointLoads: [{ pos: [50, 5, 500], F: [0, 10, 0], partId: 'A' }], options: opts });
  assert.ok(r.ok);
  assert.ok(r.warnings.some(w => w.includes('F: not connected')), 'floating warning');
  console.log('PASS  floating part warning');
}
if (fails) { console.log(`${fails} failed`); process.exit(1); }
console.log('all FE tests passed');
