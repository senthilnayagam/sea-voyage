// node tools/snap.mjs out.png "<query>" "<js to eval before shot>" [waitms]
import { createRequire } from 'node:module'; const { chromium } = (() => { try { return createRequire(import.meta.url)('playwright'); } catch { return createRequire('/opt/npm-tools/')('playwright'); } })();
const [out, q, js = '', wait = '3000'] = process.argv.slice(2);
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
const errs = []; page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text().slice(0, 300)); if (m.type() === 'log') console.log('log:', m.text().slice(0, 500)); });
await page.goto('http://localhost:5173/?hud=0&' + q, { waitUntil: 'load' });
await page.waitForFunction(() => window.__voyage, null, { timeout: 60000 }); await page.waitForTimeout(4000);
if (js) await page.evaluate(js);
await page.waitForTimeout(+wait);
await page.screenshot({ path: out });
console.log([...new Set(errs)].slice(0, 6).join('\n'));
await browser.close();
