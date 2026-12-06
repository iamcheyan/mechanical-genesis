/**
 * Deterministic math toolkit: seeded RNG, easing, value noise.
 * Everything in the film is generated from fixed seeds so the exported
 * video is byte-for-byte reproducible from the timeline.
 */

/** mulberry32 — small, fast, deterministic 32-bit PRNG. */
export function rng(seed) {
  let a = (seed >>> 0) || 1;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hash1(n) {
  const s = Math.sin(n * 127.1) * 43758.5453123;
  return s - Math.floor(s);
}

export const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (t) => { t = clamp(t); return t * t * (3 - 2 * t); };
export const smootherstep = (t) => { t = clamp(t); return t * t * t * (t * (t * 6 - 15) + 10); };
export const invLerp = (a, b, v) => clamp((v - a) / (b - a || 1e-6));

/** Frame-rate independent exponential damping (Robert Penner). */
export const damp = (cur, tgt, lambda, dt) => lerp(cur, tgt, 1 - Math.exp(-lambda * dt));

/* ------------------------------ easing ------------------------------ */
export const ease = {
  linear: (t) => clamp(t),
  inQuad: (t) => { t = clamp(t); return t * t; },
  outQuad: (t) => { t = clamp(t); return 1 - (1 - t) * (1 - t); },
  inOutQuad: (t) => { t = clamp(t); return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2; },
  inCubic: (t) => { t = clamp(t); return t * t * t; },
  outCubic: (t) => { t = clamp(t); return 1 - Math.pow(1 - t, 3); },
  inOutCubic: (t) => { t = clamp(t); return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; },
  inOutQuart: (t) => { t = clamp(t); return t < 0.5 ? 8 * t * t * t * t : 1 - Math.pow(-2 * t + 2, 4) / 2; },
  outQuart: (t) => { t = clamp(t); return 1 - Math.pow(1 - t, 4); },
  inOutSine: (t) => { t = clamp(t); return -(Math.cos(Math.PI * clamp(t)) - 1) / 2; },
  outExpo: (t) => { t = clamp(t); return t >= 1 ? 1 : 1 - Math.pow(2, -10 * t); },
  inExpo: (t) => { t = clamp(t); return t <= 0 ? 0 : Math.pow(2, 10 * t - 10); },
  /** Critically-damped spring feel — used for mechanical deployment. */
  outBack: (t, s = 1.24) => { t = clamp(t); const c = s + 1; return 1 + c * Math.pow(t - 1, 3) + s * Math.pow(t - 1, 2); },
  outElastic: (t, p = 0.42, n = 3) => {
    t = clamp(t);
    if (t === 0 || t === 1) return t;
    const s = p / (2 * Math.PI) * Math.asin(1 / n);
    return n * Math.pow(2, -10 * t) * Math.sin(((t - s) * (2 * Math.PI)) / p) + 1;
  }
};

/** Smooth, seamless multi-octave modulation driven by a single phase. */
export function wobble(t, seed = 0) {
  return (
    Math.sin(t * 1.000 + seed * 12.9898) * 0.5 +
    Math.sin(t * 2.317 + seed * 78.233) * 0.27 +
    Math.sin(t * 4.113 + seed * 37.719) * 0.14
  ) / 0.91;
}

/* --------------------------- 3D value noise --------------------------- */
const perm = new Uint8Array(512);
{
  const r = rng(1337);
  const p = new Uint8Array(256);
  for (let i = 0; i < 256; i++) p[i] = i;
  for (let i = 255; i > 0; i--) { const j = (r() * (i + 1)) | 0; const t = p[i]; p[i] = p[j]; p[j] = t; }
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
}
const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
const grad = (h, x, y, z) => {
  const u = h < 256 ? x : y;
  const v = h < 128 ? y : (h === 128 || h === 240 ? x : z);
  return ((h & 1) ? -u : u) + ((h & 2) ? -v : v);
};

/**
 * Classic Perlin noise, output roughly in [-1, 1].
 * NaN-guarded: a single NaN would otherwise propagate silently through the
 * whole geometry pipeline and surface much later as a stack overflow.
 */
export function noise3(x, y, z) {
  if (!(x === x) || !(y === y) || !(z === z)) return 0;
  const X = Math.floor(x) & 255, Y = Math.floor(y) & 255, Z = Math.floor(z) & 255;
  x -= Math.floor(x); y -= Math.floor(y); z -= Math.floor(z);
  const u = fade(x), v = fade(y), w = fade(z);
  const A = perm[X] + Y, AA = perm[A] + Z, AB = perm[A + 1] + Z;
  const B = perm[X + 1] + Y, BA = perm[B] + Z, BB = perm[B + 1] + Z;
  return lerp(
    lerp(
      lerp(grad(perm[AA], x, y, z), grad(perm[BA], x - 1, y, z), u),
      lerp(grad(perm[AB], x, y - 1, z), grad(perm[BB], x - 1, y - 1, z), u), v),
    lerp(
      lerp(grad(perm[AA + 1], x, y, z - 1), grad(perm[BA + 1], x - 1, y, z - 1), u),
      lerp(grad(perm[AB + 1], x, y - 1, z - 1), grad(perm[BB + 1], x - 1, y - 1, z - 1), u), v), w);
}

export function fbm3(x, y, z, octaves = 4, lacunarity = 2.02, gain = 0.5) {
  let a = 0.5, f = 1, s = 0, norm = 0;
  for (let i = 0; i < octaves; i++) {
    s += a * noise3(x * f, y * f, z * f);
    norm += a; f *= lacunarity; a *= gain;
  }
  return s / norm;
}

export function ridged3(x, y, z, octaves = 4) {
  let a = 0.5, f = 1, s = 0, norm = 0;
  for (let i = 0; i < octaves; i++) {
    s += a * (1 - Math.abs(noise3(x * f, y * f, z * f)) * 2);
    norm += a; f *= 2.03; a *= 0.5;
  }
  return s / norm;
}

/* ----------------------------- bezier ----------------------------- */
/** Quadratic bezier through p0/p1/p2. */
export function qBezier(out, p0, p1, p2, t) {
  const it = 1 - t, a = it * it, b = 2 * it * t, c = t * t;
  out.set(p0.x * a + p1.x * b + p2.x * c, p0.y * a + p1.y * b + p2.y * c, p0.z * a + p1.z * b + p2.z * c);
  return out;
}
/** Cubic bezier through p0/p1/p2/p3. */
export function cBezier(out, p0, p1, p2, p3, t) {
  const it = 1 - t, a = it * it * it, b = 3 * it * it * t, c = 3 * it * t * t, d = t * t * t;
  out.set(
    p0.x * a + p1.x * b + p2.x * c + p3.x * d,
    p0.y * a + p1.y * b + p2.y * c + p3.y * d,
    p0.z * a + p1.z * b + p2.z * c + p3.z * d);
  return out;
}

/* ------------------------- deterministic shuffle ------------------------- */
export function shuffle(arr, r) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = (r() * (i + 1)) | 0;
    const t = arr[i]; arr[i] = arr[j]; arr[j] = t;
  }
  return arr;
}

export function pick(arr, r) { return arr[(r() * arr.length) | 0]; }

export const TAU = Math.PI * 2;
export const DEG = Math.PI / 180;

export function fmtTime(t) {
  const m = Math.floor(t / 60), s = Math.floor(t % 60), c = Math.floor((t % 1) * 100);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(c).padStart(2, '0')}`;
}