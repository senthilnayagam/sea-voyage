import { createRequire } from 'node:module'; const { chromium } = (() => { try { return createRequire(import.meta.url)('playwright'); } catch { return createRequire('/opt/npm-tools/')('playwright'); } })();
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 800, height: 450 } });
const errs = []; page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('NaN')) errs.push(m.text().slice(0, 200)); });
await page.goto('http://localhost:5173/?vessel=fishing&loc=india', { waitUntil: 'load' });
await page.waitForTimeout(6000);
await page.screenshot({ path: '/tmp/start.png' });
await page.click('#go'); await page.waitForTimeout(4000);
for (const k of ['KeyV', 'KeyL', 'Digit2', 'KeyW', 'KeyA', 'KeyH', 'KeyT', 'KeyC']) { await page.keyboard.press(k); await page.waitForTimeout(1500); }
const st = await page.evaluate(() => ({ v: window.__voyage.state.vessel, l: window.__voyage.state.loc, mode: window.__voyage.director.mode, shot: window.__voyage.director.shot }));
console.log(JSON.stringify(st)); console.log('errors:', errs.join(' | ') || 'none');
await page.screenshot({ path: '/tmp/after.png' });
await browser.close();
