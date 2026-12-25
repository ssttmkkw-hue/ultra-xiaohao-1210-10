import * as THREE from 'three';
import { clamp, damp, DEG, lerp } from '@/core/math';
import { HASH } from './glsl/noise';

/**
 * Art-directed sky & light model shared by every outdoor scene so that the
 * whole product has one consistent "atmosphere".
 *
 * TS side: Atmosphere computes a palette from the sun elevation (keyframed, not
 * physically simulated — we want controllable, beautiful skies) and owns a
 * uniforms object you can spread into any ShaderMaterial:
 *
 *   const atmo = new Atmosphere();
 *   new THREE.ShaderMaterial({ uniforms: { ...atmo.uniforms, ... }, fragmentShader: SKY_GLSL + ... })
 *
 * (uniform *objects* are shared by reference, so atmo.update() updates every material.)
 *
 * GLSL side (SKY_GLSL):
 *   vec3 wrSkyBase(vec3 rd)                       gradient + sun glow, no disk/stars (use for reflections & fog)
 *   vec3 wrSky(vec3 rd)                           full sky incl. sun disk, moon, stars
 *   vec3 wrFogColor(vec3 rd)                      in-scatter colour toward rd
 *   vec3 wrFog(vec3 col, float dist, vec3 rd)     distance fog / aerial perspective
 *   vec3 wrHeightFog(vec3 col, vec3 ro, vec3 rd, float dist)   exponential height fog
 *   vec3 wrAmbient(vec3 n)                        hemispheric ambient light for normal n
 *   uniform vec3 uSunDir, uSunColor, ...          (see SKY_UNIFORMS_GLSL)
 */

type Key = { e: number; zenith: string; horizon: string; glow: string; sun: string; sunI: number; amb: number };

// keyed by sun elevation in degrees
const KEYS: Key[] = [
  // night is "cinema night": deep navy, never black — the world must stay readable
  { e: -90, zenith: '#060b20', horizon: '#131d42', glow: '#131d42', sun: '#8ea6ff', sunI: 0.0, amb: 0.5 },
  { e: -18, zenith: '#070d26', horizon: '#16224c', glow: '#18244e', sun: '#8ea6ff', sunI: 0.0, amb: 0.5 },
  { e: -9, zenith: '#0b1535', horizon: '#2a2c5a', glow: '#5a3a5e', sun: '#ff5a2a', sunI: 0.0, amb: 0.5 },
  { e: -4, zenith: '#13214f', horizon: '#6a5278', glow: '#f2703c', sun: '#ff5a2a', sunI: 0.0, amb: 0.55 },
  { e: -1, zenith: '#1c3670', horizon: '#c98a78', glow: '#ff7f3a', sun: '#ff5a26', sunI: 0.6, amb: 0.6 },
  { e: 2, zenith: '#27508e', horizon: '#eda673', glow: '#ff9440', sun: '#ff7a36', sunI: 2.2, amb: 0.65 },
  { e: 7, zenith: '#2d63a8', horizon: '#eac69c', glow: '#ffbb70', sun: '#ffa45c', sunI: 3.6, amb: 0.75 },
  { e: 16, zenith: '#2a69b8', horizon: '#cfdde2', glow: '#ffe6bd', sun: '#ffd3a0', sunI: 4.6, amb: 0.88 },
  { e: 35, zenith: '#2463b8', horizon: '#acd0ea', glow: '#ffffff', sun: '#fff0dc', sunI: 5.4, amb: 1.0 },
  { e: 90, zenith: '#1f5cb4', horizon: '#a3c9ea', glow: '#ffffff', sun: '#fff6ea', sunI: 5.8, amb: 1.0 },
];

const cache = new Map<string, THREE.Color>();
const col = (hex: string) => {
  let c = cache.get(hex);
  if (!c) cache.set(hex, (c = new THREE.Color(hex))); // sRGB hex → linear working space
  return c;
};

/** Canonical local-solar times used across the game (hours). */
export const TIMES = { dawn: 5.85, morning: 8.5, noon: 12.5, afternoon: 15.5, golden: 17.1, sunset: 17.8, dusk: 18.3, night: 22 } as const;

export interface AtmosphereTuning {
  /** 0..1 grey-out of the sky and sun (overcast weather). */
  overcast: number;
  /** base fog density (1/world-unit). */
  fogDensity: number;
  /** height falloff for wrHeightFog (1/world-unit). */
  fogFalloff: number;
  /** multiplies sky colours (regional tint), linear rgb. */
  tint: THREE.Color;
  /** scales star brightness. */
  stars: number;
  /** 0..1 moon phase brightness. */
  moon: number;
}

export class Atmosphere {
  readonly uniforms = {
    uSunDir: { value: new THREE.Vector3(0.3, 0.5, 0.6).normalize() },
    uSunColor: { value: new THREE.Color(1, 1, 1) },
    uSkyZenith: { value: new THREE.Color() },
    uSkyHorizon: { value: new THREE.Color() },
    uSunGlow: { value: new THREE.Color() },
    uAmbientSky: { value: new THREE.Color() },
    uAmbientGround: { value: new THREE.Color() },
    uFogColor: { value: new THREE.Color() },
    uFogDensity: { value: 0.0002 },
    uFogFalloff: { value: 0.002 },
    uNight: { value: 0 },
    uMoonDir: { value: new THREE.Vector3(-0.4, 0.5, -0.5).normalize() },
    uMoon: { value: 1 },
    uStars: { value: 1 },
    uSkyTime: { value: 0 },
  };

  /** degrees */
  elevation = 30;
  /** degrees, 0 = +z (north), 90 = +x (east) */
  azimuth = 140;
  tuning: AtmosphereTuning = {
    overcast: 0,
    fogDensity: 0.0002,
    fogFalloff: 0.002,
    tint: new THREE.Color(1, 1, 1),
    stars: 1,
    moon: 1,
  };

  private tElev = 30;
  private tAzim = 140;
  private tOvercast = 0;
  private tFog = 0.0002;
  /** Sun (or moon at night) direction useful for JS-side lighting of regular three materials. */
  readonly lightDir = new THREE.Vector3();
  /** Colour*intensity of the main directional light (moonlight at night). */
  readonly lightColor = new THREE.Color();

  constructor() {
    this.apply();
  }

  /** Set the sun position directly. */
  setSun(elevationDeg: number, azimuthDeg: number, immediate = false) {
    this.tElev = elevationDeg;
    this.tAzim = azimuthDeg;
    if (immediate) {
      this.elevation = elevationDeg;
      this.azimuth = azimuthDeg;
      this.apply();
    }
  }

  /**
   * Convenience mapping from local solar time to a sun position.
   * @param hours 0..24
   * @param peak sun elevation at noon in degrees (latitude/season flavour)
   * @param azimuthAtNoon direction of the noon sun (deg). The sun travels ±90° around it.
   */
  setTimeOfDay(hours: number, opts: { peak?: number; azimuthAtNoon?: number; immediate?: boolean } = {}) {
    const { peak = 52, azimuthAtNoon = 180, immediate = false } = opts;
    const a = ((hours - 6) / 12) * Math.PI; // 6h → 0, 12h → π/2, 18h → π
    const s = Math.sin(a);
    // day: 0..peak, night dips to -peak*0.9 (smooth through twilight)
    const elev = s >= 0 ? s * peak : s * Math.max(30, peak * 0.9);
    const azim = azimuthAtNoon + (hours - 12) * 15;
    this.setSun(elev, azim, immediate);
  }

  setOvercast(v: number, immediate = false) {
    this.tOvercast = clamp(v);
    if (immediate) {
      this.tuning.overcast = this.tOvercast;
      this.apply();
    }
  }

  setFog(density: number, immediate = false) {
    this.tFog = density;
    if (immediate) {
      this.tuning.fogDensity = density;
      this.apply();
    }
  }

  update(dt: number) {
    this.uniforms.uSkyTime.value += dt;
    const k = 1.2;
    this.elevation = damp(this.elevation, this.tElev, k, dt);
    // shortest-path azimuth
    let d = ((this.tAzim - this.azimuth + 540) % 360) - 180;
    this.azimuth += d * (1 - Math.exp(-k * dt));
    this.tuning.overcast = damp(this.tuning.overcast, this.tOvercast, 0.8, dt);
    this.tuning.fogDensity = damp(this.tuning.fogDensity, this.tFog, 0.8, dt);
    this.apply();
  }

  private static tmpA = new THREE.Color();
  private static tmpB = new THREE.Color();

  private apply() {
    const u = this.uniforms;
    const e = this.elevation;
    let i = 1;
    while (i < KEYS.length - 1 && KEYS[i].e < e) i++;
    const k0 = KEYS[i - 1];
    const k1 = KEYS[i];
    const t = clamp((e - k0.e) / (k1.e - k0.e));
    const oc = this.tuning.overcast;

    const zen = u.uSkyZenith.value.copy(col(k0.zenith)).lerp(col(k1.zenith), t);
    const hor = u.uSkyHorizon.value.copy(col(k0.horizon)).lerp(col(k1.horizon), t);
    const glow = u.uSunGlow.value.copy(col(k0.glow)).lerp(col(k1.glow), t);
    const sunC = Atmosphere.tmpA.copy(col(k0.sun)).lerp(col(k1.sun), t);
    let sunI = lerp(k0.sunI, k1.sunI, t);
    const amb = lerp(k0.amb, k1.amb, t);

    // overcast: pull everything toward a luminance-preserving grey, flatten the gradient
    if (oc > 0) {
      const grey = (c: THREE.Color, lift: number) => {
        const l = c.r * 0.2126 + c.g * 0.7152 + c.b * 0.0722;
        const g = l * lift;
        c.lerp(Atmosphere.tmpB.setRGB(g * 0.96, g, g * 1.05), oc * 0.85);
      };
      grey(zen, 1.9);
      grey(hor, 1.1);
      grey(glow, 0.9);
      zen.lerp(hor, oc * 0.45);
      sunI *= 1 - oc * 0.82;
    }
    zen.multiply(this.tuning.tint);
    hor.multiply(this.tuning.tint);
    // the sky is a light source, not paint: lift its radiance by day so it sits correctly against sun-lit ground
    const skyGain = 1 + 0.75 * clamp((e + 2) / 14);
    zen.multiplyScalar(skyGain);
    hor.multiplyScalar(skyGain);
    glow.multiplyScalar(skyGain);

    // sun direction
    const el = e * DEG;
    const az = this.azimuth * DEG;
    u.uSunDir.value.set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)).normalize();

    const night = clamp((-e - 2) / 10);
    u.uNight.value = night * (1 - oc * 0.9);
    u.uStars.value = this.tuning.stars;
    u.uMoon.value = this.tuning.moon;

    u.uSunColor.value.copy(sunC).multiplyScalar(sunI);

    // main light for scene shading: sun by day, moon by night
    if (e > -3) {
      this.lightDir.copy(u.uSunDir.value);
      this.lightColor.copy(u.uSunColor.value);
    } else {
      this.lightDir.copy(u.uMoonDir.value);
      this.lightColor.setRGB(0.42, 0.55, 0.9).multiplyScalar(0.55 * this.tuning.moon * (1 - oc * 0.7));
    }

    u.uAmbientSky.value.copy(zen).lerp(hor, 0.45).multiplyScalar((amb * 1.15) / skyGain);
    u.uAmbientGround.value.copy(hor).multiplyScalar((amb * 0.28) / skyGain);
    u.uFogColor.value.copy(hor).lerp(zen, 0.22);
    u.uFogDensity.value = this.tuning.fogDensity;
    u.uFogFalloff.value = this.tuning.fogFalloff;
  }
}

export const SKY_UNIFORMS_GLSL = /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uSkyZenith;
uniform vec3 uSkyHorizon;
uniform vec3 uSunGlow;
uniform vec3 uAmbientSky;
uniform vec3 uAmbientGround;
uniform vec3 uFogColor;
uniform float uFogDensity;
uniform float uFogFalloff;
uniform float uNight;
uniform vec3 uMoonDir;
uniform float uMoon;
uniform float uStars;
uniform float uSkyTime;
`;

export const SKY_FUNCS_GLSL = /* glsl */ `
vec3 wrSkyBase(vec3 rd){
  float y = rd.y;
  float h = clamp(y, 0.0, 1.0);
  // gradient: fast falloff near the horizon like real air mass
  float g = 1.0 - exp(-h * 3.2);
  vec3 col = mix(uSkyHorizon, uSkyZenith, g);
  // warm scattering band toward the sun, strongest at the horizon
  float sd = max(dot(rd, uSunDir), 0.0);
  vec2 az = normalize(rd.xz + 1e-5), saz = normalize(uSunDir.xz + 1e-5);
  float azd = max(dot(az, saz), 0.0);
  float band = exp(-h * 5.5) * (0.25 + 0.75 * pow(azd, 3.0));
  float sunLow = clamp(1.0 - uSunDir.y * 2.2, 0.0, 1.0);
  col = mix(col, uSunGlow, band * (0.35 + 0.5 * sunLow) * (1.0 - uNight));
  // mie forward scattering halo
  col += uSunColor * (pow(sd, 48.0) * 0.045 + pow(sd, 8.0) * 0.022);
  // below the horizon: darker haze so reflections and distant ground read well
  if (y < 0.0) {
    vec3 below = mix(uSkyHorizon, uFogColor * 0.55, clamp(-y * 6.0, 0.0, 1.0));
    below = mix(below, uSunGlow, band * 0.25 * (1.0 - uNight));
    col = mix(col, below, clamp(-y * 14.0, 0.0, 1.0));
  }
  return col;
}

float wrStarLayer(vec3 rd, float scale, float thresh){
  vec3 p = rd * scale;
  vec3 ip = floor(p);
  vec3 fp = fract(p) - 0.5;
  vec3 h = hash33(ip);
  float d = length(fp - (h - 0.5) * 0.6);
  float m = step(thresh, h.z);
  float tw = 0.75 + 0.25 * sin(uSkyTime * (1.5 + h.x * 3.0) + h.y * 40.0);
  float b = pow(fract(h.z * 91.7), 6.0) * 1.6 + 0.12;
  return m * b * tw * smoothstep(0.11, 0.0, d);
}

vec3 wrStars(vec3 rd){
  float s = wrStarLayer(rd, 90.0, 0.86) + wrStarLayer(rd, 170.0, 0.80) * 0.6 + wrStarLayer(rd, 310.0, 0.72) * 0.3;
  // faint milky way band
  vec3 axis = normalize(vec3(0.35, 0.5, -0.78));
  float band = exp(-pow(dot(rd, axis) * 3.2, 2.0));
  float mw = band * (0.5 + 0.5 * sin(rd.x * 9.0 + rd.z * 7.0 + sin(rd.y * 11.0) * 2.0)) ;
  vec3 col = vec3(0.85, 0.92, 1.0) * s + vec3(0.32, 0.38, 0.55) * mw * 0.05;
  col += vec3(1.0, 0.85, 0.7) * wrStarLayer(rd, 60.0, 0.975) * 1.5;
  return col * smoothstep(-0.02, 0.2, rd.y) * uStars;
}

vec3 wrSky(vec3 rd){
  vec3 col = wrSkyBase(rd);
  float sd = dot(rd, uSunDir);
  // sun disk with soft limb
  float disk = smoothstep(0.99975, 0.99992, sd);
  col += uSunColor * disk * 22.0 * smoothstep(-0.03, 0.01, rd.y);
  col += uSunColor * pow(max(sd, 0.0), 900.0) * 1.2;
  if (uNight > 0.001) {
    col += wrStars(rd) * uNight;
    float md = dot(rd, uMoonDir);
    float moon = smoothstep(0.99985, 0.99993, md);
    vec3 mcol = vec3(0.95, 0.96, 1.0) * (0.75 + 0.25 * hash12(floor(rd.xy * 900.0)));
    col += (mcol * moon * 2.2 + vec3(0.35, 0.45, 0.7) * pow(max(md, 0.0), 220.0) * 0.35) * uNight * uMoon;
  }
  return col;
}

vec3 wrFogColor(vec3 rd){
  float sd = max(dot(normalize(vec3(rd.x, rd.y * 0.4, rd.z)), normalize(vec3(uSunDir.x, uSunDir.y * 0.4, uSunDir.z))), 0.0);
  float sunLow = clamp(1.0 - uSunDir.y * 1.8, 0.0, 1.0);
  vec3 c = mix(uFogColor, uSunGlow, pow(sd, 6.0) * (0.25 + 0.5 * sunLow) * (1.0 - uNight));
  return c + uSunColor * pow(sd, 24.0) * 0.03;
}

vec3 wrFog(vec3 col, float dist, vec3 rd){
  float f = 1.0 - exp(-dist * uFogDensity);
  return mix(col, wrFogColor(rd), f);
}

vec3 wrHeightFog(vec3 col, vec3 ro, vec3 rd, float dist){
  float b = uFogFalloff;
  float ry = abs(rd.y) < 1e-4 ? 1e-4 : rd.y;
  float f = uFogDensity / b * exp(-ro.y * b) * (1.0 - exp(-dist * ry * b)) / ry;
  f = 1.0 - exp(-max(f, 0.0));
  return mix(col, wrFogColor(rd), f);
}

vec3 wrAmbient(vec3 n){
  return mix(uAmbientGround, uAmbientSky, n.y * 0.5 + 0.5);
}
`;

/** Full sky chunk: uniforms + hash + functions. */
export const SKY_GLSL = SKY_UNIFORMS_GLSL + HASH + SKY_FUNCS_GLSL;

/**
 * A sky dome mesh using the shared sky model. Add to your scene; it follows the camera.
 * Renders behind everything (depthTest off, renderOrder -1000).
 */
export class SkyDome extends THREE.Mesh {
  constructor(atmo: Atmosphere, extraFrag = '', extraUniforms: Record<string, THREE.IUniform> = {}) {
    const mat = new THREE.ShaderMaterial({
      uniforms: { ...atmo.uniforms, ...extraUniforms },
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main(){
          vDir = position;
          vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
          gl_Position = p.xyww;
        }`,
      fragmentShader: /* glsl */ `
        ${SKY_GLSL}
        varying vec3 vDir;
        ${extraFrag || 'vec3 wrSkyExtra(vec3 col, vec3 rd){ return col; }'}
        void main(){
          vec3 rd = normalize(vDir);
          vec3 col = wrSky(rd);
          col = wrSkyExtra(col, rd);
          gl_FragColor = vec4(col, 1.0);
        }`,
      side: THREE.BackSide,
      depthTest: false,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    });
    super(new THREE.IcosahedronGeometry(1, 4), mat);
    this.frustumCulled = false;
    this.renderOrder = -1000;
  }
}
