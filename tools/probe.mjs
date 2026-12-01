import { createRequire } from 'node:module'; const { chromium } = (() => { try { return createRequire(import.meta.url)('playwright'); } catch { return createRequire('/opt/npm-tools/')('playwright'); } })();
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
page.on('pageerror', (e) => console.log('pageerror', e.message));
await page.goto('http://localhost:5173/?hud=0&vessel=yacht&loc=med', { waitUntil: 'load' });
await page.waitForFunction(() => window.__voyage, null, { timeout: 60000 }); await page.waitForTimeout(5000);
const r = await page.evaluate(() => {
  const V = window.__voyage, rt = V.bedRT, R = V.renderer;
  const buf = new Uint16Array(4 * 4);
  const out = [];
  const half = (h) => { const s = (h & 0x8000) ? -1 : 1, e = (h >> 10) & 0x1f, f = h & 0x3ff; return e === 0 ? s * Math.pow(2, -14) * (f / 1024) : e === 31 ? NaN : s * Math.pow(2, e - 15) * (1 + f / 1024); };
  for (const [x, y] of [[256, 256], [10, 10], [500, 500], [100, 400], [400, 100]]) { R.readRenderTargetPixels(rt, x, y, 1, 1, buf); out.push([x, y, half(buf[0]), half(buf[3])]); }
  const gl = R.getContext(); return { out, floatBlend: !!gl.getExtension('EXT_float_blend'), cbf: !!gl.getExtension('EXT_color_buffer_float'), clip: !!gl.getExtension('EXT_clip_control'), chunks: V.land.chunks.size };
});
console.log(JSON.stringify(r));
await browser.close();
