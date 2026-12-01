import * as THREE from 'three';

// Spray: GPU points with a soft procedural sprite. Lit by the sun with strong forward scattering, so spray
// against a low sun glows. Simulated on the CPU (a few thousand particles).
const MAX = 5000;

export class Spray {
  constructor(U) {
    this.p = new Float32Array(MAX * 3); this.v = new Float32Array(MAX * 3); this.life = new Float32Array(MAX); this.max = new Float32Array(MAX); this.size = new Float32Array(MAX);
    this.n = 0; this.head = 0;
    const g = new THREE.BufferGeometry();
    this.aPos = new THREE.BufferAttribute(new Float32Array(MAX * 3), 3); this.aA = new THREE.BufferAttribute(new Float32Array(MAX * 2), 2);
    g.setAttribute('position', this.aPos); g.setAttribute('aA', this.aA); g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e7);
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uSunDir: U.uSunDir, uSunColor: U.uSunColor, uZenith: U.uZenith, uHorizon: U.uHorizon, uScale: { value: 800 } },
      transparent: true, depthWrite: false,
      vertexShader: /* glsl */ `
        attribute vec2 aA; uniform float uScale; varying float vA; varying float vPh;
        uniform vec3 uSunDir;
        void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv;
          gl_PointSize = clamp(aA.y * uScale / -mv.z, 1.0, 60.0); vA = aA.x * smoothstep(0.8, 4.0, -mv.z);
          vec3 vd = normalize(position - cameraPosition); vPh = max(dot(vd, uSunDir), 0.0); }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uSunColor, uZenith, uHorizon; varying float vA; varying float vPh;
        void main(){ vec2 c = gl_PointCoord - 0.5; float r = length(c) * 2.0; if (r > 1.0) discard;
          float a = (1.0 - r * r) * vA;
          vec3 amb = (uZenith + uHorizon) * 0.55;
          vec3 col = vec3(0.92) * (amb + uSunColor * (0.35 + 3.5 * pow(vPh, 6.0)));
          gl_FragColor = vec4(col, a * 0.32); }`,
    });
    this.points = new THREE.Points(g, this.mat); this.points.frustumCulled = false; this.points.renderOrder = 20;
  }
  emit(x, y, z, vx, vy, vz, spread, count, size = 0.25, life = 1.4) {
    for (let k = 0; k < count; k++) {
      const i = this.head; this.head = (this.head + 1) % MAX; this.n = Math.min(MAX, this.n + 1);
      this.p[i * 3] = x + (Math.random() - 0.5) * spread; this.p[i * 3 + 1] = y + Math.random() * spread * 0.2; this.p[i * 3 + 2] = z + (Math.random() - 0.5) * spread;
      this.v[i * 3] = vx * (0.6 + Math.random() * 0.8) + (Math.random() - 0.5) * 1.5; this.v[i * 3 + 1] = vy * (0.5 + Math.random() * 0.9); this.v[i * 3 + 2] = vz * (0.6 + Math.random() * 0.8) + (Math.random() - 0.5) * 1.5;
      this.max[i] = this.life[i] = life * (0.6 + Math.random() * 0.8); this.size[i] = size * (0.5 + Math.random());
    }
  }
  shift(dx, dz) { for (let i = 0; i < MAX; i++) { this.p[i * 3] -= dx; this.p[i * 3 + 2] -= dz; } }
  update(dt, windX = 0, windZ = 0) {
    const P = this.aPos.array, A = this.aA.array;
    for (let i = 0; i < MAX; i++) {
      if (this.life[i] <= 0) { A[i * 2] = 0; continue; }
      this.life[i] -= dt;
      const o = i * 3;
      this.v[o] += (windX - this.v[o]) * dt * 0.6; this.v[o + 2] += (windZ - this.v[o + 2]) * dt * 0.6; this.v[o + 1] -= 9.81 * dt * 0.8;
      this.p[o] += this.v[o] * dt; this.p[o + 1] += this.v[o + 1] * dt; this.p[o + 2] += this.v[o + 2] * dt;
      if (this.p[o + 1] < -0.3) this.life[i] = 0;
      P[o] = this.p[o]; P[o + 1] = this.p[o + 1]; P[o + 2] = this.p[o + 2];
      const t = this.life[i] / this.max[i];
      A[i * 2] = Math.max(0, Math.min(1, t * 2.5)) * Math.min(1, (1 - t) * 8 + 0.2);
      A[i * 2 + 1] = this.size[i] * (1 + (1 - t) * 1.8);
    }
    this.aPos.needsUpdate = true; this.aA.needsUpdate = true;
  }
}
