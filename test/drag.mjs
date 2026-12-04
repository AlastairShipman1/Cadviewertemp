import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('/opt/node-tools/node_modules/playwright/index.js');
const out = '/tmp/claude-0/s/785119186246/scratchpad/shots';
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1400, height: 860 } });
const errs = [];
page.on('pageerror', e => errs.push('pageerror: ' + e.message + '\n' + e.stack));
page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
await page.goto('file://' + process.cwd() + '/dist/index.html');
await page.waitForTimeout(1800);
const screenOf = async p => page.evaluate(p => { const s = app.vp.screen(p); const r = app.vp.canvas.getBoundingClientRect(); return { x: s.x + r.left, y: s.y + r.top }; }, p);
const part = n => page.evaluate(n => { const p = app.doc.parts.find(p => p.name === n); return [p.pos, p.size]; }, n);
const hover = async pt => { await page.mouse.move(pt.x, pt.y); await page.waitForTimeout(100); await page.mouse.move(pt.x + 1, pt.y); await page.waitForTimeout(250); };
await page.click('button[data-view="front"]'); await page.waitForTimeout(300);
// select column R shelf 1 by clicking it in the viewport
let pt = await screenOf([1596, 220, 1333]);
await page.mouse.click(pt.x, pt.y); await page.waitForTimeout(300);
console.log('selected', await page.evaluate(() => app.state.selection.map(id => app.byId(id).name)));
await page.keyboard.press('Shift+F'); await page.waitForTimeout(600);
// body drag down 40px (grab away from the dimension tags)
pt = await screenOf([1534, 220, 1333]);
await page.mouse.move(pt.x, pt.y); await page.mouse.down();
for (let i = 1; i <= 8; i++) { await page.mouse.move(pt.x, pt.y + i * 5); await page.waitForTimeout(25); }
await page.mouse.up(); await page.waitForTimeout(200);
console.log('after body drag', await part('Column R shelf 1'), 'last', await page.inputValue('#lastopVal'));
await page.fill('#lastopVal', '-30'); await page.press('#lastopVal', 'Enter'); await page.waitForTimeout(200);
console.log('after exact', await part('Column R shelf 1'));
console.log('labels', await page.$$eval('#overlay .dim', els => els.map(e => e.textContent)));
const gapBtn = (await page.$$('#overlay .dim.z'))[0];
await gapBtn.click(); await page.waitForTimeout(100);
await page.keyboard.press('Control+a'); await page.keyboard.type('250'); await page.keyboard.press('Enter'); await page.waitForTimeout(250);
console.log('after gap edit', await part('Column R shelf 1'), await page.$$eval('#overlay .dim', els => els.map(e => e.textContent)));
await page.click('button[data-view="front"]'); await page.waitForTimeout(300);
// corner drag on Side R
await page.evaluate(() => app.select([app.doc.parts.find(p => p.name === 'Side R (upper)').id]));
await page.waitForTimeout(200);
const c = await page.evaluate(() => { const h = app.interact.handles.find(h => h.userData.kind === 'corner' && h.userData.sides.join() === '1,-1,1'); const s = app.vp.screen(h.position.toArray()); const r = app.vp.canvas.getBoundingClientRect(); return { x: s.x + r.left, y: s.y + r.top }; });
await page.mouse.move(c.x, c.y); await page.mouse.down();
for (let i = 1; i <= 8; i++) { await page.mouse.move(c.x + i * 4, c.y - i * 3); await page.waitForTimeout(25); }
await page.screenshot({ path: out + '/20-corner.png' });
await page.mouse.up(); await page.waitForTimeout(200);
console.log('after corner', await part('Side R (upper)'), await part('Top panel'));
await page.keyboard.press('Control+z'); await page.waitForTimeout(200);
console.log('after undo', await part('Side R (upper)'));
// hole tool on the TV shelf top
await page.click('button[data-view="iso"]'); await page.waitForTimeout(300);
await page.keyboard.press('h');
await hover(await screenOf([1300, 300, 984]));
console.log('hint', await page.textContent('#hint'));
pt = await screenOf([1300, 300, 984]);
await page.mouse.click(pt.x + 1, pt.y); await page.waitForTimeout(400);
console.log('hole', await page.evaluate(() => { const p = app.byId(app.state.selection[0]); return [p.name, p.pos, p.size, p.axis]; }));
// beam on the back panel in the TV bay
await page.keyboard.press('b');
pt = await screenOf([1450, 461, 1600]);
await hover(pt);
console.log('hint', await page.textContent('#hint'));
await page.mouse.click(pt.x + 1, pt.y); await page.waitForTimeout(300);
await page.screenshot({ path: out + '/21-beam.png' });
await page.keyboard.press('d');
await hover(await screenOf([1450, 461, 1200]));
console.log('hint', await page.textContent('#hint'));
console.log('errors', errs);
await browser.close();
