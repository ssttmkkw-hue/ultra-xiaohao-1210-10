import * as THREE from 'three';
import { damp } from '@/core/math';
import { toVec3 } from './geo';

/** Shared GLSL: is a world-space point hidden behind the planet (radius 1)? Soft at the limb. */
export const OCCLUDE_GLSL = /* glsl */ `
float planetVis(vec3 wp){
  vec3 ro = cameraPosition;
  vec3 d = wp - ro;
  float L = length(d);
  d /= L;
  float b = dot(ro, d);
  float h = b * b - (dot(ro, ro) - 0.992 * 0.992);
  if (h <= 0.0) return 1.0;
  float t = -b - sqrt(h);
  if (t < 0.0 || t > L - 1e-3) return 1.0;
  return 1.0 - smoothstep(0.0, 0.006, h);
}`;

/** Premultiplied-alpha blending: lets one shader both darken (scrim) and add light (glow). */
export function premultiplied(mat: THREE.ShaderMaterial) {
  mat.transparent = true;
  mat.depthTest = false;
  mat.depthWrite = false;
  mat.blending = THREE.CustomBlending;
  mat.blendEquation = THREE.AddEquation;
  mat.blendSrc = THREE.OneFactor;
  mat.blendDst = THREE.OneMinusSrcAlphaFactor;
  mat.blendSrcAlpha = THREE.OneFactor;
  mat.blendDstAlpha = THREE.OneMinusSrcAlphaFactor;
  return mat;
}

const MARKER_VERT = /* glsl */ `
varying vec2 vQ;
varying vec3 vWorld;
void main(){
  vQ = position.xy;
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

// kind: 0 open destination, 1 not yet open, 2 home dot, 3 "you are here" ground rings
const MARKER_FRAG = /* glsl */ `
precision highp float;
uniform vec3 uColor;
uniform float uKind, uVisited, uSelect, uHover, uTime, uAlpha, uPhase;
varying vec2 vQ;
varying vec3 vWorld;
${OCCLUDE_GLSL}

vec4 over(vec4 dst, vec3 c, float a){ return vec4(dst.rgb * (1.0 - a) + c * a, dst.a * (1.0 - a) + a); }
float ring(float r, float c, float w, float aa){ return 1.0 - smoothstep(w, w + aa, abs(r - c)); }
float disc(float r, float c, float aa){ return 1.0 - smoothstep(c - aa * 0.5, c + aa * 0.5, r); }

void main(){
  float r = length(vQ);
  if (r > 1.0) discard;
  float aa = max(fwidth(r) * 1.2, 0.004);
  // marks lie on the ground: let them dissolve as they turn toward the limb
  float cosView = dot(normalize(vWorld), normalize(cameraPosition - vWorld));
  float vis = planetVis(vWorld) * uAlpha * smoothstep(0.03, 0.30, cosView);
  if (vis < 0.003) discard;
  vec4 o = vec4(0.0);
  vec3 white = vec3(1.0, 0.97, 0.92);

  if (uKind < 0.5) {
    float sel = uSelect;
    float hov = max(uHover, sel);
    // scrim: keeps the mark legible over bright cloud
    o = over(o, vec3(0.0), disc(r, 0.46 + 0.16 * sel, 0.36) * 0.26);
    float rr = 0.36 + 0.10 * sel + 0.03 * hov;
    // visited: the ring is filled
    o = over(o, uColor * 1.1, disc(r, rr, aa) * 0.36 * uVisited);
    // sonar pulse
    float ph = fract(uTime * (0.30 + 0.2 * sel) + uPhase);
    float pr = mix(rr, 0.97, 1.0 - pow(1.0 - ph, 2.2));
    o = over(o, uColor * 1.6, ring(r, pr, 0.012, aa) * pow(1.0 - ph, 1.7) * 0.7);
    // ring
    o = over(o, mix(uColor, white, 0.2 + 0.3 * hov) * (1.7 + 0.8 * hov), ring(r, rr, 0.022 + 0.008 * hov, aa));
    // selection brackets: four slowly turning arcs
    if (sel > 0.01) {
      float a = atan(vQ.y, vQ.x) + uTime * 0.35;
      float seg = smoothstep(0.42, 0.50, abs(fract(a / 1.5707963) - 0.5) * 2.0);
      o = over(o, white * 1.5, ring(r, 0.66, 0.014, aa) * seg * sel);
    }
    // core
    float cr = 0.105 + 0.035 * hov;
    o = over(o, mix(uColor, white, 0.75) * 3.2, disc(r, cr, aa));
    o.rgb += uColor * exp(-r * r * 20.0) * (0.22 + 0.3 * hov);
  } else if (uKind < 1.5) {
    // not yet open: a quiet pin-prick with a hairline ring
    vec3 c = mix(uColor, vec3(0.74, 0.78, 0.86), 0.7);
    o = over(o, vec3(0.0), disc(r, 0.40, 0.3) * 0.18);
    o = over(o, c * (0.8 + 0.6 * uHover), ring(r, 0.34 + 0.06 * uSelect, 0.018, aa) * (0.36 + 0.4 * max(uHover, uSelect)));
    o = over(o, c * (1.0 + 0.8 * uHover), disc(r, 0.10, aa) * 0.8);
  } else if (uKind < 2.5) {
    // home: a small plain dot
    o = over(o, vec3(0.0), disc(r, 0.42, 0.3) * 0.22);
    o = over(o, white * 1.8, disc(r, 0.17, aa));
  } else {
    // you are here: two hairline rings, the outer one broken and turning, and a slow breath
    float breathe = 0.5 + 0.5 * sin(uTime * 1.25);
    float a = atan(vQ.y, vQ.x) - uTime * 0.22;
    float dash = smoothstep(0.16, 0.24, abs(fract(a / 0.7853982) - 0.5) * 2.0);
    o = over(o, vec3(0.0), disc(r, 0.70, 0.4) * 0.10);
    o = over(o, uColor * 1.8, ring(r, 0.42 + 0.015 * breathe, 0.016, aa) * 0.9);
    o = over(o, uColor * 1.4, ring(r, 0.66, 0.011, aa) * dash * 0.7);
    float ph = fract(uTime * 0.22);
    o = over(o, uColor * 1.3, ring(r, mix(0.44, 0.98, ph), 0.010, aa) * pow(1.0 - ph, 2.0) * 0.45);
    o.rgb += uColor * exp(-r * r * 9.0) * 0.10 * (0.7 + 0.3 * breathe);
  }
  gl_FragColor = o * vis;
}`;

const COLUMN_VERT = /* glsl */ `
uniform vec3 uPos, uNormal;
uniform float uHalfW, uHeight;
varying vec2 vQ;
varying vec3 vWorld;
void main(){
  vQ = position.xy;
  vec3 toCam = normalize(cameraPosition - uPos);
  vec3 right = cross(uNormal, toCam);
  float l = length(right);
  right = l > 1e-4 ? right / l : vec3(1.0, 0.0, 0.0);
  vec3 w = uPos + right * position.x * uHalfW + uNormal * position.y * uHeight;
  vWorld = w;
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
}`;

const COLUMN_FRAG = /* glsl */ `
precision highp float;
uniform vec3 uColor;
uniform float uAlpha, uTime;
varying vec2 vQ;
varying vec3 vWorld;
${OCCLUDE_GLSL}
void main(){
  float x = vQ.x, y = vQ.y;
  float fall = pow(1.0 - y, 1.8);
  float core = exp(-x * x * 90.0) * fall;
  float halo = exp(-x * x * 7.0) * fall * fall * 0.22;
  // light climbing the column
  float climb = 0.75 + 0.25 * sin(y * 9.0 - uTime * 2.2);
  float a = (core * 0.9 * climb + halo) * smoothstep(0.0, 0.03, y) * planetVis(vWorld) * uAlpha;
  gl_FragColor = vec4(uColor * 2.4 * a, a * 0.35);
}`;

export interface MarkerDef {
  id: string;
  lat: number;
  lon: number;
  kind: 0 | 1 | 2;
  visited: boolean;
  color: THREE.Color;
}

interface MarkerObj {
  def: MarkerDef;
  pos: THREE.Vector3;
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  select: number;
  hover: number;
  /** half-size in CSS px */
  px: number;
}

const Z = new THREE.Vector3(0, 0, 1);

/** Destination pins, the home dot and the "you are here" beacon. Purely 3D — labels are DOM. */
export class Markers {
  readonly group = new THREE.Group();
  private quad = new THREE.PlaneGeometry(2, 2);
  private colGeo: THREE.BufferGeometry;
  private items: MarkerObj[] = [];
  private beacon: { pos: THREE.Vector3; ring: THREE.Mesh; ringMat: THREE.ShaderMaterial; col: THREE.Mesh; colMat: THREE.ShaderMaterial } | null = null;
  selected: string | null = null;
  hovered: string | null = null;
  /** global fade (title mode, dive) */
  alpha = 0;

  constructor() {
    this.colGeo = new THREE.BufferGeometry();
    this.colGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0]), 3));
    this.colGeo.setIndex([0, 1, 2, 0, 2, 3]);
    this.group.renderOrder = 20;
  }

  private makeMat(kind: number, color: THREE.Color, visited: boolean, phase: number) {
    return premultiplied(
      new THREE.ShaderMaterial({
        vertexShader: MARKER_VERT,
        fragmentShader: MARKER_FRAG,
        uniforms: {
          uColor: { value: color.clone() },
          uKind: { value: kind },
          uVisited: { value: visited ? 1 : 0 },
          uSelect: { value: 0 },
          uHover: { value: 0 },
          uTime: { value: 0 },
          uAlpha: { value: 0 },
          uPhase: { value: phase },
        },
        side: THREE.DoubleSide,
      }),
    );
  }

  private clear() {
    for (const it of this.items) {
      this.group.remove(it.mesh);
      it.mat.dispose();
    }
    this.items = [];
    if (this.beacon) {
      this.group.remove(this.beacon.ring, this.beacon.col);
      this.beacon.ringMat.dispose();
      this.beacon.colMat.dispose();
      this.beacon = null;
    }
  }

  set(defs: MarkerDef[], current: { lat: number; lon: number } | null) {
    const keep = new Map(this.items.map((it) => [it.def.id, { select: it.select, hover: it.hover }]));
    this.clear();
    defs.forEach((def, i) => {
      const pos = toVec3(def.lat, def.lon, 1.0015);
      const mat = this.makeMat(def.kind, def.color, def.visited, (i * 0.381966) % 1);
      const mesh = new THREE.Mesh(this.quad, mat);
      mesh.position.copy(pos);
      mesh.quaternion.setFromUnitVectors(Z, pos.clone().normalize());
      mesh.frustumCulled = false;
      mesh.renderOrder = def.kind === 0 ? 22 : 21;
      this.group.add(mesh);
      const prev = keep.get(def.id);
      this.items.push({ def, pos, mesh, mat, select: prev?.select ?? 0, hover: prev?.hover ?? 0, px: def.kind === 0 ? 21 : def.kind === 1 ? 13 : 11 });
    });
    if (current) {
      const pos = toVec3(current.lat, current.lon, 1.002);
      const n = pos.clone().normalize();
      const warm = new THREE.Color(1.0, 0.86, 0.62);
      const ringMat = this.makeMat(3, warm, false, 0);
      const ring = new THREE.Mesh(this.quad, ringMat);
      ring.position.copy(pos);
      ring.quaternion.setFromUnitVectors(Z, n);
      ring.frustumCulled = false;
      ring.renderOrder = 23;
      const colMat = premultiplied(
        new THREE.ShaderMaterial({
          vertexShader: COLUMN_VERT,
          fragmentShader: COLUMN_FRAG,
          uniforms: {
            uPos: { value: pos.clone() },
            uNormal: { value: n },
            uHalfW: { value: 0.01 },
            uHeight: { value: 0.1 },
            uColor: { value: warm.clone() },
            uAlpha: { value: 0 },
            uTime: { value: 0 },
          },
          side: THREE.DoubleSide,
        }),
      );
      const col = new THREE.Mesh(this.colGeo, colMat);
      col.frustumCulled = false;
      col.renderOrder = 24;
      this.group.add(ring, col);
      this.beacon = { pos, ring, ringMat, col, colMat };
    }
  }

  get list(): readonly MarkerObj[] {
    return this.items;
  }

  /**
   * @param pxWorld world units per CSS pixel at distance 1 (2·tan(fov/2)/viewportHeight)
   */
  update(dt: number, time: number, camPos: THREE.Vector3, pxWorld: number) {
    for (const it of this.items) {
      it.select = damp(it.select, it.def.id === this.selected ? 1 : 0, 6, dt);
      it.hover = damp(it.hover, it.def.id === this.hovered ? 1 : 0, 10, dt);
      const u = it.mat.uniforms;
      u.uSelect.value = it.select;
      u.uHover.value = it.hover;
      u.uTime.value = time;
      u.uAlpha.value = this.alpha;
      const s = it.px * pxWorld * it.pos.distanceTo(camPos);
      it.mesh.scale.setScalar(Math.min(s, 0.12));
      it.mesh.visible = this.alpha > 0.003;
    }
    const b = this.beacon;
    if (b) {
      const d = b.pos.distanceTo(camPos);
      const s = 25 * pxWorld * d;
      b.ring.scale.setScalar(Math.min(s, 0.14));
      b.ringMat.uniforms.uTime.value = time;
      b.ringMat.uniforms.uAlpha.value = this.alpha;
      b.colMat.uniforms.uTime.value = time;
      b.colMat.uniforms.uAlpha.value = this.alpha;
      b.colMat.uniforms.uHalfW.value = Math.min(7 * pxWorld * d, 0.03);
      b.colMat.uniforms.uHeight.value = Math.min(72 * pxWorld * d, 0.3);
      b.ring.visible = b.col.visible = this.alpha > 0.003;
    }
  }

  dispose() {
    this.clear();
    this.quad.dispose();
    this.colGeo.dispose();
  }
}
