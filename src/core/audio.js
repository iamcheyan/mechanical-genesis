/**
 * AUDIO — a fully synthesised score, rendered offline with the Web Audio API
 * and played back through a buffer source so it stays locked to the film's
 * transport (play / pause / scrub / loop all stay in sync).
 *
 * No audio files: everything is generated at load time.
 */

const SR = 44100;

/* ------------------------- tiny DSP helpers ------------------------- */
function env(adsr, t, dur) {
  const { a = 0.02, d = 0.2, s = 0.6, r = 0.6, hold = 0 } = adsr;
  if (t < 0) return 0;
  if (t < a) return t / a;
  if (t < a + d) return 1 - (1 - s) * ((t - a) / d);
  if (t < a + d + hold) return s;
  const rt = t - a - d - hold;
  if (rt > r) return 0;
  return s * (1 - rt / r);
}

function noteFreq(semi) { return 440 * Math.pow(2, (semi - 69) / 12); }

function makeNoiseBuffer(ctx, seconds, seed = 1) {
  const len = Math.floor(SR * seconds);
  const buf = ctx.createBuffer(1, len, SR);
  const d = buf.getChannelData(0);
  let s = seed;
  for (let i = 0; i < len; i++) {
    s = (s * 1664525 + 1013904223) >>> 0;
    d[i] = (s / 4294967296) * 2 - 1;
  }
  return buf;
}

export async function renderScore(duration = 64) {
  const OfflineCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const ctx = new OfflineCtx(2, Math.ceil(SR * duration), SR);

  const master = ctx.createGain();
  master.gain.value = 0.9;

  // gentle master compression via a soft-clip waveshaper
  const shaper = ctx.createWaveShaper();
  const curve = new Float32Array(1024);
  for (let i = 0; i < 1024; i++) {
    const x = (i / 1023) * 2 - 1;
    curve[i] = Math.tanh(x * 1.25) * 0.92;
  }
  shaper.curve = curve;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -18; comp.knee.value = 22; comp.ratio.value = 3.2;
  comp.attack.value = 0.006; comp.release.value = 0.28;

  // convolution reverb from a generated impulse response
  const conv = ctx.createConvolver();
  {
    const len = Math.floor(SR * 3.4);
    const ir = ctx.createBuffer(2, len, SR);
    let s = 12345;
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        s = (s * 1103515245 + 12345) >>> 0;
        const n = (s / 4294967296) * 2 - 1;
        const t = i / len;
        // early reflections + diffuse tail
        const early = i < SR * 0.09 ? (1 - i / (SR * 0.09)) * 0.5 : 0;
        d[i] = (n * 0.55 + early) * Math.pow(1 - t, 2.6);
      }
    }
    conv.buffer = ir;
  }
  const wet = ctx.createGain(); wet.gain.value = 0.34;
  const dry = ctx.createGain(); dry.gain.value = 0.9;

  master.connect(shaper);
  shaper.connect(comp);
  comp.connect(dry); comp.connect(conv);
  conv.connect(wet);
  dry.connect(ctx.destination);
  wet.connect(ctx.destination);

  const noise = makeNoiseBuffer(ctx, 4.0, 7);

  /* ---------------------------- helpers ---------------------------- */
  function pad(t0, dur, semis, gain = 0.06, detune = 6) {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(gain, t0 + dur * 0.35);
    g.gain.setValueAtTime(gain, t0 + dur * 0.7);
    g.gain.linearRampToValueAtTime(0, t0 + dur);
    const filt = ctx.createBiquadFilter();
    filt.type = 'lowpass';
    filt.frequency.setValueAtTime(420, t0);
    filt.frequency.linearRampToValueAtTime(1500, t0 + dur * 0.6);
    filt.frequency.linearRampToValueAtTime(600, t0 + dur);
    filt.Q.value = 0.6;
    g.connect(filt); filt.connect(master);
    const sendG = ctx.createGain(); sendG.gain.value = 0.5;
    filt.connect(sendG); sendG.connect(conv);

    for (const semi of semis) {
      for (const d of [-detune, detune]) {
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = noteFreq(semi);
        o.detune.value = d;
        const og = ctx.createGain(); og.gain.value = 0.16 / semis.length;
        o.connect(og); og.connect(g);
        o.start(t0); o.stop(t0 + dur + 0.1);
      }
    }
  }

  function pluck(t0, semi, gain = 0.10, decay = 1.6, type = 'triangle') {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = noteFreq(semi);
    const o2 = ctx.createOscillator();
    o2.type = 'sine';
    o2.frequency.value = noteFreq(semi + 12);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(gain, t0 + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + decay);
    const g2 = ctx.createGain(); g2.gain.value = 0.25;
    o2.connect(g2); g2.connect(g);
    o.connect(g);
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass'; f.frequency.value = 4200; f.Q.value = 0.8;
    g.connect(f); f.connect(master);
    const send = ctx.createGain(); send.gain.value = 0.7;
    f.connect(send); send.connect(conv);
    o.start(t0); o.stop(t0 + decay + 0.05);
    o2.start(t0); o2.stop(t0 + decay + 0.05);
  }

  function bell(t0, semi, gain = 0.09, decay = 3.2) {
    const partials = [1, 2.0, 2.76, 4.07, 5.43];
    const gains = [1, 0.55, 0.42, 0.24, 0.14];
    for (let i = 0; i < partials.length; i++) {
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = noteFreq(semi) * partials[i];
      const g = ctx.createGain();
      const d = decay / (1 + i * 0.55);
      g.gain.setValueAtTime(0, t0);
      g.gain.linearRampToValueAtTime(gain * gains[i], t0 + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + d);
      o.connect(g); g.connect(master);
      const s = ctx.createGain(); s.gain.value = 0.85;
      g.connect(s); s.connect(conv);
      o.start(t0); o.stop(t0 + d + 0.05);
    }
  }

  function noiseHit(t0, dur, freq, q, gain, type = 'bandpass') {
    const src = ctx.createBufferSource();
    src.buffer = noise;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(gain, t0 + dur * 0.06);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(f); f.connect(g); g.connect(master);
    const s = ctx.createGain(); s.gain.value = 0.3;
    g.connect(s); s.connect(conv);
    src.start(t0); src.stop(t0 + dur + 0.05);
  }

  function sweep(t0, dur, f0, f1, gain, q = 1.2) {
    const src = ctx.createBufferSource();
    src.buffer = noise; src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.setValueAtTime(f0, t0);
    f.frequency.exponentialRampToValueAtTime(Math.max(40, f1), t0 + dur);
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(gain, t0 + dur * 0.25);
    g.gain.linearRampToValueAtTime(0, t0 + dur);
    src.connect(f); f.connect(g); g.connect(master);
    const s = ctx.createGain(); s.gain.value = 0.4;
    g.connect(s); s.connect(conv);
    src.start(t0); src.stop(t0 + dur + 0.05);
  }

  function drone(t0, dur, semi, gain = 0.05) {
    const o = ctx.createOscillator();
    o.type = 'sine'; o.frequency.value = noteFreq(semi);
    const o2 = ctx.createOscillator();
    o2.type = 'triangle'; o2.frequency.value = noteFreq(semi) * 1.005;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(gain, t0 + dur * 0.3);
    g.gain.setValueAtTime(gain, t0 + dur * 0.75);
    g.gain.linearRampToValueAtTime(0, t0 + dur);
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.13;
    const lfoG = ctx.createGain(); lfoG.gain.value = gain * 0.35;
    lfo.connect(lfoG); lfoG.connect(g.gain);
    o.connect(g); o2.connect(g); g.connect(master);
    const s = ctx.createGain(); s.gain.value = 0.45;
    g.connect(s); s.connect(conv);
    o.start(t0); o.stop(t0 + dur + 0.1);
    o2.start(t0); o2.stop(t0 + dur + 0.1);
    lfo.start(t0); lfo.stop(t0 + dur + 0.1);
  }

  /* ============================ SCORE ============================ */
  // A minor → F → C → G, resolved to a warm A-major-ish lift at the end.
  const A2 = 45, C3 = 48, D3 = 50, E3 = 52, F3 = 53, G3 = 55, A3 = 57, B3 = 59;
  const C4 = 60, D4 = 62, E4 = 64, F4 = 65, G4 = 67, A4 = 69, B4 = 71, C5 = 72, E5 = 76, A5 = 81;

  // --- act I: cold industrial room tone
  drone(0.0, 12.0, A2 - 12, 0.055);
  drone(1.0, 10.0, A2, 0.030);
  noiseHit(0.2, 3.0, 240, 0.7, 0.012, 'lowpass');       // distant room hum
  sweep(0.0, 6.0, 180, 900, 0.010, 0.8);

  // --- the seed wakes (6.6s)
  bell(6.60, A4, 0.055, 4.5);
  bell(6.75, E5, 0.030, 3.8);
  sweep(6.4, 3.2, 120, 2400, 0.030, 1.6);
  drone(6.5, 8.0, A2, 0.05);

  // --- mechanical deployment (9.4 → 13.4)
  for (let i = 0; i < 22; i++) {
    const t = 9.4 + i * 0.185 + Math.sin(i * 2.1) * 0.03;
    noiseHit(t, 0.09, 1400 + (i % 5) * 420, 6.5, 0.020 + (i % 3) * 0.006);
  }
  noiseHit(9.4, 0.5, 320, 1.2, 0.05);                  // latch release
  noiseHit(11.9, 0.6, 260, 1.1, 0.045);
  sweep(9.3, 4.2, 300, 1200, 0.022, 1.1);
  bell(13.35, C5, 0.05, 3.0);

  // --- growth (13.2 → 29.6)
  pad(12.8, 12.0, [A2, E3, A3], 0.055, 5);
  pad(20.0, 12.0, [F3 - 12, C3, F3], 0.050, 5);
  drone(13.0, 18.0, A2, 0.045);
  const growthNotes = [A3, C4, E4, G4, A4, C5, E5, A5];
  for (let i = 0; i < 26; i++) {
    const t = 14.0 + i * 0.62 + Math.sin(i * 1.7) * 0.12;
    const n = growthNotes[(i * 3 + (i % 4)) % growthNotes.length];
    pluck(t, n, 0.038 + (i % 3) * 0.008, 1.5 + (i % 4) * 0.3, i % 2 ? 'triangle' : 'sine');
  }
  // gear tick bed
  for (let i = 0; i < 60; i++) {
    const t = 13.4 + i * 0.28;
    if (t > 30) break;
    noiseHit(t, 0.035, 2600 + (i % 4) * 300, 9, 0.008);
  }

  // --- ecology (27 → 48)
  pad(26.0, 16.0, [C3 - 12, G3 - 12, C4], 0.055, 6);
  pad(34.0, 14.0, [F3 - 12, C3, F3], 0.050, 6);
  sweep(31.0, 6.0, 900, 260, 0.020, 0.9);              // water arriving
  noiseHit(31.4, 5.0, 1800, 0.6, 0.014, 'highpass');  // stream hiss
  for (let i = 0; i < 18; i++) {
    const t = 33.0 + i * 0.85 + Math.sin(i * 2.3) * 0.2;
    bell(t, [A4, C5, E5, G4][i % 4], 0.020, 2.6);
  }
  // birdsong-ish chirps
  for (let i = 0; i < 10; i++) {
    const t = 38 + i * 1.9 + Math.sin(i) * 0.4;
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(2200 + (i % 3) * 400, t);
    o.frequency.exponentialRampToValueAtTime(3600 + (i % 2) * 600, t + 0.09);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.012, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
    o.connect(g); g.connect(master);
    const s = ctx.createGain(); s.gain.value = 0.9; g.connect(s); s.connect(conv);
    o.start(t); o.stop(t + 0.2);
  }

  // --- reveal & resolve (46 → 64)
  pad(44.0, 18.0, [A2, E3, A3, C4], 0.062, 4);
  pad(52.0, 12.0, [F3 - 12, A3, C4, E4], 0.048, 5);
  drone(46.0, 18.0, A2 - 12, 0.055);
  bell(46.2, A4, 0.06, 6.0);
  bell(50.0, E5, 0.035, 5.0);
  bell(54.0, C5, 0.030, 5.5);
  for (let i = 0; i < 12; i++) {
    const t = 48 + i * 1.15;
    pluck(t, [A4, C5, E5, A5][i % 4], 0.026, 2.4, 'sine');
  }
  // fade the tail
  master.gain.setValueAtTime(0.9, duration - 4.0);
  master.gain.linearRampToValueAtTime(0.0, duration - 0.15);

  const buf = await ctx.startRendering();
  return buf;
}

/* ---------------------------- playback ---------------------------- */
export class ScorePlayer {
  constructor() {
    this.ctx = null;
    this.buffer = null;
    this.source = null;
    this.gain = null;
    this.startedAt = 0;
    this.offset = 0;
    this.playing = false;
    this.muted = false;
    this.volume = 0.85;
  }

  async load() {
    if (this.buffer) return this.buffer;
    this.buffer = await renderScore(64);
    return this.buffer;
  }

  _ensure() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AC();
      this.gain = this.ctx.createGain();
      this.gain.gain.value = this.muted ? 0 : this.volume;
      this.gain.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
  }

  play(atTime, offsetSec = 0) {
    this._ensure();
    this.stop();
    const src = this.ctx.createBufferSource();
    src.buffer = this.buffer;
    src.connect(this.gain);
    const off = Math.max(0, Math.min(offsetSec, this.buffer.duration - 0.05));
    src.start(0, off);
    this.source = src;
    this.startedAt = this.ctx.currentTime;
    this.offset = atTime;
    this.playing = true;
  }

  stop() {
    if (this.source) {
      try { this.source.stop(); } catch (e) { /* already stopped */ }
      this.source.disconnect();
      this.source = null;
    }
    this.playing = false;
  }

  pause() { this.stop(); }

  setVolume(v) {
    this.volume = v;
    if (this.gain) this.gain.gain.value = this.muted ? 0 : v;
  }
  setMuted(m) {
    this.muted = m;
    if (this.gain) this.gain.gain.value = m ? 0 : this.volume;
  }
  /** Keep playback aligned with the transport. */
  sync(t, playing) {
    if (!this.buffer) return;
    if (playing && !this.playing) this.play(t, t);
    else if (!playing && this.playing) this.stop();
  }
}