/**
 * POST-PROCESSING CHAIN.
 *
 *   scene (HDR, MSAA, half-float)
 *     → depth-of-field (golden-angle bokeh, depth-aware CoC)
 *     → bloom (dual-filter Kawub, threshold + soft knee)
 *     → grade (split-tone, saturation, contrast, vignette)
 *     → ACES tonemap + filmic sRGB + grain + chromatic fringe
 *
 * Everything runs at the render resolution; the UI/HUD is a DOM overlay so
 * video export never bakes controls into the frame.
 */
import * as THREE from 'three';

/* RawShaderMaterial gets no built-in attributes, so the fullscreen
 * triangle carries its own. */
const FSQuad = {
  vertex: /* glsl */`
    precision highp float;
    attribute vec3 position;
    attribute vec2 uv;
    varying vec2 vUv;
    void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
  `
};

function makeTarget(w, h, opts = {}) {
  const t = new THREE.WebGLRenderTarget(Math.max(1, w), Math.max(1, h), {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    depthBuffer: !!opts.depth,
    stencilBuffer: false,
    samples: opts.samples ?? 0,
    generateMipmaps: false,
    ...opts
  });
  t.texture.colorSpace = THREE.NoColorSpace;
  t.texture.generateMipmaps = false;
  return t;
}

export class PostFX {
  constructor(renderer, scene, camera, { width, height, samples = 4 } = {}) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.width = width; this.height = height;
    this.samples = samples;

    this.sceneRT = makeTarget(width, height, { depth: true, samples });
    this.dofRT = makeTarget(width, height, {});
    this.bloomA = []; this.bloomB = [];
    const levels = 5;
    for (let i = 0; i < levels; i++) {
      const s = Math.pow(2, i + 1);
      this.bloomA.push(makeTarget(Math.ceil(width / s), Math.ceil(height / s), {}));
      this.bloomB.push(makeTarget(Math.ceil(width / s), Math.ceil(height / s), {}));
    }
    this.finalRT = makeTarget(width, height, {});

    // ---- fullscreen triangle
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));
    this.quadGeo = geo;
    this.quadCam = new THREE.Camera();
    this.quadScene = new THREE.Scene();
    this.quad = new THREE.Mesh(geo, null);
    this.quad.frustumCulled = false;
    this.quadScene.add(this.quad);

    this._buildPasses();
  }

  _mat(frag, uniforms, opts = {}) {
    return new THREE.RawShaderMaterial({
      vertexShader: FSQuad.vertex,
      fragmentShader: frag,
      uniforms,
      depthTest: false,
      depthWrite: false,
      ...opts
    });
  }

  _blit(material, target) {
    this.quad.material = material;
    this.renderer.setRenderTarget(target || null);
    this.renderer.render(this.quadScene, this.quadCam);
  }

  _buildPasses() {
    const { width: w, height: h } = this;

    /* ---------------- depth-of-field ---------------- */
    this.dofMat = this._mat(/* glsl */`
      precision highp float;
      varying vec2 vUv;
      uniform sampler2D tColor;
      uniform sampler2D tDepth;
      uniform vec2 uResolution;
      uniform float uNear;
      uniform float uFar;
      uniform float uFocus;
      uniform float uAperture;
      uniform float uMaxCoC;

      // perspective depth buffer -> metres in front of the camera
      float linDepth(vec2 uv){
        float d = texture2D(tDepth, uv).x;
        return (uNear * uFar) / ((uFar - uNear) * d - uFar) * -1.0;
      }
      float cocOf(float z){
        // thin lens: blur grows with defocus, normalised by focal length so
        // the effect is stable across the film's focus range (0.3 m – 4 m)
        float c = (uFocus - z) / max(z, 0.05) * (uAperture * 0.010);
        return clamp(c, -uMaxCoC, uMaxCoC);
      }
      void main(){
        vec2 texel = 1.0 / uResolution;
        float zC = linDepth(vUv);
        float radius = abs(cocOf(zC));

        vec3 center = texture2D(tColor, vUv).rgb;
        if (radius < 0.9) { gl_FragColor = vec4(center, 1.0); return; }

        /*
         * Gather formulation (the physically-correct direction for bokeh):
         * a sample contributes when ITS circle of confusion reaches back over
         * this pixel AND the sample is not in front of the focal surface.
         * A scatter-gather blend smears sharp foreground over soft background
         * and is what makes the image look smeared rather than defocused.
         */
        vec3 sum = vec3(0.0);
        float wsum = 0.0;
        const float golden = 2.39996323;
        const float NS = 44.0;
        for (int i = 0; i < 44; i++){
          float fi = float(i) + 0.5;
          float r = sqrt(fi / NS) * radius;
          float a = fi * golden;
          vec2 uv = vUv + vec2(cos(a), sin(a)) * r * texel;
          vec3 s = texture2D(tColor, uv).rgb;
          float zs = linDepth(uv);
          float cs = abs(cocOf(zs));
          float reach = clamp((cs - r * 0.92) / max(radius * 0.35, 0.001), 0.0, 1.0);
          float behind = step(zC - 0.02, zs);          // 1 when the sample is at/behind focus plane
          float w = reach * mix(0.05, 1.0, behind);
          // highlights keep their energy — this is what makes bokeh discs read
          float lum = dot(s, vec3(0.2126, 0.7152, 0.0722));
          w *= 1.0 + lum * 0.55;
          sum += s * w;
          wsum += w;
        }
        // the pixel's own colour always anchors the result
        float selfW = max(wsum, 0.35);
        vec3 outc = (sum + center * 0.55) / (wsum + 0.55);
        gl_FragColor = vec4(mix(center, outc, clamp(radius / 3.0, 0.0, 1.0)), 1.0);
      }
    `, {
      tColor: { value: this.sceneRT.texture },
      tDepth: { value: this.sceneRT.depthTexture },
      uResolution: { value: new THREE.Vector2(w, h) },
      uNear: { value: 0.05 }, uFar: { value: 40 },
      uFocus: { value: 1.0 }, uAperture: { value: 0.6 }, uMaxCoC: { value: 14.0 }
    });

    /* ---------------- bloom: prefilter ---------------- */
    this.prefilterMat = this._mat(/* glsl */`
      precision highp float;
      varying vec2 vUv;
      uniform sampler2D tColor;
      uniform vec2 uTexel;
      uniform float uThreshold;
      uniform float uKnee;
      void main(){
        vec3 c = texture2D(tColor, vUv + vec2(-uTexel.x, -uTexel.y)).rgb
               + texture2D(tColor, vUv + vec2( uTexel.x, -uTexel.y)).rgb
               + texture2D(tColor, vUv + vec2(-uTexel.x,  uTexel.y)).rgb
               + texture2D(tColor, vUv + vec2( uTexel.x,  uTexel.y)).rgb;
        c *= 0.25;
        float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
        float soft = clamp(lum - uThreshold + uKnee, 0.0, 2.0 * uKnee);
        soft = soft * soft / (4.0 * uKnee + 0.0001);
        float contrib = max(soft, lum - uThreshold) / max(lum, 0.0001);
        gl_FragColor = vec4(c * contrib, 1.0);
      }
    `, {
      tColor: { value: null },
      uTexel: { value: new THREE.Vector2() },
      uThreshold: { value: 0.95 }, uKnee: { value: 0.55 }
    });

    /* ---------------- bloom: downsample (13-tap) ---------------- */
    this.downMat = this._mat(/* glsl */`
      precision highp float;
      varying vec2 vUv;
      uniform sampler2D tColor;
      uniform vec2 uTexel;
      void main(){
        vec2 t = uTexel;
        vec3 a = texture2D(tColor, vUv + vec2(-2.0*t.x, 0.0)).rgb;
        vec3 b = texture2D(tColor, vUv + vec2(-1.0*t.x, -1.0*t.y)).rgb;
        vec3 c = texture2D(tColor, vUv + vec2( 0.0,    -2.0*t.y)).rgb;
        vec3 d = texture2D(tColor, vUv + vec2( 1.0*t.x, -1.0*t.y)).rgb;
        vec3 e = texture2D(tColor, vUv + vec2( 2.0*t.x, 0.0)).rgb;
        vec3 f = texture2D(tColor, vUv + vec2( 1.0*t.x,  1.0*t.y)).rgb;
        vec3 g = texture2D(tColor, vUv + vec2( 0.0,     2.0*t.y)).rgb;
        vec3 h = texture2D(tColor, vUv + vec2(-1.0*t.x,  1.0*t.y)).rgb;
        vec3 i = texture2D(tColor, vUv).rgb;
        vec3 j = texture2D(tColor, vUv + vec2(-0.5*t.x, -0.5*t.y)).rgb;
        vec3 k = texture2D(tColor, vUv + vec2( 0.5*t.x, -0.5*t.y)).rgb;
        vec3 l = texture2D(tColor, vUv + vec2( 0.5*t.x,  0.5*t.y)).rgb;
        vec3 m = texture2D(tColor, vUv + vec2(-0.5*t.x,  0.5*t.y)).rgb;
        // Codex-style 13-tap downsample
        vec3 r = i * 0.125;
        r += (a + c + e + g) * 0.03125;
        r += (b + d + f + h) * 0.0625;
        r += (j + k + l + m) * 0.125;
        gl_FragColor = vec4(r, 1.0);
      }
    `, { tColor: { value: null }, uTexel: { value: new THREE.Vector2() } });

    /* ---------------- bloom: upsample (tent) ---------------- */
    this.upMat = this._mat(/* glsl */`
      precision highp float;
      varying vec2 vUv;
      uniform sampler2D tColor;
      uniform sampler2D tPrev;
      uniform vec2 uTexel;
      uniform float uRadius;
      void main(){
        vec2 t = uTexel * uRadius;
        vec3 s = texture2D(tColor, vUv).rgb * 4.0;
        s += texture2D(tColor, vUv + vec2(-t.x, 0.0)).rgb * 2.0;
        s += texture2D(tColor, vUv + vec2( t.x, 0.0)).rgb * 2.0;
        s += texture2D(tColor, vUv + vec2(0.0, -t.y)).rgb * 2.0;
        s += texture2D(tColor, vUv + vec2(0.0,  t.y)).rgb * 2.0;
        s += texture2D(tColor, vUv + vec2(-t.x, -t.y)).rgb;
        s += texture2D(tColor, vUv + vec2( t.x, -t.y)).rgb;
        s += texture2D(tColor, vUv + vec2(-t.x,  t.y)).rgb;
        s += texture2D(tColor, vUv + vec2( t.x,  t.y)).rgb;
        s /= 16.0;
        vec3 prev = texture2D(tPrev, vUv).rgb;
        gl_FragColor = vec4(s + prev, 1.0);
      }
    `, { tColor: { value: null }, tPrev: { value: null }, uTexel: { value: new THREE.Vector2() }, uRadius: { value: 1.0 } });

    /* ---------------- composite + grade ---------------- */
    this.gradeMat = this._mat(/* glsl */`
      precision highp float;
      varying vec2 vUv;
      uniform sampler2D tColor;
      uniform sampler2D tBloom;
      uniform vec2 uResolution;
      uniform float uBloom;
      uniform float uExposure;
      uniform float uTime;
      uniform float uLife;
      uniform float uVignette;
      uniform float uGrain;
      uniform float uChroma;
      uniform float uSaturation;
      uniform float uContrast;
      uniform vec3 uShadowTint;
      uniform vec3 uHighTint;
      uniform float uFade;

      // ACES fitted (Stephen Hill)
      vec3 aces(vec3 x){
        const mat3 ACESIn = mat3(
          0.59719, 0.07600, 0.02840,
          0.35458, 0.90834, 0.13383,
          0.04823, 0.01566, 0.83777);
        const mat3 ACESOut = mat3(
           1.60475, -0.10208, -0.00327,
          -0.53108,  1.10813, -0.07276,
          -0.07367, -0.00605,  1.07602);
        vec3 v = ACESIn * x;
        vec3 a = v * (v + 0.0245786) - 0.000090537;
        vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
        return clamp(ACESOut * (a / b), 0.0, 1.0);
      }
      vec3 linearToSRGB(vec3 c){
        return mix(c * 12.92, 1.055 * pow(c, vec3(1.0/2.4)) - 0.055, step(0.0031308, c));
      }
      float hash(vec2 p){
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
      }
      void main(){
        vec2 uv = vUv;
        vec2 d = uv - 0.5;
        float r2 = dot(d, d);

        // chromatic aberration scales with radius
        float ca = uChroma * (0.0016 + r2 * 0.0055);
        vec3 col;
        col.r = texture2D(tColor, uv + d * ca).r;
        col.g = texture2D(tColor, uv).g;
        col.b = texture2D(tColor, uv - d * ca).b;

        vec3 bloom = texture2D(tBloom, uv).rgb;
        col += bloom * uBloom;

        col *= uExposure;

        // split tone: cool shadows / warm highlights, drifting with life
        float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
        vec3 shadow = uShadowTint;
        vec3 high = uHighTint;
        col *= mix(shadow, high, smoothstep(0.05, 0.85, lum));

        // saturation & contrast
        float l2 = dot(col, vec3(0.2126, 0.7152, 0.0722));
        col = mix(vec3(l2), col, uSaturation);
        col = (col - 0.5) * uContrast + 0.5;

        // vignette
        float vig = smoothstep(0.92, 0.18, r2 * 1.55);
        col *= mix(1.0, vig, uVignette);

        col = aces(col);
        col = linearToSRGB(col);

        // fine grain, stronger in the shadows
        float g = hash(uv * uResolution + fract(uTime) * 137.0) - 0.5;
        col += g * uGrain * (1.0 - smoothstep(0.0, 0.6, dot(col, vec3(0.333))));

        col *= uFade;
        gl_FragColor = vec4(col, 1.0);
      }
    `, {
      tColor: { value: null }, tBloom: { value: null },
      uResolution: { value: new THREE.Vector2(w, h) },
      uBloom: { value: 0.26 }, uExposure: { value: 1.0 },
      uTime: { value: 0 }, uLife: { value: 0 },
      uVignette: { value: 0.55 }, uGrain: { value: 0.035 }, uChroma: { value: 1.0 },
      uSaturation: { value: 1.0 }, uContrast: { value: 1.02 },
      uShadowTint: { value: new THREE.Vector3(0.90, 0.96, 1.08) },
      uHighTint: { value: new THREE.Vector3(1.06, 1.00, 0.92) },
      uFade: { value: 1.0 }
    });
  }

  setSize(width, height, samples) {
    this.width = width; this.height = height;
    if (samples !== undefined) this.samples = samples;
    this.sceneRT.setSize(width, height);
    this.sceneRT.samples = this.samples;
    this.dofRT.setSize(width, height);
    for (let i = 0; i < this.bloomA.length; i++) {
      const s = Math.pow(2, i + 1);
      this.bloomA[i].setSize(Math.ceil(width / s), Math.ceil(height / s));
      this.bloomB[i].setSize(Math.ceil(width / s), Math.ceil(height / s));
    }
    this.finalRT.setSize(width, height);
    this.dofMat.uniforms.uResolution.value.set(width, height);
    this.gradeMat.uniforms.uResolution.value.set(width, height);
  }

  render(opts) {
    const {
      time, focus, aperture, exposure = 1.0, bloom = 0.26,
      life = 0, fade = 1, vignette = 0.55, grain = 0.035, chroma = 1.0,
      saturation = 1.0, contrast = 1.02,
      shadowTint, highTint, dofEnabled = true
    } = opts;

    const renderer = this.renderer;
    const camera = this.camera;
    const prevTarget = renderer.getRenderTarget();

    /* ---- 1. scene into HDR buffer ---- */
    renderer.setRenderTarget(this.sceneRT);
    renderer.clear();
    renderer.render(this.scene, camera);

    /* ---- 2. depth of field ---- */
    let colorSource = this.sceneRT.texture;
    if (dofEnabled && aperture > 0.001) {
      const u = this.dofMat.uniforms;
      u.tColor.value = this.sceneRT.texture;
      u.tDepth.value = this.sceneRT.depthTexture;
      u.uNear.value = camera.near;
      u.uFar.value = camera.far;
      u.uFocus.value = focus;
      u.uAperture.value = aperture;
      this._blit(this.dofMat, this.dofRT);
      colorSource = this.dofRT.texture;
    }

    /* ---- 3. bloom pyramid ---- */
    const levels = this.bloomA.length;
    this.prefilterMat.uniforms.tColor.value = colorSource;
    this.prefilterMat.uniforms.uTexel.value.set(1 / this.width, 1 / this.height);
    this.prefilterMat.uniforms.uThreshold.value = 1.35;
    this._blit(this.prefilterMat, this.bloomA[0]);

    for (let i = 1; i < levels; i++) {
      const src = this.bloomA[i - 1];
      this.downMat.uniforms.tColor.value = src.texture;
      this.downMat.uniforms.uTexel.value.set(1 / src.width, 1 / src.height);
      this._blit(this.downMat, this.bloomA[i]);
    }
    // upsample chain back into bloomB
    this.upMat.uniforms.tColor.value = this.bloomA[levels - 1].texture;
    this.upMat.uniforms.tPrev.value = this.bloomA[levels - 1].texture;
    this.upMat.uniforms.uTexel.value.set(1 / this.bloomA[levels - 1].width, 1 / this.bloomA[levels - 1].height);
    this._blit(this.upMat, this.bloomB[levels - 1]);
    for (let i = levels - 2; i >= 0; i--) {
      const dst = this.bloomB[i];
      this.upMat.uniforms.tColor.value = this.bloomA[i].texture;
      this.upMat.uniforms.tPrev.value = this.bloomB[i + 1].texture;
      this.upMat.uniforms.uTexel.value.set(1 / dst.width, 1 / dst.height);
      this._blit(this.upMat, dst);
    }

    /* ---- 4. grade + tonemap to screen ---- */
    const g = this.gradeMat.uniforms;
    g.tColor.value = colorSource;
    g.tBloom.value = this.bloomB[0].texture;
    g.uBloom.value = bloom;
    g.uExposure.value = exposure;
    g.uTime.value = time;
    g.uLife.value = life;
    g.uVignette.value = vignette;
    g.uGrain.value = grain;
    g.uChroma.value = chroma;
    g.uSaturation.value = saturation;
    g.uContrast.value = contrast;
    g.uFade.value = fade;
    if (shadowTint) g.uShadowTint.value.copy(shadowTint);
    if (highTint) g.uHighTint.value.copy(highTint);
    this._blit(this.gradeMat, null);

    renderer.setRenderTarget(prevTarget);
  }

  dispose() {
    this.sceneRT.dispose(); this.dofRT.dispose(); this.finalRT.dispose();
    this.bloomA.forEach(t => t.dispose());
    this.bloomB.forEach(t => t.dispose());
    this.dofMat.dispose(); this.prefilterMat.dispose();
    this.downMat.dispose(); this.upMat.dispose(); this.gradeMat.dispose();
    this.quadGeo.dispose();
  }
}