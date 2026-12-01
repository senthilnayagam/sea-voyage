import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// Small procedural builders for things that stand on the land. Everything is geometry plus vertex colour.

export function paint(geo, color, jitter = 0, rnd = Math.random) {
  geo = geo.index ? geo.toNonIndexed() : geo;
  const n = geo.attributes.position.count, c = new THREE.Color(color), arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i += 3) {
    const j = 1 + (rnd() - 0.5) * jitter;
    for (let k = 0; k < 3 && i + k < n; k++) { arr[(i + k) * 3] = c.r * j; arr[(i + k) * 3 + 1] = c.g * j; arr[(i + k) * 3 + 2] = c.b * j; }
  }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  if (geo.attributes.uv) geo.deleteAttribute('uv');
  return geo;
}
export const merge = (list) => mergeGeometries(list.map((g) => {
  g = g.index ? g.toNonIndexed() : g;
  for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'color'].includes(k)) g.deleteAttribute(k);
  if (!g.attributes.normal) g.computeVertexNormals();
  if (!g.attributes.color) g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 3).fill(1), 3));
  g.morphAttributes = {};
  return g;
}), false);
const T = (g, x, y, z) => { g.translate(x, y, z); return g; };

export function rngFrom(seed) { let s = (seed * 2654435761) >>> 0 || 1; return () => ((s = (s ^ (s << 13)) >>> 0, s = (s ^ (s >>> 17)) >>> 0, s = (s ^ (s << 5)) >>> 0) / 4294967296); }

// --- lighthouse -------------------------------------------------------------------------------------------
export function lighthouseGeometry(style = 'white', rnd = Math.random) {
  const parts = [];
  const H = style === 'tall' ? 26 : 18;
  const bands = style === 'red' ? 5 : style === 'black' ? 3 : 0;
  const segs = 10;
  for (let i = 0; i < segs; i++) {
    const y0 = (i / segs) * H, y1 = ((i + 1) / segs) * H;
    const r0 = 2.3 - (i / segs) * 0.8, r1 = 2.3 - ((i + 1) / segs) * 0.8;
    const col = bands && Math.floor((i / segs) * bands * 2) % 2 === 1 ? (style === 'red' ? 0xb02a22 : 0x1e1e22) : 0xf2efe8;
    parts.push(paint(T(new THREE.CylinderGeometry(r1, r0, y1 - y0, 20, 1), 0, (y0 + y1) / 2, 0), col, 0.02, rnd));
  }
  parts.push(paint(T(new THREE.CylinderGeometry(2.0, 2.0, 0.35, 20), 0, H + 0.17, 0), 0x2a2a2a));       // gallery
  parts.push(paint(T(new THREE.CylinderGeometry(1.05, 1.05, 0.9, 12), 0, H + 0.8, 0), 0x2a2a2a));       // base of lantern
  parts.push(paint(T(new THREE.ConeGeometry(1.25, 1.2, 12), 0, H + 3.2, 0), style === 'red' ? 0xb02a22 : 0x30343a)); // cap
  // keeper's cottage
  parts.push(paint(T(new THREE.BoxGeometry(7, 3.4, 5), 5.5, 1.7, 1), 0xece8de, 0.03, rnd));
  const roof = new THREE.CylinderGeometry(0.01, 3.4, 7.4, 4, 1); roof.rotateZ(Math.PI / 2); roof.rotateX(Math.PI / 4); roof.scale(1, 0.55, 1);
  parts.push(paint(T(roof, 5.5, 3.4 + 0.95, 1), style === 'red' ? 0x8a3a2c : 0x3c3f46));
  const geo = merge(parts); geo.computeVertexNormals();
  return { geo, H, lantern: new THREE.Vector3(0, H + 1.9, 0) };
}

export function lanternGlass() {
  return new THREE.CylinderGeometry(0.95, 0.95, 1.5, 12, 1, true).translate(0, 0, 0);
}

// a soft rotating beam (two opposite cones), additive
export function beamMesh() {
  const len = 420;
  const g = new THREE.CylinderGeometry(0.6, 16, len, 24, 1, true); g.rotateZ(Math.PI / 2); g.translate(len / 2, 0, 0);
  const g2 = g.clone(); g2.rotateY(Math.PI);
  const geo = mergeGeometries([g, g2]);
  const mat = new THREE.ShaderMaterial({
    uniforms: { uI: { value: 0 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    vertexShader: `varying vec3 vP; varying vec3 vN; varying vec3 vV; void main(){ vP = position; vec4 w = modelMatrix * vec4(position,1.0); vN = normalize(mat3(modelMatrix) * normal); vV = normalize(cameraPosition - w.xyz); gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `uniform float uI; varying vec3 vP; varying vec3 vN; varying vec3 vV; void main(){ float d = abs(vP.x); float a = exp(-d / 140.0) * (1.0 - smoothstep(380.0, 420.0, d)); float edge = pow(abs(dot(normalize(vN), vV)), 1.5); gl_FragColor = vec4(vec3(1.0, 0.92, 0.75) * a * edge * uI * 0.35, 1.0); }`,
  });
  return new THREE.Mesh(geo, mat);
}

// --- houses -------------------------------------------------------------------------------------------------
export function houseGeometry(kind = 'gable') {
  const walls = new THREE.BoxGeometry(1, 1, 1); walls.translate(0, 0.5, 0);
  let roof;
  if (kind === 'flat') { roof = new THREE.BoxGeometry(1.06, 0.08, 1.06); roof.translate(0, 1.04, 0); }
  else { roof = new THREE.CylinderGeometry(0.001, 0.75, 1.1, 4, 1); roof.rotateY(Math.PI / 4); roof.scale(1.0, 0.55, 1.0); roof.translate(0, 0.3025, 0); }
  return { walls, roof };
}

// --- palm ----------------------------------------------------------------------------------------------------
export function palmGeometry(rnd = Math.random) {
  const parts = [];
  const H = 11, lean = 1.6;
  const pts = []; for (let i = 0; i <= 8; i++) { const t = i / 8; pts.push(new THREE.Vector3(lean * t * t, H * t, 0)); }
  const curve = new THREE.CatmullRomCurve3(pts);
  const trunk = new THREE.TubeGeometry(curve, 10, 0.22, 6, false);
  // taper
  const p = trunk.attributes.position;
  for (let i = 0; i < p.count; i++) { const y = p.getY(i) / H; const c = curve.getPointAt(Math.min(1, Math.max(0, y))); const s = 1.25 - 0.45 * y; p.setX(i, c.x + (p.getX(i) - c.x) * s); p.setZ(i, c.z + (p.getZ(i) - c.z) * s); }
  parts.push(paint(trunk, 0x7a6a55, 0.15, rnd));
  const top = curve.getPointAt(1);
  const fronds = 11;
  for (let f = 0; f < fronds; f++) {
    const ang = (f / fronds) * Math.PI * 2 + rnd() * 0.3;
    const len = 4.2 + rnd() * 1.6, droop = 0.6 + rnd() * 0.5;
    const segs = 7, verts = [], idx = [];
    for (let s = 0; s <= segs; s++) {
      const t = s / segs, r = t * len, y = Math.sin(t * Math.PI * 0.6) * 1.1 - t * t * len * droop * 0.55;
      const w = Math.sin(t * Math.PI) * 0.75 + 0.05;
      const cx = Math.cos(ang) * r, cz = Math.sin(ang) * r;
      const nx = -Math.sin(ang) * w, nz = Math.cos(ang) * w;
      verts.push(cx - nx, y - w * 0.25, cz - nz, cx, y + 0.06, cz, cx + nx, y - w * 0.25, cz + nz);
      if (s < segs) { const a = s * 3; idx.push(a, a + 3, a + 1, a + 1, a + 3, a + 4, a + 1, a + 4, a + 2, a + 2, a + 4, a + 5); }
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3)); g.setIndex(idx);
    g.translate(top.x, top.y, top.z);
    parts.push(paint(g, rnd() < 0.2 ? 0x8a8a3a : 0x3f6a26, 0.2, rnd));
  }
  const geo = merge(parts); geo.computeVertexNormals();
  return geo;
}

export function coniferGeometry(rnd = Math.random, color = 0x24391f) {
  const parts = [paint(T(new THREE.CylinderGeometry(0.15, 0.25, 2, 5), 0, 1, 0), 0x4a3a2a)];
  for (let i = 0; i < 4; i++) {
    const y = 1.5 + i * 2.1, r = 2.4 - i * 0.5;
    parts.push(paint(T(new THREE.ConeGeometry(r, 3.2, 7), 0, y + 1.4, 0), color, 0.18, rnd));
  }
  const g = merge(parts); g.computeVertexNormals(); return g;
}
export function cypressGeometry(rnd = Math.random) {
  const g = new THREE.SphereGeometry(1, 7, 6); g.scale(1.1, 4.5, 1.1); g.translate(0, 4.5, 0);
  const out = merge([paint(g, 0x2c3a22, 0.2, rnd)]); out.computeVertexNormals(); return out;
}
export function shrubGeometry(rnd = Math.random, color = 0x4c5a30) {
  const g = new THREE.IcosahedronGeometry(1.6, 0); g.scale(1.3, 0.8, 1.3); g.translate(0, 0.6, 0);
  const out = merge([paint(g, color, 0.25, rnd)]); out.computeVertexNormals(); return out;
}

export function rockGeometry(rnd = Math.random, color = 0x55524c) {
  const g = new THREE.IcosahedronGeometry(1, 2);
  const p = g.attributes.position;
  const o = [rnd() * 10, rnd() * 10, rnd() * 10];
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const n = 1 + 0.28 * Math.sin(x * 3.1 + o[0]) * Math.sin(y * 2.7 + o[1]) * Math.sin(z * 3.3 + o[2]) + 0.12 * Math.sin(x * 7 + y * 6 + o[2]);
    p.setXYZ(i, x * n, y * n * 1.0, z * n);
  }
  const out = paint(g, color, 0.25, rnd); out.computeVertexNormals(); return out;
}

// a sea arch: a bent, lumpy tube of rock
export function archGeometry(rnd = Math.random, color = 0x5a554e) {
  const curve = new THREE.CatmullRomCurve3([new THREE.Vector3(-22, -6, 0), new THREE.Vector3(-18, 14, 0), new THREE.Vector3(0, 24, 0), new THREE.Vector3(18, 14, 0), new THREE.Vector3(22, -6, 0)]);
  const g = new THREE.TubeGeometry(curve, 40, 7, 10, false);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const n = 1 + 0.18 * Math.sin(x * 0.4 + rnd() * 0.2) * Math.sin(y * 0.5) + 0.1 * Math.sin(z * 0.9 + x * 0.3);
    p.setXYZ(i, x, y, z * n * 1.3);
  }
  const out = paint(g, color, 0.3, rnd); out.computeVertexNormals(); return out;
}

// --- temple (South Indian gopuram on a headland) ---------------------------------------------------------------
export function templeGeometry(rnd = Math.random) {
  const parts = [];
  const ochre = 0xd8b27a, white = 0xeee6d6, dark = 0x8a5a3a;
  parts.push(paint(T(new THREE.BoxGeometry(16, 6, 11), 0, 3, 0), white, 0.04, rnd));
  for (let i = 0; i < 7; i++) {
    const w = 13 - i * 1.5, d = 8 - i * 0.85, h = 2.4;
    parts.push(paint(T(new THREE.BoxGeometry(w, h, d), 0, 6 + i * h + h / 2, 0), i % 2 ? ochre : 0xe2c08c, 0.06, rnd));
    for (let s = -1; s <= 1; s += 2) parts.push(paint(T(new THREE.BoxGeometry(0.6, 0.9, d + 0.2), s * (w / 2 - 0.3), 6 + i * h + h, 0), dark, 0.05, rnd));
  }
  const top = new THREE.CylinderGeometry(0.8, 2.2, 3, 4, 1); top.rotateY(Math.PI / 4); top.scale(1.6, 1, 0.9);
  parts.push(paint(T(top, 0, 6 + 7 * 2.4 + 1.5, 0), ochre));
  for (let k = -1; k <= 1; k++) parts.push(paint(T(new THREE.ConeGeometry(0.35, 1.4, 8), k * 1.6, 6 + 7 * 2.4 + 3.7, 0), 0xc8a040));
  // mandapam: pillared hall beside it
  parts.push(paint(T(new THREE.BoxGeometry(14, 0.8, 10), 15, 4.6, 0), white));
  parts.push(paint(T(new THREE.BoxGeometry(14, 1.2, 10), 15, 0.6, 0), 0xb8a888));
  for (let a = 0; a < 4; a++) for (let b = 0; b < 3; b++) parts.push(paint(T(new THREE.CylinderGeometry(0.35, 0.4, 3.4, 6), 9 + a * 4, 2.9, -4 + b * 4), white));
  const geo = merge(parts); geo.computeVertexNormals(); return geo;
}

// Chinese fishing net (Kochi): a cantilever frame of poles and a net hung below
export function fishingNetGeometry() {
  const v = [];
  const L = (a, b) => v.push(a[0], a[1], a[2], b[0], b[1], b[2]);
  const pivot = [0, 3, 0];
  const tip = [18, 8, 0];
  L([0, 0, -1.5], pivot); L([0, 0, 1.5], pivot); L(pivot, tip); L([-6, 1, 0], pivot);
  const corners = [[13, 9, -6], [13, 9, 6], [23, 9, -6], [23, 9, 6]];
  for (const c of corners) L(tip, c);
  for (let i = 0; i < 4; i++) L(corners[i], [18, 2, (i % 2 ? 1 : -1) * 1]);
  for (let i = 0; i <= 8; i++) { const t = i / 8; L([13 + 10 * t, 9 - Math.sin(t * Math.PI) * 5, -6], [13 + 10 * t, 9 - Math.sin(t * Math.PI) * 5, 6]); }
  for (let i = 0; i <= 8; i++) { const z = -6 + 12 * (i / 8); for (let s = 0; s < 8; s++) { const t0 = s / 8, t1 = (s + 1) / 8; L([13 + 10 * t0, 9 - Math.sin(t0 * Math.PI) * 5, z], [13 + 10 * t1, 9 - Math.sin(t1 * Math.PI) * 5, z]); } }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  return g;
}

// pier: deck and piles
export function pierGeometry(len, rnd = Math.random, wood = 0x6e5a44) {
  const parts = [];
  parts.push(paint(T(new THREE.BoxGeometry(3.2, 0.35, len), 0, 2.4, len / 2), wood, 0.05, rnd));
  for (let z = 1; z < len; z += 4) for (const s of [-1.4, 1.4]) parts.push(paint(T(new THREE.CylinderGeometry(0.18, 0.2, 9, 5), s, -2.0, z), 0x4a3c2e, 0.1, rnd));
  for (let z = 0; z < len; z += 2) parts.push(paint(T(new THREE.BoxGeometry(3.3, 0.06, 0.5), 0, 2.6, z), 0x7a644a, 0.15, rnd));
  for (const s of [-1.55, 1.55]) parts.push(paint(T(new THREE.BoxGeometry(0.08, 0.08, len), s, 3.5, len / 2), 0x5a4a38));
  const geo = merge(parts); geo.computeVertexNormals(); return geo;
}

// waterfall ribbon with animated foam streaks
export function waterfallMesh(h, w, U) {
  const g = new THREE.PlaneGeometry(w, h, 4, 24); g.translate(0, h / 2, 0);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const y = p.getY(i) / h; p.setZ(i, Math.pow(1 - y, 2) * 6 + Math.sin(y * 9) * 1.2); }
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: U.uTime, uLight: { value: new THREE.Color(1, 1, 1) } }, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    vertexShader: `varying vec2 vUv; varying vec3 vW; void main(){ vUv = uv; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `uniform float uTime; uniform vec3 uLight; varying vec2 vUv;
      float h(vec2 p){ return fract(sin(dot(p, vec2(12.9, 78.2))) * 43758.5); }
      float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
      void main(){ float s = n(vec2(vUv.x * 14.0, vUv.y * 6.0 + uTime * 2.2)) * 0.6 + n(vec2(vUv.x * 30.0, vUv.y * 14.0 + uTime * 3.5)) * 0.4;
        float edge = smoothstep(0.0, 0.25, vUv.x) * smoothstep(1.0, 0.75, vUv.x);
        float a = edge * smoothstep(0.35, 0.8, s) * (0.55 + 0.45 * (1.0 - vUv.y));
        gl_FragColor = vec4(uLight * (0.75 + 0.25 * s), a * 0.45); }`,
  });
  return new THREE.Mesh(g, mat);
}
