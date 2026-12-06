/**
 * THE MECHANICAL SEED.
 *
 * A brass armature sphere held by three latitude bands of hinged armour
 * petals. Beneath the petals: a rotating gear train, a gyroscope cage and
 * a luminous core. When it wakes, the bands unlock in sequence, the petals
 * hinge outward along their own axes, and a metal trunk extrudes upward
 * through the aperture.
 *
 * Petal geometry is authored in *seed space* with the hinge line running
 * east–west (X). Each petal lives in a yaw group, so the hinge axis is
 * always local X regardless of where the petal sits on the sphere.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { rng, TAU, clamp, lerp, smoothstep } from '../util/math.js';
import * as G from '../core/geometry.js';
import * as M from '../core/materials.js';
import { brassMaps, steelMaps, ironMaps, copperMaps, glowTexture } from '../core/textures.js';
import { T } from '../util/timeline.js';

const V3 = (x, y, z) => new THREE.Vector3(x, y, z);

/* ------------------------------------------------------------------ */
/*  Armour petal — parametric plate authored with hinge along X        */
/* ------------------------------------------------------------------ */
function armourPetal({ rIn = 0.148, rOut = 0.176, thick = 0.011, arcU = 1.30, arcV = 1.02, segU = 14, segV = 16 }) {
  const pos = [], nor = [], uv = [], idx = [];
  const rows = segV + 1, cols = segU + 1;

  // surface point: u across azimuth, v up the polar angle
  //   v = 0 -> equator plane (y=0), v = 1 -> pole
  const surf = (u, v, rad) => {
    const polar = arcV * Math.pow(v, 0.94);         // 0..arcV from equator
    const wSpan = arcU * lerp(1.0, 0.42, Math.pow(v, 1.5));
    const az = (u - 0.5) * wSpan;
    const cp = Math.cos(polar), sp = Math.sin(polar);
    return V3(Math.sin(az) * cp * rad, sp * rad, Math.cos(az) * cp * rad);
  };

  const build = (rad, flip) => {
    const start = pos.length / 3;
    for (let j = 0; j < rows; j++) {
      const v = j / segV;
      for (let i = 0; i < cols; i++) {
        const u = i / segU;
        const p = surf(u, v, rad);
        pos.push(p.x, p.y, p.z);
        const n = p.clone().normalize();
        nor.push(n.x * (flip ? -1 : 1), n.y * (flip ? -1 : 1), n.z * (flip ? -1 : 1));
        uv.push(u, 1 - v);
      }
    }
    for (let j = 0; j < segV; j++) {
      for (let i = 0; i < segU; i++) {
        const a = start + j * cols + i, b = a + 1, c = a + cols, d = c + 1;
        if (flip) idx.push(a, b, c, b, d, c); else idx.push(a, c, b, b, c, d);
      }
    }
    return start;
  };

  const o = build(rOut, false);
  const inn = build(rIn, true);
  // rim walls
  const rimQuad = (a0, b0, a1, b1) => idx.push(a0, a1, b0, a1, b1, b0);
  for (let i = 0; i < segU; i++) {
    rimQuad(o + i, inn + i, o + i + 1, inn + i + 1);                                  // bottom edge
    rimQuad(o + segV * cols + i, inn + segV * cols + i, o + segV * cols + i + 1, inn + segV * cols + i + 1); // top edge
  }
  for (let j = 0; j < segV; j++) {
    rimQuad(o + j * cols, inn + j * cols, o + (j + 1) * cols, inn + (j + 1) * cols);
    rimQuad(o + j * cols + segU, inn + j * cols + segU, o + (j + 1) * cols + segU, inn + (j + 1) * cols + segU);
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/* Decorative rib + rivet strip merged onto a petal */
function petalDetail(rIn, rOut, arcU, arcV) {
  const parts = [];
  const surf = (u, v, rad) => {
    const polar = arcV * Math.pow(v, 0.94);
    const wSpan = arcU * lerp(1.0, 0.42, Math.pow(v, 1.5));
    const az = (u - 0.5) * wSpan;
    const cp = Math.cos(polar), sp = Math.sin(polar);
    return V3(Math.sin(az) * cp * rad, sp * rad, Math.cos(az) * cp * rad);
  };
  // central rib
  for (let i = 0; i < 10; i++) {
    const v0 = i / 10, v1 = (i + 1) / 10;
    const a = surf(0.5, v0, rOut + 0.004), b = surf(0.5, v1, rOut + 0.004);
    const dir = b.clone().sub(a);
    const len = dir.length();
    const cyl = new THREE.CylinderGeometry(0.0042, 0.0052, len, 6);
    const mid = a.clone().add(b).multiplyScalar(0.5);
    const q = new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), dir.clone().normalize());
    const m = new THREE.Matrix4().compose(mid, q, V3(1, 1, 1));
    cyl.applyMatrix4(m);
    parts.push(cyl);
  }
  // horizontal band
  {
    const pts = [];
    for (let i = 0; i <= 8; i++) pts.push(surf(i / 8, 0.30, rOut + 0.003));
    const curve = new THREE.CatmullRomCurve3(pts);
    parts.push(new THREE.TubeGeometry(curve, 12, 0.0032, 5, false));
  }
  // rivets
  const riv = new THREE.SphereGeometry(0.0038, 6, 5);
  for (const [u, v] of [[0.18, 0.16], [0.82, 0.16], [0.22, 0.62], [0.78, 0.62], [0.5, 0.90], [0.5, 0.06]]) {
    const p = surf(u, v, rOut + 0.004);
    const c = riv.clone();
    c.translate(p.x, p.y, p.z);
    parts.push(c);
  }
  riv.dispose();
  return mergeGeometries(parts, false);
}

/* ------------------------------------------------------------------ */
export function buildSeed(scene) {
  const root = new THREE.Group();
  root.name = 'seed';
  scene.add(root);

  const brass = brassMaps();
  const steel = steelMaps();
  const iron = ironMaps();

  const matBrass = M.shellMaterial(brass, { color: 0xc9a262, rough: 0.31, metal: 1.0 });
  const matSteel = M.shellMaterial(steel, { color: 0x8f959c, rough: 0.38, metal: 1.0 });
  const matIron = M.shellMaterial(iron, { color: 0x6d6864, rough: 0.55, metal: 0.92 });
  const matCopper = M.pbr({
    ...M.pbr({}), color: 0xb8703f, roughness: 0.3, metalness: 1.0, envMapIntensity: 1.3
  });
  const matDark = M.pbr({ color: 0x24211e, roughness: 0.62, metalness: 0.7 });
  const matGlow = M.coreMaterial();
  const matSeam = M.seamMaterial();

  /* ---------------- base plate the seed rests on ---------------- */
  const base = new THREE.Group(); root.add(base);
  {
    const disc = new THREE.CylinderGeometry(0.205, 0.225, 0.016, 40);
    const m = new THREE.Mesh(disc, matIron); m.position.y = 0.008; m.castShadow = m.receiveShadow = true; base.add(m);
    const ring = new THREE.TorusGeometry(0.196, 0.008, 8, 44);
    const rm = new THREE.Mesh(ring, matBrass); rm.rotation.x = Math.PI / 2; rm.position.y = 0.017; rm.castShadow = true; base.add(rm);
    // radial slots / index marks
    const mark = new THREE.BoxGeometry(0.028, 0.004, 0.008);
    const im = new THREE.InstancedMesh(mark, matSteel, 24);
    const mtx = new THREE.Matrix4(), q = new THREE.Quaternion();
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * TAU;
      q.setFromEuler(new THREE.Euler(0, -a, 0));
      mtx.compose(V3(Math.cos(a) * 0.176, 0.017, Math.sin(a) * 0.176), q, V3(1, 1, 1));
      im.setMatrixAt(i, mtx);
    }
    im.instanceMatrix.needsUpdate = true; im.castShadow = true; base.add(im);
    // three feet
    const foot = new THREE.CylinderGeometry(0.018, 0.024, 0.012, 10);
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * TAU + 0.5;
      const f = new THREE.Mesh(foot, matDark);
      f.position.set(Math.cos(a) * 0.19, 0.004, Math.sin(a) * 0.19);
      f.castShadow = true; base.add(f);
    }
    // engraved nameplate
    const plate = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.003, 0.028), matBrass);
    plate.position.set(0, 0.0175, 0.155); plate.castShadow = true; base.add(plate);
  }

  /* ---------------- armature sphere (static lattice) ---------------- */
  const SEED_Y = 0.215;             // centre height above the bench
  const body = new THREE.Group();
  body.position.y = SEED_Y;
  root.add(body);

  const R_OUT = 0.176, R_IN = 0.150;
  const lattice = new THREE.Group(); body.add(lattice);
  {
    // meridional ribs
    const ribParts = [];
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI; // half turns
      const pts = [];
      for (let i = 0; i <= 22; i++) {
        const t = (i / 22) * Math.PI;
        const rr = 0.163 + Math.sin(t) * 0.004;
        pts.push(V3(Math.sin(t) * Math.cos(a) * rr, Math.cos(t) * rr, Math.sin(t) * Math.sin(a) * rr));
      }
      const curve = new THREE.CatmullRomCurve3(pts);
      ribParts.push(new THREE.TubeGeometry(curve, 30, 0.0055, 6, false));
    }
    // latitude rings
    for (const [yy, rr] of [[0.0, 0.1655], [0.070, 0.150], [-0.070, 0.150]]) {
      const t = new THREE.TorusGeometry(rr, 0.0052, 6, 46);
      t.rotateX(Math.PI / 2); t.translate(0, yy, 0);
      ribParts.push(t);
    }
    const ribGeo = mergeGeometries(ribParts, false);
    const ribMesh = new THREE.Mesh(ribGeo, matSteel);
    ribMesh.castShadow = true; ribMesh.receiveShadow = true;
    lattice.add(ribMesh);

    // glowing seam lines that show through the shell gaps
    const seamParts = [];
    for (const [yy, rr] of [[0.0, 0.169], [0.070, 0.1535], [-0.070, 0.1535]]) {
      const t = new THREE.TorusGeometry(rr, 0.0016, 4, 60);
      t.rotateX(Math.PI / 2); t.translate(0, yy, 0);
      seamParts.push(t);
    }
    const seamMesh = new THREE.Mesh(mergeGeometries(seamParts, false), matSeam);
    lattice.add(seamMesh);
  }

  /* ---------------- gear train inside ---------------- */
  const gears = [];
  {
    const specs = [
      { r: 0.062, t: 26, th: 0.010, y: -0.055, spokes: 5, dir: 1, mat: matBrass },
      { r: 0.044, t: 18, th: 0.009, y: -0.012, spokes: 4, dir: -1, mat: matSteel },
      { r: 0.070, t: 30, th: 0.011, y: 0.036, spokes: 6, dir: 1, mat: matBrass },
      { r: 0.032, t: 13, th: 0.008, y: 0.086, spokes: 0, dir: -1, mat: matCopper },
      { r: 0.050, t: 21, th: 0.009, y: -0.098, spokes: 4, dir: -1, mat: matIron }
    ];
    for (const s of specs) {
      const g = G.gearGeometry({ teeth: s.t, radius: s.r, thickness: s.th, bore: 0.26, spokes: s.spokes, bevel: 0.0016 });
      const mesh = new THREE.Mesh(g, s.mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.y = s.y;
      mesh.castShadow = true;
      // offset each gear slightly so they read as a stack of plates
      mesh.position.x = (s.y * 0.22);
      body.add(mesh);
      gears.push({ mesh, speed: s.dir * (0.9 / s.r) * 0.55, base: mesh.rotation.z, phase: s.y * 12 });
    }
    // vertical drive shaft
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.0075, 0.0075, 0.24, 10), matSteel);
    shaft.position.set(0.004, 0.0, 0);
    body.add(shaft);
    const shaftGear = new THREE.Mesh(
      G.gearGeometry({ teeth: 16, radius: 0.030, thickness: 0.009, bore: 0.3 }), matBrass);
    shaftGear.rotation.x = -Math.PI / 2; shaftGear.position.y = 0.062;
    body.add(shaftGear);
    gears.push({ mesh: shaftGear, speed: 1.9, base: 0, phase: 0 });
  }

  /* ---------------- gyroscope cage ---------------- */
  const gyro = new THREE.Group(); body.add(gyro);
  const gyroRings = [];
  {
    const radii = [0.108, 0.092, 0.076];
    const mats = [matBrass, matSteel, matCopper];
    for (let i = 0; i < 3; i++) {
      const t = new THREE.TorusGeometry(radii[i], 0.0042, 6, 60);
      const m = new THREE.Mesh(t, mats[i]);
      m.castShadow = true;
      gyro.add(m);
      gyroRings.push(m);
      // pivots
      const piv = new THREE.Mesh(new THREE.SphereGeometry(0.008, 8, 6), matDark);
      const a = i * 2.1;
      piv.position.set(Math.cos(a) * radii[i], 0, Math.sin(a) * radii[i]);
      gyro.add(piv);
    }
  }

  /* ---------------- luminous core ---------------- */
  const core = new THREE.Group(); body.add(core);
  const coreMesh = new THREE.Mesh(new THREE.IcosahedronGeometry(0.052, 3), matGlow);
  core.add(coreMesh);
  const coreShell = new THREE.Mesh(new THREE.IcosahedronGeometry(0.062, 1), matSeam);
  core.add(coreShell);
  // inner filaments
  {
    const fil = [];
    const rr = rng(404);
    for (let i = 0; i < 14; i++) {
      const a = rr() * TAU, b = Math.acos(rr() * 2 - 1);
      const dir = V3(Math.sin(b) * Math.cos(a), Math.cos(b), Math.sin(b) * Math.sin(a));
      const pts = [];
      for (let k = 0; k <= 6; k++) {
        const t = k / 6;
        pts.push(dir.clone().multiplyScalar(0.02 + t * 0.055)
          .add(V3(Math.sin(t * 6 + i) * 0.008, Math.cos(t * 5 + i) * 0.008, Math.sin(t * 4 - i) * 0.008)));
      }
      fil.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 12, 0.0016, 4, false));
    }
    const fm = new THREE.Mesh(mergeGeometries(fil, false), matSeam);
    core.add(fm);
  }

  // halo sprite
  const haloMat = new THREE.SpriteMaterial({
    map: glowTexture(256, 2.2),
    color: 0xffb765, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0
  });
  const halo = new THREE.Sprite(haloMat);
  halo.scale.setScalar(0.44);
  body.add(halo);

  /* ---------------- armour petals ---------------- */
  const petals = [];
  const BANDS = [
    { v0: 0.045, v1: 0.62, count: 6, delay: T.shell1, sweep: 1.30, tilt: -0.06, mat: matBrass, rr: 1.0 },
    { v0: 0.66, v1: 1.24, count: 5, delay: T.shell2, sweep: 1.16, tilt: 0.10, mat: matSteel, rr: 0.98 },
    { v0: -0.60, v1: -0.045, count: 6, delay: T.shell3, sweep: 1.30, tilt: 0.06, mat: matBrass, rr: 1.0 }
  ];

  for (const band of BANDS) {
    const arcV = Math.abs(band.v1 - band.v0);
    const geo = armourPetal({ rIn: R_IN, rOut: R_OUT * band.rr, arcU: band.sweep, arcV, segU: 13, segV: 15 });
    const det = petalDetail(R_OUT * band.rr, R_OUT * band.rr, band.sweep, arcV);
    // place detail relative to band start
    det.translate(0, 0, 0);
    const detGeo = mergeGeometries([det], false);

    for (let i = 0; i < band.count; i++) {
      const yaw = (i / band.count) * TAU + (band.count === 5 ? 0.32 : 0);
      const pivot = new THREE.Group();
      pivot.rotation.y = yaw;
      body.add(pivot);

      const hinge = new THREE.Group();
      // hinge sits at the petal's lower edge
      const hingeY = Math.sin(Math.min(band.v0, band.v1)) * R_OUT * band.rr;
      const hingeZ = Math.cos(Math.min(band.v0, band.v1)) * R_OUT * band.rr;
      hinge.position.set(0, hingeY, hingeZ);
      pivot.add(hinge);

      const inner = new THREE.Group();
      inner.position.set(0, -hingeY, -hingeZ);
      hinge.add(inner);

      const mesh = new THREE.Mesh(geo, band.mat);
      mesh.castShadow = true; mesh.receiveShadow = true;
      inner.add(mesh);
      const dm = new THREE.Mesh(detGeo, matCopper);
      dm.castShadow = true;
      inner.add(dm);

      // hinge knuckle
      const kn = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.03, 8), matSteel);
      kn.rotation.z = Math.PI / 2;
      kn.position.copy(hinge.position);
      pivot.add(kn);

      petals.push({
        hinge, band, index: i,
        delay: band.delay + i * 0.16 + (band.v0 < 0 ? 0.1 : 0),
        open: band.tilt < 0 ? -1 : 1,
        dir: band.v0 < 0 ? -1 : 1,
        maxAngle: 1.30 + (i % 2) * 0.14
      });
    }
  }

  /* ---------------- crown / aperture ring ---------------- */
  const crown = new THREE.Group();
  crown.position.y = 0.128;
  body.add(crown);
  const crownParts = [];
  {
    const ring = new THREE.TorusGeometry(0.098, 0.009, 8, 40);
    ring.rotateX(Math.PI / 2);
    crownParts.push(ring);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU;
      const claw = new THREE.BoxGeometry(0.014, 0.05, 0.024);
      claw.translate(0, 0.02, 0);
      const m = new THREE.Matrix4().compose(
        V3(Math.cos(a) * 0.098, 0, Math.sin(a) * 0.098),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -a, 0)),
        V3(1, 1, 1));
      claw.applyMatrix4(m);
      crownParts.push(claw);
    }
    const cm = new THREE.Mesh(mergeGeometries(crownParts, false), matBrass);
    cm.castShadow = true;
    crown.add(cm);
  }
  // aperture iris blades
  const iris = [];
  {
    const bladeShape = new THREE.Shape();
    bladeShape.moveTo(0, 0);
    bladeShape.lineTo(0.085, -0.020);
    bladeShape.quadraticCurveTo(0.10, 0.012, 0.075, 0.036);
    bladeShape.lineTo(0.004, 0.016);
    bladeShape.closePath();
    const bg = new THREE.ExtrudeGeometry(bladeShape, { depth: 0.005, bevelEnabled: false, curveSegments: 4 });
    bg.rotateX(-Math.PI / 2);
    for (let i = 0; i < 6; i++) {
      const m = new THREE.Mesh(bg, matSteel);
      m.castShadow = true;
      const a = (i / 6) * TAU;
      m.rotation.y = a;
      m.position.set(Math.cos(a) * 0.088, 0, Math.sin(a) * 0.088);
      crown.add(m);
      iris.push({ mesh: m, a });
    }
  }

  /* ---------------- pistons around the base ---------------- */
  const pistons = [];
  {
    const pg = G.pistonGeometry(0.011, 0.05);
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * TAU + 0.78;
      const p = new THREE.Mesh(pg, matSteel);
      p.position.set(Math.cos(a) * 0.152, 0.02, Math.sin(a) * 0.152);
      p.rotation.y = -a;
      p.rotation.z = -0.34;
      p.castShadow = true;
      root.add(p);
      pistons.push({ mesh: p, phase: i * 1.6 });
    }
  }

  /* ---------------- update ---------------- */
  const api = {
    root, body, core, gears, petals, gyro, gyroRings, crown, iris, pistons, halo,
    materials: { matBrass, matSteel, matIron, matCopper, matGlow, matSeam },
    glowLight: null,
    /**
     * @param {number} t   film time
     * @param {object} st  { open, energy, life, grow }
     */
    update(t, st) {
      const { open, energy, life } = st;

      // --- gears: spin up with the core, ease to a slow idle once the tree owns the story
      const spinRate = 0.35 + energy * 2.4;
      for (const g of gears) {
        g.mesh.rotation.z = g.base + g.phase + t * g.speed * spinRate;
      }
      // --- gyro: precesses, slows as the shell opens
      const gp = 1 - open * 0.55;
      gyroRings[0].rotation.set(t * 0.55 * gp, t * 0.31 * gp, 0);
      gyroRings[1].rotation.set(Math.PI / 2.2, t * -0.42 * gp, t * 0.22 * gp);
      gyroRings[2].rotation.set(t * 0.26 * gp, 0, t * 0.63 * gp + 0.6);
      gyro.rotation.y = t * 0.14;

      // --- petals
      for (const p of petals) {
        const k = clamp((t - p.delay) / 2.35, 0, 1);
        // mechanical easing: quick release, damped settle
        const e = k < 1 ? (1 - Math.pow(1 - k, 3)) * (1 + Math.sin(k * Math.PI * 2.2) * 0.055 * (1 - k)) : 1;
        p.hinge.rotation.x = p.dir * p.maxAngle * e * (p.open > 0 ? 1 : -1) * -1;
      }

      // --- iris
      const ik = clamp((t - (T.shell2 - 0.6)) / 2.6, 0, 1);
      const ie = 1 - Math.pow(1 - ik, 2.4);
      for (const b of iris) {
        const rad = lerp(0.055, 0.125, ie);
        b.mesh.position.set(Math.cos(b.a) * rad, 0, Math.sin(b.a) * rad);
        b.mesh.rotation.y = b.a + ie * 0.9;
      }
      crown.position.y = 0.128 + ie * 0.055;
      crown.rotation.y = t * 0.12 + ie * 0.5;

      // --- pistons pump while the mechanism is running
      for (const p of pistons) {
        const pump = Math.sin(t * 3.4 + p.phase) * 0.5 + 0.5;
        p.mesh.position.y = 0.02 + pump * 0.014 * energy;
        p.mesh.scale.y = 1 + pump * 0.10 * energy;
      }

      // --- core
      const cs = 0.86 + energy * 0.22 + Math.sin(t * 2.6) * 0.03;
      core.scale.setScalar(cs);
      coreMesh.rotation.y = t * 0.4; coreMesh.rotation.x = t * 0.22;
      coreShell.rotation.y = -t * 0.3; coreShell.rotation.z = t * 0.17;
      haloMat.opacity = energy * 0.55;
      halo.scale.setScalar(0.30 + energy * 0.20 + Math.sin(t * 2.2) * 0.015);
      haloMat.color.setHSL(lerp(0.075, 0.30, life * 0.75), 0.72, 0.58);
      matGlow.uniforms.uEnergy.value = energy;
      M.setUniform(matSeam, 'uEnergy', 0.25 + energy * 1.35);
      matSeam.color.setHSL(lerp(0.09, 0.32, life * 0.8), 0.8, 0.6);

      // --- whole-body micro motion while waking
      const wake = clamp((t - T.glowOn) / 1.4, 0, 1) * (1 - clamp((t - T.emerge) / 3.0, 0, 1));
      body.position.y = SEED_Y + Math.sin(t * 7.3) * 0.0009 * wake;
      body.rotation.y = Math.sin(t * 0.9) * 0.004 * wake;

      // --- materials age into life
      for (const m of [matBrass, matSteel, matIron]) M.setUniform(m, 'uLife', life);
    },
    dispose() { /* geometries/materials tracked by caller */ }
  };
  return api;
}