/**
 * The Workshop — a retro-industrial mechanical studio.
 *
 * Dark timber plank floor, plastered brick walls, a tall multi-pane window
 * on the left throwing a volumetric shaft across the bench, hanging bulbs,
 * a pegboard of tools, shelving and scattered props.
 *
 * Units: metres. Bench top surface is at y = 0.0, centred on the origin.
 * The seed sits at the origin; the tree grows up from there.
 */
import * as THREE from 'three';
import { rng, TAU, lerp, clamp } from '../util/math.js';
import * as G from '../core/geometry.js';
import * as M from '../core/materials.js';
import {
  woodMaps, concreteMaps, plasterMaps, floorMaps, blueprintTexture, TEX_BUDGET,
  brassMaps, steelMaps, ironMaps, copperMaps, stoneMaps, scratchNormal
} from '../core/textures.js';

export const ROOM = {
  w: 6.4, d: 6.4, h: 3.35,
  windowZ: -0.35, windowY: 1.62, windowW: 1.75, windowH: 2.05,
  wallX: -2.35           // window wall plane
};

export function buildStudio(scene, renderer) {
  const root = new THREE.Group();
  root.name = 'studio';
  scene.add(root);

  const wood = woodMaps(7);
  const conc = concreteMaps();
  const plas = plasterMaps();
  const floo = floorMaps();
  const brass = brassMaps();
  const steel = steelMaps();
  const iron = ironMaps();
  const stone = stoneMaps();

  const aniso = renderer.capabilities.getMaxAnisotropy();
  const tune = (m, rep) => {
    if (!m) return m;
    for (const k of ['map', 'normalMap', 'roughnessMap']) {
      if (m[k]) { m[k].anisotropy = Math.min(8, aniso); if (rep) m[k].repeat.set(rep, rep); }
    }
    return m;
  };

  /* ---------------------------------------------------------- materials */
  const matFloor = new THREE.MeshStandardMaterial({
    ...tune(floo, 4), roughness: 0.84, metalness: 0.02, color: 0x7d7871
  });
  const matWall = new THREE.MeshStandardMaterial({
    ...tune(plas, 9.0), roughness: 0.95, metalness: 0.0, color: 0x7e7768
  });
  const matBrick = new THREE.MeshStandardMaterial({
    ...tune(conc, 7.0), roughness: 0.93, metalness: 0.0, color: 0x584a40
  });
  const matCeil = new THREE.MeshStandardMaterial({ color: 0x2a2724, roughness: 0.95 });
  const matWoodBench = new THREE.MeshStandardMaterial({
    ...tune(wood, 0.62), roughness: 0.60, metalness: 0.02, color: 0x8d7a68,
    normalScale: new THREE.Vector2(0.75, 0.75)
  });
  const matWoodDark = new THREE.MeshStandardMaterial({
    ...tune(wood, 0.9), roughness: 0.8, metalness: 0.02, color: 0x54453a
  });
  const matIron = new THREE.MeshStandardMaterial({
    ...tune(iron, 1.4), roughness: 0.62, metalness: 0.85, color: 0x8f8a86, envMapIntensity: 0.9
  });
  const matSteel = new THREE.MeshStandardMaterial({
    ...tune(steel, 1.2), roughness: 0.46, metalness: 1.0, color: 0x8e9096, envMapIntensity: 0.95
  });
  const matBrass = new THREE.MeshStandardMaterial({
    ...tune(brass, 1.0), roughness: 0.38, metalness: 1.0, color: 0xb08f56, envMapIntensity: 1.05
  });
  const matCopper = new THREE.MeshStandardMaterial({
    ...tune(copperMaps(512, 12), 1.0), roughness: 0.36, metalness: 1.0, color: 0xc07a52, envMapIntensity: 1.2
  });
  const matStone = new THREE.MeshStandardMaterial({ ...tune(stone, 1.0), roughness: 0.8, metalness: 0.0 });

  const add = (geo, mat, pos, rot, parent = root, shadow = true) => {
    const m = new THREE.Mesh(geo, mat);
    if (pos) m.position.set(pos[0], pos[1], pos[2]);
    if (rot) m.rotation.set(rot[0], rot[1], rot[2]);
    m.castShadow = shadow; m.receiveShadow = true;
    parent.add(m);
    return m;
  };

  /* ------------------------------------------------------------- room */
  const { w, d, h } = ROOM;
  // floor
  const floor = add(new THREE.PlaneGeometry(w * 1.4, d * 1.4), matFloor, [0, -1.28, 0], [-Math.PI / 2, 0, 0], root, false);
  floor.receiveShadow = true;
  // ceiling
  add(new THREE.PlaneGeometry(w * 1.4, d * 1.4), matCeil, [0, h - 1.28, 0], [Math.PI / 2, 0, 0], root, false);

  // back wall (+Z behind camera view is -Z; we build 3 walls around the bench)
  const wallBack = add(new THREE.PlaneGeometry(w, h), matWall, [0, h / 2 - 1.28, -d / 2], [0, 0, 0], root, false);
  const wallRight = add(new THREE.PlaneGeometry(d, h), matWall, [w / 2, h / 2 - 1.28, 0], [0, -Math.PI / 2, 0], root, false);
  // front wall behind the camera (gives bounce + occlusion)
  add(new THREE.PlaneGeometry(w, h), matWall, [0, h / 2 - 1.28, d / 2], [0, Math.PI, 0], root, false);

  // window wall (-X) built from panels so we can cut a real opening
  const wy = ROOM.windowY - 1.28 + 1.28; // world y of window centre = 1.62
  const wx = ROOM.wallX;
  const wallGroup = new THREE.Group(); root.add(wallGroup);
  const below = wy - ROOM.windowH / 2 - (-1.28);
  const above = (h - 1.28) - (wy + ROOM.windowH / 2);
  const sideZ = (d - ROOM.windowW) / 2;
  add(new THREE.BoxGeometry(0.16, below, d), matBrick, [wx, -1.28 + below / 2, 0], null, wallGroup, false);
  add(new THREE.BoxGeometry(0.16, above, d), matBrick, [wx, (h - 1.28) - above / 2, 0], null, wallGroup, false);
  add(new THREE.BoxGeometry(0.16, ROOM.windowH, sideZ), matBrick,
    [wx, wy, -ROOM.windowW / 2 - sideZ / 2], null, wallGroup, false);
  add(new THREE.BoxGeometry(0.16, ROOM.windowH, sideZ), matBrick,
    [wx, wy, ROOM.windowW / 2 + sideZ / 2], null, wallGroup, false);

  // window frame + glass
  const frameGeo = G.windowFrameGeometry(ROOM.windowW, ROOM.windowH, 0.05, 2, 3);
  const frame = add(frameGeo, matIron, [wx + 0.02, wy, ROOM.windowZ], [0, Math.PI / 2, 0], wallGroup);
  frame.castShadow = true;
  const paneMat = new THREE.MeshPhysicalMaterial({
    color: 0xcfe3e0, roughness: 0.14, metalness: 0, transmission: 0.86,
    thickness: 0.02, transparent: true, opacity: 0.55, side: THREE.DoubleSide,
    ior: 1.45
  });
  M.register(paneMat);
  add(new THREE.PlaneGeometry(ROOM.windowW, ROOM.windowH), paneMat,
    [wx + 0.03, wy, ROOM.windowZ], [0, Math.PI / 2, 0], wallGroup, false);

  // outside: a soft bright card + silhouette of foliage, visible through panes
  const outsideMat = new THREE.MeshBasicMaterial({
    color: 0xa9bcc0, fog: false, toneMapped: false
  });
  M.register(outsideMat);
  add(new THREE.PlaneGeometry(6, 6), outsideMat, [wx - 1.6, wy, ROOM.windowZ], [0, Math.PI / 2, 0], root, false);

  // soft foliage silhouettes outside, so the window reads as a real opening
  {
    const leafMat = new THREE.MeshBasicMaterial({ color: 0x3f5540, fog: false, toneMapped: false });
    M.register(leafMat);
    const rr = rng(313);
    const blob = new THREE.IcosahedronGeometry(1, 1);
    for (let i = 0; i < 16; i++) {
      const m = new THREE.Mesh(blob, leafMat);
      const s2 = 0.30 + rr() * 0.65;
      m.position.set(
        ROOM.wallX - 0.55 - rr() * 0.9,
        ROOM.windowY - 0.9 + rr() * 1.9,
        ROOM.windowZ - 1.1 + rr() * 2.2);
      m.scale.set(s2 * 1.3, s2, s2);
      m.rotation.set(rr() * 3, rr() * 3, rr() * 3);
      root.add(m);
    }
  }

  // skirting + ceiling beams
  const beamGeo = new THREE.BoxGeometry(w, 0.14, 0.2);
  for (let i = -1; i <= 1; i++) add(beamGeo, matWoodDark, [0, h - 1.28 - 0.09, i * 1.9], null, root, false);
  add(new THREE.BoxGeometry(w, 0.12, 0.05), matWoodDark, [0, -1.28 + 0.06, -d / 2 + 0.03], null, root, false);
  add(new THREE.BoxGeometry(0.05, 0.12, d), matWoodDark, [w / 2 - 0.03, -1.28 + 0.06, 0], null, root, false);

  /* --------------------------------------------------------- workbench */
  const bench = new THREE.Group(); root.add(bench);
  const TOP_W = 2.55, TOP_D = 1.5, TOP_T = 0.085, TOP_Y = -TOP_T / 2;
  // slab: top + apron + chunky legs + stretchers + drawer
  const slab = add(G.chamferBox(TOP_W, TOP_T, TOP_D, 0.008), matWoodBench, [0, TOP_Y, 0], [-Math.PI / 2, 0, 0], bench);
  slab.receiveShadow = true; slab.castShadow = true;
  // edge banding (darker worn rim)
  add(new THREE.BoxGeometry(TOP_W + 0.012, 0.016, TOP_D + 0.012), matWoodDark, [0, -TOP_T + 0.006, 0], null, bench);
  // apron
  add(new THREE.BoxGeometry(TOP_W - 0.16, 0.11, TOP_D - 0.16), matWoodDark, [0, -TOP_T - 0.055, 0], null, bench);
  // legs
  const legGeo = G.chamferBox(0.11, 1.12, 0.11, 0.01);
  const lx = TOP_W / 2 - 0.13, lz = TOP_D / 2 - 0.13;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    add(legGeo, matWoodDark, [sx * lx, -TOP_T - 0.11 - 0.56, sz * lz], [0, 0, 0], bench);
  }
  // stretchers
  add(new THREE.BoxGeometry(TOP_W - 0.3, 0.06, 0.05), matWoodDark, [0, -0.86, -lz], null, bench);
  add(new THREE.BoxGeometry(TOP_W - 0.3, 0.06, 0.05), matWoodDark, [0, -0.86, lz], null, bench);
  add(new THREE.BoxGeometry(0.05, 0.06, TOP_D - 0.3), matWoodDark, [-lx, -0.62, 0], null, bench);
  add(new THREE.BoxGeometry(0.05, 0.06, TOP_D - 0.3), matWoodDark, [lx, -0.62, 0], null, bench);
  // iron brackets
  const bracket = new THREE.BoxGeometry(0.09, 0.035, 0.16);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    add(bracket, matIron, [sx * (lx - 0.05), -TOP_T - 0.13, sz * lz], null, bench);
  }
  // drawer
  add(new THREE.BoxGeometry(0.62, 0.14, 0.03), matWoodBench, [-0.55, -TOP_T - 0.075, TOP_D / 2 - 0.075], null, bench);
  const pullGeo = new THREE.TorusGeometry(0.022, 0.005, 6, 14, Math.PI);
  add(pullGeo, matBrass, [-0.55, -TOP_T - 0.075, TOP_D / 2 - 0.055], [0, 0, Math.PI], bench);

  /* ------------------------------------------------------------ props */
  const props = new THREE.Group(); root.add(props);
  const r = rng(2024);
  const LIGHT = TEX_BUDGET.wood < 800;   // headless / low tier

  // -- blueprint sheets on the bench
  const bpMat = new THREE.MeshStandardMaterial({
    map: blueprintTexture(61), roughness: 0.88, metalness: 0.0, side: THREE.DoubleSide
  });
  M.register(bpMat);
  const sheetGeo = new THREE.PlaneGeometry(0.42, 0.30, 6, 6);
  { // slight paper curl
    const p = sheetGeo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i);
      p.setZ(i, Math.pow(Math.abs(x) / 0.21, 2) * 0.004 + Math.pow(Math.abs(y) / 0.15, 2) * 0.003);
    }
    sheetGeo.computeVertexNormals();
  }
  const sheets = [
    [-0.72, -0.30, 0.24], [-0.62, -0.44, -0.5], [0.78, 0.34, 0.9],
    [0.86, -0.38, -1.2], [-0.28, 0.52, 0.35]
  ];
  for (const [x, z, rot] of sheets) {
    const m = add(sheetGeo, bpMat, [x, 0.0016 + r() * 0.0016, z], [-Math.PI / 2, 0, rot], props, false);
    m.receiveShadow = true;
  }

  // -- scattered gears & parts
  const gearSizes = [0.055, 0.042, 0.075, 0.033, 0.062, 0.028, 0.048, 0.038];
  const gearMat = [matBrass, matSteel, matIron, matCopper];
  for (let i = 0; i < (LIGHT ? 9 : 16); i++) {
    const rad = gearSizes[i % gearSizes.length];
    const g = G.gearGeometry({
      teeth: Math.round(rad * 420), radius: rad, thickness: rad * 0.22,
      bore: 0.24, spokes: rad > 0.045 ? 5 : 0
    });
    const a = r() * TAU, dist = 0.34 + r() * 0.85;
    const x = Math.cos(a) * dist, z = Math.sin(a) * dist * 0.62;
    if (Math.abs(x) < 0.2 && Math.abs(z) < 0.2) continue;
    add(g, gearMat[i % gearMat.length], [x, rad * 0.12, z], [-Math.PI / 2 + (r() - 0.5) * 0.25, 0, r() * TAU], props);
  }
  // leaning gear against the bench
  {
    const g = G.gearGeometry({ teeth: 30, radius: 0.13, thickness: 0.03, bore: 0.2, spokes: 6 });
    add(g, matIron, [-1.02, 0.115, 0.52], [0.18, 0.5, 0], props);
  }

  // -- bolts, screws, washers
  {
    const boltGeo = G.boltGeometry(0.008, 0.022);
    const im = new THREE.InstancedMesh(boltGeo, matSteel, 60);
    im.castShadow = true;
    const mtx = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
    for (let i = 0; i < 60; i++) {
      const a = r() * TAU, dist = 0.25 + r() * 1.0;
      e.set(Math.PI / 2 + (r() - 0.5) * 0.4, 0, r() * TAU);
      q.setFromEuler(e);
      mtx.compose(new THREE.Vector3(Math.cos(a) * dist, 0.008, Math.sin(a) * dist * 0.66), q, new THREE.Vector3(1, 1, 1));
      im.setMatrixAt(i, mtx);
    }
    im.instanceMatrix.needsUpdate = true;
    props.add(im);
  }
  {
    const wash = new THREE.TorusGeometry(0.011, 0.0035, 5, 12);
    const im = new THREE.InstancedMesh(wash, matBrass, 40);
    const mtx = new THREE.Matrix4(), q = new THREE.Quaternion();
    for (let i = 0; i < 40; i++) {
      const a = r() * TAU, dist = 0.28 + r() * 0.95;
      q.setFromEuler(new THREE.Euler(Math.PI / 2 + (r() - 0.5) * 0.5, 0, r() * TAU));
      mtx.compose(new THREE.Vector3(Math.cos(a) * dist, 0.004, Math.sin(a) * dist * 0.66), q, new THREE.Vector3(1, 1, 1));
      im.setMatrixAt(i, mtx);
    }
    im.instanceMatrix.needsUpdate = true;
    props.add(im);
  }

  // -- hand tools
  {
    const wgeo = G.wrenchGeometry(0.20);
    for (let i = 0; i < 3; i++) {
      add(wgeo, matSteel, [-0.95 + i * 0.16, 0.012, 0.60 - i * 0.06], [-Math.PI / 2, 0, 0.6 + i * 1.1], props);
    }
    const sd = G.screwdriverGeometry(0.19);
    const handleMat = M.pbr({ color: 0x8e2f22, roughness: 0.45 });
    add(sd, handleMat, [0.98, 0.028, 0.52], [0, 0.4, Math.PI / 2 - 0.1], props);
    const cal = G.caliperGeometry(0.17);
    add(cal, matSteel, [-0.30, 0.012, -0.60], [-Math.PI / 2, 0, -0.4], props);
  }

  // -- glass vessels
  {
    const jm = M.glassMaterial(0xb9d6cf);
    const jg = G.jarGeometry(0.075, 0.19, 0.048);
    add(jg, jm, [0.98, 0.0, -0.46], null, props, false);
    const jg2 = G.jarGeometry(0.055, 0.14, 0.036);
    add(jg2, jm, [1.10, 0.0, -0.30], null, props, false);
    const lm = M.liquidMaterial(0x3f6f5c);
    add(new THREE.CylinderGeometry(0.068, 0.068, 0.07, 20), lm, [0.98, 0.036, -0.46], null, props, false);
    const bm = M.glassMaterial(0xcfe0da);
    add(G.beakerGeometry(0.05, 0.11), bm, [-1.02, 0.0, -0.28], null, props, false);
    // bell jar over a small gear
    const bell = G.jarGeometry(0.085, 0.24, 0.02);
    const bellMesh = add(bell, jm, [-0.92, 0.0, 0.16], null, props, false);
    bellMesh.renderOrder = 3;
    add(G.gearGeometry({ teeth: 18, radius: 0.045, thickness: 0.018, bore: 0.25 }), matBrass, [-0.92, 0.012, 0.16], [-Math.PI / 2, 0, 0.3], props);
  }

  // -- oil can, clamps, coils
  {
    const body = new THREE.CylinderGeometry(0.045, 0.05, 0.12, 14);
    add(body, matCopper, [1.16, 0.06, 0.34], null, props);
    const spout = new THREE.CylinderGeometry(0.005, 0.009, 0.14, 8);
    add(spout, matCopper, [1.13, 0.15, 0.30], [0.5, 0, 0.5], props);
    const coil = G.coilGeometry(0.035, 0.13, 7, 0.006);
    add(coil, matSteel, [-1.15, 0.0, -0.55], [0.1, 0, 0.15], props);
    const coil2 = G.coilGeometry(0.026, 0.09, 9, 0.005);
    add(coil2, matBrass, [-1.08, 0.0, -0.62], [-0.1, 0.4, -0.2], props);
  }

  // -- small stack of books / manuals
  {
    const cover = M.pbr({ color: 0x4a3327, roughness: 0.85 });
    const page = M.pbr({ color: 0xd8cdb8, roughness: 0.9 });
    for (let i = 0; i < 3; i++) {
      const y = i * 0.028;
      add(new THREE.BoxGeometry(0.20, 0.024, 0.15), cover, [-1.05 + i * 0.006, 0.012 + y, 0.42 - i * 0.01], [0, 0.2 - i * 0.13, 0], props);
      add(new THREE.BoxGeometry(0.192, 0.019, 0.144), page, [-1.05 + i * 0.006, 0.012 + y, 0.42 - i * 0.01], [0, 0.2 - i * 0.13, 0], props, false);
    }
  }

  /* -------------------------------------------------- wall shelving */
  {
    const shelfY = [0.42, 0.92, 1.42];
    const plankGeo = new THREE.BoxGeometry(1.9, 0.035, 0.26);
    const bracketGeo = new THREE.BoxGeometry(0.03, 0.20, 0.22);
    for (const y of shelfY) {
      add(plankGeo, matWoodDark, [1.15, y - 1.28 + 1.28 - 0.0, -2.9], null, props);
      for (const sx of [-0.8, 0.8]) {
        add(bracketGeo, matIron, [1.15 + sx, y - 1.28 - 0.11, -2.95], null, props);
      }
    }
    // jars & tins on shelves
    const jm = M.glassMaterial(0xa8c8c4);
    for (let i = 0; i < 14; i++) {
      const sy = shelfY[i % 3];
      const x = 0.35 + r() * 1.6;
      const rad = 0.028 + r() * 0.03, hh = 0.06 + r() * 0.10;
      if (i % 3 === 0) {
        add(new THREE.CylinderGeometry(rad, rad, hh, 12), jm, [x, sy - 1.28 + hh / 2 + 0.02, -2.9 + (r() - 0.5) * 0.12], null, props, false);
      } else {
        add(new THREE.CylinderGeometry(rad * 0.9, rad, hh * 0.8, 10), i % 2 ? matBrass : matSteel,
          [x, sy - 1.28 + hh * 0.4 + 0.02, -2.9 + (r() - 0.5) * 0.12], null, props);
      }
    }
  }

  /* --------------------------------------------------- pegboard tools */
  {
    const board = new THREE.MeshStandardMaterial({ ...tune(conc, 3), color: 0x4c463f, roughness: 0.9 });
    add(new THREE.BoxGeometry(1.5, 1.0, 0.03), board, [1.05, 1.15, -3.16], null, props, false);
    // holes
    const hole = new THREE.CylinderGeometry(0.008, 0.008, 0.035, 6);
    hole.rotateX(Math.PI / 2);
    const im = new THREE.InstancedMesh(hole, matCeil, 220);
    const mtx = new THREE.Matrix4();
    let n = 0;
    for (let iy = 0; iy < 14; iy++) for (let ix = 0; ix < 16; ix++) {
      mtx.setPosition(1.05 - 0.68 + ix * 0.09, 1.15 - 0.43 + iy * 0.066, -3.15);
      im.setMatrixAt(n++, mtx);
    }
    im.instanceMatrix.needsUpdate = true;
    props.add(im);
    // hanging tools
    const wgeo = G.wrenchGeometry(0.17);
    for (let i = 0; i < 5; i++) {
      add(wgeo, matSteel, [0.52 + i * 0.16, 1.30, -3.12], [0, 0, 0.1 * (i - 2)], props, false);
    }
    for (let i = 0; i < 3; i++) {
      add(G.screwdriverGeometry(0.15), i % 2 ? matSteel : M.pbr({ color: 0x7a3a22, roughness: 0.5 }),
        [1.45 + i * 0.11, 1.28, -3.12], [0, 0, Math.PI], props, false);
    }
    for (let i = 0; i < 4; i++) {
      add(G.gearGeometry({ teeth: 14 + i * 4, radius: 0.035 + i * 0.008, thickness: 0.012, bore: 0.26 }),
        i % 2 ? matBrass : matIron, [0.55 + i * 0.2, 0.92, -3.13], [0, 0, i], props, false);
    }
  }

  /* ------------------------------------------------------ hanging bulbs */
  const bulbs = [];
  let bulbGlass = null;
  {
    const bg = G.bulbGeometry(0.055);
    const glass = new THREE.MeshStandardMaterial({
      color: 0x2a2622, roughness: 0.32, metalness: 0.0,
      transparent: true, opacity: 0.85,
      emissive: 0x000000, emissiveIntensity: 1.6
    });
    bulbGlass = glass;
    M.register(glass);
    const cordMat = M.pbr({ color: 0x24201d, roughness: 0.9 });
    const spots = [[-0.95, 2.25, -0.6], [0.85, 2.45, 0.4], [0.1, 2.05, -1.5]];
    for (const [x, y, z] of spots) {
      const g = new THREE.Group(); root.add(g);
      const drop = (h - 1.28) - y;
      const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, drop, 5), cordMat);
      cord.position.set(x, y + drop / 2, z);
      root.add(cord);
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.032, 0.05, 10), matIron);
      cap.position.set(x, y + 0.06, z); root.add(cap);
      const b = new THREE.Mesh(bg, glass);
      b.position.set(x, y, z); root.add(b);
      bulbs.push({ mesh: b, base: new THREE.Vector3(x, y, z), phase: r() * TAU });
    }
  }

  /* --------------------------------------------------------- stool/crate */
  {
    const crate = G.chamferBox(0.42, 0.34, 0.34, 0.012);
    add(crate, matWoodDark, [1.85, -1.11, 0.95], [0, 0.4, 0], props);
    add(crate, matWoodDark, [1.95, -0.76, 0.85], [0, -0.3, 0], props);
    const stoolTop = new THREE.CylinderGeometry(0.17, 0.17, 0.035, 16);
    add(stoolTop, matWoodBench, [-1.75, -0.62, 1.15], null, props);
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * TAU;
      add(new THREE.CylinderGeometry(0.014, 0.018, 0.62, 6), matIron,
        [-1.75 + Math.cos(a) * 0.12, -0.95, 1.15 + Math.sin(a) * 0.12], [Math.sin(a) * 0.12, 0, -Math.cos(a) * 0.12], props);
    }
  }

  /* ------------------------------------------------------- dust motes */
  const dust = (() => {
    const N = LIGHT ? 500 : 1400;
    const pos = new Float32Array(N * 3), seed = new Float32Array(N), size = new Float32Array(N);
    const rr = rng(88);
    for (let i = 0; i < N; i++) {
      pos[i * 3] = (rr() - 0.5) * 3.2;
      pos[i * 3 + 1] = -0.6 + rr() * 2.4;
      pos[i * 3 + 2] = (rr() - 0.5) * 2.6;
      seed[i] = rr();
      size[i] = 0.4 + Math.pow(rr(), 2.4) * 2.4;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    const mat = M.particleMaterial({ color: 0xffe0b4, size: 1.0, additive: true, sparkle: 0.25 });
    mat.uniforms.uPixelRatio.value = Math.min(2, window.devicePixelRatio || 1);
    mat.uniforms.uRange.value.set(2.6, 2.2, 2.2);
    mat.uniforms.uCenter.value.set(-0.2, 0.7, 0);
    const p = new THREE.Points(g, mat);
    p.frustumCulled = false;
    root.add(p);
    return { points: p, mat };
  })();

  /* ------------------------------------------------------ light shaft */
  const shaft = (() => {
    const N = 7;
    const group = new THREE.Group();
    root.add(group);
    const mat = M.shaftMaterial();
    mat.uniforms.uIntensity.value = 0.34;
    // beam direction: from window into the room, angled down toward the bench
    const from = new THREE.Vector3(ROOM.wallX + 0.06, ROOM.windowY + 0.35, ROOM.windowZ);
    const to = new THREE.Vector3(0.55, 0.02, 0.28);
    const dir = to.clone().sub(from);
    const len = dir.length();
    dir.normalize();
    const up = new THREE.Vector3(0, 1, 0);
    const right = new THREE.Vector3().crossVectors(dir, up).normalize();
    const upv = new THREE.Vector3().crossVectors(right, dir).normalize();
    const halfW = ROOM.windowW * 0.5, halfH = ROOM.windowH * 0.5;

    for (let i = 0; i < 5; i++) {
      const t = (i / 4 - 0.5);
      const geo = new THREE.PlaneGeometry(1, 1);
      // build a quad along the beam axis, offset laterally
      const m = new THREE.Mesh(geo, mat);
      const off = right.clone().multiplyScalar(t * halfW * 1.5);
      m.position.copy(from).add(dir.clone().multiplyScalar(len * 0.5)).add(off).add(upv.clone().multiplyScalar(-0.12));
      m.scale.set(halfW * 2.2, len * 1.02, 1);
      m.lookAt(m.position.clone().add(upv));
      m.rotateY(Math.PI / 2);
      m.rotateX(Math.PI / 2);
      m.renderOrder = 6;
      group.add(m);
    }
    // vertical slabs to fill the volume from the side
    for (let i = 0; i < 3; i++) {
      const t = (i / 2 - 0.5);
      const geo = new THREE.PlaneGeometry(1, 1);
      const m = new THREE.Mesh(geo, mat);
      const off = upv.clone().multiplyScalar(t * halfH * 1.2);
      m.position.copy(from).add(dir.clone().multiplyScalar(len * 0.5)).add(off);
      m.scale.set(halfW * 2.4, len * 1.02, 1);
      m.lookAt(m.position.clone().add(right));
      m.rotateY(Math.PI / 2); m.rotateX(Math.PI / 2);
      m.renderOrder = 6;
      group.add(m);
    }
    return { group, mat, dir, from, len };
  })();

  return {
    root, props, bulbs, dust, shaft, bulbGlass,
    materials: { matWoodBench, matBrass, matSteel, matIron, matWoodDark },
    benchTopY: 0,
    room: ROOM
  };
}