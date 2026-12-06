/**
 * Shared GLSL fragments used by the growth-driven materials.
 * Kept in one module so tree.js and ecology.js produce identical programs.
 */

export const GROWTH_DECL_V = /* glsl */`
attribute float aT;
attribute float aBirth;
attribute float aDur;
uniform float uTime;
varying float vGrow;
varying float vT;
`;

export const GROWTH_VERT = /* glsl */`
  float gf = clamp((uTime - aBirth) / max(aDur, 0.0001), 0.0, 1.0);
  gf = gf * gf * (3.0 - 2.0 * gf);
  vGrow = gf; vT = aT;
  float over = aT - gf;
  if (over > 0.0) {
    transformed *= 1.0 - saturate(over * 16.0);
  }
`;

export const GROWTH_FRAG_DECL = /* glsl */`
varying float vGrow;
varying float vT;
`;

export function M_GLSL() {
  return /* glsl */`
    #ifndef MG_NOISE_INCLUDED
    #define MG_NOISE_INCLUDED
    float mhash(vec3 p){
      p = fract(p * 0.3183099 + vec3(0.1, 0.2, 0.3));
      p *= 17.0;
      return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
    }
    float mvnoise(vec3 x){
      vec3 i = floor(x), f = fract(x);
      f = f * f * (3.0 - 2.0 * f);
      return mix(mix(mix(mhash(i + vec3(0,0,0)), mhash(i + vec3(1,0,0)), f.x),
                     mix(mhash(i + vec3(0,1,0)), mhash(i + vec3(1,1,0)), f.x), f.y),
                 mix(mix(mhash(i + vec3(0,0,1)), mhash(i + vec3(1,0,1)), f.x),
                     mix(mhash(i + vec3(0,1,1)), mhash(i + vec3(1,1,1)), f.x), f.y), f.z);
    }
    float mfbm(vec3 p, int oct){
      float a = 0.5, s = 0.0, n = 0.0;
      for (int i = 0; i < 6; i++) { if (i >= oct) break; s += a * mvnoise(p); n += a; p *= 2.03; a *= 0.5; }
      return s / n;
    }
    #endif
  `;
}