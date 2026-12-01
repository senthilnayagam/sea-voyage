import * as THREE from 'three';

// The wake. A ribbon follows the vessel's real path (so the wake curves when the vessel turns). Each ribbon
// fragment knows its distance behind the bow and its sideways offset, and evaluates the Kelvin pattern there:
// transverse and divergent waves from the stationary-phase solution, the 19.47 degree cusp, and foam along the
// hull, at the bow wave and in the propeller wash. The result goes into a height + foam map around the vessel that
// the ocean samples for displacement, normals and foam.

const RES = 1024;
const MAXC = 900;

export class Wake {
  constructor(renderer) {
    this.renderer = renderer;
    this.rt = new THREE.WebGLRenderTarget(RES, RES, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    this.crumbs = []; // {x, z, d (odometer at crumb), u (speed), t}
    this.odo = 0; this.size = 600;
    const geo = new THREE.BufferGeometry();
    this.aPos = new Float32Array(MAXC * 2 * 2); this.aD = new Float32Array(MAXC * 2); this.aS = new Float32Array(MAXC * 2);
    this.aU = new Float32Array(MAXC * 2); this.aAge = new Float32Array(MAXC * 2);
    geo.setAttribute('position', new THREE.BufferAttribute(this.aPos, 2));
    geo.setAttribute('aD', new THREE.BufferAttribute(this.aD, 1));
    geo.setAttribute('aS', new THREE.BufferAttribute(this.aS, 1));
    geo.setAttribute('aU', new THREE.BufferAttribute(this.aU, 1));
    geo.setAttribute('aAge', new THREE.BufferAttribute(this.aAge, 1));
    const idx = new Uint16Array((MAXC - 1) * 6);
    for (let i = 0; i < MAXC - 1; i++) { const a = i * 2; idx.set([a, a + 1, a + 2, a + 1, a + 3, a + 2], i * 6); }
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    this.geo = geo;
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uCenter: { value: new THREE.Vector2() }, uSize: { value: 600 }, uL: { value: 12 }, uB: { value: 4 }, uAmp: { value: 0.3 }, uFoam: { value: 1 }, uTime: { value: 0 }, uTau: { value: 40 }, uPower: { value: 1 } },
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
      depthTest: false, depthWrite: false, side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
        attribute float aD, aS, aU, aAge; uniform vec2 uCenter; uniform float uSize;
        varying float vD, vS, vU, vAge;
        void main(){ vD = aD; vS = aS; vU = aU; vAge = aAge; gl_Position = vec4((position.xy - uCenter) / (uSize * 0.5), 0.0, 1.0); }`,
      fragmentShader: /* glsl */ `
        uniform float uL, uB, uAmp, uFoam, uTime, uTau, uPower;
        varying float vD, vS, vU, vAge;
        float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
        float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
        void main(){
          float x = max(vD, 0.0), y = abs(vS), U = max(vU, 0.05);
          float lam = max(6.2831 * U * U / 9.81, 1.2); float k0 = 6.2831 / lam;
          float Fr = U / sqrt(9.81 * uL);
          float ageF = exp(-vAge / uTau);
          float decay = 1.0 / sqrt(1.0 + x / (uL * 1.5));
          float h = 0.0, foam = 0.0;
          float r = y / max(x, 0.01);
          if (r < 0.3536 && x > 0.0){
            float q = sqrt(max(1.0 - 8.0 * r * r, 0.0));
            float tT = 2.0 * r / (1.0 + q);
            float tD = (1.0 + q) / (4.0 * max(r, 1e-3));
            float cT = inversesqrt(1.0 + tT * tT), sT2 = tT * tT / (1.0 + tT * tT);
            float cD = inversesqrt(1.0 + tD * tD), sD2 = tD * tD / (1.0 + tD * tD);
            float phT = k0 * x / (cT * (1.0 + sT2));
            float phD = k0 * x / (cD * (1.0 + sD2));
            float cusp = min(pow(max(q, 1e-3), -0.25), 2.0);
            float mask = smoothstep(0.3536, 0.33, r);
            float fwT = fwidth(phT), fwD = fwidth(phD);
            float wT = clamp(1.15 - Fr * 1.6, 0.12, 1.0) * clamp(1.6 - fwT * 0.5, 0.0, 1.0);
            float wD = clamp(1.6 - fwD * 0.5, 0.0, 1.0) * smoothstep(0.02, 0.12, r);
            float hT = wT * (pow(clamp(0.5 + 0.5 * cos(phT), 0.0, 1.0), 2.5) * 2.0 - 0.45), hD = wD * (pow(clamp(0.5 + 0.5 * cos(phD), 0.0, 1.0), 3.0) * 2.2 - 0.4);
            h = uAmp * decay * cusp * mask * (hT * 0.3 + hD * 1.0) * ageF;
            // bow wave breaking: foam on the first divergent crests near the hull
            float near = smoothstep(uL * 3.0, uL * 0.2, x);
            foam += wD * smoothstep(0.8, 1.0, cos(phD)) * smoothstep(uL * 1.2, 0.0, x) * cusp * 0.35 * uFoam * smoothstep(0.25, 0.6, Fr);
            // faint foam lines persisting along the arms
            foam += wD * smoothstep(0.9, 1.0, cos(phD)) * mask * decay * cusp * 0.16 * uFoam * ageF;
          }
          // hull contact: water piled along the sides
          float hb = uB * 0.5 * sqrt(clamp(x / (uL * 0.35), 0.0, 1.0)) * mix(1.0, 0.8, smoothstep(uL * 0.7, uL, x));
          float onHull = step(x, uL * 1.0);
          float sd = (y - hb - 0.15) / (0.18 + 0.03 * uB); float side = exp(-sd * sd) * onHull;
          foam += side * clamp(U * 0.3, 0.0, 1.0) * 0.85 * uFoam * smoothstep(uL * 1.1, uL * 0.05, x);
          float inside = smoothstep(hb * 1.05, hb * 0.8, y) * step(x, uL);
          h = mix(h, min(h, 0.0) - 0.1, inside);   // inside the hull: keep water below the deck
          // propeller wash / turbulent centre wake behind the stern
          float xs = x - uL * 0.95;
          if (xs > 0.0){
            float w = uB * 0.42 + xs * 0.035;
            float yw = y / w; float c = exp(-yw * yw);
            float n = vn(vec2(xs * 0.25, vS * 0.6) + uTime * 0.0) * 0.6 + vn(vec2(xs * 0.9, vS * 1.7)) * 0.4;
            float len = uL * 1.2 + U * U * 1.4;
            float wash = clamp((U - 1.0) * 0.12, 0.0, 1.0) * mix(0.3, 1.1, uPower);
            foam += c * exp(-xs / len) * smoothstep(0.15, 0.75, n) * 1.4 * wash * uFoam * ageF;
            h -= c * 0.06 * uAmp * exp(-xs / len);
          }
          // soft edge so the ribbon never shows its border
          if (isnan(h) || isinf(h)) h = 0.0; if (isnan(foam) || isinf(foam)) foam = 0.0;
          gl_FragColor = vec4(h, foam, 0.0, 1.0);
        }`,
    });
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.frustumCulled = false;
    this.scene = new THREE.Scene(); this.scene.add(this.mesh);
    this.cam = new THREE.OrthographicCamera();
    this.center = new THREE.Vector2();
  }
  reset() { this.crumbs.length = 0; this.odo = 0; }
  setVessel(v) {
    this.mat.uniforms.uL.value = v.L; this.mat.uniforms.uB.value = v.B;
    this.mat.uniforms.uAmp.value = Math.min(0.055 * v.B * v.wakeScale, v.L > 100 ? 0.3 : 0.5); this.mat.uniforms.uFoam.value = 1;
    this.size = v.mapSize; this.mat.uniforms.uSize.value = this.size;
    this.mat.uniforms.uTau.value = v.L > 100 ? 160 : 90;
    this.mat.uniforms.uPower.value = v.engine ? 1 : 0;
    this.reset();
  }
  // bowX/bowZ in absolute world coords (doubles); speed in m/s
  update(dt, t, bowX, bowZ, speed, heading, origin, render = true) {
    const last = this.crumbs[0];
    if (last) this.odo += Math.hypot(bowX - this._lx, bowZ - this._lz);
    this._lx = bowX; this._lz = bowZ;
    const step = Math.max(0.6, this.size / 500);
    if (!last || this.odo - last.d >= step) this.crumbs.unshift({ x: bowX, z: bowZ, d: this.odo, u: speed, t });
    if (this.crumbs.length > MAXC - 1) this.crumbs.length = MAXC - 1;
    // keep crumbs within the map
    const pts = [{ x: bowX, z: bowZ, d: this.odo, u: speed, t }, ...this.crumbs];
    let n = 0;
    for (let i = 0; i < pts.length; i++) {
      const c = pts[i];
      if (Math.hypot(c.x - bowX, c.z - bowZ) > this.size * 0.78) break;
      n++;
    }
    this.crumbs.length = Math.min(this.crumbs.length, Math.max(n, 2));
    const ox = origin.x, oz = origin.z;
    for (let i = 0; i < n; i++) {
      const c = pts[i];
      // tangent: direction of travel at the crumb
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
      let tx = a.x - b.x, tz = a.z - b.z; let tl = Math.hypot(tx, tz);
      if (tl < 1e-4) { tx = Math.sin(heading); tz = Math.cos(heading); tl = 1; }
      tx /= tl; tz /= tl;
      const nx = tz, nz = -tx;
      const d = this.odo - c.d;
      const w = d * 0.37 + this.mat.uniforms.uB.value * 1.2 + 3;
      const lx = c.x - ox, lz = c.z - oz;
      for (let s = 0; s < 2; s++) {
        const sg = s === 0 ? -1 : 1, k = i * 2 + s;
        this.aPos[k * 2] = lx + nx * w * sg; this.aPos[k * 2 + 1] = lz + nz * w * sg;
        this.aD[k] = d; this.aS[k] = w * sg; this.aU[k] = c.u; this.aAge[k] = t - c.t;
      }
    }
    this.geo.setDrawRange(0, Math.max(0, (n - 1) * 6));
    for (const k of ['position', 'aD', 'aS', 'aU', 'aAge']) this.geo.attributes[k].needsUpdate = true;
    this.center.set(bowX - ox - Math.sin(heading) * this.size * 0.3, bowZ - oz - Math.cos(heading) * this.size * 0.3);
    this.mat.uniforms.uCenter.value.copy(this.center); this.mat.uniforms.uTime.value = t;
    if (!render) return;
    const r = this.renderer, prev = r.getRenderTarget();
    r.setRenderTarget(this.rt); r.setClearColor(0x000000, 0); r.clear(true, false, false);
    r.render(this.scene, this.cam);
    r.setRenderTarget(prev);
  }
}
