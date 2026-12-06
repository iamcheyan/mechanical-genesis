/**
 * Procedural geometry foundry — the parts library of the mechanical seed
 * and its surrounding workshop. Everything is generated from parameters;
 * no imported models, no external assets.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { rng, TAU, clamp, lerp } from '../util/math.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);

/* =====================================================================
 *  GEAR  — involute-ish toothed disc with hub, spokes, and bevelled rim.
 *  Returned centred on its own axis (Z), so rotation.z spins it.
 * ===================================================================== */
export function gearGeometry({
  teeth = 24,
  radius = 1.0,
  thickness = 0.14,
  toothDepth = 0.09,
  bore = 0.22,
  spokes = 0,
  bevel = 0.012
} = {}) {
  const shape = new THREE.Shape();
  const rOut = radius;
  const rRoot = radius - radius * toothDepth;
  const step = TAU / teeth;
  const half = step * 0.5;
  const tipHalf = half * 0.34;
  const rootHalf = half * 0.66;

  // start at root of first tooth
  let a = -rootHalf;
  shape.moveTo(Math.cos(a) * rRoot, Math.sin(a) * rRoot);
  for (let i = 0; i < teeth; i++) {
    const c = i * step;
    // rise flank
    a = c - tipHalf;
    shape.lineTo(Math.cos(a) * rOut, Math.sin(a) * rOut);
    // tip arc (two segments for a soft crown)
    const tm = c;
    a = c + tipHalf * 0.5;
    shape.lineTo(Math.cos(a) * (rOut + bevel * 0.4), Math.sin(a) * (rOut + bevel * 0.4));
    a = tm + tipHalf;
    shape.lineTo(Math.cos(a) * rOut, Math.sin(a) * rOut);
    // fall flank
    a = c + rootHalf;
    shape.lineTo(Math.cos(a) * rRoot, Math.sin(a) * rRoot);
    // root arc to next tooth
    const nx = (i + 1) * step - rootHalf;
    const mid = (c + rootHalf + nx) * 0.5;
    shape.quadraticCurveTo(Math.cos(mid) * rRoot * 0.985, Math.sin(mid) * rRoot * 0.985,
      Math.cos(nx) * rRoot, Math.sin(nx) * rRoot);
  }
  shape.closePath();

  // centre bore
  const hole = new THREE.Path();
  hole.absarc(0, 0, radius * bore, 0, TAU, true);
  shape.holes.push(hole);

  // lightening spoke holes
  if (spokes > 0) {
    const rIn = radius * bore + radius * 0.14;
    const rOutH = rRoot - radius * 0.13;
    if (rOutH > rIn + radius * 0.04) {
      const span = TAU / spokes;
      const gap = span * 0.30;
      for (let i = 0; i < spokes; i++) {
        const a0 = i * span + gap * 0.5;
        const a1 = (i + 1) * span - gap * 0.5;
        const p = new THREE.Path();
        p.absarc(0, 0, rIn, a0, a1, false);
        p.absarc(0, 0, rOutH, a1, a0, true);
        p.closePath();
        shape.holes.push(p);
      }
    }
  }

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
    curveSegments: 3,
    steps: 1
  });
  geo.translate(0, 0, -thickness * 0.5);
  geo.computeVertexNormals();
  return geo;
}

/* =====================================================================
 *  RACE / BEARING  — torus with ball grooves, built as instanced rings
 * ===================================================================== */
export function bearingGeometry(radius = 0.3, tube = 0.05, balls = 10, ballR = 0.03) {
  const parts = [];
  const ringA = new THREE.TorusGeometry(radius, tube * 0.55, 8, 40);
  const ringB = new THREE.TorusGeometry(radius, tube * 0.55, 8, 40);
  ringB.translate(0, 0, tube * 0.9);
  parts.push(ringA, ringB);
  const bg = new THREE.SphereGeometry(ballR, 8, 6);
  for (let i = 0; i < balls; i++) {
    const a = (i / balls) * TAU;
    const g = bg.clone();
    g.translate(Math.cos(a) * radius, Math.sin(a) * radius, tube * 0.45);
    parts.push(g);
  }
  bg.dispose();
  return mergeGeometries(parts, false);
}

/* =====================================================================
 *  SHELL PETAL — a curved armour plate that hinges open.
 *  Built as a parametric patch so it can bend around the seed's sphere
 *  and taper toward the tip.
 * ===================================================================== */
export function petalGeometry({
  radius = 1.0,
  spanU = 1.15,   // azimuthal width (rad)
  spanV = 2.30,   // polar height (rad)
  thick = 0.055,
  segU = 16,
  segV = 22,
  taper = 0.55,
  curl = 0.22
} = {}) {
  const pos = [], nor = [], uv = [], idx = [];
  const rows = segV + 1, cols = segU + 1;

  const build = (offset) => {
    const start = pos.length / 3;
    for (let j = 0; j < rows; j++) {
      const v = j / segV;                 // 0 = equator (bottom), 1 = top tip
      const polar = lerp(Math.PI * 0.5, Math.PI * 0.5 - spanV, v);
      const wSpan = spanU * lerp(1.0, taper, Math.pow(v, 1.35));
      const bulge = 1 + Math.sin(v * Math.PI) * curl * 0.35;
      for (let i = 0; i < cols; i++) {
        const u = i / segU;
        const azim = (u - 0.5) * wSpan;
        const r = radius * bulge + offset;
        const x = Math.cos(polar) * Math.sin(azim) * r;
        const y = Math.cos(azim) * Math.sin(polar) * r * 1.0;
        const z = Math.sin(polar) * r;
        pos.push(x, y, z);
        const n = V(x, y, z).normalize();
        nor.push(n.x, n.y, n.z);
        uv.push(u, v);
      }
    }
    for (let j = 0; j < segV; j++) {
      for (let i = 0; i < segU; i++) {
        const a = start + j * cols + i;
        const b = a + 1, c = a + cols, d = c + 1;
        idx.push(a, c, b, b, c, d);
      }
    }
    return start;
  };

  const outer = build(thick * 0.5);
  const inner = build(-thick * 0.5);
  // rim strip around the border connecting outer<->inner
  const rim = (pts) => {
    for (let k = 0; k < pts.length - 1; k++) {
      const [a0, b0] = pts[k], [a1, b1] = pts[k + 1];
      idx.push(a0, b0, a1, a1, b0, b1);
    }
  };
  const topRow = [], botRow = [], leftCol = [], rightCol = [];
  for (let i = 0; i < cols; i++) {
    topRow.push([outer + segV * cols + i, inner + segV * cols + i]);
    botRow.push([outer + i, inner + i]);
  }
  for (let j = 0; j < rows; j++) {
    leftCol.push([outer + j * cols, inner + j * cols]);
    rightCol.push([outer + j * cols + segU, inner + j * cols + segU]);
  }
  rim(topRow); rim(botRow); rim(leftCol); rim(rightCol);

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/* =====================================================================
 *  HEX PLATE / PANEL  — with rivets baked as small extrusions
 * ===================================================================== */
export function plateGeometry(w = 0.4, h = 0.24, t = 0.03, rivets = true, seg = 2) {
  const parts = [];
  const shape = new THREE.Shape();
  const r = Math.min(w, h) * 0.18;
  shape.moveTo(-w / 2 + r, -h / 2);
  shape.lineTo(w / 2 - r, -h / 2);
  shape.quadraticCurveTo(w / 2, -h / 2, w / 2, -h / 2 + r);
  shape.lineTo(w / 2, h / 2 - r);
  shape.quadraticCurveTo(w / 2, h / 2, w / 2 - r, h / 2);
  shape.lineTo(-w / 2 + r, h / 2);
  shape.quadraticCurveTo(-w / 2, h / 2, -w / 2, h / 2 - r);
  shape.lineTo(-w / 2, -h / 2 + r);
  shape.quadraticCurveTo(-w / 2, -h / 2, -w / 2 + r, -h / 2);
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: t, bevelEnabled: true, bevelThickness: t * 0.22, bevelSize: t * 0.22, bevelSegments: 1, curveSegments: 2
  });
  parts.push(g);
  if (rivets) {
    const rg = new THREE.CylinderGeometry(t * 0.34, t * 0.42, t * 0.5, 6);
    rg.rotateX(Math.PI / 2);
    const inset = Math.min(w, h) * 0.22;
    const spots = [
      [-w / 2 + inset, -h / 2 + inset], [w / 2 - inset, -h / 2 + inset],
      [-w / 2 + inset, h / 2 - inset], [w / 2 - inset, h / 2 - inset]
    ];
    for (const [x, y] of spots) {
      const c = rg.clone(); c.translate(x, y, t * 0.9); parts.push(c);
    }
    rg.dispose();
  }
  return mergeGeometries(parts, false);
}

/* =====================================================================
 *  BOLT / SCREW  — head + shaft, one merge
 * ===================================================================== */
export function boltGeometry(r = 0.02, len = 0.05) {
  const parts = [];
  const head = new THREE.CylinderGeometry(r, r * 0.94, r * 0.7, 6);
  head.rotateX(Math.PI / 2); head.translate(0, 0, len * 0.5 + r * 0.3);
  const shaft = new THREE.CylinderGeometry(r * 0.55, r * 0.55, len, 6);
  shaft.rotateX(Math.PI / 2);
  parts.push(head, shaft);
  return mergeGeometries(parts, false);
}

/* =====================================================================
 *  SPRING / COIL  — helical tube
 * ===================================================================== */
export function coilGeometry(radius = 0.05, height = 0.3, turns = 6, wire = 0.008, seg = 90) {
  const pts = [];
  for (let i = 0; i <= seg; i++) {
    const t = i / seg;
    const a = t * TAU * turns;
    pts.push(V(Math.cos(a) * radius, t * height, Math.sin(a) * radius));
  }
  const curve = new THREE.CatmullRomCurve3(pts);
  return new THREE.TubeGeometry(curve, seg, wire, 5, false);
}

/* =====================================================================
 *  PISTON  — cylinder + rod + clevis, merged, origin at base
 * ===================================================================== */
export function pistonGeometry(r = 0.05, len = 0.22) {
  const parts = [];
  const body = new THREE.CylinderGeometry(r, r, len, 12, 1, true);
  body.translate(0, len * 0.5, 0);
  const cap = new THREE.CylinderGeometry(r * 1.14, r * 1.14, len * 0.14, 12);
  cap.translate(0, len * 0.96, 0);
  const base = new THREE.CylinderGeometry(r * 1.3, r * 1.3, len * 0.1, 12);
  base.translate(0, len * 0.05, 0);
  const rod = new THREE.CylinderGeometry(r * 0.32, r * 0.32, len * 0.9, 8);
  rod.translate(0, len * 1.35, 0);
  const eye = new THREE.TorusGeometry(r * 0.5, r * 0.18, 6, 12);
  eye.rotateY(Math.PI / 2);
  eye.translate(0, len * 1.8, 0);
  parts.push(body, cap, base, rod, eye);
  return mergeGeometries(parts, false);
}

/* =====================================================================
 *  WORKSHOP PROPS
 * ===================================================================== */
export function wrenchGeometry(len = 0.22) {
  const parts = [];
  const handle = new THREE.BoxGeometry(len * 0.06, len * 0.72, len * 0.035);
  parts.push(handle);
  const headO = new THREE.TorusGeometry(len * 0.075, len * 0.032, 6, 14, TAU * 0.82);
  headO.translate(0, len * 0.38, 0);
  const headI = new THREE.TorusGeometry(len * 0.058, len * 0.026, 6, 12, TAU * 0.72);
  headI.rotateZ(Math.PI * 0.62);
  headI.translate(0, -len * 0.38, 0);
  parts.push(headO, headI);
  return mergeGeometries(parts, false);
}

export function screwdriverGeometry(len = 0.2) {
  const parts = [];
  const shaft = new THREE.CylinderGeometry(len * 0.018, len * 0.018, len * 0.6, 8);
  shaft.translate(0, len * 0.3, 0);
  const tip = new THREE.ConeGeometry(len * 0.024, len * 0.05, 4);
  tip.translate(0, len * 0.62, 0);
  const grip = new THREE.CylinderGeometry(len * 0.05, len * 0.042, len * 0.34, 10);
  grip.translate(0, -len * 0.17, 0);
  const collar = new THREE.CylinderGeometry(len * 0.03, len * 0.03, len * 0.03, 10);
  collar.translate(0, 0, 0);
  parts.push(shaft, tip, grip, collar);
  return mergeGeometries(parts, false);
}

export function caliperGeometry(len = 0.18) {
  const parts = [];
  const beam = new THREE.BoxGeometry(len, len * 0.035, len * 0.014);
  parts.push(beam);
  const jaw1 = new THREE.BoxGeometry(len * 0.03, len * 0.22, len * 0.014);
  jaw1.translate(-len * 0.46, len * 0.1, 0);
  const jaw2 = new THREE.BoxGeometry(len * 0.03, len * 0.16, len * 0.014);
  jaw2.translate(-len * 0.2, len * 0.07, 0);
  const slider = new THREE.BoxGeometry(len * 0.12, len * 0.09, len * 0.03);
  slider.translate(-len * 0.2, 0, 0);
  parts.push(jaw1, jaw2, slider);
  return mergeGeometries(parts, false);
}

/** A glass jar / bell jar silhouette via lathe. */
export function jarGeometry(r = 0.09, h = 0.2, neck = 0.055, seg = 22) {
  const pts = [];
  const steps = 16;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    let rad;
    if (t < 0.72) rad = r * (1 - Math.pow(t / 0.72, 3) * 0.06);
    else if (t < 0.86) rad = lerp(r * 0.94, neck, (t - 0.72) / 0.14);
    else rad = neck * (1 + Math.sin((t - 0.86) / 0.14 * Math.PI) * 0.1);
    pts.push(new THREE.Vector2(rad, t * h));
  }
  const g = new THREE.LatheGeometry(pts, seg);
  g.computeVertexNormals();
  return g;
}

export function beakerGeometry(r = 0.06, h = 0.14, seg = 20) {
  const pts = [];
  for (let i = 0; i <= 8; i++) {
    const t = i / 8;
    pts.push(new THREE.Vector2(r * (0.82 + t * 0.18), t * h));
  }
  const g = new THREE.LatheGeometry(pts, seg);
  g.computeVertexNormals();
  return g;
}

/** Simple stool / crate / shelf box with chamfered edges. */
export function chamferBox(w, h, d, c = 0.012, seg = 1) {
  const shape = new THREE.Shape();
  shape.moveTo(-w / 2 + c, -h / 2);
  shape.lineTo(w / 2 - c, -h / 2);
  shape.quadraticCurveTo(w / 2, -h / 2, w / 2, -h / 2 + c);
  shape.lineTo(w / 2, h / 2 - c);
  shape.quadraticCurveTo(w / 2, h / 2, w / 2 - c, h / 2);
  shape.lineTo(-w / 2 + c, h / 2);
  shape.quadraticCurveTo(-w / 2, h / 2, -w / 2, h / 2 - c);
  shape.lineTo(-w / 2, -h / 2 + c);
  shape.quadraticCurveTo(-w / 2, -h / 2, -w / 2 + c, -h / 2);
  const g = new THREE.ExtrudeGeometry(shape, { depth: d, bevelEnabled: false, curveSegments: 2, steps: 1 });
  g.translate(0, 0, -d / 2);
  return g;
}

/** A hanging bulb: glass envelope + filament cage. */
export function bulbGeometry(r = 0.05) {
  const parts = [];
  const pts = [];
  for (let i = 0; i <= 12; i++) {
    const t = i / 12;
    const a = t * Math.PI * 0.98;
    pts.push(new THREE.Vector2(Math.sin(a) * r * (0.6 + t * 0.5), -Math.cos(a) * r * 1.15));
  }
  const glass = new THREE.LatheGeometry(pts, 16);
  parts.push(glass);
  const neck = new THREE.CylinderGeometry(r * 0.36, r * 0.36, r * 0.5, 10);
  neck.translate(0, -r * 1.35, 0);
  parts.push(neck);
  const screw = new THREE.CylinderGeometry(r * 0.34, r * 0.3, r * 0.42, 10);
  screw.translate(0, -r * 1.75, 0);
  parts.push(screw);
  return mergeGeometries(parts, false);
}

/** Window frame with mullions — returns a merged frame geometry. */
export function windowFrameGeometry(w = 1.6, h = 2.0, t = 0.05, cols = 2, rows = 3) {
  const parts = [];
  const bar = (bw, bh, bd, x, y) => {
    const g = new THREE.BoxGeometry(bw, bh, bd);
    g.translate(x, y, 0);
    return g;
  };
  parts.push(bar(w, t * 1.6, t * 1.4, 0, h / 2));
  parts.push(bar(w, t * 1.6, t * 1.4, 0, -h / 2));
  parts.push(bar(t * 1.6, h, t * 1.4, -w / 2, 0));
  parts.push(bar(t * 1.6, h, t * 1.4, w / 2, 0));
  for (let i = 1; i < cols; i++) parts.push(bar(t * 0.9, h, t * 1.0, -w / 2 + (w / cols) * i, 0));
  for (let j = 1; j < rows; j++) parts.push(bar(w, t * 0.9, t * 1.0, 0, -h / 2 + (h / rows) * j));
  // sill
  const sill = new THREE.BoxGeometry(w + t * 4, t * 1.2, t * 3.4);
  sill.translate(0, -h / 2 - t * 0.5, t * 0.9);
  parts.push(sill);
  return mergeGeometries(parts, false);
}

/**
 * Brick/panel wall section with mortar grooves — used for the back wall.
 */
export function wallPanelGeometry(w, h, d, cols, rows) {
  const parts = [];
  const bw = w / cols, bh = h / rows;
  const gap = Math.min(bw, bh) * 0.06;
  for (let j = 0; j < rows; j++) {
    const off = (j % 2) * bw * 0.5;
    for (let i = -1; i <= cols; i++) {
      const x = -w / 2 + i * bw + off + bw / 2;
      if (x - bw / 2 < -w / 2 - gap || x + bw / 2 > w / 2 + gap) continue;
      const g = new THREE.BoxGeometry(bw - gap, bh - gap, d * (0.9 + ((i * 7 + j * 13) % 5) * 0.04));
      g.translate(x, -h / 2 + j * bh + bh / 2, ((i * 3 + j * 5) % 3) * d * 0.05);
      parts.push(g);
    }
  }
  return mergeGeometries(parts, false);
}

/* =====================================================================
 *  FLOWER  — petal ring geometry (petals merged, pivoting handled per inst.)
 * ===================================================================== */
export function petalRingGeometry(petals = 6, r = 0.02, tilt = 0.7, petalLen = 0.028) {
  const parts = [];
  for (let i = 0; i < petals; i++) {
    const a = (i / petals) * TAU;
    const g = new THREE.PlaneGeometry(petalLen, petalLen * 1.9, 1, 3);
    // bend the petal outward
    const p = g.attributes.position;
    for (let k = 0; k < p.count; k++) {
      const y = p.getY(k) + petalLen * 0.95;
      const bend = Math.pow(clamp(y / (petalLen * 1.9)), 1.6) * petalLen * 0.9;
      p.setZ(k, -bend * Math.sin(tilt));
      p.setY(k, y * Math.cos(tilt));
    }
    g.translate(0, r, 0);
    g.rotateX(-tilt);
    g.rotateY(a);
    parts.push(g);
  }
  return mergeGeometries(parts, false);
}

/* =====================================================================
 *  UTILITY — transform helper for building merged assemblies
 * ===================================================================== */
export function place(geo, { pos = null, rot = null, scale = null, quat = null } = {}) {
  const m = new THREE.Matrix4();
  const q = quat || new THREE.Quaternion();
  if (rot) q.setFromEuler(rot);
  m.compose(
    pos || new THREE.Vector3(),
    q,
    scale ? (typeof scale === 'number' ? new THREE.Vector3(scale, scale, scale) : scale) : new THREE.Vector3(1, 1, 1)
  );
  geo.applyMatrix4(m);
  return geo;
}