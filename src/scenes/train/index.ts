import * as THREE from 'three';
import type { GameScene, SceneContext, SceneParams, Viewport } from '@/core/types';
import { Atmosphere, SKY_GLSL, SkyDome } from '@/gfx/atmosphere';
import { CLOUD_SKY_GLSL, cloudSkyUniforms } from '@/gfx/skyClouds';
import { LookController } from '@/core/look';
import { clamp, lerp, rng, smoothstep } from '@/core/math';
import { merge, tint } from '@/gfx/figure';
import { chalet, church, coniferGeometry, instanced, propMaterial } from '@/gfx/props';
import { Terrain } from '@/gfx/terrain/terrain';
import { lakeCx, shoreX, VALLEY } from '@/gfx/terrain/valley';
import { Ride } from '../ride';

/** A stretch of line that follows the east wall of the valley at a given altitude, heading up-valley (-z). */
class Track {
  readonly x: Float32Array;
  readonly y: Float32Array;
  readonly n: number;
  constructor(readonly z0: number, readonly length: number, alt: number, h: (x: number, z: number) => number) {
    const n = (this.n = Math.round(length / 8) + 1);
    const xs = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const z = z0 - i * 8, s = shoreX(z);
      if (alt < 600) xs[i] = s + 60;
      else {
        let x = s + 120;
        while (x < s + 5200 && h(x, z) < alt) x += 12;
        xs[i] = x;
      }
    }
    const blur = (a: Float32Array, r: number) => {
      const o = new Float32Array(a.length);
      for (let i = 0; i < a.length; i++) {
        let s = 0, c = 0;
        for (let k = -r; k <= r; k++) { s += a[clamp(i + k, 0, a.length - 1)]; c++; }
        o[i] = s / c;
      }
      return o;
    };
    this.x = blur(blur(xs, 16), 16);
    const ys = new Float32Array(n);
    // ride above the ground on the open (valley) side
    for (let i = 0; i < n; i++) {
      const z = z0 - i * 8, x = this.x[i];
      ys[i] = Math.max(h(x, z), h(x - 9, z), h(x - 22, z) - 5) + 1.2;
    }
    const mx = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let m = -1e9;
      for (let k = -7; k <= 7; k++) m = Math.max(m, ys[clamp(i + k, 0, n - 1)]);
      mx[i] = m;
    }
    this.y = blur(blur(mx, 9), 9);
  }
  at(s: number, out: THREE.Vector3) {
    const f = clamp(s / 8, 0, this.n - 1.001), i = Math.floor(f), k = f - i;
    return out.set(lerp(this.x[i], this.x[i + 1], k), lerp(this.y[i], this.y[i + 1], k), this.z0 - s);
  }
}

interface Leg {
  title: string;
  subtitle: string;
  alt: number;
  z0: number;
  /** base gaze: 0 = square to the window, + = toward the direction of travel */
  yaw: number;
  sun: [number, number];
}

const LEGS: Record<'snow' | 'forest' | 'lake', Leg> = {
  snow: { title: '雪线之上', subtitle: '海拔两千米，空气薄得发亮', alt: 2080, z0: -1500, yaw: 0.55, sun: [24, 262] },
  forest: { title: '穿过冷杉林', subtitle: '一棵树，又一棵树，然后突然是整个山谷', alt: 1010, z0: 1500, yaw: 0.45, sun: [30, 32] },
  lake: { title: '湖边的最后几公里', subtitle: '水的颜色像是从冰里借来的', alt: 572, z0: 2300, yaw: 0.42, sun: [24, 18] },
};

const LEG_LEN = 1500;
const TUNNEL = 3.4;

/** Mountain railway: snow, forest and lake, joined by tunnels, seen from a window seat. */
export default class Train implements GameScene {
  readonly id = 'train';
  readonly camera = new THREE.PerspectiveCamera(56, 1, 0.8, 60000);
  timeline!: Ride;
  private inner = new THREE.PerspectiveCamera(56, 1, 0.02, 30);
  private scene = new THREE.Scene();
  private inside = new THREE.Scene();
  private atmo = new Atmosphere();
  private clouds = cloudSkyUniforms(0.38);
  private ctx!: SceneContext;
  private look!: LookController;
  private terrain!: Terrain;
  private order: Leg[] = [];
  private tracks: Track[] = [];
  private groups: THREE.Group[] = [];
  private cu!: Record<string, THREE.IUniform>;
  private starts: number[] = [];
  private s = 200;
  private leg = -1;
  private speed = 0;
  private lean = 0;
  private lamps: THREE.ShaderMaterial[] = [];
  private horn = false;

  init(ctx: SceneContext, params: SceneParams) {
    this.ctx = ctx;
    const arrival = params.variant !== 'round';
    this.order = arrival ? [LEGS.snow, LEGS.forest, LEGS.lake] : [LEGS.lake, LEGS.forest, LEGS.snow];
    const seg = 20;
    this.starts = [0, seg, seg * 2, seg * 3];
    this.timeline = new Ride(
      ctx, seg * 3,
      this.order.map((l, i) => ({ at: i * seg + (i ? TUNNEL * 0.5 + 0.8 : 1), title: l.title, subtitle: l.subtitle })),
      this.order.map((_, i) => [(i * seg + 3) / (seg * 3), ((i + 1) * seg - 3) / (seg * 3)] as [number, number]),
      Number(params.rideLength ?? 1),
    );
    this.atmo.tuning.fogFalloff = 0.0009;
    this.atmo.setFog(0.00009, true);
    this.scene.add(new SkyDome(this.atmo, CLOUD_SKY_GLSL, this.clouds));
    this.terrain = new Terrain(ctx.renderer, this.atmo, { ...VALLEY, uniforms: { uSnowLine: { value: 1560 } } }, { tier: ctx.quality.tier, center: [200, 0], baseCell: 0.9, levels: 12, cloudShadow: 0.3 });
    this.scene.add(this.terrain.object);
    this.buildLegs();
    this.buildCarriage();
    this.look = new LookController(ctx.input, { yawLimit: 0.8, pitchLimit: [-0.4, 0.36], sway: 0.003 });
    ctx.audio.setAmbience('train', { fade: 1.6, params: { speed: 0.7, tunnel: 0 } });
    ctx.audio.setMusic('alps', { fade: 3 });
    this.enter(0);
    this.update(0);
  }

  private buildLegs() {
    const tier = this.ctx.quality.tier, h = (x: number, z: number) => this.terrain.field.heightAt(x, z);
    const leaf = propMaterial(this.atmo, { translucent: 0.55, sway: 0.04, side: THREE.DoubleSide });
    const solid = propMaterial(this.atmo, { grain: 0.5, gloss: 0.05 });
    const glow = propMaterial(this.atmo, { glow: true });
    this.lamps = [leaf, solid, glow];
    const green = [0, 1, 2].map((k) => coniferGeometry(41 + k, tier === 0 ? 7 : 10, tier === 0 ? 8 : 12, 0.85 + k * 0.15));
    const snowy = green.map((g) => {
      const c = g.clone(), n = c.attributes.normal, col = c.attributes.color as THREE.BufferAttribute;
      for (let i = 0; i < col.count; i++) {
        // snow lies on the outer boughs; needles stay dark toward the trunk and underneath
        const k = 0.12 + smoothstep(0.5, 0.8, n.getY(i)) * smoothstep(0.012, 0.05, col.getY(i)) * 0.66;
        if (k > 0) col.setXYZ(i, lerp(col.getX(i), 0.78, k), lerp(col.getY(i), 0.83, k), lerp(col.getZ(i), 0.9, k));
      }
      return c;
    });
    const v = new THREE.Vector3();
    this.order.forEach((leg, li) => {
      const t = new Track(leg.z0, LEG_LEN + 500, leg.alt, h);
      this.tracks.push(t);
      const g = new THREE.Group();
      const r = rng(100 + li * 7 + leg.alt);
      const kind = leg === LEGS.snow ? 0 : leg === LEGS.forest ? 1 : 2;
      // trees on the valley side, denser further down so the view keeps opening and closing
      const lists: Parameters<typeof instanced>[2][] = [[], [], []];
      const count = [[300, 550, 850], [750, 1300, 2000], [130, 240, 360]][kind][tier];
      for (let i = 0, k = 0; i < count * 5 && k < count; i++) {
        const s = r() * (LEG_LEN + 480);
        t.at(s, v);
        const d = [30, 17, 27][kind] + Math.pow(r(), kind === 1 ? 1.5 : 1.2) * (kind === 2 ? 30 : 300);
        const x = v.x - d, z = v.z + (r() - 0.5) * 6;
        const y = h(x, z);
        const open = Math.sin(s * 0.011 + li * 2) + Math.sin(s * 0.027) * 0.5;
        const top = v.y - y + 2.2;
        let hgt = (kind === 0 ? 5 : 11) + r() * (kind === 0 ? 7 : kind === 1 ? 14 : 8);
        if (kind === 2 && (x < shoreX(z) + 5 || open < 0.35)) continue;
        if (kind === 0 && (y > 2350 || r() < 0.4)) continue;
        // in the clearings keep the crowns below the sill
        if (open < 0.2 && hgt > top * 0.86) { if (top < 6) continue; hgt = top * (0.55 + r() * 0.3); }
        if (h(x + 2, z) - h(x - 2, z) > 7) continue;
        lists[k++ % 3].push({ x, z, y: y - 0.4, s: hgt, ry: r() * 6.28, sy: 0.95 + r() * 0.25, tint: 0.75 + r() * 0.5 });
      }
      lists.forEach((l, k) => l.length && g.add(instanced((kind === 0 ? snowy : green)[k], leaf, l)));
      // line-side furniture: masts, parapet, ballast shoulder
      const P: THREE.BufferGeometry[] = [];
      for (let s = 20; s < LEG_LEN + 480; s += 52) {
        t.at(s, v);
        P.push(tint(new THREE.BoxGeometry(0.2, 7.4, 0.24).translate(v.x - 3.1, v.y + 2.4, v.z), 0x5a5f63), tint(new THREE.BoxGeometry(3.4, 0.09, 0.09).translate(v.x - 1.5, v.y + 5.6, v.z), 0x5a5f63));
      }
      for (let s = 0; s < LEG_LEN + 470; s += 8) {
        const a = t.at(s, new THREE.Vector3()), b = t.at(s + 8.05, new THREE.Vector3());
        const len = a.distanceTo(b), m = new THREE.Matrix4().lookAt(a, b, new THREE.Vector3(0, 1, 0));
        const put = (geo: THREE.BufferGeometry, c: THREE.ColorRepresentation) => P.push(tint(geo.applyMatrix4(m).translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2), c));
        const gap = a.y - h(a.x - 4, a.z);
        const c = new THREE.Color(kind === 0 ? 0xbcc4cf : 0x6c675e).multiplyScalar(0.9 + r() * 0.2);
        // lookAt puts +z toward `a`, so -x of the segment is the valley side when travelling to -z
        put(new THREE.BoxGeometry(5.2, 0.5, len).translate(-0.6, -1.35, 0), c);
        if (gap > 2.2) {
          put(new THREE.BoxGeometry(4.6, 0.9, len).translate(-0.6, -2.0, 0), 0x8b8578);
          if (Math.round(s / 8) % 2 === 0) put(new THREE.BoxGeometry(3.4, Math.min(60, gap + 9), 2.2).translate(-0.6, -2.2 - Math.min(60, gap + 9) / 2, 0), 0x7d776b);
          for (const y of [-0.4, 0.1]) put(new THREE.BoxGeometry(0.05, 0.05, len).translate(-3.0, y, 0), 0x4b4f52);
          for (let q = -3; q <= 3; q += 2) put(new THREE.BoxGeometry(0.06, 1.2, 0.06).translate(-3.0, -0.5, q), 0x4b4f52);
        }
      }
      g.add(new THREE.Mesh(merge(P), solid));
      // hamlets: on the meadow by the lake, a few farms on the forest shelf
      if (kind === 2) {
        const S: THREE.BufferGeometry[] = [], G: THREE.BufferGeometry[] = [];
        const place = (b: { solid: THREE.BufferGeometry; glow: THREE.BufferGeometry }, x: number, z: number, ry: number) => {
          const y = Math.min(h(x, z), h(x - 4, z), h(x + 4, z)) + 0.2;
          S.push(b.solid.rotateY(ry).translate(x, y, z));
          G.push(b.glow.rotateY(ry).translate(x, y, z));
        };
        for (let i = 0; i < 15; i++) {
          const s = [330, 356, 392, 430, 455, 700, 742, 1010, 1040, 1066, 1098, 1130, 1160, 1330, 1380][i];
          t.at(s, v);
          place(chalet(60 + (i % 6)), v.x - 26 - r() * 14, v.z, -Math.PI / 2 + (r() - 0.5) * 0.7);
        }
        t.at(1084, v);
        place(church(19), v.x - 44, v.z, -Math.PI / 2 + 0.3);
        g.add(new THREE.Mesh(merge(S), solid), new THREE.Mesh(merge(G), glow));
        // sails on the lake
        const B: THREE.BufferGeometry[] = [];
        for (let i = 0; i < 7; i++) {
          const z = leg.z0 - 250 - i * 330, x = lakeCx(z) + (r() - 0.35) * 700;
          const sail = new THREE.BufferGeometry();
          sail.setAttribute('position', new THREE.Float32BufferAttribute([0, 0.8, 0, 0, 9, 0, 0.6, 1, 3.6, 0, 0.8, -0.3, -0.3, 0.9, -2.6, 0, 7.5, -0.1], 3));
          sail.computeVertexNormals();
          B.push(tint(sail.rotateY(r() * 2).translate(x, 564, z), 0xf1ece0), tint(new THREE.SphereGeometry(1, 10, 6).scale(0.8, 0.5, 3).translate(x, 564.3, z), 0xddd6c8));
        }
        g.add(new THREE.Mesh(merge(B), propMaterial(this.atmo, { side: THREE.DoubleSide, translucent: 0.8 })));
      }
      g.visible = false;
      this.groups.push(g);
      this.scene.add(g);
    });
  }

  /** panoramic window wall with table, curtain and the reflection of the lamps, painter's order */
  private buildCarriage() {
    this.cu = { ...this.atmo.uniforms, uEye: { value: new THREE.Vector3() }, uDark: { value: 0 }, uRun: { value: 0 }, uPortal: { value: -9 }, uTilt: { value: 0 }, uL: { value: new THREE.Vector3(0, 1, 0) } };
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(14, 8),
      new THREE.ShaderMaterial({
        transparent: true, depthTest: false, depthWrite: false, uniforms: this.cu,
        vertexShader: `varying vec3 vP; void main(){ vP = (modelMatrix * vec4(position, 1.0)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0); }`,
        fragmentShader: /* glsl */ `
          ${SKY_GLSL}
          uniform vec3 uEye, uL; uniform float uDark, uRun, uPortal, uTilt;
          varying vec3 vP;
          float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
          float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(h21(i), h21(i+vec2(1,0)), f.x), mix(h21(i+vec2(0,1)), h21(i+vec2(1,1)), f.x), f.y); }
          const float PITCH = 2.15;
          float box(vec2 p, vec2 b, float r){ vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
          float cell(float x){ return PITCH * floor(x / PITCH + 0.5); }
          void main(){
            vec2 p = vP.xy; vec3 rd = normalize(vP - uEye);
            float aa = fwidth(p.x) * 0.8 + 1e-5;
            vec2 c = vec2(p.x - cell(p.x - 0.12) - 0.12, p.y - 0.02);
            float d = box(c, vec2(0.98, 0.43), 0.075);
            vec2 po = p + rd.xy / -rd.z * 0.05;
            vec2 co = vec2(po.x - cell(po.x - 0.12) - 0.12, po.y - 0.02);
            float dO = box(co, vec2(0.95, 0.40), 0.055);
            vec3 day = (uAmbientSky * 1.5 + uSkyHorizon * 0.5) * (1.0 - uDark);
            vec3 lamp = vec3(1.0, 0.66, 0.36) * (0.075 + 0.20 * uDark);
            // panelling: warm larch below, cream above, leather strap line
            float g = exp(-max(d, 0.0) * 5.0);
            vec3 wood = vec3(0.30, 0.165, 0.075) * (0.75 + 0.5 * vn(vec2(p.x * 3.0, p.y * 90.0)) * (0.6 + 0.4 * vn(vec2(p.x * 0.8, p.y * 12.0))));
            vec3 cream = vec3(0.58, 0.54, 0.46);
            vec3 pan = mix(wood, cream, smoothstep(0.505, 0.508, p.y));
            pan *= 1.0 - 0.6 * smoothstep(0.006, 0.0, abs(p.y - 0.506));
            pan *= 1.0 - 0.5 * smoothstep(0.004, 0.0, abs(abs(c.x) - PITCH * 0.5));
            vec3 col = pan * (day * (0.05 + 0.20 * g) + lamp * (0.9 + 0.6 * p.y));
            float a = 1.0;
            // chrome frame
            float fr = smoothstep(aa, -aa, d - 0.028) * smoothstep(-aa, aa, d);
            vec2 nn = normalize(vec2(dFdx(d), dFdy(d)) + 1e-6);
            col = mix(col, vec3(0.5) * (day * (0.34 - 0.25 * nn.y) + lamp * (1.2 + nn.y)), fr);
            if (d < 0.0){
              vec3 rev = vec3(0.10, 0.10, 0.10) * (day * (0.8 - 1.0 * c.y) + lamp);
              rev += vec3(0.4) * uSunColor * max(uL.y, 0.0) * 0.12 * smoothstep(-0.36, -0.43, c.y) * (1.0 - uDark);
              col = mix(col, rev, smoothstep(aa, -aa, d));
              float open = smoothstep(aa, -aa, dO);
              if (open > 0.0){
                // tunnel wall sweeping past 1.6 m outside the glass; uPortal is where its mouth is
                vec3 w = vP + rd / -rd.z * 1.6;
                float inT = smoothstep(-0.35, 0.35, (w.x - uPortal) * uTilt);
                float st = vn(vec2((w.x + uRun) * 0.22, w.y * 9.0)) * 0.6 + vn(vec2((w.x + uRun) * 0.7, w.y * 30.0)) * 0.4;
                float lx = fract((w.x + uRun) / 24.0) * 24.0;
                float tl = exp(-abs(lx - 6.0) * 0.55) * exp(-abs(w.y - 1.0) * 1.0);
                vec3 tun = vec3(0.020, 0.019, 0.018) * st + vec3(1.0, 0.55, 0.22) * (tl * 0.13 * (0.4 + st) + 1.6 * exp(-abs(lx - 6.0) * 1.1) * smoothstep(0.05, 0.02, abs(w.y - 1.25)));
                // the carriage mirrored in the dark glass
                vec2 r = vec2(po.x * 0.55 + 0.1, po.y * 0.55);
                float l2 = exp(-pow(length((r - vec2(0.33, 0.12)) * vec2(1.0, 1.15)) * 11.0, 2.0)) * 0.7 + exp(-pow(length((r - vec2(-0.42, 0.13)) * vec2(1.0, 1.15)) * 14.0, 2.0)) * 0.45;
                vec3 mir = vec3(1.0, 0.62, 0.30) * (l2 * 0.75 + 0.02) + wood * 0.10 * smoothstep(0.05, -0.2, r.y);
                float sd = max(dot(rd, uL), 0.0);
                float sm = vn(po * 3.0) * vn(po * 7.0 + 3.0);
                float ao = smoothstep(0.0, -0.03, dO);
                float veil = clamp(0.010 + 0.03 * sm * (0.3 + pow(sd, 8.0) * 3.0) + pow(sd, 30.0) * 0.06 + (1.0 - ao) * 0.3, 0.0, 1.0) * (1.0 - uDark);
                vec3 gl = day * 0.6 + uSunColor * pow(sd, 10.0) * 0.12;
                vec3 c2 = mix(gl * veil + mir * 0.05, tun + mir * 0.35, inT);
                float al = mix(veil, 1.0, inT);
                col = mix(col, c2 / max(al, 1e-3), open);
                a = mix(1.0, al, open);
              }
            }
            // wool curtain gathered between the windows
            float cx = p.x - cell(p.x - 0.12 - PITCH * 0.5) - 0.12 - PITCH * 0.5;
            float cw = 0.135 + 0.018 * sin(p.y * 5.0 + 1.0);
            float cu = smoothstep(cw + aa, cw - aa, abs(cx)) * smoothstep(-0.62, -0.60, p.y);
            if (cu > 0.0){
              float f = sin(cx * 118.0 + 0.8 * sin(p.y * 3.0)) * 0.5 + 0.5;
              vec3 cl = vec3(0.23, 0.035, 0.03) * (0.35 + 0.75 * f) * (0.93 + 0.14 * vn(p * 500.0));
              float back = smoothstep(cw * 0.35, cw, abs(cx));
              col = mix(col, cl * (day * (0.12 + 0.75 * back) + lamp * 1.3) + vec3(0.20, 0.02, 0.01) * uSunColor * back * 0.012 * (1.0 - uDark), cu);
              a = max(a, cu);
            }
            gl_FragColor = vec4(col, a);
          }`,
      }),
    );
    m.position.z = -0.72;
    m.frustumCulled = false;
    m.renderOrder = 1;
    this.inside.add(m);
    // table with a cup, below the sill
    const T: THREE.BufferGeometry[] = [
      tint(new THREE.BoxGeometry(0.62, 0.028, 0.44).translate(0.12, -0.475, -0.52), 0x6d4425),
      tint(new THREE.BoxGeometry(0.64, 0.012, 0.012).translate(0.12, -0.468, -0.295), 0xa9a49b),
      tint(new THREE.CylinderGeometry(0.036, 0.026, 0.062, 28, 1, true).translate(0.28, -0.42, -0.55), 0xe8e3d8),
      tint(new THREE.CylinderGeometry(0.034, 0.034, 0.002, 28).translate(0.28, -0.402, -0.55), 0x3a1f11),
      tint(new THREE.TorusGeometry(0.02, 0.0045, 8, 18).translate(0.33, -0.42, -0.55), 0xe8e3d8),
      tint(new THREE.CylinderGeometry(0.062, 0.05, 0.007, 32).translate(0.28, -0.455, -0.55), 0xe8e3d8),
      tint(new THREE.BoxGeometry(0.15, 0.014, 0.21).rotateY(0.3).translate(-0.06, -0.453, -0.5), 0x243a4a),
    ];
    this.table = propMaterial(this.atmo, { gloss: 0.25, sun: 0.12, side: THREE.DoubleSide });
    const tm = new THREE.Mesh(merge(T), this.table);
    tm.renderOrder = 2;
    this.inside.add(tm);
  }
  private table!: THREE.ShaderMaterial;

  private enter(i: number) {
    this.leg = i;
    this.groups.forEach((g, k) => (g.visible = k === i));
    this.s = 60;
    const l = this.order[i];
    this.atmo.setSun(l.sun[0], l.sun[1], true);
    this.clouds.uCsCover.value = l === LEGS.snow ? 0.3 : 0.42;
  }

  update(dt: number) {
    const tl = this.timeline;
    tl.update(dt);
    const T = Math.min(tl.p * 60, 59.999);
    const i = Math.min(2, Math.floor(T / 20));
    if (i !== this.leg) this.enter(i);
    const u = T - i * 20; // seconds into the leg
    const last = i === 2;
    // slow into the station at the very end; pull out gently at the start
    const target = 23 * (last ? 1 - 0.72 * smoothstep(13, 20, u) : 1) * (i === 0 ? 0.55 + 0.45 * smoothstep(0, 5, u) : 1);
    if (tl.linger && !tl.paused && this.s > LEG_LEN * 0.75) this.lingerFade += dt;
    else this.lingerFade = 0;
    this.speed += ((tl.paused ? 0 : target) - this.speed) * (1 - Math.exp(-dt * 1.6));
    this.s += this.speed * dt;
    // while lingering, slip through a short tunnel and start the stretch again
    if (this.lingerFade > 1.4) { this.s = 60; this.lingerFade = 0; this.emerge = 0; }
    this.emerge += dt;

    const t = this.tracks[i], p = t.at(this.s, new THREE.Vector3());
    const a = t.at(this.s - 14, new THREE.Vector3()), b = t.at(this.s + 14, new THREE.Vector3());
    const dir = b.clone().sub(a);
    const heading = Math.atan2(-dir.x, -dir.z); // yaw of the direction of travel
    const pitch = Math.atan2(dir.y, Math.hypot(dir.x, dir.z));
    const a2 = t.at(this.s + 30, new THREE.Vector3()), b2 = t.at(this.s + 58, new THREE.Vector3()).sub(a2);
    const bend = Math.atan2(-b2.x, -b2.z) - heading;
    this.lean += (clamp(bend * 0.35, -0.05, 0.05) - this.lean) * (1 - Math.exp(-dt));
    const run = this.s, sp = this.speed / 23;
    const joint = Math.pow(Math.max(0, Math.sin((run / 12.5) * Math.PI * 2)), 14) * 0.0035 * sp;
    const sway = Math.sin(run * 0.11) * 0.0045 * sp + Math.sin(run * 0.063 + 1) * 0.004 * sp;

    // carriage frame: -z out of the window (valley, west), +x toward the direction of travel
    const frame = new THREE.Quaternion().setFromEuler(new THREE.Euler(sway + this.lean, heading + Math.PI / 2, pitch, 'YZX'));
    const leg = this.order[i];
    this.look.update(dt);
    const portrait = this.camera.aspect < 1;
    const eye = new THREE.Vector3(Math.sin(run * 0.05) * 0.006, joint + Math.sin(run * 0.09) * 0.003, portrait ? 0.28 : 0.06);
    this.inner.position.copy(eye);
    this.inner.quaternion.setFromEuler(new THREE.Euler(-0.02, -leg.yaw * (portrait ? 0.75 : 0.62), 0, 'YXZ'));
    this.look.apply(this.inner);
    this.inner.updateMatrixWorld();
    this.camera.position.copy(p).add(new THREE.Vector3(0, 1.55, 0)).add(eye.clone().applyQuaternion(frame));
    this.camera.quaternion.copy(frame).multiply(this.inner.quaternion);
    this.camera.updateMatrixWorld();

    // tunnels: enter during the last seconds of a leg, leave during the first of the next
    const half = TUNNEL / 2;
    let portal = -99; // x where the tunnel begins (wall occupies x > portal when entering)
    let inside = 0;
    const out = i > 0 && u < half + 0.6 ? u - half : this.emerge < 1.6 ? this.emerge - 0.8 : 9;
    const into = !last && u > 20 - half - 0.6 ? u - (20 - half) : this.lingerFade > 0 ? this.lingerFade - 0.6 : -9;
    // the mouth sweeps from ahead (+x) to behind on entry; on exit daylight sweeps in the same way
    if (into > -8) { portal = -into * 22; inside = smoothstep(-0.05, 0.12, into); this.cu.uPortal.value = portal; this.portalMode = 1; }
    else if (out < 8) { portal = -out * 22; inside = 1 - smoothstep(-0.05, 0.12, out); this.cu.uPortal.value = portal; this.portalMode = -1; }
    else { this.cu.uPortal.value = 1e4; this.portalMode = 1; }
    this.cu.uTilt.value = this.portalMode;
    if (into > -0.25 && !this.horn) { this.horn = true; this.ctx.audio.sfx('whoosh', { volume: 0.6 }); if (i === 0) this.ctx.audio.sfx('train-horn', { volume: 0.35 }); }
    if (into < -1 && inside < 0.1) this.horn = false;
    this.cu.uDark.value = inside;
    this.cu.uRun.value = run;
    (this.cu.uEye.value as THREE.Vector3).copy(eye);
    (this.cu.uL.value as THREE.Vector3).copy(this.atmo.uniforms.uSunDir.value as THREE.Vector3).applyQuaternion(frame.clone().invert());
    this.table.uniforms.uLamp.value = 0.4 + inside * 1.4;
    this.table.uniforms.uSunK.value = 0.12 * (1 - inside);

    this.atmo.update(dt);
    const snow = leg === LEGS.snow ? 1 : 0;
    this.ctx.post.setLook({ exposure: lerp(0.62, 0.54, snow) + inside * 0.5, bloom: 0.2, bloomThreshold: 1.35, contrast: 1.08, saturation: 1.08, vignette: 0.36, grain: 0.028, temperature: 0.03 }, dt === 0);
    this.terrain.update(this.camera, this.ctx.post.bufferSize.h, dt);
    this.ctx.audio.setParam('speed', clamp(sp));
    this.ctx.audio.setParam('tunnel', inside);
  }
  private lingerFade = 0;
  private emerge = 9;
  private portalMode = 1;

  render() {
    const { post, renderer } = this.ctx;
    post.begin();
    renderer.render(this.scene, this.camera);
    const ac = renderer.autoClear;
    renderer.autoClear = false;
    renderer.clearDepth();
    renderer.render(this.inside, this.inner);
    renderer.autoClear = ac;
    post.end();
  }

  resize(v: Viewport) {
    for (const c of [this.camera, this.inner]) {
      c.aspect = v.aspect;
      c.fov = v.aspect < 1 ? 62 : 56;
      c.updateProjectionMatrix();
    }
  }

  debug(cmd: string, value?: unknown) {
    if (cmd === 'at') {
      this.timeline.position = Number(value) * this.timeline.duration;
      this.update(0);
      this.s = 60 + ((this.timeline.p * 60) % 20) * 23;
    }
    if (cmd === 'look') this.look.lookAt((value as any).yaw ?? 0, (value as any).pitch ?? 0, true);
  }

  dispose() {
    this.look?.dispose();
    this.terrain?.dispose();
  }
}
