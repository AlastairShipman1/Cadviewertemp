import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('/opt/node-tools/node_modules/playwright/index.js');
const out = process.argv[2] || '/tmp/claude-0/s/785119186246/scratchpad/shots';
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1400, height: 860 } });
const errs = [];
page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errs.push(m.type() + ': ' + m.text()); });
page.on('pageerror', e => errs.push('pageerror: ' + e.message));
await page.goto('file://' + process.cwd() + '/dist/index.html');
await page.waitForTimeout(2500);
await page.screenshot({ path: out + '/01-load.png' });
// select TV shelf from tree
await page.click('#tree .row:has-text("TV shelf")');
await page.waitForTimeout(500);
await page.screenshot({ path: out + '/02-select.png' });
const info = await page.evaluate(() => ({ sel: app.state.selection, handles: app.interact.handles.length, labels: app.vp.labels.length }));
console.log('after select', info);
// drag the top face handle (z+) upward
const pos = await page.evaluate(() => {
  const h = app.interact.handles.find(h => h.userData.kind === 'face' && h.userData.axis === 2 && h.userData.side === 1);
  const s = app.vp.screen(h.position.toArray());
  const r = app.vp.canvas.getBoundingClientRect();
  return { x: s.x + r.left, y: s.y + r.top };
});
await page.mouse.move(pos.x, pos.y);
await page.mouse.down();
for (let i = 1; i <= 10; i++) { await page.mouse.move(pos.x, pos.y - i * 6); await page.waitForTimeout(30); }
await page.screenshot({ path: out + '/03-drag.png' });
await page.mouse.up();
await page.waitForTimeout(300);
console.log('after drag', await page.evaluate(() => { const p = app.doc.parts.find(p => p.name.startsWith('TV shelf')); return { pos: p.pos, size: p.size, undo: app.undo.length, last: app.lastOp && app.lastOp.op.ops }; }));
// analysis
await page.click('button[title="Run the structural analysis"]');
await page.waitForFunction(() => app.results, null, { timeout: 60000 });
await page.waitForTimeout(800);
console.log('fe', await page.evaluate(() => ({ ok: app.results.ok, max: app.results.maxDisp, ms: app.results.elapsed, warn: app.results.warnings, err: app.results.error })));
await page.screenshot({ path: out + '/04-fe.png' });
console.log('errors:', errs.slice(0, 20));
await browser.close();
