/**
 * MECHANICAL GENESIS — application shell.
 *
 * Owns the renderer, the film's systems, the transport and the UI.
 * Everything the viewer sees is a pure function of `transport.time`.
 */
import * as THREE from 'three';
import { FILM, T, seg, lifeLevel, coreEnergy, clamp01 } from './util/timeline.js';
import { clamp, lerp, smoothstep, fmtTime } from './util/math.js';
import { Transport } from './core/transport.js';
import { PostFX } from './core/postfx.js';
import { ScorePlayer } from './core/audio.js';
import * as M from './core/materials.js';
import { createLighting } from './scene/lighting.js';
import { buildStudio } from './scene/studio.js';
import { buildSeed } from './scene/seed.js';
import { buildTree } from './scene/tree.js';
import { buildEcology } from './scene/ecology.js';
import { createCameraDirector } from './scene/camera.js';

const $ = (s) => document.querySelector(s);

export class Film {
  constructor(canvas, opts = {}) {
    this.canvas = canvas;
    this.opts = opts;
    this.width = opts.width || window.innerWidth;
    this.height = opts.height || window.innerHeight;
    this.pixelRatio = Math.min(window.devicePixelRatio || 1, opts.maxPR || 2);
    this.dofEnabled = opts.dof !== false;
    this.quality = opts.quality || 'high';

    this.transport = new Transport({ fps: FILM.fps, duration: FILM.duration });
    this.score = new ScorePlayer();

    this._initRenderer();
    this._initScene();
    this._buildWorld();
    this._initPost();
    this._initUI();
    this.scoreReady = false;

    this.transport.onTick((t) => this.update(t));
    this.update(0);
    this._ready = true;
    window.__MG__ = this;   // handle for the exporter / debugging
  }

  /* ------------------------------------------------------------------ */
  _initRenderer() {
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: false,
      alpha: false,
      powerPreference: 'high-performance',
      stencil: false,
      preserveDrawingBuffer: true
    });
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(this.width, this.height, false);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping;   // graded in post
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.info.autoReset = false;
    this._infoSnapshot = { calls: 0, triangles: 0 };
    this.renderer.setClearColor(0x0a0c0f, 1);
  }

  _initScene() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0d1013);
    this.camera = new THREE.PerspectiveCamera(34, this.width / this.height, 0.03, 40);
    this.camera.position.set(2.3, 1.3, 2.6);
    this.director = createCameraDirector(this.camera);
    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    this.pmrem.compileEquirectangularShader();
  }

  _buildWorld() {
    const t0 = performance.now();
    this.lighting = createLighting(this.scene, this.renderer);
    this.lighting.buildEnvironment(this.pmrem);

    this.studio = buildStudio(this.scene, this.renderer);
    this.seed = buildSeed(this.scene);
    this.tree = buildTree(this.scene);
    this.ecology = buildEcology(this.scene);

    // a soft contact shadow under the seed so it sits on the bench
    this._contactShadow();

    this.buildMs = performance.now() - t0;
    this._collectStats();
    if (typeof window !== 'undefined') window.__SCENE__ = this.scene;
  }

  _contactShadow() {
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const x = c.getContext('2d');
    const g = x.createRadialGradient(128, 128, 8, 128, 128, 126);
    g.addColorStop(0, 'rgba(0,0,0,0.72)');
    g.addColorStop(0.45, 'rgba(0,0,0,0.34)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = g; x.fillRect(0, 0, 256, 256);
    const tex = new THREE.CanvasTexture(c);
    const mat = new THREE.MeshBasicMaterial({
      map: tex, transparent: true, depthWrite: false, opacity: 0.85,
      blending: THREE.MultiplyBlending
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.9), mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = 0.0022;
    mesh.renderOrder = 1;
    this.scene.add(mesh);
    this.contactShadow = mesh;
  }

  _initPost() {
    const w = Math.floor(this.width * this.pixelRatio);
    const h = Math.floor(this.height * this.pixelRatio);
    this.post = new PostFX(this.renderer, this.scene, this.camera, {
      width: w, height: h, samples: this.quality === 'high' ? 4 : 0
    });
    this.post.dofMat.uniforms.uMaxCoC.value = this.quality === 'high' ? 16 : 8;
  }

  _collectStats() {
    const s = this.tree.stats, e = this.ecology.stats;
    this.stats = {
      build: Math.round(this.buildMs),
      branches: s.branches,
      leaves: s.leaves,
      canopy: s.canopy,
      treeHeight: s.height.toFixed(2),
      moss: e.moss, grass: e.grass, flowers: e.flowers,
      pebbles: e.pebbles, spores: e.spores,
      drawCalls: 0, triangles: 0
    };
  }

  /* ================================================================== */
  /*  UPDATE — the whole film as a function of time                     */
  /* ================================================================== */
  update(t, stepping = false) {
    M.GLOBAL.uTime.value = t;
    // wind picks up as the canopy fills out
    M.GLOBAL.uWind.value = 0.25 + smoothstep(clamp01((t - T.leaf0) / 14)) * 0.95;

    const life = lifeLevel(t);
    const energy = coreEnergy(t);

    // ---- camera
    const cam = this.director.apply(t);

    // ---- systems
    this.seed.update(t, { open: seg(t, T.shell1, T.openDone), energy, life });
    this.tree.update(t);
    this.ecology.update(t, life);
    this.lighting.update(t, life, energy);

    // hanging bulbs: emissive glass so they read as practicals, not lamps
    {
      const on = smoothstep(clamp01((t - 1.2) / 2.4)) * (1 - smoothstep(clamp01((t - 26) / 16)) * 0.72);
      const flick = 0.9 + 0.1 * Math.sin(t * 9.3) * Math.sin(t * 3.1);
      const glass = this.studio.bulbGlass;
      if (glass) {
        glass.emissive.setRGB(1.0 * on * flick, 0.66 * on * flick, 0.34 * on * flick);
        glass.emissiveIntensity = 1.6;
      }
    }

    // dust thickens in the shaft early, thins once the room fills with life
    const dustMat = this.studio.dust.mat;
    dustMat.uniforms.uOpacity.value = lerp(0.85, 0.42, life);
    // the light shaft follows the sun
    this.studio.shaft.mat.uniforms.uIntensity.value = lerp(0.16, 0.40, smoothstep(clamp01((t - T.warm0) / (T.warm1 - T.warm0))));

    // contact shadow deepens as the canopy shades the bench
    this.contactShadow.material.opacity = 0.85 - life * 0.25;

    // ---- post-processing parameters, animated with the story
    const warm = smoothstep(clamp01((t - T.warm0) / (T.warm1 - T.warm0)));
    const grade = this.post.gradeMat.uniforms;
    grade.uShadowTint.value.set(lerp(0.90, 1.00, warm), lerp(0.96, 0.99, warm), lerp(1.10, 0.95, warm));
    grade.uHighTint.value.set(lerp(0.96, 1.08, warm), lerp(0.99, 1.01, warm), lerp(1.06, 0.88, warm));
    grade.uSaturation.value = lerp(0.86, 1.16, warm) + life * 0.06;
    grade.uContrast.value = lerp(1.03, 1.00, warm);
    grade.uBloom.value = lerp(0.18, 0.28, warm) + energy * 0.07;
    grade.uVignette.value = lerp(0.62, 0.44, warm);
    grade.uGrain.value = lerp(0.042, 0.026, warm);
    grade.uExposure.value = this.renderer.toneMappingExposure;

    // fade in from black at the very start, out at the end
    const fadeIn = smoothstep(clamp01(t / 1.6));
    const fadeOut = 1 - smoothstep(clamp01((t - T.fadeOut0) / (T.fadeOut1 - T.fadeOut0)));
    const fade = Math.min(fadeIn, fadeOut);

    this.post.render({
      time: t,
      focus: cam.focus,
      aperture: this.dofEnabled ? cam.aperture : 0,
      exposure: this.renderer.toneMappingExposure,
      bloom: grade.uBloom.value,
      life, fade,
      vignette: grade.uVignette.value,
      grain: grade.uGrain.value,
      chroma: 1.0,
      saturation: grade.uSaturation.value,
      contrast: grade.uContrast.value,
      dofEnabled: this.dofEnabled
    });

    const info = this.renderer.info.render;
    this.stats.drawCalls = info.calls;
    this.stats.triangles = info.triangles;

    this._updateUI(t, cam, stepping);
  }

  /* ================================================================== */
  /*  UI                                                                */
  /* ================================================================== */
  _initUI() {
    this.ui = {
      root: $('#ui'),
      play: $('#btn-play'),
      restart: $('#btn-restart'),
      mute: $('#btn-mute'),
      fs: $('#btn-fullscreen'),
      hide: $('#btn-hide'),
      show: $('#btn-show'),
      scrub: $('#scrub'),
      time: $('#timecode'),
      shot: $('#shot-name'),
      stats: $('#stats'),
      loader: $('#loader'),
      loaderBar: $('#loader-bar'),
      loaderText: $('#loader-text'),
      titles: $('#titles'),
      hud: $('#hud'),
      titleA: $('#title-a'),
      titleB: $('#title-b'),
      titleC: $('#title-c'),
      endCard: $('#end-card')
    };
    this.uiHidden = false;

    const u = this.ui;
    u.play.addEventListener('click', () => {
      this.transport.toggle();
      this._syncAudio();
      this._updatePlayIcon();
    });
    u.restart.addEventListener('click', () => {
      this.transport.restart();
      this._syncAudio();
      this._updatePlayIcon();
    });
    u.mute.addEventListener('click', () => {
      this.score.setMuted(!this.score.muted);
      u.mute.classList.toggle('off', this.score.muted);
      u.mute.textContent = this.score.muted ? '🔇' : '🔊';
    });
    u.fs.addEventListener('click', () => {
      if (!document.fullscreenElement) document.documentElement.requestFullscreen?.();
      else document.exitFullscreen?.();
    });
    u.hide.addEventListener('click', () => this.setUIHidden(true));
    u.show.addEventListener('click', () => this.setUIHidden(false));

    u.scrub.addEventListener('input', () => {
      const t = (parseFloat(u.scrub.value) / 1000) * FILM.duration;
      this.transport.pause();
      this.transport.seek(t);
      this._syncAudio();
      this._updatePlayIcon();
    });
    u.scrub.addEventListener('pointerdown', () => { this._wasPlaying = this.transport.playing; this.transport.pause(); });
    u.scrub.addEventListener('pointerup', () => {
      if (this._wasPlaying) { this.transport.play(); this._syncAudio(); }
      this._updatePlayIcon();
    });

    window.addEventListener('keydown', (e) => {
      if (e.target.tagName === 'INPUT') return;
      switch (e.key) {
        case ' ': e.preventDefault(); this.transport.toggle(); this._syncAudio(); this._updatePlayIcon(); break;
        case 'r': case 'R': this.transport.restart(); this._syncAudio(); this._updatePlayIcon(); break;
        case 'f': case 'F': u.fs.click(); break;
        case 'h': case 'H': this.setUIHidden(!this.uiHidden); break;
        case 'm': case 'M': u.mute.click(); break;
        case 'ArrowLeft': this.transport.seek(this.transport.time - (e.shiftKey ? 5 : 1 / 30)); this._syncAudio(); break;
        case 'ArrowRight': this.transport.seek(this.transport.time + (e.shiftKey ? 5 : 1 / 30)); this._syncAudio(); break;
        case 'ArrowUp': this.transport.seek(this.transport.time - 10); this._syncAudio(); break;
        case 'ArrowDown': this.transport.seek(this.transport.time + 10); this._syncAudio(); break;
      }
    });

    window.addEventListener('resize', () => this.resize());

    // timeline markers
    const marks = [
      [T.glowOn, 'ignition'], [T.shell1, 'deployment'], [T.trunk0, 'emergence'],
      [T.leaf0, 'foliage'], [T.water0, 'water'], [T.reveal0, 'reveal']
    ];
    const mk = $('#markers');
    for (const [t, label] of marks) {
      const d = document.createElement('div');
      d.className = 'marker';
      d.style.left = `${(t / FILM.duration) * 100}%`;
      d.innerHTML = `<span>${label}</span>`;
      mk.appendChild(d);
    }

    const scrub = u.scrub;
    scrub.addEventListener('pointerdown', () => { scrub._dragging = true; });
    window.addEventListener('pointerup', () => { scrub._dragging = false; });
    scrub.addEventListener('input', () => {
      scrub.style.setProperty('--p', `${(scrub.value / 10).toFixed(1)}%`);
    });

    // fade the control hint away once the viewer has seen it
    setTimeout(() => { const h = $('#hint'); if (h) h.style.opacity = '0'; }, 9000);

    this._updatePlayIcon();
  }

  _updatePlayIcon() {
    this.ui.play.textContent = this.transport.playing ? '❚❚' : '▶';
    this.ui.play.title = this.transport.playing ? 'Pause (Space)' : 'Play (Space)';
  }

  setUIHidden(hidden) {
    this.uiHidden = hidden;
    this.ui.hud.classList.toggle('hidden', hidden);
    this.ui.show.classList.toggle('visible', hidden);
    this.ui.titles.classList.toggle('nohud', hidden);
  }

  _syncAudio() {
    if (!this.scoreReady) return;
    this.score.sync(this.transport.time, this.transport.playing);
  }

  _updateUI(t, cam, stepping) {
    const u = this.ui;
    if (!u.scrub._dragging) {
      u.scrub.value = String(Math.round((t / FILM.duration) * 1000));
    }
    u.time.textContent = `${fmtTime(t)} / ${fmtTime(FILM.duration)}`;
    const info = this.director.info(t);
    u.shot.textContent = info.name.replace('-', ' ').toUpperCase();
    if (!stepping) {
      u.stats.textContent =
        `${this.stats.drawCalls} calls · ${(this.stats.triangles / 1000).toFixed(0)}k tris · ` +
        `${this.transport.stats.fps.toFixed(0)} fps · ` +
        `build ${this.stats.build}ms`;
    }
    this._updateTitles(t);
  }

  _updateTitles(t) {
    const el = this.ui.titles;
    // main title
    const a = this.ui.titleA, b = this.ui.titleB, c = this.ui.titleC;
    const inA = seg(t, T.titleIn, T.titleFull);
    const outA = 1 - seg(t, T.titleHold, T.titleOut);
    const oA = Math.min(inA, outA);
    a.style.opacity = oA.toFixed(3);
    a.style.transform = `translateY(${(1 - inA) * 26 - (1 - outA) * 18}px) scale(${lerp(0.965, 1, inA)})`;
    a.style.letterSpacing = `${lerp(0.34, 0.22, inA)}em`;

    const inB = seg(t, T.titleIn + 0.5, T.titleFull + 0.6);
    b.style.opacity = (Math.min(inB, outA) * 0.9).toFixed(3);
    b.style.transform = `translateY(${(1 - inB) * 18}px)`;

    const inC = seg(t, T.titleIn + 1.0, T.titleFull + 1.0);
    c.style.opacity = (Math.min(inC, outA) * 0.75).toFixed(3);

    // end credits
    const e = this.ui.endCard;
    const inE = seg(t, T.endIn, T.endFull);
    const outE = 1 - seg(t, T.endIn + 6.0, T.endOut);
    const oE = Math.min(inE, outE);
    e.style.opacity = oE.toFixed(3);
    e.style.transform = `translateY(${(1 - inE) * 20}px)`;
    for (const row of e.querySelectorAll('.credit-row')) {
      const d = parseFloat(row.dataset.d || 0);
      const o = seg(t, T.endIn + 0.4 + d, T.endIn + 1.6 + d);
      row.style.opacity = (o * 0.92).toFixed(3);
      row.style.transform = `translateY(${(1 - o) * 12}px)`;
    }
  }

  /* ================================================================== */
  async start() {
    const u = this.ui;
    const setLoad = (p, txt) => {
      u.loaderBar.style.width = `${(p * 100).toFixed(0)}%`;
      if (txt) u.loaderText.textContent = txt;
      return new Promise(r => requestAnimationFrame(() => r()));
    };
    await setLoad(0.55, ' synthesising score…');
    try {
      await this.score.load();
      this.scoreReady = true;
    } catch (err) {
      console.warn('audio unavailable', err);
    }
    await setLoad(0.9, ' compiling shaders…');
    // warm the pipeline so the first displayed frame is already graded
    this.update(0);
    await setLoad(1, '');
    u.loader.classList.add('done');
    setTimeout(() => { u.loader.style.display = 'none'; }, 900);
    this.transport.play();
    this._syncAudio();
    this._updatePlayIcon();
  }

  resize(w = window.innerWidth, h = window.innerHeight) {
    this.width = w; this.height = h;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    const pw = Math.floor(w * this.pixelRatio), ph = Math.floor(h * this.pixelRatio);
    this.post.setSize(pw, ph);
  }

  setQuality(q) {
    this.quality = q;
    this.dofEnabled = q !== 'low';
    this.post.setSize(this.post.width, this.post.height, q === 'high' ? 4 : 0);
  }

  dispose() {
    this.transport.pause();
    this.score.stop();
    this.post.dispose();
    this.renderer.dispose();
  }
}