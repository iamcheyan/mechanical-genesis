/**
 * Procedural texture foundry.
 *
 * Every map in the film is generated at load time on an offscreen canvas:
 * wood, brass, steel, concrete, plaster, blueprints, leaf veins, grass,
 * bark, moss, soil, stone and water normals. No external assets.
 *
 * Textures are produced at a fixed size and colour-space; roughness /
 * normal maps are stored in linear space and reused across materials.
 */
import * as THREE from 'three';
import { rng, clamp, lerp, fbm3, noise3, ridged3, TAU } from '../util/math.js';

const cache = new Map();
function memo(key, fn) {
  if (!cache.has(key)) cache.set(key, fn());
  return cache.get(key);
}

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  return { c, ctx, w, h };
}

/**
 * Texture budgets. The full 1024² generators are expensive on a software
 * rasteriser; headless tooling drops to a lighter tier so iteration stays
 * interactive. Real-time playback always uses the full set.
 */
export const TEX_BUDGET = (() => {
  const q = (typeof window !== 'undefined' && window.__MG_TEXTURE_BUDGET) || 'high';
  if (q === 'low') return { wood: 384, metal: 384, detail: 256, micro: 128 };
  if (q === 'mid') return { wood: 640, metal: 640, detail: 384, micro: 256 };
  return { wood: 1024, metal: 1024, detail: 512, micro: 256 };
})();
const B = TEX_BUDGET;
const px = (n) => Math.max(64, Math.min(2048, Math.round(n)));

/** Sobel-ish height→normal conversion. `strength` in [0,1]. */
function heightToNormal(ctx, w, h, strength = 1) {
  const src = ctx.getImageData(0, 0, w, h).data;
  const out = new Uint8ClampedArray(w * h * 4);
  const H = (x, y) => {
    x = (x + w) % w; y = (y + h) % h;
    const i = (y * w + x) * 4;
    return (src[i] * 0.299 + src[i + 1] * 0.587 + src[i + 2] * 0.114) / 255;
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (H(x + 1, y) - H(x - 1, y)) * strength * 4;
      const dy = (H(x, y + 1) - H(x, y - 1)) * strength * 4;
      let nx = -dx, ny = -dy, nz = 1;
      const l = Math.hypot(nx, ny, nz);
      nx /= l; ny /= l; nz /= l;
      const i = (y * w + x) * 4;
      out[i] = (nx * 0.5 + 0.5) * 255;
      out[i + 1] = (ny * 0.5 + 0.5) * 255;
      out[i + 2] = (nz * 0.5 + 0.5) * 255;
      out[i + 3] = 255;
    }
  }
  return out;
}

function toTexture(c, { srgb = true, repeat = 1, aniso = 8, wrap = THREE.RepeatWrapping } = {}) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = wrap;
  t.repeat.set(repeat, repeat);
  t.anisotropy = aniso;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

function dataTexture(data, w, h, { repeat = 1, aniso = 8 } = {}) {
  const c = canvas(w, h);
  const img = c.ctx.createImageData(w, h);
  img.data.set(data);
  c.ctx.putImageData(img, 0, 0);
  return toTexture(c.c, { srgb: false, repeat, aniso });
}

/* ======================================================================= */
/*                                   WOOD                                   */
/* ======================================================================= */
export function woodMaps(seed = 7, size = B.wood) {
  return memo(`wood${seed}${size}`, () => {
    const { c, ctx, w, h } = canvas(px(size), px(size));
    const img = ctx.createImageData(w, h);
    const d = img.data;
    const r = rng(seed);
    const knots = [];
    for (let i = 0; i < 5; i++) knots.push({ x: r() * w, y: r() * h, rad: 30 + r() * 90, s: 0.6 + r() * 0.6 });
    // plank seams along V
    const planks = 4;
    const seamAt = [];
    for (let i = 1; i < planks; i++) seamAt.push((i / planks) * h + (r() - 0.5) * 20);

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        // distorted ring field -> grain running along X
        let warp = fbm3(x * 0.004, y * 0.02, 0.5, 3) * 46;
        for (const k of knots) {
          const dx = x - k.x, dy = y - k.y;
          const dist = Math.hypot(dx, dy * 2.6);
          warp += Math.exp(-dist * dist / (k.rad * k.rad)) * k.rad * 1.5 * k.s;
        }
        const ring = Math.sin((x * 0.032 + warp) * 1.0) * 0.5 + 0.5;
        const fine = fbm3(x * 0.34, y * 0.055, 3.1, 2) * 0.5 + 0.5;
        const pore = Math.pow(noise3(x * 1.9, y * 0.32, 9.2) * 0.5 + 0.5, 5.0);

        let g = ring * 0.5 + fine * 0.34 + 0.16;
        g = Math.pow(g, 1.15) * 0.75 + 0.25;
        let cr = lerp(52, 116, g), cg = lerp(34, 78, g), cb = lerp(22, 48, g);
        // wear / patina blotches
        const pat = fbm3(x * 0.008, y * 0.008, 21, 4) * 0.5 + 0.5;
        const wear = clamp((pat - 0.46) * 2.6);
        cr = lerp(cr, 150, wear * 0.18); cg = lerp(cg, 132, wear * 0.18); cb = lerp(cb, 112, wear * 0.18);
        // darkening in pores
        const pk = 1 - pore * 0.55;
        cr *= pk; cg *= pk; cb *= pk;
        // seams between planks
        for (const s of seamAt) {
          const dd = Math.abs(y - s);
          if (dd < 3.2) { const k = 1 - dd / 3.2; cr *= 1 - k * 0.72; cg *= 1 - k * 0.72; cb *= 1 - k * 0.72; }
        }
        d[i] = cr; d[i + 1] = cg; d[i + 2] = cb; d[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    const normalData = heightToNormal(ctx, w, h, 0.55);

    // roughness: glossier where worn/polished, matte in pores
    const rc = canvas(size, size);
    const rimg = rc.ctx.createImageData(w, h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const v = d[i] / 255;
        const g = clamp(0.80 - v * 0.34 + fbm3(x * 0.02, y * 0.02, 5, 3) * 0.16);
        rimg.data[i] = rimg.data[i + 1] = rimg.data[i + 2] = g * 255;
        rimg.data[i + 3] = 255;
      }
    }
    rc.ctx.putImageData(rimg, 0, 0);
    return {
      map: toTexture(c, { repeat: 1 }),
      normalMap: dataTexture(normalData, w, h),
      roughnessMap: toTexture(rc.c, { srgb: false })
    };
  });
}

/* ======================================================================= */
/*                          METAL (brass / steel)                           */
/* ======================================================================= */
function metalMaps({ size = B.metal, seed = 3, base, hi, rough, oxidation, brushed = true }) {
  const { c, ctx, w, h } = canvas(size, size);
  const img = ctx.createImageData(w, h);
  const d = img.data;
  const [br, bg, bb] = base, [hr, hg, hb] = hi;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      // anisotropic brushing streaks
      let streak = 0;
      if (brushed) {
        streak = fbm3(x * 0.9, y * 0.014, seed * 3.3, 3) * 0.5
               + fbm3(x * 2.6, y * 0.05, seed, 2) * 0.5;
      } else {
        streak = fbm3(x * 0.05, y * 0.05, seed, 4) * 0.5;
      }
      const grain = streak * 0.5 + 0.5;
      const m = clamp(grain * 0.9 + 0.05);
      let cr = lerp(br, hr, m), cg = lerp(bg, hg, m), cb = lerp(bb, hb, m);

      // fine scratches
      const sc = noise3(x * 0.06, y * 1.4, seed * 7) * 0.5 + 0.5;
      const scratch = Math.pow(clamp((sc - 0.62) * 5), 2) * (brushed ? 0.5 : 0.22);
      cr += scratch * 60; cg += scratch * 60; cb += scratch * 60;

      // oxidation / tarnish patches
      const ox = fbm3(x * 0.012, y * 0.012, seed * 11, 5) * 0.5 + 0.5;
      const oxf = clamp((ox - 0.54) * 3.4) * oxidation;
      const edge = ridged3(x * 0.05, y * 0.05, seed * 2, 3) * oxf;
      cr = lerp(cr, cr * 0.52 + 34, oxf * 0.75 + edge * 0.2);
      cg = lerp(cg, cg * 0.5 + 30, oxf * 0.75 + edge * 0.2);
      cb = lerp(cb, cb * 0.55 + 26, oxf * 0.7 + edge * 0.25);

      d[i] = cr; d[i + 1] = cg; d[i + 2] = cb; d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const normalData = heightToNormal(ctx, w, h, brushed ? 0.35 : 0.75);

  const rc = canvas(size, size);
  const rimg = rc.ctx.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const ox = fbm3(x * 0.012, y * 0.012, seed * 11, 5) * 0.5 + 0.5;
      const oxf = clamp((ox - 0.5) * 3.2);
      const g = clamp(rough + oxf * 0.34 - (d[i] / 255) * 0.10);
      rimg.data[i] = rimg.data[i + 1] = rimg.data[i + 2] = g * 255;
      rimg.data[i + 3] = 255;
    }
  }
  rc.ctx.putImageData(rimg, 0, 0);
  return {
    map: toTexture(c),
    normalMap: dataTexture(normalData, w, h),
    roughnessMap: toTexture(rc.c, { srgb: false })
  };
}

export const brassMaps = (size = B.metal, seed = 3) => memo(`brass${size}${seed}`, () =>
  metalMaps({ size, seed, base: [126, 92, 38], hi: [226, 190, 116], rough: 0.30, oxidation: 0.55 }));

export const steelMaps = (size = B.metal, seed = 5) => memo(`steel${size}${seed}`, () =>
  metalMaps({ size, seed, base: [104, 106, 110], hi: [176, 178, 182], rough: 0.34, oxidation: 0.7 }));

export const ironMaps = (size = B.detail, seed = 9) => memo(`iron${size}${seed}`, () =>
  metalMaps({ size, seed, base: [58, 54, 52], hi: [116, 108, 104], rough: 0.55, oxidation: 0.85, brushed: false }));

export const copperMaps = (size = B.detail, seed = 12) => memo(`copper${size}${seed}`, () =>
  metalMaps({ size, seed, base: [120, 58, 34], hi: [214, 132, 92], rough: 0.32, oxidation: 0.5 }));

/* ======================================================================= */
/*                              CONCRETE / PLASTER                          */
/* ======================================================================= */
export function concreteMaps(size = B.wood, seed = 21) {
  return memo(`conc${size}${seed}`, () => {
    size = px(size);
    const { c, ctx, w, h } = canvas(size, size);
    const img = ctx.createImageData(w, h); const d = img.data;
    const rc = canvas(size, size); const rimg = rc.ctx.createImageData(w, h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const n = fbm3(x * 0.035, y * 0.035, seed, 5) * 0.5 + 0.5;
        const g2 = fbm3(x * 0.24, y * 0.24, seed + 3, 3) * 0.5 + 0.5;
        const pit = Math.pow(clamp((g2 - 0.66) * 4), 2);
        const v = 74 + n * 46 + g2 * 22 - pit * 40;
        const stain = clamp((fbm3(x * 0.004, y * 0.004, seed + 9, 4) - 0.35) * 2.4);
        d[i] = v * (1 - stain * 0.18);
        d[i + 1] = v * (1 - stain * 0.16);
        d[i + 2] = v * (1 - stain * 0.10) + 4;
        d[i + 3] = 255;
        const r = clamp(0.86 - n * 0.12 + pit * 0.2);
        rimg.data[i] = rimg.data[i + 1] = rimg.data[i + 2] = r * 255; rimg.data[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0); rc.ctx.putImageData(rimg, 0, 0);
    return {
      map: toTexture(c),
      normalMap: dataTexture(heightToNormal(ctx, w, h, 0.5), w, h),
      roughnessMap: toTexture(rc.c, { srgb: false })
    };
  });
}

export function plasterMaps(size = B.detail, seed = 31) {
  return memo(`plaster${size}${seed}`, () => {
    size = px(size);
    const { c, ctx, w, h } = canvas(size, size);
    const img = ctx.createImageData(w, h); const d = img.data;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const grain = fbm3(x * 0.62, y * 0.62, seed, 3) * 0.5 + 0.5;
        const mottle = fbm3(x * 0.045, y * 0.045, seed + 5, 4) * 0.5 + 0.5;
        const trowel = Math.abs(noise3(x * 0.010, y * 0.085, seed + 9)) * 2;
        const stain = Math.pow(clamp((fbm3(x * 0.018, y * 0.018, seed + 13, 4) - 0.34) * 1.7), 1.8);
        // hairline cracks: thin ridges, not wide veins
        const ridge = Math.abs(noise3(x * 0.026, y * 0.026, seed + 21));
        const crack = Math.pow(clamp((0.055 - ridge) * 22), 2.0);
        let v = 126 + grain * 30 + mottle * 26 - trowel * 8;
        v *= 1 - stain * 0.16;
        v *= 1 - crack * 0.30;
        d[i] = v * 1.03; d[i + 1] = v * 0.99; d[i + 2] = v * 0.93; d[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return {
      map: toTexture(c),
      normalMap: dataTexture(heightToNormal(ctx, w, h, 0.4), w, h)
    };
  });
}

export function floorMaps(size = B.wood, seed = 44) {
  return memo(`floor${size}${seed}`, () => {
    size = px(size);
    const { c, ctx, w, h } = canvas(size, size);
    const img = ctx.createImageData(w, h); const d = img.data;
    const rc = canvas(size, size); const rimg = rc.ctx.createImageData(w, h);
    const tiles = 4, ts = w / tiles;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const tx = Math.floor(x / ts), ty = Math.floor(y / ts);
        const shade = ((tx * 7 + ty * 13) % 5) / 5;
        const n = fbm3(x * 0.014, y * 0.014, seed, 5) * 0.5 + 0.5;
        const grout = (Math.abs((x % ts) - ts / 2) > ts / 2 - 4 || Math.abs((y % ts) - ts / 2) > ts / 2 - 4) ? 1 : 0;
        let v = 40 + n * 30 + shade * 16;
        if (grout) v *= 0.5;
        d[i] = v * 1.02; d[i + 1] = v; d[i + 2] = v * 0.96; d[i + 3] = 255;
        const r = clamp((grout ? 0.92 : 0.62) + n * 0.2 - shade * 0.06);
        rimg.data[i] = rimg.data[i + 1] = rimg.data[i + 2] = r * 255; rimg.data[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0); rc.ctx.putImageData(rimg, 0, 0);
    return {
      map: toTexture(c),
      normalMap: dataTexture(heightToNormal(ctx, w, h, 0.45), w, h),
      roughnessMap: toTexture(rc.c, { srgb: false })
    };
  });
}

/* ======================================================================= */
/*                              BLUEPRINT SHEET                             */
/* ======================================================================= */
export function blueprintTexture(seed = 61) {
  return memo(`bp${seed}`, () => {
    const w = B.wood, h = Math.round(B.wood * 0.707);
    const { c, ctx } = canvas(w, h);
    const r = rng(seed);
    ctx.fillStyle = '#16304a'; ctx.fillRect(0, 0, w, h);
    // paper grain
    const gi = ctx.getImageData(0, 0, w, h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const n = (fbm3(x * 0.06, y * 0.06, seed, 3)) * 12;
      gi.data[i] += n; gi.data[i + 1] += n; gi.data[i + 2] += n;
    }
    ctx.putImageData(gi, 0, 0);
    // grid
    ctx.strokeStyle = 'rgba(150,196,232,0.16)'; ctx.lineWidth = 1;
    for (let x = 0; x < w; x += 24) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
    for (let y = 0; y < h; y += 24) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }
    ctx.strokeStyle = 'rgba(170,208,240,0.3)'; ctx.lineWidth = 1.6;
    for (let x = 0; x < w; x += 120) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
    for (let y = 0; y < h; y += 120) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }

    // technical drawing: concentric mechanism
    const cx = 380, cy = 340;
    ctx.strokeStyle = 'rgba(214,236,255,0.85)'; ctx.lineWidth = 1.4;
    for (let k = 0; k < 5; k++) {
      const rad = 40 + k * 34;
      ctx.beginPath(); ctx.arc(cx, cy, rad, 0, TAU); ctx.stroke();
    }
    for (let k = 0; k < 26; k++) {
      const a = (k / 26) * TAU;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * 174, cy + Math.sin(a) * 174);
      ctx.lineTo(cx + Math.cos(a) * 200, cy + Math.sin(a) * 200);
      ctx.stroke();
    }
    // exploded side view
    ctx.strokeStyle = 'rgba(214,236,255,0.6)';
    ctx.beginPath();
    for (let i = 0; i < 40; i++) {
      const t = i / 39, x = 700 + t * 250, y = 250 + Math.sin(t * 6.0) * 40;
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    }
    ctx.stroke();
    ctx.setLineDash([6, 5]);
    ctx.beginPath(); ctx.moveTo(660, 250); ctx.lineTo(990, 250); ctx.stroke();
    ctx.setLineDash([]);
    // callouts
    ctx.strokeStyle = 'rgba(200,226,250,0.55)';
    for (let i = 0; i < 7; i++) {
      const x = 700 + r() * 260, y = 340 + r() * 260;
      ctx.beginPath(); ctx.moveTo(cx + 210, cy + 120); ctx.lineTo(x, y); ctx.stroke();
      ctx.beginPath(); ctx.arc(x, y, 4, 0, TAU); ctx.stroke();
      ctx.fillStyle = 'rgba(200,226,250,0.5)';
      ctx.font = '13px monospace'; ctx.fillText(`R${(r() * 90 + 10).toFixed(1)}`, x + 8, y + 4);
    }
    // title block
    ctx.strokeStyle = 'rgba(214,236,255,0.8)'; ctx.lineWidth = 2;
    ctx.strokeRect(w - 300, h - 120, 280, 100);
    ctx.beginPath(); ctx.moveTo(w - 300, h - 84); ctx.lineTo(w - 20, h - 84); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(w - 160, h - 84); ctx.lineTo(w - 160, h - 20); ctx.stroke();
    ctx.fillStyle = 'rgba(226,240,255,0.9)';
    ctx.font = '600 17px monospace';
    ctx.fillText('MECHANICAL GENESIS', w - 290, h - 94);
    ctx.font = '12px monospace'; ctx.fillStyle = 'rgba(200,226,250,0.7)';
    ctx.fillText('SEED ASSEMBLY / SHEET 04', w - 290, h - 62);
    ctx.fillText('SCALE 1:1', w - 150, h - 62);
    ctx.fillText('BRASS · STEEL', w - 290, h - 34);
    ctx.fillText('REV. C', w - 150, h - 34);
    return toTexture(c, { repeat: 1, wrap: THREE.ClampToEdgeWrapping });
  });
}

/* ======================================================================= */
/*                                  LEAVES                                  */
/* ======================================================================= */
/**
 * One leaf texture atlas row: albedo + vein height/normal + alpha shape.
 * Returns { map, normalMap, alphaMap, veinMask } — tinted per instance in the shader.
 */
export function leafMaps(size = B.detail, seed = 71) {
  return memo(`leaf${size}${seed}`, () => {
    size = px(size);
    const w = size, h = size;
    const { c, ctx } = canvas(w, h);
    const img = ctx.createImageData(w, h); const d = img.data;
    const hc = canvas(w, h); const himg = hc.ctx.createImageData(w, h);
    const ac = canvas(w, h); const aimg = ac.ctx.createImageData(w, h);

    for (let y = 0; y < h; y++) {
      const v = y / (h - 1);
      for (let x = 0; x < w; x++) {
        const u = x / (w - 1);
        const i = (y * w + x) * 4;
        // leaf silhouette: pointed ovate
        const cy = 0.5;
        const profile = Math.pow(Math.sin(Math.PI * Math.pow(v, 0.78)), 0.85);
        const halfW = 0.42 * profile;
        const au = Math.abs(u - 0.5);
        const inside = au < halfW ? 1 : 0;
        const edge = clamp((halfW - au) * 26);

        // veins: midrib + lateral pinnate
        const midrib = Math.exp(-Math.pow(au * 62, 2));
        const lat = Math.sin((v * 22.0 + Math.abs(u - 0.5) * 7.0) * Math.PI);
        const lateral = Math.pow(clamp(lat * 0.5 + 0.5), 6.0) * profile;
        const vein = clamp(midrib * 1.0 + lateral * 0.55);
        const micro = fbm3(u * 90, v * 90, seed, 3) * 0.5 + 0.5;

        // albedo
        const baseR = lerp(24, 62, v) + micro * 26;
        const baseG = lerp(86, 138, v) + micro * 30;
        const baseB = lerp(28, 44, v) + micro * 14;
        const vr = vein * 0.85;
        d[i] = clamp01(baseR + vr * 60);
        d[i + 1] = clamp01(baseG + vr * 46);
        d[i + 2] = clamp01(baseB + vr * 20);
        d[i + 3] = 255;

        // height
        const hv = clamp01(midrib * 0.9 + lateral * 0.5 + micro * 0.12);
        himg.data[i] = himg.data[i + 1] = himg.data[i + 2] = hv * 255; himg.data[i + 3] = 255;

        // alpha
        const a = clamp(edge * 1.2) * 255;
        aimg.data[i] = aimg.data[i + 1] = aimg.data[i + 2] = a; aimg.data[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0); hc.ctx.putImageData(himg, 0, 0); ac.ctx.putImageData(aimg, 0, 0);
    return {
      map: toTexture(c, { wrap: THREE.ClampToEdgeWrapping }),
      normalMap: dataTexture(heightToNormal(hc.ctx, w, h, 0.9), w, h),
      alphaMap: toTexture(ac.c, { srgb: false, wrap: THREE.ClampToEdgeWrapping })
    };
  });
}

/** Blade-of-grass strip texture with vertical gradient + alpha taper. */
export function grassMaps(size = B.micro, seed = 81) {
  return memo(`grass${size}${seed}`, () => {
    size = px(size);
    const w = size, h = size;
    const { c, ctx } = canvas(w, h);
    const img = ctx.createImageData(w, h); const d = img.data;
    const ac = canvas(w, h); const aimg = ac.ctx.createImageData(w, h);
    for (let y = 0; y < h; y++) {
      const v = 1 - y / (h - 1); // v=1 at base
      for (let x = 0; x < w; x++) {
        const u = x / (w - 1);
        const i = (y * w + x) * 4;
        const halfW = 0.5 * Math.pow(clamp(v * 1.02), 0.75);
        const au = Math.abs(u - 0.5);
        const inside = clamp((halfW - au) * 30);
        const n = fbm3(u * 40, v * 12, seed, 3) * 0.5 + 0.5;
        d[i] = clamp01(lerp(22, 66, v) + n * 20);
        d[i + 1] = clamp01(lerp(58, 118, Math.pow(v, 0.7)) + n * 26);
        d[i + 2] = clamp01(lerp(24, 48, v) + n * 10);
        d[i + 3] = 255;
        const a = inside * 255;
        aimg.data[i] = aimg.data[i + 1] = aimg.data[i + 2] = a; aimg.data[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0); ac.ctx.putImageData(aimg, 0, 0);
    return {
      map: toTexture(c, { wrap: THREE.ClampToEdgeWrapping }),
      alphaMap: toTexture(ac.c, { srgb: false, wrap: THREE.ClampToEdgeWrapping })
    };
  });
}

/* ======================================================================= */
/*                             BARK / MOSS / SOIL                           */
/* ======================================================================= */
export function barkMaps(size = B.detail, seed = 91) {
  return memo(`bark${size}${seed}`, () => {
    size = px(size);
    const { c, ctx, w, h } = canvas(size, size);
    const img = ctx.createImageData(w, h); const d = img.data;
    const rc = canvas(size, size); const rimg = rc.ctx.createImageData(w, h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const ridge = ridged3(x * 0.05, y * 0.012, seed, 4);
        const fine = fbm3(x * 0.3, y * 0.06, seed + 2, 3) * 0.5 + 0.5;
        const v = clamp(ridge * 0.7 + fine * 0.3);
        d[i] = 34 + v * 56; d[i + 1] = 28 + v * 46; d[i + 2] = 22 + v * 34; d[i + 3] = 255;
        const mossy = clamp((fbm3(x * 0.02, y * 0.02, seed + 7, 4) - 0.4) * 3);
        d[i + 1] += mossy * 30; d[i] += mossy * 8;
        const r = clamp(0.78 - v * 0.2);
        rimg.data[i] = rimg.data[i + 1] = rimg.data[i + 2] = r * 255; rimg.data[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0); rc.ctx.putImageData(rimg, 0, 0);
    return {
      map: toTexture(c),
      normalMap: dataTexture(heightToNormal(ctx, w, h, 1.1), w, h),
      roughnessMap: toTexture(rc.c, { srgb: false })
    };
  });
}

export function soilMaps(size = B.detail, seed = 101) {
  return memo(`soil${size}${seed}`, () => {
    size = px(size);
    const { c, ctx, w, h } = canvas(size, size);
    const img = ctx.createImageData(w, h); const d = img.data;
    const rc = canvas(size, size); const rimg = rc.ctx.createImageData(w, h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const n = fbm3(x * 0.05, y * 0.05, seed, 5) * 0.5 + 0.5;
        const grit = Math.pow(clamp((fbm3(x * 0.6, y * 0.6, seed + 4, 2)) * 0.5 + 0.5 - 0.6) * 3, 2);
        const v = 26 + n * 40 + grit * 70;
        d[i] = v * 1.12; d[i + 1] = v * 0.92; d[i + 2] = v * 0.68; d[i + 3] = 255;
        const r = clamp(0.95 - grit * 0.3);
        rimg.data[i] = rimg.data[i + 1] = rimg.data[i + 2] = r * 255; rimg.data[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0); rc.ctx.putImageData(rimg, 0, 0);
    return {
      map: toTexture(c),
      normalMap: dataTexture(heightToNormal(ctx, w, h, 0.8), w, h),
      roughnessMap: toTexture(rc.c, { srgb: false })
    };
  });
}

export function mossMaps(size = B.detail, seed = 111) {
  return memo(`moss${size}${seed}`, () => {
    size = px(size);
    const { c, ctx, w, h } = canvas(size, size);
    const img = ctx.createImageData(w, h); const d = img.data;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const n = fbm3(x * 0.08, y * 0.08, seed, 5) * 0.5 + 0.5;
        const clump = Math.pow(fbm3(x * 0.025, y * 0.025, seed + 3, 4) * 0.5 + 0.5, 1.4);
        const tip = Math.pow(clamp(n * 1.4), 2);
        d[i] = clamp01(24 + n * 30 + clump * 26);
        d[i + 1] = clamp01(52 + n * 70 + clump * 40 + tip * 30);
        d[i + 2] = clamp01(18 + n * 22);
        d[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return {
      map: toTexture(c),
      normalMap: dataTexture(heightToNormal(ctx, w, h, 0.9), w, h)
    };
  });
}

export function stoneMaps(size = B.detail, seed = 121) {
  return memo(`stone${size}${seed}`, () => {
    size = px(size);
    const { c, ctx, w, h } = canvas(size, size);
    const img = ctx.createImageData(w, h); const d = img.data;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const n = fbm3(x * 0.03, y * 0.03, seed, 5) * 0.5 + 0.5;
        const sp = Math.pow(clamp((fbm3(x * 0.9, y * 0.9, seed + 5, 2) * 0.5 + 0.5 - 0.72) * 5), 2);
        const v = 92 + n * 58 + sp * 60;
        d[i] = v; d[i + 1] = v * 0.98; d[i + 2] = v * 0.92; d[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return {
      map: toTexture(c),
      normalMap: dataTexture(heightToNormal(ctx, w, h, 0.7), w, h)
    };
  });
}

/* ======================================================================= */
/*                            WATER CAUSTIC NORMALS                         */
/* ======================================================================= */
/**
 * Two tileable ripple normal maps built from sums of sine waves
 * (integer frequencies in [0,1] space => perfectly seamless).
 */
export function waterNormals(size = 256) {
  return memo(`wn${size}`, () => {
    const mk = (seed) => {
      const { c, ctx, w, h } = canvas(size, size);
      const img = ctx.createImageData(w, h); const d = img.data;
      const r = rng(seed);
      const waves = [];
      for (let i = 0; i < 14; i++) {
        const kx = Math.round((r() * 2 - 1) * 7), ky = Math.round((r() * 2 - 1) * 7);
        waves.push({ kx, ky, ph: r() * TAU, amp: 1 / (1 + Math.hypot(kx, ky)) });
      }
      const H = new Float32Array(w * h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const u = x / w, v = y / h;
        let s = 0;
        for (const wv of waves) s += Math.sin(TAU * (wv.kx * u + wv.ky * v) + wv.ph) * wv.amp;
        H[y * w + x] = s;
      }
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const dx = H[y * w + ((x + 1) % w)] - H[y * w + ((x - 1 + w) % w)];
        const dy = H[((y + 1) % h) * w + x] - H[((y - 1 + h) % h) * w + x];
        let nx = -dx * 0.35, ny = -dy * 0.35, nz = 1;
        const l = Math.hypot(nx, ny, nz); nx /= l; ny /= l; nz /= l;
        d[i] = (nx * 0.5 + 0.5) * 255; d[i + 1] = (ny * 0.5 + 0.5) * 255; d[i + 2] = (nz * 0.5 + 0.5) * 255; d[i + 3] = 255;
      }
      ctx.putImageData(img, 0, 0);
      const t = new THREE.CanvasTexture(c);
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.colorSpace = THREE.NoColorSpace;
      t.needsUpdate = true;
      return t;
    };
    return { n1: mk(1), n2: mk(2) };
  });
}

/* ======================================================================= */
/*                              SPRITE / GLOW                               */
/* ======================================================================= */
export function sparkTexture(size = 128) {
  return memo(`spark${size}`, () => {
    const { c, ctx, w, h } = canvas(size, size);
    const img = ctx.createImageData(w, h); const d = img.data;
    const cx = w / 2, cy = h / 2;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const dx = (x - cx) / (w / 2), dy = (y - cy) / (h / 2);
      const r = Math.hypot(dx, dy);
      const core = Math.pow(clamp(1 - r), 3.2);
      const halo = Math.pow(clamp(1 - r), 1.1) * 0.35;
      const v = clamp(core + halo);
      d[i] = 255; d[i + 1] = clamp(v * 240); d[i + 2] = clamp(v * 150); d[i + 3] = v * 255;
    }
    ctx.putImageData(img, 0, 0);
    return toTexture(c, { wrap: THREE.ClampToEdgeWrapping });
  });
}

export function glowTexture(size = 256, power = 2.4) {
  return memo(`glow${size}${power}`, () => {
    const { c, ctx, w, h } = canvas(size, size);
    const img = ctx.createImageData(w, h); const d = img.data;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const r = Math.hypot((x - w / 2) / (w / 2), (y - h / 2) / (h / 2));
      const v = Math.pow(clamp(1 - r), power);
      d[i] = 255; d[i + 1] = 235; d[i + 2] = 190; d[i + 3] = v * 255;
    }
    ctx.putImageData(img, 0, 0);
    return toTexture(c, { wrap: THREE.ClampToEdgeWrapping });
  });
}

/* ======================================================================= */
/*                                PETAL / FLOWER                            */
/* ======================================================================= */
export function petalTexture(size = B.micro, seed = 131) {
  return memo(`petal${size}${seed}`, () => {
    size = px(size);
    const w = size, h = size;
    const { c, ctx } = canvas(w, h);
    const img = ctx.createImageData(w, h); const d = img.data;
    for (let y = 0; y < h; y++) {
      const v = y / (h - 1);
      for (let x = 0; x < w; x++) {
        const u = x / (w - 1);
        const i = (y * w + x) * 4;
        const halfW = 0.46 * Math.pow(Math.sin(Math.PI * Math.pow(v, 0.62)), 0.8);
        const au = Math.abs(u - 0.5);
        const inside = clamp((halfW - au) * 22);
        const vein = Math.pow(clamp(Math.sin((v * 14 + au * 6) * Math.PI) * 0.5 + 0.5), 5);
        const n = fbm3(u * 30, v * 30, seed, 3) * 0.5 + 0.5;
        d[i] = clamp01(226 + vein * 22 - n * 12);
        d[i + 1] = clamp01(206 - v * 40 + vein * 20);
        d[i + 2] = clamp01(214 - v * 60 + vein * 18);
        d[i + 3] = 255;
        // store alpha in a second canvas below
        (d._a || (d._a = []))[i + 3] = inside * 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return { map: toTexture(c, { wrap: THREE.ClampToEdgeWrapping }) };
  });
}

/* ======================================================================= */
/*                        METAL BRUSHED FLOOR NORMAL                        */
/* ======================================================================= */
export function scratchNormal(size = B.detail, seed = 141) {
  return memo(`sn${size}${seed}`, () => {
    const { c, ctx, w, h } = canvas(size, size);
    const img = ctx.createImageData(w, h); const d = img.data;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const s = fbm3(x * 1.2, y * 0.02, seed, 3) * 0.5 + fbm3(x * 0.1, y * 0.1, seed + 1, 3) * 0.5;
      const v = clamp(128 + s * 90);
      d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    return dataTexture(heightToNormal(ctx, w, h, 0.5), w, h);
  });
}

/* ======================================================================= */
function clamp01(v) { return v < 0 ? 0 : v > 255 ? 255 : v; }

/** Warm up the GPU-visible set (avoids first-frame stalls). */
export function prewarm(renderer) {
  woodMaps(); brassMaps(); steelMaps(); ironMaps(); concreteMaps(); plasterMaps();
  floorMaps(); blueprintTexture(); leafMaps(); grassMaps(); barkMaps(); soilMaps();
  mossMaps(); stoneMaps(); waterNormals(); sparkTexture(); glowTexture();
  renderer.compile && renderer.compile;
}

export function disposeCache() {
  cache.forEach(v => {
    const walk = (o) => {
      if (!o) return;
      for (const k in o) { const t = o[k]; if (t && t.isTexture) t.dispose(); }
    };
    walk(v);
  });
  cache.clear();
}