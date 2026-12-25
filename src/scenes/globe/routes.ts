import * as THREE from 'three';
import { arcPoints, type LatLon } from './geo';
import { OCCLUDE_GLSL, premultiplied } from './markers';

const LINE_VERT = /* glsl */ `
attribute vec3 aPrev;
attribute vec3 aNext;
attribute float aSide;
attribute float aU;
uniform vec2 uRes;      // drawing buffer size, px
uniform float uHalfW;   // ribbon half width, px
varying float vSide;
varying float vU;
varying vec3 vWorld;
void main(){
  mat4 vp = projectionMatrix * viewMatrix;
  vec4 c = vp * vec4(position, 1.0);
  vec4 cp = vp * vec4(aPrev, 1.0);
  vec4 cn = vp * vec4(aNext, 1.0);
  vec2 sp = cp.xy / max(cp.w, 1e-4) * uRes;
  vec2 sn = cn.xy / max(cn.w, 1e-4) * uRes;
  vec2 dir = sn - sp;
  float l = length(dir);
  dir = l > 1e-5 ? dir / l : vec2(1.0, 0.0);
  vec2 nrm = vec2(-dir.y, dir.x);
  c.xy += nrm * aSide * uHalfW * 2.0 / uRes * c.w;
  vSide = aSide;
  vU = aU;
  vWorld = position;
  gl_Position = c;
}`;

const LINE_FRAG = /* glsl */ `
precision highp float;
uniform vec3 uColor;
uniform float uHalfW, uCore, uOpacity, uProgress, uDash, uTime, uTail, uHead, uPhase, uLen;
varying float vSide;
varying float vU;
varying vec3 vWorld;
${OCCLUDE_GLSL}
void main(){
  float d = abs(vSide) * uHalfW;
  float core = 1.0 - smoothstep(uCore - 0.5, uCore + 0.6, d);
  float glow = exp(-d * d / (uHalfW * uHalfW * 0.16));
  // only the part that has been flown so far
  float drawn = 1.0 - smoothstep(uProgress - 0.003, uProgress, vU);
  float ends = smoothstep(0.0, 0.025, vU) * (1.0 - smoothstep(0.985, 1.0, vU));
  // the tail of a past journey thins out toward where it began
  float along = mix(1.0, mix(0.16, 1.0, smoothstep(0.0, 0.75, vU)), uTail);
  // a slow glimmer travelling the way the journey went
  float gl = fract(vU * 0.6 - uTime * 0.045 - uPhase);
  along *= 1.0 + 0.9 * uTail * exp(-gl * gl * 160.0);
  // while being drawn: brighter just behind the aircraft
  float head = uHead * exp(-max(uProgress - vU, 0.0) * 9.0);
  along *= 1.0 + 1.6 * head;
  float dash = 1.0;
  if (uDash > 0.5) {
    float f = fract(vU * uDash - uTime * 0.12);
    dash = smoothstep(0.0, 0.08, f) * (1.0 - smoothstep(0.50, 0.58, f));
  }
  float vis = planetVis(vWorld) * uOpacity * drawn * ends * dash;
  float a = core * clamp(along, 0.0, 1.0) * vis;
  vec3 rgb = uColor * (core * along * 1.5 + glow * along * 0.20 * (1.0 + 2.0 * head)) * vis;
  gl_FragColor = vec4(rgb, a * 0.92);
}`;

export interface ArcStyle {
  color: THREE.Color;
  /** core half-width, CSS px */
  core: number;
  /** glow half-width, CSS px */
  glow: number;
  opacity: number;
  tail: number;
  dash: number;
  phase?: number;
}

/** A great-circle arc drawn as a constant-pixel-width ribbon with a soft glow. */
export class ArcLine {
  readonly mesh: THREE.Mesh;
  readonly points: THREE.Vector3[];
  readonly angle: number;
  readonly uniforms: Record<string, THREE.IUniform>;
  private geo: THREE.BufferGeometry;
  private mat: THREE.ShaderMaterial;
  opacity: number;

  constructor(
    public from: LatLon,
    public to: LatLon,
    private style: ArcStyle,
    segments = 96,
  ) {
    const { points, angle } = arcPoints(from, to, segments);
    this.points = points;
    this.angle = angle;
    this.opacity = style.opacity;
    const n = points.length;
    const pos = new Float32Array(n * 2 * 3);
    const prev = new Float32Array(n * 2 * 3);
    const next = new Float32Array(n * 2 * 3);
    const side = new Float32Array(n * 2);
    const u = new Float32Array(n * 2);
    const idx: number[] = [];
    for (let i = 0; i < n; i++) {
      const p = points[i];
      const a = points[Math.max(0, i - 1)];
      const b = points[Math.min(n - 1, i + 1)];
      for (let s = 0; s < 2; s++) {
        const k = (i * 2 + s) * 3;
        pos[k] = p.x; pos[k + 1] = p.y; pos[k + 2] = p.z;
        prev[k] = a.x; prev[k + 1] = a.y; prev[k + 2] = a.z;
        next[k] = b.x; next[k + 1] = b.y; next[k + 2] = b.z;
        side[i * 2 + s] = s === 0 ? -1 : 1;
        u[i * 2 + s] = i / (n - 1);
      }
      if (i < n - 1) {
        const o = i * 2;
        idx.push(o, o + 1, o + 2, o + 1, o + 3, o + 2);
      }
    }
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.geo.setAttribute('aPrev', new THREE.BufferAttribute(prev, 3));
    this.geo.setAttribute('aNext', new THREE.BufferAttribute(next, 3));
    this.geo.setAttribute('aSide', new THREE.BufferAttribute(side, 1));
    this.geo.setAttribute('aU', new THREE.BufferAttribute(u, 1));
    this.geo.setIndex(idx);
    this.uniforms = {
      uColor: { value: style.color.clone() },
      uRes: { value: new THREE.Vector2(1, 1) },
      uHalfW: { value: 6 },
      uCore: { value: 1 },
      uOpacity: { value: 0 },
      uProgress: { value: 1.01 },
      uDash: { value: style.dash },
      uTime: { value: 0 },
      uTail: { value: style.tail },
      uHead: { value: 0 },
      uPhase: { value: style.phase ?? 0 },
      uLen: { value: angle },
    };
    this.mat = premultiplied(new THREE.ShaderMaterial({ vertexShader: LINE_VERT, fragmentShader: LINE_FRAG, uniforms: this.uniforms, side: THREE.DoubleSide }));
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 10;
  }

  /** Point on the arc at parameter t (0‥1). */
  at(t: number, out = new THREE.Vector3()) {
    const n = this.points.length - 1;
    const f = Math.min(Math.max(t, 0), 1) * n;
    const i = Math.min(Math.floor(f), n - 1);
    return out.copy(this.points[i]).lerp(this.points[i + 1], f - i);
  }

  /** @param dpr drawing-buffer pixels per CSS pixel */
  update(time: number, bufW: number, bufH: number, dpr: number, alpha: number) {
    const u = this.uniforms;
    (u.uRes.value as THREE.Vector2).set(bufW, bufH);
    u.uHalfW.value = this.style.glow * dpr;
    u.uCore.value = this.style.core * dpr;
    u.uTime.value = time;
    u.uOpacity.value = this.opacity * alpha;
    this.mesh.visible = this.opacity * alpha > 0.003;
  }

  dispose() {
    this.geo.dispose();
    this.mat.dispose();
  }
}

const GLINT_VERT = /* glsl */ `
uniform vec3 uPos;
uniform float uSize;
varying vec2 vQ;
void main(){
  vQ = position.xy;
  vec4 mv = viewMatrix * vec4(uPos, 1.0);
  mv.xy += position.xy * uSize;
  gl_Position = projectionMatrix * mv;
}`;

const GLINT_FRAG = /* glsl */ `
precision highp float;
uniform vec3 uPos;
uniform vec3 uColor;
uniform float uAlpha;
varying vec2 vQ;
${OCCLUDE_GLSL}
void main(){
  float r = length(vQ);
  float core = exp(-r * r * 260.0) * 7.0;
  float halo = exp(-r * r * 18.0) * 0.55;
  // four-point glint, like sun catching a fuselage
  float sx = exp(-abs(vQ.y) * 70.0) * exp(-abs(vQ.x) * 3.2);
  float sy = exp(-abs(vQ.x) * 70.0) * exp(-abs(vQ.y) * 5.5);
  float a = (core + halo + (sx + sy * 0.6) * 1.4) * (1.0 - smoothstep(0.75, 1.0, r)) * uAlpha * planetVis(uPos);
  gl_FragColor = vec4(uColor * a, 0.0);
}`;

/** The bright moving head of a route being drawn. */
export class Glint {
  readonly mesh: THREE.Mesh;
  readonly uniforms: Record<string, THREE.IUniform>;
  private geo = new THREE.PlaneGeometry(2, 2);
  private mat: THREE.ShaderMaterial;
  constructor() {
    this.uniforms = {
      uPos: { value: new THREE.Vector3() },
      uSize: { value: 0.05 },
      uColor: { value: new THREE.Color(1.0, 0.93, 0.8) },
      uAlpha: { value: 0 },
    };
    this.mat = premultiplied(new THREE.ShaderMaterial({ vertexShader: GLINT_VERT, fragmentShader: GLINT_FRAG, uniforms: this.uniforms }));
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 30;
    this.mesh.visible = false;
  }
  dispose() {
    this.geo.dispose();
    this.mat.dispose();
  }
}
