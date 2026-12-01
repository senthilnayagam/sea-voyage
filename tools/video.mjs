#!/usr/bin/env node
// Record Voyage to a video file at a chosen resolution and frame rate.
//
//   npm run video -- --width 1920 --height 1080 --fps 60 --seconds 10
//   npm run video -- --res 3840x2160 --fps 30 --seconds 20 --vessel tallship --loc fjord --time sunset --cam chase
//   npm run video -- --format prores-hq --res 1920x1080 --fps 24
//   npm run video -- --config video.config.json         (one clip, or a "clips" list rendered in turn)
//
// Every frame advances the world by exactly 1/fps seconds and is captured before the next one, so the video is
// perfectly smooth at the requested rate no matter how long each frame takes to render. Frames are piped to
// ffmpeg in the chosen format (see FORMATS). The video has no sound: browsers can't export the Web Audio mix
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

// ---------- output formats ----------
// name: [file extension, ffmpeg arguments]. The format can also be implied by the --out file extension.
const FORMATS = {
  mp4: ['mp4', (o) => ['-c:v', 'libx264', '-preset', 'slow', '-crf', String(o.crf), '-pix_fmt', 'yuv420p', '-movflags', '+faststart']],
  'mp4-hevc': ['mp4', (o) => ['-c:v', 'libx265', '-preset', 'slow', '-crf', String(o.crf + 4), '-pix_fmt', 'yuv420p', '-tag:v', 'hvc1', '-x265-params', 'log-level=error', '-movflags', '+faststart']],
  'prores-proxy': ['mov', () => ['-c:v', 'prores_ks', '-profile:v', '0', '-pix_fmt', 'yuv422p10le']],
  'prores-lt': ['mov', () => ['-c:v', 'prores_ks', '-profile:v', '1', '-pix_fmt', 'yuv422p10le']],
  prores: ['mov', () => ['-c:v', 'prores_ks', '-profile:v', '2', '-pix_fmt', 'yuv422p10le']],          // ProRes 422
  'prores-hq': ['mov', () => ['-c:v', 'prores_ks', '-profile:v', '3', '-pix_fmt', 'yuv422p10le']],
  'prores-4444': ['mov', () => ['-c:v', 'prores_ks', '-profile:v', '4', '-pix_fmt', 'yuva444p10le']],
  webm: ['webm', (o) => ['-c:v', 'libvpx-vp9', '-crf', String(o.crf + 14), '-b:v', '0', '-row-mt', '1', '-pix_fmt', 'yuv420p']],
  png: ['', null],                                                                                    // a folder of PNG frames
};
const EXT_FORMAT = { '.mp4': 'mp4', '.m4v': 'mp4', '.mov': 'prores-hq', '.webm': 'webm' };

// ---------- options: defaults < config file < command line ----------
const DEFAULTS = { width: 1920, height: 1080, fps: 60, seconds: 10, frames: 0, vessel: 'yacht', loc: 'med', time: 'golden', cam: 'director',
  warm: 20, out: '', crf: 16, format: '', headed: false, build: true, keepFrames: false };
const help = () => {
  console.log(`Usage: npm run video -- [options]

  --config <file.json>         read options from a JSON file (command-line options override it)
  --width <px> --height <px>   output resolution (default 1920x1080)
  --res <WxH>                  same, in one go, e.g. --res 3840x2160
  --fps <n>                    frames per second (default 60)
  --seconds <s>                length (default 10); or --frames <n>
  --vessel <name>              ${VESSELS.join(' | ')} (default yacht)
  --loc <name>                 ${LOCS.join(' | ')} (default med)
  --time <name>                ${TIMES.join(' | ')} (default golden)
  --cam <name>                 ${CAMS.join(' | ')} (default director: cuts every 6-10 s)
  --warm <s>                   seconds sailed before recording starts, so the wake is formed (default 20)
  --format <name>              ${Object.keys(FORMATS).join(' | ')} (default mp4, or implied by --out)
  --out <file>                 output file or folder (default recordings/voyage-<vessel>-<loc>-<WxH>-<fps>fps.<ext>)
  --crf <n>                    quality for mp4 / mp4-hevc / webm, lower is better (default 16)
  --headed                     show the browser window while recording
  --no-build                   use the existing dist/index.html instead of building first
  --keep-frames                also keep the PNG frames next to the video

Config file: the same option names as JSON keys ("res": "3840x2160" works too). To render several clips in one
run, give a "clips" list; each clip inherits the top-level options and can override any of them:
  { "fps": 30, "format": "prores-hq", "clips": [ { "vessel": "yacht", "cam": "chase" }, { "vessel": "liner", "loc": "fjord", "out": "fjord.mov" } ] }
`);
  process.exit(0);
};
const camel = (k) => k.replace(/-(\w)/g, (_, c) => c.toUpperCase());
function normalise(o, where) {
  const out = {};
  for (const [k0, v] of Object.entries(o)) {
    const k = camel(k0);
    if (k === 'clips' || k === 'config') continue;
    if (k === 'res') { const [w, h] = String(v).toLowerCase().split('x').map(Number); out.width = w; out.height = h; continue; }
    if (k === 'codec') { out.format = v === 'prores' ? 'prores-hq' : v === 'h264' ? 'mp4' : v; continue; }   // older name
    if (!(k in DEFAULTS)) { console.error(`unknown option "${k0}" in ${where} (try --help)`); process.exit(2); }
    out[k] = typeof DEFAULTS[k] === 'number' ? +v : typeof DEFAULTS[k] === 'boolean' ? v === true || v === 'true' : v;
  }
  return out;
}
const args = process.argv.slice(2);
const cli = {}; let configPath = null;
for (let i = 0; i < args.length; i++) {
  const a = args[i], v = args[i + 1];
  const take = () => { i++; if (v === undefined) { console.error(`missing value for ${a}`); process.exit(2); } return v; };
  if (a === '--help' || a === '-h') help();
  else if (a === '--config') configPath = take();
  else if (a === '--headed') cli.headed = true;
  else if (a === '--no-build') cli.build = false;
  else if (a === '--keep-frames') cli.keepFrames = true;
  else if (a.startsWith('--')) cli[a.slice(2)] = take();
  else { console.error(`unexpected argument ${a} (try --help)`); process.exit(2); }
}
let fileOpts = {}, clips = [{}];
if (configPath) {
  const full = path.resolve(configPath);
  if (!fs.existsSync(full)) { console.error(`config file not found: ${full}`); process.exit(2); }
  let json; try { json = JSON.parse(fs.readFileSync(full, 'utf8').replace(/^﻿/, '')); } catch (e) { console.error(`could not read ${configPath}: ${e.message}`); process.exit(2); }
  fileOpts = normalise(json, configPath);
  if (Array.isArray(json.clips) && json.clips.length) clips = json.clips.map((c, i) => normalise(c, `${configPath} clips[${i}]`));
}
const cliOpts = normalise(cli, 'the command line');
const jobs = clips.map((c) => ({ ...DEFAULTS, ...fileOpts, ...c, ...cliOpts }));
if (jobs.length > 1 && cliOpts.out) { console.error('--out on the command line would make every clip write the same file: set "out" per clip in the config'); process.exit(2); }

function validate(o) {
  const bad = (cond, msg) => { if (cond) { console.error(msg); process.exit(2); } };
  if (!o.format) o.format = EXT_FORMAT[path.extname(o.out || '').toLowerCase()] || 'mp4';
  bad(!(o.format in FORMATS), `--format must be one of ${Object.keys(FORMATS).join(', ')}`);
  bad(!(o.width >= 16 && o.height >= 16), 'width and height must be at least 16');
  bad(o.format !== 'png' && (o.width % 2 || o.height % 2), 'width and height must be even numbers for video formats');
  bad(!(o.fps > 0 && o.fps <= 240), 'fps must be between 1 and 240');
  bad(!VESSELS.includes(o.vessel), `vessel must be one of ${VESSELS.join(', ')}`);
  bad(!LOCS.includes(o.loc), `loc must be one of ${LOCS.join(', ')}`);
  bad(!TIMES.includes(o.time), `time must be one of ${TIMES.join(', ')}`);
  bad(!CAMS.includes(o.cam), `cam must be one of ${CAMS.join(', ')}`);
  o.frames = o.frames || Math.round(o.seconds * o.fps);
  const ext = FORMATS[o.format][0];
  const name = `voyage-${o.vessel}-${o.loc}-${o.width}x${o.height}-${o.fps}fps`;
  o.outPath = path.resolve(o.out || path.join(root, 'recordings', ext ? `${name}.${ext}` : name));
  return o;
}
jobs.forEach(validate);

// ---------- tools ----------
const fail = (msg) => { console.error(msg); process.exit(2); };
const needFfmpeg = jobs.some((j) => j.format !== 'png');
if (needFfmpeg) {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-encoders'], { encoding: 'utf8' });
  if (r.status !== 0) fail('ffmpeg not found. Install it (macOS: brew install ffmpeg) and run again.');
  const codecOf = { mp4: 'libx264', 'mp4-hevc': 'libx265', webm: 'libvpx-vp9' };
  for (const j of jobs) {
    const c = j.format.startsWith('prores') ? 'prores_ks' : codecOf[j.format];
    if (c && !r.stdout.includes(` ${c} `)) fail(`this ffmpeg has no ${c} encoder, needed for --format ${j.format}`);
  }
}
let playwright;
try { playwright = createRequire(path.join(root, 'package.json'))('playwright'); }
catch { fail('Playwright is not installed. Run: npm install'); }

if (jobs.some((j) => j.build)) {
  console.log('Building dist/index.html ...');
  const r = spawnSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['vite', 'build'], { cwd: root, stdio: 'inherit' });
  if (r.status !== 0) fail('build failed');
}
const page = path.join(root, 'dist', 'index.html');
if (!fs.existsSync(page)) fail('dist/index.html not found: run without --no-build');

// ---------- browser ----------
// Prefer the installed Google Chrome (real GPU); fall back to Playwright's Chromium.
const gpuArgs = ['--ignore-gpu-blocklist', '--enable-gpu-rasterization', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'];
if (process.platform === 'darwin') gpuArgs.push('--use-angle=metal');
let browser;
for (const channel of ['chrome', undefined]) {
  try { browser = await playwright.chromium.launch({ channel, headless: !jobs.some((j) => j.headed), args: gpuArgs }); break; }
  catch (e) { if (channel === undefined) fail('Could not start a browser. Run: npx playwright install chromium'); }
}

async function record(o, n, total) {
  const ctx = await browser.newContext({ viewport: { width: o.width, height: o.height }, deviceScaleFactor: 1 });
  const tab = await ctx.newPage();
  const errors = [];
  tab.on('pageerror', (e) => errors.push(e.message));
  const q = new URLSearchParams({ hud: '0', auto: '1', record: '1', capture: '1', fixed: String(o.fps), warm: String(o.warm),
    vessel: o.vessel, loc: o.loc, time: o.time, sound: '0', ...(o.cam === 'director' ? { director: '1' } : {}) });
  await tab.goto(`${pathToFileURL(page).href}?${q}`);
  await tab.waitForFunction(() => window.__voyage && window.__voyage.advance, null, { timeout: 120000 });
  if (n === 0) {
    const gpu = await tab.evaluate(() => window.__voyage.gpu());
    console.log(`Renderer: ${gpu}`);
    if (/swiftshader|llvmpipe|software/i.test(gpu)) console.log('  (software rendering: this will be slow; try --headed to use the GPU)');
  }
  // sail the warm-up, then frame the chosen camera
  await tab.evaluate(({ cam, seconds }) => {
    const V = window.__voyage; V.advance();
    if (cam === 'director') { V.director.setMode('director'); return; }
    const [shot, which] = cam === 'rail' ? ['deck', 'rail'] : cam === 'deck' ? ['deck', 'helm'] : [cam];
    V.director.mode = 'director';                       // one eased move across the whole clip
    V.director.cut(shot, { dur: seconds + 1, which, hero: shot === 'chase' });
  }, { cam: o.cam, seconds: o.frames / o.fps });

  // ---------- encode ----------
  const isPng = o.format === 'png';
  const framesDir = isPng ? o.outPath : o.keepFrames ? o.outPath.replace(/\.\w+$/, '-frames') : null;
  if (framesDir) fs.mkdirSync(framesDir, { recursive: true });
  else fs.mkdirSync(path.dirname(o.outPath), { recursive: true });
  let ff = null, ffDone = null;
  if (!isPng) {
    ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(o.fps), '-c:v', 'png', '-i', '-',
      ...FORMATS[o.format][1](o), '-r', String(o.fps), o.outPath], { stdio: ['pipe', 'inherit', 'inherit'] });
    ffDone = new Promise((r) => ff.on('close', r));
  }
  const tag = total > 1 ? `[${n + 1}/${total}] ` : '';
  console.log(`${tag}Recording ${o.frames} frames (${(o.frames / o.fps).toFixed(1)} s) at ${o.width}x${o.height}, ${o.fps} fps, ${o.format}: ${o.vessel} / ${o.loc} / ${o.time} / ${o.cam}`);
  console.log(`  -> ${path.relative(process.cwd(), o.outPath) || o.outPath}`);
  const t0 = Date.now();
  for (let i = 0; i < o.frames; i++) {
    const b64 = await tab.evaluate(() => { window.__voyage.advance(); return document.querySelector('canvas').toDataURL('image/png').split(',')[1]; });
    const png = Buffer.from(b64, 'base64');
    if (ff && !ff.stdin.write(png)) await new Promise((r) => ff.stdin.once('drain', r));
    if (framesDir) fs.writeFileSync(path.join(framesDir, `${String(i).padStart(5, '0')}.png`), png);
    if (i % Math.max(1, Math.round(o.fps / 2)) === 0 || i === o.frames - 1) {
      const el = (Date.now() - t0) / 1000, eta = (el / (i + 1)) * (o.frames - i - 1);
      process.stdout.write(`\r  frame ${i + 1}/${o.frames}  ${((i + 1) / el).toFixed(1)} frames/s  ~${Math.ceil(eta)} s left   `);
    }
  }
  if (ff) { ff.stdin.end(); const code = await ffDone; if (code !== 0) fail(`\nffmpeg failed (exit ${code})`); }
  await ctx.close();
  console.log(`\n  done: ${o.outPath}`);
  if (errors.length) console.log(`  page errors:\n    ${[...new Set(errors)].join('\n    ')}`);
}

for (let n = 0; n < jobs.length; n++) await record(jobs[n], n, jobs.length);
await browser.close();
