// Sound, all synthesized with Web Audio: water rushing along the hull, waves slapping, wind (and rigging for
// sail), engines (diesel, V8, turbine), creaking wood, gulls, a distant ship's horn, a harbour bell.

export class Audio {
  constructor() { this.ctx = null; this.vol = 0.8; this.muted = false; }
  start() {
    if (this.ctx) { if (!this.muted) this.ctx.resume(); return; }
    const ctx = (this.ctx = new (window.AudioContext || window.webkitAudioContext)());
    this.master = ctx.createGain(); this.master.gain.value = this.muted ? 0 : this.vol;
    const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 3;
    this.master.connect(comp).connect(ctx.destination);
    // reverb from generated noise
    this.verb = ctx.createConvolver(); const len = ctx.sampleRate * 3.5, ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) { const d = ir.getChannelData(ch); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.6); }
    this.verb.buffer = ir; this.verbGain = ctx.createGain(); this.verbGain.gain.value = 0.5; this.verb.connect(this.verbGain).connect(this.master);
    // noise buffers
    const mk = (type) => { const b = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate), d = b.getChannelData(0); let l = 0, b0 = 0, b1 = 0, b2 = 0;
      for (let i = 0; i < d.length; i++) { const w = Math.random() * 2 - 1;
        if (type === 'brown') { l = (l + 0.02 * w) / 1.02; d[i] = l * 3.5; }
        else if (type === 'pink') { b0 = 0.99765 * b0 + w * 0.099046; b1 = 0.963 * b1 + w * 0.2965164; b2 = 0.57 * b2 + w * 1.0526913; d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.2; }
        else d[i] = w; } return b; };
    this.buf = { brown: mk('brown'), pink: mk('pink'), white: mk('white') };
    const loop = (type) => { const s = ctx.createBufferSource(); s.buffer = this.buf[type]; s.loop = true; s.loopStart = Math.random(); s.start(0, Math.random() * 3); return s; };
    const chain = (src, ...nodes) => { let n = src; for (const x of nodes) { n.connect(x); n = x; } return n; };
    const filt = (type, f, q = 0.7) => { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; return b; };
    const gain = (v) => { const g = ctx.createGain(); g.gain.value = v; return g; };
    // hull rush
    this.rushF = filt('lowpass', 600); this.rush = gain(0); chain(loop('brown'), this.rushF, this.rush, this.master);
    this.hiss = gain(0); this.hissF = filt('bandpass', 2400, 0.6); chain(loop('white'), this.hissF, this.hiss, this.master);
    // ocean ambience with swell rhythm
    this.sea = gain(0.12); const seaF = filt('lowpass', 480); chain(loop('pink'), seaF, this.sea, this.master);
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.11; const lg = gain(0.06); lfo.connect(lg).connect(this.sea.gain); lfo.start();
    // wind
    this.windF = filt('bandpass', 500, 0.5); this.wind = gain(0); chain(loop('pink'), this.windF, this.wind, this.master);
    const g2 = ctx.createOscillator(); g2.frequency.value = 0.07; const g2g = gain(220); g2.connect(g2g).connect(this.windF.frequency); g2.start();
    // rigging whistle
    this.rig = gain(0); const rf = filt('bandpass', 1250, 28); const rf2 = filt('bandpass', 1870, 30); const src = loop('white');
    src.connect(rf).connect(this.rig); src.connect(rf2).connect(this.rig); this.rig.connect(this.master);
    const rl = ctx.createOscillator(); rl.frequency.value = 0.19; const rlg = gain(140); rl.connect(rlg).connect(rf.frequency); rl.start();
    // engine bus
    this.engine = gain(0); this.engineF = filt('lowpass', 400, 1.2); this.engineF.connect(this.engine).connect(this.master);
    this.engNodes = [];
    this.nextGull = 3; this.nextHorn = 25 + Math.random() * 30; this.nextBell = 2; this.lastRollV = 0; this.creakCool = 0; this.slapT = 0;
    if (this.muted) ctx.suspend();
  }
  setVessel(cfg) {
    if (!this.ctx) { this.pendingVessel = cfg; return; }
    const ctx = this.ctx;
    for (const n of this.engNodes) { try { n.stop(); } catch (e) { /* */ } }
    this.engNodes = []; this.cfg = cfg;
    if (!cfg.engine) { this.engine.gain.value = 0; return; }
    const osc = (type, f, g) => { const o = ctx.createOscillator(); o.type = type; o.frequency.value = f; const gg = ctx.createGain(); gg.gain.value = g; o.connect(gg).connect(this.engineF); o.start(); this.engNodes.push(o); return o; };
    if (cfg.engine === 'diesel') {
      // slow chug: a low tone amplitude-modulated at the firing rate
      this.engMain = osc('sawtooth', 46, 0.5); this.engSub = osc('square', 23, 0.35);
      const am = ctx.createOscillator(); am.frequency.value = 7.5; const amg = ctx.createGain(); amg.gain.value = 0.55;
      am.connect(amg).connect(this.engine.gain); am.start(); this.engNodes.push(am); this.engAM = am;
      this.engineF.frequency.value = 260;
    } else if (cfg.engine === 'v8') {
      this.engMain = osc('sawtooth', 70, 0.45); this.engSub = osc('sawtooth', 35.4, 0.35); osc('square', 141, 0.08);
      const n = ctx.createBufferSource(); n.buffer = this.buf.brown; n.loop = true; const ng = ctx.createGain(); ng.gain.value = 0.5; n.connect(ng).connect(this.engineF); n.start(); this.engNodes.push(n);
      this.engineF.frequency.value = 700;
    } else {
      this.engMain = osc('sine', 38, 0.7); this.engSub = osc('sine', 76, 0.25); osc('triangle', 19, 0.4);
      const n = ctx.createBufferSource(); n.buffer = this.buf.brown; n.loop = true; const ng = ctx.createGain(); ng.gain.value = 0.9; n.connect(ng).connect(this.engineF); n.start(); this.engNodes.push(n);
      this.engineF.frequency.value = 180;
    }
  }
  envNoise(type, f, q, peak, attack, decay, dest = this.master, ftype = 'bandpass') {
    const ctx = this.ctx, t = ctx.currentTime;
    const s = ctx.createBufferSource(); s.buffer = this.buf[type]; const b = ctx.createBiquadFilter(); b.type = ftype; b.frequency.value = f; b.Q.value = q;
    const g = ctx.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + attack); g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
    s.connect(b).connect(g).connect(dest); s.start(t, Math.random() * 3); s.stop(t + attack + decay + 0.1);
  }
  slap(strength = 1, near = 1) { if (!this.ctx) return; this.envNoise('pink', 380 + Math.random() * 300, 0.9, 0.35 * strength * near, 0.01, 0.25 + Math.random() * 0.2); this.envNoise('brown', 160, 0.7, 0.4 * strength * near, 0.02, 0.5, this.master, 'lowpass'); }
  creak(amount) {
    const ctx = this.ctx, t = ctx.currentTime, dur = 0.35 + Math.random() * 0.6;
    const o = ctx.createOscillator(); o.type = 'sawtooth'; const f0 = 140 + Math.random() * 160; o.frequency.setValueAtTime(f0, t); o.frequency.linearRampToValueAtTime(f0 * (1.15 + Math.random() * 0.3), t + dur);
    const am = ctx.createOscillator(); am.frequency.value = 28 + Math.random() * 30; const amg = ctx.createGain(); amg.gain.value = 0.5;
    const b = ctx.createBiquadFilter(); b.type = 'bandpass'; b.frequency.value = f0 * 3; b.Q.value = 6;
    const g = ctx.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.06 * amount, t + 0.08); g.gain.linearRampToValueAtTime(0.0, t + dur);
    am.connect(amg).connect(g.gain);
    o.connect(b).connect(g).connect(this.master); o.start(t); am.start(t); o.stop(t + dur + 0.05); am.stop(t + dur + 0.05);
  }
  gull(dist = 30) {
    const ctx = this.ctx, t = ctx.currentTime; const n = 1 + Math.floor(Math.random() * 3); const vol = Math.min(0.09, 3 / dist);
    for (let k = 0; k < n; k++) {
      const t0 = t + k * (0.28 + Math.random() * 0.15), dur = 0.22 + Math.random() * 0.25;
      const o = ctx.createOscillator(); o.type = 'triangle'; const f = 1250 + Math.random() * 500;
      o.frequency.setValueAtTime(f * 0.8, t0); o.frequency.linearRampToValueAtTime(f * 1.15, t0 + dur * 0.25); o.frequency.exponentialRampToValueAtTime(f * 0.62, t0 + dur);
      const fm = ctx.createOscillator(); fm.frequency.value = 38; const fmg = ctx.createGain(); fmg.gain.value = 70; fm.connect(fmg).connect(o.frequency);
      const b = ctx.createBiquadFilter(); b.type = 'bandpass'; b.frequency.value = 1800; b.Q.value = 1.2;
      const g = ctx.createGain(); g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(vol, t0 + 0.03); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      o.connect(b).connect(g); g.connect(this.master); g.connect(this.verb);
      o.start(t0); fm.start(t0); o.stop(t0 + dur + 0.05); fm.stop(t0 + dur + 0.05);
    }
  }
  horn() {
    if (!this.ctx) return; const ctx = this.ctx, t = ctx.currentTime, dur = 2.6 + Math.random();
    const out = ctx.createGain(); out.gain.setValueAtTime(0, t); out.gain.linearRampToValueAtTime(0.16, t + 0.35); out.gain.setValueAtTime(0.16, t + dur); out.gain.linearRampToValueAtTime(0, t + dur + 0.8);
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 520; lp.connect(out);
    for (const f of [108, 109.6, 216.5, 324]) { const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; const g = ctx.createGain(); g.gain.value = f > 200 ? 0.25 : 0.5; o.connect(g).connect(lp); o.start(t); o.stop(t + dur + 1); }
    out.connect(this.verb); const dry = ctx.createGain(); dry.gain.value = 0.35; out.connect(dry).connect(this.master);
  }
  bell(vol) {
    const ctx = this.ctx, t = ctx.currentTime; const f = 520 + Math.random() * 10;
    for (const [m, a, d] of [[1, 1, 3.5], [2.0, 0.5, 2.5], [2.76, 0.35, 1.8], [5.4, 0.15, 0.9], [0.5, 0.3, 4]]) {
      const o = ctx.createOscillator(); o.frequency.value = f * m; const g = ctx.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol * a * 0.1, t + 0.005); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
      o.connect(g); g.connect(this.verb); g.connect(this.master); o.start(t); o.stop(t + d + 0.1);
    }
  }
  // Muted: fade out, then suspend the whole audio graph so it costs nothing; unmuting resumes it.
  setMuted(m) {
    this.muted = m;
    if (!this.ctx) return;
    if (m) { this.master.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05); clearTimeout(this._sus); this._sus = setTimeout(() => { if (this.muted) this.ctx.suspend(); }, 300); }
    else { clearTimeout(this._sus); this.ctx.resume(); this.master.gain.setTargetAtTime(this.vol, this.ctx.currentTime, 0.1); }
  }
  // s: { speed, maxSpeed, throttle, wind, rollV, shot, camH, night, birds, bellDist, slam }
  update(dt, s) {
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx, now = ctx.currentTime, k = 0.25;
    const cfg = this.cfg || {};
    const sf = Math.min(1, s.speed / Math.max(cfg.maxSpeed || 5, 1));
    const near = s.shot === 'water' ? 1.5 : s.shot === 'deck' ? 1.2 : s.shot === 'top' || s.shot === 'chase' ? 0.55 : 0.25;
    const far = s.shot === 'cliff' || s.shot === 'headland' ? 0.35 : 1;
    this.rush.gain.setTargetAtTime((0.05 + 0.35 * sf) * near * far, now, k);
    this.rushF.frequency.setTargetAtTime(350 + 1300 * sf, now, k);
    this.hiss.gain.setTargetAtTime(0.03 * sf * near * far * (cfg.planing ? 2.5 : 1), now, k);
    this.sea.gain.setTargetAtTime((s.shot === 'water' ? 0.22 : 0.12) * (0.6 + 0.08 * s.wind), now, 0.6);
    const windLvl = Math.min(0.5, 0.025 * s.wind + 0.02 * s.speed) * (s.camH > 30 ? 1.4 : 1);
    this.wind.gain.setTargetAtTime(windLvl * 0.6, now, 0.5);
    this.windF.frequency.setTargetAtTime(300 + s.wind * 40, now, 0.5);
    this.rig.gain.setTargetAtTime(cfg.sail ? Math.min(0.03, s.wind * 0.003) * (s.shot === 'deck' ? 1.6 : 0.6) : 0, now, 0.5);
    if (cfg.engine) {
      const th = s.throttle;
      const base = cfg.engine === 'diesel' ? 46 : cfg.engine === 'v8' ? 55 : 38;
      const rpm = base * (0.75 + 0.7 * th);
      this.engMain.frequency.setTargetAtTime(rpm, now, 0.3); this.engSub.frequency.setTargetAtTime(rpm * 0.5, now, 0.3);
      if (this.engAM) this.engAM.frequency.setTargetAtTime(6 + 5 * th, now, 0.3);
      if (cfg.engine === 'v8') this.engineF.frequency.setTargetAtTime(500 + 1600 * th, now, 0.3);
      const ev = cfg.engine === 'turbine' ? 0.22 : cfg.engine === 'v8' ? 0.16 : 0.2;
      this.engine.gain.setTargetAtTime(ev * (0.4 + 0.6 * th) * (s.shot === 'deck' ? 1.4 : s.shot === 'water' ? 0.8 : 0.5) * far, now, 0.3);
    }
    // events
    if (s.slam) this.slap(Math.min(1.6, s.slam), near);
    this.slapT -= dt; if (this.slapT < 0) { this.slapT = 0.6 + Math.random() * 2.4 / (0.5 + s.wind * 0.1); this.slap(0.25 + Math.random() * 0.3, near * 0.7); }
    if (cfg.creak) { this.creakCool -= dt; if (Math.sign(s.rollV) !== Math.sign(this.lastRollV) && this.creakCool < 0 && Math.random() < 0.6) { this.creak(cfg.creak * (s.shot === 'deck' ? 1.4 : 0.5)); this.creakCool = 0.8; } this.lastRollV = s.rollV; }
    this.nextGull -= dt; if (this.nextGull < 0) { this.nextGull = 4 + Math.random() * 9; if (s.birds) this.gull(s.shot === 'top' || s.shot === 'chase' ? 20 : 45); }
    this.nextHorn -= dt; if (this.nextHorn < 0) { this.nextHorn = 70 + Math.random() * 80; this.horn(); }
    this.nextBell -= dt; if (this.nextBell < 0) { this.nextBell = 2.5 + Math.random() * 4; if (s.bellDist < 1200) this.bell(Math.min(1, 160 / Math.max(s.bellDist, 60))); }
  }
}
