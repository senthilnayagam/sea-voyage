import * as THREE from 'three';

// Time of day and weather. One clock drives every value that depends on the hour, so sun, sky, haze, fill,
// exposure and lamps always agree. The cycle starts at evening golden hour and runs through sunset, dusk and a
// moonlit night, then dawn, a morning golden hour and a short day, back to the evening.

const C = (h) => new THREE.Color(h);
// Keys by sun elevation (degrees). Morning and evening share them.
const EL_KEYS = [
  { el: -20, zenith: C(0x03060e), horizon: C(0x0b1322), glow: C(0x000000), sun: C(0x000000), sunI: 0, cloudDark: C(0x0a0f1a), cloudLit: C(0x2b3850), exposure: 2.6, hemiSky: C(0x1a2a48), hemiGround: C(0x05080d), hemiI: 0.5, lamps: 1, stars: 1 },
  { el: -11, zenith: C(0x081030), horizon: C(0x223050), glow: C(0x161830), sun: C(0x000000), sunI: 0, cloudDark: C(0x151a2c), cloudLit: C(0x37405e), exposure: 2.1, hemiSky: C(0x2a3a64), hemiGround: C(0x0a0c14), hemiI: 0.55, lamps: 1, stars: 0.7 },
  { el: -6.5, zenith: C(0x172352), horizon: C(0x6b5a7c), glow: C(0x6a3e58), sun: C(0x000000), sunI: 0, cloudDark: C(0x2a2840), cloudLit: C(0x7a5470), exposure: 1.55, hemiSky: C(0x4a5a8a), hemiGround: C(0x1a1520), hemiI: 0.65, lamps: 0.9, stars: 0.15 },
  { el: -2.5, zenith: C(0x26336a), horizon: C(0xc06a50), glow: C(0xc04a30), sun: C(0xff5a20), sunI: 0.0, cloudDark: C(0x3a2a40), cloudLit: C(0xe0705a), exposure: 1.2, hemiSky: C(0x6a6c98), hemiGround: C(0x2a1e1e), hemiI: 0.7, lamps: 0.55, stars: 0 },
  { el: 0.5, zenith: C(0x2f4578), horizon: C(0xee8846), glow: C(0xff6a20), sun: C(0xff7430), sunI: 1.4, cloudDark: C(0x4a3646), cloudLit: C(0xff8448), exposure: 0.95, hemiSky: C(0x8088b0), hemiGround: C(0x3a2a22), hemiI: 0.6, lamps: 0.2, stars: 0 },
  { el: 4, zenith: C(0x3e4682), horizon: C(0xf08a48), glow: C(0xff7428), sun: C(0xffa25a), sunI: 2.6, cloudDark: C(0x5c4a58), cloudLit: C(0xffb070), exposure: 0.8, hemiSky: C(0x90a4c8), hemiGround: C(0x4a3a2c), hemiI: 0.55, lamps: 0, stars: 0 },
  { el: 9, zenith: C(0x46508e), horizon: C(0xf09a58), glow: C(0xff8c40), sun: C(0xffc48a), sunI: 3.1, cloudDark: C(0x403a4e), cloudLit: C(0xffa860), exposure: 0.74, hemiSky: C(0xa0b8dc), hemiGround: C(0x5a4636), hemiI: 0.5, lamps: 0, stars: 0 },
  { el: 20, zenith: C(0x3e6cb0), horizon: C(0xe6c8a2), glow: C(0xffc890), sun: C(0xffe2c0), sunI: 3.3, cloudDark: C(0x8a90a0), cloudLit: C(0xfff0dc), exposure: 0.6, hemiSky: C(0xa8c4e8), hemiGround: C(0x5a5448), hemiI: 0.55, lamps: 0, stars: 0 },
  { el: 40, zenith: C(0x3a6cb8), horizon: C(0xc4d8ec), glow: C(0xfff0dc), sun: C(0xfff4e6), sunI: 3.4, cloudDark: C(0x9aa4b4), cloudLit: C(0xffffff), exposure: 0.55, hemiSky: C(0xa8c8f0), hemiGround: C(0x5a5a50), hemiI: 0.6, lamps: 0, stars: 0 },
];

// Timeline: seconds -> sun angle along its arc (phi). phi in (0, pi) is daytime; pi is sunset in the west.
const PI = Math.PI;
const T_KEYS = [
  [0, PI - 0.27], [150, PI - 0.17], [260, PI], [350, PI + 0.12], [420, PI + 0.26], [480, PI + 0.55],
  [660, 2 * PI - 0.55], [720, 2 * PI - 0.22], [780, 2 * PI + 0.02], [880, 2 * PI + 0.2], [980, 2 * PI + 0.36],
  [1080, 2 * PI + PI / 2], [1180, 3 * PI - 0.36], [1240, 3 * PI - 0.27],
];
export const CYCLE = 1240;
export const TIME_MARKS = { golden: 0, sunset: 225, dusk: 340, night: 520, dawn: 740, morning: 870, day: 1080 };

function phiAt(t) {
  t = ((t % CYCLE) + CYCLE) % CYCLE;
  for (let i = 0; i < T_KEYS.length - 1; i++) {
    const [t0, p0] = T_KEYS[i], [t1, p1] = T_KEYS[i + 1];
    if (t <= t1) { const u = (t - t0) / (t1 - t0); const s = u * u * (3 - 2 * u); return p0 + (p1 - p0) * (0.5 * u + 0.5 * s); }
  }
  return T_KEYS[0][1];
}
// Sun arc: rises at +x (east), noon toward +z (south) at 38 degrees, sets at -x (west).
export function sunDirAt(phi, out = new THREE.Vector3()) {
  return out.set(Math.cos(phi), Math.sin(phi) * 0.62, Math.sin(phi) * 0.785).normalize();
}

const lerpKey = (el) => {
  let a = EL_KEYS[0], b = EL_KEYS[EL_KEYS.length - 1];
  if (el <= a.el) return { a, b: a, u: 0 };
  if (el >= b.el) return { a: b, b, u: 0 };
  for (let i = 0; i < EL_KEYS.length - 1; i++) if (el <= EL_KEYS[i + 1].el) { a = EL_KEYS[i]; b = EL_KEYS[i + 1]; break; }
  return { a, b, u: (el - a.el) / (b.el - a.el) };
};

const WEATHERS = ['calm', 'breeze', 'squall'];

export class TimeOfDay {
  constructor() {
    this.t = 18; this.speed = 1;
    this.p = {
      sunDir: new THREE.Vector3(), moonDir: new THREE.Vector3(), sunEl: 0,
      zenith: new THREE.Color(), horizon: new THREE.Color(), glow: new THREE.Color(), sun: new THREE.Color(),
      cloudDark: new THREE.Color(), cloudLit: new THREE.Color(), hemiSky: new THREE.Color(), hemiGround: new THREE.Color(),
      sunI: 0, hemiI: 0, exposure: 1, lamps: 0, stars: 0, night: 0,
      specDir: new THREE.Vector3(), specColor: new THREE.Color(),
      wind: 4, squall: 0, rays: 0, cloudAdd: 0, whitecaps: 0, haze: 1,
    };
    this.loc = null;
    this.weather = { cur: 'calm', next: 'calm', blend: 1, hold: 120, wind: 4, squall: 0, rays: 0.3, cloudAdd: 0 };
    this.squallAz = -0.6;
  }
  setLocation(loc, first = false) {
    this.loc = loc;
    const r = Math.random();
    const w = first ? 'calm' : (r < loc.calmChance ? 'calm' : r < loc.calmChance + loc.squallChance ? 'squall' : 'breeze');
    this.weather.cur = this.weather.next = w; this.weather.blend = 1; this.weather.hold = 90 + Math.random() * 90;
    const tgt = this.weatherTarget(w, first);
    Object.assign(this.weather, tgt);
  }
  weatherTarget(w, first) {
    const loc = this.loc;
    if (w === 'calm') return { wind: loc.wind[0] + (first ? (loc.wind[1] - loc.wind[0]) * 0.35 : 0), squall: 0, rays: 0.55, cloudAdd: 0 };
    if (w === 'breeze') return { wind: loc.wind[1], squall: 0, rays: 0.25, cloudAdd: 0.08 };
    return { wind: (loc.wind[0] + loc.wind[1]) * 0.6, squall: 1, rays: 1, cloudAdd: 0.18 };
  }
  setWeather(w) {
    const W = this.weather; W.cur = W.next = w; W.hold = 120;
    W.from = { wind: W.wind, squall: W.squall, rays: W.rays, cloudAdd: W.cloudAdd };
    W.to = this.weatherTarget(w); W.blend = 0;
    if (w === 'squall') this.squallAz = (Math.random() - 0.5) * 2.2;
  }
  jumpTo(name) { if (name in TIME_MARKS) this.t = TIME_MARKS[name]; }
  update(dt) {
    this.t += dt * this.speed;
    const W = this.weather;
    if (W.blend < 1 && W.to) {
      W.blend = Math.min(1, W.blend + dt / 45);
      const s = W.blend * W.blend * (3 - 2 * W.blend);
      for (const k of ['wind', 'squall', 'rays', 'cloudAdd']) W[k] = W.from[k] + (W.to[k] - W.from[k]) * s;
    } else {
      W.hold -= dt;
      if (W.hold < 0) {
        const opts = WEATHERS.filter((x) => x !== W.cur && !(x === 'squall' && Math.random() > this.loc.squallChance * 1.6));
        this.setWeather(opts[Math.floor(Math.random() * opts.length)] || 'calm');
      }
    }
    this.compute();
  }
  compute() {
    const p = this.p, loc = this.loc;
    const phi = phiAt(this.t);
    sunDirAt(phi, p.sunDir);
    if (this.azOffset) p.sunDir.applyAxisAngle(new THREE.Vector3(0, 1, 0), this.azOffset);
    p.sunEl = Math.asin(p.sunDir.y) * 180 / PI;
    // moon: high in the south-east sky through the night
    sunDirAt(phi - PI + 0.55, p.moonDir); p.moonDir.y = Math.abs(p.moonDir.y) * 0.8 + 0.25; p.moonDir.x *= -1; p.moonDir.normalize();
    const { a, b, u } = lerpKey(p.sunEl);
    for (const k of ['zenith', 'horizon', 'glow', 'sun', 'cloudDark', 'cloudLit', 'hemiSky', 'hemiGround']) p[k].copy(a[k]).lerp(b[k], u);
    for (const k of ['sunI', 'exposure', 'hemiI', 'lamps', 'stars']) p[k] = a[k] + (b[k] - a[k]) * u;
    p.night = THREE.MathUtils.smoothstep(-p.sunEl, 6, 14);
    if (loc) {
      p.sun.multiply(new THREE.Color(loc.sunTint)); p.zenith.multiply(new THREE.Color(loc.skyTint)); p.horizon.multiply(new THREE.Color(loc.skyTint));
    }
    // weather: overcast squall cools and dims the light a little
    const W = this.weather;
    p.wind = W.wind; p.squall = W.squall; p.rays = W.rays * THREE.MathUtils.smoothstep(p.sunEl, -1.5, 3) * (1 - THREE.MathUtils.smoothstep(p.sunEl, 18, 30));
    p.cloudAdd = W.cloudAdd;
    p.whitecaps = THREE.MathUtils.smoothstep(W.wind, 5.5, 11);
    p.sunI *= 1 - 0.25 * W.squall;
    // specular light on the water: the sun, or the moon at night
    if (p.sunEl > -1.5) { p.specDir.copy(p.sunDir); p.specDir.y = Math.max(p.specDir.y, 0.004); p.specColor.copy(p.sun).multiplyScalar(Math.max(p.sunI, 0.0) * 3.4); p.specColor.g *= 0.9; p.specColor.b *= 0.75; }
    else { p.specDir.copy(p.moonDir); p.specColor.setRGB(0.6, 0.66, 0.78).multiplyScalar(0.9 * p.night); }
  }
}
