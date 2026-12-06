/**
 * Material library.
 *
 * Every material registers a shader patch that reads `uTime`, so the whole
 * film stays a pure function of time (frame-exact scrubbing + export).
 * Per-instance attributes carry the animation phase of each element
 * (growth, bloom, sway, shimmer) instead of touching CPU matrices.
 */
import * as THREE from 'three';
import { GLSL_NOISE, GLSL_UTIL } from './shaders.js';

/* Short aliases used inside hand-written shaders below. */
/**
 * mfbm/mvnoise take a vec3. Every call site below routes through these
 * helpers so a 2D coordinate can never silently break overload resolution.
 */
const GLSL_ALIAS = /* glsl */`
float mgFBM(vec2 p, int oct){ return mfbm(vec3(p, 0.0), int(oct)); }
float mgFBM(vec3 p, int oct){ return mfbm(p, int(oct)); }
float mgFBM(vec4 p, int oct){ return mfbm(p.xyz, int(oct)); }
float mgNoise(vec2 p){ return mvnoise(vec3(p, 0.0)); }
float mgNoise(vec3 p){ return mvnoise(p); }
float mgHash(vec3 p){ return mhash(p); }
`;

const registry = [];

export function register(mat) { registry.push(mat); return mat; }

export function tickMaterials(time, wind = 1) {
  for (let i = 0; i < registry.length; i++) {
    const u = registry[i].userData.uniforms;
    if (u.uTime) u.uTime.value = time;
    if (u.uWind) u.uWind.value = wind;
  }
}

export function resetMaterials() { registry.length = 0; }

/* ------------------------------------------------------------------ */
/*  Shared uniforms object (single source of truth, shared by refs)   */
/* ------------------------------------------------------------------ */
export const GLOBAL = {
  uTime: { value: 0 },
  uWind: { value: 1 }
};

function base(shader) {
  shader.uniforms.uTime = GLOBAL.uTime;
  shader.uniforms.uWind = GLOBAL.uWind;
}

/* =====================================================================
 *  Standard PBR with a custom fragment hook
 * ===================================================================== */
function patched(opts, { vertexHead = '', vertexTail = '', fragHead = '', fragTail = '', declV = '', declF = '' } = {}) {
  const mat = new THREE.MeshStandardMaterial(opts);
  mat.onBeforeCompile = (shader) => {
    base(shader);
    const vHead = `uniform float uTime;\nuniform float uWind;\n${GLSL_ALIAS}\n${declV}`;
    const fHead = `uniform float uTime;\nuniform float uWind;\n${GLSL_ALIAS}\n${declF}`;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${GLSL_NOISE}\n${GLSL_UTIL}\n${vHead}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${vertexHead}`)
      .replace('#include <project_vertex>', `#include <project_vertex>\n${vertexTail}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${GLSL_NOISE}\n${GLSL_UTIL}\n${fHead}`)
      .replace('#include <dithering_fragment>', `#include <dithering_fragment>\n${fragTail}`);
    if (fragHead) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <opaque_fragment>', `${fragHead}\n#include <opaque_fragment>`);
    }
    mat.userData.uniforms = shader.uniforms;
  };
  mat.customProgramCacheKey = () => mat.userData.cacheKey || mat.uuid;
  return register(mat);
}

/* =====================================================================
 *  WOOD — workbench top
 * ===================================================================== */
export function woodMaterial(maps, { repeat = 2.2 } = {}) {
  const m = new THREE.MeshStandardMaterial({
    map: maps.map, normalMap: maps.normalMap, roughnessMap: maps.roughnessMap,
    roughness: 0.72, metalness:0.02,
    normalScale: new THREE.Vector2(0.9, 0.9),
    color: 0xb0a49a
  });
  m.map.repeat.set(repeat, repeat);
  m.normalMap.repeat.set(repeat, repeat);
  m.roughnessMap.repeat.set(repeat, repeat);
  return register(m);
}

/* =====================================================================
 *  LEAVES — instanced, per-instance growth + unfurl + wind + translucency
 * ===================================================================== */
export function leafMaterial(maps) {
  const mat = patched({
    map: maps.map,
    normalMap: maps.normalMap,
    alphaMap: maps.alphaMap,
    transparent: true,
    alphaTest: 0.42,
    side: THREE.DoubleSide,
    roughness: 0.62,
    metalness: 0.0,
    color: 0xffffff,
    depthWrite: true
  }, {
    declV: `
      attribute vec3 aOffset;
      attribute vec3 aDir;      // growth direction in local space
      attribute vec3 aAxis;     // leaf's local x-axis
      attribute float aBirth;
      attribute float aDuration;
      attribute float aScale;
      attribute float aSeed;
      attribute float aTint;
      varying float vG;
      varying float vSeed;
      varying float vTint;
      varying vec2 vLeafUv;
      varying vec3 vWN;
    `,
    vertexHead: `
      float lg = clamp((uTime - aBirth) / max(aDuration, 0.001), 0.0, 1.0);
      lg = lg * lg * (3.0 - 2.0 * lg);
      vG = lg; vSeed = aSeed; vTint = aTint;
      vLeafUv = uv;
      // unfurl: start folded along the midrib, open outward
      float open = smoothstep(0.0, 0.72, lg);
      float fold = (1.0 - open);
      vec3 up = normalize(cross(aAxis, aDir) + vec3(0.0001));
      vec3 X = normalize(aAxis);
      vec3 Y = normalize(cross(X, aDir));
      mat3 basis = mat3(X, Y, aDir);
      vec3 lp = position * aScale;
      // fold around the midrib (local Y)
      float ang = fold * 1.35;
      float ca = cos(ang), sa = sin(ang);
      lp = vec3(lp.x * ca + lp.z * sa, lp.y, -lp.x * sa + lp.z * ca);
      // curl the tip back
      lp.z += (1.0 - open) * lp.y * lp.y * 1.6;
      vec3 wp = aOffset + basis * lp;
      // wind: leaflets flutter more than the branch
      float fl = sin(uTime * 2.7 + aSeed * 21.0) * 0.5 + sin(uTime * 4.3 + aSeed * 7.0) * 0.5;
      wp += vec3(fl * 0.5, fl * 0.22, fl * 0.42) * uWind * 0.014 * aScale * 26.0 * lg;
      transformed = (modelMatrix * vec4(wp, 1.0)).xzy * 0.0 + wp;
      vWN = normalize(mat3(modelMatrix) * (basis * normal));
    `,
    vertexTail: ``,
    declF: `
      varying float vG; varying float vSeed; varying float vTint;
      varying vec2 vLeafUv; varying vec3 vWN;
    `,
    fragTail: `
      // back-lighting translucency: cheap wrap-lighting approximation
      vec3 L = normalize(vec3(0.42, 0.76, -0.5));
      float wrap = clamp(dot(-vWN, L) * 0.5 + 0.5, 0.0, 1.0);
      float thin = clamp(1.0 - abs(dot(normalize(vViewPosition), vWN)), 0.0, 1.0);
      vec3 trans = vec3(0.42, 0.78, 0.24) * pow(wrap, 2.4) * thin * 0.85;
      gl_FragColor.rgb += trans * (0.35 + vTint * 0.5);
    `
  });
  mat.userData.cacheKey = 'leafmat';
  // scale/position handled fully in the vertex hook; keep matrices neutral
  return mat;
}

/* =====================================================================
 *  GRASS — instanced blades with sway + growth
 * ===================================================================== */
export function grassMaterial(maps) {
  const mat = patched({
    map: maps.map, alphaMap: maps.alphaMap, transparent: true, alphaTest: 0.28,
    side: THREE.DoubleSide, roughness: 0.88, metalness: 0.0, depthWrite: true
  }, {
    declV: `
      attribute vec3 aOffset;
      attribute vec3 aRot;      // yaw, lean, roll
      attribute float aBirth;
      attribute float aDuration;
      attribute float aScale;
      attribute float aSeed;
      attribute float aTint;
      varying float vG; varying float vTint; varying float vY;
      varying vec3 vGN;
    `,
    vertexHead: `
      float gg = clamp((uTime - aBirth) / max(aDuration, 0.001), 0.0, 1.0);
      gg = gg * gg * (3.0 - 2.0 * gg);
      vG = gg; vTint = aTint; vY = uv.y;
      float cy = cos(aRot.x), sy = sin(aRot.x);
      float cb = cos(aRot.y + uWind * 0.10 * sin(uTime * 1.7 + aSeed * 30.0) * gg), sb = sin(aRot.y + uWind * 0.10 * sin(uTime * 1.7 + aSeed * 30.0) * gg);
      float cr = cos(aRot.z), sr = sin(aRot.z);
      vec3 lp = position * aScale;
      lp.y *= mix(0.05, 1.0, gg);
      float t = clamp(lp.y / max(aScale, 0.001), 0.0, 1.5);
      // quadratic bend, plus a slow breeze
      float bendA = aRot.y + sin(uTime * 1.55 + aSeed * 27.0) * 0.22 * uWind * gg;
      lp.x += sin(bendA) * lp.y * lp.y * 3.4;
      lp.z += sin(bendA * 0.62 + 1.1) * lp.y * lp.y * 1.7;
      vec3 p1 = vec3(lp.x * cr - lp.y * sr, lp.x * sr + lp.y * cr, lp.z);
      vec3 p2 = vec3(p1.x * cy + p1.z * sy, p1.y, -p1.x * sy + p1.z * cy);
      transformed = aOffset + p2;
      // normal follows the blade: mostly up-and-out, tilted by the bend
      vec3 nLocal = normalize(vec3(-sin(bendA) * lp.y * 3.0, 0.55, 0.85));
      vGN = normalize(mat3(modelMatrix) * vec3(
        nLocal.x * cr + nLocal.y * sr,
        nLocal.y,
        -nLocal.x * sy * 0.0 + nLocal.z));
    `,
    declF: `varying float vG; varying float vTint; varying float vY; varying vec3 vGN;`,
    fragTail: `
      // soft ambient occlusion toward the root and a warm tip highlight
      float ao = mix(0.30, 1.0, pow(vY, 0.65));
      gl_FragColor.rgb *= ao;
      gl_FragColor.rgb *= 0.60 + vTint * 0.34;
      gl_FragColor.rgb += vec3(0.10, 0.13, 0.03) * pow(vY, 3.0) * 0.4;
      // wrap-lighting so blades never read as flat cut-outs
      vec3 L = normalize(vec3(0.35, 0.80, -0.45));
      float wrap = clamp(dot(-normalize(vGN), L) * 0.5 + 0.55, 0.0, 1.0);
      gl_FragColor.rgb *= 0.50 + wrap * 0.52;
    `
  });
  mat.userData.cacheKey = 'grassmat';
  return mat;
}

/* =====================================================================
 *  CANOPY — instanced leaf clusters (billboard-ish 3-plane tufts)
 * ===================================================================== */
export function canopyMaterial(maps) {
  const mat = patched({
    map: maps.map, alphaMap: maps.alphaMap, transparent: true, alphaTest: 0.3,
    side: THREE.DoubleSide, roughness: 0.66, metalness:0.0
  }, {
    declV: `
      attribute vec3 aOffset;
      attribute float aBirth;
      attribute float aDuration;
      attribute float aScale;
      attribute float aSeed;
      attribute float aTint;
      varying float vTint; varying float vG;
    `,
    vertexHead: `
      float cg = clamp((uTime - aBirth) / max(aDuration, 0.001), 0.0, 1.0);
      cg = cg * cg * (3.0 - 2.0 * cg);
      vG = cg; vTint = aTint;
      float s = aScale * (0.15 + 0.85 * cg);
      float sw = sin(uTime * 1.3 + aSeed * 17.0) * 0.13 * uWind;
      float cw = cos(sw), snw = sin(sw);
      vec3 lp = position * s;
      lp = vec3(lp.x * cw - lp.y * snw, lp.x * snw + lp.y * cw, lp.z);
      transformed = aOffset + lp;
    `,
    declF: `varying float vTint; varying float vG;`
  });
  mat.userData.cacheKey = 'canopymat';
  return mat;
}

/* =====================================================================
 *  WATER — animated ribbons with flow, ripples and fresnel
 * ===================================================================== */
export function waterMaterial(normals) {
  const mat = new THREE.MeshPhysicalMaterial({
    color: 0x123039,
    roughness: 0.06,
    metalness: 0.0,
    transmission: 0.0,
    transparent: true,
    opacity: 0.92,
    clearcoat: 1.0,
    clearcoatRoughness: 0.05,
    ior: 1.33,
    side: THREE.DoubleSide,
    depthWrite: false,
    normalMap: normals.n1,
    normalScale: new THREE.Vector2(0.35, 0.35)
  });
  mat.userData.fill = { value: 0 };
  mat.onBeforeCompile = (shader) => {
    base(shader);
    shader.uniforms.uFill = mat.userData.fill;
    mat.userData.uniforms = shader.uniforms;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${GLSL_NOISE}\nattribute float aFlow;\nattribute float aAcross;\nvarying float vFlow;\nvarying float vAcross;\nvarying vec3 vWPos;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vFlow = aFlow; vAcross = aAcross;
        transformed.y += sin(aFlow * 26.0 - uTime * 3.1) * 0.0016
                        + sin(aFlow * 11.0 + uTime * 1.7 + aAcross * 3.0) * 0.0022;
        vWPos = (modelMatrix * vec4(transformed,1.0)).xyz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${GLSL_NOISE}\nuniform float uTime;\nuniform float uFill;\nvarying float vFlow;\nvarying float vAcross;\nvarying vec3 vWPos;`)
      .replace('#include <map_fragment>', `
        vec2 wuv = vec2(vFlow * 7.0 - uTime * 0.42, vAcross * 1.6);
        vec3 n1 = texture2D(normalMap, wuv * 1.0).xyz * 2.0 - 1.0;
        vec3 n2 = texture2D(normalMap, wuv * 0.63 + vec2(uTime * 0.05, -uTime * 0.11)).xyz * 2.0 - 1.0;
        vec3 nn = normalize(vec3(n1.xy + n2.xy * 0.8, n1.z * n2.z));
        normal = normalize(normal + vec3(nn.x, nn.z, nn.y) * 0.55);
        float foam = clamp((nn.x + nn.y) * 1.4, 0.0, 1.0);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62,0.78,0.80), foam * 0.28);
        diffuseColor.a *= smoothstep(1.05, 0.86, abs(vAcross) * 2.0) * step(vFlow, uFill * 1.02 + 0.02);
      `)
      .replace('#include <opaque_fragment>', `
        float fres = pow(1.0 - clamp(dot(normalize(vViewPosition), normal), 0.0, 1.0), 3.0);
        outgoingLight += vec3(0.30,0.46,0.52) * fres * 0.9;
        float glint = pow(clamp(nn.z, 0.0, 1.0), 22.0);
        outgoingLight += vec3(1.0,0.94,0.82) * glint * 0.55;
        outgoingLight += vec3(0.10,0.22,0.20) * uFill * 0.35;
      `);
    mat.customProgramCacheKey = () => 'watermat';
  };
  return register(mat);
}

/* =====================================================================
 *  CORE GLOW — the living heart of the seed
 * ===================================================================== */
export function coreMaterial() {
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: GLOBAL.uTime,
      uEnergy: { value: 0 },
      uColorA: { value: new THREE.Color(0xffb347) },
      uColorB: { value: new THREE.Color(0x9ff2b0) }
    },
    vertexShader: /* glsl */`
      varying vec3 vN; varying vec3 vP; varying vec2 vUv;
      void main(){
        vUv = uv;
        vN = normalize(normalMatrix * normal);
        vec4 mv = modelViewMatrix * vec4(position,1.0);
        vP = mv.xyz;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */`
      uniform float uTime; uniform float uEnergy;
      uniform vec3 uColorA; uniform vec3 uColorB;
      varying vec3 vN; varying vec3 vP; varying vec2 vUv;
      ${GLSL_NOISE}
      ${GLSL_UTIL}
      ${GLSL_ALIAS}
      void main(){
        vec3 V = normalize(-vP);
        float fres = pow(1.0 - clamp(dot(V, normalize(vN)), 0.0, 1.0), 2.0);
        float cells = mgFBM(vUv * 9.0 + vec2(uTime * 0.22, uTime * 0.13), 4);
        float pulse = 0.62 + 0.38 * sin(uTime * 2.4 + cells * 8.0);
        vec3 c = mix(uColorA, uColorB, clamp(cells * 1.4, 0.0, 1.0));
        float i = uEnergy * (0.22 + fres * 1.05) * pulse;
        gl_FragColor = vec4(c * i * 0.92, clamp(i * 0.85, 0.0, 1.0));
      }`
  });
  return register(mat);
}

/* =====================================================================
 *  EMISSIVE SEAM — the glowing cracks in the shell
 * ===================================================================== */
export function seamMaterial() {
  const mat = new THREE.MeshBasicMaterial({
    color: 0xffc46b, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false
  });
  mat.onBeforeCompile = (shader) => {
    base(shader);
    shader.uniforms.uEnergy = { value: 0 };
    mat.userData.uniforms = shader.uniforms;
    shader.vertexShader = shader.vertexShader
      .replace('void main() {', 'varying vec3 vSeamPos;\nvoid main() {')
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvSeamPos = transformed;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform float uTime;\nuniform float uEnergy;`)
      .replace('void main() {', 'varying vec3 vSeamPos;\nvoid main() {')
      .replace('#include <opaque_fragment>', `
        float f = 0.55 + 0.45 * sin(uTime * 3.1 + vSeamPos.x * 40.0 + vSeamPos.y * 22.0);
        outgoingLight *= uEnergy * f * 1.05;
      `);
    mat.customProgramCacheKey = () => 'seammat';
  };
  return register(mat);
}

/* =====================================================================
 *  MECHANICAL SHELL — metal with a "living" tint creeping in
 * ===================================================================== */
export function shellMaterial(maps, { color = 0xd8b678, rough = 0.3, metal = 1.0 } = {}) {
  const mat = new THREE.MeshStandardMaterial({
    map: maps.map, normalMap: maps.normalMap, roughnessMap: maps.roughnessMap,
    color, roughness: rough, metalness: metal,
    envMapIntensity: 1.15,
    normalScale: new THREE.Vector2(0.75, 0.75)
  });
  mat.onBeforeCompile = (shader) => {
    base(shader);
    shader.uniforms.uLife = { value: 0 };
    mat.userData.uniforms = shader.uniforms;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform float uLife;\n${GLSL_NOISE}\n${GLSL_ALIAS}`)
      .replace('#include <map_fragment>', `
        #include <map_fragment>
        float mossAmt = mgFBM(vMapUv * 26.0, 3);
        float m = smoothstep(0.52, 0.78, mossAmt) * uLife;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.16,0.30,0.13), m * 0.75);
      `)
      .replace('#include <roughnessmap_fragment>', `
        #include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, 0.92, smoothstep(0.52,0.78, mgFBM(vMapUv*26.0,3)) * uLife);
      `);
    mat.customProgramCacheKey = () => 'shellmat';
  };
  return register(mat);
}

/* =====================================================================
 *  GLASS — jars and beakers
 * ===================================================================== */
export function glassMaterial(tint = 0xbfd8d2) {
  const mat = new THREE.MeshPhysicalMaterial({
    color: tint, roughness: 0.06, metalness: 0.0,
    transmission: 0.92, thickness: 0.06, ior: 1.48,
    transparent: true, opacity: 1.0, side: THREE.DoubleSide,
    clearcoat: 1.0, clearcoatRoughness: 0.04,
    envMapIntensity: 1.4
  });
  return register(mat);
}

/* =====================================================================
 *  LIQUID in jars
 * ===================================================================== */
export function liquidMaterial(color = 0x4a7a5e) {
  const mat = new THREE.MeshPhysicalMaterial({
    color, roughness: 0.12, metalness: 0.0, transmission: 0.55,
    thickness: 0.05, transparent: true, opacity: 0.85, ior: 1.35
  });
  return register(mat);
}

/* =====================================================================
 *  PARTICLES — dust motes and fireflies
 * ===================================================================== */
export function particleMaterial({ color = 0xffd9a0, size = 1.0, additive = true, sparkle = 0.4 } = {}) {
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    uniforms: {
      uTime: GLOBAL.uTime,
      uPixelRatio: { value: 1 },
      uScale: { value: size },
      uColor: { value: new THREE.Color(color) },
      uOpacity: { value: 1 },
      uSparkle: { value: sparkle },
      uRange: { value: new THREE.Vector3(1.2, 1.0, 1.2) },
      uCenter: { value: new THREE.Vector3(0, 0.6, 0) }
    },
    vertexShader: /* glsl */`
      attribute float aSeed;
      attribute float aSize;
      uniform float uTime; uniform float uPixelRatio; uniform float uScale;
      uniform vec3 uRange; uniform vec3 uCenter;
      varying float vFade; varying float vTw;
      void main(){
        vec3 p = position;
        float s = aSeed * 6.2831;
        // slow buoyant drift, wrapped inside the box
        p.x += sin(uTime * 0.21 + s * 3.1) * uRange.x * 0.16;
        p.y += mod(uTime * (0.012 + aSeed * 0.02) + aSeed, 1.0) * uRange.y * 0.5;
        p.z += cos(uTime * 0.17 + s * 2.3) * uRange.z * 0.16;
        p.y = uCenter.y + mod(p.y - uCenter.y + uRange.y * 0.5, uRange.y) - uRange.y * 0.5;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        float dist = -mv.z;
        gl_PointSize = clamp(aSize * uScale * uPixelRatio * (7.0 / max(dist, 0.05)), 0.6, 26.0);
        gl_Position = projectionMatrix * mv;
        vFade = clamp(1.0 - dist / 7.0, 0.0, 1.0) * smoothstep(0.0, 0.35, aSeed);
        vTw = 0.5 + 0.5 * sin(uTime * (1.4 + aSeed * 3.0) + s * 5.0);
      }
      
    `,
    fragmentShader: /* glsl */`
      uniform vec3 uColor; uniform float uOpacity; uniform float uSparkle;
      varying float vFade; varying float vTw;
      void main(){
        vec2 d = gl_PointCoord - 0.5;
        float r = length(d);
        if(r > 0.5) discard;
        float core = pow(1.0 - r * 2.0, 2.2);
        float halo = pow(1.0 - r * 2.0, 0.9) * 0.32;
        float i = (core + halo) * vFade * uOpacity * (1.0 - uSparkle + vTw * uSparkle * 2.0);
        gl_FragColor = vec4(uColor * i, i);
      }`
  });
  return register(mat);
}

/* =====================================================================
 *  LIGHT SHAFT — analytic volume from the window
 * ===================================================================== */
export function shaftMaterial() {
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: GLOBAL.uTime,
      uIntensity: { value: 0.5 },
      uColor: { value: new THREE.Color(0xffe6c0) }
    },
    vertexShader: /* glsl */`
      varying vec3 vWorld; varying vec2 vUv;
      void main(){
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */`
      uniform float uTime; uniform float uIntensity; uniform vec3 uColor;
      varying vec3 vWorld; varying vec2 vUv;
      ${GLSL_NOISE}
      ${GLSL_UTIL}
      ${GLSL_ALIAS}
      void main(){
        float edge = smoothstep(0.0, 0.22, vUv.x) * smoothstep(1.0, 0.78, vUv.x);
        float along = smoothstep(0.0, 0.10, vUv.y) * smoothstep(1.0, 0.42, vUv.y);
        float dust = mgFBM(vWorld * 5.0 + vec3(0.0, -uTime * 0.06, uTime * 0.03), 4);
        float streaks = 0.62 + 0.38 * sin(vUv.x * 34.0 + dust * 6.0);
        float i = edge * along * (0.42 + dust * 0.9) * streaks * uIntensity;
        gl_FragColor = vec4(uColor * i, i * 0.55);
      }`
  });
  return register(mat);
}

/* =====================================================================
 *  PLAIN helpers
 * ===================================================================== */
export function pbr(opts) { return register(new THREE.MeshStandardMaterial(opts)); }
export function phys(opts) { return register(new THREE.MeshPhysicalMaterial(opts)); }
export function basic(opts) { return register(new THREE.MeshBasicMaterial(opts)); }

export function setUniform(mat, name, value) {
  const u = mat.userData && mat.userData.uniforms;
  if (u && u[name]) u[name].value = value;
}