/**
 * Shared GLSL helpers. Everything here is injected into materials via
 * onBeforeCompile, so the whole scene speaks one coordinate/units language
 * and every custom function is guarded against redefinition.
 */

/* --------------------------- value noise --------------------------- */
export const GLSL_NOISE = /* glsl */`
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
  return mix(
    mix(mix(mhash(i + vec3(0,0,0)), mhash(i + vec3(1,0,0)), f.x),
        mix(mhash(i + vec3(0,1,0)), mhash(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(mhash(i + vec3(0,0,1)), mhash(i + vec3(1,0,1)), f.x),
        mix(mhash(i + vec3(0,1,1)), mhash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float mfbm(vec3 p, int oct){
  float a = 0.5, s = 0.0, n = 0.0;
  for(int i = 0; i < 6; i++){
    if(i >= oct) break;
    s += a * mvnoise(p); n += a; p *= 2.03; a *= 0.5;
  }
  return s / n;
}
#endif
`;

/* ----------------------------- utilities ---------------------------- */
export const GLSL_UTIL = /* glsl */`
#ifndef MG_UTIL_INCLUDED
#define MG_UTIL_INCLUDED
float mgSaturate(float x){ return clamp(x, 0.0, 1.0); }
vec3  mgAces(vec3 x){
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}
#endif
`;

/* ------------------------- growth / reveal -------------------------- */
export const GLSL_GROWTH = /* glsl */`
attribute float aT;
attribute float aBirth;
attribute float aDuration;
uniform float uTime;
varying float vGrowth;
varying float vT;
float growthAt(float birth, float dur){
  float g = clamp((uTime - birth) / max(dur, 0.0001), 0.0, 1.0);
  return g * g * (3.0 - 2.0 * g);
}
`;

export const GLSL_WIND = /* glsl */`
vec3 mgWindOffset(vec3 p, float height, float stiffness, float seed){
  float t = uTime;
  float a = uWind * stiffness * (0.35 + height * 0.9);
  float s1 = sin(t * 1.15 + p.x * 2.1 + p.z * 1.7 + seed * 6.28);
  float s2 = sin(t * 2.31 + p.z * 3.3 - p.y * 1.2 + seed * 3.14);
  float s3 = sin(t * 0.57 + p.y * 0.9 + seed * 1.7);
  return vec3(s1 * 0.6 + s3 * 0.4, s2 * 0.18, s2 * 0.5 - s3 * 0.3) * a;
}
`;