import * as THREE from 'three';
import { hazeMaterial } from './glsl.js';
import { paint, merge } from './props.js';
import { smallBoat, horizonShip } from './vessels.js';

// Life on the water: gulls following the wake, dolphins at the bow now and then, ships passing on the horizon,
// small boats working nearby.

// A gull seen from any side, above included: short white body, long narrow wings bent back at the wrist,
// grey above with black tips and a white trailing edge, a short fan tail. (The first version, straight
// wings at right angles to a long body, read as a plus sign from the top-down drone.)
function poly(pts, colorAt) {
  const v = [], c = [];
  for (let i = 1; i < pts.length - 1; i++) for (const p of [pts[0], pts[i], pts[i + 1]]) { v.push(...p); c.push(...colorAt(p)); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3)); g.computeVertexNormals();
  return g;
}
function gullParts() {
  const body = new THREE.SphereGeometry(0.13, 10, 8); body.scale(1, 0.95, 2.2);
  const head = new THREE.SphereGeometry(0.095, 8, 6).translate(0, 0.05, 0.33);
  const beak = new THREE.ConeGeometry(0.022, 0.11, 4).rotateX(Math.PI / 2).translate(0, 0.04, 0.46);
  const white = [0.93, 0.93, 0.91], grey = [0.56, 0.59, 0.63], black = [0.06, 0.06, 0.07];
  const tail = poly([[0, 0.01, -0.22], [0.09, 0, -0.27], [0.07, 0, -0.42], [0, 0, -0.45], [-0.07, 0, -0.42], [-0.09, 0, -0.27]], () => white);
  const bodyG = merge([paint(body, 0xf0f0ec), paint(head, 0xf4f4f0), paint(beak, 0xe0b030), tail]); bodyG.computeVertexNormals();
  const flip = (pts, s) => (s > 0 ? pts : pts.map(([x, y, z]) => [-x, y, z]).reverse());
  // inner wing: root to wrist, leading edge slightly forward, white trailing edge
  const inner = (s) => poly(flip([[0, 0, 0.09], [0.42, 0.01, 0.15], [0.42, 0, -0.05], [0, 0, -0.14]], s),
    ([, , z]) => (z < -0.08 ? white : grey));
  // outer wing: swept back to a narrow tip, black from mid-span out
  const outer = (s) => poly(flip([[0, 0, 0.15], [0.3, 0, 0.04], [0.56, 0, -0.3], [0.24, 0, -0.15], [0, 0, -0.05]], s),
    ([x]) => (Math.abs(x) > 0.28 ? black : grey));
  return { bodyG, wingL: inner(1), wingR: inner(-1), outL: outer(1), outR: outer(-1) };
}

function dolphinGeometry() {
  const prof = []; const N = 18;
  for (let i = 0; i <= N; i++) { const t = i / N; const r = 0.36 * Math.pow(Math.sin(Math.PI * Math.pow(t, 0.75)), 0.9) + 0.02; prof.push(new THREE.Vector2(r, t * 2.4 - 1.2)); }
  const body = new THREE.LatheGeometry(prof, 14); body.rotateX(Math.PI / 2); body.scale(1, 0.9, 1);
  // colour: dark back, pale belly
  const p = body.attributes.position; const c = [];
  for (let i = 0; i < p.count; i++) { const y = p.getY(i); const k = y > -0.05 ? 0.26 : 0.62; c.push(k * 0.95, k, k * 1.08); }
  body.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
  const fin = new THREE.BufferGeometry(); fin.setAttribute('position', new THREE.Float32BufferAttribute([0, 0.28, 0.2, 0, 0.28, -0.25, 0, 0.62, -0.35], 3));
  const fl = new THREE.BufferGeometry(); fl.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, -1.15, 0.42, 0, -1.4, 0, 0, -1.25, 0, 0, -1.15, -0.42, 0, -1.4, 0, 0, -1.25], 3));
  const beak = new THREE.ConeGeometry(0.07, 0.3, 6).rotateX(Math.PI / 2).translate(0, -0.03, 1.32);
  const g = merge([body, paint(fin, 0x3a4048), paint(fl, 0x3a4048), paint(beak, 0x4a5058)]); g.computeVertexNormals();
  return g;
}

export class Life {
  constructor(U, scene, waves) {
    this.U = U; this.scene = scene; this.waves = waves;
    this.mat = hazeMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, side: THREE.DoubleSide }), U);
    this.dmat = hazeMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.3 }), U);
    const gp = gullParts();
    this.birds = [];
    for (let i = 0; i < 6; i++) {
      const g = new THREE.Group(); const body = new THREE.Mesh(gp.bodyG, this.mat); g.add(body);
      const wl = new THREE.Group(), wr = new THREE.Group(); g.add(wl, wr);
      wl.add(new THREE.Mesh(gp.wingL, this.mat)); wr.add(new THREE.Mesh(gp.wingR, this.mat));
      const ol = new THREE.Group(), or = new THREE.Group(); ol.position.x = 0.42; or.position.x = -0.42; wl.add(ol); wr.add(or);
      ol.add(new THREE.Mesh(gp.outL, this.mat)); or.add(new THREE.Mesh(gp.outR, this.mat));
      g.scale.setScalar(0.8); scene.add(g);
      this.birds.push({ g, wl, wr, ol, or, ph: Math.random() * 100, flap: 0, seed: Math.random() * 100, pos: new THREE.Vector3(), vel: new THREE.Vector3(), alive: 1 });
    }
    const dg = dolphinGeometry();
    this.dolphins = []; for (let i = 0; i < 5; i++) { const m = new THREE.Mesh(dg, this.dmat); m.visible = false; scene.add(m); this.dolphins.push({ m, on: false }); }
    this.podTimer = 25 + Math.random() * 30; this.podT = -1;
    this.ships = []; this.boats = [];
  }
  setLocation(locKey, land) {
    for (const s of this.ships) this.scene.remove(s.obj);
    for (const b of this.boats) this.scene.remove(b.obj);
    this.ships = []; this.boats = []; this.locKey = locKey; this.land = land;
    const nShips = locKey === 'fjord' ? 1 : 4;
    for (let i = 0; i < nShips; i++) {
      const kind = locKey === 'fjord' ? 'ferry' : ['cargo', 'tanker', 'cargo', 'ferry'][i % 4];
      const obj = horizonShip(this.U, kind); this.scene.add(obj);
      this.ships.push({ obj, kind, x: 0, z: 0, h: 0, speed: 0, need: true });
    }
    const nBoats = { india: 6, med: 3, tropical: 3, atlantic: 2, fjord: 1 }[locKey];
    for (let i = 0; i < nBoats; i++) {
      const obj = smallBoat(this.U, locKey); this.scene.add(obj);
      this.boats.push({ obj, x: 0, z: 0, h: Math.random() * 6.28, speed: 0, need: true, ph: Math.random() * 10 });
    }
    for (const d of this.dolphins) { d.m.visible = false; } this.podT = -1;
  }
  spawnShip(s, vx, vz, heading, near = false) {
    for (let t = 0; t < 30; t++) {
      const a = heading + (Math.random() - 0.5) * 2.6, d = near ? 2500 + Math.random() * 2500 : 5000 + Math.random() * 6000;
      const x = vx + Math.sin(a) * d, z = vz + Math.cos(a) * d;
      if (this.land.heightAt(x, z) > -15) continue;
      s.x = x; s.z = z; s.h = (this.locKey === 'fjord' ? heading + Math.PI : a + Math.PI / 2 + (Math.random() < 0.5 ? Math.PI : 0) + (Math.random() - 0.5) * 0.6); s.speed = s.kind === 'ferry' ? 7 : 4 + Math.random() * 4; s.need = false; return;
    }
  }
  spawnBoat(b, vx, vz, heading, first) {
    for (let t = 0; t < 30; t++) {
      const a = heading + (Math.random() - 0.5) * (first ? 2.2 : 1.6), d = (first ? 250 : 900) + Math.random() * 1400;
      const x = vx + Math.sin(a) * d, z = vz + Math.cos(a) * d;
      if (this.land.heightAt(x, z) > -4) continue;
      b.x = x; b.z = z; b.h = Math.random() * 6.28; b.speed = Math.random() < 0.5 ? 0 : 1 + Math.random() * 2; b.need = false; return;
    }
  }
  update(dt, t, vessel, origin, lamps, spray, camPos) {
    const vx = vessel.x, vz = vessel.z, ox = origin.x, oz = origin.z, W = this.waves;
    // ships on the horizon
    for (const s of this.ships) {
      if (s.need || Math.hypot(s.x - vx, s.z - vz) > 15000) this.spawnShip(s, vx, vz, vessel.psi, s.need && this.ships.indexOf(s) === 0);
      s.x += Math.sin(s.h) * s.speed * dt; s.z += Math.cos(s.h) * s.speed * dt;
      if (this.land.heightAt(s.x + Math.sin(s.h) * 300, s.z + Math.cos(s.h) * 300) > -10) s.h += dt * 0.05;
      s.obj.position.set(s.x - ox, W.height(s.x - ox, s.z - oz) * 0.3 - 0.5, s.z - oz); s.obj.rotation.y = s.h;
      const l = s.obj.userData.light; l.visible = lamps > 0.15; l.material.color.setRGB(1, 0.92, 0.8).multiplyScalar(lamps * 1.5);
    }
    // small boats nearby
    for (const b of this.boats) {
      if (b.need || Math.hypot(b.x - vx, b.z - vz) > 3200) this.spawnBoat(b, vx, vz, vessel.psi, b.need);
      b.x += Math.sin(b.h) * b.speed * dt; b.z += Math.cos(b.h) * b.speed * dt; b.h += Math.sin(t * 0.05 + b.ph) * 0.002;
      if (this.land.heightAt(b.x + Math.sin(b.h) * 40, b.z + Math.cos(b.h) * 40) > -3) b.h += dt * 0.4;
      const lx = b.x - ox, lz = b.z - oz, L = b.obj.userData.L;
      const h = W.height(lx, lz), hf = W.height(lx + Math.sin(b.h) * L * 0.4, lz + Math.cos(b.h) * L * 0.4), hs = W.height(lx + Math.cos(b.h) * 1.2, lz - Math.sin(b.h) * 1.2);
      b.obj.position.set(lx, h - 0.08, lz); b.obj.rotation.order = 'YXZ'; b.obj.rotation.set(-(hf - h) / (L * 0.4), b.h, (hs - h) * 0.5);
    }
    // gulls: wheel behind and above the stern, gliding with an occasional burst of flaps; gone at night
    const c = vessel.cfg, f = vessel.fwd();
    const scale = Math.min(4, Math.max(1, c.L / 15));
    const birdAlive = 1 - THREE.MathUtils.smoothstep(lamps, 0.5, 0.9);
    for (const b of this.birds) {
      const s = b.seed;
      const back = c.L * 0.5 + 12 * scale + 18 * scale * (0.5 + 0.5 * Math.sin(t * 0.07 + s));
      const side = Math.sin(t * 0.11 + s * 1.7) * (8 + c.B) * scale * 0.8;
      const up = (c.free ?? 1) + 9 + 12 * scale * (0.5 + 0.5 * Math.sin(t * 0.09 + s * 2.3)) + (b.g.userData.dive || 0);
      const tx = vx - f.x * back + f.z * side, tz = vz - f.z * back - f.x * side;
      const target = new THREE.Vector3(tx - ox, up, tz - oz);
      if (!b.init) { b.pos.copy(target).add(new THREE.Vector3((Math.random() - 0.5) * 40, 0, (Math.random() - 0.5) * 40)); b.vel.set(f.x * vessel.u, 0, f.z * vessel.u); b.init = true; }
      const acc = target.clone().sub(b.pos).multiplyScalar(0.25).add(new THREE.Vector3(f.x * vessel.u, 0, f.z * vessel.u).sub(b.vel).multiplyScalar(0.6));
      acc.y += Math.sin(t * 0.7 + s) * 0.6;
      b.vel.addScaledVector(acc, dt);
      const sp = b.vel.length(); const minS = 7; if (sp < minS) b.vel.multiplyScalar(minS / Math.max(sp, 0.01));
      b.pos.addScaledVector(b.vel, dt);
      b.g.position.copy(b.pos);
      const yaw = Math.atan2(b.vel.x, b.vel.z);
      const turn = THREE.MathUtils.clamp((yaw - (b.lastYaw ?? yaw)) / Math.max(dt, 1e-3), -2, 2); b.lastYaw = yaw;
      b.bank = THREE.MathUtils.lerp(b.bank ?? 0, -turn * 0.35, dt * 2);
      b.g.rotation.order = 'YXZ'; b.g.rotation.set(-b.vel.y * 0.05, yaw, b.bank);
      // flapping: mostly gliding, bursts when climbing
      b.flapT = (b.flapT ?? 0) - dt;
      if (b.flapT < -4 - (s % 3)) b.flapT = 1.2 + (s % 1.5);
      const flapping = b.flapT > 0 || acc.y > 2.5;
      b.ph += dt * (flapping ? 11 : 0);
      const wa = flapping ? Math.sin(b.ph) * 0.55 + 0.1 : 0.16 + Math.sin(t * 1.3 + s) * 0.04;
      b.wl.rotation.z = wa; b.wr.rotation.z = -wa; b.ol.rotation.z = flapping ? Math.sin(b.ph - 0.8) * 0.35 - 0.2 : -0.3; b.or.rotation.z = -b.ol.rotation.z;
      b.g.visible = !this.hideBirds && birdAlive > 0.05 && b.pos.distanceTo(camPos) > 9; b.g.scale.setScalar(0.8 * Math.max(0.01, birdAlive));
    }
    // dolphins riding the bow wave now and then
    if (this.podT < 0) {
      this.podTimer -= dt;
      if (this.podTimer < 0 && vessel.u > 2 && lamps < 0.6) { this.podT = 0; this.podN = 3 + Math.floor(Math.random() * 3); this.podTimer = 50 + Math.random() * 70; this.podSide = Math.random() < 0.5 ? 1 : -1;
        this.dolphins.forEach((d, i) => { d.off = (c.B * 0.5 + 3 + i * 2.2 + Math.random() * 2) * (i % 2 ? 1 : -1) * (i < 2 ? 1 : 1); d.ahead = c.L * 0.5 - 2 + Math.random() * 14; d.ph = Math.random() * 3; d.period = 2.2 + Math.random() * 0.8; d.prevY = -2; }); }
    } else {
      this.podT += dt;
      const dur = 22, fade = Math.min(1, this.podT / 3, (dur - this.podT) / 3);
      if (this.podT > dur) { this.podT = -1; for (const d of this.dolphins) d.m.visible = false; }
      else this.dolphins.forEach((d, i) => {
        if (i >= this.podN) { d.m.visible = false; return; }
        const along = d.ahead + Math.sin(t * 0.4 + i) * 4 - (1 - fade) * 30;
        const side = d.off + Math.sin(t * 0.3 + i * 2) * 1.5;
        const wx = vx + f.x * along + f.z * side * -1, wz = vz + f.z * along - f.x * side * -1;
        const lx = wx - ox, lz = wz - oz;
        const ph = ((t + d.ph) % d.period) / d.period; // 0..1: jump in the first 35%
        let y, pitch;
        if (ph < 0.38) { const q = ph / 0.38; y = -0.6 + Math.sin(q * Math.PI) * 1.6; pitch = Math.cos(q * Math.PI) * 0.75; }
        else { const q = (ph - 0.38) / 0.62; y = -0.6 - Math.sin(q * Math.PI) * 1.0; pitch = -Math.cos(q * Math.PI) * 0.25; }
        const wh = W.height(lx, lz);
        d.m.visible = !this.hideDolphins; d.m.position.set(lx, wh + y, lz); d.m.rotation.order = 'YXZ'; d.m.rotation.set(-pitch, vessel.psi, Math.sin(t + i) * 0.1); d.m.scale.setScalar(1.05);
        const crossing = (d.prevY < 0) !== (y < 0); d.prevY = y;
        if (crossing && spray) spray.emit(lx, wh, lz, f.x * vessel.u * 0.8, 2.5, f.z * vessel.u * 0.8, 0.8, 24, 0.12, 0.9);
      });
    }
  }
}
