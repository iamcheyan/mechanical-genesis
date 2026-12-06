/**
 * TRANSPORT — the film clock.
 *
 * A single fixed-step scheduler drives every animated system:
 *   · real-time preview   (rAF, accumulator, variable catch-up)
 *   · deterministic export (step() called exactly N times per frame)
 *
 * Because nothing integrates state, rendering frame 900 before frame 30
 * produces the identical image.
 */
import { FILM } from '../util/timeline.js';

export class Transport {
  constructor({ fps = FILM.fps, duration = FILM.duration } = {}) {
    this.fps = fps;
    this.duration = duration;
    this.dt = 1 / fps;
    this.time = 0;
    this.playing = false;
    this.loop = true;
    this._acc = 0;
    this._last = 0;
    this._raf = 0;
    this._tick = null;
    this._frameCount = 0;
    this.listeners = new Set();
    this.maxSubSteps = 6;
    this.stats = { fps: 0, frames: 0, drops: 0 };
    this._fpsAcc = 0; this._fpsN = 0; this._fpsT = 0;
  }

  onTick(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }

  emit(t, stepping) {
    for (const fn of this.listeners) fn(t, this, stepping);
  }

  /** Advance the clock by exactly one frame step (deterministic). */
  step(frames = 1) {
    for (let i = 0; i < frames; i++) {
      this.time += this.dt;
      if (this.time >= this.duration) {
        if (this.loop) this.time -= this.duration;
        else { this.time = this.duration; this.playing = false; }
      }
    }
    this._frameCount++;
    this.emit(this.time, true);
  }

  seek(t) {
    this.time = Math.max(0, Math.min(this.duration, t));
    this._acc = 0;
    this.emit(this.time, true);
  }

  play() {
    if (this.playing) return;
    this.playing = true;
    this._last = performance.now();
    this._acc = 0;
    this._loop();
  }

  pause() {
    this.playing = false;
    cancelAnimationFrame(this._raf);
    this._raf = 0;
    this.emit(this.time, true);
  }

  toggle() { this.playing ? this.pause() : this.play(); }

  restart() { this.seek(0); if (!this.playing) this.play(); }

  _loop() {
    if (!this.playing) return;
    this._raf = requestAnimationFrame((now) => {
      let elapsed = (now - this._last) / 1000;
      this._last = now;
      if (elapsed > 0.25) elapsed = 0.25;      // tab was hidden: don't fast-forward

      // fps meter
      this._fpsAcc += elapsed; this._fpsN++;
      if (this._fpsAcc > 0.5) {
        this.stats.fps = this._fpsN / this._fpsAcc;
        this._fpsAcc = 0; this._fpsN = 0;
      }

      this._acc += elapsed;
      let steps = 0;
      while (this._acc >= this.dt && steps < this.maxSubSteps) {
        this._acc -= this.dt;
        this.step(1);
        steps++;
      }
      if (steps >= this.maxSubSteps) { this._acc = 0; this.stats.drops++; }
      this.stats.frames = this._frameCount;
      this._loop();
    });
  }

  /** Run N frames as fast as possible — used by the video exporter. */
  async renderRange(from, to, onFrame) {
    this.pause();
    this.seek(from);
    for (let f = from; f <= to; f++) {
      this.step(1);
      onFrame?.(f, this.time);
      // yield to the event loop so the page stays responsive
      if ((f - from) % 4 === 0) await new Promise(r => setTimeout(r, 0));
    }
  }

  get progress() { return this.time / this.duration; }
  get frame() { return Math.round(this.time * this.fps); }
}