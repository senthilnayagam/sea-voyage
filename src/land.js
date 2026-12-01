import * as THREE from 'three';
import { hazeMaterial } from './glsl.js';
import * as P from './props.js';

// The endless coast. Land is placed per large grid cell from a hash of the cell and the location, so it is the same
// every time you pass but never repeats in a way you notice. heightAt() is analytic (used for the seabed, the
// autopilot and camera placement); meshes are built from it in the background, near ones dense, far ones coarse.

const CELL = 1700;
// ---------- noise ----------
function h2(i, j, s) { let h = (i * 374761393 + j * 668265263 + s * 2147483647) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }
function vnoise(x, z, s) {
  const i = Math.floor(x), j = Math.floor(z), fx = x - i, fz = z - j;
  const u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
  const a = h2(i, j, s), b = h2(i + 1, j, s), c = h2(i, j + 1, s), d = h2(i + 1, j + 1, s);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(x, z, s, oct = 5) { let t = 0, a = 0.5, n = 0; for (let o = 0; o < oct; o++) { t += a * vnoise(x, z, s + o * 17); n += a; const nx = x * 1.62 + z * 1.18, nz = -x * 1.18 + z * 1.62; x = nx; z = nz; a *= 0.5; } return t / n; }
function ridge(x, z, s, oct = 4) { let t = 0, a = 0.5, n = 0; for (let o = 0; o < oct; o++) { t += a * (1 - Math.abs(vnoise(x, z, s + o * 31) * 2 - 1)); n += a; x *= 2.03; z *= 2.03; a *= 0.5; } return t / n; }
const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

const STYLE = {
  tropical: { rock: 0x4d4741, veg: 0x3f7a2c, veg2: 0x6a8a3a, H: [8, 46], R: [140, 380], cliff: [0, 6], beach: 0.8, shelf: true, props: ['palms', 'palms', 'harbour', 'cave'], lighthouse: 0.25, far: { n: 3, h: [40, 140] } },
  med: { rock: 0xa49480, veg: 0x5a6234, veg2: 0x9a8a5e, H: [60, 190], R: [220, 520], cliff: [20, 55], beach: 0.15, shelf: false, props: ['village', 'village', 'harbour', 'trees', 'cave', 'arch'], lighthouse: 0.4, far: { n: 4, h: [250, 700] } },
  india: { rock: 0x8a5238, veg: 0x3c6626, veg2: 0x5e7a34, H: [22, 75], R: [180, 460], cliff: [8, 22], beach: 0.6, shelf: false, props: ['temple', 'palms', 'harbour', 'palms', 'nets'], lighthouse: 0.5, far: { n: 3, h: [60, 220] } },
  atlantic: { rock: 0x58544e, veg: 0x55613a, veg2: 0x6e5c48, H: [24, 95], R: [150, 420], cliff: [14, 40], beach: 0.1, shelf: false, props: ['stacks', 'arch', 'cave', 'cottages', 'harbour'], lighthouse: 0.65, far: { n: 3, h: [120, 380] } },
  fjord: { rock: 0x5c5c58, veg: 0x2c4626, veg2: 0x3a5230, H: [0, 0], R: [0, 0], cliff: [0, 0], beach: 0, shelf: false, props: [], lighthouse: 0, far: { n: 0, h: [0, 0] } },
};

export class Land {
  constructor(U, scene, bedScene, locKey, makeSmallBoat) {
    this.U = U; this.scene = scene; this.bedScene = bedScene; this.makeSmallBoat = makeSmallBoat;
    this.group = new THREE.Group(); scene.add(this.group);
    this.bedGroup = new THREE.Group(); bedScene.add(this.bedGroup);
    this.chunks = new Map(); this.queue = [];
    this.lamps = []; this.beams = []; this.lanterns = []; this.bells = []; this.moored = []; this.palmMats = []; this.waterfalls = [];
    this.origin = new THREE.Vector3();
    const terrainExtra = (s) => {
      s.fragmentShader = s.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
        { vec3 wp = vHazeWorld;
          float strata = vnoisePP(vec2(wp.y * 0.35, (wp.x + wp.z) / 256.0), vec2(65536.0, 4.0)) * 0.6 + vnoisePP(vec2(wp.y * 1.6, (wp.x - wp.z) / 64.0), vec2(65536.0, 16.0)) * 0.4;
          float mott = fbmP(wp.xz / 16.0, 64.0) * 0.7 + vnoiseP(wp.xz * 0.625, 640.0) * 0.3;
          diffuseColor.rgb *= 0.72 + 0.5 * mix(mott, strata, 0.5);
          float wet = smoothstep(1.2, 0.1, wp.y) * step(-3.0, wp.y);
          diffuseColor.rgb *= 1.0 - wet * 0.45; }`);
      s.fragmentShader = s.fragmentShader.replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, 0.35, smoothstep(1.0, 0.0, vHazeWorld.y) * step(-1.0, vHazeWorld.y));`);
    };
    terrainExtra.key = 'terrain';
    this.terrainMat = hazeMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 }), U, terrainExtra);
    this.propMat = hazeMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }), U);
    this.houseMat = hazeMaterial(new THREE.MeshStandardMaterial({ roughness: 0.85 }), U);
    this.sand = 0xd8c8a8;
    const sway = (s) => {
      s.uniforms.uWind = U.uWindSway;
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime; uniform float uWindSway;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          { float hgt = max(transformed.y - 3.0, 0.0) / 10.0;
            vec3 ip = vec3(0.0);
            #ifdef USE_INSTANCING
              ip = instanceMatrix[3].xyz;
            #endif
            float ph = uTime * 1.3 + ip.x * 0.11 + ip.z * 0.07;
            float sw = (sin(ph) * 0.6 + sin(ph * 2.3) * 0.25) * uWindSway;
            transformed.x += hgt * hgt * sw * 0.9; transformed.z += hgt * hgt * sw * 0.4; }`);
    };
    sway.key = 'sway';
    this.foliageMat = hazeMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, side: THREE.DoubleSide }), U, sway);
    this.bedMat = new THREE.ShaderMaterial({
      uniforms: { uCenter: { value: new THREE.Vector2() }, uSize: { value: 3000 } },
      blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
      depthTest: false, depthWrite: false, side: THREE.DoubleSide,
      vertexShader: `uniform vec2 uCenter; uniform float uSize; varying float vY; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vY = w.y; gl_Position = vec4((w.xz - uCenter) / (uSize * 0.5), 0.0, 1.0); }`,
      fragmentShader: `varying float vY; void main(){ gl_FragColor = vec4(vY + 500.0, 0.0, 0.0, 1.0); }`,
    });
    this.lampMat = new THREE.MeshBasicMaterial({ color: 0xffc070, vertexColors: false });
    this.lanternMat = new THREE.MeshBasicMaterial({ color: 0xfff0c0 });
    this.windowMat = new THREE.MeshBasicMaterial({ color: 0xffb860 });
    this.setLocation(locKey);
  }

  setLocation(key) {
    this.key = key; this.style = STYLE[key]; this.seed = { tropical: 11, med: 23, india: 37, atlantic: 41, fjord: 53 }[key];
    for (const c of this.chunks.values()) this.disposeChunk(c);
    this.chunks.clear(); this.queue.length = 0;
    this.lamps.length = 0; this.beams.length = 0; this.lanterns.length = 0; this.bells.length = 0; this.moored.length = 0; this.waterfalls.length = 0;
    if (this.far) { this.scene.remove(this.far); this.far.geometry.dispose(); }
    this.far = this.makeFarRidges();
    if (this.far) this.scene.add(this.far);
    this.cellCache = new Map();
  }

  // ---------- island descriptors ----------
  cell(i, j) {
    const k = i + ',' + j;
    let c = this.cellCache.get(k);
    if (c !== undefined) return c;
    c = null;
    const s = this.seed, st = this.style;
    if (this.key !== 'fjord') {
      const r = h2(i, j, s);
      // keep the start area open water, with land in view
      const start = Math.abs(i) <= 0 && Math.abs(j) <= 0;
      const loc = { tropical: 0.62, med: 0.66, india: 0.62, atlantic: 0.62 }[this.key];
      if (!start && r < loc) {
        const R = st.R[0] + (st.R[1] - st.R[0]) * h2(i, j, s + 1);
        const pad = R * 1.25;
        const cx = i * CELL + pad + (CELL - 2 * pad) * h2(i, j, s + 2);
        const cz = j * CELL + pad + (CELL - 2 * pad) * h2(i, j, s + 3);
        const H = st.H[0] + (st.H[1] - st.H[0]) * Math.pow(h2(i, j, s + 4), 1.3);
        const cliff = st.cliff[0] + (st.cliff[1] - st.cliff[0]) * h2(i, j, s + 5);
        const rot = h2(i, j, s + 6) * Math.PI * 2;
        const elong = 1 + h2(i, j, s + 7) * 1.1;
        c = { i, j, cx, cz, R, H, cliff, rot, elong, seed: Math.floor(h2(i, j, s + 8) * 1e6), kind: 'island' };
        c.prop = st.props[Math.floor(h2(i, j, s + 9) * st.props.length)];
        c.lighthouse = h2(i, j, s + 10) < st.lighthouse;
      } else if (!start && h2(i, j, s + 20) < { tropical: 0.5, india: 0.25, med: 0.05, atlantic: 0.08 }[this.key]) {
        // a sandbar: long, low, the water turns pale over it
        const R = 120 + 160 * h2(i, j, s + 21);
        c = { i, j, cx: i * CELL + CELL * (0.25 + 0.5 * h2(i, j, s + 22)), cz: j * CELL + CELL * (0.25 + 0.5 * h2(i, j, s + 23)), R, H: 0.6, cliff: 0, rot: h2(i, j, s + 24) * 6.28, elong: 3.2, seed: 7, kind: 'sandbar' };
      }
    }
    this.cellCache.set(k, c);
    return c;
  }
  // shape field: >0 on land, 0 at the coast, <0 at sea (in units of R)
  shape(c, x, z) {
    const dx = x - c.cx, dz = z - c.cz;
    const cr = Math.cos(c.rot), sr = Math.sin(c.rot);
    let u = (dx * cr - dz * sr) / c.R, v = (dx * sr + dz * cr) / (c.R * c.elong);
    const w = c.kind === 'sandbar' ? 0.15 : 0.55;
    const wx = (fbm(u * 1.3 + 3.1, v * 1.3, c.seed, 4) - 0.5) * w, wz = (fbm(u * 1.3, v * 1.3 - 2.7, c.seed + 5, 4) - 0.5) * w;
    u += wx; v += wz;
    return 1 - Math.sqrt(u * u + v * v);
  }
  islandHeight(c, x, z) {
    const f = this.shape(c, x, z);
    if (c.kind === 'sandbar') {
      if (f > 0) return -0.35 + 0.9 * Math.min(1, f * 2.5) * (0.6 + 0.4 * fbm(x * 0.01, z * 0.01, c.seed, 3)) - 0.15;
      return Math.max(-0.4 + f * 6, -0.4 + f * 30 * 0.25 - 0.5) - Math.max(0, -f - 0.4) * 30;
    }
    if (f > 0) {
      const st = this.style;
      const n = fbm(x * 0.006, z * 0.006, c.seed + 9, 5);
      const r = ridge(x * 0.004, z * 0.004, c.seed + 3, 4);
      const core = c.H * Math.pow(sstep(0, 1, f), 0.9) * (0.55 + 0.45 * r);
      const beachy = st.beach * sstep(0.25, 0.75, fbm(x * 0.003, z * 0.003, c.seed + 2, 2));
      const cliffH = c.cliff * (1 - beachy) * sstep(0.0, 0.035, f) * (0.7 + 0.6 * n);
      const beach = 3.5 * sstep(0, 0.08, f) * beachy;
      return 0.4 + cliffH + core * (1 - 0.6 * beachy) + beach + (n - 0.5) * c.H * 0.12 * sstep(0, 0.2, f);
    }
    // seabed: shelves near the coast, deep further out
    const g = -f;
    if (this.style.shelf) return -0.6 - 2.4 * sstep(0, 0.35, g) - 35 * sstep(0.35, 0.9, g) - (fbm(x * 0.02, z * 0.02, 5, 3) - 0.5) * 1.2;
    return -2 - g * c.R * 0.28 - (fbm(x * 0.02, z * 0.02, 5, 3) - 0.5) * 2.0;
  }
  // fjord: a winding channel along -x with sheer walls both sides
  fjordCenter(x) { return 520 * Math.sin(x * 0.00042 + 1.3) + 260 * Math.sin(x * 0.00113 + 0.4) + 90 * Math.sin(x * 0.0031); }
  fjordHalfWidth(x) { return 640 + 220 * Math.sin(x * 0.00061 + 2.0) + 90 * Math.sin(x * 0.0017); }
  fjordHeight(x, z) {
    const zc = this.fjordCenter(x), w = this.fjordHalfWidth(x);
    const e = Math.abs(z - zc) - w + (fbm(x * 0.004, z * 0.004, 3, 3) - 0.5) * 120;
    const side = z > zc ? 1 : 0;
    if (e < 0) return Math.max(-260, e * 2.2 - 4);
    const top = 520 + 520 * fbm(x * 0.0008, z * 0.0008 + side * 9, 7, 3);
    const wall = top * (1 - Math.exp(-e / 420)) + 110 * sstep(0, 30, e);
    const n = (ridge(x * 0.003, z * 0.003, 8 + side, 4) - 0.5) * 220 * sstep(0, 160, e);
    const crag = (fbm(x * 0.006, z * 0.006, 12 + side, 3) - 0.5) * 30 * sstep(0, 40, e);
    const bench = 30 * Math.sin(wall * 0.03 + fbm(x * 0.004, z * 0.004, 4, 2) * 6);
    const h = wall + n + crag + bench * sstep(20, 120, e);
    // rock strata: shallow terraces so the walls break into ledges, not drapes
    const T = 38, tt = h / T, fl = Math.floor(tt), fr = tt - fl;
    const terr = T * (fl + sstep(0.25, 0.75, fr));
    return h + (terr - h) * 0.55 * sstep(30, 120, e);
  }
  heightAt(x, z) {
    if (this.key === 'fjord') return this.fjordHeight(x, z);
    const i = Math.floor(x / CELL), j = Math.floor(z / CELL);
    let h = -60;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
      const c = this.cell(i + a, j + b); if (!c) continue;
      const dx = x - c.cx, dz = z - c.cz; const ext = c.R * (c.elong + 0.9) * 1.6;
      if (dx * dx + dz * dz > ext * ext) continue;
      h = Math.max(h, this.islandHeight(c, x, z));
    }
    return h;
  }

  // ---------- far ridges on the horizon (no parallax; they are 10+ km away) ----------
  makeFarRidges() {
    const f = this.style.far; if (!f.n) return null;
    const verts = [], cols = [], idx = [];
    const col = new THREE.Color(this.style.rock).lerp(new THREE.Color(this.style.veg), 0.5).multiplyScalar(0.55);
    let base = 0;
    for (let r = 0; r < f.n; r++) {
      const a0 = h2(r, 1, this.seed) * Math.PI * 2, span = 0.5 + h2(r, 2, this.seed) * 0.9;
      const R = 9000 + r * 2600 + h2(r, 3, this.seed) * 2000, Hm = f.h[0] + (f.h[1] - f.h[0]) * h2(r, 4, this.seed);
      const N = 160;
      for (let k = 0; k <= N; k++) {
        const t = k / N, a = a0 + span * t;
        const env = Math.pow(Math.sin(Math.PI * t), 0.6);
        const hh = Hm * env * (0.45 + 0.55 * ridge(t * 9, r * 3.3, this.seed + r, 5));
        const x = Math.cos(a) * R, z = Math.sin(a) * R;
        verts.push(x, -20, z, x, hh, z);
        cols.push(col.r, col.g, col.b, col.r, col.g, col.b);
        if (k < N) { const v = base + k * 2; idx.push(v, v + 2, v + 1, v + 1, v + 2, v + 3); }
      }
      base += (N + 1) * 2;
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3)); g.setIndex(idx); g.computeVertexNormals();
    const m = new THREE.Mesh(g, hazeMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, side: THREE.DoubleSide }), this.U));
    m.frustumCulled = false; m.userData.follow = true;
    return m;
  }

  // ---------- chunks ----------
  update(camX, camZ, origin) {
    this.origin.copy(origin);
    if (this.far) this.far.position.set(camX - origin.x, 0, camZ - origin.z);
    const want = new Map();
    if (this.key === 'fjord') {
      const L = 900, ci = Math.floor(-camX / L);
      for (let k = -3; k <= 9; k++) for (const side of [0, 1]) {
        const key = `f${ci + k},${side}`; const near = Math.abs(k) <= 2;
        want.set(key, { key, kind: 'fjord', idx: ci + k, side, lod: near ? 1 : 0 });
      }
      for (let k = -3; k <= 9; k++) want.set(`w${ci + k}`, { key: `w${ci + k}`, kind: 'fjordwater', idx: ci + k, lod: 1 });
    } else {
      const i0 = Math.floor(camX / CELL), j0 = Math.floor(camZ / CELL), RAD = 5;
      for (let a = -RAD; a <= RAD; a++) for (let b = -RAD; b <= RAD; b++) {
        const c = this.cell(i0 + a, j0 + b); if (!c) continue;
        const d = Math.hypot(c.cx - camX, c.cz - camZ);
        if (d > RAD * CELL) continue;
        const lod = d < 2600 + c.R ? 1 : 0;
        const key = `${c.i},${c.j}`;
        want.set(key, { key, kind: 'island', c, lod });
      }
    }
    for (const [k, ch] of this.chunks) {
      const w = want.get(k);
      if (!w) { this.disposeChunk(ch); this.chunks.delete(k); continue; }
      if (w.lod !== ch.lod && !ch.pending) { ch.pending = true; this.queue.push(w); }
    }
    for (const [k, w] of want) if (!this.chunks.has(k) && !this.queue.find((q) => q.key === k)) { this.queue.push(w); }
    this.queue.sort((a, b) => b.lod - a.lod);
    // build chunks in time slices so a new island never costs a dropped frame
    const t0 = performance.now(), budget = this.chunks.size < 2 ? 200 : 3.5;
    while (performance.now() - t0 < budget) {
      if (!this.job) {
        let w = null; while (this.queue.length && !w) { const q = this.queue.shift(); if (want.has(q.key)) w = q; }
        if (!w) break;
        this.job = { w, it: this.buildGen(w) };
      }
      const r = this.job.it.next();
      if (r.done) {
        const w = this.job.w, ch = r.value; this.job = null;
        if (!want.has(w.key)) { this.disposeChunk(ch); continue; }
        const old = this.chunks.get(w.key); if (old) this.disposeChunk(old);
        this.chunks.set(w.key, ch);
      }
    }
    for (const ch of this.chunks.values()) { ch.group.position.set(ch.ox - origin.x, 0, ch.oz - origin.z); ch.bed.position.copy(ch.group.position); }
  }
  disposeChunk(ch) {
    this.group.remove(ch.group); this.bedGroup.remove(ch.bed);
    ch.group.traverse((o) => { if (o.geometry && !o.userData.shared) o.geometry.dispose(); });
    for (const list of [this.lamps, this.beams, this.lanterns, this.bells, this.moored, this.waterfalls]) {
      for (let i = list.length - 1; i >= 0; i--) if (list[i].chunk === ch) list.splice(i, 1);
    }
  }
  *heightfieldGen(x0, z0, x1, z1, nx, nz, fn) {
    const pos = new Float32Array((nx + 1) * (nz + 1) * 3), idx = [];
    for (let j = 0; j <= nz; j++) { for (let i = 0; i <= nx; i++) {
      const x = x0 + ((x1 - x0) * i) / nx, z = z0 + ((z1 - z0) * j) / nz, o = (j * (nx + 1) + i) * 3;
      pos[o] = x; pos[o + 1] = fn(x, z); pos[o + 2] = z;
    } yield; }
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1; idx.push(a, c, b, b, c, d); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
    return g;
  }
  colorize(g, ox, oz) {
    const st = this.style, p = g.attributes.position, n = g.attributes.normal, col = new Float32Array(p.count * 3);
    const rock = new THREE.Color(st.rock), veg = new THREE.Color(st.veg), veg2 = new THREE.Color(st.veg2), sand = new THREE.Color(this.sand), tmp = new THREE.Color();
    const bedCol = new THREE.Color(this.sand).multiplyScalar(this.key === 'tropical' ? 0.95 : 0.6);
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i) + ox, y = p.getY(i), z = p.getZ(i) + oz, up = n.getY(i);
      const v = fbm(x * 0.01, z * 0.01, 77, 3);
      if (y < -0.3) tmp.copy(bedCol).lerp(rock, sstep(0.65, 0.4, up) * 0.8);
      else {
        const slope = 1 - up;
        tmp.copy(veg).lerp(veg2, sstep(0.35, 0.7, v));
        if (this.key === 'atlantic' || this.key === 'fjord') tmp.lerp(rock, sstep(0.6, 0.8, v) * 0.5);
        tmp.lerp(rock, this.key === 'fjord' ? sstep(0.45, 0.7, slope + (v - 0.5) * 0.35) : sstep(0.22, 0.42, slope + (v - 0.5) * 0.25));
        if (this.key === 'fjord') tmp.lerp(new THREE.Color(0xd8dde2), sstep(820, 1000, y + v * 200) * sstep(0.5, 0.2, slope)); // snow on the tops
        const beach = sstep(4.5, 1.5, y) * sstep(0.35, 0.15, slope);
        tmp.lerp(sand, beach);
      }
      col[i * 3] = tmp.r; col[i * 3 + 1] = tmp.g; col[i * 3 + 2] = tmp.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  }
  *buildGen(w) {
    const group = new THREE.Group(), bed = new THREE.Group();
    const ch = { key: w.key, lod: w.lod, group, bed, ox: 0, oz: 0 };
    if (w.kind === 'island') {
      const c = w.c; ch.ox = c.cx; ch.oz = c.cz;
      const ext = c.R * (c.kind === 'sandbar' ? c.elong * 1.4 : c.elong * 1.15 + 0.8);
      const N = w.lod ? (c.kind === 'sandbar' ? 120 : 190) : 46;
      const g = yield* this.heightfieldGen(-ext, -ext, ext, ext, N, N, (x, z) => this.islandHeight(c, x + c.cx, z + c.cz));
      this.colorize(g, c.cx, c.cz);
      const m = new THREE.Mesh(g, this.terrainMat); m.receiveShadow = true; group.add(m);
      const bm = new THREE.Mesh(g, this.bedMat); bm.userData.shared = true; bed.add(bm);
      if (c.kind === 'island') this.decorate(c, ch, w.lod);
    } else if (w.kind === 'fjord') {
      const L = 900, x1 = -w.idx * L, x0 = x1 - L;
      ch.ox = (x0 + x1) / 2; ch.oz = this.fjordCenter(ch.ox);
      const zc = ch.oz; const span = 1900;
      const zA = w.side ? zc + 150 : zc - span, zB = w.side ? zc + span : zc - 150;
      const g = yield* this.heightfieldGen(x0 - ch.ox, zA - zc, x1 - ch.ox, zB - zc, w.lod ? 110 : 30, w.lod ? 240 : 40, (x, z) => this.fjordHeight(x + ch.ox, z + zc));
      this.colorize(g, ch.ox, zc);
      const m = new THREE.Mesh(g, this.terrainMat); m.receiveShadow = true; group.add(m);
      const bm = new THREE.Mesh(g, this.bedMat); bm.userData.shared = true; bed.add(bm);
      if (w.lod) this.decorateFjord(ch, x0, x1, w.side, w.idx);
    } else if (w.kind === 'fjordwater') {
      // the channel's floor (for depth colour only)
      const L = 900, x1 = -w.idx * L, x0 = x1 - L; ch.ox = (x0 + x1) / 2; ch.oz = this.fjordCenter(ch.ox);
      const g = yield* this.heightfieldGen(x0 - ch.ox, -900, x1 - ch.ox, 900, 24, 40, (x, z) => this.fjordHeight(x + ch.ox, z + ch.oz));
      const bm = new THREE.Mesh(g, this.bedMat); bed.add(bm);
    }
    group.position.set(ch.ox - this.origin.x, 0, ch.oz - this.origin.z);
    bed.position.copy(group.position);
    this.group.add(group); this.bedGroup.add(bed);
    return ch;
  }

  // find a point on the island by condition, searching a ring of samples
  findSpot(c, test, tries = 260, rnd = Math.random) {
    let best = null, bestScore = -Infinity;
    for (let t = 0; t < tries; t++) {
      const a = rnd() * Math.PI * 2, r = rnd() * c.R * c.elong * 1.1;
      const x = c.cx + Math.cos(a) * r, z = c.cz + Math.sin(a) * r;
      const s = test(x, z); if (s > bestScore) { bestScore = s; best = { x, z }; }
    }
    return bestScore > -1e8 ? best : null;
  }
  slopeAt(x, z) { const e = 3; const hx = this.heightAt(x + e, z) - this.heightAt(x - e, z), hz = this.heightAt(x, z + e) - this.heightAt(x, z - e); return { g: Math.hypot(hx, hz) / (2 * e), nx: -hx, nz: -hz }; }

  decorate(c, ch, lod) {
    const rnd = P.rngFrom(c.seed);
    const g = ch.group, lx = (x) => x - c.cx, lz = (z) => z - c.cz;
    const add = (mesh) => { g.add(mesh); return mesh; };
    // lighthouse on a high point close to the sea
    if (c.lighthouse) {
      const spot = this.findSpot(c, (x, z) => { const f = this.shape(c, x, z); if (f < 0.04 || f > 0.3) return -1e9; const h = this.heightAt(x, z); return h - f * 60 - this.slopeAt(x, z).g * 40; }, 300, rnd);
      if (spot) {
        const style = { atlantic: rnd() < 0.5 ? 'white' : 'black', india: 'red', med: 'white', tropical: 'white' }[this.key];
        const lh = P.lighthouseGeometry(style, rnd);
        const y = this.heightAt(spot.x, spot.z) - 0.5;
        const m = add(new THREE.Mesh(lh.geo, this.propMat)); m.position.set(lx(spot.x), y, lz(spot.z)); m.rotation.y = rnd() * 6; m.castShadow = true;
        const glass = add(new THREE.Mesh(new THREE.CylinderGeometry(0.95, 0.95, 1.6, 12), this.lanternMat)); glass.position.set(lx(spot.x), y + lh.lantern.y, lz(spot.z));
        const beam = P.beamMesh(); beam.position.copy(glass.position); add(beam);
        this.beams.push({ chunk: ch, mesh: beam, phase: rnd() * 6, speed: 0.55 + rnd() * 0.3 });
        this.lanterns.push({ chunk: ch, x: spot.x, y: y + lh.lantern.y, z: spot.z, glass });
      }
    }
    if (!lod) return;
    const st = this.style;
    const prop = c.prop;
    const coastSpots = (n, fmin, fmax, maxSlope) => {
      const out = [];
      for (let t = 0; t < n * 12 && out.length < n; t++) {
        const a = rnd() * Math.PI * 2, r = rnd() * c.R * c.elong * 1.1;
        const x = c.cx + Math.cos(a) * r, z = c.cz + Math.sin(a) * r;
        const f = this.shape(c, x, z); if (f < fmin || f > fmax) continue;
        const h = this.heightAt(x, z); if (h < 0.8) continue;
        if (this.slopeAt(x, z).g > maxSlope) continue;
        out.push({ x, z, y: h });
      }
      return out;
    };
    // vegetation
    if (this.key === 'tropical' || this.key === 'india' || prop === 'palms') {
      const spots = coastSpots(this.key === 'tropical' ? 160 : 90, 0.0, 0.5, 0.7);
      if (spots.length) {
        const geo = this.palmGeo || (this.palmGeo = P.palmGeometry(P.rngFrom(3)));
        const im = new THREE.InstancedMesh(geo, this.foliageMat, spots.length); im.userData.shared = true;
        const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3();
        spots.forEach((p, k) => { q.setFromEuler(new THREE.Euler(0, rnd() * 6.28, 0)); const sc = 0.75 + rnd() * 0.55; s.set(sc, sc * (0.85 + rnd() * 0.35), sc); m4.compose(new THREE.Vector3(lx(p.x), p.y - 0.3, lz(p.z)), q, s); im.setMatrixAt(k, m4); });
        im.castShadow = true; add(im);
      }
    }
    if (this.key === 'med' || this.key === 'atlantic') {
      const spots = coastSpots(this.key === 'med' ? 150 : 90, 0.05, 1.0, 0.9);
      if (spots.length) {
        const geo = this.key === 'med' ? (this.shrubGeo || (this.shrubGeo = P.shrubGeometry(P.rngFrom(5), 0x4a5428))) : (this.shrubGeo2 || (this.shrubGeo2 = P.shrubGeometry(P.rngFrom(6), 0x5a5a34)));
        const im = new THREE.InstancedMesh(geo, this.propMat, spots.length); im.userData.shared = true;
        const m4 = new THREE.Matrix4();
        spots.forEach((p, k) => { const sc = 0.6 + rnd() * 1.4; m4.makeScale(sc, sc, sc).setPosition(lx(p.x), p.y - 0.2, lz(p.z)); im.setMatrixAt(k, m4); });
        add(im);
        if (this.key === 'med') {
          const cs = coastSpots(30, 0.1, 1.0, 0.6);
          const cg = this.cypGeo || (this.cypGeo = P.cypressGeometry(P.rngFrom(8)));
          const ci = new THREE.InstancedMesh(cg, this.foliageMat, cs.length); ci.userData.shared = true;
          cs.forEach((p, k) => { const sc = 0.8 + rnd() * 0.6; m4.makeScale(sc, sc, sc).setPosition(lx(p.x), p.y - 0.3, lz(p.z)); ci.setMatrixAt(k, m4); });
          ci.castShadow = true; add(ci);
        }
      }
    }
    // white village on the slopes (Mediterranean), cottages (Atlantic), houses by the harbour
    const houses = [];
    if (prop === 'village' || (this.key === 'med' && rnd() < 0.5)) {
      const spot = this.findSpot(c, (x, z) => { const f = this.shape(c, x, z); if (f < 0.05 || f > 0.4) return -1e9; return -this.slopeAt(x, z).g * 10 + rnd(); }, 80, rnd);
      if (spot) for (let k = 0; k < 70; k++) {
        const x = spot.x + (rnd() - 0.5) * 160, z = spot.z + (rnd() - 0.5) * 160; const h = this.heightAt(x, z);
        if (h < 2 || this.slopeAt(x, z).g > 1.4) continue;
        houses.push({ x, z, y: h, w: 5 + rnd() * 6, d: 5 + rnd() * 5, hgt: 4 + rnd() * 5, col: rnd() < 0.85 ? 0xf2efe6 : (rnd() < 0.5 ? 0xe8d2a8 : 0xd9a08a), roof: rnd() < 0.6 ? 'flat' : 0xb0553a });
      }
    }
    if (prop === 'cottages') {
      for (const p of coastSpots(9, 0.05, 0.5, 0.35)) houses.push({ x: p.x, z: p.z, y: p.y, w: 7 + rnd() * 3, d: 5, hgt: 3.5, col: rnd() < 0.5 ? 0xe9e6dd : 0x9a958a, roof: 0x3a3c40 });
    }
    // harbour: a long pier, moored boats, houses and lamps
    if (prop === 'harbour' || prop === 'nets') {
      const spot = this.findSpot(c, (x, z) => { const f = this.shape(c, x, z); if (f < 0.0 || f > 0.06) return -1e9; const h = this.heightAt(x, z); return -Math.abs(h - 2) * 2 - this.slopeAt(x, z).g * 20; }, 300, rnd);
      if (spot) {
        // direction out to sea: down the slope
        let { nx, nz } = this.slopeAt(spot.x, spot.z); const nl = Math.hypot(nx, nz) || 1; nx /= nl; nz /= nl;
        const ang = Math.atan2(nx, nz);
        if (prop === 'harbour') {
          const len = 90 + rnd() * 90;
          const pier = add(new THREE.Mesh(P.pierGeometry(len, rnd), this.propMat)); pier.position.set(lx(spot.x), 0, lz(spot.z)); pier.rotation.y = ang; pier.castShadow = true;
          for (let z = 10; z < len; z += 22) {
            const lp = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 3.2, 4), this.houseMat); lp.position.set(lx(spot.x) + nx * z, 4.2, lz(spot.z) + nz * z); add(lp);
            const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.22, 6, 4), this.lampMat); bulb.position.set(lp.position.x, 5.9, lp.position.z); add(bulb);
            this.lamps.push({ chunk: ch, x: spot.x + nx * z, y: 5.9, z: spot.z + nz * z });
          }
          this.bells.push({ chunk: ch, x: spot.x + nx * len, z: spot.z + nz * len });
          // moored boats along the pier
          const nb = 3 + Math.floor(rnd() * 5);
          for (let k = 0; k < nb; k++) {
            const z = 15 + rnd() * (len - 20), side = rnd() < 0.5 ? -1 : 1;
            const px = spot.x + nx * z + nz * side * (5 + rnd() * 3), pz = spot.z + nz * z - nx * side * (5 + rnd() * 3);
            if (this.heightAt(px, pz) > -1.2) continue;
            const b = this.makeSmallBoat(this.key, rnd); b.position.set(lx(px), 0, lz(pz)); b.rotation.y = ang + (rnd() - 0.5) * 0.3 + (rnd() < 0.5 ? Math.PI : 0); add(b);
            this.moored.push({ chunk: ch, obj: b, x: px, z: pz, yaw: b.rotation.y, ph: rnd() * 6 });
          }
        } else {
          // Kochi-style cantilevered fishing nets along the shore
          const lm = new THREE.LineBasicMaterial({ color: 0x2a2420 });
          for (let k = 0; k < 4; k++) {
            const t = (k - 1.5) * 28; const px = spot.x - nz * t, pz = spot.z + nx * t;
            const net = new THREE.LineSegments(P.fishingNetGeometry(), lm); net.position.set(lx(px), Math.max(0, this.heightAt(px, pz)), lz(pz)); net.rotation.y = ang - Math.PI / 2; add(net);
          }
          this.bells.push({ chunk: ch, x: spot.x, z: spot.z });
          for (let k = 0; k < 4; k++) {
            const px = spot.x + nx * (25 + rnd() * 40) + nz * (rnd() - 0.5) * 60, pz = spot.z + nz * (25 + rnd() * 40) - nx * (rnd() - 0.5) * 60;
            if (this.heightAt(px, pz) > -1) continue;
            const b = this.makeSmallBoat(this.key, rnd); b.position.set(lx(px), 0, lz(pz)); b.rotation.y = rnd() * 6.28; add(b);
            this.moored.push({ chunk: ch, obj: b, x: px, z: pz, yaw: b.rotation.y, ph: rnd() * 6 });
          }
        }
        for (let k = 0; k < 14; k++) {
          const x = spot.x - nx * (8 + rnd() * 50) + nz * (rnd() - 0.5) * 110, z = spot.z - nz * (8 + rnd() * 50) - nx * (rnd() - 0.5) * 110; const h = this.heightAt(x, z);
          if (h < 1.2 || this.slopeAt(x, z).g > 0.6) continue;
          const pal = { med: [0xf2efe6, 0xe8d2a8], atlantic: [0xe9e6dd, 0xc84a3a, 0x3a5a8a, 0xe8c84a], india: [0xe8a848, 0x6aa8a0, 0xf0e8d8, 0xc86a8a], tropical: [0xf0ece0, 0x8ac0c8, 0xe8d0a0] }[this.key];
          houses.push({ x, z, y: h, w: 5 + rnd() * 4, d: 4 + rnd() * 3, hgt: 3 + rnd() * 2.5, col: pal[Math.floor(rnd() * pal.length)], roof: this.key === 'india' ? 0xa0503a : this.key === 'atlantic' ? 0x3a3c40 : rnd() < 0.5 ? 'flat' : 0xb0553a, rot: ang });
        }
      }
    }
    if (prop === 'temple') {
      const spot = this.findSpot(c, (x, z) => { const f = this.shape(c, x, z); if (f < 0.06 || f > 0.35) return -1e9; return this.heightAt(x, z) * 0.3 - this.slopeAt(x, z).g * 50; }, 200, rnd);
      if (spot) {
        const y = this.heightAt(spot.x, spot.z);
        const t = add(new THREE.Mesh(this.templeGeo || (this.templeGeo = P.templeGeometry(P.rngFrom(4))), this.propMat)); t.userData.shared = true;
        t.position.set(lx(spot.x), y - 0.6, lz(spot.z)); t.rotation.y = rnd() * 6.28; t.castShadow = true;
        this.lamps.push({ chunk: ch, x: spot.x, y: y + 8, z: spot.z });
        const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.5, 6, 4), this.lampMat); lamp.position.set(lx(spot.x), y + 7, lz(spot.z)); add(lamp);
      }
    }
    if (houses.length) {
      const hg = this.houseGeo || (this.houseGeo = P.houseGeometry());
      const walls = new THREE.InstancedMesh(hg.walls, this.houseMat, houses.length); walls.userData.shared = true;
      const pitched = houses.filter((h) => h.roof !== 'flat');
      const roofs = new THREE.InstancedMesh(hg.roof, this.houseMat, Math.max(1, pitched.length)); roofs.userData.shared = true;
      const wins = new THREE.InstancedMesh(this.winGeo || (this.winGeo = new THREE.PlaneGeometry(1, 1)), this.windowMat, houses.length * 2); wins.userData.shared = true;
      const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), col = new THREE.Color(); let r = 0;
      houses.forEach((h, k) => {
        e.set(0, h.rot ?? rnd() * 6.28, 0); q.setFromEuler(e);
        m4.compose(new THREE.Vector3(lx(h.x), h.y - 1.5, lz(h.z)), q, new THREE.Vector3(h.w, h.hgt + 1.5, h.d)); walls.setMatrixAt(k, m4);
        walls.setColorAt(k, col.set(h.col).multiplyScalar(0.95 + rnd() * 0.1));
        if (h.roof !== 'flat') { m4.compose(new THREE.Vector3(lx(h.x), h.y - 1.5 + (h.hgt + 1.5) - 1.0 * 0.0, lz(h.z)), q, new THREE.Vector3(h.w * 1.02, 1.6, h.d * 1.02)); roofs.setMatrixAt(r, m4); roofs.setColorAt(r++, col.set(h.roof)); }
        // two warm windows per house, lit at night
        for (let s = 0; s < 2; s++) {
          const off = new THREE.Vector3((s - 0.5) * h.w * 0.45, h.y + h.hgt * 0.45, h.d * 0.505).applyQuaternion(q);
          const lit = rnd() < 0.7;
          m4.compose(new THREE.Vector3(lx(h.x) + off.x, off.y, lz(h.z) + off.z), q, new THREE.Vector3(lit ? 0.9 : 0.0001, lit ? 1.1 : 0.0001, 1)); wins.setMatrixAt(k * 2 + s, m4);
        }
      });
      walls.castShadow = true; walls.receiveShadow = true; add(walls); if (r) add(roofs); add(wins);
      // the roof needs a wall-coloured box under a pitched roof: scale roof y from base
      roofs.count = r;
      this.lamps.push({ chunk: ch, x: houses[0].x, y: houses[0].y + 3, z: houses[0].z, weak: true });
    }
    // sea stacks, arches and caves
    if (prop === 'stacks' || prop === 'arch' || this.key === 'atlantic') {
      const n = prop === 'stacks' ? 6 : 2;
      for (let k = 0; k < n; k++) {
        const spot = this.findSpot(c, (x, z) => { const f = this.shape(c, x, z); return f < -0.12 && f > -0.35 ? rnd() : -1e9; }, 60, rnd);
        if (!spot) continue;
        const rock = add(new THREE.Mesh(P.rockGeometry(rnd, st.rock), this.terrainMat));
        const hgt = 10 + rnd() * 30; rock.scale.set(6 + rnd() * 8, hgt, 6 + rnd() * 8); rock.position.set(lx(spot.x), hgt * 0.35, lz(spot.z)); rock.rotation.y = rnd() * 6;
        const bm = new THREE.Mesh(rock.geometry, this.bedMat); bm.userData.shared = true; bm.position.copy(rock.position); bm.scale.copy(rock.scale); ch.bed.add(bm);
      }
    }
    if (prop === 'arch') {
      const spot = this.findSpot(c, (x, z) => { const f = this.shape(c, x, z); return f < 0.0 && f > -0.08 ? rnd() : -1e9; }, 120, rnd);
      if (spot) {
        let { nx, nz } = this.slopeAt(spot.x, spot.z);
        const a = add(new THREE.Mesh(P.archGeometry(rnd, st.rock), this.terrainMat)); a.position.set(lx(spot.x), 0, lz(spot.z)); a.rotation.y = Math.atan2(nx, nz); a.castShadow = true;
      }
    }
    if (prop === 'cave') {
      const spot = this.findSpot(c, (x, z) => { const f = this.shape(c, x, z); if (f < 0.0 || f > 0.06) return -1e9; return this.slopeAt(x, z).g; }, 200, rnd);
      if (spot && this.slopeAt(spot.x, spot.z).g > 0.6) {
        let { nx, nz } = this.slopeAt(spot.x, spot.z); const l = Math.hypot(nx, nz); nx /= l; nz /= l;
        const mouth = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), hazeMaterial(new THREE.MeshStandardMaterial({ color: 0x0a0c0c, roughness: 1, side: THREE.BackSide }), this.U));
        mouth.scale.set(9, 11, 7); mouth.rotation.x = Math.PI / 2; mouth.rotation.order = 'YXZ'; mouth.rotation.y = Math.atan2(nx, nz) + Math.PI;
        mouth.position.set(lx(spot.x - nx * 1.5), -1.0, lz(spot.z - nz * 1.5)); add(mouth);
      }
    }
  }

  decorateFjord(ch, x0, x1, side, idx) {
    const rnd = P.rngFrom(idx * 7 + side * 3 + 1);
    const lx = (x) => x - ch.ox, lz = (z) => z - ch.oz;
    // spruce on the lower slopes
    const spots = [];
    for (let t = 0; t < 900 && spots.length < 320; t++) {
      const x = x0 + rnd() * (x1 - x0); const zc = this.fjordCenter(x), w = this.fjordHalfWidth(x);
      const z = zc + (side ? 1 : -1) * (w + rnd() * 700); const h = this.heightAt(x, z);
      if (h < 2 || h > 500) continue; const sl = this.slopeAt(x, z).g; if (sl > 1.2) continue;
      spots.push({ x, z, y: h });
    }
    if (spots.length) {
      const geo = this.spruceGeo || (this.spruceGeo = P.coniferGeometry(P.rngFrom(2)));
      const im = new THREE.InstancedMesh(geo, this.foliageMat, spots.length); im.userData.shared = true;
      const m4 = new THREE.Matrix4();
      spots.forEach((p, k) => { const sc = 1.2 + rnd() * 1.6; m4.makeScale(sc, sc * (0.9 + rnd() * 0.4), sc).setPosition(lx(p.x), p.y - 0.5, lz(p.z)); im.setMatrixAt(k, m4); });
      im.castShadow = true; ch.group.add(im);
    }
    // waterfalls down the walls
    if (rnd() < 0.75) {
      const x = x0 + (0.2 + rnd() * 0.6) * (x1 - x0); const zc = this.fjordCenter(x), w = this.fjordHalfWidth(x);
      const sgn = side ? 1 : -1;
      let z = zc + sgn * w * 0.9; for (let k = 0; k < 40 && this.heightAt(x, z) < 1; k++) z += sgn * 6;
      const hTop = Math.min(this.heightAt(x, z + sgn * 200), 320);
      const wf = P.waterfallMesh(hTop, 8 + rnd() * 10, this.U);
      wf.position.set(lx(x), 0, lz(z - sgn * 4)); wf.rotation.y = side ? Math.PI : 0;
      ch.group.add(wf); this.waterfalls.push({ chunk: ch, x, z, mesh: wf });
    }
    // a little red farm at the water's edge now and then
    if (rnd() < 0.4) {
      const x = x0 + rnd() * (x1 - x0); const zc = this.fjordCenter(x), w = this.fjordHalfWidth(x);
      const z = zc + (side ? 1 : -1) * (w + 30); const h = this.heightAt(x, z);
      if (h > 1 && h < 60) {
        const hg = this.houseGeo || (this.houseGeo = P.houseGeometry());
        for (let k = 0; k < 4; k++) {
          const wm = new THREE.Mesh(hg.walls, this.propMat); wm.userData.shared = true;
          const px = x + (rnd() - 0.5) * 50, pz = z + (side ? 1 : -1) * rnd() * 30, py = this.heightAt(px, pz);
          wm.geometry = hg.walls; wm.scale.set(8, 5, 6); wm.position.set(lx(px), py - 1, lz(pz)); wm.rotation.y = rnd() * 6;
          const colored = paintInstanceColor(rnd() < 0.6 ? 0x9a2a22 : 0xeae6dc);
          wm.material = colored(this.propMat, this.U); ch.group.add(wm);
          this.lamps.push({ chunk: ch, x: px, y: py + 3, z: pz, weak: true });
        }
      }
    }
  }

  // nearest high ground (for the cliff / lighthouse camera)
  findLookout(x, z, rnd = Math.random) {
    let best = null, score = -Infinity;
    for (const l of this.lanterns) {
      const d = Math.hypot(l.x - x, l.z - z); if (d < 150 || d > 2200) continue;
      let ok = true, coast = 999; for (let k = 1; k < 14; k++) { const t2 = k / 14; const hh = this.heightAt(l.x + (x - l.x) * t2, l.z + (z - l.z) * t2); if (hh > l.y * (1 - t2) - 2) { ok = false; break; } if (hh < 0 && coast > 900) coast = d * t2; }
      if (!ok || coast > 250) continue;
      const s = 2000 - d + 600; if (s > score) { score = s; best = { x: l.x, y: l.y + 3, z: l.z, lighthouse: true }; }
    }
    // a harbour pier or the fishing nets on the shore: a low, lived-in vantage point
    if (!best) for (const b of this.bells) {
      const d = Math.hypot(b.x - x, b.z - z); if (d < 120 || d > 2500) continue;
      const y = Math.max(this.heightAt(b.x, b.z), 0) + 4.5;
      let ok = true; for (let k = 1; k < 12; k++) { const t2 = k / 12; if (this.heightAt(b.x + (x - b.x) * t2, b.z + (z - b.z) * t2) > y * (1 - t2)) { ok = false; break; } }
      if (ok && (!best || d < best.d)) best = { x: b.x, y, z: b.z, d };
    }
    if (!best) for (let t = 0; t < 140; t++) {
      const a = rnd() * Math.PI * 2, r = 250 + rnd() * 1500, px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r;
      const h = this.heightAt(px, pz); if (h < 18 || h > 400) continue;
      // must have a clear line to the vessel: sample between
      let clear = true; for (let k = 1; k < 10; k++) { const t2 = k / 10; if (this.heightAt(px + (x - px) * t2, pz + (z - pz) * t2) > h * (1 - t2) + 2) { clear = false; break; } }
      if (!clear) continue;
      // prefer the edge of a cliff: the sea should start right below the camera
      let coast = 1; for (let k = 1; k <= 12; k++) { const t2 = k * 12 / r; if (this.heightAt(px + (x - px) * t2, pz + (z - pz) * t2) < 0) { coast = k * 12; break; } coast = 200; }
      if (coast > 150) continue;
      const s = h * 2 - r * 0.25 - coast * 3; if (s > score) { score = s; best = { x: px + (x - px) * Math.max(0, coast - 14) / r, y: 0, z: pz + (z - pz) * Math.max(0, coast - 14) / r }; best.y = this.heightAt(best.x, best.z) + 3; }
    }
    return best;
  }

  update2(t, waves, origin, lampsLevel, sunLight) {
    for (const b of this.beams) { b.mesh.rotation.y = t * b.speed + b.phase; b.mesh.material.uniforms.uI.value = lampsLevel; b.mesh.visible = lampsLevel > 0.02; }
    for (const m of this.moored) {
      const lxp = m.x - origin.x, lzp = m.z - origin.z; const h = waves.height(lxp, lzp);
      const hb = waves.height(lxp + Math.sin(m.yaw) * 3, lzp + Math.cos(m.yaw) * 3);
      m.obj.position.y = h - 0.05; m.obj.rotation.x = -(hb - h) * 0.25; m.obj.rotation.z = Math.sin(t * 0.9 + m.ph) * 0.04;
    }
    this.lanternMat.color.setRGB(1, 0.94, 0.75).multiplyScalar(0.35 + lampsLevel * 6);
    this.lampMat.color.setRGB(1, 0.75, 0.42).multiplyScalar(0.2 + lampsLevel * 5);
    this.windowMat.color.setRGB(1, 0.68, 0.36).multiplyScalar(0.06 + lampsLevel * 3.2);
    for (const w of this.waterfalls) w.mesh.material.uniforms.uLight.value.copy(sunLight).multiplyScalar(0.6).add(this.U.uZenith.value).multiplyScalar(0.8);
  }
}

// a cheap tinted copy of a vertex-colour-less material for single props
const tintCache = new Map();
function paintInstanceColor(hex) {
  return (base, U) => {
    if (tintCache.has(hex)) return tintCache.get(hex);
    const m = hazeMaterial(new THREE.MeshStandardMaterial({ color: hex, roughness: 0.85 }), U);
    tintCache.set(hex, m); return m;
  };
}
