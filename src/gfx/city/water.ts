import * as THREE from 'three';
import { SKY_GLSL } from '../atmosphere';
import { PlanarReflection } from '../mirror';
import type { CityUniforms } from './materials';

export interface CityWaterOptions {
  tier: 0 | 1 | 2;
  /** linear body colour */
  body: THREE.ColorRepresentation;
  /** ripple strength and size */
  chop?: number;
  size?: [number, number];
  /** xz centre */
  center?: [number, number];
}

/** City water at y = 0: a real mirror, stretched by small waves, over a murky body colour. Two boat wakes can cross it. */
export class CityWater extends THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> {
  readonly mirror: PlanarReflection;
  /** xy position (x, z), zw heading · speed; length 0 = none */
  readonly wakes = [new THREE.Vector4(), new THREE.Vector4()];

  constructor(u: CityUniforms, o: CityWaterOptions) {
    const mirror = new PlanarReflection(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), [0.34, 0.5, 0.7][o.tier]);
    const [w, h] = o.size ?? [4000, 4000], [cx, cz] = o.center ?? [0, 0];
    super(
      new THREE.PlaneGeometry(w, h).rotateX(-Math.PI / 2).translate(cx, 0, cz),
      new THREE.ShaderMaterial({
        uniforms: {
          ...u,
          tRefl: { value: mirror.target.texture },
          uReflMat: { value: mirror.matrix },
          uBody: { value: new THREE.Color(o.body) },
          uChop: { value: o.chop ?? 1 },
          uWakes: { value: null as unknown },
          uRain: { value: 0 },
        },
        vertexShader: `varying vec3 vWorld; void main(){ vWorld = (modelMatrix * vec4(position, 1.0)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0); }`,
        fragmentShader: /* glsl */ `
          ${SKY_GLSL}
          varying vec3 vWorld; uniform sampler2D uNoiseS, tRefl; uniform mat4 uReflMat; uniform vec3 uBody, uGlow, uLampCol; uniform float uChop, uRain, uLamp; uniform vec4 uWakes[2];
          float cn(vec2 p){ return texture2D(uNoiseS, p / 256.0).x; }
          vec2 rip(vec2 p, vec2 t){ p += t; float e = 0.6; float a = cn(p); return vec2(cn(p + vec2(e, 0.0)) - a, cn(p + vec2(0.0, e)) - a) / e; }
          void main(){
            vec3 V = vWorld - cameraPosition; float dist = length(V); vec3 rd = V / dist; vec2 p = vWorld.xz; float t = uSkyTime;
            float fade = 1.0 / (1.0 + dist * 0.012);
            mat2 R = mat2(0.8, -0.6, 0.6, 0.8);
            vec2 g = rip(p * vec2(0.50, 0.75), vec2(t * 0.35, t * 0.22)) * 0.085
                   + R * rip(R * p * vec2(1.7, 2.3) + 11.0, vec2(-t * 0.75, t * 0.5)) * 0.062
                   + rip(p * vec2(5.5, 6.5) + 31.0, vec2(t * 1.6, -t * 1.1)) * 0.026 * fade;
            g *= uChop * (0.45 + 0.9 * smoothstep(0.3, 0.7, cn(p * 0.09 + t * 0.03)));
            float foam = 0.0;
            for (int i = 0; i < 2; i++){
              float sp = length(uWakes[i].zw); if (sp < 0.01) continue;
              vec2 d = uWakes[i].zw / sp, r = p - uWakes[i].xy; float al = -dot(r, d), ac = dot(r, vec2(-d.y, d.x));
              if (al < 0.0 || al > 130.0) continue;
              float arm = abs(ac) - 1.2 - al * 0.26; float k = exp(-al * 0.022);
              g += vec2(-d.y, d.x) * sign(ac) * cos(arm * 2.4) * exp(-arm * arm * 0.35) * 0.16 * k * min(sp, 3.0) * 0.5;
              foam += exp(-ac * ac * 0.55) * exp(-al * 0.09) * smoothstep(0.42, 0.7, cn(p * 5.0 + vec2(0.0, t))) * min(sp * 0.35, 1.0);
            }
            if (uRain > 0.0){
              vec2 c = p * 2.2, ic = floor(c); float h = hash12(ic + floor(t * 1.7 + hash12(ic)) * 7.0), a = fract(t * 1.7 + hash12(ic));
              vec2 f = fract(c) - 0.5 - (vec2(h, fract(h * 17.0)) - 0.5) * 0.4; float l = length(f);
              g += normalize(f + 1e-4) * sin((l - a * 0.45) * 55.0) * exp(-abs(l - a * 0.45) * 22.0) * (1.0 - a) * 0.35 * uRain * fade * smoothstep(28.0, 6.0, dist);
            }
            vec3 n = normalize(vec3(-g.x, 1.0, -g.y));
            vec4 pr = uReflMat * vec4(vWorld, 1.0); vec2 uv = pr.xy / pr.w;
            // small waves smear a reflection mostly toward the viewer
            vec2 off = vec2(g.x * 0.55, g.y * 1.0 - abs(g.x) * 0.25);
            vec3 rf = vec3(0.0); float sm = 0.012 + 0.030 * uChop * (1.0 - fade * 0.6);
            for (int i = 0; i < 5; i++){ float k = float(i) - 2.0; rf += min(textureLod(tRefl, uv + off + vec2(0.0, k * sm), 0.7 + abs(k) * 0.5).rgb, vec3(14.0)) * (1.0 - abs(k) * 0.25); }
            rf /= 3.5;
            float nv = max(dot(normalize(mix(vec3(0.0, 1.0, 0.0), n, 0.7)), -rd), 0.0);
            float fr = clamp(0.035 + 0.965 * pow(1.0 - nv, 4.2) + 0.05, 0.0, 0.94);
            vec3 L = uSunDir.y > -0.05 ? uSunDir : uMoonDir; vec3 lc = uSunDir.y > -0.05 ? uSunColor * smoothstep(-0.05, 0.02, uSunDir.y) : vec3(0.42, 0.55, 0.9) * 0.4 * uNight * uMoon;
            float murk = 0.75 + 0.5 * cn(p * 0.4 + 3.0);
            vec3 body = uBody * murk * (uAmbientSky * 0.85 + lc * (0.20 + 0.5 * max(L.y, 0.0)) + uGlow);
            body *= 1.0 + 0.7 * g.y * 6.0 * (1.0 - nv);
            vec3 col = mix(body, rf, fr);
            vec3 h = normalize(L - rd);
            vec3 ns = normalize(vec3(-g.x * 1.6, 1.0, -g.y * 1.6));
            col += lc * pow(max(dot(ns, h), 0.0), 420.0) * 5.0 * smoothstep(0.0, 0.06, L.y);
            col = mix(col, uAmbientSky + lc * 0.35 + uGlow, clamp(foam, 0.0, 0.7));
            col = wrHeightFog(col, cameraPosition, rd, dist);
            gl_FragColor = vec4(col, 1.0);
          }`,
      }),
    );
    this.mirror = mirror;
    this.material.uniforms.uWakes.value = this.wakes;
    this.frustumCulled = false;
  }

  set rain(v: number) {
    this.material.uniforms.uRain.value = v;
  }

  /** call before drawing the scene */
  reflect(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, size: { w: number; h: number }, hide: THREE.Object3D[] = []) {
    this.mirror.setSize(size.w, size.h);
    this.mirror.render(renderer, scene, camera, [this, ...hide]);
  }

  dispose() {
    this.mirror.dispose();
  }
}
