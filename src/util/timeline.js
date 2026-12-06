/**
 * Timeline — the single source of truth for the whole film.
 *
 * Every animated element (camera, machinery, plant growth, ecology,
 * lighting, particles, titles, audio) is a pure function of `time`.
 * Nothing integrates state, so scrubbing is exact and a frame rendered
 * out of order is identical to the same frame rendered in sequence.
 */

export const FILM = {
  duration: 64.0,
  fps: 60,
  width: 1920,
  height: 1080,
  aspect: 1920 / 1080
};

/** Story beats, in seconds. */
export const T = {
  // ---- opening typography ----
  titleIn: 0.85,
  titleFull: 2.55,
  titleHold: 4.35,
  titleOut: 6.30,

  // ---- the seed wakes ----
  glowOn: 6.60,
  coreSpin: 7.20,
  shell1: 9.40,   // petals begin to hinge outward
  shell2: 10.70,
  shell3: 11.90,
  openDone: 13.40,

  // ---- emergence & growth ----
  emerge: 12.60,
  trunk0: 13.20,
  trunk1: 23.60,
  branch0: 16.20,
  branch1: 29.60,
  leaf0: 19.40,
  leaf1: 35.20,
  gearSettle: 31.00,

  // ---- ecology floods in ----
  eco0: 27.00,
  moss0: 28.40, moss1: 44.00,
  water0: 31.50, water1: 36.50,
  grass0: 30.20, grass1: 46.00,
  flower0: 35.00, flower1: 48.00,
  life0: 33.00, life1: 47.00,

  // ---- camera & grade ----
  warm0: 11.00, warm1: 44.00,
  pushEnd: 14.00,
  orbit0: 15.00, orbit1: 47.00,
  reveal0: 46.00, reveal1: 56.50,
  fadeOut0: 61.40, fadeOut1: 63.60,

  // ---- typography: end ----
  endIn: 51.60,
  endFull: 54.20,
  endOut: 63.00
};

export const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

/**
 * Normalised, eased progress of a segment.
 * @param {number} t   film time in seconds
 * @param {number} a   start
 * @param {number} b   end
 * @param {(x:number)=>number} e easing (default smoothstep)
 */
export function seg(t, a, b, e = (x) => x * x * (3 - 2 * x)) {
  return e(clamp01((t - a) / (b - a || 1e-6)));
}

/** Global "life" scalar — drives colour grade, saturation, ambience, audio. */
export function lifeLevel(t) { return seg(t, T.life0, T.life1); }

/** How much the mechanical seed has opened (0..1). */
export function openAmount(t) {
  return Math.max(
    seg(t, T.shell1, T.shell1 + 2.6),
    seg(t, T.shell2, T.shell2 + 2.4) * 0.0001
  ) * 0.55 + seg(t, T.shell2, T.shell3 + 1.6) * 0.45;
}

/** Core illumination: ignition ramp, then a living heartbeat. */
export function coreEnergy(t) {
  const ign = seg(t, T.glowOn, T.glowOn + 2.2);
  const pulse = 0.5 + 0.5 * Math.sin((t - T.glowOn) * 2.1);
  const settle = seg(t, T.trunk1, T.trunk1 + 6);
  return ign * (0.72 + 0.28 * pulse * (1 - settle * 0.55));
}

/** Water channel fill: 0 dry bed → 1 full flowing stream. */
export function waterFill(t) { return seg(t, T.water0, T.water1); }

/** Camera focus distance in metres (for depth-of-field). */
export const CAM_STATE = { focus: 1.0, aperture: 0.6, exposure: 1.0 };