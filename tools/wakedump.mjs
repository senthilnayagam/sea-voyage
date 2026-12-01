import { createRequire } from 'node:module'; const { chromium } = (() => { try { return createRequire(import.meta.url)('playwright'); } catch { return createRequire('/opt/npm-tools/')('playwright'); } })();
import fs from 'node:fs';
const [vessel='yacht'] = process.argv.slice(2);
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 320, height: 200 } });
await page.goto(`http://localhost:5173/?hud=0&warm=30&fixed=1&vessel=${vessel}&loc=med`, { waitUntil: 'load' });
await page.waitForFunction(() => window.__voyage, null, { timeout: 60000 }); await page.waitForFunction(() => window.__voyage.warming() <= 0, null, { timeout: 300000 }); await page.waitForTimeout(2000);
const url = await page.evaluate(() => {
  const V = window.__voyage, R = V.renderer, rt = V.wake.rt; const N = 1024; const buf = new Uint16Array(N * N * 4); R.readRenderTargetPixels(rt, 0, 0, N, N, buf);
  const half = (h) => { const s = (h & 0x8000) ? -1 : 1, e = (h >> 10) & 0x1f, f = h & 0x3ff; return e === 0 ? s * Math.pow(2, -14) * (f / 1024) : s * Math.pow(2, e - 15) * (1 + f / 1024); };
  const c = document.createElement('canvas'); c.width = c.height = N; const ctx = c.getContext('2d'); const img = ctx.createImageData(N, N);
  let mx = 0; for (let i = 0; i < N * N; i++) mx = Math.max(mx, Math.abs(half(buf[i * 4])));
  for (let i = 0; i < N * N; i++) { const h = half(buf[i * 4]) / (mx || 1), f = half(buf[i * 4 + 1]); img.data[i * 4] = 128 + h * 127; img.data[i * 4 + 1] = 128 + h * 127 ; img.data[i * 4 + 2] = Math.min(255, f * 255); img.data[i * 4 + 3] = 255; }
  ctx.putImageData(img, 0, 0); console.log('max', mx, 'u', V.vessel.u, 'crumbs', V.wake.crumbs.length); return c.toDataURL();
});
fs.writeFileSync('/tmp/wake.png', Buffer.from(url.split(',')[1], 'base64'));
await browser.close();
