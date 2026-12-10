import * as THREE from 'three';
import type { Atmosphere } from './atmosphere';
import { damp } from '@/core/math';

export type PrecipKind = 'rain' | 'snow' | 'petals' | 'leaves' | 'dust';

export interface PrecipOptions {
  kind: PrecipKind;
  /** particle count at intensity 1 (scaled by quality tier by the caller) */
  count?: number;
  /** half-size of the wrapping volume around the camera (world units) */
  radius?: number;
  height?: number;
  /** base tint (linear); lit by the atmosphere ambient + a bit of sun */
  color?: THREE.ColorRepresentation;
  /** world units per second, added to the kind's default fall velocity */
  wind?: THREE.Vector3;
  /** size multiplier */
  size?: number;
}

const DEFAULTS: Record<PrecipKind, { fall: number; size: number; color: number; stretch: number; sway: number; alpha: number }> = {
  rain: { fall: 9.0, size: 0.012, color: 0xbfd0e6, stretch: 0.5, sway: 0.0, alpha: 0.42 },
  snow: { fall: 0.9, size: 0.03, color: 0xffffff, stretch: 0.0, sway: 0.5, alpha: 0.9 },
  petals: { fall: 0.55, size: 0.05, color: 0xffd3dc, stretch: 0.0, sway: 0.9, alpha: 0.95 },
  leaves: { fall: 0.7, size: 0.07, color: 0xd8562a, stretch: 0.0, sway: 1.0, alpha: 0.95 },
  dust: { fall: 0.02, size: 0.012, color: 0xfff2d8, stretch: 0.0, sway: 0.25, alpha: 0.5 },
};

/**
 * Camera-following precipitation / floating particles. Positions wrap inside a
 * box around the camera entirely in the vertex shader (no per-frame CPU work).
 * Rain is drawn as velocity-aligned streaks, everything else as soft sprites
 * (petals / leaves tumble).
 */
export class Precipitation extends THREE.Mesh {
  /** 0..1 target amount; eased in update() */
  intensity = 0;
  private current = 0;
  private uniforms: Record<string, THREE.IUniform>;
  readonly kind: PrecipKind;

  constructor(atmo: Atmosphere, opts: PrecipOptions) {
    const d = DEFAULTS[opts.kind];
    const count = opts.count ?? (opts.kind === 'rain' ? 5000 : 2500);
    const radius = opts.radius ?? (opts.kind === 'rain' ? 14 : 16);
    const height = opts.height ?? 14;

    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    geo.setIndex([0, 1, 2, 0, 2, 3]);
    const seed = new Float32Array(count * 4);
    for (let i = 0; i < seed.length; i++) seed[i] = Math.random();
    geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 4));
    geo.instanceCount = count;

    const wind = opts.wind ?? new THREE.Vector3(opts.kind === 'rain' ? 0.8 : 0.35, 0, 0.15);
    const uniforms: Record<string, THREE.IUniform> = {
      ...atmo.uniforms,
      uTime: { value: 0 },
      uAmount: { value: 0 },
      uBox: { value: new THREE.Vector3(radius, height, radius) },
      uVel: { value: new THREE.Vector3(wind.x, -d.fall, wind.z) },
      uSize: { value: d.size * (opts.size ?? 1) },
      uStretch: { value: d.stretch },
      uSway: { value: d.sway },
      uTint: { value: new THREE.Color(opts.color ?? d.color) },
      uAlpha: { value: d.alpha },
      uTumble: { value: opts.kind === 'petals' || opts.kind === 'leaves' ? 1 : 0 },
    };

    const mat = new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
        attribute vec4 aSeed;
        uniform float uTime, uAmount, uSize, uStretch, uSway, uTumble;
        uniform vec3 uBox, uVel;
        varying vec2 vUv; varying float vFade; varying float vShade;
        void main(){
          vUv = position.xy;
          // particles beyond the current amount are collapsed
          float on = step(aSeed.w, uAmount);
          vec3 box = uBox * 2.0;
          float speed = 0.75 + aSeed.w * 0.5;
          vec3 p = aSeed.xyz * box + uVel * uTime * speed;
          p.x += sin(uTime * (0.6 + aSeed.x) + aSeed.y * 40.0) * uSway;
          p.z += cos(uTime * (0.5 + aSeed.z) + aSeed.x * 40.0) * uSway;
          p = mod(p - cameraPosition, box) - uBox;      // wrap around the camera
          vec3 world = p + cameraPosition;
          vec4 mv = viewMatrix * vec4(world, 1.0);
          float dist = -mv.z;
          vec2 off = position.xy;
          float size = uSize * (0.6 + aSeed.y * 0.8);
          if (uStretch > 0.0) {
            // streak along the screen-space fall direction
            vec3 vdir = normalize((viewMatrix * vec4(uVel, 0.0)).xyz);
            vec2 dir = normalize(vdir.xy + 1e-5);
            vec2 perp = vec2(-dir.y, dir.x);
            mv.xy += perp * off.x * size + dir * off.y * uStretch * (0.6 + aSeed.x * 0.8);
          } else if (uTumble > 0.5) {
            float a = uTime * (1.0 + aSeed.x * 2.5) + aSeed.z * 30.0;
            float flip = 0.25 + 0.75 * abs(sin(uTime * (1.5 + aSeed.y * 2.0) + aSeed.x * 20.0));
            vec2 r = vec2(off.x * cos(a) - off.y * flip * sin(a), off.x * sin(a) + off.y * flip * cos(a));
            mv.xy += r * size;
            vShade = 0.6 + 0.4 * flip;
          } else {
            mv.xy += off * size;
          }
          vShade = uTumble > 0.5 ? vShade : 1.0;
          // fade in near the camera and out at the volume edge
          vFade = on * smoothstep(0.15, 1.2, dist) * (1.0 - smoothstep(uBox.x * 0.75, uBox.x, length(p.xz)));
          gl_Position = projectionMatrix * mv * on;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uTint, uAmbientSky, uSunColor; uniform float uAlpha, uStretch, uTumble;
        varying vec2 vUv; varying float vFade; varying float vShade;
        void main(){
          float a;
          if (uStretch > 0.0) a = (1.0 - abs(vUv.x)) * (1.0 - abs(vUv.y)) ;
          else if (uTumble > 0.5) a = smoothstep(1.0, 0.75, length(vUv * vec2(1.0, 1.35)));
          else a = smoothstep(1.0, 0.0, length(vUv));
          vec3 light = uAmbientSky * 1.6 + uSunColor * 0.12 + 0.02;
          gl_FragColor = vec4(uTint * light * vShade, a * uAlpha * vFade);
        }`,
    });
    super(geo, mat);
    this.kind = opts.kind;
    this.uniforms = uniforms;
    this.frustumCulled = false;
    this.renderOrder = 900;
  }

  setWind(x: number, z: number) {
    (this.uniforms.uVel.value as THREE.Vector3).x = x;
    (this.uniforms.uVel.value as THREE.Vector3).z = z;
  }

  update(dt: number) {
    this.current = damp(this.current, this.intensity, 0.7, dt);
    this.uniforms.uTime.value += dt;
    this.uniforms.uAmount.value = this.current;
    this.visible = this.current > 0.004;
  }

  dispose() {
    this.geometry.dispose();
    (this.material as THREE.Material).dispose();
  }
}
