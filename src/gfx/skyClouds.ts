import * as THREE from 'three';
import { getSmoothNoise } from './noiseTex';

/**
 * Cheap painted clouds for the sky dome (SkyDome `extraFrag` hook): one planar cumulus deck with
 * a single light tap for shading plus streaky cirrus. For scenes that look *up* at the sky; use
 * CloudLayer (gfx/clouds.ts) when the camera flies among the clouds.
 */
export const cloudSkyUniforms = (cover = 0.4) => ({
  uCsNoise: { value: getSmoothNoise() as THREE.Texture },
  uCsCover: { value: cover },
});

export const CLOUD_SKY_GLSL = /* glsl */ `
uniform sampler2D uCsNoise; uniform float uCsCover;
float csN(vec2 x){ vec2 p = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f); return textureLod(uCsNoise, (p + f + 0.5) / 256.0, 0.0).x; }
float csF(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 6; i++){ s += a * csN(p); p = mat2(0.8, -0.6, 0.6, 0.8) * p * 2.07; a *= 0.5; } return s; }
vec3 wrSkyExtra(vec3 col, vec3 rd){
  if (rd.y < 0.008) return col;
  vec3 L = uSunDir.y > -0.06 ? uSunDir : uMoonDir;
  vec3 lc = uSunDir.y > -0.06 ? uSunColor : vec3(0.42, 0.55, 0.9) * 0.4 * uNight;
  float sd = max(dot(rd, L), 0.0);
  // cirrus
  vec2 q = rd.xz / (rd.y + 0.10);
  float w = csF(q * vec2(0.35, 1.1) + csF(q * 0.6) * 1.2 + uSkyTime * 0.002);
  float ci = smoothstep(0.47, 0.85, w) * 0.5 * smoothstep(0.02, 0.25, rd.y);
  col = mix(col, lc * (0.16 + 0.4 * pow(sd, 6.0)) + uAmbientSky * 1.1 + uSkyHorizon * 0.25, ci * 0.7);
  // cumulus deck
  vec2 c = rd.xz / (rd.y + 0.055) * 0.62 + vec2(uSkyTime * 0.0016, 0.3);
  float th = mix(0.66, 0.26, uCsCover);
  float d = csF(c * 1.7);
  float a = smoothstep(th, th + 0.13, d);
  if (a > 0.002){
    float dl = csF((c + normalize(L.xz + 1e-4) * 0.10) * 1.7);
    float lit = clamp(0.55 + (d - dl) * 5.5, 0.0, 1.0);
    float thick = smoothstep(th, th + 0.42, d);
    vec3 cc = lc * (0.10 + 0.34 * lit) * (1.0 - thick * 0.45) + uAmbientSky * (1.05 - 0.35 * thick) + uSkyHorizon * 0.22;
    cc += lc * pow(sd, 10.0) * (1.0 - thick) * 0.6;
    float haze = smoothstep(0.0, 0.16, rd.y);
    cc = mix(wrFogColor(rd), cc, haze);
    col = mix(col, cc, a * smoothstep(0.008, 0.07, rd.y) * 0.96);
  }
  return col;
}`;
