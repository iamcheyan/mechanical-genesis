/**
 * THE TREE — a growth engine that fuses mechanics with botany.
 *
 * The skeleton is generated once (recursive, golden-angle branching with
 * natural curvature), then baked into merged meshes:
 *
 *   · organic skin — a single tapered bark tube per branch, radially
 *     displaced with fbm so the trunk reads as real wood
 *   · mechanical skin — brass collars, bolt heads, fork knuckles, clevis
 *     plates and helical cables that ride the very same curves
 *   · foliage — instanced leaflets and canopy tufts
 *
 * Every element carries per-vertex `aBirth` / `aDur` attributes and is
 * revealed by clipping in the vertex shader against a growth front driven
 * purely by `uTime`. Nothing scales in from nothing, nothing pops, and
 * geometry can never interpenetrate because it is anchored to one
 * continuous curve family.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { rng, TAU, clamp, lerp, fbm3, cBezier } from '../util/math.js';
import * as M from '../core/materials.js';
import { barkMaps, leafMaps, brassMaps, steelMaps } from '../core/textures.js';
import { T } from '../util/timeline.js';
import { M_GLSL } from './tree-shader.js';
import { GLSL_NOISE, GLSL_UTIL } from '../core/shaders.js';

const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
const UP = V3(0, 1, 0);

/* ------------------------- curve sampling cache -------------------------
 * CatmullRomCurve3.getPoint() allocates internally and arc-length lookups
 * are needed thousands of times per frame during build. Sampling every
 * generated curve once into flat tables removes all of that overhead.
 * ------------------------------------------------------------------------ */
const CURVE_N = 32;
const _curveSeen = new WeakSet();
function curveTables(curve) {
  if (_curveSeen.has(curve)) throw new Error('MG: recursive curveTables call');
  _curveSeen.add(curve);
  try { return _tables(curve); } finally { _curveSeen.delete(curve); }
}
function _tables(curve) {
  if (curve.__mg) return curve.__mg;
  const n = CURVE_N;
  const P = new Float32Array((n + 1) * 3);
  const T = new Float32Array((n + 1) * 3);
  const len = new Float32Array(n + 1);
  const v = new THREE.Vector3();
  let total = 0;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    curve.getPoint(t, v);
    P[i * 3] = v.x; P[i * 3 + 1] = v.y; P[i * 3 + 2] = v.z;
    if (i > 0) {
      total += Math.hypot(P[i * 3] - P[(i - 1) * 3], P[i * 3 + 1] - P[(i - 1) * 3 + 1], P[i * 3 + 2] - P[(i - 1) * 3 + 2]);
    }
    len[i] = total;
  }
  for (let i = 0; i <= n; i++) {
    const a = Math.max(0, i - 1), b = Math.min(n, i + 1);
    let dx = P[b * 3] - P[a * 3], dy = P[b * 3 + 1] - P[a * 3 + 1], dz = P[b * 3 + 2] - P[a * 3 + 2];
    const l = Math.hypot(dx, dy, dz) || 1;
    T[i * 3] = dx / l; T[i * 3 + 1] = dy / l; T[i * 3 + 2] = dz / l;
  }
  const tab = { P, T, len, total, n };
  curve.__mg = tab;
  return tab;
}
/** point at normalised arc-length u ∈ [0,1] */
function cPoint(tab, u, out) {
  const target = clamp(u, 0, 1) * tab.total;
  const { len, P, n } = tab;
  let lo = 0, hi = n;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (len[mid] < target) lo = mid + 1; else hi = mid; }
  const i = Math.max(1, lo);
  const l0 = len[i - 1], l1 = len[i];
  const f = l1 > l0 ? (target - l0) / (l1 - l0) : 0;
  out.set(
    P[(i - 1) * 3] + (P[i * 3] - P[(i - 1) * 3]) * f,
    P[(i - 1) * 3 + 1] + (P[i * 3 + 1] - P[(i - 1) * 3 + 1]) * f,
    P[(i - 1) * 3 + 2] + (P[i * 3 + 2] - P[(i - 1) * 3 + 2]) * f);
  return out;
}
/** unit tangent at normalised arc-length u */
function cTangent(tab, u, out) {
  const i = Math.round(clamp(u, 0, 1) * tab.n) * 3;
  out.set(tab.T[i], tab.T[i + 1], tab.T[i + 2]);
  return out;
}

/* =====================================================================
 *  1. SKELETON
 * ===================================================================== */
function generateSkeleton(seed = 991) {
  const r = rng(seed);
  const branches = [];
  const leaves = [];
  const GOLDEN = Math.PI * (3 - Math.sqrt(5));

  function grow(opts) {
    const {
      origin, dir, length, radius, depth, birth, duration,
      curve = 0.32, children = 2, leafDensity = 1
    } = opts;

    const pts = [];
    const N = 8;
    let p = origin.clone();
    let d = dir.clone().normalize();
    const wanderAz = r() * TAU;
    const wander = V3(Math.cos(wanderAz), 0, Math.sin(wanderAz));
    const bendAxis = V3().crossVectors(d, wander);
    if (bendAxis.lengthSq() < 1e-6) bendAxis.set(1, 0, 0);
    bendAxis.normalize();
    const phase = r() * TAU;

    for (let i = 0; i <= N; i++) {
      pts.push(p.clone());
      const step = length / N;
      const t = i / N;
      const nd = d.clone()
        .addScaledVector(bendAxis, Math.sin(t * 2.6 + phase) * curve * 0.085)
        .addScaledVector(wander, Math.sin(t * 3.4 + phase * 1.7) * curve * 0.055)
        .addScaledVector(UP, (depth === 0 ? 0.055 : 0.030) * (1 - t * 0.6))
        .normalize();
      d = nd;
      p = p.clone().addScaledVector(d, step);
    }

    for (const p of pts) {
      if (!isFinite(p.x) || !isFinite(p.y) || !isFinite(p.z)) {
        throw new Error('MG: non-finite branch point at depth ' + depth);
      }
    }
    const curveObj = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.4);
    const tab = curveTables(curveObj);
    const br = {
      curve: curveObj, tab, radius, depth, birth, duration, length,
      points: pts, dir: dir.clone().normalize(), children: []
    };
    branches.push(br);

    /* ---- child branches ---- */
    const anchors = [];
    for (let c = 0; c < children; c++) {
      const t = depth === 0
        ? 0.48 + c * 0.19
        : 0.42 + (children > 1 ? (c / (children - 1)) * 0.52 : 0.2) + r() * 0.06;
      anchors.push(clamp(t, 0.22, 0.97));
    }
    anchors.sort((a, b) => a - b);

    for (let c = 0; c < anchors.length; c++) {
      const t = anchors[c];
      const idx = Math.min(N, Math.round(t * N));
      const anchor = pts[idx].clone();
      const tangent = cTangent(tab, t, new THREE.Vector3()).clone();
      const az = (c * GOLDEN + depth * 1.9 + r() * 0.6) % TAU;
      const ref = Math.abs(tangent.y) > 0.9 ? V3(1, 0, 0) : V3(0, 1, 0);
      const side = V3().crossVectors(tangent, ref).normalize();
      const side2 = V3().crossVectors(tangent, side).normalize();
      const spread = lerp(0.62, 1.18, r()) * (depth === 0 ? 0.9 : 1.12);
      const cdir = tangent.clone()
        .addScaledVector(side, Math.cos(az) * spread)
        .addScaledVector(side2, Math.sin(az) * spread)
        .addScaledVector(UP, 0.18 + r() * 0.24)
        .normalize();

      if (depth >= 3) continue;               // hard canopy limit: 4 generations
      const childLen = length * lerp(0.56, 0.76, r()) * (1 - t * 0.22);
      const childRad = radius * lerp(0.48, 0.64, r());
      const cBirth = birth + duration * (t * 0.80 + 0.12) + 0.2 + r() * 0.45;
      const child = grow({
        origin: anchor, dir: cdir, length: childLen, radius: childRad,
        depth: depth + 1, birth: cBirth,
        duration: Math.max(1.4, duration * lerp(0.55, 0.74, r())),
        curve: curve * lerp(1.0, 1.45, r()),
        // hard recursion limit: the canopy is shaped by branch count, not depth
        // depth-3 tips terminate; depth 4+ would explode the branch count
        children: depth === 0 ? 4 : (depth === 1 ? (c === 0 ? 3 : 2) : (r() < 0.62 ? 2 : 1)),
        leafDensity
      });
      br.children.push({ branch: child, t, anchor, tangent });
    }

    /* ---- leaflets ---- */
    const nLeaves = Math.round((depth >= 3 ? 26 : depth === 2 ? 26 : depth === 1 ? 11 : 5) * leafDensity);
    for (let i = 0; i < nLeaves; i++) {
      const t = lerp(0.20, 1.0, (i + 0.15 + r() * 0.8) / nLeaves);
      const pos = cPoint(tab, t, new THREE.Vector3());
      const tan = cTangent(tab, t, new THREE.Vector3()).clone();
      const ref = Math.abs(tan.y) > 0.9 ? V3(1, 0, 0) : V3(0, 1, 0);
      const side = V3().crossVectors(tan, ref).normalize();
      const side2 = V3().crossVectors(tan, side).normalize();
      const az = (i * GOLDEN + depth * 2.7 + r() * 2) % TAU;
      const outward = side.clone().multiplyScalar(Math.cos(az))
        .addScaledVector(side2, Math.sin(az))
        .addScaledVector(tan, 0.35 + r() * 0.4)
        .addScaledVector(UP, 0.14 + r() * 0.34)
        .normalize();
      leaves.push({
        pos: pos.clone().addScaledVector(outward, radius * 0.85 + 0.004),
        dir: outward,
        scale: lerp(0.062, 0.115, r()) * (depth >= 2 ? 1.0 : 0.85),
        birth: birth + duration * clamp(t, 0, 1) * 0.88 + 0.3 + r() * 0.8,
        duration: lerp(1.0, 1.9, r()),
        seed: r(), tint: r()
      });
    }
    return br;
  }

  const trunk = grow({
    origin: V3(0, 0.300, 0),
    dir: V3(0.030, 1, 0.018).normalize(),
    length: 0.80, radius: 0.056, depth: 0,
    birth: T.trunk0, duration: T.trunk1 - T.trunk0,
    curve: 0.32, children: 4, leafDensity: 0.6
  });

  return { trunk, branches, leaves };
}

/* =====================================================================
 *  2. TUBE BUILDER
 * ===================================================================== */
function buildTube(curve, {
  tubular = 32, radial = 9, radiusFn, birthFn, durFn,
  radialNoise = 0, noiseScale = 6, capStart = true
}) {
  const tab = curveTables(curve);
  // parallel-transport frames: stable, no flipping, no allocation
  const tangents = [], normals = [], binormals = [];
  {
    const t0 = cTangent(tab, 0, new THREE.Vector3()).clone();
    let n0 = new THREE.Vector3(0, 1, 0).cross(t0);
    if (n0.lengthSq() < 1e-8) n0 = new THREE.Vector3(1, 0, 0).cross(t0);
    n0.normalize();
    tangents.push(t0.clone()); normals.push(n0.clone());
    binormals.push(new THREE.Vector3().crossVectors(t0, n0).normalize());
  }
  for (let i = 1; i <= tubular; i++) {
    const tPrev = tangents[i - 1];
    const t = cTangent(tab, i / tubular, new THREE.Vector3()).clone();
    const axis = new THREE.Vector3().crossVectors(tPrev, t);
    const n = normals[i - 1].clone();
    if (axis.lengthSq() > 1e-12) {
      const ang = Math.atan2(axis.length(), tPrev.dot(t));
      n.applyAxisAngle(axis.normalize(), ang);
    }
    n.addScaledVector(t, -n.dot(t)).normalize();
    tangents.push(t); normals.push(n);
    binormals.push(new THREE.Vector3().crossVectors(t, n).normalize());
  }

  const pos = [], nor = [], uv = [], aT = [], aBirth = [], aDur = [];
  const idx = [];
  const P = new THREE.Vector3();

  const push = (x, y, z, nx, ny, nz, u, v, t, b, d) => {
    pos.push(x, y, z); nor.push(nx, ny, nz); uv.push(u, v);
    aT.push(t); aBirth.push(b); aDur.push(d);
  };

  for (let i = 0; i <= tubular; i++) {
    const t = i / tubular;
    cPoint(tab, t, P);
    const N = normals[i], B = binormals[i];
    const rad = radiusFn(t);
    const birth = birthFn(t);
    const dur = durFn(t);
    for (let j = 0; j <= radial; j++) {
      const v = j / radial;
      const ang = v * TAU;
      const sin = Math.sin(ang), cos = -Math.cos(ang);
      const nx = cos * N.x + sin * B.x;
      const ny = cos * N.y + sin * B.y;
      const nz = cos * N.z + sin * B.z;
      let rr = rad;
      if (radialNoise > 0) {
        // ridged fbm -> bark-like longitudinal flutes
        const n1 = fbm3(nx * noiseScale, ny * noiseScale, nz * noiseScale + t * 1.5, 3);
        const n2 = fbm3(t * 9.0, v * noiseScale * 0.7, 3.7, 2);
        rr *= 1 + (n1 * 0.7 + n2 * 0.5) * radialNoise;
      }
      const l = Math.hypot(nx, ny, nz) || 1;
      push(P.x + rr * nx / l, P.y + rr * ny / l, P.z + rr * nz / l,
        nx / l, ny / l, nz / l, v * 1.6, t * 5.0, t, birth, dur);
    }
  }
  // start cap
  if (capStart) {
    const c = curveTables(curve).P;
    const b0 = birthFn(0), d0 = durFn(0);
    const ci = pos.length / 3;
    const tg = tangents[0];
    push(c[0], c[1], c[2], -tg.x, -tg.y, -tg.z, 0.5, 0, 0, b0, d0);
    for (let j = 0; j < radial; j++) {
      idx.push(ci, j + 1, j);
    }
  }
  for (let i = 1; i <= tubular; i++) {
    for (let j = 1; j <= radial; j++) {
      const a = (radial + 1) * (i - 1) + (j - 1);
      const b = (radial + 1) * i + (j - 1);
      const c = (radial + 1) * i + j;
      const d = (radial + 1) * (i - 1) + j;
      idx.push(a, b, d, b, c, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('aT', new THREE.Float32BufferAttribute(aT, 1));
  g.setAttribute('aBirth', new THREE.Float32BufferAttribute(aBirth, 1));
  g.setAttribute('aDur', new THREE.Float32BufferAttribute(aDur, 1));
  g.setIndex(idx);
  return g;
}

/* =====================================================================
 *  3. GROWTH MATERIAL WRAPPER
 * ===================================================================== */
function growify(mat, { frag = '', key = 'grow' } = {}) {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = M.GLOBAL.uTime;
    shader.uniforms.uWind = M.GLOBAL.uWind;
    mat.userData.uniforms = shader.uniforms;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute float aT; attribute float aBirth; attribute float aDur;
        uniform float uTime; uniform float uWind;
        varying float vGrow; varying float vT;
        varying vec3 vGrowWorld;
        ${GLSL_NOISE}
        ${GLSL_UTIL}
        ${M_GLSL()}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        float gf = clamp((uTime - aBirth) / max(aDur, 0.0001), 0.0, 1.0);
        gf = gf * gf * (3.0 - 2.0 * gf);
        vGrow = gf; vT = aT;
        float over = aT - gf;
        if (over > 0.0) { transformed *= 1.0 - mgSaturate(over * 18.0); }
        // subtle life: the grown surface breathes
        transformed += normal * sin(uTime * 0.8 + aT * 6.0 + aBirth * 3.0) * 0.0011 * gf;
      `)
      .replace('#include <project_vertex>', `#include <project_vertex>
        vGrowWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying float vGrow; varying float vT; varying vec3 vGrowWorld;
        uniform float uTime; uniform float uWind;
        ${GLSL_NOISE}
        ${GLSL_UTIL}
        ${M_GLSL()}`)
      .replace('#include <dithering_fragment>', `#include <dithering_fragment>\n${frag}`);
  };
  mat.customProgramCacheKey = () => key;
  M.register(mat);
  return mat;
}

/* =====================================================================
 *  4. BUILD
 * ===================================================================== */
export function buildTree(scene) {
  const { trunk, branches, leaves } = generateSkeleton(991);

  const bark = barkMaps();
  const leafTex = leafMaps();
  const brass = brassMaps();
  const steel = steelMaps();

  const root = new THREE.Group();
  root.name = 'tree';
  scene.add(root);

  /* ---------------- organic skin ---------------- */
  const organicGeos = [];
  let maxDepth = 0;
  for (const b of branches) {
    maxDepth = Math.max(maxDepth, b.depth);
    const segs = Math.round(clamp(b.length * 92, 16, 60));
    const radSeg = b.depth === 0 ? 16 : (b.depth === 1 ? 11 : 8);
    organicGeos.push(buildTube(b.curve, {
      tubular: segs,
      radial: radSeg,
      radiusFn: (t) => Math.max(0.0042, b.radius * Math.pow(1 - t * 0.80, 0.85)) * (1 + Math.sin(t * 7 + b.birth) * 0.035),
      birthFn: (t) => b.birth + b.duration * t * 0.84,
      durFn: () => Math.max(0.5, b.duration * 0.30),
      radialNoise: b.depth === 0 ? 0.085 : 0.05,
      noiseScale: b.depth === 0 ? 4.5 : 8
    }));
  }
  const organicGeo = mergeGeometries(organicGeos, false);

  const matBark = M.pbr({
    map: bark.map, normalMap: bark.normalMap, roughnessMap: bark.roughnessMap,
    color: 0xc8b49a, roughness: 0.80, metalness: 0.05,
    normalScale: new THREE.Vector2(1.2, 1.2), envMapIntensity: 0.75
  });
  growify(matBark, {
    key: 'barkmat',
    frag: /* glsl */`
      float mossN = mfbm(vGrowWorld * 22.0, 3);
      float mm = smoothstep(0.40, 0.74, mossN) * smoothstep(0.9, 0.3, vGrowWorld.y);
      gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(0.13, 0.25, 0.11), mm * 0.55);
      float rim = pow(1.0 - mgSaturate(dot(normalize(vViewPosition), normal)), 2.5);
      gl_FragColor.rgb += vec3(0.34, 0.22, 0.10) * rim * 0.55;
      // lift the shadow side so the silhouette never dissolves into the room
      gl_FragColor.rgb += vec3(0.055, 0.062, 0.070) * (1.0 - clamp(max(gl_FragColor.r, max(gl_FragColor.g, gl_FragColor.b)), 0.0, 1.0));
    `
  });
  const organicMesh = new THREE.Mesh(organicGeo, matBark);
  organicMesh.castShadow = true;
  organicMesh.receiveShadow = true;
  root.add(organicMesh);

  /* ---------------- mechanical skin ---------------- */
  const collarParts = [], jointParts = [], cableParts = [];
  const sideOf = (tan) => {
    const ref = Math.abs(tan.y) > 0.9 ? V3(1, 0, 0) : V3(0, 1, 0);
    const s1 = V3().crossVectors(tan, ref).normalize();
    const s2 = V3().crossVectors(tan, s1).normalize();
    return [s1, s2];
  };

  for (const b of branches) {
    const tab = curveTables(b.curve);
    const len = tab.total;
    const spacing = b.depth === 0 ? 0.048 : 0.058;
    const nCollars = Math.max(2, Math.round(len / spacing));
    const qTmp = new THREE.Quaternion();

    for (let i = 0; i < nCollars; i++) {
      const t = (i + 0.5) / nCollars;
      const p = cPoint(tab, t, new THREE.Vector3());
      const tan = cTangent(tab, t, new THREE.Vector3()).clone();
      const rad = Math.max(0.0042, b.radius * Math.pow(1 - t * 0.80, 0.85));
      const birth = b.birth + b.duration * t * 0.84;
      const dur = Math.max(0.5, b.duration * 0.30);
      qTmp.setFromUnitVectors(UP, tan);

      const ring = new THREE.TorusGeometry(rad * 1.12, Math.max(0.0014, rad * 0.13), 6, b.depth === 0 ? 18 : 11);
      ring.rotateX(Math.PI / 2);
      ring.applyQuaternion(qTmp);
      ring.translate(p.x, p.y, p.z);
      tagGrowth(ring, birth, dur, t, b.birth + b.duration * 0.84);
      collarParts.push(ring);

      if (b.depth <= 1 && i % 2 === 0) {
        const [s1, s2] = sideOf(tan);
        for (let k = 0; k < 4; k++) {
          const a = (k / 4) * TAU + t * 4.0;
          const dirv = s1.clone().multiplyScalar(Math.cos(a)).addScaledVector(s2, Math.sin(a));
          const bolt = new THREE.CylinderGeometry(rad * 0.15, rad * 0.18, rad * 0.26, 6);
          bolt.applyQuaternion(qTmp);
          const bp = p.clone().addScaledVector(dirv, rad * 1.26);
          bolt.translate(bp.x, bp.y, bp.z);
          tagGrowth(bolt, birth, dur, t, b.birth + b.duration * 0.84);
          collarParts.push(bolt);
        }
      }
    }

    // helical cable on deeper branches
    if (b.depth >= 2) {
      const turns = Math.max(2, Math.round(len / 0.075));
      const steps = Math.min(220, turns * 6);
      const pts = [];
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const p = cPoint(tab, t, new THREE.Vector3());
        const tan = cTangent(tab, t, new THREE.Vector3()).clone();
        const [s1, s2] = sideOf(tan);
        const a1 = V3().crossVectors(tan, s1).normalize();
        const a2 = V3().crossVectors(tan, a1).normalize();
        const ang = t * TAU * turns;
        const rad = Math.max(0.0042, b.radius * Math.pow(1 - t * 0.80, 0.85)) * 1.24 + 0.0018;
        pts.push(p.clone().addScaledVector(a1, Math.cos(ang) * rad).addScaledVector(a2, Math.sin(ang) * rad));
      }
      const cable = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), steps,
        Math.max(0.0011, b.radius * 0.062), 4, false);
      tagTubeGrowth(cable, steps, b.birth, b.duration);
      cableParts.push(cable);
    }

    // fork knuckles + clevis plates
    for (const c of b.children) {
      const rad = c.branch.radius * 1.22;
      const birth = c.branch.birth - 0.25;
      const dur = 0.7;
      const kn = new THREE.SphereGeometry(rad, 10, 8);
      tagGrowth(kn, birth, dur, 0, c.branch.birth);
      kn.translate(c.anchor.x, c.anchor.y, c.anchor.z);
      jointParts.push(kn);

      const plate = new THREE.BoxGeometry(rad * 2.0, rad * 0.38, rad * 1.2);
      plate.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, c.tangent));
      tagGrowth(plate, birth, dur, 0, c.branch.birth);
      plate.translate(c.anchor.x, c.anchor.y, c.anchor.z);
      jointParts.push(plate);
    }
  }

  /* ---- root flare gripping the seed crown ---- */
  {
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU + 0.32;
      const claw = new THREE.BoxGeometry(0.013, 0.062, 0.022);
      claw.translate(0, 0.038, 0);
      claw.applyQuaternion(new THREE.Quaternion().setFromEuler(
        new THREE.Euler(0.32 * Math.cos(a), 0, -0.32 * Math.sin(a))));
      tagGrowth(claw, T.trunk0 - 0.5, 1.2, 0, T.trunk0);
      claw.translate(Math.cos(a) * 0.050, 0.300, Math.sin(a) * 0.050);
      jointParts.push(claw);
    }
    const ring = new THREE.TorusGeometry(0.060, 0.0095, 8, 30);
    ring.rotateX(Math.PI / 2);
    tagGrowth(ring, T.trunk0 - 0.6, 1.2, 0, T.trunk0);
    ring.translate(0, 0.304, 0);
    collarParts.push(ring);
  }

  const matCollar = M.pbr({
    map: brass.map, normalMap: brass.normalMap, roughnessMap: brass.roughnessMap,
    color: 0xc49a5c, roughness: 0.34, metalness: 1.0, envMapIntensity: 1.15
  });
  const matJoint = M.pbr({
    map: steel.map, normalMap: steel.normalMap, roughnessMap: steel.roughnessMap,
    color: 0x8b9198, roughness: 0.40, metalness: 1.0, envMapIntensity: 1.05
  });
  const matCable = M.pbr({ color: 0x39332e, roughness: 0.62, metalness: 0.6 });

  growify(matCollar, {
    key: 'collarmat',
    frag: `gl_FragColor.rgb += vec3(0.10,0.07,0.03) * vGrow * 0.5;`
  });
  growify(matJoint, { key: 'jointmat' });
  growify(matCable, { key: 'cablemat' });

  const collarGeo = collarParts.length ? mergeGeometries(collarParts, false) : null;
  const jointGeo = jointParts.length ? mergeGeometries(jointParts, false) : null;
  const cableGeo = cableParts.length ? mergeGeometries(cableParts, false) : null;

  const mechMeshes = [];
  if (collarGeo) { const m = new THREE.Mesh(collarGeo, matCollar); m.castShadow = true; m.receiveShadow = true; root.add(m); mechMeshes.push(m); }
  if (jointGeo) { const m = new THREE.Mesh(jointGeo, matJoint); m.castShadow = true; m.receiveShadow = true; root.add(m); mechMeshes.push(m); }
  if (cableGeo) { const m = new THREE.Mesh(cableGeo, matCable); m.castShadow = true; root.add(m); mechMeshes.push(m); }

  /* ---------------- leaflets ---------------- */
  const leafGeo = new THREE.PlaneGeometry(1, 1.45, 3, 4);
  {
    const p = leafGeo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i);
      p.setZ(i, -(x * x) * 0.62 + Math.pow(clamp(y + 0.725, 0, 1.45) / 1.45, 2) * 0.11);
    }
    leafGeo.computeVertexNormals();
  }
  const NL = leaves.length;
  const aOffset = new Float32Array(NL * 3), aDir = new Float32Array(NL * 3), aAxis = new Float32Array(NL * 3);
  const aBirth = new Float32Array(NL), aDuration = new Float32Array(NL);
  const aScale = new Float32Array(NL), aSeed = new Float32Array(NL), aTint = new Float32Array(NL);
  const refX = V3(1, 0, 0);
  for (let i = 0; i < NL; i++) {
    const L = leaves[i];
    aOffset[i * 3] = L.pos.x; aOffset[i * 3 + 1] = L.pos.y; aOffset[i * 3 + 2] = L.pos.z;
    const d = L.dir.clone().normalize();
    aDir[i * 3] = d.x; aDir[i * 3 + 1] = d.y; aDir[i * 3 + 2] = d.z;
    const ax = V3().crossVectors(d, Math.abs(d.y) > 0.9 ? refX : UP);
    if (ax.lengthSq() < 1e-8) ax.set(1, 0, 0);
    ax.normalize();
    aAxis[i * 3] = ax.x; aAxis[i * 3 + 1] = ax.y; aAxis[i * 3 + 2] = ax.z;
    aBirth[i] = L.birth; aDuration[i] = L.duration;
    aScale[i] = L.scale; aSeed[i] = L.seed; aTint[i] = L.tint;
  }
  leafGeo.setAttribute('aOffset', new THREE.InstancedBufferAttribute(aOffset, 3));
  leafGeo.setAttribute('aDir', new THREE.InstancedBufferAttribute(aDir, 3));
  leafGeo.setAttribute('aAxis', new THREE.InstancedBufferAttribute(aAxis, 3));
  leafGeo.setAttribute('aBirth', new THREE.InstancedBufferAttribute(aBirth, 1));
  leafGeo.setAttribute('aDuration', new THREE.InstancedBufferAttribute(aDuration, 1));
  leafGeo.setAttribute('aScale', new THREE.InstancedBufferAttribute(aScale, 1));
  leafGeo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(aSeed, 1));
  leafGeo.setAttribute('aTint', new THREE.InstancedBufferAttribute(aTint, 1));

  const matLeaf = M.leafMaterial(leafTex);
  const leafMesh = new THREE.InstancedMesh(leafGeo, matLeaf, NL);
  leafMesh.frustumCulled = false;
  leafMesh.castShadow = true;
  {
    const id = new THREE.Matrix4();
    for (let i = 0; i < NL; i++) leafMesh.setMatrixAt(i, id);
    leafMesh.instanceMatrix.needsUpdate = true;
  }
  root.add(leafMesh);

  /* ---------------- canopy tufts ---------------- */
  const canopy = (() => {
    const list = [];
    const rr = rng(31337);
    for (const b of branches) {
      if (b.depth < 2) continue;
      if (list.length > 5200) break;
      const n = 14 + Math.floor(rr() * 9);
      for (let i = 0; i < n; i++) {
        const t = 0.22 + rr() * 0.78;
        const p = cPoint(curveTables(b.curve), t, new THREE.Vector3());
        const tan = cTangent(curveTables(b.curve), t, new THREE.Vector3()).clone();
        const jit = V3(rr() - 0.5, rr() - 0.5, rr() - 0.5).multiplyScalar(0.05);
        list.push({
          pos: p.clone().add(jit).addScaledVector(tan, 0.015),
          birth: b.birth + b.duration * t + 0.4 + rr() * 1.1,
          dur: 1.1 + rr() * 1.3,
          scale: 0.055 + rr() * 0.062,
          seed: rr(), tint: rr()
        });
      }
    }
    const N = list.length;
    const geo = new THREE.PlaneGeometry(1, 1, 1, 1);
    const off = new Float32Array(N * 3), bir = new Float32Array(N), dur = new Float32Array(N);
    const sc = new Float32Array(N), sd = new Float32Array(N), ti = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const L = list[i];
      off[i * 3] = L.pos.x; off[i * 3 + 1] = L.pos.y; off[i * 3 + 2] = L.pos.z;
      bir[i] = L.birth; dur[i] = L.dur; sc[i] = L.scale; sd[i] = L.seed; ti[i] = L.tint;
    }
    geo.setAttribute('aOffset', new THREE.InstancedBufferAttribute(off, 3));
    geo.setAttribute('aBirth', new THREE.InstancedBufferAttribute(bir, 1));
    geo.setAttribute('aDuration', new THREE.InstancedBufferAttribute(dur, 1));
    geo.setAttribute('aScale', new THREE.InstancedBufferAttribute(sc, 1));
    geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(sd, 1));
    geo.setAttribute('aTint', new THREE.InstancedBufferAttribute(ti, 1));
    const mat = M.canopyMaterial(leafTex);
    const mesh = new THREE.InstancedMesh(geo, mat, N);
    mesh.frustumCulled = false;
    const id = new THREE.Matrix4();
    for (let i = 0; i < N; i++) mesh.setMatrixAt(i, id);
    mesh.instanceMatrix.needsUpdate = true;
    root.add(mesh);
    return { mesh, count: N };
  })();

  /* ---------------- ground roots ---------------- */
  const rootGeos = [];
  {
    const rr = rng(555);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU + rr() * 0.5;
      const len = 0.10 + rr() * 0.10;
      const pts = [];
      for (let k = 0; k <= 5; k++) {
        const t = k / 5;
        const rad = 0.028 + t * len;
        pts.push(V3(Math.cos(a) * rad, 0.300 - t * t * 0.292 + 0.003, Math.sin(a) * rad * 0.9));
      }
      const c = new THREE.CatmullRomCurve3(pts);
      rootGeos.push(buildTube(c, {
        tubular: 16, radial: 7,
        radiusFn: (t) => 0.019 * (1 - t * 0.78) + 0.0035,
        birthFn: () => T.trunk0 - 0.35, durFn: () => 1.8,
        radialNoise: 0.14, noiseScale: 7
      }));
    }
  }
  const rootGeo = mergeGeometries(rootGeos, false);
  const rootMesh = new THREE.Mesh(rootGeo, matBark);
  rootMesh.castShadow = true; rootMesh.receiveShadow = true;
  root.add(rootMesh);

  /* ---------------- bounding info ---------------- */
  let height = 0, spread = 0;
  for (const b of branches) for (const p of b.points) {
    height = Math.max(height, p.y);
    spread = Math.max(spread, Math.hypot(p.x, p.z));
  }

  const stats = {
    branches: branches.length,
    leaves: NL,
    canopy: canopy.count,
    depth: maxDepth,
    height,
    spread,
    tris: (organicGeo.index ? organicGeo.index.count / 3 : 0) +
      (collarGeo ? collarGeo.index.count / 3 : 0) +
      (jointGeo ? jointGeo.index.count / 3 : 0) +
      (cableGeo ? cableGeo.index.count / 3 : 0)
  };

  return {
    root, trunk, branches, leaves,
    meshes: { organicMesh, leafMesh, canopy: canopy.mesh, ...Object.fromEntries(mechMeshes.map((m, i) => ['mech' + i, m])) },
    materials: { matBark, matCollar, matJoint, matCable, matLeaf },
    stats,
    update() { /* shader-driven */ }
  };
}

/* ------------------------------------------------------------------ */
/*  growth attribute helpers                                          */
/* ------------------------------------------------------------------ */
function tagGrowth(geo, birth, dur, tLocal, tRef) {
  const n = geo.attributes.position.count;
  const aT = new Float32Array(n), aB = new Float32Array(n), aD = new Float32Array(n);
  for (let i = 0; i < n; i++) { aT[i] = tLocal; aB[i] = birth; aD[i] = dur; }
  geo.setAttribute('aT', new THREE.BufferAttribute(aT, 1));
  geo.setAttribute('aBirth', new THREE.BufferAttribute(aB, 1));
  geo.setAttribute('aDur', new THREE.BufferAttribute(aD, 1));
  return geo;
}

/** TubeGeometry has (tubularSegments+1)*(radialSegments+1) verts in rings. */
function tagTubeGrowth(geo, tubular, birth, duration) {
  const pos = geo.attributes.position;
  const n = pos.count;
  const rings = tubular + 1;
  const per = Math.ceil(n / rings);
  const aT = new Float32Array(n), aB = new Float32Array(n), aD = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const ring = Math.floor(i / per);
    const t = clamp(ring / tubular, 0, 1);
    aT[i] = t;
    aB[i] = birth + duration * t * 0.84;
    aD[i] = Math.max(0.5, duration * 0.30);
  }
  geo.setAttribute('aT', new THREE.BufferAttribute(aT, 1));
  geo.setAttribute('aBirth', new THREE.BufferAttribute(aB, 1));
  geo.setAttribute('aDur', new THREE.BufferAttribute(aD, 1));
  return geo;
}