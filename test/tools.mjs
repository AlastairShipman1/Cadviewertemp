import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('/opt/node-tools/node_modules/playwright/index.js');
const out = '/tmp/claude-0/s/785119186246/scratchpad/shots';
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1400, height: 860 } });
const errs = [];
page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
page.on('pageerror', e => errs.push('pageerror: ' + e.message + '\n' + e.stack));
await page.goto('file://' + process.cwd() + '/dist/index.html');
await page.waitForTimeout(2000);
const screenOf = async p => page.evaluate(p => { const s = app.vp.screen(p); const r = app.vp.canvas.getBoundingClientRect(); return { x: s.x + r.left, y: s.y + r.top }; }, p);
await page.click('button[data-view="front"]');
await page.waitForTimeout(400);
// --- shelf tool: point on back panel inside right column at z=1200
await page.keyboard.press('s');
let pt = await screenOf([1549, 364, 1200]);
await page.mouse.move(pt.x, pt.y); await page.waitForTimeout(200);
await page.mouse.move(pt.x + 1, pt.y); await page.waitForTimeout(300);
console.log('hint:', await page.textContent('#hint'));
await page.screenshot({ path: out + '/10-shelf-preview.png' });
await page.mouse.click(pt.x + 1, pt.y); await page.waitForTimeout(300);
console.log('new part:', await page.evaluate(() => { const p = app.byId(app.state.selection[0]); return p && [p.name, p.pos, p.size]; }));
await page.screenshot({ path: out + '/11-shelf-added.png' });
// type a gap
const labels = await page.$$eval('.dim', els => els.map(e => e.textContent));
console.log('labels', labels);
// --- measure
await page.keyboard.press('m');
let a = await screenOf([18, 0, 1324]), b = await screenOf([184, 0, 1534]);
await page.mouse.click(a.x, a.y); await page.waitForTimeout(150);
await page.mouse.click(b.x, b.y); await page.waitForTimeout(250);
console.log('measure:', await page.textContent('#hint'));
await page.keyboard.press('Escape');
// --- split + merge via API-ish clicks: select TV shelf, split tool
await page.keyboard.press('x');
pt = await screenOf([825, 0, 975]);
await page.mouse.move(pt.x, pt.y); await page.waitForTimeout(150); await page.mouse.move(pt.x + 1, pt.y); await page.waitForTimeout(300);
await page.mouse.click(pt.x + 1, pt.y); await page.waitForTimeout(300);
const sel = await page.evaluate(() => app.state.selection.map(id => app.byId(id).name + ' ' + app.byId(id).size.join('x')));
console.log('after split:', sel);
await page.click('#mMerge'); await page.waitForTimeout(300);
console.log('after merge:', await page.evaluate(() => app.state.selection.map(id => app.byId(id).name + ' ' + app.byId(id).size.join('x'))));
// --- point load on the upper shelf front centre
await page.keyboard.press('p');
pt = await screenOf([825, 2, 1762]);
await page.click('button[data-view="iso"]'); await page.waitForTimeout(300);
pt = await screenOf([825, 60, 1762]);
await page.mouse.move(pt.x, pt.y); await page.waitForTimeout(150); await page.mouse.move(pt.x + 1, pt.y); await page.waitForTimeout(300);
console.log('hint:', await page.textContent('#hint'));
await page.mouse.click(pt.x + 1, pt.y); await page.waitForTimeout(300);
console.log('loads:', await page.evaluate(() => app.doc.loads.map(l => [l.name, l.pos, l.F, app.byId(l.partId).name])));
// --- load block on box bottom shelf
await page.keyboard.press('l');
pt = await screenOf([1300, 150, 756]);
await page.mouse.move(pt.x, pt.y); await page.waitForTimeout(150); await page.mouse.move(pt.x + 1, pt.y); await page.waitForTimeout(300);
console.log('hint:', await page.textContent('#hint'));
await page.mouse.click(pt.x + 1, pt.y); await page.waitForTimeout(300);
// versions
await page.click('#tabs button[data-tab="versions"]');
await page.fill('#vName', 'with extra shelf');
await page.click('#vSave');
await page.waitForTimeout(200);
// run analysis
await page.click('button[title="Run the structural analysis"]');
await page.waitForFunction(() => app.results && !app.feBusy, null, { timeout: 60000 });
await page.waitForTimeout(500);
console.log('fe', await page.evaluate(() => ({ ok: app.results.ok, max: app.results.maxDisp.toFixed(3), on: app.byId(app.results.maxDispPart).name, kg: (app.results.totalLoad / 9.81).toFixed(1), warn: app.results.warnings, s: (app.results.elapsed / 1000).toFixed(1) })));
await page.screenshot({ path: out + '/12-fe.png' });
// stress mode
await page.selectOption('#fMode', 'stress'); await page.waitForTimeout(300);
await page.screenshot({ path: out + '/13-fe-stress.png' });
// undo chain
await page.click('#legClose');
for (let i = 0; i < 3; i++) await page.keyboard.press('Control+z');
console.log('undo ok, parts', await page.evaluate(() => app.doc.parts.length));
// mobile
await page.setViewportSize({ width: 390, height: 844 });
await page.waitForTimeout(600);
await page.screenshot({ path: out + '/14-mobile.png' });
await page.click('#tabs button[data-tab="parts"]'); await page.waitForTimeout(300);
await page.screenshot({ path: out + '/15-mobile-parts.png' });
console.log('errors:', errs);
await browser.close();
