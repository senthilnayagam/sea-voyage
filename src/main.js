import * as THREE from 'three';
import { VESSELS, LOCATIONS, VESSEL_KEYS, LOCATION_KEYS } from './config.js';
import { TimeOfDay } from './tod.js';
import { makeSky } from './sky.js';
import { Waves, makeOcean } from './ocean.js';
import { createRippleTexture } from './ripples.js';
import { Wake } from './wake.js';
import { Land } from './land.js';
import { Vessel } from './vessel.js';
import { smallBoat } from './vessels.js';
import { Life } from './life.js';
import { Spray } from './spray.js';
import { Director, SHOTS, SHOT_LABELS } from './cameras.js';
import { makePost } from './post.js';
import { Audio } from './audio.js';

const Q = new URLSearchParams(location.search);
const HUD = Q.get('hud') !== '0';
const state = {
  vessel: VESSELS[Q.get('vessel')] ? Q.get('vessel') : 'yacht',
  loc: LOCATIONS[Q.get('loc')] ? Q.get('loc') : 'med',
  timeScale: 1, started: false,
};

// ---------- renderer ----------
const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', reversedDepthBuffer: true, preserveDrawingBuffer: Q.has('capture') });
// above this many pixels the ratio is trimmed (never below 1) to hold 60 fps on an RTX 4060 (as in golden-line)
const PIXEL_BUDGET = 2560 * 1440;
const pixelRatioFor = (w, h) => Math.max(1, Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(PIXEL_BUDGET / Math.max(1, w * h))));
renderer.setPixelRatio(pixelRatioFor(innerWidth, innerHeight));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.prepend(renderer.domElement);
const camera = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, 0.25, 60000);
const scene = new THREE.Scene();

// ---------- shared uniforms (sky, haze, time) ----------
const U = {
  uSunDir: { value: new THREE.Vector3(0, 0.1, -1) }, uSunColor: { value: new THREE.Color() }, uZenith: { value: new THREE.Color() }, uHorizon: { value: new THREE.Color() },
  uGlow: { value: new THREE.Color() }, uMoonDir: { value: new THREE.Vector3(0, 1, 0) }, uNight: { value: 0 }, uCloudCover: { value: 0.4 },
  uCloudDark: { value: new THREE.Color() }, uCloudLit: { value: new THREE.Color() }, uTime: { value: 0 }, uSquallDir: { value: new THREE.Vector3(1, 0, 0) },
  uSquall: { value: 0 }, uRays: { value: 0 }, uSunSize: { value: 0.017 }, uHazeDensity: { value: 0.00012 }, uHazeHeight: { value: 260 },
  uHazeTint: { value: new THREE.Color(1, 1, 1) }, uCloudOffset: { value: new THREE.Vector2() }, uStars: { value: 0 }, uWindSway: { value: 0.3 },
};

const tod = new TimeOfDay();
const sky = makeSky(U); scene.add(sky.mesh);
const waves = new Waves();
const wake = new Wake(renderer);
// seabed height map (for depth colour and surf)
const bedRT = new THREE.WebGLRenderTarget(512, 512, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
const bedScene = new THREE.Scene();
const bedCam = new THREE.OrthographicCamera();
// planar reflection (half resolution)
const reflRT = new THREE.WebGLRenderTarget(Math.floor(innerWidth / 2), Math.floor(innerHeight / 2), { type: THREE.HalfFloatType });
const mirrorCam = new THREE.PerspectiveCamera();
const reflMatrix = new THREE.Matrix4();
const ocean = makeOcean(U, waves, { wakeTex: wake.rt.texture, bedTex: bedRT.texture, reflTex: reflRT.texture, rippleTex: createRippleTexture(renderer) });
scene.add(ocean.mesh);
const spray = new Spray(U); scene.add(spray.points);

// lights
const sun = new THREE.DirectionalLight(0xffffff, 3); sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.12;
scene.add(sun, sun.target);
const hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 0.4); scene.add(hemi);
const pmrem = new THREE.PMREMGenerator(renderer);
const envScene = new THREE.Scene(); const envSky = makeSky(U); envSky.mat.uniforms.uShowSun.value = 0; envScene.add(envSky.mesh);
let envRT = null, envTimer = 0;

const origin = new THREE.Vector3();
const land = new Land(U, scene, bedScene, state.loc, (k, rnd) => smallBoat(U, k, rnd));
const life = new Life(U, scene, waves);
let vessel = null;

const post = makePost(renderer, scene, camera);
const audio = new Audio();
// Sound setting: remembered between visits; ?sound=0 or ?sound=1 overrides it.
const SOUND_KEY = 'voyage.sound';
let soundOn = true;
try { soundOn = localStorage.getItem(SOUND_KEY) !== 'off'; } catch (e) { /* storage unavailable */ }
if (Q.get('sound') === '0') soundOn = false; else if (Q.get('sound') === '1') soundOn = true;
audio.muted = !soundOn;
const director = new Director(camera, { vessel: () => vessel, land, waves, tod, origin, spray, lens: post.lens });

function setLocation(key, first = false) {
  state.loc = key; const L = LOCATIONS[key];
  land.sand = L.sand; land.job = null; land.setLocation(key);
  waves.setLocation(L, 11 + LOCATION_KEYS.indexOf(key) * 7);
  waves.windDir = Math.PI / 2 + (key === 'fjord' ? 0.0 : 0.25);
  tod.azOffset = key === 'fjord' ? -0.55 : 0;
  tod.setLocation(L, first);
  ocean.uniforms.uDeep.value.set(L.deep); ocean.uniforms.uShallow.value.set(L.shallow); ocean.uniforms.uScatter.value.set(L.scatter);
  ocean.uniforms.uAbsorb.value = L.absorb;
  U.uHazeDensity.value = L.haze; U.uHazeTint.value.set(L.hazeTint);
  life.setLocation(key, land);
  if (vessel) placeVessel();
  envTimer = 0;
}
function placeVessel() {
  // start in open water near the origin cell, heading toward the low sun
  const v = vessel;
  if (state.loc === 'fjord') { v.x = -200; v.z = land.fjordCenter(-200); }
  else {
    v.x = origin.x + 200; v.z = origin.z + 400;
    for (let k = 0; k < 40 && land.heightAt(v.x, v.z) > -8; k++) { v.x += 300; }
  }
  const sd = tod.p.sunDir; v.course = Math.atan2(sd.x, sd.z) + (state.loc === 'fjord' ? 0 : 0.42);
  if (state.loc === 'fjord') v.course = -Math.PI / 2;
  v.psi = v.course; v.r = 0; v.u = v.cfg.maxSpeed * 0.75;
  wake.reset();
}
function setVessel(key) {
  const prev = vessel;
  state.vessel = key;
  vessel = new Vessel(key, VESSELS[key], U, scene);
  if (prev) { vessel.x = prev.x; vessel.z = prev.z; vessel.psi = prev.psi; vessel.course = prev.course; vessel.u = vessel.cfg.maxSpeed * 0.75; vessel.autopilot = prev.autopilot; prev.dispose(); }
  else placeVessel();
  wake.setVessel(VESSELS[key]);
  audio.setVessel(VESSELS[key]);
  const L = VESSELS[key].L;
  sun.shadow.camera.left = sun.shadow.camera.bottom = -Math.max(25, L * 0.75); sun.shadow.camera.right = sun.shadow.camera.top = Math.max(25, L * 0.75);
  sun.shadow.camera.near = 1; sun.shadow.camera.far = Math.max(400, L * 6); sun.shadow.camera.updateProjectionMatrix();
  director.first = true;
}

setLocation(state.loc, true);
tod.compute();
if (Q.get('time')) tod.jumpTo(Q.get('time'));
setVessel(state.vessel);
director.cut(Q.get('cam') && SHOTS.includes(Q.get('cam')) ? Q.get('cam') : 'chase', { hero: !Q.get('cam') || Q.get('cam') === 'chase', dur: 14 });

// ---------- UI ----------
const $ = (id) => document.getElementById(id);
const startEl = $('start'), toastEl = $('toast'), hintEl = $('hint');
if (!HUD) { startEl.classList.add('hide'); toastEl.classList.add('hide'); hintEl.classList.add('hide'); }
function buildChoices() {
  const mk = (el, keys, table, cur, fn) => { el.innerHTML = ''; for (const k of keys) { const b = document.createElement('button'); b.className = 'opt' + (k === cur ? ' on' : ''); b.textContent = table[k].short; b.onclick = () => { fn(k); buildChoices(); }; el.appendChild(b); } };
  mk($('vessels'), VESSEL_KEYS, VESSELS, state.vessel, (k) => { if (k !== state.vessel) setVessel(k); });
  mk($('locations'), LOCATION_KEYS, LOCATIONS, state.loc, (k) => { if (k !== state.loc) setLocation(k); });
}
buildChoices();
const soundEl = $('sound');
function setSound(on) {
  audio.setMuted(!on);
  try { localStorage.setItem(SOUND_KEY, on ? 'on' : 'off'); } catch (e) { /* storage unavailable */ }
  soundEl.textContent = on ? 'Sound on' : 'Sound off'; soundEl.classList.toggle('off', !on);
  $('soundOpt').textContent = on ? 'On' : 'Off'; $('soundOpt').classList.toggle('on', on);
}
setSound(soundOn);
soundEl.onclick = (e) => { e.stopPropagation(); setSound(audio.muted); };
$('soundOpt').onclick = () => setSound(audio.muted);
let toastTimer = 0;
function toast(msg) { if (!HUD || director.mode === 'director') return; toastEl.textContent = msg; toastEl.classList.add('on'); toastTimer = 2.4; }
let hideTimer = 0, sailedOnce = false;
// Escape: back to the start screen to pick another vessel or waters. The voyage keeps sailing behind it.
function backToStart() {
  if (!HUD || !state.started) return;
  state.started = false;
  clearTimeout(hideTimer);
  startEl.classList.remove('hide');
  requestAnimationFrame(() => startEl.classList.remove('gone'));   // fade back in
  hintEl.classList.remove('on'); toastEl.classList.remove('on');
  director.mode = 'manual'; director.cut('chase', { hero: true, dur: 14 });
  buildChoices();
}
function sail() {
  if (state.started) return; state.started = true; sailedOnce = true;
  startEl.classList.add('gone'); clearTimeout(hideTimer); hideTimer = setTimeout(() => startEl.classList.add('hide'), 1500);
  audio.start(); if (audio.pendingVessel || vessel) audio.setVessel(VESSELS[state.vessel]);
  director.setMode('director');
  if (HUD) { hintEl.innerHTML = 'Director mode · press C for manual cameras'; hintEl.classList.add('on'); setTimeout(() => hintEl.classList.remove('on'), 4500); }
}
$('go').onclick = sail;
if (Q.get('auto') === '1' || !HUD) { state.started = true; startEl.classList.add('hide'); if (Q.get('director') === '1') director.setMode('director'); }

const keys = {};
addEventListener('keydown', (e) => {
  if (e.repeat) { keys[e.code] = true; return; }
  keys[e.code] = true;
  if (e.code === 'Escape') { if (state.started) backToStart(); else if (sailedOnce && HUD) sail(); return; }
  if (!state.started && (e.code === 'Enter' || e.code === 'Space')) { sail(); return; }
  if (!state.started) return;
  audio.start();
  if (e.code === 'KeyC') {
    const m = director.mode === 'director' ? 'manual' : 'director'; director.setMode(m);
    if (m === 'manual') { director.cut(director.shot, { dur: 12 }); if (HUD) { hintEl.innerHTML = '1 drone · 2 water · 3 cliff · 4 deck · 5 top · 6 into the sun<br>drag to look · wheel to zoom · W/S A/D · V L T M'; hintEl.classList.add('on'); setTimeout(() => hintEl.classList.remove('on'), 5000); } }
    else { hintEl.classList.remove('on'); toastEl.classList.remove('on'); }
  }
  const n = parseInt(e.key, 10);
  if (n >= 1 && n <= 6) { director.mode = 'manual'; director.cut(SHOTS[n - 1], { dur: 12 }); toast(SHOT_LABELS[SHOTS[n - 1]]); }
  if (e.code === 'KeyV') { const k = VESSEL_KEYS[(VESSEL_KEYS.indexOf(state.vessel) + 1) % VESSEL_KEYS.length]; setVessel(k); director.cut(director.shot, { dur: director.dur }); toast(VESSELS[k].name); }
  if (e.code === 'KeyL') { const k = LOCATION_KEYS[(LOCATION_KEYS.indexOf(state.loc) + 1) % LOCATION_KEYS.length]; setLocation(k); director.cut(director.shot, { dur: director.dur }); toast(LOCATIONS[k].name); }
  if (e.code === 'KeyT') { tod.t += 90; toast('Time passes'); }
  if (e.code === 'KeyM') { setSound(audio.muted); toast(audio.muted ? 'Sound off' : 'Sound on'); }
  if (e.code === 'KeyH') audio.horn();
  if (e.code === 'KeyF') { if (!document.fullscreenElement) document.documentElement.requestFullscreen?.(); else document.exitFullscreen?.(); }
});
addEventListener('keyup', (e) => { keys[e.code] = false; });
let drag = null;
renderer.domElement.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY }; renderer.domElement.setPointerCapture(e.pointerId); });
renderer.domElement.addEventListener('pointerup', () => { drag = null; });
renderer.domElement.addEventListener('pointermove', (e) => {
  if (!drag || !state.started) return;
  if (director.mode === 'director') director.mode = 'manual';
  director.look.yaw -= (e.clientX - drag.x) * 0.003; director.look.pitch = THREE.MathUtils.clamp(director.look.pitch - (e.clientY - drag.y) * 0.003, -1.2, 1.2);
  drag.x = e.clientX; drag.y = e.clientY;
});
addEventListener('wheel', (e) => { director.look.zoom = THREE.MathUtils.clamp(director.look.zoom * Math.exp(-e.deltaY * 0.001), 0.5, 4); }, { passive: true });
addEventListener('resize', () => {
  renderer.setPixelRatio(pixelRatioFor(innerWidth, innerHeight)); renderer.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  const s = renderer.getDrawingBufferSize(new THREE.Vector2()); post.setSize(s.x, s.y); reflRT.setSize(Math.floor(innerWidth / 2), Math.floor(innerHeight / 2));
});

// ---------- per-frame ----------
const clock = new THREE.Clock();
let simT = 0, frame = 0, windSmooth = tod.p.wind;
const tmpV = new THREE.Vector3(), tmpV2 = new THREE.Vector2();
const clipPlane = [new THREE.Plane(new THREE.Vector3(0, 1, 0), 0.05)];

function controls(dt) {
  if (!state.started || director.mode === 'director') { vessel.autopilot = true; return; }
  const steer = (keys.KeyA || keys.ArrowLeft ? 1 : 0) - (keys.KeyD || keys.ArrowRight ? 1 : 0);
  const thr = (keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0);
  if (steer || thr) { vessel.autopilot = false; vessel.idle = 0; } else vessel.idle = (vessel.idle || 0) + dt;
  if (!vessel.autopilot) {
    vessel.rudderCmd = steer; // A = port, D = starboard
    vessel.throttle = THREE.MathUtils.clamp(vessel.throttle + thr * dt * 0.35, 0, 1);
    if (vessel.idle > 12) { vessel.autopilot = true; vessel.course = vessel.psi; }
  }
}

function rebase() {
  const dx = vessel.x - origin.x, dz = vessel.z - origin.z;
  if (Math.abs(dx) < 1536 && Math.abs(dz) < 1536) return;
  const sx = Math.round(dx / 1024) * 1024, sz = Math.round(dz / 1024) * 1024;
  origin.x += sx; origin.z += sz;
  spray.shift(sx, sz);
  for (const b of life.birds) b.pos.x -= sx, b.pos.z -= sz;
  director.smoothPos.x -= sx; director.smoothPos.z -= sz; director.smoothTgt.x -= sx; director.smoothTgt.z -= sz;
}

function updateUniforms(dt) {
  const p = tod.p, L = LOCATIONS[state.loc];
  U.uTime.value = simT;
  U.uSunDir.value.copy(p.sunDir); U.uMoonDir.value.copy(p.moonDir);
  U.uSunColor.value.copy(p.sun).multiplyScalar(Math.max(0.02, p.sunI / 3) * (p.sunEl > -1 ? 1 : 0));
  U.uZenith.value.copy(p.zenith); U.uHorizon.value.copy(p.horizon); U.uGlow.value.copy(p.glow);
  U.uNight.value = p.night; U.uStars.value = p.stars;
  U.uCloudCover.value = L.cloud + p.cloudAdd; U.uCloudDark.value.copy(p.cloudDark); U.uCloudLit.value.copy(p.cloudLit);
  U.uSquall.value = p.squall; U.uRays.value = p.rays;
  const sa = Math.atan2(p.sunDir.z, p.sunDir.x) + tod.squallAz; U.uSquallDir.value.set(Math.cos(sa), 0, Math.sin(sa));
  U.uCloudOffset.value.x += dt * 0.0016 * (0.4 + p.wind * 0.1); U.uCloudOffset.value.y += dt * 0.0006;
  U.uWindSway.value = 0.15 + p.wind * 0.04;
  const ou = ocean.uniforms;
  { const a = new THREE.Color().copy(p.zenith).multiplyScalar(0.7).add(new THREE.Color().copy(p.horizon).multiplyScalar(0.3)); const lum = a.r * 0.3 + a.g * 0.5 + a.b * 0.2; ou.uAmbient.value.setRGB(lum * 1.05, lum, lum * 0.98); }
  ou.uSunLight.value.copy(p.sun).multiplyScalar(p.sunI * 0.35 * (p.sunEl > -1.5 ? 1 : 0));
  ou.uSpecDir.value.copy(p.specDir); ou.uSpecColor.value.copy(p.specColor);
  ou.uWhitecaps.value = p.whitecaps;
  ou.uSurf.value = state.loc === 'fjord' ? 0.1 : 0.35 + 0.65 * THREE.MathUtils.smoothstep(windSmooth, 1, 6);
  ou.uReflMix.value = THREE.MathUtils.lerp(state.loc === 'fjord' ? 0.62 : 0.8, 0.12, THREE.MathUtils.smoothstep(windSmooth, 1.0, 6));
  if (window.__dbg?.refl != null) ou.uReflMix.value = window.__dbg.refl;
  ou.uWindy.value = THREE.MathUtils.smoothstep(windSmooth, 0.5, 9);
  ou.uTwinkle.value = (simT * 3) % 4096;   // facets change at most ~3 times a second
  ou.uScreenH.value = renderer.getDrawingBufferSize(tmpV2).y;
  ou.uProj.value.set(camera.projectionMatrix.elements[0], camera.projectionMatrix.elements[5]);
  // lights for night reflections
  const lp = ou.uLightPos.value, lc = ou.uLightCol.value; let n = 0;
  const lv = p.lamps;
  for (const l of vessel.v.lights) { if (n >= 5) break; l.sprite.getWorldPosition(lp[n]); lc[n].copy(l.color).multiplyScalar(lv * 1.6); n++; }
  const cands = land.lanterns.map((l) => ({ x: l.x - origin.x, y: l.y, z: l.z - origin.z, c: 3 })).concat(land.lamps.map((l) => ({ x: l.x - origin.x, y: l.y, z: l.z - origin.z, c: l.weak ? 0.8 : 1.5 })));
  cands.sort((a, b) => Math.hypot(a.x - camera.position.x, a.z - camera.position.z) - Math.hypot(b.x - camera.position.x, b.z - camera.position.z));
  for (const c of cands) { if (n >= 8) break; lp[n].set(c.x, c.y, c.z); lc[n].setRGB(1, 0.8, 0.5).multiplyScalar(lv * c.c); n++; }
  for (; n < 8; n++) lc[n].setRGB(0, 0, 0);
  // lights in the scene
  const night = p.sunEl < -1.5;
  const ldir = night ? p.moonDir : p.sunDir;
  sun.color.copy(night ? new THREE.Color(0.55, 0.64, 0.85) : p.sun);
  sun.intensity = night ? 0.35 * p.night : p.sunI * 1.15;
  const vp = vessel.v.root.position;
  sun.target.position.copy(vp); sun.position.copy(vp).addScaledVector(ldir, Math.max(200, vessel.cfg.L * 3));
  hemi.color.copy(p.hemiSky); hemi.groundColor.copy(p.hemiGround); hemi.intensity = p.hemiI * 0.6;
  topEV += ((director.shot === 'top' ? 1.7 : director.shot === 'headland' ? 0.72 : 1) - topEV) * Math.min(1, dt * 3 + (director.first ? 1 : 0));
  renderer.toneMappingExposure = p.exposure * topEV;
}

function renderReflection() {
  // mirror the camera in the sea plane; render everything but the water into a half-size target
  camera.updateMatrixWorld();
  const cp = camera.position;
  mirrorCam.fov = camera.fov; mirrorCam.aspect = camera.aspect; mirrorCam.near = camera.near; mirrorCam.far = camera.far;
  mirrorCam.position.set(cp.x, -cp.y, cp.z);
  const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
  mirrorCam.up.set(up.x, -up.y, up.z);
  mirrorCam.lookAt(cp.x + fwd.x, -cp.y - fwd.y, cp.z + fwd.z);
  mirrorCam.updateProjectionMatrix(); mirrorCam.updateMatrixWorld();
  ocean.mesh.visible = false; spray.points.visible = false; sky.mat.uniforms.uShowSun.value = 0;
  const shadows = renderer.shadowMap.autoUpdate; renderer.shadowMap.autoUpdate = false;
  renderer.clippingPlanes = clipPlane;
  renderer.setRenderTarget(reflRT); renderer.clear(); renderer.render(scene, mirrorCam); renderer.setRenderTarget(null);
  renderer.clippingPlanes = [];
  renderer.shadowMap.autoUpdate = shadows;
  ocean.mesh.visible = true; spray.points.visible = !hidden.spray; sky.mat.uniforms.uShowSun.value = 1;
  reflMatrix.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(mirrorCam.projectionMatrix).multiply(mirrorCam.matrixWorldInverse);
  ocean.uniforms.uReflMatrix.value.copy(reflMatrix);
}

function renderBed() {
  const cx = Math.round(camera.position.x / 25) * 25, cz = Math.round(camera.position.z / 25) * 25;
  land.bedMat.uniforms.uCenter.value.set(cx, cz); land.bedMat.uniforms.uSize.value = 3000;
  renderer.setRenderTarget(bedRT); renderer.setClearColor(0x000000, 0); renderer.clear(true, false, false);
  renderer.render(bedScene, bedCam); renderer.setRenderTarget(null); renderer.setClearColor(0x000000, 1);
  ocean.uniforms.uBedCenter.value.set(cx, cz); ocean.uniforms.uBedSize.value = 3000;
}
// the seabed meshes use the bed material
bedScene.overrideMaterial = land.bedMat;

let slamEvt = 0, topEV = 1;
const hidden = {};   // console: __voyage.hide('birds' | 'dolphins' | 'spray' | 'wake', true/false)
let warmLeft = +(Q.get('warm') || 0);
// ?fixed=N steps the simulation exactly 1/N s per frame, however long a frame takes (captures, recordings).
const FIXED_DT = Q.has('fixed') ? 1 / (+Q.get('fixed') || 30) : 0;
// ?record=1: no free-running loop; the recorder calls __voyage.advance() once per video frame.
const RECORD = Q.get('record') === '1';
function tick() {
  let rdt = Math.min(clock.getDelta(), 1 / 20);
  // headless captures: fast-forward the simulation so wakes and motion are as they would be in real time
  if (warmLeft > 0) { for (let k = 0; k < 30 && warmLeft > 0; k++) { step(1 / 30, false); warmLeft -= 1 / 30; } }
  if (FIXED_DT) rdt = FIXED_DT;
  step(rdt, true);
  if (!RECORD) requestAnimationFrame(tick);
}
function advance() {
  while (warmLeft > 0) { step(1 / 30, false); warmLeft -= 1 / 30; }
  step(FIXED_DT || 1 / 60, true);
}
function step(rdt, draw) {
  const dt = rdt * state.timeScale; simT += dt; frame++;
  tod.update(dt);
  windSmooth += (tod.p.wind - windSmooth) * Math.min(1, dt * 0.05);
  waves.updateAmps(windSmooth, 1);
  waves.updatePhases(simT, origin.x, origin.z);
  controls(rdt);
  vessel.update(dt, simT, waves, land, tod, origin);
  rebase();
  // spray from the bow: slams, and a steady sheet at speed for the launch
  const c = vessel.cfg, f = vessel.fwd();
  slamEvt = 0;
  for (const e of vessel.events) {
    slamEvt = Math.max(slamEvt, e.s);
    for (const s of [-1, 1]) {
      const p = vessel.toWorld(s * c.B * 0.35, c.L * 0.38);
      spray.emit(p.x - origin.x, vessel.bowWorld.y + 0.2, p.z - origin.z, f.x * vessel.u * 0.6 + f.z * s * -3.5 * e.s, 1.2 + 2.4 * e.s, f.z * vessel.u * 0.6 - f.x * s * -3.5 * e.s, c.B * 0.15, Math.floor(30 * e.s * c.sprayScale), 0.13 * Math.sqrt(c.sprayScale), 1.0);
    }
  }
  vessel.events.length = 0;
  if (vessel.u > 3 && Math.random() < dt * (c.planing ? 24 : 2) * (vessel.u / c.maxSpeed)) {
    for (const s of [-1, 1]) {
      const p = vessel.toWorld(s * c.B * 0.42, c.L * (c.planing ? 0.12 : 0.3));
      spray.emit(p.x - origin.x, vessel.heave + 0.1, p.z - origin.z, -f.z * s * 2.5 + f.x * vessel.u * 0.3, 1.4, f.x * s * 2.5 + f.z * vessel.u * 0.3, 0.4, c.planing ? 3 : 2, 0.14 * Math.sqrt(c.sprayScale), 1.0);
    }
  }
  const wv = { x: Math.cos(waves.windDir) * tod.p.wind, z: Math.sin(waves.windDir) * tod.p.wind };
  spray.update(dt, wv.x, wv.z);
  // wake
  const bow = vessel.toWorld(0, vessel.v.bowZ * 0.92);
  wake.update(dt, simT, bow.x, bow.z, Math.max(0, vessel.u), vessel.psi, origin, draw);
  ocean.uniforms.uWakeCenter.value.copy(wake.center); ocean.uniforms.uWakeSize.value = wake.size;
  // world
  land.update(camera.position.x + origin.x, camera.position.z + origin.z, origin);
  land.update2(simT, waves, origin, tod.p.lamps, ocean.uniforms.uSunLight.value);
  life.hideBirds = !!hidden.birds; life.hideDolphins = !!hidden.dolphins;
  spray.points.visible = !hidden.spray;
  life.update(dt, simT, vessel, origin, tod.p.lamps, spray, camera.position);
  vessel.setLights(tod.p.lamps, simT);
  director.update(rdt * (state.timeScale < 1 ? state.timeScale : 1));
  ocean.uniforms.uCenter.value.set(Math.round(camera.position.x), Math.round(camera.position.z));
  updateUniforms(dt);
  post.lens.update(rdt, director.shot === 'water');
  // audio
  let bellDist = 1e9; for (const b of land.bells) bellDist = Math.min(bellDist, Math.hypot(b.x - origin.x - camera.position.x, b.z - origin.z - camera.position.z));
  audio.update(rdt, { speed: vessel.u, throttle: vessel.throttle, wind: tod.p.wind, rollV: vessel.rollV, shot: director.shot, camH: camera.position.y, birds: tod.p.lamps < 0.5, bellDist, slam: slamEvt });
  // environment light from the sky, refreshed every few seconds
  envTimer -= rdt;
  if (draw && envTimer <= 0) { envTimer = 3; const old = envRT; envRT = pmrem.fromScene(envScene, 0, 0.1, 100000); scene.environment = envRT.texture; if (old) old.dispose(); }
  if (!draw) return;
  if (frame % 6 === 1 || bedDirty) { renderBed(); bedDirty = false; }
  renderReflection();
  post.composer.render(rdt);
  if (toastTimer > 0) { toastTimer -= rdt; if (toastTimer <= 0) toastEl.classList.remove('on'); }
  soundEl.classList.toggle('show', HUD && state.started && director.mode !== 'director');
}
let bedDirty = true;

// ---------- world-taste hook: fixed shots for the browser check ----------
const camMap = { hero: ['chase', { hero: true }], wide: ['cliff', {}], ground: ['water', {}], away: ['deck', { which: 'rail' }], top: ['top', {}], sun: ['headland', {}], deck: ['deck', { which: 'helm' }] };
window.__worldTaste = {
  cameras: Object.keys(camMap),
  ready: new Promise((r) => setTimeout(r, 2500)),
  setCamera(name) { const m = camMap[name]; if (!m) return; director.mode = 'manual'; director.cut(m[0], { ...m[1], dur: 10 }); director.frozen = 0.5; },
  setTimeScale(s) { state.timeScale = s; },
};
window.__voyage = { advance, gpu: () => { const gl = renderer.getContext(); const ext = gl.getExtension('WEBGL_debug_renderer_info'); return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER); }, hide: (what, on = true) => { hidden[what] = on; if (what === 'wake') wake.mat.uniforms.uFoam.value = on ? 0 : 1; return hidden; }, setReflectionLimit: (max, sheen) => { ocean.uniforms.uSpecMax.value = max; if (sheen != null) ocean.uniforms.uSheenPeak.value = sheen; }, warming: () => warmLeft, THREE, ocean, scene, camera, bedRT, wake, setVessel, setLocation, tod, director, state, get vessel() { return vessel; }, land, waves, origin, U, renderer, post };

if (!RECORD) requestAnimationFrame(tick);
