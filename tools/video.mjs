#!/usr/bin/env node
// Record Voyage to a video file at a chosen resolution and frame rate.
//
//   npm run video -- --width 1920 --height 1080 --fps 60 --seconds 10
//   npm run video -- --res 3840x2160 --fps 30 --seconds 20 --vessel tallship --loc fjord --time sunset --cam chase
//
// Every frame advances the world by exactly 1/fps seconds and is captured before the next one, so the video is
// perfectly smooth at the requested rate no matter how long each frame takes to render. Frames are piped to
// ffmpeg (H.264, or --codec prores for editing). The video has no sound: browsers can't export the Web Audio mix
// frame-locked.
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VESSELS = ['fishing', 'yacht', 'tallship', 'launch', 'liner'];
const LOCS = ['tropical', 'med', 'india', 'atlantic', 'fjord'];
const TIMES = ['golden', 'sunset', 'dusk', 'night', 'dawn', 'morning', 'day'];
const CAMS = ['director', 'chase', 'water', 'cliff', 'deck', 'rail', 'top', 'headland'];

// ---------- arguments ----------
const args = process.argv.slice(2);
const opt = { width: 1920, height: 1080, fps: 60, seconds: 10, vessel: 'yacht', loc: 'med', time: 'golden', cam: 'director',
  warm: 20, out: '', crf: 16, codec: 'h264', headed: false, build: true, keepFrames: false, seed: '' };
const help = () => {
  console.log(`Usage: npm run video -- [options]

  --width <px> --height <px>   output resolution (default 1920x1080)
  --res <WxH>                  same, in one go, e.g. --res 3840x2160
  --fps <n>                    frames per second (default 60)
  --seconds <s>                length (default 10); or --frames <n>
  --vessel <name>              ${VESSELS.join(' | ')} (default yacht)
  --loc <name>                 ${LOCS.join(' | ')} (default med)
  --time <name>                ${TIMES.join(' | ')} (default golden)
  --cam <name>                 ${CAMS.join(' | ')} (default director: cuts every 6-10 s)
  --warm <s>                   seconds sailed before recording starts, so the wake is formed (default 20)
  --out <file>                 output file (default recordings/voyage-<vessel>-<loc>-<WxH>-<fps>fps.mp4)
  --crf <n>                    H.264 quality, lower is better (default 16)
  --codec h264|prores          prores writes a .mov for editing
  --headed                     show the browser window while recording
  --no-build                   use the existing dist/index.html instead of building first
  --keep-frames                also keep the PNG frames next to the video
`);
  process.exit(0);
};
for (let i = 0; i < args.length; i++) {
  const a = args[i], v = args[i + 1];
  const take = () => { i++; if (v === undefined) { console.error(`missing value for ${a}`); process.exit(2); } return v; };
  if (a === '--help' || a === '-h') help();
  else if (a === '--res') { const [w, h] = take().toLowerCase().split('x').map(Number); opt.width = w; opt.height = h; }
  else if (a === '--frames') opt.frames = +take();
  else if (a === '--headed') opt.headed = true;
  else if (a === '--no-build') opt.build = false;
  else if (a === '--keep-frames') opt.keepFrames = true;
  else if (a.startsWith('--')) { const k = a.slice(2).replace(/-(\w)/g, (_, c) => c.toUpperCase()); if (!(k in opt)) { console.error(`unknown option ${a} (try --help)`); process.exit(2); } opt[k] = typeof opt[k] === 'number' ? +take() : take(); }
}
const bad = (cond, msg) => { if (cond) { console.error(msg); process.exit(2); } };
bad(!(opt.width >= 16 && opt.height >= 16), 'width and height must be at least 16');
bad(opt.width % 2 || opt.height % 2, 'width and height must be even numbers (H.264 needs it)');
bad(!(opt.fps > 0 && opt.fps <= 240), 'fps must be between 1 and 240');
bad(!VESSELS.includes(opt.vessel), `--vessel must be one of ${VESSELS.join(', ')}`);
bad(!LOCS.includes(opt.loc), `--loc must be one of ${LOCS.join(', ')}`);
bad(!TIMES.includes(opt.time), `--time must be one of ${TIMES.join(', ')}`);
bad(!CAMS.includes(opt.cam), `--cam must be one of ${CAMS.join(', ')}`);
const frames = opt.frames || Math.round(opt.seconds * opt.fps);
const ext = opt.codec === 'prores' ? 'mov' : 'mp4';
const out = path.resolve(opt.out || path.join(root, 'recordings', `voyage-${opt.vessel}-${opt.loc}-${opt.width}x${opt.height}-${opt.fps}fps.${ext}`));
fs.mkdirSync(path.dirname(out), { recursive: true });

// ---------- tools ----------
const ffmpegOk = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0;
bad(!ffmpegOk, 'ffmpeg not found. Install it (macOS: brew install ffmpeg) and run again.');
let playwright;
try { playwright = createRequire(path.join(root, 'package.json'))('playwright'); }
catch { console.error('Playwright is not installed. Run: npm install'); process.exit(2); }

if (opt.build) {
  console.log('Building dist/index.html ...');
  const r = spawnSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['vite', 'build'], { cwd: root, stdio: 'inherit' });
  bad(r.status !== 0, 'build failed');
}
const page = path.join(root, 'dist', 'index.html');
bad(!fs.existsSync(page), 'dist/index.html not found: run without --no-build');

// ---------- browser ----------
// Prefer the installed Google Chrome (real GPU); fall back to Playwright's Chromium.
const gpuArgs = ['--ignore-gpu-blocklist', '--enable-gpu-rasterization', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'];
if (process.platform === 'darwin') gpuArgs.push('--use-angle=metal');
let browser;
for (const channel of ['chrome', undefined]) {
  try { browser = await playwright.chromium.launch({ channel, headless: !opt.headed, args: gpuArgs }); break; }
  catch (e) { if (channel === undefined) { console.error('Could not start a browser. Run: npx playwright install chromium'); process.exit(2); } }
}
const ctx = await browser.newContext({ viewport: { width: opt.width, height: opt.height }, deviceScaleFactor: 1 });
const tab = await ctx.newPage();
const errors = [];
tab.on('pageerror', (e) => errors.push(e.message));
const q = new URLSearchParams({ hud: '0', auto: '1', record: '1', capture: '1', fixed: String(opt.fps), warm: String(opt.warm),
  vessel: opt.vessel, loc: opt.loc, time: opt.time, sound: '0', ...(opt.cam === 'director' ? { director: '1' } : {}) });
await tab.goto(`${pathToFileURL(page).href}?${q}`);
await tab.waitForFunction(() => window.__voyage && window.__voyage.advance, null, { timeout: 120000 });
const gpu = await tab.evaluate(() => window.__voyage.gpu());
console.log(`Renderer: ${gpu}`);
if (/swiftshader|llvmpipe|software/i.test(gpu)) console.log('  (software rendering: this will be slow; try --headed to use the GPU)');

// sail the warm-up, then frame the chosen camera
await tab.evaluate(({ cam, seconds }) => {
  const V = window.__voyage; V.advance();
  if (cam === 'director') { V.director.setMode('director'); return; }
  const [shot, which] = cam === 'rail' ? ['deck', 'rail'] : cam === 'deck' ? ['deck', 'helm'] : cam === 'headland' ? ['headland'] : [cam];
  V.director.mode = 'director';                       // one eased move across the whole clip
  V.director.cut(shot, { dur: seconds + 1, which, hero: shot === 'chase' });
}, { cam: opt.cam, seconds: frames / opt.fps });

// ---------- encode ----------
const enc = opt.codec === 'prores'
  ? ['-c:v', 'prores_ks', '-profile:v', '3', '-pix_fmt', 'yuv422p10le']
  : ['-c:v', 'libx264', '-preset', 'slow', '-crf', String(opt.crf), '-pix_fmt', 'yuv420p', '-movflags', '+faststart'];
const ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(opt.fps), '-c:v', 'png', '-i', '-', ...enc, '-r', String(opt.fps), out], { stdio: ['pipe', 'inherit', 'inherit'] });
const framesDir = opt.keepFrames ? out.replace(/\.\w+$/, '-frames') : null;
if (framesDir) fs.mkdirSync(framesDir, { recursive: true });

console.log(`Recording ${frames} frames (${(frames / opt.fps).toFixed(1)} s) at ${opt.width}x${opt.height}, ${opt.fps} fps -> ${path.relative(process.cwd(), out)}`);
const t0 = Date.now();
for (let i = 0; i < frames; i++) {
  const b64 = await tab.evaluate(() => { window.__voyage.advance(); return document.querySelector('canvas').toDataURL('image/png').split(',')[1]; });
  const png = Buffer.from(b64, 'base64');
  if (!ff.stdin.write(png)) await new Promise((r) => ff.stdin.once('drain', r));
  if (framesDir) fs.writeFileSync(path.join(framesDir, `${String(i).padStart(5, '0')}.png`), png);
  if (i % Math.max(1, Math.round(opt.fps / 2)) === 0 || i === frames - 1) {
    const el = (Date.now() - t0) / 1000, eta = (el / (i + 1)) * (frames - i - 1);
    process.stdout.write(`\r  frame ${i + 1}/${frames}  ${((i + 1) / el).toFixed(1)} frames/s  ~${Math.ceil(eta)} s left   `);
  }
}
ff.stdin.end();
await new Promise((r) => ff.on('close', r));
await browser.close();
console.log(`\nDone: ${out}`);
if (errors.length) console.log(`Page errors:\n  ${[...new Set(errors)].join('\n  ')}`);
