/**
 * THE MICRO-ECOSYSTEM — everything that colonises the workbench once the
 * tree takes root: soil, moss, grass, a winding stream, pebbles, flowers
 * and bioluminescent spores.
 *
 * Placement is deterministic and samples a height field of the bench, so
 * nothing floats, nothing intersects, and the stream bed is genuinely
 * carved into the ground before the water arrives.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { rng, TAU, clamp, lerp, fbm3, smoothstep } from '../util/math.js';
import * as M from '../core/materials.js';
import {
  mossMaps, soilMaps, grassMaps, stoneMaps, waterNormals, petalTexture
} from '../core/textures.js';
import { T } from '../util/timeline.js';
import { M_GLSL } from './tree-shader.js';
import { GLSL_NOISE, GLSL_UTIL } from '../core/shaders.js';

const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
const BENCH = { w: 2.55, d: 1.5 };

/* ------------------------------------------------------------------ */
/*  Stream geometry + bench height field                              */
/* ------------------------------------------------------------------ */
export function streamCenter(x) {
  const t = clamp((x + 1.16) / 2.30, 0, 1);
  const z = Math.sin(t * Math.PI * 1.85 + 0.55) * 0.38 + Math.sin(t * Math.PI * 3.6 + 1.2) * 0.09 - 0.03;
  const w = lerp(0.098, 0.052, t) + Math.sin(t * 8.0) * 0.010;
  const depth = lerp(0.020, 0.008, t);
  return { z, w, depth, t };
}

export function surfaceHeight(x, z) {
  const r = Math.hypot(x, z * 1.25);
  const mound = Math.exp(-Math.pow(r / 0.60, 2)) * 0.0135;
  const roll = fbm3(x * 2.4, 0.5, z * 2.4, 4) * 0.0065;
  const c = streamCenter(x);
  const d = Math.abs(z - c.z);
  const halfW = c.w * 1.9;
  let bed = 0;
  if (d < halfW) { const k = 1 - smoothstep(d / halfW); bed = c.depth * k * k; }
  return mound + roll - bed;
}

function streamPath(samples = 200) {
  const pts = [];
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const x = lerp(-1.16, 1.14, t);
    pts.push(V3(x, 0, streamCenter(x).z));
  }
  return pts;
}

/* ------------------------------------------------------------------ */
export function buildEcology(scene) {
  const root = new THREE.Group();
  root.name = 'ecology';
  scene.add(root);

  const mossTex = mossMaps();
  const soilTex = soilMaps();
  const grassTex = grassMaps();
  const stoneTex = stoneMaps();
  const wn = waterNormals();

  const r = rng(7777);

  /* ============================== SOIL ============================== */
  const soil = (() => {
    const R = 1.10, rings = 52, segs = 104;
    const pos = [0, surfaceHeight(0, 0), 0];
    const nor = [0, 1, 0];
    const uv = [0.5, 0.5];
    const idx = [];
    for (let i = 1; i <= rings; i++) {
      const rr = (i / rings) * R;
      for (let j = 0; j < segs; j++) {
        const a = (j / segs) * TAU;
        const x = Math.cos(a) * rr, z = Math.sin(a) * rr * 0.84;
        pos.push(x, surfaceHeight(x, z), z);
        nor.push(0, 1, 0);
        uv.push(x * 1.4 + 0.5, z * 1.4 + 0.5);
      }
    }
    for (let j = 0; j < segs; j++) idx.push(0, 1 + ((j + 1) % segs), 1 + j);
    for (let i = 1; i < rings; i++) {
      const a0 = 1 + (i - 1) * segs, b0 = 1 + i * segs;
      for (let j = 0; j < segs; j++) {
        const jn = (j + 1) % segs;
        idx.push(a0 + j, b0 + jn, a0 + jn, a0 + j, b0 + j, b0 + jn);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();

    const mat = M.pbr({
      map: soilTex.map, normalMap: soilTex.normalMap, roughnessMap: soilTex.roughnessMap,
      color: 0x6f5d4a, roughness: 0.94, metalness: 0.0
    });
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = M.GLOBAL.uTime;
      shader.uniforms.uLife = { value: 0 };
      mat.userData.uniforms = shader.uniforms;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWPos = (modelMatrix * vec4(transformed,1.0)).xyz;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\nuniform float uLife;\nvarying vec3 vWPos;\n${GLSL_NOISE}\n${GLSL_UTIL}\n${M_GLSL()}\nfloat mgFBM(vec2 p,int o){return mfbm(vec3(p,0.0),int(o));}\nfloat mgFBM(vec3 p,int o){return mfbm(p,int(o));}\nfloat mgNoise(vec2 p){return mvnoise(vec3(p,0.0));}\nfloat mgNoise(vec3 p){return mvnoise(p);}`)
        .replace('#include <map_fragment>', `
          #include <map_fragment>
          float n = mfbm(vWPos * 13.0, 4);
          float spread = smoothstep(1.45, 0.10, length(vWPos.xz * vec2(1.0, 1.22)));
          float m = smoothstep(0.30, 0.72, n * 0.62 + spread * 0.62) * uLife;
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.09, 0.20, 0.07), m * 0.92);
        `)
        .replace('#include <roughnessmap_fragment>', `
          #include <roughnessmap_fragment>
          roughnessFactor = mix(roughnessFactor, 0.99, smoothstep(0.30,0.72, mfbm(vWPos*13.0,4)*0.62 + smoothstep(1.45,0.10,length(vWPos.xz*vec2(1.0,1.22)))*0.62) * uLife * 0.6);
        `);
      mat.customProgramCacheKey = () => 'soilmat';
    };
    M.register(mat);
    const mesh = new THREE.Mesh(g, mat);
    mesh.receiveShadow = true;
    mesh.position.y = 0.0002;
    root.add(mesh);
    return { mesh, mat };
  })();

  /* ============================== MOSS ============================== */
  const moss = (() => {
    const parts = [];
    const rr = rng(4242);
    for (let i = 0; i < 6; i++) {
      const g = new THREE.IcosahedronGeometry(0.0075 + rr() * 0.0055, 0);
      g.scale(1.15, 0.42 + rr() * 0.26, 1.15);
      g.translate((rr() - 0.5) * 0.016, 0.0018 + rr() * 0.0026, (rr() - 0.5) * 0.016);
      parts.push(g);
    }
    const geo = mergeGeometries(parts, false);
    const N = 5200;
    const mat = M.pbr({ map: mossTex.map, normalMap: mossTex.normalMap, color: 0x86a066, roughness: 0.96, metalness: 0.0 });
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = M.GLOBAL.uTime;
      mat.userData.uniforms = shader.uniforms;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>
          attribute float aBirth; attribute float aDur; attribute float aScale; attribute float aSeed;
          uniform float uTime; varying float vG; varying float vS;`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          float mg = clamp((uTime - aBirth) / max(aDur, 0.001), 0.0, 1.0);
          mg = mg * mg * (3.0 - 2.0 * mg);
          vG = mg; vS = aSeed;
          transformed *= aScale * (0.04 + 0.96 * mg);`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\nuniform float uTime;\nvarying float vG; varying float vS;`)
        .replace('#include <dithering_fragment>', `#include <dithering_fragment>
          gl_FragColor.rgb *= 0.90 + 0.14 * (0.5 + 0.5 * sin(uTime * 1.6 + vS * 22.0));`);
      mat.customProgramCacheKey = () => 'mossmat';
    };
    M.register(mat);

    const mesh = new THREE.InstancedMesh(geo, mat, N);
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;

    const birth = [], dur = [], scale = [], seed = [];
    const mtx = new THREE.Matrix4(), q = new THREE.Quaternion();
    let n = 0;
    for (let i = 0; i < N; i++) {
      const a = r() * TAU;
      const rad = Math.pow(r(), 0.60) * 1.14;
      const x = Math.cos(a) * rad, z = Math.sin(a) * rad * 0.82;
      if (Math.abs(x) > 1.22 || Math.abs(z) > 0.70) continue;
      const c = streamCenter(x);
      const dz = Math.abs(z - c.z);
      if (dz < c.w * 1.45) continue;
      const nearStream = Math.exp(-Math.pow(dz / (c.w * 2.6), 2));
      const dist = Math.hypot(x, z * 1.25);
      q.setFromEuler(new THREE.Euler(0, r() * TAU, 0));
      mtx.compose(V3(x, surfaceHeight(x, z) + 0.0012, z), q, V3(1, 1, 1));
      mesh.setMatrixAt(n, mtx);
      birth.push(Math.max(T.moss0, T.moss0 + dist * 9.0 - nearStream * 3.5 + r() * 4.5));
      dur.push(1.6 + r() * 2.6);
      scale.push(0.55 + r() * 1.0 + nearStream * 0.5);
      seed.push(r());
      n++;
    }
    mesh.count = n;
    geo.setAttribute('aBirth', new THREE.InstancedBufferAttribute(new Float32Array(birth), 1));
    geo.setAttribute('aDur', new THREE.InstancedBufferAttribute(new Float32Array(dur), 1));
    geo.setAttribute('aScale', new THREE.InstancedBufferAttribute(new Float32Array(scale), 1));
    geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(new Float32Array(seed), 1));
    mesh.instanceMatrix.needsUpdate = true;
    root.add(mesh);
    return { mesh, count: n };
  })();

  /* ============================== GRASS ============================== */
  const grass = (() => {
    const segs = 4;
    const pos = [], uv = [], nor = [], idx = [];
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const w = 0.5 * Math.pow(1 - t, 0.95) * (t < 0.10 ? t / 0.10 : 1);
      const y = t;
      const bend = Math.pow(t, 2.1) * 0.34;
      // slight twist so blades catch light differently along their length
      const tw = t * 0.5;
      const ct = Math.cos(tw), st = Math.sin(tw);
      pos.push(-w * ct, y, bend - w * st, w * ct, y, bend + w * st);
      nor.push(0, 0.62, 0.78, 0, 0.62, 0.78);
      uv.push(0, t, 1, t);
    }
    for (let i = 0; i < segs; i++) {
      const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
      idx.push(a, c, b, b, c, d);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);

    const N = 11000;
    const mat = M.grassMaterial(grassTex);
    const mesh = new THREE.InstancedMesh(geo, mat, N);
    mesh.frustumCulled = false;

    const off = [], rot = [], bir = [], dur = [], sc = [], sd = [], ti = [];
    const mtx = new THREE.Matrix4();
    let n = 0;
    for (let i = 0; i < N; i++) {
      const a = r() * TAU;
      const rad = Math.pow(r(), 0.54) * 1.16;
      const x = Math.cos(a) * rad, z = Math.sin(a) * rad * 0.82;
      if (Math.abs(x) > 1.24 || Math.abs(z) > 0.71) continue;
      const c = streamCenter(x);
      if (Math.abs(z - c.z) < c.w * 1.25) continue;
      if (Math.hypot(x, z) < 0.085) continue;
      const dist = Math.hypot(x, z * 1.25);
      const nearStream = Math.exp(-Math.pow(Math.abs(z - c.z) / (c.w * 3.2), 2));
      off.push(x, surfaceHeight(x, z), z);
      rot.push(r() * TAU, (r() - 0.5) * 0.55, (r() - 0.5) * 0.45);
      bir.push(T.grass0 + dist * 10.5 + r() * 6.5);
      dur.push(1.4 + r() * 2.4);
      sc.push((0.011 + r() * 0.022) * (1 + nearStream * 0.8));
      sd.push(r()); ti.push(r());
      mesh.setMatrixAt(n, mtx.identity());
      n++;
    }
    mesh.count = n;
    geo.setAttribute('aOffset', new THREE.InstancedBufferAttribute(new Float32Array(off), 3));
    geo.setAttribute('aRot', new THREE.InstancedBufferAttribute(new Float32Array(rot), 3));
    geo.setAttribute('aBirth', new THREE.InstancedBufferAttribute(new Float32Array(bir), 1));
    geo.setAttribute('aDuration', new THREE.InstancedBufferAttribute(new Float32Array(dur), 1));
    geo.setAttribute('aScale', new THREE.InstancedBufferAttribute(new Float32Array(sc), 1));
    geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(new Float32Array(sd), 1));
    geo.setAttribute('aTint', new THREE.InstancedBufferAttribute(new Float32Array(ti), 1));
    mesh.instanceMatrix.needsUpdate = true;
    root.add(mesh);
    return { mesh, count: n };
  })();

  /* ============================== STREAM ============================== */
  const stream = (() => {
    const path = streamPath(230);
    const across = 9;
    const rows = path.length;
    const pos = [], uv = [], aFlow = [], aAcross = [], idx = [];
    let vi = 0;
    for (let i = 0; i < rows; i++) {
      const p = path[i];
      const c = streamCenter(p.x);
      const w = c.w;
      const depth = c.depth;
      const pn = path[Math.min(i + 1, rows - 1)], pp = path[Math.max(i - 1, 0)];
      const tan = pn.clone().sub(pp).normalize();
      const side = V3(-tan.z, 0, tan.x).normalize();
      const flow = i / (rows - 1);
      const yTop = surfaceHeight(p.x, p.z) + depth * 0.66;
      for (let j = 0; j < across; j++) {
        const u = j / (across - 1) - 0.5;
        const px = p.x + side.x * u * w * 2.15;
        const pz = p.z + side.z * u * w * 2.15;
        const dip = (1 - Math.cos(u * Math.PI)) * 0.5 * depth * 0.20;
        pos.push(px, yTop - dip, pz);
        uv.push(flow * 6.0, j / (across - 1));
        aFlow.push(flow); aAcross.push(u * 2);
        vi++;
      }
    }
    for (let i = 0; i < rows - 1; i++) {
      for (let j = 0; j < across - 1; j++) {
        const a = i * across + j, b = a + 1, c = a + across, d = c + 1;
        idx.push(a, c, b, b, c, d);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setAttribute('aFlow', new THREE.Float32BufferAttribute(aFlow, 1));
    geo.setAttribute('aAcross', new THREE.Float32BufferAttribute(aAcross, 1));
    geo.setIndex(idx);
    geo.computeVertexNormals();

    const mat = M.waterMaterial(wn);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = 4;
    root.add(mesh);

    // wet banks
    const bankMat = M.pbr({ color: 0x2b251e, roughness: 0.40, metalness: 0.06 });
    const bankGeo = (() => {
      const bp = [], bu = [], bi = [];
      let k = 0;
      for (let i = 0; i < rows; i += 2) {
        const p = path[i];
        const c = streamCenter(p.x);
        const w = c.w * 2.15 + 0.05;
        const pn = path[Math.min(i + 1, rows - 1)], pp = path[Math.max(i - 1, 0)];
        const tan = pn.clone().sub(pp).normalize();
        const side = V3(-tan.z, 0, tan.x).normalize();
        for (const s of [-1, 1]) {
          const px = p.x + side.x * w * s, pz = p.z + side.z * w * s;
          bp.push(px, surfaceHeight(px, pz) + 0.0007, pz);
          bu.push(i / rows, s > 0 ? 1 : 0);
        }
        if (i > 0) { const a = k, b = k + 1, c2 = k + 2, d = k + 3; bi.push(a, c2, b, b, c2, d); k += 4; }
        else k += 2;
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(bp, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(bu, 2));
      g.setIndex(bi);
      g.computeVertexNormals();
      return g;
    })();
    bankMat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = M.GLOBAL.uTime;
      shader.uniforms.uFill = mat.userData.fill;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vBUv;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBUv = uv;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uFill;\nvarying vec2 vBUv;')
        .replace('#include <opaque_fragment>', `
          float wet = smoothstep(uFill * 1.06 + 0.12, uFill * 1.06 - 0.05, vBUv.x);
          gl_FragColor.rgb *= mix(1.0, 0.40, wet);
          gl_FragColor.rgb += vec3(0.09, 0.15, 0.17) * wet * 0.28;
        `);
      bankMat.customProgramCacheKey = () => 'bankmat';
    };
    M.register(bankMat);
    const bank = new THREE.Mesh(bankGeo, bankMat);
    bank.receiveShadow = true;
    root.add(bank);

    // mist over the water
    const mistMat = M.particleMaterial({ color: 0xc2e8ec, size: 0.85, additive: true, sparkle: 0.7 });
    mistMat.uniforms.uPixelRatio.value = Math.min(2, window.devicePixelRatio || 1);
    const MN = 300;
    const mp = new Float32Array(MN * 3), ms = new Float32Array(MN), mz = new Float32Array(MN);
    for (let i = 0; i < MN; i++) {
      const t = r();
      const x = lerp(-1.12, 1.10, t);
      const z = streamCenter(x).z + (r() - 0.5) * 0.15;
      mp[i * 3] = x; mp[i * 3 + 1] = surfaceHeight(x, z) + 0.015 + r() * 0.09; mp[i * 3 + 2] = z;
      ms[i] = r(); mz[i] = 0.35 + r() * 1.1;
    }
    const mg = new THREE.BufferGeometry();
    mg.setAttribute('position', new THREE.BufferAttribute(mp, 3));
    mg.setAttribute('aSeed', new THREE.BufferAttribute(ms, 1));
    mg.setAttribute('aSize', new THREE.BufferAttribute(mz, 1));
    const mist = new THREE.Points(mg, mistMat);
    mist.frustumCulled = false;
    mist.renderOrder = 7;
    root.add(mist);

    return { mesh, mat, bank, mist, mistMat, path };
  })();

  /* ============================== PEBBLES ============================== */
  const pebbles = (() => {
    const geo = new THREE.DodecahedronGeometry(1, 0);
    const p = geo.attributes.position;
    const rr = rng(21);
    for (let i = 0; i < p.count; i++) {
      const s = 0.72 + rr() * 0.55;
      p.setXYZ(i, p.getX(i) * s, p.getY(i) * s * 0.6, p.getZ(i) * s);
    }
    geo.computeVertexNormals();
    const N = 300;
    const mat = M.pbr({ map: stoneTex.map, normalMap: stoneTex.normalMap, color: 0x918b82, roughness: 0.7, metalness: 0.02 });
    const mesh = new THREE.InstancedMesh(geo, mat, N);
    mesh.castShadow = true; mesh.receiveShadow = true;
    const mtx = new THREE.Matrix4(), q = new THREE.Quaternion();
    let n = 0;
    for (let i = 0; i < N; i++) {
      const t = r();
      const x = lerp(-1.15, 1.12, t);
      const c = streamCenter(x);
      const sideSign = r() < 0.5 ? -1 : 1;
      const off = c.w * (1.1 + r() * 1.7) * sideSign;
      const z = c.z + off;
      if (Math.abs(z) > 0.70) continue;
      const s = 0.007 + r() * 0.015;
      q.setFromEuler(new THREE.Euler(r() * 0.4, r() * TAU, r() * 0.4));
      mtx.compose(V3(x, surfaceHeight(x, z) + s * 0.3, z), q, V3(s, s, s * (0.8 + r() * 0.5)));
      mesh.setMatrixAt(n++, mtx);
    }
    mesh.count = n;
    mesh.instanceMatrix.needsUpdate = true;
    root.add(mesh);
    return { mesh, count: n };
  })();

  /* ============================== FLOWERS ============================== */
  const flowers = (() => {
    const petalTex = petalTexture();
    const stemGeo = new THREE.CylinderGeometry(0.0014, 0.0026, 1, 5, 1, true);
    stemGeo.translate(0, 0.5, 0);
    const petals = [];
    for (let i = 0; i < 6; i++) {
      const g = new THREE.PlaneGeometry(0.011, 0.019, 1, 2);
      g.translate(0, 0.0095, 0);
      g.rotateX(-0.6);
      g.rotateY((i / 6) * TAU);
      petals.push(g);
    }
    const headGeo = mergeGeometries(petals, false);
    const centreGeo = new THREE.SphereGeometry(0.0038, 8, 6);

    const N = 220;
    const stemMat = M.pbr({ color: 0x4d7a33, roughness: 0.68, metalness: 0.0 });
    const petalMat = M.pbr({ map: petalTex.map, color: 0xffffff, roughness: 0.52, metalness: 0.0, side: THREE.DoubleSide });
    const centreMat = M.pbr({ color: 0xf0c04c, roughness: 0.58, metalness: 0.0, emissive: 0x3a2a08, emissiveIntensity: 0.6 });

    const stems = new THREE.InstancedMesh(stemGeo, stemMat, N);
    const heads = new THREE.InstancedMesh(headGeo, petalMat, N);
    const centres = new THREE.InstancedMesh(centreGeo, centreMat, N);
    for (const m of [stems, heads, centres]) { m.frustumCulled = false; }
    stems.receiveShadow = true;

    const bir = [], dur = [], sc = [], sd = [], ti = [];
    const colors = [];
    const mtx = new THREE.Matrix4();
    let n = 0;
    const palette = [0xf7f2e7, 0xf4cbd8, 0xeadcf6, 0xfce7ab, 0xddefe1, 0xf6d9c4];
    const cA = new THREE.Color(), cB = new THREE.Color();
    for (let i = 0; i < N; i++) {
      const a = r() * TAU;
      const rad = 0.15 + Math.pow(r(), 0.68) * 0.94;
      const x = Math.cos(a) * rad, z = Math.sin(a) * rad * 0.82;
      if (Math.abs(x) > 1.20 || Math.abs(z) > 0.68) continue;
      const c = streamCenter(x);
      if (Math.abs(z - c.z) < c.w * 1.8) continue;
      bir.push(T.flower0 + Math.hypot(x, z) * 7.5 + r() * 7.5);
      dur.push(2.0 + r() * 2.2);
      sc.push(0.028 + r() * 0.042);
      sd.push(r()); ti.push(r());
      cA.setHex(palette[(r() * palette.length) | 0]);
      cB.setHSL(0.03 + r() * 0.09, 0.45, 0.72);
      cA.lerp(cB, r() * 0.35);
      colors.push(cA.r, cA.g, cA.b);
      mtx.identity();
      stems.setMatrixAt(n, mtx); heads.setMatrixAt(n, mtx); centres.setMatrixAt(n, mtx);
      n++;
    }
    for (const m of [stems, heads, centres]) m.count = n;

    const setAttrs = (geo, arrs) => {
      const names = ['aBirth', 'aDuration', 'aScale', 'aSeed', 'aTint'];
      arrs.forEach((arr, i) => geo.setAttribute(names[i], new THREE.InstancedBufferAttribute(new Float32Array(arr), 1)));
    };
    const shared = [bir, dur, sc, sd, ti];
    // each InstancedMesh owns its geometry clone for attributes
    heads.geometry = headGeo.clone();
    centres.geometry = centreGeo.clone();
    setAttrs(stems.geometry, shared);
    setAttrs(heads.geometry, shared);
    setAttrs(centres.geometry, shared);
    heads.geometry.setAttribute('aColor', new THREE.InstancedBufferAttribute(new Float32Array(colors), 3));

    const grow = (mat, kind) => {
      mat.onBeforeCompile = (shader) => {
        shader.uniforms.uTime = M.GLOBAL.uTime;
        shader.uniforms.uWind = M.GLOBAL.uWind;
        mat.userData.uniforms = shader.uniforms;
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', `#include <common>
            attribute float aBirth; attribute float aDuration; attribute float aScale;
            attribute float aSeed; attribute float aTint;
            uniform float uTime; uniform float uWind;
            varying float vG; varying float vS;`)
          .replace('#include <begin_vertex>', `#include <begin_vertex>
            float fg = clamp((uTime - aBirth) / max(aDuration, 0.001), 0.0, 1.0);
            fg = fg * fg * (3.0 - 2.0 * fg);
            vG = fg; vS = aSeed;
            ${kind === 'stem' ? `
              float h = aScale * fg;
              transformed.y *= h;
              transformed.xz *= (0.55 + 0.45 * fg);
              transformed.x += sin(uTime * 1.3 + aSeed * 22.0) * 0.10 * uWind * fg * h * 3.0;
            ` : `
              float bloom = smoothstep(0.30, 1.0, fg);
              float s = aScale * (0.2 + 0.8 * bloom) / 0.011;
              transformed *= s;
              transformed.y += aScale * fg * 1.35;
              transformed.x += sin(uTime * 1.5 + aSeed * 25.0) * 0.09 * uWind * aScale * fg * 2.0;
              transformed.z += cos(uTime * 1.15 + aSeed * 18.0) * 0.07 * uWind * aScale * fg * 2.0;
            `}`);
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', `#include <common>\nuniform float uTime;\nvarying float vG; varying float vS;`)
          .replace('#include <dithering_fragment>', `#include <dithering_fragment>
            ${kind === 'stem' ? '' : 'gl_FragColor.rgb *= 0.5 + 0.5 * vG;'}`);
      };
      mat.customProgramCacheKey = () => 'flower-' + kind;
      M.register(mat);
    };
    grow(stemMat, 'stem'); grow(petalMat, 'head'); grow(centreMat, 'head');

    // per-instance petal colour
    petalMat.onBeforeCompile = ((orig) => (shader) => {
      orig(shader);
      shader.vertexShader = 'attribute vec3 aColor;\nvarying vec3 vICol;\n' + shader.vertexShader;
      shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvICol = aColor;');
      shader.fragmentShader = 'varying vec3 vICol;\n' + shader.fragmentShader;
      shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= vICol;');
    })(petalMat.onBeforeCompile);

    root.add(stems); root.add(heads); root.add(centres);
    return { stems, heads, centres, count: n };
  })();

  /* ============================== SPORES ============================== */
  const spores = (() => {
    const N = 460;
    const pos = new Float32Array(N * 3), sd = new Float32Array(N), sz = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const a = r() * TAU, rad = Math.pow(r(), 0.58) * 0.98;
      pos[i * 3] = Math.cos(a) * rad;
      pos[i * 3 + 1] = 0.04 + Math.pow(r(), 1.35) * 1.20;
      pos[i * 3 + 2] = Math.sin(a) * rad * 0.85;
      sd[i] = r();
      sz[i] = 0.30 + Math.pow(r(), 2.4) * 1.5;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aSeed', new THREE.BufferAttribute(sd, 1));
    g.setAttribute('aSize', new THREE.BufferAttribute(sz, 1));
    const mat = M.particleMaterial({ color: 0xaef2bc, size: 1.05, additive: true, sparkle: 0.85 });
    mat.uniforms.uPixelRatio.value = Math.min(2, window.devicePixelRatio || 1);
    mat.uniforms.uRange.value.set(1.7, 1.25, 1.5);
    mat.uniforms.uCenter.value.set(0, 0.62, 0);
    const p = new THREE.Points(g, mat);
    p.frustumCulled = false;
    p.renderOrder = 8;
    root.add(p);
    return { points: p, mat, count: N };
  })();

  /* ============================== API ============================== */
  return {
    root,
    parts: { soil, moss, grass, stream, pebbles, flowers, spores },
    update(t, life) {
      M.setUniform(soil.mat, 'uLife', life);
      const fill = smoothstep(clamp((t - T.water0) / (T.water1 - T.water0), 0, 1));
      stream.mat.userData.fill.value = fill;
      stream.mesh.visible = fill > 0.002;
      stream.bank.visible = fill > 0.002;
      stream.mistMat.uniforms.uOpacity.value = fill * 0.8;
      stream.mist.visible = fill > 0.02;
      spores.mat.uniforms.uOpacity.value = smoothstep(clamp((t - T.life0) / 9, 0, 1));
    },
    stats: {
      moss: moss.count, grass: grass.count, pebbles: pebbles.count,
      flowers: flowers.count, spores: spores.count
    }
  };
}