import * as THREE from 'three';
import { NOISE, SKY_UNIFORMS, SKY } from './glsl.js';

// The ocean: a Gerstner sum shaped by a wind-sea spectrum plus the location's swell. The same waves run on the CPU
// (so hulls, birds and buoys sit in the water they are drawn in) and on the GPU. Wavelengths and directions are
// fixed per location; only amplitudes follow the wind, so the sea can build without phases jumping.
// Phases are computed on the CPU in double precision against a moving origin, so the sea stays crisp after
// hours of sailing.

export const NG = 16; // geometry waves
export const ND = 24; // normal-only detail waves
const G = 9.81, TAU = Math.PI * 2;

function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

export class Waves {
  constructor() {
    this.dir = new Float32Array(NG * 2); this.k = new Float32Array(NG); this.a = new Float32Array(NG); this.w = new Float32Array(NG);
    this.q = new Float32Array(NG); this.ph0 = new Float64Array(NG); this.ph = new Float32Array(NG);
    this.ddir = new Float32Array(ND * 2); this.dk = new Float32Array(ND); this.da = new Float32Array(ND); this.dw = new Float32Array(ND);
    this.dph0 = new Float64Array(ND); this.dph = new Float32Array(ND);
    this.uniforms = {
      uWDir: { value: [] }, uWK: { value: this.k }, uWA: { value: this.a }, uWQ: { value: this.q }, uWPh: { value: this.ph },
      uDDir: { value: [] }, uDK: { value: this.dk }, uDA: { value: this.da }, uDPh: { value: this.dph },
    };
    for (let i = 0; i < NG; i++) this.uniforms.uWDir.value.push(new THREE.Vector2());
    for (let i = 0; i < ND; i++) this.uniforms.uDDir.value.push(new THREE.Vector2());
    this.windNow = 4; this.ampScale = 1;
  }
  setLocation(loc, seed = 7) {
    const r = rng(seed);
    this.loc = loc;
    this.windDir = -0.35 + (r() - 0.5) * 0.4; // radians; wind blows roughly toward -x (with the sun path)
    // swell components
    let i = 0;
    for (const s of loc.swell) {
      const ang = this.windDir + (s.dir * Math.PI) / 180;
      this.setWave(i, s.L, ang, 0.55, r() * TAU); this.swellA = this.swellA || []; this.swellA[i] = s.A; i++;
    }
    this.nSwell = i;
    // wind sea: fixed log-spaced wavelengths, spread around the wind
    for (; i < NG; i++) {
      const u = (i - this.nSwell) / (NG - this.nSwell - 1);
      const L = 1.6 * Math.pow(70 / 1.6, 1 - u) * (0.88 + r() * 0.24);
      const spread = (r() - 0.5) * 2.0 * (0.45 + u * 0.7);
      this.setWave(i, L, this.windDir + spread, 0.85, r() * TAU);
    }
    for (let j = 0; j < ND; j++) {
      const u = j / (ND - 1);
      const L = 0.22 * Math.pow(2.6 / 0.22, 1 - u) * (0.92 + r() * 0.16);
      const ang = this.windDir + (r() - 0.5) * 1.3 + (r() < 0.2 ? (r() - 0.5) * 2 : 0);
      this.ddir[j * 2] = Math.cos(ang); this.ddir[j * 2 + 1] = Math.sin(ang);
      this.dk[j] = TAU / L; this.dw[j] = Math.sqrt(G * this.dk[j]); this.dph0[j] = r() * TAU;
      this.uniforms.uDDir.value[j].set(this.ddir[j * 2], this.ddir[j * 2 + 1]);
    }
    this.updateAmps(loc.wind[0], 1);
  }
  setWave(i, L, ang, q, ph) {
    this.dir[i * 2] = Math.cos(ang); this.dir[i * 2 + 1] = Math.sin(ang);
    this.k[i] = TAU / L; this.w[i] = Math.sqrt(G * this.k[i]); this.q[i] = q; this.ph0[i] = ph;
    this.uniforms.uWDir.value[i].set(this.dir[i * 2], this.dir[i * 2 + 1]);
  }
  // Pierson-Moskowitz-like energy over the fixed wavelengths for the current wind.
  updateAmps(wind, scale = 1) {
    this.windNow = wind;
    const Hs = 0.0105 * wind * wind * scale;
    const Lp = THREE.MathUtils.clamp(0.55 * wind * wind, 4, 70);
    const kp = TAU / Lp;
    let sum = 0; const e = [];
    for (let i = this.nSwell; i < NG; i++) {
      const x = kp / this.k[i];
      const s = Math.pow(x, 2.5) * Math.exp(-1.25 * x * x) + 1e-4; // energy per log-k bin
      e[i] = s; sum += s;
    }
    const target = (Hs * Hs) / 8; // sum a^2 / 2 = (Hs/4)^2
    for (let i = this.nSwell; i < NG; i++) {
      let a = Math.sqrt((2 * target * e[i]) / sum);
      a = Math.min(a, 0.09 / this.k[i]);
      this.a[i] = a;
    }
    for (let i = 0; i < this.nSwell; i++) this.a[i] = this.swellA[i] * scale;
    // detail ripples: calm water is nearly a mirror, wind roughens it
    const rough = THREE.MathUtils.clamp(0.04 + wind * 0.024, 0.04, 0.28) * Math.min(1, scale * 1.2 + 0.2);
    for (let j = 0; j < ND; j++) this.da[j] = (rough * (0.35 + 0.85 * Math.pow(j / ND, 1.5))) / this.dk[j];
  }
  // phases against the floating origin, in double precision
  updatePhases(t, ox, oz) {
    for (let i = 0; i < NG; i++) {
      const p = this.k[i] * (this.dir[i * 2] * ox + this.dir[i * 2 + 1] * oz) - this.w[i] * t + this.ph0[i];
      this.ph[i] = p - Math.floor(p / TAU) * TAU;
    }
    for (let j = 0; j < ND; j++) {
      const p = this.dk[j] * (this.ddir[j * 2] * ox + this.ddir[j * 2 + 1] * oz) - this.dw[j] * t + this.dph0[j];
      this.dph[j] = p - Math.floor(p / TAU) * TAU;
    }
  }
  // displacement at undisplaced local position (x, z)
  disp(x, z, out) {
    let dx = 0, dy = 0, dz = 0;
    for (let i = 0; i < NG; i++) {
      const Dx = this.dir[i * 2], Dz = this.dir[i * 2 + 1], a = this.a[i];
      const th = this.k[i] * (Dx * x + Dz * z) + this.ph[i];
      const c = Math.cos(th), s = Math.sin(th);
      dx += this.q[i] * a * Dx * c; dz += this.q[i] * a * Dz * c; dy += a * s;
    }
    out.x = dx; out.y = dy; out.z = dz; return out;
  }
  // water height at local (x, z): invert the horizontal displacement with a few fixed-point steps
  height(x, z) {
    const d = this._d || (this._d = { x: 0, y: 0, z: 0 });
    let px = x, pz = z;
    for (let it = 0; it < 3; it++) { this.disp(px, pz, d); px = x - d.x; pz = z - d.z; }
    this.disp(px, pz, d);
    return d.y;
  }
}

export const WAVE_GLSL = /* glsl */ `
#define NG ${NG}
#define ND ${ND}
uniform vec2 uWDir[NG]; uniform float uWK[NG]; uniform float uWA[NG]; uniform float uWQ[NG]; uniform float uWPh[NG];
uniform vec2 uDDir[ND]; uniform float uDK[ND]; uniform float uDA[ND]; uniform float uDPh[ND];
`;

export function makeOcean(U, waves, { wakeTex, bedTex, reflTex, rippleTex } = {}) {
  // Radial grid around the camera: dense near the centre, out to the horizon.
  const R = 230, S = 360, c0 = 7.0, g = Math.log(40000 / c0 + 1) / R;
  const pos = new Float32Array((R + 1) * S * 3); const idx = [];
  for (let j = 0; j <= R; j++) {
    const r = c0 * (Math.exp(j * g) - 1);
    for (let i = 0; i < S; i++) {
      const a = (i / S) * Math.PI * 2 + (j % 2) * (Math.PI / S);
      const o = (j * S + i) * 3; pos[o] = Math.cos(a) * r; pos[o + 1] = 0; pos[o + 2] = Math.sin(a) * r;
    }
  }
  for (let j = 0; j < R; j++) for (let i = 0; i < S; i++) {
    const a = j * S + i, b = j * S + ((i + 1) % S), c = (j + 1) * S + i, d = (j + 1) * S + ((i + 1) % S);
    idx.push(a, b, c, b, d, c);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setIndex(idx);
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);

  const uniforms = {
    ...U, ...waves.uniforms,
    uCenter: { value: new THREE.Vector2() }, uGridG: { value: g }, uGridC: { value: c0 },
    uDeep: { value: new THREE.Color() }, uShallow: { value: new THREE.Color() }, uScatter: { value: new THREE.Color() },
    uAbsorb: { value: 0.2 }, uWhitecaps: { value: 0 }, uSurf: { value: 1 }, uAmbient: { value: new THREE.Color() },
    uWakeMap: { value: wakeTex }, uWakeCenter: { value: new THREE.Vector2() }, uWakeSize: { value: 400 },
    uBedMap: { value: bedTex }, uBedCenter: { value: new THREE.Vector2() }, uBedSize: { value: 3000 },
    uReflMap: { value: reflTex }, uReflMatrix: { value: new THREE.Matrix4() }, uReflMix: { value: 0.6 },
    uSpecDir: { value: new THREE.Vector3() }, uSpecColor: { value: new THREE.Color() }, uSunLight: { value: new THREE.Color() },
    uLightPos: { value: Array.from({ length: 8 }, () => new THREE.Vector3(0, -1000, 0)) },
    uLightCol: { value: Array.from({ length: 8 }, () => new THREE.Color(0, 0, 0)) },
    uRipple: { value: rippleTex }, uWindy: { value: 0.3 }, uTwinkle: { value: 0 }, uScreenH: { value: 1080 }, uProj: { value: new THREE.Vector2(1, 1) },
    // the reflection threshold: the brightest any glint may get (HDR), and the level the smooth sheen is held to
    uSpecMax: { value: 4.0 }, uSheenPeak: { value: 1.2 },
  };

  const mat = new THREE.ShaderMaterial({
    uniforms, transparent: true, depthWrite: true,
    vertexShader: /* glsl */ `
      ${WAVE_GLSL}
      uniform vec2 uCenter; uniform float uGridG, uGridC;
      uniform sampler2D uWakeMap; uniform vec2 uWakeCenter; uniform float uWakeSize;
      varying vec3 vWorld; varying vec2 vP0; varying float vSpacing; varying float vWakeH;
      void main(){
        vec2 p0 = position.xz + uCenter;
        float spacing = (length(position.xz) + uGridC) * uGridG * 1.6;
        vec3 d = vec3(0.0);
        for (int i = 0; i < NG; i++){
          float k = uWK[i];
          float fade = clamp((6.2831 / k / spacing - 6.0) / 4.0, 0.0, 1.0);
          float a = uWA[i] * fade;
          float th = k * dot(uWDir[i], p0) + uWPh[i];
          float c = cos(th), s = sin(th);
          d.xz += uWQ[i] * a * uWDir[i] * c; d.y += a * s;
        }
        vec2 wuv = (p0 - uWakeCenter) / uWakeSize + 0.5;
        float wh = 0.0;
        if (all(greaterThan(wuv, vec2(0.0))) && all(lessThan(wuv, vec2(1.0)))) wh = texture2D(uWakeMap, wuv).r;
        if (isnan(wh) || isinf(wh)) wh = 0.0;   // a bad texel must never move a vertex to NaN (that tears holes in the sea)
        d.y += wh;
        vWakeH = wh;
        vec3 w = vec3(p0.x + d.x, d.y, p0.y + d.z);
        vWorld = w; vP0 = p0; vSpacing = spacing;
        gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      ${WAVE_GLSL}
      ${SKY_UNIFORMS}
      ${NOISE}
      ${SKY}
      uniform vec3 uDeep, uShallow, uScatter, uAmbient, uSpecDir, uSpecColor, uSunLight;
      uniform float uAbsorb, uWhitecaps, uReflMix, uSurf;
      uniform sampler2D uWakeMap; uniform vec2 uWakeCenter; uniform float uWakeSize;
      uniform sampler2D uBedMap; uniform vec2 uBedCenter; uniform float uBedSize;
      uniform sampler2D uReflMap; uniform mat4 uReflMatrix;
      uniform vec3 uLightPos[8]; uniform vec3 uLightCol[8];
      uniform sampler2D uRipple; uniform float uWindy, uTwinkle, uScreenH, uSpecMax, uSheenPeak; uniform vec2 uProj;
      varying vec3 vWorld; varying vec2 vP0; varying float vSpacing; varying float vWakeH;

      // Glints (after golden-line): a world grid of facets, each flashing on its own quantised clock. Mean 1, so
      // it only redistributes the glitter. The cell size follows the distance (two octaves, cross-faded).
      float hashU(uint x){ x ^= x >> 16; x *= 0x7feb352du; x ^= x >> 15; x *= 0x846ca68bu; x ^= x >> 16; return float(x) / 4294967295.0; }
      float facets(vec2 xz, float size){
        vec2 cell = mod(floor(xz / size), 65536.0);
        uint id = uint(cell.x) * 73856093u ^ uint(cell.y) * 19349663u;
        float own = hashU(id);
        uint tick = uint(floor(uTwinkle * (own * 0.7 + 0.65) + own * 9.0));
        return pow(hashU(id + tick * 2654435761u), 7.0) * 8.0;
      }
      float glints(vec2 xz, float dist){
        float lod = log2(max(dist * 0.0021, 0.085)); float low = floor(lod); float size = exp2(low);
        return mix(facets(xz, size), facets(xz + 17.3, size * 2.0), fract(lod));
      }
      // one ripple layer: integer (a, b) rotation and a power-of-two tile, so it repeats exactly every 1024 m
      void rippleLayer(vec2 p, float a, float b, float size, float calm, float windyAmp, vec2 drift, float windy, float foot,
                       inout vec2 slope, inout float lost){
        float m = length(vec2(a, b)); vec2 eu = vec2(a, b) / m, ev = vec2(-b, a) / m;
        vec2 uv = vec2(a * p.x + b * p.y, a * p.y - b * p.x) / size - drift * uTime;
        vec4 t = texture2D(uRipple, uv);
        vec2 local = t.xy; float variance = max(t.z + t.w - dot(t.xy, t.xy), 0.0);
        float amp = mix(calm, windyAmp, windy);
        float wl = size / m / 5.0;
        float keep = mix(1.0, 0.28, smoothstep(wl * 1.4, wl * 9.0, foot));
        slope += (eu * local.x + ev * local.y) * amp * keep;
        lost += (variance + dot(local, local) * (1.0 - keep * keep)) * amp * amp * 0.5;
      }

      void main(){
        vec2 p = vP0;
        vec3 toC = cameraPosition - vWorld; float dist = max(length(toC), 0.001); vec3 V = toC / dist;
        // metres of water one pixel covers along the view (stretches at grazing angles)
        float foot = dist * 2.0 / (uProj.y * uScreenH) / max(V.y, 0.006);

        // swell: analytic Gerstner normal and crest compression; waves shorter than the footprint become roughness
        vec3 N0 = vec3(0.0, 1.0, 0.0); float jxx = 1.0, jzz = 1.0, jxz = 0.0, lost = 0.0, crest = 0.0;
        for (int i = 0; i < NG; i++){
          float k = uWK[i]; float lam = 6.2831 / k; float a = uWA[i];
          float keep = 1.0 - smoothstep(lam * 0.12, lam * 0.4, foot);
          float th = k * dot(uWDir[i], p) + uWPh[i];
          float c = cos(th), s = sin(th);
          float wa = k * a * keep;
          N0.x -= uWDir[i].x * wa * c; N0.z -= uWDir[i].y * wa * c; N0.y -= uWQ[i] * wa * s;
          float qs = uWQ[i] * wa * s;
          jxx -= qs * uWDir[i].x * uWDir[i].x; jzz -= qs * uWDir[i].y * uWDir[i].y; jxz -= qs * uWDir[i].x * uWDir[i].y;
          lost += (1.0 - keep * keep) * (k * a) * (k * a) * 0.5;
          crest += a * s * keep;
        }
        float J = jxx * jzz - jxz * jxz;
        vec2 slope = -N0.xz / max(N0.y, 0.2);

        // wind patches: gusts roughen the water in drifting streaks
        float gust = fbmP(vec2(p.x + p.y * 2.0, p.y - p.x * 2.0) / 256.0 + uTime * vec2(0.0035, 0.0012), 4.0) * 0.6
                   + fbmP(p / 64.0 - uTime * vec2(0.006, 0.002), 16.0) * 0.4;
        float windy = clamp(uWindy * (0.45 + 1.1 * smoothstep(0.38, 0.68, gust)), 0.0, 1.0);

        // ripples from the baked, mipmapped tile: filtering does the anti-aliasing, variance keeps the roughness
        rippleLayer(p, -1.0, 4.0, 8.0, 0.010, 0.095, vec2(0.031, 0.007), windy, foot, slope, lost);
        rippleLayer(p, 1.0, 3.0, 32.0, 0.012, 0.062, vec2(0.009, 0.012), windy, foot, slope, lost);
        rippleLayer(p, -2.0, 3.0, 64.0, 0.008, 0.032, vec2(-0.003, 0.006), windy, foot, slope, lost);

        // wake: height map -> slope, plus foam
        vec2 wuv = (vWorld.xz - uWakeCenter) / uWakeSize + 0.5;
        float wakeFoam = 0.0; float wakeVar = 0.0; float inWake = 0.0;
        if (all(greaterThan(wuv, vec2(0.002))) && all(lessThan(wuv, vec2(0.998)))){
          float e = 2.0 / 1024.0; float wpx = uWakeSize * e;   // two texels: a smoother gradient
          vec4 w0 = texture2D(uWakeMap, wuv);
          float hx = texture2D(uWakeMap, wuv + vec2(e, 0.0)).r - texture2D(uWakeMap, wuv - vec2(e, 0.0)).r;
          float hz = texture2D(uWakeMap, wuv + vec2(0.0, e)).r - texture2D(uWakeMap, wuv - vec2(0.0, e)).r;
          vec2 edge = smoothstep(0.0, 0.08, wuv) * smoothstep(1.0, 0.92, wuv);
          // the wake bends the water gently; its fine structure reads as roughness, not as mirror-sharp facets
          vec2 ws = vec2(hx, hz) / (2.0 * wpx) * edge.x * edge.y;
          float wl = length(ws); ws *= min(1.0, 0.22 / max(wl, 1e-4));
          slope += ws;
          wakeVar = dot(ws, ws) * 0.6;
          wakeFoam = w0.g * edge.x * edge.y;
          inWake = smoothstep(0.0, 0.05, wl + w0.g * 0.2) * edge.x * edge.y;
        }

        float micro = mix(0.0045, 0.036, windy);
        float sigma2 = lost + micro * micro + wakeVar + wakeFoam * 0.004; float sigma = sqrt(sigma2);
        vec3 n = normalize(vec3(-slope.x, 1.0, -slope.y));
        float ndv = max(dot(n, V), 0.0);
        vec2 ahead = safeNorm2(-V.xz, safeNorm2(uSpecDir.xz, vec2(1.0, 0.0)));   // straight down there is no 'ahead'
        float slopeAhead = dot(slope, ahead), slopeRight = dot(slope, vec2(-ahead.y, ahead.x));
        float sinGraze = max(V.y, 0.002);

        // depth to the seabed
        vec2 buv = (vWorld.xz - uBedCenter) / uBedSize + 0.5;
        float bed = -200.0;
        if (all(greaterThan(buv, vec2(0.0))) && all(lessThan(buv, vec2(1.0)))) bed = max(texture2D(uBedMap, buv).r - 500.0, -200.0);
        float depth = max(vWorld.y - bed, 0.0);

        // reflection: the analytic sky, lifted on rough water; the planar mirror in four taps spread by roughness
        vec3 bounced = reflect(-V, n);
        vec3 rd = normalize(vec3(bounced.x, abs(bounced.y) + max(sigma - 0.008, 0.0) * 1.2 + 0.004, bounced.z));
        vec3 refl = skyColor(rd, 0.0, 0.0);
        vec4 rp = uReflMatrix * vec4(vWorld.x, 0.0, vWorld.z, 1.0);
        vec2 base = rp.xy / rp.w;
        float p00 = uProj.x * 0.5, p11 = uProj.y * 0.5;
        float lift = slopeAhead * 1.7 + max(sigma - 0.008, 0.0) * 0.75;
        float floorA = -0.7 * sinGraze, spreadR = sigma * 1.6;
        float sx = base.x - slopeRight * 1.7 * sinGraze * p00;
        vec3 mirror = vec3(0.0);
        mirror += texture2D(uReflMap, clamp(vec2(sx, base.y - max(lift - spreadR * 1.35, floorA) * p11), 0.0015, 0.9985)).rgb * 0.17;
        mirror += texture2D(uReflMap, clamp(vec2(sx, base.y - max(lift - spreadR * 0.45, floorA) * p11), 0.0015, 0.9985)).rgb * 0.33;
        mirror += texture2D(uReflMap, clamp(vec2(sx, base.y - max(lift + spreadR * 0.45, floorA) * p11), 0.0015, 0.9985)).rgb * 0.33;
        mirror += texture2D(uReflMap, clamp(vec2(sx, base.y - max(lift + spreadR * 1.35, floorA) * p11), 0.0015, 0.9985)).rgb * 0.17;
        refl = mix(refl, min(mirror, vec3(5.5)), uReflMix);
        refl *= mix(0.68, 0.88, smoothstep(0.02, 0.3, rd.y));
        refl = mix(refl, vec3(dot(refl, vec3(0.3, 0.5, 0.2))), 0.42);

        // Fresnel: rough water never shows a truly grazing face
        float cosine = min(max(ndv, sigma * 1.15), 1.0);
        float F = 0.035 + 0.965 * pow(1.0 - cosine, 5.0);

        // the water body
        vec3 L = uSunDir;
        float T = exp(-depth * uAbsorb);
        vec3 body = (mix(uDeep, uShallow, T) * 6.5 + uScatter * 0.35) * uAmbient;
        float sss = pow(clamp(dot(V, -vec3(L.x, 0.0, L.z)), 0.0, 1.0), 3.0) * smoothstep(-0.2, 0.9, crest) * max(L.y + 0.08, 0.0);
        body += uScatter * uSunLight * sss * 0.9 + uScatter * uSunLight * max(dot(n, L), 0.0) * 0.06;

        // sun (or moon) glitter: the slope that would mirror the light into the eye, against the slope
        // distribution of this pixel (resolved slope + the roughness filtered out of it)
        vec3 Ls = normalize(uSpecDir);
        vec3 H = normalize(V + Ls); float hy = max(H.y, 0.05);
        vec2 miss = -H.xz / hy - slope;
        float sv = sigma2 + 0.0034 * 0.0034;
        float density = exp(-dot(miss, miss) / (2.0 * sv)) / (6.2832 * sv);
        float fh = 0.022 + 0.978 * pow(1.0 - max(dot(V, H), 0.0), 5.0);
        float wv = sigma2 + windy * 0.0016 + 0.0021;
        float wide = exp(-dot(miss, miss) / (2.0 * wv)) / (6.2832 * wv) * 0.19 * (smoothstep(0.38, 0.62, gust) * 1.2 + 0.4);
        float lobe = (density + wide) * fh / (max(ndv, 0.09) * 4.0 * pow(hy, 4.0));
        float facet = 1.0;   // golden-line's twinkling facets read as flashing squares from a drone: off
        float sunUp = smoothstep(-0.008, 0.028, Ls.y);
        vec3 sheen = uSpecColor * lobe * sunUp * 0.5;
        float peak = max(sheen.x, max(sheen.y, sheen.z));
        float sparkle = 1.0;
        vec3 raw = sheen * min(1.0, mix(uSheenPeak, uSheenPeak * 0.45, inWake) / max(peak, 0.0001)) * sparkle;
        // broken dashes of light laid in a column under the sun
        float heading = max(dot(ahead, safeNorm2(Ls.xz, vec2(1.0, 0.0))), 0.0) * smoothstep(0.995, 0.9, V.y);
        float column = pow(heading, 260.0) * 0.75 + pow(heading, 38.0) * 0.25;
        float tilt = abs(Ls.y - sinGraze) * 0.5;   // looking down (or up) away from the sun height leaves no facets to catch it
        float reachable = exp(-tilt * tilt / (2.0 * 0.062 * 0.062));
        float torn = vnoiseP(vec2(p.x / 8.0, p.y / 4.0) + uTime * 0.05, 128.0) * vnoiseP(vec2(p.x + p.y, p.y - p.x) / 32.0 - uTime * 0.03, 32.0);
        float dashes = smoothstep(0.08, 0.25, torn);
        vec3 path = uSpecColor * column * reachable * dashes * sunUp * 0.12 * (1.0 - 0.7 * inWake);
        vec3 spec = raw + path;

        // lights on the water at night: long soft streaks
        for (int i = 0; i < 8; i++){
          vec3 lc = uLightCol[i]; if (lc.r + lc.g + lc.b < 0.001) continue;
          vec3 ld = uLightPos[i] - vWorld; float ll = length(ld); ld /= ll;
          vec3 hh = normalize(ld + V); float nhh = max(dot(n, hh), 0.0);
          float a2l = 0.012 + sigma2 * 2.5; float dl = nhh * nhh * (a2l - 1.0) + 1.0;
          spec += lc * min(a2l / (3.14159 * dl * dl), 40.0) * 0.005 / (1.0 + ll * ll * 0.00004);
        }

        // the threshold: no reflection brighter than uSpecMax, with a soft knee so highlights roll off rather than clip
        { float m = max(spec.r, max(spec.g, spec.b)); float k = uSpecMax * (1.0 - exp(-m / uSpecMax)); spec *= k / max(m, 1e-4); }

        // foam: whitecaps on compressed crests, the wake, surf; detail fades once it is smaller than a pixel
        // one soft, streaky foam texture (periodic fbm, averaged away below the pixel footprint). The cellular
        // pattern used before made whitecaps pop in and out as blocky blobs.
        float fs = fbmP(p * 0.5 + vec2(uTime * 0.03, 0.0), 512.0) * 0.6 + fbmP(p * 0.125 - vec2(0.0, uTime * 0.01), 128.0) * 0.4;
        fs = mix(fs, 0.5, smoothstep(0.4, 1.5, foot));
        float cap = smoothstep(0.72, 0.15, J) * uWhitecaps;
        float capF = cap * smoothstep(0.42, 0.85, fs + cap * 0.2) * 0.8;
        float surfBand = 0.5 + 0.5 * sin(depth * 2.5 - uTime * 1.3 + vnoiseP(p * 0.0625, 64.0) * 6.0);
        float shore = smoothstep(1.6, 0.05, depth) * (0.35 + 0.65 * surfBand) * step(-150.0, bed);
        float shoreF = shore * uSurf * smoothstep(0.3, 0.7, fs * 0.9 + 0.3 * (1.0 - depth));
        float wf = clamp(wakeFoam, 0.0, 1.5);
        float wakeF = clamp(wf * smoothstep(0.2, 0.75, fs * 0.8 + wf * 0.35), 0.0, 0.92);
        float foam = clamp(max(max(capF, shoreF), wakeF), 0.0, 1.0) * smoothstep(9000.0, 1500.0, dist);
        vec3 foamCol = vec3(0.92, 0.95, 0.97) * (uSunLight * (max(dot(n, L), 0.0) * 0.8 + 0.2) + uAmbient * 1.4);

        // compose: reflection + transmitted body (+ the seabed through shallow water, via alpha)
        vec3 col = refl * F + body * (1.0 - F) * (1.0 - T) + spec;
        float alpha = 1.0 - (1.0 - F) * T;
        col = col / max(alpha, 0.001);
        col = mix(col, foamCol, foam);
        alpha = mix(alpha, 1.0, foam);
        { // the sea fades to a darker horizon than the sky above it
          float f = 1.0 - exp(-dist * uHazeDensity);
          vec3 hz = skyBase(vec3(safeNorm2(-V.xz, vec2(1.0, 0.0)).x, 0.0, safeNorm2(-V.xz, vec2(1.0, 0.0)).y)) * uHazeTint * 0.5;
          col = mix(col, hz, clamp(f, 0.0, 1.0)); }
        // last line of defence: never hand a NaN or Inf to the bloom
        if (any(isnan(col)) || any(isinf(col)) || isnan(alpha)) { col = vec3(0.02); alpha = 1.0; }
        gl_FragColor = vec4(max(col, vec3(0.0)), clamp(alpha, 0.0, 1.0));
      }`,
  });
  mat.extensions = { derivatives: true };
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false; mesh.renderOrder = 10;
  return { mesh, uniforms };
}
