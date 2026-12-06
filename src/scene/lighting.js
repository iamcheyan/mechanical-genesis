/**
 * LIGHTING & ATMOSPHERE.
 *
 * The grade travels with the story: a cold, desaturated industrial interior
 * gives way to warm natural light as life arrives. Colours are linear-space
 * radiance values; tone mapping and the final grade happen in post.
 */
import * as THREE from 'three';
import { T } from '../util/timeline.js';
import { clamp, lerp, smoothstep } from '../util/math.js';

const C = (hex) => new THREE.Color(hex);

const GRADE = {
  // cold industrial start
  ambCold: C(0x66788a).multiplyScalar(0.78),
  ambWarm: C(0x7f8870).multiplyScalar(0.86),
  hemiSkyCold: C(0x93a6b8),
  hemiSkyWarm: C(0xc6d4c0),
  hemiGndCold: C(0x3a332c),
  hemiGndWarm: C(0x5a5236),
  sunCold: C(0xcfdcea),
  sunWarm: C(0xffdcae),
  fillCold: C(0x5d6a78),
  fillWarm: C(0x9a9276)
};

export function createLighting(scene, renderer) {
  /* ---------------- key: sun through the window ---------------- */
  const sun = new THREE.DirectionalLight(0xffe0bb, 3.2);
  sun.position.set(-3.4, 3.5, 1.15);
  sun.target.position.set(0.15, 0.10, 0.0);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.near = 0.5;
  sun.shadow.camera.far = 12;
  const S = 2.1;
  sun.shadow.camera.left = -S; sun.shadow.camera.right = S;
  sun.shadow.camera.top = S; sun.shadow.camera.bottom = -S;
  sun.shadow.bias = -0.00035;
  sun.shadow.normalBias = 0.012;
  sun.shadow.radius = 2.2;
  scene.add(sun); scene.add(sun.target);

  /* ---------------- hemisphere: sky/ground bounce ---------------- */
  const hemi = new THREE.HemisphereLight(0x50606e, 0x241f1b, 0.55);
  scene.add(hemi);

  /* ---------------- ambient base ---------------- */
  const amb = new THREE.AmbientLight(0x2b3540, 0.5);
  scene.add(amb);

  /* ---------------- window spill: broad, soft, motivated ---------------- */
  const spill = new THREE.DirectionalLight(0xbcd2e4, 1.1);
  spill.position.set(-2.6, 1.9, -0.3);
  spill.target.position.set(0.2, 0.0, 0.1);
  scene.add(spill); scene.add(spill.target);

  /* ---------------- cool fill from the room interior ---------------- */
  const fill = new THREE.DirectionalLight(0x39434e, 0.55);
  fill.position.set(2.6, 1.8, 2.4);
  scene.add(fill);

  /* ---------------- practical: hanging bulbs ---------------- */
  const bulbs = [];
  {
    const spots = [[-0.95, 2.25, -0.6], [0.85, 2.45, 0.4], [0.1, 2.05, -1.5]];
    for (const [x, y, z] of spots) {
      const p = new THREE.PointLight(0xffb46a, 0.0, 2.6, 2.0);
      p.position.set(x, y, z);
      scene.add(p);
      bulbs.push({ light: p, base: new THREE.Vector3(x, y, z), phase: Math.random() * 6.28 });
    }
  }

  /* ---------------- the seed's own glow ---------------- */
  const coreLight = new THREE.PointLight(0xffb060, 0.0, 1.6, 2.0);
  coreLight.position.set(0, 0.215, 0);
  scene.add(coreLight);

  /* ---------------- life glow rising from the ecosystem ---------------- */
  const lifeLight = new THREE.PointLight(0x8fe0a0, 0.0, 2.2, 2.0);
  lifeLight.position.set(0, 0.22, 0);
  scene.add(lifeLight);

  const canopyLight = new THREE.PointLight(0xa8e8b0, 0.0, 1.8, 2.0);
  canopyLight.position.set(0, 0.85, 0);
  scene.add(canopyLight);

  /* ---------------- water shimmer ---------------- */
  const waterLight = new THREE.PointLight(0x9fd8e0, 0.0, 1.0, 2.0);
  waterLight.position.set(-0.3, 0.06, 0.15);
  scene.add(waterLight);

  /* ---------------- environment (PMREM from a procedural room) ---------------- */
  let envRT = null;
  function buildEnvironment(pmrem) {
    const envScene = new THREE.Scene();
    // gradient dome
    const domeMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      uniforms: {},
      vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: `
        varying vec3 vP;
        void main(){
          vec3 d = normalize(vP);
          float up = d.y * 0.5 + 0.5;
          vec3 sky = mix(vec3(0.055,0.062,0.075), vec3(0.42,0.50,0.60), pow(up, 1.4));
          // warm window blob
          float w = pow(max(0.0, dot(d, normalize(vec3(-0.85, 0.35, 0.1)))), 12.0);
          sky += vec3(1.5, 1.15, 0.75) * w * 1.6;
          // bench bounce from below
          float b = pow(max(0.0, -d.y), 2.0);
          sky += vec3(0.10, 0.075, 0.055) * b;
          gl_FragColor = vec4(sky, 1.0);
        }`
    });
    const dome = new THREE.Mesh(new THREE.SphereGeometry(8, 24, 16), domeMat);
    envScene.add(dome);
    // a few emissive cards for specular interest
    const cardGeo = new THREE.PlaneGeometry(2, 2);
    const cards = [
      { p: [-3.2, 1.8, 0.4], r: [0, Math.PI / 2, 0], c: 0xffe2bb, i: 3.2, s: [2.2, 2.6] },
      { p: [2.6, 2.2, -1.6], r: [0, -0.9, 0], c: 0x4a5560, i: 0.7, s: [3, 3] },
      { p: [0, 3.4, 0], r: [Math.PI / 2, 0, 0], c: 0x2a2e33, i: 0.5, s: [6, 6] }
    ];
    for (const c of cards) {
      const m = new THREE.Mesh(cardGeo, new THREE.MeshBasicMaterial({ color: new THREE.Color(c.c).multiplyScalar(c.i) }));
      m.position.set(...c.p); m.rotation.set(...c.r); m.scale.set(c.s[0], c.s[1], 1);
      envScene.add(m);
    }
    envRT = pmrem.fromScene(envScene, 0.04);
    scene.environment = envRT.texture;
    domeMat.dispose();
    dome.geometry.dispose();
  }

  /* ---------------- fog ---------------- */
  scene.fog = new THREE.FogExp2(0x1a1e24, 0.055);

  /* ---------------- update ---------------- */
  const tmpColor = new THREE.Color();
  function update(t, life, energy) {
    const warm = smoothstep(clamp((t - T.warm0) / (T.warm1 - T.warm0)));
    const grow = smoothstep(clamp((t - T.trunk0) / (T.trunk1 - T.trunk0 + 4)));

    // key light: cools down in colour temperature but gains intensity
    sun.color.copy(GRADE.sunCold).lerp(GRADE.sunWarm, warm);
    sun.intensity = lerp(3.2, 6.4, warm) * (0.9 + 0.1 * Math.sin(t * 0.21));
    sun.position.set(
      lerp(-3.5, -3.15, warm),
      lerp(3.2, 3.75, warm),
      lerp(1.35, 0.85, warm)
    );

    hemi.color.copy(GRADE.hemiSkyCold).lerp(GRADE.hemiSkyWarm, warm);
    hemi.groundColor.copy(GRADE.hemiGndCold).lerp(GRADE.hemiGndWarm, warm * 0.8 + grow * 0.2);
    hemi.intensity = lerp(1.05, 1.90, warm);

    amb.color.copy(GRADE.ambCold).lerp(GRADE.ambWarm, warm);
    amb.intensity = lerp(0.72, 1.30, warm);

    spill.color.copy(GRADE.sunCold).lerp(GRADE.sunWarm, warm);
    spill.intensity = lerp(1.35, 2.35, warm);

    fill.color.copy(GRADE.fillCold).lerp(GRADE.fillWarm, warm);
    fill.intensity = lerp(0.95, 1.45, warm);

    // bulbs flicker on early, then fade as daylight takes over
    for (const b of bulbs) {
      const on = smoothstep(clamp((t - 1.2) / 2.4)) * (1 - smoothstep(clamp((t - 26) / 16)) * 0.72);
      const flick = 0.86 + 0.14 * Math.sin(t * 9.3 + b.phase) * Math.sin(t * 3.1 + b.phase * 2);
      b.light.intensity = on * flick * 0.85;
    }

    // seed core
    coreLight.intensity = energy * 0.85;
    coreLight.color.setHSL(lerp(0.085, 0.30, life * 0.8), 0.75, 0.55);
    coreLight.distance = lerp(0.85, 1.7, life);

    // ecosystem glow
    lifeLight.intensity = life * 0.45;
    lifeLight.position.y = 0.18 + life * 0.10;
    canopyLight.intensity = grow * life * 0.40;
    canopyLight.position.y = 0.45 + grow * 0.55;

    // water glints
    waterLight.intensity = smoothstep(clamp((t - T.water0) / 4)) * 0.35 *
      (0.7 + 0.3 * Math.sin(t * 2.7)) * 0.5;

    // atmosphere clears as the world greens up
    const fogD = lerp(0.042, 0.024, warm);
    scene.fog.density = fogD;
    tmpColor.setHex(0x1a1e24).lerp(new THREE.Color(0x24302a), warm * 0.7);
    scene.fog.color.copy(tmpColor);
    renderer.toneMappingExposure = lerp(1.02, 1.22, warm);
  }

  return {
    sun, hemi, amb, fill, spill, bulbs, coreLight, lifeLight, canopyLight, waterLight,
    buildEnvironment,
    update,
    get env() { return envRT; }
  };
}