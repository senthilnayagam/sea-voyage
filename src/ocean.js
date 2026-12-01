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

export function makeOcean(U, waves, { wakeTex, bedTex, reflTex } = {}) {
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
    uOriginMod: { value: new THREE.Vector2() }, uDebug: { value: 0 },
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
          float fade = clamp((6.2831 / k / spacing - 4.0) / 4.0, 0.0, 1.0);
          float a = uWA[i] * fade;
          float th = k * dot(uWDir[i], p0) + uWPh[i];
          float c = cos(th), s = sin(th);
          d.xz += uWQ[i] * a * uWDir[i] * c; d.y += a * s;
        }
        vec2 wuv = (p0 - uWakeCenter) / uWakeSize + 0.5;
        float wh = 0.0;
        if (all(greaterThan(wuv, vec2(0.0))) && all(lessThan(wuv, vec2(1.0)))) wh = texture2D(uWakeMap, wuv).r;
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
      uniform vec2 uOriginMod; uniform float uDebug;
      varying vec3 vWorld; varying vec2 vP0; varying float vSpacing; varying float vWakeH;

      void main(){
        vec2 p = vP0;
        float foot = max(length(dFdx(p)), length(dFdy(p))) + 1e-4;
        // geometry waves: analytic normal and the Jacobian (crest compression -> whitecaps)
        vec3 N = vec3(0.0, 1.0, 0.0); float jxx = 1.0, jzz = 1.0, jxz = 0.0; float var = 0.0; float crest = 0.0;
        for (int i = 0; i < NG; i++){
          float k = uWK[i]; float lam = 6.2831 / k;
          float fade = clamp((lam / foot - 4.0) / 4.0, 0.0, 1.0);
          float a = uWA[i];
          float th = k * dot(uWDir[i], p) + uWPh[i];
          float c = cos(th), s = sin(th);
          float wa = k * a * fade;
          N.x -= uWDir[i].x * wa * c; N.z -= uWDir[i].y * wa * c; N.y -= uWQ[i] * wa * s;
          float qs = uWQ[i] * wa * s;
          jxx -= qs * uWDir[i].x * uWDir[i].x; jzz -= qs * uWDir[i].y * uWDir[i].y; jxz -= qs * uWDir[i].x * uWDir[i].y;
          var += (1.0 - fade) * (k * a) * (k * a) * 0.5;
          crest += a * s * fade;
        }
        float J = jxx * jzz - jxz * jxz;
        vec3 nGeo = normalize(N);
        // detail ripples (normal only), faded by pixel footprint; what is faded becomes roughness
        vec2 slope = vec2(0.0);
        float macro = 0.55 + 0.9 * fbm3((p + uOriginMod) * 0.012 + vec2(uTime * 0.01, 0.0));
        for (int i = 0; i < ND; i++){
          float k = uDK[i]; float lam = 6.2831 / k;
          float fade = clamp((lam / foot - 5.0) / 5.0, 0.0, 1.0);
          float ka = k * uDA[i];
          float th = k * dot(uDDir[i], p) + uDPh[i];
          slope += uDDir[i] * ka * cos(th) * fade * macro;
          var += (1.0 - fade) * ka * ka * 0.5;
        }
        N.xz -= slope;
        // wake: height map -> normal, plus foam
        vec2 wuv = (vWorld.xz - uWakeCenter) / uWakeSize + 0.5;
        float wakeFoam = 0.0;
        if (all(greaterThan(wuv, vec2(0.002))) && all(lessThan(wuv, vec2(0.998)))){
          float e = 1.0 / 1024.0; float wpx = uWakeSize * e;
          vec4 w0 = texture2D(uWakeMap, wuv);
          float hx = texture2D(uWakeMap, wuv + vec2(e, 0.0)).r - texture2D(uWakeMap, wuv - vec2(e, 0.0)).r;
          float hz = texture2D(uWakeMap, wuv + vec2(0.0, e)).r - texture2D(uWakeMap, wuv - vec2(0.0, e)).r;
          vec2 edge = smoothstep(0.0, 0.08, wuv) * smoothstep(1.0, 0.92, wuv);
          N.xz -= vec2(hx, hz) / (2.0 * wpx) * edge.x * edge.y * 2.2;
          wakeFoam = w0.g * edge.x * edge.y;
        }
        vec3 n = normalize(N);
        vec3 v = normalize(cameraPosition - vWorld);
        float ndv = dot(n, v);
        if (ndv < 0.02){ n = normalize(n + v * (0.02 - ndv)); ndv = 0.02; }
        float dist = length(cameraPosition - vWorld);

        // depth to the seabed
        vec2 buv = (vWorld.xz - uBedCenter) / uBedSize + 0.5;
        float bed = -200.0;
        if (all(greaterThan(buv, vec2(0.0))) && all(lessThan(buv, vec2(1.0)))) bed = max(texture2D(uBedMap, buv).r - 500.0, -200.0);
        float depth = max(vWorld.y - bed, 0.0);

        // reflection: the sky function, blended with the planar mirror for land and vessels
        float F = 0.035 + 0.965 * pow(1.0 - ndv, 5.0);
        vec3 r = reflect(-v, n); r.y = abs(r.y) + 0.002; r = normalize(r);
        vec3 refl = skyColor(r, 0.0, 0.0);
        vec4 rp = uReflMatrix * vec4(vWorld.x, 0.0, vWorld.z, 1.0);
        vec2 ruv = rp.xy / rp.w + mix(nGeo.xz, n.xz, 0.35) * vec2(0.08, 0.22) * (1.0 / (1.0 + dist * 0.003));
        vec3 mirror = texture2D(uReflMap, clamp(ruv, vec2(0.001), vec2(0.999))).rgb;
        refl = mix(refl, mirror, uReflMix);
        // wave slopes reflect a band of sky, not the bright horizon line: darker, cooler
        refl *= mix(0.62, 0.85, smoothstep(0.02, 0.3, r.y));
        refl = mix(refl, vec3(dot(refl, vec3(0.3, 0.5, 0.2))), 0.42);

        // the water body: light scattered back up from inside, brighter in thin crests facing the sun
        vec3 L = uSunDir;
        float T = exp(-depth * uAbsorb);
        vec3 body = (mix(uDeep, uShallow, T) * 6.5 + uScatter * 0.35) * uAmbient;
        float sss = pow(clamp(dot(v, -vec3(L.x, 0.0, L.z)), 0.0, 1.0), 3.0) * smoothstep(-0.2, 0.9, crest) * max(L.y + 0.08, 0.0);
        body += uScatter * uSunLight * sss * 0.9;
        body += uScatter * uSunLight * max(dot(n, L), 0.0) * 0.06;

        // sun (or moon) glitter: GGX with roughness from the ripples we could not draw
        vec3 Ls = normalize(uSpecDir);
        vec3 h = normalize(Ls + v);
        vec3 dndx = dFdx(n), dndy = dFdy(n);
        float kern = min(2.0 * (dot(dndx, dndx) + dot(dndy, dndy)), 0.18);
        float a2 = clamp(0.0012 + var * 0.8 + kern + dist * 0.0000008, 0.0012, 0.25);
        float nh = max(dot(n, h), 0.0); float nl = max(dot(n, Ls), 0.0);
        float dd = nh * nh * (a2 - 1.0) + 1.0; float D = a2 / (3.14159 * dd * dd);
        float Fh = 0.02 + 0.98 * pow(1.0 - max(dot(h, v), 0.0), 5.0);
        float vis = 0.25 / max(ndv * 0.5 + 0.5, 0.1);
        vec3 spec = uSpecColor * D * Fh * vis * nl;
        spec = min(spec, vec3(12.0));

        // lights on the water at night (nav lights, lighthouse, windows): long broken streaks
        for (int i = 0; i < 8; i++){
          vec3 lc = uLightCol[i]; if (lc.r + lc.g + lc.b < 0.001) continue;
          vec3 ld = uLightPos[i] - vWorld; float ll = length(ld); ld /= ll;
          vec3 hh = normalize(ld + v); float nhh = max(dot(n, hh), 0.0);
          float a2l = 0.01 + var * 2.0; float dl = nhh * nhh * (a2l - 1.0) + 1.0;
          spec += lc * min(a2l / (3.14159 * dl * dl), 40.0) * 0.008 / (1.0 + ll * ll * 0.00004);
        }

        // foam: whitecaps on compressed crests, the wake, and surf where it gets shallow
        vec2 fp = (vWorld.xz + uOriginMod);
        float ft = foamTex(fp * 0.45 + vec2(uTime * 0.05, 0.0)) ;
        float ft2 = mix(foamTex(fp * 1.3 - vec2(0.0, uTime * 0.08)), 0.5, smoothstep(0.15, 0.45, foot));
        ft = mix(ft, 0.5, smoothstep(0.5, 1.4, foot));
        float cap = smoothstep(0.55, 0.12, J) * uWhitecaps;
        float capF = cap * smoothstep(0.2, 0.75, ft * 0.6 + ft2 * 0.6);
        float surfBand = 0.5 + 0.5 * sin(depth * 2.5 - uTime * 1.3 + vnoise(fp * 0.05) * 6.0);
        float shore = smoothstep(1.6, 0.05, depth) * (0.35 + 0.65 * surfBand) * step(-150.0, bed);
        float shoreF = shore * uSurf * smoothstep(0.15, 0.6, ft2 * 0.8 + 0.3 * (1.0 - depth));
        float wf = clamp(wakeFoam, 0.0, 1.5);
        float wakeF = clamp(wf * smoothstep(0.1, 0.65, ft * 0.5 + ft2 * 0.5 + wf * 0.45), 0.0, 1.0);
        float foam = clamp(max(max(capF, shoreF), wakeF), 0.0, 1.0) * smoothstep(9000.0, 1500.0, dist);
        vec3 foamCol = vec3(0.92, 0.95, 0.97) * (uSunLight * (max(dot(n, L), 0.0) * 0.8 + 0.2) + uAmbient * 1.4);

        // compose: reflection + transmitted body (+ seabed seen through shallow water, via alpha)
        vec3 col = refl * F + body * (1.0 - F) * (1.0 - T) + spec;
        float alpha = 1.0 - (1.0 - F) * T;
        col = col / max(alpha, 0.001);
        col = mix(col, foamCol, foam);
        alpha = mix(alpha, 1.0, foam);
        { // the sea fades to a darker horizon than the sky above it
          vec3 dv = vWorld - cameraPosition; float dist2 = length(dv);
          float f = 1.0 - exp(-dist2 * uHazeDensity);
          vec3 hz = skyBase(normalize(vec3(dv.x, 0.0, dv.z))) * uHazeTint * 0.5;
          col = mix(col, hz, clamp(f, 0.0, 1.0)); }
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
        if (uDebug > 0.5) gl_FragColor = vec4(depth / 100.0, T, alpha, 1.0);
        if (uDebug > 1.5) gl_FragColor = vec4(fract(bed / 10.0), bed < -199.0 ? 1.0 : 0.0, F, 1.0);
      }`,
  });
  mat.extensions = { derivatives: true };
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false; mesh.renderOrder = 10;
  return { mesh, uniforms };
}
