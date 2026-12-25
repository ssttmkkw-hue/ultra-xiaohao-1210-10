import * as THREE from 'three';
import { Atmosphere, SKY_GLSL } from '@/gfx/atmosphere';

/** Small atmospheric effects shared by the Kyoto scenes. All are single draw calls. */

const QUAD = () => {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
};

// ---------------------------------------------------------------- overhead wires

/** Sagging utility wires as 1-px lines (stable at any distance, never shimmer). */
export class WireLines extends THREE.LineSegments {
  constructor(atmo: Atmosphere, wires: THREE.Vector3[][]) {
    const pos: number[] = [];
    for (const w of wires)
      for (let i = 0; i < w.length - 1; i++) {
        pos.push(w[i].x, w[i].y, w[i].z, w[i + 1].x, w[i + 1].y, w[i + 1].z);
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    const m = new THREE.ShaderMaterial({
      uniforms: atmo.uniforms,
      vertexShader: /* glsl */ `varying vec3 vW; void main(){ vW = position; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `${SKY_GLSL}
        varying vec3 vW;
        void main(){
          vec3 d = vW - cameraPosition; float dist = length(d);
          vec3 col = vec3(0.012, 0.013, 0.016) + uAmbientSky * 0.03;
          col = wrFog(col, dist * 1.4, d / dist);
          gl_FragColor = vec4(col, 1.0);
        }`,
    });
    m.uniforms = atmo.uniforms;
    super(g, m);
    this.frustumCulled = false;
  }
}

// ---------------------------------------------------------------- lantern halos

export interface Glow {
  pos: THREE.Vector3;
  /** metres */
  size: number;
  /** linear colour × strength */
  color: THREE.Color;
}

/** Soft additive glow around lamps: light scattering in wet air. */
export class Halos extends THREE.Mesh {
  private u: Record<string, THREE.IUniform>;
  constructor(atmo: Atmosphere, glows: Glow[], lampOn: THREE.IUniform) {
    const g = QUAD();
    const n = glows.length;
    const a = new Float32Array(n * 4);
    const c = new Float32Array(n * 3);
    glows.forEach((gl, i) => {
      a.set([gl.pos.x, gl.pos.y, gl.pos.z, gl.size], i * 4);
      c.set([gl.color.r, gl.color.g, gl.color.b], i * 3);
    });
    g.setAttribute('aPos', new THREE.InstancedBufferAttribute(a, 4));
    g.setAttribute('aColor', new THREE.InstancedBufferAttribute(c, 3));
    g.instanceCount = n;
    const u = { ...atmo.uniforms, uLampOn: lampOn, uAmount: { value: 1 }, uTime: { value: 0 } };
    const m = new THREE.ShaderMaterial({
      uniforms: u,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        attribute vec4 aPos; attribute vec3 aColor;
        uniform float uLampOn, uAmount, uTime, uFogDensity;
        varying vec2 vUv; varying vec3 vCol;
        void main(){
          vUv = position.xy;
          vec4 mv = viewMatrix * vec4(aPos.xyz, 1.0);
          float dist = -mv.z;
          // mist makes distant halos swell a little
          float size = aPos.w * (1.0 + min(dist * 0.012, 0.8));
          mv.xy += position.xy * size;
          float fl = 1.0 + 0.04 * sin(uTime * 6.3 + aPos.x * 3.1 + aPos.z * 1.7);
          vCol = aColor * uLampOn * uAmount * fl * exp(-dist * uFogDensity * 1.2) * smoothstep(0.3, 1.6, dist);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        varying vec2 vUv; varying vec3 vCol;
        void main(){
          float r = length(vUv);
          float a = exp(-r * r * 5.0) * 0.55 + exp(-r * r * 26.0) * 0.45;
          a *= smoothstep(1.0, 0.7, r);
          gl_FragColor = vec4(vCol * a, 1.0);
        }`,
    });
    super(g, m);
    this.u = u;
    this.frustumCulled = false;
    this.renderOrder = 800;
    this.layers.enable(1);
  }
  update(dt: number, amount: number) {
    this.u.uTime.value += dt;
    this.u.uAmount.value = amount;
  }
}

// ---------------------------------------------------------------- rain lit by lanterns

export interface RainLamp {
  pos: THREE.Vector3;
  color: THREE.Color;
  radius: number;
}

/** Short streaks falling through each lantern's pool of light — depth for the rain. */
export class LampRain extends THREE.Mesh {
  private u: Record<string, THREE.IUniform>;
  constructor(lamps: RainLamp[], perLamp: number, lampOn: THREE.IUniform) {
    const g = QUAD();
    const n = lamps.length * perLamp;
    const a = new Float32Array(n * 4);
    const s = new Float32Array(n * 4);
    const c = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const L = lamps[Math.floor(i / perLamp)];
      a.set([L.pos.x, L.pos.y, L.pos.z, L.radius], i * 4);
      s.set([Math.random(), Math.random(), Math.random(), Math.random()], i * 4);
      c.set([L.color.r, L.color.g, L.color.b], i * 3);
    }
    g.setAttribute('aLampPos', new THREE.InstancedBufferAttribute(a, 4));
    g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(s, 4));
    g.setAttribute('aColor', new THREE.InstancedBufferAttribute(c, 3));
    g.instanceCount = n;
    const u = { uLampOn: lampOn, uTime: { value: 0 }, uAmount: { value: 1 } };
    const m = new THREE.ShaderMaterial({
      uniforms: u,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        attribute vec4 aLampPos; attribute vec4 aSeed; attribute vec3 aColor;
        uniform float uTime, uLampOn, uAmount;
        varying vec2 vUv; varying vec3 vCol;
        void main(){
          vUv = position.xy;
          float R = aLampPos.w;
          float ang = aSeed.x * 6.2831;
          float rad = sqrt(aSeed.y) * R;
          float H = R * 2.2;
          float fall = mod(uTime * (6.0 + aSeed.w * 2.5) + aSeed.z * H, H);
          vec3 off = vec3(cos(ang) * rad + fall * 0.06, R * 0.9 - fall, sin(ang) * rad + fall * 0.03);
          vec3 world = aLampPos.xyz + off;
          float d = length(off * vec3(1.0, 0.8, 1.0));
          float b = 1.0 / (1.0 + d * d * 9.0 / (R * R)) * smoothstep(R, R * 0.45, d);
          vec4 mv = viewMatrix * vec4(world, 1.0);
          vec3 up = (viewMatrix * vec4(0.06, -1.0, 0.03, 0.0)).xyz;
          vec2 dir = normalize(up.xy + 1e-5);
          vec2 perp = vec2(-dir.y, dir.x);
          float len = 0.07 + aSeed.w * 0.09;
          mv.xy += perp * position.x * 0.0045 + dir * position.y * len;
          vCol = aColor * b * uLampOn * uAmount * step(aSeed.z * 0.999, uAmount) * smoothstep(0.25, 1.0, -mv.z);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        varying vec2 vUv; varying vec3 vCol;
        void main(){
          float a = (1.0 - abs(vUv.x)) * (1.0 - vUv.y * vUv.y);
          gl_FragColor = vec4(vCol * a, 1.0);
        }`,
    });
    super(g, m);
    this.u = u;
    this.frustumCulled = false;
    this.renderOrder = 850;
  }
  update(dt: number, amount: number) {
    this.u.uTime.value += dt;
    this.u.uAmount.value = amount;
    this.visible = amount > 0.02;
  }
}

// ---------------------------------------------------------------- drips from eaves

/** Drops gathering on eave edges and falling under gravity, each on its own rhythm. */
export class Drips extends THREE.Mesh {
  private u: Record<string, THREE.IUniform>;
  constructor(atmo: Atmosphere, eaves: [THREE.Vector3, THREE.Vector3][], count: number, groundY: (x: number, z: number) => number, lampOn: THREE.IUniform, lampTint = new THREE.Color(1.0, 0.6, 0.3)) {
    const g = QUAD();
    const o = new Float32Array(count * 4);
    const s = new Float32Array(count * 4);
    let total = 0;
    const lens = eaves.map(([a, b]) => (total += a.distanceTo(b)));
    for (let i = 0; i < count; i++) {
      const t = Math.random() * total;
      const k = Math.max(0, lens.findIndex((l) => l >= t));
      const [a, b] = eaves[k] ?? eaves[0];
      const f = Math.random();
      const x = a.x + (b.x - a.x) * f;
      const y = a.y + (b.y - a.y) * f;
      const z = a.z + (b.z - a.z) * f;
      o.set([x, y - 0.04, z, groundY(x, z)], i * 4);
      // some spots drip steadily (valleys of the tiles), others rarely
      const steady = Math.random() < 0.3;
      s.set([Math.random(), steady ? 0.45 + Math.random() * 0.5 : 1.4 + Math.random() * 3.5, Math.random(), Math.random()], i * 4);
    }
    g.setAttribute('aOrigin', new THREE.InstancedBufferAttribute(o, 4));
    g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(s, 4));
    g.instanceCount = count;
    const u = { ...atmo.uniforms, uLampOn: lampOn, uTime: { value: 0 }, uAmount: { value: 1 }, uTint: { value: lampTint } };
    const m = new THREE.ShaderMaterial({
      uniforms: u,
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        attribute vec4 aOrigin; attribute vec4 aSeed;
        uniform float uTime, uAmount;
        varying vec2 vUv; varying float vA;
        void main(){
          vUv = position.xy;
          float period = aSeed.y;
          float t = fract(uTime / period + aSeed.x) * period;
          float drop = 4.9 * t * t;
          float y = aOrigin.y - drop;
          float vel = 9.8 * t;
          float on = step(aSeed.z, uAmount) * step(aOrigin.w, y);
          vec4 mv = viewMatrix * vec4(aOrigin.x, y, aOrigin.z, 1.0);
          vec3 up = (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz;
          vec2 dir = normalize(up.xy + 1e-5);
          vec2 perp = vec2(-dir.y, dir.x);
          float len = 0.012 + vel * 0.014;
          mv.xy += perp * position.x * 0.0055 + dir * position.y * len;
          vA = on * smoothstep(0.0, 0.05, t) * smoothstep(0.3, 1.2, -mv.z) * (1.0 - smoothstep(18.0, 30.0, -mv.z));
          gl_Position = projectionMatrix * mv * on;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uAmbientSky, uSkyHorizon, uTint; uniform float uLampOn;
        varying vec2 vUv; varying float vA;
        void main(){
          float a = (1.0 - abs(vUv.x)) * (1.0 - vUv.y * vUv.y);
          vec3 col = uSkyHorizon * 0.9 + uAmbientSky * 1.2 + uTint * 0.35 * uLampOn;
          gl_FragColor = vec4(col, a * vA * 0.75);
        }`,
    });
    super(g, m);
    this.u = u;
    this.frustumCulled = false;
    this.renderOrder = 860;
  }
  /** rain: 0..1 falling now; wet: lingering drips after rain */
  update(dt: number, rain: number, wet: number) {
    this.u.uTime.value += dt;
    this.u.uAmount.value = Math.max(rain, wet * 0.22);
  }
}

// ---------------------------------------------------------------- steam

/** Soft rising steam / incense puffs above a few sources. */
export class Steam extends THREE.Mesh {
  private u: Record<string, THREE.IUniform>;
  constructor(atmo: Atmosphere, sources: { pos: THREE.Vector3; size?: number; rise?: number; warm?: number }[], per: number, lampOn: THREE.IUniform) {
    const g = QUAD();
    const n = sources.length * per;
    const a = new Float32Array(n * 4);
    const s = new Float32Array(n * 4);
    const p = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      const src = sources[Math.floor(i / per)];
      a.set([src.pos.x, src.pos.y, src.pos.z, src.size ?? 0.3], i * 4);
      s.set([Math.random(), Math.random(), Math.random(), Math.random()], i * 4);
      p.set([src.rise ?? 1.3, src.warm ?? 1], i * 2);
    }
    g.setAttribute('aSrc', new THREE.InstancedBufferAttribute(a, 4));
    g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(s, 4));
    g.setAttribute('aPar', new THREE.InstancedBufferAttribute(p, 2));
    g.instanceCount = n;
    const u = { ...atmo.uniforms, uLampOn: lampOn, uTime: { value: 0 } };
    const m = new THREE.ShaderMaterial({
      uniforms: u,
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        attribute vec4 aSrc; attribute vec4 aSeed; attribute vec2 aPar;
        uniform float uTime;
        varying vec2 vUv; varying float vA; varying float vWarm;
        void main(){
          vUv = position.xy;
          float life = fract(uTime * (0.16 + aSeed.x * 0.1) + aSeed.y);
          float rise = aPar.x;
          vec3 w = aSrc.xyz + vec3(
            (aSeed.z - 0.5) * 0.25 + sin(uTime * 0.7 + aSeed.w * 20.0) * 0.07 * life + life * life * 0.25,
            life * rise,
            (aSeed.w - 0.5) * 0.25 + cos(uTime * 0.6 + aSeed.z * 20.0) * 0.07 * life);
          vec4 mv = viewMatrix * vec4(w, 1.0);
          float size = aSrc.w * (0.45 + life * 1.5);
          mv.xy += position.xy * size;
          vA = smoothstep(0.0, 0.12, life) * (1.0 - life) * (1.0 - life) * smoothstep(0.3, 1.0, -mv.z);
          vWarm = aPar.y;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uAmbientSky; uniform float uLampOn;
        varying vec2 vUv; varying float vA; varying float vWarm;
        void main(){
          float r = length(vUv);
          float a = exp(-r * r * 3.2) * smoothstep(1.0, 0.6, r);
          vec3 col = uAmbientSky * 2.2 + vec3(1.0, 0.62, 0.34) * 0.5 * uLampOn * vWarm + 0.01;
          gl_FragColor = vec4(col, a * vA * 0.34);
        }`,
    });
    super(g, m);
    this.u = u;
    this.frustumCulled = false;
    this.renderOrder = 870;
  }
  update(dt: number) {
    this.u.uTime.value += dt;
  }
}
