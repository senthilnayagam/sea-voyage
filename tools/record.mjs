// Record N consecutive frames at a fixed 1/60 s step (a true 60 fps sequence, however slow the renderer is).
// node tools/record.mjs <tag> <cam> <frames> "<query>"
import { createRequire } from 'node:module'; const { chromium } = (() => { try { return createRequire(import.meta.url)('playwright'); } catch { return createRequire('/opt/npm-tools/')('playwright'); } })();
import fs from 'node:fs';
const [tag, cam, n = '600', q = ''] = process.argv.slice(2);
const dir = `/tmp/rec-${tag}`; fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir);
const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: 640, height: 360 } });
await p.goto(`http://localhost:5173/?hud=0&capture=1&fixed=60&warm=20&${q}`);
await p.waitForFunction(() => window.__voyage && window.__voyage.warming() <= 0, null, { timeout: 300000 });
await p.evaluate((c) => { const [shot, which] = c.split(':'); window.__voyage.director.mode = 'manual'; window.__voyage.director.cut(shot, { dur: 60, which }); }, cam);
await p.exposeFunction('saveFrame', (i, url) => fs.writeFileSync(`${dir}/${String(i).padStart(4, '0')}.png`, Buffer.from(url.split(',')[1], 'base64')));
await p.evaluate(async (n) => { const c = document.querySelector('canvas'); for (let i = 0; i < n; i++) { await new Promise((r) => requestAnimationFrame(() => r())); await window.saveFrame(i, c.toDataURL('image/png')); } }, +n);
await b.close();
console.log('saved', n, 'frames to', dir);
