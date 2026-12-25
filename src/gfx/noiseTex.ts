import * as THREE from 'three';
import { rng } from '@/core/math';

let packed: THREE.DataTexture | null = null;
let smooth: THREE.DataTexture | null = null;
let latticeData: Float32Array | null = null;

const SIZE = 256;

function lattice(): Float32Array {
  if (!latticeData) {
    const r = rng(20240607);
    latticeData = new Float32Array(SIZE * SIZE);
    for (let i = 0; i < latticeData.length; i++) latticeData[i] = r();
  }
  return latticeData;
}

/**
 * 256² RGBA32F texture where each texel stores the four lattice corners
 * (n00, n10, n01, n11) of a value-noise cell. One NEAREST texelFetch therefore
 * yields everything needed for value noise *with analytic derivatives*.
 * GLSL: see NOISED_GLSL (uniform sampler2D uNoiseD).
 * Shared singleton — do not dispose.
 */
export function getPackedNoise(): THREE.DataTexture {
  if (packed) return packed;
  const n = lattice();
  const data = new Float32Array(SIZE * SIZE * 4);
  const at = (x: number, y: number) => n[(y & 255) * SIZE + (x & 255)];
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const i = (y * SIZE + x) * 4;
      data[i] = at(x, y);
      data[i + 1] = at(x + 1, y);
      data[i + 2] = at(x, y + 1);
      data[i + 3] = at(x + 1, y + 1);
    }
  packed = new THREE.DataTexture(data, SIZE, SIZE, THREE.RGBAFormat, THREE.FloatType);
  packed.minFilter = packed.magFilter = THREE.NearestFilter;
  packed.wrapS = packed.wrapT = THREE.RepeatWrapping;
  packed.generateMipmaps = false;
  packed.needsUpdate = true;
  return packed;
}

/**
 * 256² RGBA8 white-noise texture with LINEAR filtering (+mips) for cheap smooth
 * noise (`tnoise`, cloud density, detail). G channel is R shifted by (37,17) so a
 * single fetch can give 3D value noise (iq's trick). Shared singleton — do not dispose.
 */
export function getSmoothNoise(): THREE.DataTexture {
  if (smooth) return smooth;
  const n = lattice();
  const data = new Uint8Array(SIZE * SIZE * 4);
  const r = rng(99173);
  const at = (x: number, y: number) => n[((y + SIZE) & 255) * SIZE + ((x + SIZE) & 255)];
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const i = (y * SIZE + x) * 4;
      data[i] = Math.floor(at(x, y) * 255.99);
      data[i + 1] = Math.floor(at(x - 37, y - 17) * 255.99);
      data[i + 2] = Math.floor(r() * 255.99);
      data[i + 3] = Math.floor(r() * 255.99);
    }
  smooth = new THREE.DataTexture(data, SIZE, SIZE, THREE.RGBAFormat, THREE.UnsignedByteType);
  smooth.minFilter = THREE.LinearMipmapLinearFilter;
  smooth.magFilter = THREE.LinearFilter;
  smooth.wrapS = smooth.wrapT = THREE.RepeatWrapping;
  smooth.generateMipmaps = true;
  smooth.needsUpdate = true;
  return smooth;
}

/** CPU mirror of the packed lattice (for JS-side noise that must match the GPU). */
export function latticeValue(x: number, y: number): number {
  return lattice()[(y & 255) * SIZE + (x & 255)];
}

/**
 * GLSL for the packed-noise helpers.
 *   uniform sampler2D uNoiseD;   → getPackedNoise()
 *   uniform sampler2D uNoiseS;   → getSmoothNoise()
 *   vec3  noised(vec2 x)   value in [0,1] + d/dx, d/dy (1 fetch)
 *   float snoise(vec2 x)   smooth value noise in [0,1] (1 bilinear fetch)
 *   float snoise3(vec3 x)  smooth 3D value noise in [0,1] (1 bilinear fetch)
 */
export const NOISED_GLSL = /* glsl */ `
uniform highp sampler2D uNoiseD;
uniform sampler2D uNoiseS;
const mat2 WR_M2 = mat2(0.8, -0.6, 0.6, 0.8);
vec3 noised(vec2 x){
  vec2 p = floor(x);
  vec2 f = x - p;
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  vec2 du = 30.0 * f * f * (f * (f - 2.0) + 1.0);
  vec4 t = texelFetch(uNoiseD, ivec2(p) & 255, 0);
  float k = t.x - t.y - t.z + t.w;
  return vec3(t.x + (t.y - t.x) * u.x + (t.z - t.x) * u.y + k * u.x * u.y,
              du * (vec2(t.y - t.x, t.z - t.x) + k * u.yx));
}
float snoise(vec2 x){
  vec2 p = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return textureLod(uNoiseS, (p + f + 0.5) / 256.0, 0.0).x;
}
float snoise3(vec3 x){
  vec3 p = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  vec2 uv = (p.xy + vec2(37.0, 17.0) * p.z) + f.xy;
  vec2 rg = textureLod(uNoiseS, (uv + 0.5) / 256.0, 0.0).yx;
  return mix(rg.x, rg.y, f.z);
}
float sfbm(vec2 p){
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 4; i++){ s += a * snoise(p); p = WR_M2 * p * 2.03; a *= 0.5; }
  return s;
}
`;
