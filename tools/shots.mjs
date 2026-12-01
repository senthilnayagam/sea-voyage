// Screenshot every camera for a vessel/location combo: node tools/shots.mjs <out> <vessel> <loc> [time] [cams]
import { createRequire } from 'node:module'; const { chromium } = (() => { try { return createRequire(import.meta.url)('playwright'); } catch { return createRequire('/opt/npm-tools/')('playwright'); } })();
const [out = 'shots/x', vessel = 'yacht', loc = 'med', time = 'golden', cams = 'hero,wide,ground,away,top,sun,deck'] = process.argv.slice(2);
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errs = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errs.push(m.type() + ': ' + m.text()); });
page.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
await page.goto(`http://localhost:5173/?hud=0&warm=60&fixed=1&vessel=${vessel}&loc=${loc}&time=${time}`, { waitUntil: 'load' });
try { await page.waitForFunction(() => window.__worldTaste, null, { timeout: 60000 }); } catch (e) { console.log('NO HOOK', errs.join('\n')); process.exit(1); }
await page.waitForFunction(() => window.__voyage && window.__voyage.warming() <= 0, null, { timeout: 300000 }); await page.waitForTimeout(3000);
const fs = await import('node:fs'); fs.mkdirSync(out, { recursive: true });
for (const c of cams.split(',')) {
  await page.evaluate((c) => window.__worldTaste.setCamera(c), c);
  await page.waitForTimeout(3500);
  await page.screenshot({ path: `${out}/${vessel}-${loc}-${time}-${c}.png` });
}
const fps = await page.evaluate(() => new Promise((r) => { let n = 0; const t0 = performance.now(); const f = () => { n++; if (performance.now() - t0 > 2000) r(n / ((performance.now() - t0) / 1000)); else requestAnimationFrame(f); }; requestAnimationFrame(f); }));
console.log('fps(software)', fps.toFixed(1));
console.log([...new Set(errs)].slice(0, 15).join('\n'));
await browser.close();
