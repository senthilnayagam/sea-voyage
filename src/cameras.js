import * as THREE from 'three';

// Cinematic shots and the director. Every shot is a slow eased move from a start framing to an end framing,
// placed relative to the vessel, the sun and the land. Director mode (C) cuts between them every 6-10 s.

const ease = (t) => t * t * (3 - 2 * t);
const lerp = THREE.MathUtils.lerp;
export const SHOTS = ['chase', 'water', 'cliff', 'deck', 'top', 'headland'];
export const SHOT_LABELS = { chase: 'Drone chase', water: 'Water level', cliff: 'Cliff / lighthouse', deck: 'On deck', top: 'Top-down', headland: 'Into the sun' };

export class Director {
  constructor(camera, ctx) {
    this.cam = camera; this.ctx = ctx; // ctx: { vessel(), land, waves, tod, origin, spray, lens }
    this.mode = 'manual'; this.shot = 'chase'; this.t = 0; this.dur = 8; this.p = {};
    this.look = { yaw: 0, pitch: 0, zoom: 1 }; this.frozen = null;
    this.smoothPos = new THREE.Vector3(); this.smoothTgt = new THREE.Vector3(); this.first = true;
    this.history = [];
  }
  setMode(m) { this.mode = m; if (m === 'director') this.next(); }
  cut(name, opts = {}) {
    this.shot = name; this.t = 0; this.dur = opts.dur ?? 6 + Math.random() * 4; this.first = true;
    this.look.yaw = 0; this.look.pitch = 0; this.look.zoom = 1;
    const v = this.ctx.vessel(); const tod = this.ctx.tod.p;
    const r = () => Math.random();
    const sunAz = Math.atan2(tod.sunDir.x, tod.sunDir.z);
    const rel = (a) => Math.atan2(Math.sin(a - v.psi), Math.cos(a - v.psi));
    const p = { seed: r() * 100 };
    if (name === 'chase') {
      // off a quarter, on the side that keeps the low sun in front of the lens when possible
      const sunRel = rel(sunAz);
      const side = opts.side ?? (Math.abs(sunRel) < 2.4 ? Math.sign(sunRel || 1) * -1 : (r() < 0.5 ? -1 : 1));
      p.a0 = Math.PI + side * (0.35 + r() * 0.35); p.a1 = p.a0 + side * (0.25 + r() * 0.3) * (r() < 0.5 ? 1 : -1);
      p.d0 = 1 + r() * 0.25; p.d1 = p.d0 * (0.82 + r() * 0.3); p.h0 = 0.28 + r() * 0.12; p.h1 = p.h0 + (r() - 0.5) * 0.12;
      if (opts.hero) { p.a0 = Math.PI - 0.5 * Math.sign(sunRel || 1); p.a1 = p.a0 - 0.18 * Math.sign(sunRel || 1); p.d0 = 1.0; p.d1 = 0.9; p.h0 = 0.24; p.h1 = 0.22; }
    } else if (name === 'water') {
      const c = v.cfg; const run = Math.max(v.u, 2) * this.dur;
      p.side = opts.side ?? (r() < 0.5 ? -1 : 1);
      p.ahead = run * 0.55 + c.L * 0.15; p.lat = c.B * 0.5 + 3 + c.L * (c.L > 100 ? 0.3 : 0.12) + r() * 3;
      const fwd = v.fwd();
      p.x = v.x + fwd.x * p.ahead + fwd.z * p.side * p.lat; p.z = v.z + fwd.z * p.ahead - fwd.x * p.side * p.lat;
      if (this.ctx.land.heightAt(p.x, p.z) > -1) { p.side *= -1; p.x = v.x + fwd.x * p.ahead + fwd.z * p.side * p.lat; p.z = v.z + fwd.z * p.ahead - fwd.x * p.side * p.lat; }
      p.lensHit = false;
    } else if (name === 'cliff') {
      const lo = this.ctx.land.findLookout(v.x, v.z);
      if (lo) { p.x = lo.x; p.y = lo.y + 2; p.z = lo.z; p.ok = true; }
      else {
        const fwd = v.fwd(), s = r() < 0.5 ? -1 : 1, d = 3 * v.cfg.L + 150;
        p.x = v.x + fwd.z * s * d + fwd.x * d * 0.6; p.z = v.z - fwd.x * s * d + fwd.z * d * 0.6; p.y = 18 + v.cfg.L * 0.15; p.ok = false;
      }
      p.fov0 = 24 + r() * 6; p.fov1 = p.fov0 * 0.85;
    } else if (name === 'deck') {
      p.which = opts.which ?? (this.history.filter((h) => h === 'deck').length % 2 ? 'rail' : 'helm');
      p.yaw0 = (r() - 0.5) * 0.2; p.yaw1 = p.yaw0 + (r() - 0.5) * 0.25;
    } else if (name === 'top') {
      p.rot0 = r() * 6.28; p.rot1 = p.rot0 + (r() < 0.5 ? -1 : 1) * 0.3; p.h0 = 1; p.h1 = 1.15; p.back0 = 0.1; p.back1 = 0.45;
    } else if (name === 'headland') {
      const s = r() < 0.5 ? -1 : 1;
      p.side = s; p.lat0 = (0.05 + r() * 0.06) * s; p.lat1 = -p.lat0 * 0.5;
    }
    this.p = p;
    this.history.push(name); if (this.history.length > 8) this.history.shift();
  }
  next() {
    const recent = this.history.slice(-2);
    const opts = SHOTS.filter((s) => !recent.includes(s));
    const tod = this.ctx.tod.p;
    // weight the sun shots when the sun is low and up
    const w = opts.map((s) => (s === 'headland' && tod.sunEl > -2 && tod.sunEl < 14 ? 1.6 : s === 'chase' ? 1.4 : s === 'cliff' ? 1.1 : 1));
    let k = Math.random() * w.reduce((a, b) => a + b, 0), pick = opts[0];
    for (let i = 0; i < opts.length; i++) { k -= w[i]; if (k <= 0) { pick = opts[i]; break; } }
    this.cut(pick);
  }
  update(dt) {
    const v = this.ctx.vessel(), c = v.cfg, O = this.ctx.origin, W = this.ctx.waves, tod = this.ctx.tod.p;
    this.t += dt;
    if (this.mode === 'director' && this.t > this.dur) this.next();
    let u = this.frozen ?? Math.min(1, this.t / this.dur);
    if (this.mode !== 'director' && this.frozen == null) u = 0.5 + 0.5 * Math.sin((this.t / this.dur) * Math.PI - Math.PI / 2) * 0.999; // manual: ping-pong
    const e = ease(u);
    const P = this.p, cam = this.cam;
    const vl = new THREE.Vector3(v.x - O.x, v.heave, v.z - O.z);
    const fwd = v.fwd();
    const pos = new THREE.Vector3(), tgt = new THREE.Vector3(); let fov = 45, smooth = 0;
    const size = c.L + 6;
    if (this.shot === 'chase') {
      const a = v.psi + lerp(P.a0, P.a1, e), d = size * 1.7 * lerp(P.d0, P.d1, e) + 14, h = d * lerp(P.h0, P.h1, e);
      pos.set(vl.x + Math.sin(a) * d, h + c.free, vl.z + Math.cos(a) * d);
      tgt.set(vl.x + fwd.x * c.L * 0.35, c.free * 0.6 + c.L * 0.06, vl.z + fwd.z * c.L * 0.35);
      fov = 40; smooth = 3;
    } else if (this.shot === 'water') {
      const lx = P.x - O.x, lz = P.z - O.z;
      pos.set(lx, W.height(lx, lz) + 0.55 + c.L * 0.004, lz);
      const bow = v.toWorld(0, c.L * 0.3);
      tgt.set(bow.x - O.x, c.free * 0.8, bow.z - O.z);
      fov = 52; smooth = 0;
      const d = Math.hypot(bow.x - P.x, bow.z - P.z);
      if (!P.lensHit && d < c.B * 1.5 + 10 + c.L * 0.1 && v.u > 1.5) { P.lensHit = true; this.ctx.lens?.splash(0.6 + Math.min(1, v.u / 8)); }
      if (Math.random() < dt * 0.25) this.ctx.lens?.splash(0.25);
    } else if (this.shot === 'cliff') {
      pos.set(P.x - O.x, P.y, P.z - O.z);
      tgt.set(vl.x + fwd.x * c.L * 0.3, c.free * 0.5, vl.z + fwd.z * c.L * 0.3);
      const dist = pos.distanceTo(tgt);
      // frame the vessel small on a huge sea: field of view from distance, never tighter than a long lens
      fov = THREE.MathUtils.clamp(lerp(P.fov0, P.fov1, e) * Math.min(1, 900 / dist + 0.35), 10, 40);
      tgt.y -= dist * 0.04;
      smooth = 2;
    } else if (this.shot === 'deck') {
      const dc = v.v.deckCams[P.which] || v.v.deckCams.helm;
      const lee = (v.v.sails[0]?.side ?? 1) > 0 ? 1 : -1; const mx = dc.mirrorLee ? -lee : 1;
      pos.copy(dc.pos); pos.x *= mx; pos.applyMatrix4(v.v.root.matrixWorld);
      const lk = dc.look.clone(); lk.x *= mx; lk.x += lerp(P.yaw0, P.yaw1, e) * 10;
      tgt.copy(lk).applyMatrix4(v.v.root.matrixWorld);
      fov = P.which === 'rail' ? 58 : 62; smooth = 0;
    } else if (this.shot === 'top') {
      const H = (c.L * 2.6 + 55) * lerp(P.h0, P.h1, e);
      const back = c.L * lerp(P.back0, P.back1, e);
      pos.set(vl.x - fwd.x * back, H, vl.z - fwd.z * back);
      tgt.set(pos.x + 0.0001, 0, pos.z);
      fov = 42; smooth = 2;
      const rot = lerp(P.rot0, P.rot1, e) + v.psi;
      cam.up.set(Math.sin(rot), 0, Math.cos(rot));
    } else if (this.shot === 'headland') {
      // the vessel between camera and sun: silhouette and glitter
      const s = new THREE.Vector2(tod.specDir.x, tod.specDir.z).normalize();
      const D = size * 5 + 90;
      const lat = lerp(P.lat0, P.lat1, e) * D;
      pos.set(vl.x - s.x * D - s.y * lat, 3 + c.L * 0.06, vl.z - s.y * D + s.x * lat);
      fov = THREE.MathUtils.clamp(2 * Math.atan((size * 2.6) / D) * 57.3, 16, 34);
      // aim so the vessel sits low in frame with the sun above it on the same line
      const sunUp = Math.min(Math.max(tod.specDir.y, 0.0), Math.tan((fov * 0.35) * Math.PI / 180));
      tgt.set(vl.x, pos.y + (c.free * 0.6 - pos.y) + D * sunUp * 0.55, vl.z);
      smooth = 2;
    }
    if (this.shot !== 'top') cam.up.set(0, 1, 0);
    // never under the water or inside the land
    const ground = Math.max(W.height(pos.x, pos.z), this.ctx.land.heightAt(pos.x + O.x, pos.z + O.z));
    if (this.shot !== 'water' && this.shot !== 'deck') pos.y = Math.max(pos.y, ground + 1.2);
    // smoothing for drone shots (no jitter from pitch and roll)
    if (this.first || !smooth) { this.smoothPos.copy(pos); this.smoothTgt.copy(tgt); this.first = false; }
    else { const k = 1 - Math.exp(-dt * smooth); this.smoothPos.lerp(pos, k); this.smoothTgt.lerp(tgt, k * 1.5); }
    cam.position.copy(this.smoothPos);
    // a breath of handheld drift on drone shots
    if (smooth) { const t = this.t + P.seed; cam.position.x += Math.sin(t * 0.37) * 0.15 * (size / 15); cam.position.y += Math.sin(t * 0.29) * 0.1 * (size / 15); }
    cam.lookAt(this.smoothTgt);
    // mouse look and zoom (manual)
    if (this.look.yaw || this.look.pitch) { cam.rotateOnWorldAxis(new THREE.Vector3(0, 1, 0), this.look.yaw); cam.rotateX(this.look.pitch); }
    cam.fov = fov / this.look.zoom; cam.updateProjectionMatrix();
  }
}
