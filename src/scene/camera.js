/**
 * CINEMATOGRAPHY — the camera is a pure function of film time.
 *
 * Shots are authored as keyframed (position, target, fov, roll) triples and
 * interpolated with monotone cubic (Fritsch–Carlson) tangents: C1-continuous
 * motion with no overshoot, so the camera can never jerk between beats.
 * Within a shot the camera also performs its own move (push-in, orbit, crane)
 * so even a held shot keeps breathing.
 *
 * Framing rules used throughout:
 *   · the workbench top is y = 0 and the seed centre is y ≈ 0.215
 *   · the window is at x ≈ -2.35, so the hero is always rim-lit from frame-left
 *   · the camera never crosses behind the bench's back edge
 */
import * as THREE from 'three';
import { T } from '../util/timeline.js';
import { clamp, lerp, ease } from '../util/math.js';

const V3 = (x, y, z) => new THREE.Vector3(x, y, z);

/* ------------------------------------------------------------------ */
/*  Monotone cubic interpolation (no overshoot)                       */
/* ------------------------------------------------------------------ */
function makeMonotone(times, values) {
  const n = times.length;
  const d = [];
  for (let i = 0; i < n - 1; i++) d.push((values[i + 1] - values[i]) / (times[i + 1] - times[i]));
  const m = new Array(n);
  m[0] = d[0]; m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = (d[i - 1] * d[i] <= 0) ? 0 : (d[i - 1] + d[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) { m[i] = 0; m[i + 1] = 0; continue; }
    const a = m[i] / d[i], b = m[i + 1] / d[i];
    const s = a * a + b * b;
    if (s > 9) { const tau = 3 / Math.sqrt(s); m[i] = tau * a * d[i]; m[i + 1] = tau * b * d[i]; }
  }
  return (t) => {
    if (t <= times[0]) return values[0];
    if (t >= times[n - 1]) return values[n - 1];
    let i = 0;
    while (i < n - 2 && t >= times[i + 1]) i++;
    const h = times[i + 1] - times[i];
    const s = (t - times[i]) / h;
    const s2 = s * s, s3 = s2 * s;
    return (2 * s3 - 3 * s2 + 1) * values[i] +
      (s3 - 2 * s2 + s) * h * m[i] +
      (-2 * s3 + 3 * s2) * values[i + 1] +
      (s3 - s2) * h * m[i + 1];
  };
}

/* ------------------------------------------------------------------ */
/*  SHOT LIST                                                          */
/* ------------------------------------------------------------------ */
const SHOTS = [
  {
    name: 'establishing',
    t0: 0.0, t1: 8.6,
    // wide, slightly high: the bench reads as an island in a dark room
    p0: V3(1.74, 0.96, 1.94), p1: V3(1.06, 0.70, 1.24),
    g0: V3(-0.06, 0.30, -0.02), g1: V3(0.00, 0.26, 0.00),
    fov0: 37, fov1: 32, roll: 0.0,
    orbit: 0.075, rise: 0.0, ease: ease.inOutSine
  },
  {
    name: 'seed-macro',
    t0: 8.6, t1: 16.2,
    // tight on the mechanism: gears, seams, petals
    p0: V3(0.60, 0.40, 0.66), p1: V3(0.30, 0.30, 0.36),
    g0: V3(0.00, 0.212, 0.00), g1: V3(0.00, 0.238, 0.00),
    fov0: 30, fov1: 24, roll: -0.010,
    orbit: 0.34, rise: 0.0, ease: ease.inOutCubic
  },
  {
    name: 'crane-up',
    t0: 16.2, t1: 25.0,
    // rise with the trunk, widening as the canopy opens
    p0: V3(0.34, 0.34, 0.42), p1: V3(-0.46, 0.92, 0.86),
    g0: V3(0.00, 0.250, 0.00), g1: V3(0.01, 0.60, 0.00),
    fov0: 26, fov1: 36, roll: 0.012,
    orbit: 0.70, rise: 0.06, ease: ease.inOutCubic
  },
  {
    name: 'canopy-orbit',
    t0: 25.0, t1: 34.0,
    // arc around the crown; foliage fills the frame
    p0: V3(-0.46, 0.92, 0.86), p1: V3(-0.74, 1.00, -0.34),
    g0: V3(0.01, 0.60, 0.00), g1: V3(0.02, 0.70, 0.00),
    fov0: 36, fov1: 38, roll: 0.0,
    orbit: 1.15, rise: 0.03, ease: ease.inOutSine
  },
  {
    name: 'detail-stream',
    t0: 34.0, t1: 43.0,
    // drop to the bench: water, moss, flowers at miniature scale
    p0: V3(-0.74, 1.00, -0.34), p1: V3(-0.24, 0.185, 0.56),
    g0: V3(0.02, 0.70, 0.00), g1: V3(-0.30, 0.020, 0.12),
    fov0: 38, fov1: 31, roll: -0.008,
    orbit: 0.34, rise: -0.03, ease: ease.inOutCubic
  },
  {
    name: 'reveal-wide',
    t0: 43.0, t1: 64.0,
    // pull back: the whole miniature world against the industrial room
    p0: V3(-0.24, 0.185, 0.56), p1: V3(1.24, 0.92, 1.56),
    g0: V3(-0.30, 0.020, 0.12), g1: V3(0.00, 0.42, 0.00),
    fov0: 31, fov1: 41, roll: 0.006,
    orbit: -0.26, rise: 0.04, ease: ease.inOutQuart
  }
];

for (const s of SHOTS) {
  s._px = makeMonotone([s.t0, s.t1], [s.p0.x, s.p1.x]);
  s._py = makeMonotone([s.t0, s.t1], [s.p0.y, s.p1.y]);
  s._pz = makeMonotone([s.t0, s.t1], [s.p0.z, s.p1.z]);
  s._gx = makeMonotone([s.t0, s.t1], [s.g0.x, s.g1.x]);
  s._gy = makeMonotone([s.t0, s.t1], [s.g0.y, s.g1.y]);
  s._gz = makeMonotone([s.t0, s.t1], [s.g0.z, s.g1.z]);
  s._fov = makeMonotone([s.t0, s.t1], [s.fov0, s.fov1]);
}

export function createCameraDirector(camera, opts = {}) {
  const pos = new THREE.Vector3();
  const target = new THREE.Vector3();

  const state = {
    focus: 1.0, aperture: 0.55, fov: 34, roll: 0,
    shot: SHOTS[0].name, shotProgress: 0,
    handheld: opts.handheld !== false
  };
  const seedShake = 17.31;

  function shotAt(t) {
    for (let i = SHOTS.length - 1; i >= 0; i--) if (t >= SHOTS[i].t0) return SHOTS[i];
    return SHOTS[0];
  }

  function apply(t) {
    const s = shotAt(t);
    const raw = clamp((t - s.t0) / (s.t1 - s.t0), 0, 1);
    const k = s.ease ? s.ease(raw) : raw;

    pos.set(s._px(t), s._py(t), s._pz(t));
    target.set(s._gx(t), s._gy(t), s._gz(t));

    // ---- intra-shot orbit around the subject
    const dx = pos.x - target.x, dz = pos.z - target.z;
    const rad = Math.hypot(dx, dz);
    const ang = Math.atan2(dz, dx) + s.orbit * k;
    pos.x = target.x + Math.cos(ang) * rad;
    pos.z = target.z + Math.sin(ang) * rad;
    pos.y += s.rise * k;

    // keep the camera inside the room and above the bench
    pos.x = clamp(pos.x, -1.95, 2.55);
    pos.z = clamp(pos.z, -2.35, 2.55);
    pos.y = Math.max(pos.y, -0.35);

    // ---- deterministic breathing (identical on every render of the same frame)
    if (state.handheld) {
      const a = 0.0026;
      pos.x += Math.sin(t * 0.63 + seedShake) * a + Math.sin(t * 1.9) * a * 0.3;
      pos.y += Math.sin(t * 0.51 + 1.7) * a * 0.8 + Math.sin(t * 2.3 + 0.4) * a * 0.25;
      pos.z += Math.cos(t * 0.57 + 2.9) * a;
      target.x += Math.sin(t * 0.44 + 0.9) * a * 0.45;
      target.y += Math.sin(t * 0.38 + 2.2) * a * 0.45;
    }

    const fov = s._fov(t);
    state.fov = fov;
    state.roll = s.roll * Math.sin(raw * Math.PI);
    state.shot = s.name;
    state.shotProgress = raw;

    camera.position.copy(pos);
    camera.up.set(0, 1, 0);
    camera.lookAt(target);
    if (state.roll) camera.rotateZ(state.roll);
    if (Math.abs(camera.fov - fov) > 1e-4) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }

    // ---- focus pull: distance to the point of interest
    const dist = camera.position.distanceTo(target);
    state.focus = lerp(state.focus, dist, 0.4);
    const closeness = clamp(1 - (dist - 0.30) / 2.4);
    state.aperture = 0.14 + closeness * 0.66;

    return state;
  }

  return {
    apply, state,
    shots: SHOTS.map(s => ({ name: s.name, t0: s.t0, t1: s.t1 })),
    info(t) {
      const s = shotAt(t);
      return { name: s.name, progress: clamp((t - s.t0) / (s.t1 - s.t0), 0, 1), t0: s.t0, t1: s.t1 };
    }
  };
}