import * as THREE from 'three';
import { hazeMaterial } from './glsl.js';
import { paint, merge, rngFrom } from './props.js';

// Vessel builders. Hulls are lofted from stations (plan shape x section shape), with sheer, flare, stem rake,
// transom and keel profile per type. Bow points to +z, port is +x, the design waterline is y = 0.

const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export function hullGeometry(o) {
  const { L, B, T, D } = o;
  const NS = o.ns || 56, NV = o.nv || 18;
  const pos = [], col = [], idx = [];
  const C = (h) => new THREE.Color(h);
  const cBottom = C(o.bottom ?? 0x6a2a22), cBoot = C(o.boot ?? 0xf0f0ea), cTop = C(o.top ?? 0xf2f0ea), cSheer = C(o.sheer ?? o.top ?? 0xf2f0ea);
  const bands = o.bands; // optional painted plank bands (fishing boats)
  const plan = (zn) => {
    if (zn >= 0) return Math.pow(Math.max(0, 1 - Math.pow(zn, o.entry ?? 2.2)), o.bowFull ?? 0.62);
    return (o.transom ?? 0.6) + (1 - (o.transom ?? 0.6)) * Math.pow(Math.max(0, 1 - Math.pow(-zn, o.run ?? 3)), 0.5);
  };
  const sec = (t) => {
    let s;
    if (o.shape === 'box') s = Math.pow(Math.sin(t * Math.PI / 2), 0.18);
    else if (o.shape === 'v') s = Math.pow(Math.min(1, t * 1.45), 0.8);
    else if (o.shape === 'wine') s = Math.pow(Math.sin(t * Math.PI / 2), 0.75);
    else s = Math.pow(Math.sin(t * Math.PI / 2), 0.45);
    return s * (1 + (o.flare ?? 0.06) * Math.max(0, t - 0.55) / 0.45);
  };
  const bottomY = (zn) => -T * (1 - sstep(o.forefoot ?? 0.55, 1.02, zn) * 0.92) * (1 - sstep(-0.62, -1.02, zn) * (o.sternRise ?? 0.75));
  const topY = (zn) => D + (o.sheerBow ?? 0.3) * Math.pow(Math.max(zn, 0), 2) + (o.sheerStern ?? 0.1) * Math.pow(Math.max(-zn, 0), 2);
  const P = []; // [i][j] -> [x,y,z]
  for (let i = 0; i <= NS; i++) {
    const zn = -1 + (2 * i) / NS;
    const row = [];
    const yb = bottomY(zn), yt = topY(zn);
    for (let j = 0; j <= NV; j++) {
      const t = j / NV;
      const y = yb + (yt - yb) * t;
      let z = (zn * L) / 2;
      if (zn > 0) z += (o.rakeBow ?? 0) * (t - 0.45) * sstep(0.45, 1, zn);
      else z += (o.rakeStern ?? 0) * (t - 0.5) * sstep(-0.5, -1, zn);
      const x = (B / 2) * plan(zn) * sec(t);
      row.push([x, y, z]);
    }
    P.push(row);
  }
  const colorAt = (y, t, zn) => {
    if (y < -0.04 * T - 0.02) return cBottom;
    if (y < 0.06 * D + 0.12) return cBoot;
    if (bands) { const k = Math.floor(t * bands.length * 0.999); return C(bands[Math.min(k, bands.length - 1)]); }
    if (t > 0.9) return cSheer;
    return cTop;
  };
  // both sides
  for (const side of [1, -1]) {
    const base = pos.length / 3;
    for (let i = 0; i <= NS; i++) for (let j = 0; j <= NV; j++) {
      const [x, y, z] = P[i][j]; pos.push(x * side, y, z);
      const c = colorAt(y, j / NV, -1 + (2 * i) / NS); col.push(c.r, c.g, c.b);
    }
    for (let i = 0; i < NS; i++) for (let j = 0; j < NV; j++) {
      const a = base + i * (NV + 1) + j, b = a + 1, c = a + NV + 1, d = c + 1;
      if (side > 0) idx.push(a, c, b, b, c, d); else idx.push(a, b, c, b, d, c);
    }
  }
  // deck (slight camber) and transom
  const base = pos.length / 3; const deckC = C(o.deck ?? 0xa88a62);
  for (let i = 0; i <= NS; i++) {
    const [x, y, z] = P[i][NV]; const dy = -(o.bulwark ?? 0);
    pos.push(x, y + dy, z, 0, y + dy + B * 0.015, z, -x, y + dy, z);
    for (let k = 0; k < 3; k++) col.push(deckC.r, deckC.g, deckC.b);
  }
  for (let i = 0; i < NS; i++) { const a = base + i * 3, b = a + 3; idx.push(a, b, a + 1, a + 1, b, b + 1, a + 1, b + 1, a + 2, a + 2, b + 1, b + 2); }
  const tb = pos.length / 3; const tc = C(o.transomColor ?? o.top ?? 0xf2f0ea);
  for (let j = 0; j <= NV; j++) { const [x, y, z] = P[0][j]; pos.push(x, y, z, -x, y, z); const c = y < 0 ? cBottom : tc; col.push(c.r, c.g, c.b, c.r, c.g, c.b); }
  for (let j = 0; j < NV; j++) { const a = tb + j * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx);
  g.computeVertexNormals();
  g.userData.P = P; g.userData.topY = topY; g.userData.plan = plan; g.userData.sec = sec;
  return g;
}

// half-breadth at the deck at local z (for placing things on deck)
function deckHalf(o, z) { const zn = (2 * z) / o.L; if (zn > 1 || zn < -1) return 0; const pl = zn >= 0 ? Math.pow(Math.max(0, 1 - Math.pow(zn, o.entry ?? 2.2)), o.bowFull ?? 0.62) : (o.transom ?? 0.6) + (1 - (o.transom ?? 0.6)) * Math.pow(Math.max(0, 1 - Math.pow(-zn, o.run ?? 3)), 0.5); return (o.B / 2) * pl; }
function deckY(o, z) { const zn = (2 * z) / o.L; return o.D + (o.sheerBow ?? 0.3) * Math.pow(Math.max(zn, 0), 2) + (o.sheerStern ?? 0.1) * Math.pow(Math.max(-zn, 0), 2) - (o.bulwark ?? 0); }

const B3 = (w, h, d, x, y, z, c, rnd) => paint(new THREE.BoxGeometry(w, h, d).translate(x, y, z), c, 0.03, rnd);
const CYL = (r0, r1, h, x, y, z, c, seg = 8) => paint(new THREE.CylinderGeometry(r1, r0, h, seg).translate(x, y + h / 2, z), c);

// ---------- sails ----------
// Triangle or quad sail in its own frame: chord along -z from the luff, height along +y, camber along +x.
function sailGeo({ foot, head = 0, h, depth = 0.1, roach = 0.08, nu = 10, nv = 14, rake = 0, quad = false, footRise = 0 }) {
  const pos = [], idx = [];
  for (let j = 0; j <= nv; j++) {
    const b = j / nv;
    const chord = quad ? foot + (head - foot) * b : foot * (1 - b) + head * b + roach * foot * Math.sin(Math.PI * b);
    for (let i = 0; i <= nu; i++) {
      const a = i / nu;
      const camber = depth * chord * 4 * a * (1 - a) * (quad ? 1 - 0.35 * Math.abs(b - 0.45) : 1 - 0.45 * b);
      pos.push(camber, b * h + footRise * a * (1 - b), -a * chord - rake * b);
    }
  }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = j * (nu + 1) + i, b = a + 1, c = a + nu + 1, d = c + 1; idx.push(a, c, b, b, c, d); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}

// square sail: trapezoid across x, billowing forward (+z)
function squareSail(wBot, wTop, h, depth) {
  const nu = 12, nv = 8, pos = [], idx = [];
  for (let j = 0; j <= nv; j++) {
    const b = j / nv, w = wBot + (wTop - wBot) * b;
    for (let i = 0; i <= nu; i++) {
      const a = i / nu;
      const bulge = depth * w * Math.sin(Math.PI * a) * (0.35 + 0.65 * Math.sin(Math.PI * (0.15 + 0.85 * b)));
      pos.push(-w / 2 + a * w, b * h - Math.sin(Math.PI * a) * 0.25 * (1 - b), bulge);
    }
  }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = j * (nu + 1) + i, b = a + 1, c = a + nu + 1, d = c + 1; idx.push(a, b, c, b, d, c); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}

// ---------- shared materials ----------
let MATS = null;
function mats(U) {
  if (MATS) return MATS;
  // planked, varnished decks: stripes in the model's own space on upward faces of wood-coloured surfaces
  const planks = (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vLP; varying vec3 vLN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLP = position; vLN = normal;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vLP; varying vec3 vLN;')
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        float isDeck = step(0.8, vLN.y) * step(diffuseColor.b * 1.2, diffuseColor.r) * step(0.12, diffuseColor.r);
        if (isDeck > 0.5) {
          float u = vLP.x / 0.13; float id = floor(u); float f = fract(u);
          float seam = smoothstep(0.0, 0.07, f) * smoothstep(1.0, 0.93, f);
          float grain = 0.86 + 0.14 * vnoise(vec2(vLP.z * 1.8 + id * 7.3, id * 3.1)) + 0.06 * sin(vLP.z * 23.0 + id);
          diffuseColor.rgb *= mix(0.45, 1.0, seam) * grain;
          roughnessFactor = 0.32;
        }`);
  };
  planks.key = 'planks';
  const hull = hazeMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.0, side: THREE.DoubleSide }), U, planks);
  const wood = hazeMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, side: THREE.DoubleSide }), U, planks);
  const backlit = (s) => {
    s.fragmentShader = s.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      { vec3 sv = normalize((viewMatrix * vec4(uSunDir, 0.0)).xyz); vec3 vv = normalize(vViewPosition);
        float back = step(0.0, dot(normal, sv) * dot(normal, -vv) * -1.0);
        totalEmissiveRadiance += diffuseColor.rgb * uSunColor * back * abs(dot(normal, sv)) * 0.1; }`);
  };
  backlit.key = 'sail';
  const sail = hazeMaterial(new THREE.MeshStandardMaterial({ color: 0xeee6d4, roughness: 0.9, side: THREE.DoubleSide }), U, backlit);
  const sailRust = hazeMaterial(new THREE.MeshStandardMaterial({ color: 0xd8cbb0, roughness: 0.92, side: THREE.DoubleSide }), U, backlit);
  const glass = hazeMaterial(new THREE.MeshStandardMaterial({ color: 0x0c1418, roughness: 0.05, metalness: 0.2, transparent: true, opacity: 0.28, depthWrite: false }), U);
  const rope = new THREE.LineBasicMaterial({ color: 0x1c1a18 });
  const window = new THREE.MeshBasicMaterial({ color: 0xffc070 });
  MATS = { hull, wood, sail, sailRust, glass, rope, window };
  return MATS;
}

let GLOW = null;
function glowTex() {
  if (GLOW) return GLOW;
  const N = 64, d = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const r = Math.hypot(x - N / 2 + 0.5, y - N / 2 + 0.5) / (N / 2);
    const a = Math.max(0, Math.exp(-r * r * 9) * 0.9 + Math.max(0, 1 - r) * 0.15);
    const o = (y * N + x) * 4; d[o] = d[o + 1] = d[o + 2] = 255; d[o + 3] = Math.min(255, a * 255);
  }
  GLOW = new THREE.DataTexture(d, N, N); GLOW.needsUpdate = true; GLOW.magFilter = THREE.LinearFilter; GLOW.minFilter = THREE.LinearFilter;
  return GLOW;
}
function navLight(color, size) {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex(), color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
  s.scale.setScalar(size); s.userData.baseColor = new THREE.Color(color);
  return s;
}

// ---------- the five vessels ----------
export function buildVessel(key, U) {
  const M = mats(U), rnd = rngFrom(key.length * 97 + 3);
  const root = new THREE.Group(); const body = new THREE.Group(); root.add(body);
  const v = { key, root, body, sails: [], yards: [], lights: [], windows: [], deckCams: {}, ropes: null, props: [] };
  const ropes = [];
  const R = (a, b) => ropes.push(a[0], a[1], a[2], b[0], b[1], b[2]);
  const parts = [], woodParts = [];
  let o;

  if (key === 'fishing') {
    o = { L: 13, B: 3.8, T: 1.1, D: 1.35, shape: 'round', entry: 1.7, bowFull: 0.75, transom: 0.55, run: 2.4, sheerBow: 0.9, sheerStern: 0.35, rakeBow: 1.2, rakeStern: -0.2, flare: 0.12, forefoot: 0.5,
      bottom: 0x3a2a22, boot: 0x1a1a1a, top: 0x2a5a8a, bands: [0x2a5a8a, 0x2a5a8a, 0xe8e0c8, 0xb8382a, 0xe8b830, 0x1e3e60], deck: 0x8a6e4e, transomColor: 0x2a5a8a, bulwark: 0.35 };
    const g = hullGeometry(o); const hull = new THREE.Mesh(g, M.wood); body.add(hull);
    // wheelhouse aft
    const wz = -3.0, wy = deckY(o, wz);
    woodParts.push(B3(2.6, 2.0, 2.4, 0, wy + 1.0, wz, 0xe8e2d0, rnd), B3(2.9, 0.15, 2.8, 0, wy + 2.07, wz, 0x2a5a8a, rnd));
    woodParts.push(B3(2.62, 0.55, 0.05, 0, wy + 1.45, wz + 1.21, 0x111111, rnd));
    for (const s of [-1, 1]) woodParts.push(B3(0.05, 0.5, 1.4, s * 1.31, wy + 1.45, wz + 0.2, 0x111111, rnd));
    v.windows.push({ pos: new THREE.Vector3(0, wy + 1.45, wz + 1.23), w: 2.4, h: 0.5, rot: 0 });
    // mast, boom, nets
    const mz = 2.6, my = deckY(o, mz);
    woodParts.push(CYL(0.13, 0.08, 7.5, 0, my, mz, 0x6a5038));
    const boom = new THREE.CylinderGeometry(0.07, 0.07, 5.5, 6); boom.rotateX(Math.PI / 2 - 0.5); boom.translate(0, my + 3.2, mz + 1.6);
    woodParts.push(paint(boom, 0x6a5038));
    const nets = new THREE.IcosahedronGeometry(1, 2); nets.scale(1.3, 0.45, 1.8); nets.translate(0.2, deckY(o, -0.2) + 0.25, -0.2);
    woodParts.push(paint(nets, 0x3a5a3a, 0.4, rnd));
    for (let k = 0; k < 4; k++) woodParts.push(paint(new THREE.SphereGeometry(0.2, 6, 4).translate(-1.0 + k * 0.6, deckY(o, -0.8) + 0.35, -0.8 + (k % 2) * 0.5), 0xe86a20));
    // flag
    woodParts.push(paint(new THREE.PlaneGeometry(0.8, 0.5).translate(0.4, my + 7.2, mz), 0xd83a2a));
    R([0, my + 7.4, mz], [0, deckY(o, 6.3) + 0.4, 6.3]); R([0, my + 7.4, mz], [1.6, my + 0.3, mz - 0.8]); R([0, my + 7.4, mz], [-1.6, my + 0.3, mz - 0.8]);
    R([0, my + 6.0, mz], [0, wy + 2.1, wz]); R([0, my + 3.2, mz + 4.0], [0, my + 7.0, mz]);
    v.mastTop = new THREE.Vector3(0, my + 7.5, mz);
    v.deckCams.helm = { pos: new THREE.Vector3(1.05, wy + 1.7, wz + 1.75), look: new THREE.Vector3(0.1, wy + 0.6, 11) };
    v.deckCams.rail = { pos: new THREE.Vector3(2.1, deckY(o, -4.2) + 1.6, -4.2), look: new THREE.Vector3(4.2, -0.8, -15) };
    v.nav = { port: [1.35, wy + 2.25, wz + 1.0], stbd: [-1.35, wy + 2.25, wz + 1.0], mast: [0, my + 6.2, mz], stern: [0, deckY(o, -6.3) + 0.6, -6.4] };
  }

  if (key === 'yacht') {
    o = { L: 15, B: 4.2, T: 0.75, D: 1.15, shape: 'wine', entry: 2.0, bowFull: 0.6, transom: 0.42, run: 2.0, sheerBow: 0.38, sheerStern: 0.12, rakeBow: 2.6, rakeStern: 1.6, flare: 0.04, forefoot: 0.3, sternRise: 0.9,
      bottom: 0x2a1e1a, boot: 0x0e0e10, top: 0x14243c, sheer: 0xc8a050, deck: 0xb8946a, transomColor: 0x8a5a32 };
    const g = hullGeometry(o); body.add(new THREE.Mesh(g, M.hull));
    // fin keel with ballast bulb, rudder
    const keel = new THREE.BoxGeometry(0.22, 1.7, 2.0); keel.translate(0, -0.75 - 0.85, 0.4);
    const bulb = new THREE.CapsuleGeometry(0.35, 1.8, 4, 8); bulb.rotateX(Math.PI / 2); bulb.translate(0, -2.45, 0.2);
    const rud = new THREE.BoxGeometry(0.12, 1.4, 0.8); rud.translate(0, -1.1, -5.4);
    parts.push(paint(keel, 0x1e2a3a), paint(bulb, 0x1e2a3a), paint(rud, 0x1e2a3a));
    // varnished cabin trunk with ports, cockpit coaming
    const cy = deckY(o, 0.5);
    woodParts.push(B3(2.4, 0.55, 5.0, 0, cy + 0.27, 0.6, 0x9a5a2a, rnd), B3(2.3, 0.08, 4.9, 0, cy + 0.58, 0.6, 0xe8e0d0, rnd));
    for (let k = 0; k < 4; k++) for (const s of [-1, 1]) { woodParts.push(paint(new THREE.CylinderGeometry(0.11, 0.11, 0.04, 10).rotateZ(Math.PI / 2).translate(s * 1.21, cy + 0.3, -1.0 + k * 1.1), 0x1a1a1a)); v.windows.push({ pos: new THREE.Vector3(s * 1.23, cy + 0.3, -1.0 + k * 1.1), w: 0.2, h: 0.2, rot: s * Math.PI / 2 }); }
    woodParts.push(B3(2.6, 0.35, 2.6, 0, deckY(o, -3.8) + 0.17, -3.8, 0x9a5a2a, rnd));
    woodParts.push(paint(new THREE.TorusGeometry(0.45, 0.04, 6, 20).translate(0, deckY(o, -4.8) + 0.8, -4.8), 0x6a4a2a)); // wheel
    // mast and boom
    const mz = 1.9, my = deckY(o, mz), MH = 19.5;
    parts.push(CYL(0.12, 0.08, MH, 0, my, mz, 0xd8d4c8, 10));
    v.mastTop = new THREE.Vector3(0, my + MH, mz);
    const mainPivot = new THREE.Group(); mainPivot.position.set(0, my + 1.3, mz); body.add(mainPivot);
    const boom = new THREE.Mesh(paint(new THREE.CylinderGeometry(0.08, 0.08, 6.6, 8).rotateX(Math.PI / 2).translate(0, 0, -3.3), 0xd8d4c8), M.hull); mainPivot.add(boom);
    const main = new THREE.Mesh(sailGeo({ foot: 6.4, h: MH - 2.0, depth: 0.13, roach: 0.12 }), M.sail); main.position.set(0, 0.08, -0.1); mainPivot.add(main);
    v.sails.push({ pivot: mainPivot, mesh: main, kind: 'main', max: 1.35 });
    const jibPivot = new THREE.Group(); const bz = 7.2, by = deckY(o, 7.2); jibPivot.position.set(0, by + 0.3, bz); body.add(jibPivot);
    const jlen = Math.hypot(bz - mz, MH * 0.86); const jang = Math.atan2(bz - mz, MH * 0.86);
    const jib = new THREE.Mesh(sailGeo({ foot: 5.2, h: jlen * 0.97, depth: 0.14, roach: -0.04, rake: 0 }), M.sail); jib.rotation.x = jang; jibPivot.add(jib);
    v.sails.push({ pivot: jibPivot, mesh: jib, kind: 'jib', max: 1.0 });
    // standing rigging
    R([0, my + MH * 0.87, mz], [0, by + 0.3, bz]); R([0, my + MH, mz], [0, deckY(o, -7.0) + 0.5, -7.3]);
    for (const s of [-1, 1]) { R([0, my + MH * 0.95, mz], [s * 1.95, deckY(o, mz) + 0.1, mz - 0.4]); R([0, my + MH * 0.6, mz], [s * 1.95, deckY(o, mz) + 0.1, mz + 0.6]); R([s * 0.8, my + MH * 0.6, mz], [s * 1.95, deckY(o, mz) + 0.1, mz - 0.4]); }
    // lifelines
    for (const s of [-1, 1]) { let prev = null; for (let z = -6.5; z <= 6.8; z += 1.2) { const p = [s * deckHalf(o, z) * 0.94, deckY(o, z) + 0.65, z]; if (prev) R(prev, p); prev = p; } }
    v.deckCams.helm = { pos: new THREE.Vector3(1.4, deckY(o, -5.4) + 1.6, -5.4), look: new THREE.Vector3(0.3, 2.4, 10), mirrorLee: true };
    v.deckCams.rail = { pos: new THREE.Vector3(1.9, deckY(o, -5.0) + 1.3, -5.0), look: new THREE.Vector3(4.5, -0.6, -16) };
    v.nav = { port: [1.6, deckY(o, 6.2) + 0.3, 6.2], stbd: [-1.6, deckY(o, 6.2) + 0.3, 6.2], mast: [0, my + MH * 0.55, mz + 0.2], stern: [0, deckY(o, -7.2) + 0.5, -7.4] };
  }

  if (key === 'tallship') {
    o = { L: 50, B: 10, T: 4.4, D: 3.6, shape: 'wine', entry: 1.7, bowFull: 0.7, transom: 0.62, run: 2.6, sheerBow: 2.4, sheerStern: 2.2, rakeBow: 3.5, rakeStern: -0.8, flare: 0.1, forefoot: 0.55, sternRise: 0.4,
      bottom: 0x3a2e24, boot: 0x1a1816, top: 0x141414, sheer: 0x141414, deck: 0xa08060, transomColor: 0x1a1a1a, bulwark: 1.1, ns: 72, nv: 22,
      bands: [0x141414, 0x141414, 0x141414, 0x141414, 0x161412, 0x161412, 0x9c7028, 0x9c7028, 0x141414, 0x141414, 0x141414] };
    const g = hullGeometry(o);
    // ochre gunport band
    const p = g.attributes.position, c = g.attributes.color;
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i), z = p.getZ(i);
      if (false) {
        const port = false;
        const col = port ? [0.02, 0.02, 0.02] : [0.62, 0.44, 0.16]; c.setXYZ(i, ...col);
      }
    }
    body.add(new THREE.Mesh(g, M.wood));
    // quarterdeck, forecastle, deckhouse
    woodParts.push(B3(o.B * 0.82, 1.6, 12, 0, deckY(o, -18) + 0.8, -18, 0x2a2018, rnd), B3(o.B * 0.84, 0.15, 12.2, 0, deckY(o, -18) + 1.65, -18, 0x9a7a58, rnd));
    woodParts.push(B3(o.B * 0.7, 1.2, 8, 0, deckY(o, 18) + 0.6, 18, 0x2a2018, rnd));
    woodParts.push(B3(3.6, 2.0, 5, 0, deckY(o, -2) + 1.0, -2, 0x6a4a30, rnd));
    for (let k = 0; k < 3; k++) for (const s of [-1, 1]) v.windows.push({ pos: new THREE.Vector3(s * 1.81, deckY(o, -2) + 1.2, -3.5 + k * 1.5), w: 0.5, h: 0.5, rot: s * Math.PI / 2 });
    // stern windows
    for (let k = 0; k < 5; k++) v.windows.push({ pos: new THREE.Vector3(-2.4 + k * 1.2, deckY(o, -25) + 0.2, -25.6), w: 0.6, h: 0.7, rot: Math.PI });
    // bowsprit
    const bsY = deckY(o, 23) + 0.6;
    const bs = new THREE.CylinderGeometry(0.28, 0.4, 18, 8); bs.rotateX(Math.PI / 2 - 0.22); bs.translate(0, bsY + 1.9, 30);
    woodParts.push(paint(bs, 0x4a3828));
    // masts with yards and square sails
    const masts = [{ z: 14, h: 36, yards: 5 }, { z: 0, h: 40, yards: 5 }, { z: -14, h: 30, yards: 3 }];
    masts.forEach((m, mi) => {
      const y0 = deckY(o, m.z);
      woodParts.push(CYL(0.55, 0.22, m.h, 0, y0, m.z, 0x5a4430, 10));
      woodParts.push(B3(3.2, 0.25, 2.4, 0, y0 + m.h * 0.42, m.z, 0x3a2a1e, rnd)); // tops
      const brace = new THREE.Group(); brace.position.set(0, 0, m.z); body.add(brace);
      const n = mi === 2 ? 3 : m.yards;
      for (let k = 0; k < n; k++) {
        const yy = y0 + m.h * (0.3 + 0.62 * (k / (m.yards - 1)));
        const yw = (o.B * 1.55) * (1 - 0.13 * k) * (mi === 2 ? 0.8 : 1);
        const yard = paint(new THREE.CylinderGeometry(0.16, 0.16, yw, 6).rotateZ(Math.PI / 2).translate(0, yy, 0), 0x3a2a1e);
        const ym = new THREE.Mesh(yard, M.wood); brace.add(ym);
        // a square sail hangs below each yard: the course (k = 0) to near the deck, the others to the yard below
        const bot = k === 0 ? y0 + 3.2 : y0 + m.h * (0.3 + 0.62 * ((k - 1) / (m.yards - 1))) + 0.4;
        const hgt = yy - bot - 0.2;
        const wTop = yw * 0.96;
        const wBot = k === 0 ? yw * 0.96 : (o.B * 1.55) * (1 - 0.13 * (k - 1)) * 0.96 * (mi === 2 ? 0.8 : 1);
        const sg = squareSail(wBot, wTop, hgt, k === 0 ? 0.17 : 0.15);
        if (!(mi === 2 && k === 0)) { const sm = new THREE.Mesh(sg, M.sailRust); sm.position.y = bot; sm.position.z = 0.3; brace.add(sm); }
      }
      v.yards.push({ brace, mast: mi });
      // shrouds with ratlines
      for (const s of [-1, 1]) {
        const top = [0, y0 + m.h * 0.42, m.z]; const ch = [s * o.B * 0.52, deckY(o, m.z) + 1.2, m.z - 1.5];
        for (let q = -1; q <= 1; q++) R(top, [ch[0], ch[1], ch[2] + q * 1.4]);
        for (let q = 1; q < 9; q++) { const t = q / 9; R([top[0] + (ch[0] - top[0]) * t, top[1] + (ch[1] - top[1]) * t, top[2] + (ch[2] - 1.4 - top[2]) * t], [top[0] + (ch[0] - top[0]) * t, top[1] + (ch[1] - top[1]) * t, top[2] + (ch[2] + 1.4 - top[2]) * t]); }
        R([0, y0 + m.h, m.z], [s * o.B * 0.5, deckY(o, m.z) + 1.2, m.z - 4]);
      }
      // stays forward
      const fz = mi === 0 ? 38 : masts[mi - 1].z;
      R([0, y0 + m.h * 0.98, m.z], [0, mi === 0 ? bsY + 4 : deckY(o, fz) + 2, fz]);
      R([0, y0 + m.h * 0.7, m.z], [0, mi === 0 ? bsY + 2.4 : deckY(o, fz) + 1, mi === 0 ? 33 : fz]);
    });
    // spanker (fore-and-aft sail on the mizzen) and jibs
    const sp = new THREE.Group(); sp.position.set(0, deckY(o, -14) + 2.5, -14.6); body.add(sp);
    const span = new THREE.Mesh(sailGeo({ foot: 9.5, head: 6.5, h: 13, depth: 0.08, quad: true, rake: 0 }), M.sailRust); sp.add(span);
    v.sails.push({ pivot: sp, mesh: span, kind: 'main', max: 1.0 });
    for (let k = 0; k < 3; k++) {
      const jp = new THREE.Group(); jp.position.set(0, bsY + 1.6 + k * 0.8, 30 + k * 2.3); body.add(jp);
      const h = 22 - k * 3; const ang = Math.atan2(30 + k * 2.3 - 14, h);
      const jib = new THREE.Mesh(sailGeo({ foot: 8 - k, h, depth: 0.08, roach: -0.04 }), M.sailRust); jib.rotation.x = ang; jp.add(jib);
      v.sails.push({ pivot: jp, mesh: jib, kind: 'jib', max: 0.8 });
    }
    v.mastTop = new THREE.Vector3(0, deckY(o, 0) + 40, 0);
    v.deckCams.helm = { pos: new THREE.Vector3(4.3, deckY(o, -22) + 1.65 + 1.7, -22), look: new THREE.Vector3(1.5, 12, 30), mirrorLee: true };
    v.deckCams.rail = { pos: new THREE.Vector3(5.9, deckY(o, -10) + 2.4, -10), look: new THREE.Vector3(11, -2.5, -38) };
    v.nav = { port: [5.2, deckY(o, 8) + 1.6, 8], stbd: [-5.2, deckY(o, 8) + 1.6, 8], mast: [0, deckY(o, 14) + 16, 14.5], stern: [0, deckY(o, -25) + 2.8, -26] };
    v.lanterns = [[2.4, deckY(o, -25) + 3.4, -25.8], [-2.4, deckY(o, -25) + 3.4, -25.8]];
  }

  if (key === 'launch') {
    o = { L: 11, B: 3.2, T: 0.75, D: 1.05, shape: 'v', entry: 1.6, bowFull: 0.55, transom: 0.86, run: 6, sheerBow: 0.35, sheerStern: 0.0, rakeBow: 1.8, rakeStern: 0, flare: 0.18, forefoot: 0.25, sternRise: 0.05,
      bottom: 0x2a2e34, boot: 0x0e1a30, top: 0xf2f2ee, sheer: 0x0e1a30, deck: 0xc89a6a, transomColor: 0xb07a4a };
    const g = hullGeometry(o); body.add(new THREE.Mesh(g, M.hull));
    // swim platform, cabin, windscreen, rails
    woodParts.push(B3(3.0, 0.12, 0.8, 0, 0.15, -5.8, 0xc89a6a, rnd));
    const cy = deckY(o, 1.0);
    parts.push(B3(2.4, 0.6, 3.4, 0, cy + 0.3, 1.4, 0xf2f2ee, rnd));
    const ws = new THREE.BoxGeometry(2.5, 0.65, 0.06); ws.rotateX(-0.55); ws.translate(0, cy + 0.85, -0.45);
    const wsm = new THREE.Mesh(ws, M.glass); body.add(wsm);
    parts.push(B3(2.6, 0.08, 2.0, 0, cy + 1.25, -1.4, 0xf2f2ee, rnd));
    for (const s of [-1, 1]) parts.push(B3(0.06, 0.9, 0.06, s * 1.2, cy + 0.8, -2.3, 0xc0c4c8, rnd));
    for (const s of [-1, 1]) { let prev = null; for (let z = 0.5; z <= 5.4; z += 0.6) { const p = [s * deckHalf(o, z) * 0.9, deckY(o, z) + 0.35, z]; if (prev) R(prev, p); prev = p; } }
    // helm seats and outboard look-alike sterndrive
    parts.push(B3(1.6, 0.5, 0.7, 0, deckY(o, -2.4) + 0.25, -2.4, 0xe8e0d0, rnd));
    v.windows.push({ pos: new THREE.Vector3(0, cy + 0.32, 3.11), w: 1.2, h: 0.18, rot: 0 });
    v.mastTop = new THREE.Vector3(0, cy + 1.9, -1.4);
    parts.push(CYL(0.03, 0.03, 0.6, 0, cy + 1.29, -1.4, 0xc0c4c8));
    v.deckCams.helm = { pos: new THREE.Vector3(0.45, cy + 1.15, -1.9), look: new THREE.Vector3(0.2, 1.0, 12) };
    v.deckCams.rail = { pos: new THREE.Vector3(1.3, deckY(o, -4.6) + 1.2, -4.8), look: new THREE.Vector3(3.2, -0.6, -18) };
    v.nav = { port: [1.3, cy + 0.65, 2.9], stbd: [-1.3, cy + 0.65, 2.9], mast: [0, cy + 1.95, -1.4], stern: [0, deckY(o, -5.4) + 0.4, -5.6] };
  }

  if (key === 'liner') {
    o = { L: 230, B: 30, T: 9, D: 14, shape: 'box', entry: 1.9, bowFull: 0.6, transom: 0.4, run: 2.4, sheerBow: 4.5, sheerStern: 1.5, rakeBow: 16, rakeStern: -6, flare: 0.14, forefoot: 0.45, sternRise: 0.3,
      bottom: 0x6a2420, boot: 0x1a1a1c, top: 0x1e2024, sheer: 0xf0eee8, deck: 0xb89a74, transomColor: 0x101216, ns: 80, nv: 18 };
    const g = hullGeometry(o); body.add(new THREE.Mesh(g, M.hull));
    // hull windows: two rows of portholes
    for (let row = 0; row < 2; row++) v.windows.push({ strip: true, side: 1, y: o.D * (0.55 + row * 0.18), z0: -85, z1: 80, n: 60, w: 0.7, h: 0.7, o });
    for (let row = 0; row < 2; row++) v.windows.push({ strip: true, side: -1, y: o.D * (0.55 + row * 0.18), z0: -85, z1: 80, n: 60, w: 0.7, h: 0.7, o });
    // superstructure tiers
    const tiers = [{ y: o.D, h: 3.2, z0: -78, z1: 70, w: 0.92 }, { y: o.D + 3.2, h: 3.0, z0: -70, z1: 62, w: 0.88 }, { y: o.D + 6.2, h: 3.0, z0: -60, z1: 55, w: 0.84 }, { y: o.D + 9.2, h: 2.8, z0: -40, z1: 50, w: 0.8 }, { y: o.D + 12, h: 3, z0: 34, z1: 50, w: 0.7 }];
    tiers.forEach((t, k) => {
      const len = t.z1 - t.z0, zc = (t.z0 + t.z1) / 2;
      parts.push(B3(o.B * t.w, t.h, len, 0, t.y + t.h / 2, zc, 0xf2f0ea, rnd));
      parts.push(B3(o.B * t.w + 0.6, 0.25, len + 0.6, 0, t.y + t.h, zc, 0xe0dcd2, rnd));
      for (const s of [-1, 1]) v.windows.push({ strip: true, side: s, x: s * (o.B * t.w / 2 + 0.03), y: t.y + t.h * 0.5, z0: t.z0 + 2, z1: t.z1 - 2, n: Math.floor(len / 2.6), w: 1.5, h: 1.2 });
      if (k === 4) v.windows.push({ pos: new THREE.Vector3(0, t.y + t.h * 0.55, t.z1 + 0.05), w: o.B * t.w * 0.85, h: 1.2, rot: 0 });
    });
    // bridge wings
    parts.push(B3(o.B * 1.02, 0.6, 3, 0, o.D + 13.2, 48, 0xf2f0ea, rnd));
    // funnels
    for (const fz of [-12, 14]) {
      const fg = new THREE.CylinderGeometry(4.2, 4.6, 15, 18); fg.scale(1, 1, 1.6); fg.rotateX(-0.12); fg.translate(0, o.D + 19.5, fz);
      const fc = fg.attributes.position; const cols = [];
      for (let i = 0; i < fc.count; i++) { const y = fc.getY(i); const c = y > o.D + 24.5 ? [0.04, 0.04, 0.04] : [0.62, 0.1, 0.06]; cols.push(...c); }
      const fn = fg.toNonIndexed(); const fcc = []; const fp = fn.attributes.position; for (let i = 0; i < fp.count; i++) { const y = fp.getY(i); fcc.push(...(y > o.D + 24.5 ? [0.04, 0.04, 0.04] : [0.62, 0.1, 0.06])); }
      fn.setAttribute('color', new THREE.Float32BufferAttribute(fcc, 3)); fn.deleteAttribute('uv'); parts.push(fn);
    }
    // lifeboats
    for (const s of [-1, 1]) for (let k = 0; k < 9; k++) {
      const lb = new THREE.CapsuleGeometry(1.2, 6, 3, 8); lb.rotateX(Math.PI / 2); lb.scale(1, 0.7, 1); lb.translate(s * (o.B * 0.46), o.D + 7.5, -45 + k * 9);
      parts.push(paint(lb, 0xe86a20));
    }
    // masts
    parts.push(CYL(0.5, 0.25, 22, 0, o.D + 15, 52, 0xe8e6e0), CYL(0.5, 0.25, 16, 0, o.D + 4, -80, 0xe8e6e0));
    R([0, o.D + 37, 52], [0, deckY(o, 112) + 3, 112]); R([0, o.D + 37, 52], [0, o.D + 30, 14]); R([0, o.D + 26, 14], [0, o.D + 20, -12]); R([0, o.D + 30, -12], [0, o.D + 20, -80]);
    v.mastTop = new THREE.Vector3(0, o.D + 37, 52);
    v.deckCams.helm = { pos: new THREE.Vector3(14.2, o.D + 15.3, 48.5), look: new THREE.Vector3(2, o.D, 170) };
    v.deckCams.rail = { pos: new THREE.Vector3(o.B * 0.47, o.D + 4.8, -78), look: new THREE.Vector3(o.B * 0.7, -2, -180) };
    v.nav = { port: [o.B * 0.52, o.D + 13.6, 48], stbd: [-o.B * 0.52, o.D + 13.6, 48], mast: [0, o.D + 37.5, 52], stern: [0, o.D + 2, -112], mast2: [0, o.D + 20.5, -80] };
  }

  if (parts.length) body.add(new THREE.Mesh(merge(parts), M.hull));
  if (woodParts.length) { const gw = merge(woodParts); gw.computeVertexNormals(); body.add(new THREE.Mesh(gw, M.wood)); }
  if (ropes.length) {
    const rg = new THREE.BufferGeometry(); rg.setAttribute('position', new THREE.Float32BufferAttribute(ropes, 3));
    v.ropes = new THREE.LineSegments(rg, M.rope); body.add(v.ropes);
  }
  // windows (lit at night)
  const wg = [];
  for (const w of v.windows) {
    if (w.strip) {
      for (let k = 0; k < w.n; k++) {
        const z = w.z0 + ((w.z1 - w.z0) * (k + 0.5)) / w.n;
        const x = w.x ?? w.side * (deckHalf(w.o, z) * Math.pow(Math.sin((w.y / w.o.D) * Math.PI / 2), 0.18) * (1 + 0.14 * Math.max(0, w.y / w.o.D - 0.55) / 0.45) + 0.05);
        if (Math.abs(x) < 0.5) continue;
        const pg = new THREE.PlaneGeometry(w.w, w.h); pg.rotateY(w.side * Math.PI / 2); pg.translate(x, w.y, z);
        if (rnd() < 0.82) wg.push(pg);
      }
    } else { const pg = new THREE.PlaneGeometry(w.w, w.h); pg.rotateY(w.rot); pg.translate(w.pos.x, w.pos.y, w.pos.z); wg.push(pg); }
  }
  if (wg.length) { v.windowMesh = new THREE.Mesh(merge(wg), M.window); body.add(v.windowMesh); }
  // navigation lights: red port, green starboard, white masthead and stern
  const size = Math.max(0.6, o.L * 0.025);
  const addNav = (p, col, kind) => { if (!p) return; const s = navLight(col, size * (kind === 'mast' ? 1.3 : 1)); s.position.set(...p); body.add(s); v.lights.push({ sprite: s, kind, color: new THREE.Color(col) }); };
  addNav(v.nav.port, 0xff2a1a, 'port'); addNav(v.nav.stbd, 0x20ff60, 'stbd'); addNav(v.nav.mast, 0xfff4e0, 'mast'); addNav(v.nav.stern, 0xfff4e0, 'stern'); addNav(v.nav.mast2, 0xfff4e0, 'mast');
  for (const l of v.lanterns || []) addNav(l, 0xffb050, 'lantern');
  body.traverse((m) => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
  v.dims = o;
  v.bowZ = o.L / 2 + (o.rakeBow ?? 0) * 0.3; v.sternZ = -o.L / 2;
  return v;
}

// a small boat for harbours and fishing grounds (no rig, one material)
export function smallBoat(U, locKey, rnd = Math.random) {
  const M = mats(U);
  const L = 5 + rnd() * 4, B = L * 0.32;
  const palettes = { india: [[0x2a6a9a, 0xe8c040, 0xc83a2a], [0x3a8a5a, 0xe8e0c8, 0x2a4a8a]], med: [[0x2a5aa0, 0xf0ece0, 0xf0ece0], [0xe8e0c8, 0x3a7ab0, 0xb03a2a]], atlantic: [[0xb83a2a, 0x1e2a3a, 0xe8e4d8], [0x2a4a6a, 0xe8e4d8, 0x1a1a1a]], tropical: [[0xf0ece0, 0x3aa0b0, 0xf0ece0], [0xe8d0a0, 0x2a6a8a, 0xf0ece0]], fjord: [[0xb83a2a, 0xe8e4d8, 0x1e2a3a]] };
  const pal = (palettes[locKey] || palettes.med)[Math.floor(rnd() * 2) % (palettes[locKey] || palettes.med).length];
  const o = { L, B, T: 0.4, D: 0.55, shape: 'round', entry: 1.8, bowFull: 0.7, transom: 0.5, sheerBow: 0.35, sheerStern: 0.15, rakeBow: 0.6, flare: 0.15, bands: [pal[0], pal[0], pal[1], pal[2]], bottom: 0x3a2a22, boot: 0x1a1a1a, deck: 0x7a6248, ns: 20, nv: 8 };
  const g = hullGeometry(o);
  const grp = new THREE.Group(); grp.add(new THREE.Mesh(g, M.wood));
  if (rnd() < 0.5) { const c = new THREE.Mesh(paint(new THREE.BoxGeometry(B * 0.6, 0.9, L * 0.22).translate(0, o.D + 0.45, -L * 0.15), 0xe8e2d0), M.wood); grp.add(c); }
  if (locKey === 'india' && rnd() < 0.6) { const m = new THREE.Mesh(paint(new THREE.CylinderGeometry(0.05, 0.06, 3.5, 5).translate(0, o.D + 1.75, L * 0.15), 0x5a4430), M.wood); grp.add(m); }
  grp.traverse((m) => { if (m.isMesh) m.castShadow = true; });
  grp.userData.L = L;
  return grp;
}

// distant ships on the horizon: long low silhouettes with a few lights
export function horizonShip(U, kind, rnd = Math.random) {
  const M = mats(U); const parts = [];
  if (kind === 'cargo') {
    const L = 160 + rnd() * 120;
    parts.push(paint(new THREE.BoxGeometry(L * 0.14, 10, L).translate(0, 4, 0), 0x2a2e34));
    parts.push(paint(new THREE.CylinderGeometry(L * 0.07, L * 0.07, 10, 3).rotateY(Math.PI / 6).scale(1, 1, 2.2).translate(0, 4, L / 2), 0x2a2e34));
    for (let k = 0; k < 10; k++) { const c = [0xa03a2a, 0x2a5a8a, 0x3a7a4a, 0xc8a040, 0x6a6a6a][Math.floor(rnd() * 5)]; parts.push(paint(new THREE.BoxGeometry(L * 0.13, 5 + rnd() * 7, L * 0.07).translate(0, 11 + rnd() * 2, -L * 0.3 + k * L * 0.075), c)); }
    parts.push(paint(new THREE.BoxGeometry(L * 0.13, 16, L * 0.08).translate(0, 17, -L * 0.42), 0xe8e8e2));
    parts.push(paint(new THREE.BoxGeometry(2.5, 8, 4).translate(0, 29, -L * 0.44), 0xa03a2a));
  } else if (kind === 'tanker') {
    const L = 200 + rnd() * 100;
    parts.push(paint(new THREE.BoxGeometry(L * 0.16, 8, L).translate(0, 2, 0), 0x6a2a24));
    parts.push(paint(new THREE.BoxGeometry(L * 0.14, 14, L * 0.08).translate(0, 13, -L * 0.42), 0xe8e8e2));
  } else {
    const L = 30 + rnd() * 20;
    parts.push(paint(new THREE.BoxGeometry(L * 0.25, 4, L).translate(0, 1, 0), 0xe8e8e2));
    parts.push(paint(new THREE.BoxGeometry(L * 0.2, 4, L * 0.4).translate(0, 5, -L * 0.1), 0xe8e8e2));
  }
  const m = new THREE.Mesh(merge(parts), M.hull);
  const grp = new THREE.Group(); grp.add(m);
  const lw = navLight(0xfff0d0, 7); lw.position.set(0, 30, 0); grp.add(lw);
  grp.userData.light = lw;
  return grp;
}
