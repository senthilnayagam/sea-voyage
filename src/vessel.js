import * as THREE from 'three';
import { buildVessel } from './vessels.js';

// Vessel dynamics: momentum, rudder with lag, heel in turns (outward for displacement hulls, inward for the
// planing launch), heel under sail, buoyancy from the real wave heights at bow, stern and both sides with a
// damped spring per axis (small boats follow every wave, the liner averages them out), planing trim, bow slams.

const wrap = (a) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export class Vessel {
  constructor(key, cfg, U, scene) {
    this.key = key; this.cfg = cfg; this.U = U; this.scene = scene;
    this.v = buildVessel(key, U);
    scene.add(this.v.root);
    this.x = 0; this.z = 0; this.psi = -Math.PI / 2; this.u = cfg.maxSpeed * 0.8; this.r = 0;
    this.heave = 0; this.heaveV = 0; this.pitch = 0; this.pitchV = 0; this.roll = 0; this.rollV = 0;
    this.throttle = 0.8; this.rudder = 0; this.rudderCmd = 0; this.autopilot = true;
    this.course = -Math.PI / 2; this.events = []; this.lastBowGap = 0; this.time = 0;
    this.apparent = { angle: 0, speed: 0 }; this.luff = 0; this.drive = 1;
    this.bowWorld = new THREE.Vector3(); this.grounded = 0;
  }
  dispose() { this.scene.remove(this.v.root); this.v.root.traverse((o) => { if (o.geometry) o.geometry.dispose(); }); }
  fwd() { return { x: Math.sin(this.psi), z: Math.cos(this.psi) }; }
  // local (body) point -> absolute world xz at sea level
  toWorld(lx, lz) { const s = Math.sin(this.psi), c = Math.cos(this.psi); return { x: this.x + lz * s + lx * c, z: this.z + lz * c - lx * s }; }

  autopilotStep(dt, land, windDirTravel, t) {
    // a gently wandering course toward the low sun, adjusted to avoid land
    let desired = this.course + 0.35 * Math.sin(t * 0.011) + 0.18 * Math.sin(t * 0.027 + 1.3);
    if (land.key === 'fjord') {
      const x = this.x, dzdx = (land.fjordCenter(x - 5) - land.fjordCenter(x + 5)) / 10; // moving toward -x
      desired = Math.atan2(-1, dzdx * 1);
      const off = this.z - land.fjordCenter(x); desired += THREE.MathUtils.clamp(off / 900, -0.4, 0.4);
    }
    if (this.cfg.sail) {
      // never point into the wind: keep at least 50 degrees off
      const windFrom = Math.atan2(-Math.cos(windDirTravel), -Math.sin(windDirTravel)); // heading that points into the wind
      const d = wrap(desired - windFrom);
      if (Math.abs(d) < 0.9) desired = windFrom + Math.sign(d || 1) * 0.9;
    }
    // look ahead along candidate headings
    const look = Math.max(260, this.cfg.L * 4 + this.u * 45);
    let best = desired, bestCost = Infinity;
    for (let k = -10; k <= 10; k++) {
      const h = desired + k * 0.13;
      let cost = Math.abs(k) * 0.13 * 1.2;
      for (let s = 1; s <= 10; s++) {
        const d = (look * s) / 10;
        for (const side of [-1, 0, 1]) {
          const px = this.x + Math.sin(h) * d + Math.cos(h) * side * this.cfg.B * 2.5, pz = this.z + Math.cos(h) * d - Math.sin(h) * side * this.cfg.B * 2.5;
          const gh = land.heightAt(px, pz);
          if (gh > -this.cfg.T - 2.5) cost += (12 - s) * 3;
        }
      }
      if (cost < bestCost) { bestCost = cost; best = h; }
    }
    this.apDesired = best;
    const err = wrap(best - this.psi);
    this.rudderCmd = THREE.MathUtils.clamp(err * (this.cfg.L > 100 ? 6 : 2.6) - this.r * this.cfg.yawLag * 1.2, -1, 1);
    this.throttle = THREE.MathUtils.lerp(this.throttle, bestCost > 60 ? 0.45 : 0.85, dt * 0.3);
  }

  update(dt, t, waves, land, tod, origin) {
    this.time = t; const c = this.cfg;
    if (this.autopilot) this.autopilotStep(dt, land, waves.windDir, t);
    this.rudder += (this.rudderCmd - this.rudder) * Math.min(1, dt * 2.5);
    // wind: apparent angle relative to the bow (positive = from port)
    const wind = tod.p.wind; const wd = waves.windDir;
    const wvx = Math.cos(wd) * wind, wvz = Math.sin(wd) * wind;
    const f = this.fwd();
    const ax = wvx - f.x * this.u, az = wvz - f.z * this.u;
    const aSpeed = Math.hypot(ax, az);
    // angle of the wind's origin relative to the bow
    const fromX = -ax, fromZ = -az;
    const portX = Math.cos(this.psi), portZ = -Math.sin(this.psi);
    const beta = Math.atan2(fromX * portX + fromZ * portZ, fromX * f.x + fromZ * f.z);
    this.apparent.angle = beta; this.apparent.speed = aSpeed;
    // speed
    let target;
    if (c.sail) {
      const b = Math.abs(beta);
      const polar = sstep(0.62, 1.05, b) * (0.75 + 0.25 * Math.sin(Math.min(b, 2.2))) * (b > 2.6 ? 0.85 : 1);
      this.drive = polar * (0.35 + 0.65 * this.throttle);
      this.luff = (1 - this.throttle) * 0.8 + (1 - sstep(0.62, 0.9, b)) * 0.6;
      target = c.maxSpeed * this.drive * THREE.MathUtils.clamp(0.35 + wind / 8, 0.45, 1.35);
    } else target = c.maxSpeed * this.throttle;
    target *= 1 - 0.25 * Math.abs(this.rudder) * (c.planing ? 0.5 : 1);
    if (this.grounded > 0) target = -0.3;
    this.u += (target - this.u) * Math.min(1, dt / c.accel);
    // yaw
    const rT = this.rudder * c.turn * (this.u / (this.u + 1.2)) * (this.u >= 0 ? 1 : -1);
    this.r += (rT - this.r) * Math.min(1, dt / c.yawLag);
    this.psi = wrap(this.psi + this.r * dt);
    const f2 = this.fwd();
    this.x += f2.x * this.u * dt; this.z += f2.z * this.u * dt;
    // grounding
    const bow = this.toWorld(0, c.L * 0.45);
    const gh = land.heightAt(bow.x, bow.z);
    this.grounded = gh > -c.T * 0.5 ? 1.5 : Math.max(0, this.grounded - dt);
    // buoyancy: wave heights under the hull
    const ox = origin.x, oz = origin.z;
    const sample = (lx, lz) => { const p = this.toWorld(lx, lz); return waves.height(p.x - ox, p.z - oz); };
    const L = c.L * 0.42, Bh = c.B * 0.45;
    const hB = sample(0, L), hS = sample(0, -L), hP = sample(Bh, 0), hT = sample(-Bh, 0), hC = sample(0, 0);
    const heaveT = (hB + hS + hP + hT + hC * 2) / 6;
    let pitchT = Math.atan2(hB - hS, 2 * L);
    let rollT = Math.atan2(hP - hT, 2 * Bh);
    // planing launch: bow up at speed, hull lifts
    let lift = 0;
    if (c.planing) { const s = this.u; pitchT += 0.085 * sstep(3, 8, s) - 0.045 * sstep(8, 14, s); lift = 0.28 * sstep(5, 12, s); }
    else pitchT += 0.012 * sstep(0, c.maxSpeed, this.u);
    rollT += c.turnHeel * this.r * this.u;
    if (c.sail) rollT += c.windHeel * Math.sign(beta) * this.drive * Math.min(1.4, (aSpeed * aSpeed) / 60) * Math.abs(Math.sin(beta));
    const spring = (x, v, tgt, T) => { const w = (2 * Math.PI) / T; const a = w * w * (tgt - x) - 2 * c.damp * w * v; return a; };
    this.heaveV += spring(this.heave, this.heaveV, heaveT + lift, c.heaveT) * dt; this.heave += this.heaveV * dt;
    this.pitchV += spring(this.pitch, this.pitchV, pitchT, c.pitchT) * dt; this.pitch += this.pitchV * dt;
    this.rollV += spring(this.roll, this.rollV, rollT, c.rollT) * dt; this.roll += this.rollV * dt;
    // bow slams: the bow coming down onto rising water
    const bowY = this.heave + Math.sin(this.pitch) * L;
    const gap = hB - bowY; const closing = (gap - this.lastBowGap) / Math.max(dt, 1e-3);
    this.lastBowGap = gap;
    if (closing > 0.9 && gap > -0.25 && this.u > 1.2) this.events.push({ type: 'slam', s: Math.min(2.5, closing * 0.5 * (this.u / c.maxSpeed + 0.3)) });
    // place the model
    const root = this.v.root;
    root.position.set(this.x - ox, this.heave, this.z - oz);
    root.rotation.order = 'YXZ'; root.rotation.set(-this.pitch, this.psi, this.roll);
    root.updateMatrixWorld();
    this.bowWorld.set(bow.x, hB, bow.z);
    this.updateRig(dt, t, beta);
  }

  updateRig(dt, t, beta) {
    const v = this.v; const leePort = beta < 0; // wind from starboard -> sails swing out to port
    const b = Math.abs(beta);
    const ideal = THREE.MathUtils.clamp((b - 0.35) * 0.62, 0.08, 1.4);
    const ease = (1 - this.throttle) * 0.5;
    for (const s of v.sails) {
      const ang = Math.min(s.max, ideal * (s.kind === 'jib' ? 0.75 : 1) + ease) + Math.sin(t * 11 + (s.kind === 'jib' ? 1 : 0)) * 0.025 * this.luff;
      s.cur = THREE.MathUtils.lerp(s.cur ?? ang, ang, Math.min(1, dt * 1.5));
      s.side = THREE.MathUtils.lerp(s.side ?? (leePort ? 1 : -1), leePort ? 1 : -1, Math.min(1, dt * 0.8));
      s.pivot.rotation.y = -s.cur * s.side;
      s.mesh.scale.x = s.side >= 0 ? 1 : -1;
    }
    // square yards: braced round to the wind, square when running
    const brace = THREE.MathUtils.clamp((Math.PI - b) * 0.42, 0, 0.62) * (leePort ? -1 : 1);
    for (const y of v.yards) { y.cur = THREE.MathUtils.lerp(y.cur ?? brace, brace, Math.min(1, dt * 0.6)); y.brace.rotation.y = y.cur; }
  }

  setLights(level, t) {
    const v = this.v;
    for (const l of v.lights) {
      const on = level > 0.12 ? Math.min(1, (level - 0.12) * 3) : 0;
      l.sprite.visible = on > 0.01;
      const flick = l.kind === 'lantern' ? 0.85 + 0.15 * Math.sin(t * 9 + l.sprite.position.x) : 1;
      l.sprite.material.color.copy(l.color).multiplyScalar(on * 2.2 * flick);
    }
    if (v.windowMesh) v.windowMesh.material.color.setRGB(1, 0.7, 0.38).multiplyScalar(0.05 + level * 3.0);
  }
}
