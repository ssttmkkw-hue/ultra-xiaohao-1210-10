import * as THREE from 'three';
import type { LookOptions } from '@/core/look';
import type { Weather } from '@/core/types';
import { clamp, damp, lerp, rng, smoothstep } from '@/core/math';
import { SkyDome } from '@/gfx/atmosphere';
import { PlanarReflection } from '@/gfx/mirror';
import { Precipitation } from '@/gfx/precip';
import { createFigure, limb, merge, tint } from '@/gfx/figure';
import { PlaceBase, Rail } from '../../placeBase';
import { LG_GLSL, LG_SKY_EXTRA, LG_VERT, makeLagoonUniforms, type LagoonUniforms } from './common';
import { iceMaterial, makeNoise3, sculptIce } from './ice';

const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** Shoreline: water where z < shoreZ(x). */
const shoreZ = (x: number) => -3.2 + Math.sin(x * 0.11 + 0.6) * 2.6 + Math.sin(x * 0.27) * 0.8 - Math.max(0, x - 14) * 0.55;
const gn = makeNoise3(77);
function groundY(x: number, z: number) {
  const d = z - shoreZ(x);
  const slope = d > 0 ? Math.pow(Math.min(d, 60), 0.8) * 0.13 : d * 0.16;
  return slope + (gn(x * 0.35, 0, z * 0.35) - 0.5) * 0.3 * clamp(d * 0.5 + 0.3) + (gn(x * 1.7, 4, z * 1.7) - 0.5) * 0.07;
}

/**
 * 杰古沙龙冰河湖 — black mirror water, drifting ice, a glacier front and the aurora.
 * The sky (stars + ray-marched aurora) is evaluated once for the dome and once, at reduced
 * resolution, in the planar mirror, so the reflection always lines up.
 */
export default class LagoonScene extends PlaceBase {
  readonly id = 'place-is-lagoon';
  protected hFov = 80;
  protected basePitch = 0.02;
  protected maxVFov = 74;
  protected sunPeak = 30;
  protected sunAzimuthNoon = 330;

  private u!: LagoonUniforms;
  private uL = { uLDir: { value: v3(0, 1, 0) }, uLCol: { value: new THREE.Color() } };
  private mirror: PlanarReflection | null = null;
  private water!: THREE.Mesh;
  private bergs: { mesh: THREE.InstancedMesh; items: { p: THREE.Vector3; s: THREE.Vector3; ry: number; spin: number; ph: number }[] }[] = [];
  private seal!: THREE.Group;
  private sealT = 6;
  private snow!: Precipitation;
  private lamp = v3(0, 0, 0);
  private tCloud = 0;
  private forced = -1;
  private surgeT = 0;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();

  protected lookOptions(): LookOptions {
    return { yawLimit: 2.4, pitchLimit: [-0.5, 1.25], sway: 0.0025 };
  }

  protected build() {
    const tier = this.ctx.quality.tier;
    this.camera.near = 0.1;
    this.camera.far = 14000;
    this.atmo.uniforms.uMoonDir.value.set(0.62, 0.34, -0.72).normalize();
    this.atmo.tuning.fogDensity = 0.00007;
    this.atmo.setFog(0.00007, true);
    const u = (this.u = Object.assign(makeLagoonUniforms(this.atmo), this.uL) as LagoonUniforms);
    const steps = [10, 16, 26][tier];
    this.scene.add(new SkyDome(this.atmo, LG_SKY_EXTRA(steps), Object.fromEntries(Object.entries(u).filter(([k]) => !(k in this.atmo.uniforms)))));

    this.buildBackdrop(u);
    this.buildBergs(u, tier);
    this.buildShore(u, tier);
    this.buildPeople(u);

    this.mirror = new PlanarReflection(new THREE.Plane(v3(0, 1, 0), 0), [0.34, 0.45, 0.6][tier]);
    this.buildWater(u);

    this.snow = new Precipitation(this.atmo, { kind: 'snow', count: [1200, 2200, 3200][tier] });
    this.scene.add(this.snow);

    const eye = 1.62;
    const at = (x: number, z: number) => v3(x, groundY(x, z) + eye, z);
    this.rail = new Rail([at(9, 13), at(6, 8), at(3.2, 4.6), at(1.2, 2.6), at(0, 1.4)], [0, 0.5, 1], 1);
    this.rail.pace = 1.15;

    this.addHotspot('ice', v3(-6.5, 1.3, -21));
    this.addHotspot('aurora', v3(-900, 1500, -2600));
    this.addHotspot('guide', v3(5.2, groundY(5.2, -0.6) + 1.95, -0.6));
    this.addHotspot('cocoa', v3(6.5, groundY(6.5, 0.6) + 0.7, 0.6));
    this.addHotspot('wait', v3(-3.0, groundY(-3.0, -1.3) + 0.8, -1.3));
    this.addHotspot('seal', v3(-27, 0.5, -16), { hidden: true });
  }

  /* ───────── world ───────── */

  private buildBackdrop(u: LagoonUniforms) {
    const n = makeNoise3(5);
    const ridged = (x: number, z: number) => {
      let a = 0, amp = 0.55, f = 1, prev = 1;
      for (let i = 0; i < 6; i++) {
        let v = 1 - Math.abs(n(x * f, i * 7.3, z * f) * 2 - 1);
        v *= v;
        a += v * amp * prev;
        prev = clamp(v * 1.4);
        amp *= 0.5;
        f *= 2.05;
      }
      return a;
    };
    const cols = 420, rows = 46;
    const pos: number[] = [], idx: number[] = [], gl: number[] = [];
    for (let j = 0; j <= rows; j++) {
      const r = lerp(1500, 8200, Math.pow(j / rows, 1.25));
      for (let i = 0; i <= cols; i++) {
        // covers 300°, centred on -z
        const a = (i / cols - 0.5) * 5.3;
        const x = Math.sin(a) * r, z = -Math.cos(a) * r;
        // glacier tongue comes down a little right of centre
        const g = Math.exp(-Math.pow((a - 0.1) / 0.36, 2));
        const mt = ridged(x / 2600 + 3, z / 2600) * 1250 * smoothstep(1900, 4300, r) * (0.55 + 0.45 * n(a * 1.3 + 9, 1, 2)) * smoothstep(2.62, 1.5, Math.abs(a));
        const ice = 38 * smoothstep(1500, 1560, r) + Math.pow(smoothstep(1550, 8000, r), 1.15) * 620 + (n(x / 160, 3, z / 90) - 0.5) * 34;
        const low = 6 + 40 * n(x / 700, 2, z / 700) * smoothstep(1500, 2300, r);
        const base = lerp(low + mt, Math.max(ice, (low + mt) * 0.55 * smoothstep(3800, 6000, r)), clamp(g * 1.5 - 0.15));
        pos.push(x, j === 0 ? -3 : base, z);
        gl.push(clamp(g * 1.7 - 0.25) * (j === 0 ? 1 : clamp(1.25 - (mt - ice) / 260)));
      }
    }
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < cols; i++) {
        const a = j * (cols + 1) + i, b = a + 1, c = a + cols + 1, d = c + 1;
        idx.push(a, b, c, b, d, c);
      }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('aIce', new THREE.Float32BufferAttribute(gl, 1));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const mat = new THREE.ShaderMaterial({
      uniforms: u,
      side: THREE.DoubleSide,
      vertexShader: LG_VERT.replace('varying vec3 vWorld;', 'attribute float aIce; varying float vIce; varying vec3 vWorld;').replace('void main(){', 'void main(){ vIce = aIce;'),
      fragmentShader: /* glsl */ `
        ${LG_GLSL}
        varying vec3 vWorld; varying vec3 vNormal; varying float vIce;
        uniform vec3 uLDir, uLCol;
        void main(){
          vec3 rd = normalize(vWorld - cameraPosition); float dist = length(vWorld - cameraPosition);
          vec3 n = normalize(vNormal); if (n.y < 0.0) n = -n;
          float a = lgFbm(vWorld.xz * 0.006), b = lgFbm(vWorld.xz * 0.03 + 9.0);
          n = normalize(n + vec3(a - 0.47, 0.0, b - 0.47) * 0.9);
          float slope = 1.0 - n.y;
          float snow = smoothstep(0.55, 0.3, slope + (b - 0.47) * 0.5) * smoothstep(20.0, 210.0, vWorld.y + (a - 0.5) * 260.0);
          vec3 rock = mix(vec3(0.035, 0.036, 0.042), vec3(0.10, 0.095, 0.09), b);
          vec3 col = mix(rock, vec3(0.80, 0.86, 0.94), snow);
          // glacier: crevasses across the flow, blue in the cracks
          float cr = lgFbm(vec2(vWorld.x * 0.012, length(vWorld.xz) * 0.045));
          float crack = smoothstep(0.50, 0.40, cr);
          vec3 ice = mix(vec3(0.62, 0.76, 0.86), vec3(0.10, 0.30, 0.44), crack * 0.85);
          ice = mix(ice, vec3(0.08, 0.09, 0.10), smoothstep(0.62, 0.72, lgFbm(vec2(atan(vWorld.x, -vWorld.z) * 34.0, length(vWorld.xz) * 0.0005))) * 0.6);
          col = mix(col, ice, vIce);
          vec3 lit = lgAmbient(n, vWorld) + uLCol * max(dot(n, uLDir), 0.0);
          col *= lit;
          col = lgFog(col, cameraPosition, rd, dist);
          gl_FragColor = vec4(col, 1.0);
        }`,
    });
    this.scene.add(new THREE.Mesh(geo, mat));
  }

  private buildBergs(u: LagoonUniforms, tier: number) {
    const mat = iceMaterial(u);
    const r = rng(4021);
    const detail = [9, 14, 20][tier];
    const shapes = 6;
    const per = [6, 9, 12][tier];
    const placed: { x: number; z: number; r: number }[] = [];
    // composed foreground / mid-ground bergs first, scatter after
    const hero: [number, number, number, number][] = [
      [-9, -24, 3.0, 0.75], [13, -34, 4.6, 0.35], [-25, -46, 6.0, 0.55], [30, -62, 7.2, 0.8], [3, -70, 5.0, 0.2], [-27, -14, 1.7, 0.6],
    ];
    for (let k = 0; k < shapes; k++) {
      const geo = sculptIce(k + 3, detail);
      const items: (typeof this.bergs)[0]['items'] = [];
      const tints = new Float32Array(per);
      const mesh = new THREE.InstancedMesh(geo, mat, per);
      for (let i = 0; i < per; i++) {
        let x = 0, z = 0, s = 1, tn = r();
        if (i === 0) [x, z, s, tn] = hero[k];
        else
          for (let tries = 0; tries < 30; tries++) {
            const d = 30 + Math.pow(r(), 1.6) * 640;
            const a = (r() - 0.5) * 2.5;
            x = Math.sin(a) * d;
            z = -Math.cos(a) * d;
            s = (0.7 + Math.pow(r(), 2.2) * 6.5) * (0.6 + d / 400);
            if (z < shoreZ(x) - s * 1.8 && !(Math.abs(a) < 0.07 && d < 130) && placed.every((o) => Math.hypot(o.x - x, o.z - z) > (o.r + s) * 1.7)) break;
          }
        placed.push({ x, z, r: s });
        tints[i] = tn;
        items.push({ p: v3(x, -s * 0.12, z), s: v3(s, s * (0.75 + r() * 0.35), s), ry: r() * 6.28, spin: (r() - 0.5) * 0.004, ph: r() * 6.28 });
      }
      geo.setAttribute('aTint', new THREE.InstancedBufferAttribute(tints, 1));
      mesh.frustumCulled = false;
      this.scene.add(mesh);
      this.bergs.push({ mesh, items });
    }
  }

  private buildShore(u: LagoonUniforms, tier: number) {
    // ground patch, denser near the viewer
    const N = 150;
    const geo = new THREE.PlaneGeometry(1, 1, N, N).rotateX(-Math.PI / 2);
    const p = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const a = p.getX(i) * 2, b = p.getZ(i) * 2;
      const x = Math.sign(a) * Math.pow(Math.abs(a), 1.9) * 220;
      const z = Math.sign(b) * Math.pow(Math.abs(b), 1.9) * 160;
      p.setXYZ(i, x, groundY(x, z), z);
    }
    geo.computeVertexNormals();
    const ground = new THREE.Mesh(
      geo,
      new THREE.ShaderMaterial({
        uniforms: u,
        vertexShader: LG_VERT,
        fragmentShader: /* glsl */ `
          ${LG_GLSL}
          varying vec3 vWorld; varying vec3 vNormal;
          uniform vec3 uLDir, uLCol;
          float peb(vec2 p, out vec2 g){ // rounded pebbles from cellular noise
            vec2 ip = floor(p), f = fract(p); float d = 9.0; vec2 bg = vec2(0.0); float id = 0.0;
            for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++){
              vec2 o = vec2(float(i), float(j)); vec2 h = hash22(ip + o);
              vec2 q = o + 0.15 + h * 0.7 - f; float r = dot(q, q);
              if (r < d){ d = r; bg = q; id = h.x; }
            }
            g = bg; return id;
          }
          void main(){
            vec3 rd = normalize(vWorld - cameraPosition); float dist = length(vWorld - cameraPosition);
            vec3 n = normalize(vNormal);
            vec2 g1, g2;
            float near = clamp(1.0 - dist / 22.0, 0.0, 1.0);
            float id1 = peb(vWorld.xz * 9.0, g1), id2 = peb(vWorld.xz * 24.0 + 7.0, g2);
            n = normalize(n - vec3(g1.x, 0.0, g1.y) * 1.1 * near - vec3(g2.x, 0.0, g2.y) * 0.7 * near);
            float dk = smoothstep(0.05, 0.42, dot(g1, g1));
            vec3 alb = mix(vec3(0.030, 0.031, 0.035), vec3(0.085, 0.085, 0.09), mix(0.3, id1 * 0.7 + id2 * 0.3, near)) * (1.0 - dk * 0.65 * near);
            float hgt = vWorld.y;
            float wet = smoothstep(0.34, 0.02, hgt + (lgN2(vWorld.xz * 0.7) - 0.5) * 0.2);
            // old snow and frost gather in the hollows
            float sn = smoothstep(0.56, 0.68, lgFbm(vWorld.xz * 0.23 + 3.0) + hgt * 0.035) * (1.0 - wet);
            sn *= 0.65 + 0.35 * smoothstep(0.3, 0.7, lgN2(vWorld.xz * 7.0));
            alb = mix(alb * (1.0 - wet * 0.45), vec3(0.70, 0.77, 0.86), sn * 0.85);
            float frost = smoothstep(0.86, 1.0, lgN2(vWorld.xz * 31.0)) * (1.0 - wet) * near;
            alb += frost * 0.10;
            vec3 col = alb * (lgAmbient(n, vWorld) + uLCol * max(dot(n, uLDir), 0.0));
            vec3 r = reflect(rd, normalize(mix(n, vec3(0.0, 1.0, 0.0), 0.45)));
            float fr = 0.03 + 0.5 * pow(1.0 - max(dot(n, -rd), 0.0), 5.0);
            col += lgSkyEnv(r) * fr * (0.12 + wet * 0.95) * (1.0 - sn);
            col = lgFog(col, cameraPosition, rd, dist);
            gl_FragColor = vec4(col, 1.0);
          }`,
      }),
    );
    this.scene.add(ground);

    // loose stones
    const r = rng(99);
    const count = [160, 320, 520][tier];
    const stone = sculptIce(41, 3, 3, 0.18);
    stone.scale(1, 0.62, 1);
    const mats = new THREE.InstancedMesh(stone, this.solidMaterial(u, new THREE.Color(0.055, 0.056, 0.062), 0.25), count);
    for (let i = 0; i < count; i++) {
      const x = (r() - 0.5) * 34, z = shoreZ(x) - 0.8 + Math.pow(r(), 1.7) * 14;
      const s = 0.03 + Math.pow(r(), 4) * 0.24;
      this.q.setFromEuler(new THREE.Euler(r() * 0.5, r() * 6.28, r() * 0.5));
      this.m.compose(v3(x, groundY(x, z) + s * 0.15, z), this.q, v3(s, s, s));
      mats.setMatrixAt(i, this.m);
    }
    mats.frustumCulled = false;
    this.scene.add(mats);

    // stranded clear ice — the "diamonds"
    const cc = [46, 80, 120][tier];
    for (let k = 0; k < 3; k++) {
      const geo = sculptIce(60 + k, [4, 6, 8][tier], 11, 0.3);
      const nK = Math.ceil(cc / 3);
      const tints = new Float32Array(nK);
      const mesh = new THREE.InstancedMesh(geo, this.clearIceMaterial(u), nK);
      for (let i = 0; i < nK; i++) {
        let x = (r() - 0.5) * 22, z = shoreZ(x) - 0.5 + Math.pow(r(), 1.8) * 5;
        let s = 0.06 + Math.pow(r(), 3.2) * 0.42;
        if (k === 0 && i < 3) {
          [x, z, s] = [[-1.5, -1.6, 0.36], [1.3, -2.4, 0.44], [-3.2, -1.9, 0.25]][i] as [number, number, number];
          z = Math.max(z, shoreZ(x) - 0.55);
        }
        if (Math.hypot(x - 5.2, z + 0.6) < 1.4 || Math.hypot(x, z - 1.4) < 1.3) s *= 0.2;
        tints[i] = r();
        this.q.setFromEuler(new THREE.Euler(r() * 0.9, r() * 6.28, r() * 0.9));
        this.m.compose(v3(x, groundY(x, z) + s * 0.3, z), this.q, v3(s, s * (0.7 + r() * 0.6), s));
        mesh.setMatrixAt(i, this.m);
      }
      geo.setAttribute('aTint', new THREE.InstancedBufferAttribute(tints, 1));
      mesh.frustumCulled = false;
      this.scene.add(mesh);
    }
  }

  private clearIceMaterial(u: LagoonUniforms) {
    const m = iceMaterial(u);
    m.fragmentShader = /* glsl */ `
      ${LG_GLSL}
      varying vec3 vWorld; varying vec3 vNormal; varying float vTint;
      uniform vec3 uLDir, uLCol;
      void main(){
        vec3 rd = normalize(vWorld - cameraPosition); float dist = length(vWorld - cameraPosition);
        vec3 n = normalize(vNormal);
        vec3 bn = vec3(lgN3(vWorld * 9.0), lgN3(vWorld * 9.0 + 11.0), lgN3(vWorld * 9.0 + 23.0)) - 0.5;
        n = normalize(n + bn * 0.55);
        float nv = max(dot(n, -rd), 0.0);
        // fake refraction: look through toward the bent direction, darker in the thick middle
        vec3 t = refract(rd, n, 0.76);
        vec3 inside = t.y > 0.0 ? lgSkyEnv(t) : lgSkyEnv(vec3(t.x, -t.y * 0.6, t.z)) * 0.35 + vec3(0.006, 0.008, 0.010);
        float bub = lgN3(vWorld * 34.0 + vTint * 9.0);
        inside = mix(inside, lgAmbient(vec3(0.0, 1.0, 0.0), vWorld) * vec3(0.42, 0.62, 0.72), 0.22 + 0.4 * smoothstep(0.55, 0.95, bub));
        inside *= mix(vec3(0.55, 0.85, 1.0), vec3(1.0), vTint * 0.7);
        float fr = 0.05 + 0.95 * pow(1.0 - nv, 4.0);
        vec3 col = mix(inside, lgSkyEnv(reflect(rd, n)), fr * 0.8);
        vec3 h = normalize(uLDir - rd);
        col += uLCol * lgGGX(n, h, 0.2) * 0.12;
        col += lgSkyEnv(uAurDir) * pow(max(dot(reflect(rd, n), uAurDir), 0.0), 24.0) * 1.3;
        // lit fracture edges
        float edge = smoothstep(0.35, 0.05, nv);
        col += (lgAmbient(n, vWorld) * 0.55 + uLCol * 0.18) * edge;
        col = lgFog(col, cameraPosition, rd, dist);
        gl_FragColor = vec4(col, 1.0);
      }`;
    return m;
  }

  private solidMaterial(u: LagoonUniforms, color: THREE.Color | null, gloss = 0.1) {
    return new THREE.ShaderMaterial({
      uniforms: { ...u, uBase: { value: color ?? new THREE.Color(1, 1, 1) }, uGloss: { value: gloss } },
      vertexColors: !color,
      vertexShader: /* glsl */ `
        varying vec3 vWorld; varying vec3 vNormal; varying vec3 vC;
        void main(){
          mat4 m = modelMatrix;
          #ifdef USE_INSTANCING
            m = m * instanceMatrix;
          #endif
          #ifdef USE_COLOR
            vC = color;
          #else
            vC = vec3(1.0);
          #endif
          vec4 wp = m * vec4(position, 1.0); vWorld = wp.xyz; vNormal = normalize(mat3(m) * normal);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }`,
      fragmentShader: /* glsl */ `
        ${LG_GLSL}
        varying vec3 vWorld; varying vec3 vNormal; varying vec3 vC;
        uniform vec3 uLDir, uLCol, uBase; uniform float uGloss;
        void main(){
          vec3 rd = normalize(vWorld - cameraPosition); float dist = length(vWorld - cameraPosition);
          vec3 n = normalize(vNormal); if (dot(n, rd) > 0.0) n = -n;
          vec3 col = vC * uBase * (lgAmbient(n, vWorld) + uLCol * max(dot(n, uLDir), 0.0));
          float fr = pow(1.0 - max(dot(n, -rd), 0.0), 4.0);
          col += lgSkyEnv(reflect(rd, n)) * fr * uGloss;
          col = lgFog(col, cameraPosition, rd, dist);
          gl_FragColor = vec4(col, 1.0);
        }`,
    });
  }

  private buildPeople(u: LagoonUniforms) {
    const mat = this.solidMaterial(u, null, 0.12);
    const parts: THREE.BufferGeometry[] = [];
    const place = (g: THREE.BufferGeometry, x: number, z: number, ry = 0) => parts.push(g.rotateY(ry).translate(x, groundY(x, z), z));
    // the night guide beside his tripod, facing the water
    place(createFigure('stand', { coat: 0x7a2f22, trousers: 0x20242c, head: 0x9c7a66, hat: 0x2b3140, bulk: 1, hood: true }), 5.2, -0.6, 0.25);
    const tri = [
      limb([0, 1.32, 0], [0.42, 0, 0.12], 0.016, 0.014, 0x1b1c1f, 6),
      limb([0, 1.32, 0], [-0.34, 0, 0.28], 0.016, 0.014, 0x1b1c1f, 6),
      limb([0, 1.32, 0], [-0.06, 0, -0.44], 0.016, 0.014, 0x1b1c1f, 6),
      tint(new THREE.BoxGeometry(0.15, 0.11, 0.08).rotateX(0.5).translate(0, 1.4, 0), 0x121316),
      tint(new THREE.CylinderGeometry(0.043, 0.05, 0.13, 14).rotateX(0.5 - Math.PI / 2).translate(0, 1.45, -0.09), 0x0c0d0f),
    ];
    place(merge(tri), 4.35, -1.3);
    // stool with thermos and cup
    place(
      merge([
        tint(new THREE.CylinderGeometry(0.17, 0.17, 0.03, 18).translate(0, 0.42, 0), 0x3a2b1e),
        limb([0.1, 0.42, 0.1], [0.16, 0, 0.16], 0.012, 0.012, 0x22252a, 5),
        limb([-0.1, 0.42, 0.1], [-0.16, 0, 0.16], 0.012, 0.012, 0x22252a, 5),
        limb([0, 0.42, -0.13], [0, 0, -0.2], 0.012, 0.012, 0x22252a, 5),
        tint(new THREE.CylinderGeometry(0.042, 0.042, 0.24, 16).translate(-0.04, 0.55, 0), 0x3f5a63),
        tint(new THREE.CylinderGeometry(0.032, 0.036, 0.06, 16).translate(-0.04, 0.7, 0), 0xa9b2b8),
        tint(new THREE.CylinderGeometry(0.035, 0.03, 0.06, 14).translate(0.08, 0.465, 0.03), 0xa9b2b8),
      ]),
      6.5, 0.6,
    );
    // empty folding chair at the waterline
    place(
      merge([
        tint(new THREE.BoxGeometry(0.46, 0.025, 0.42).translate(0, 0.42, 0), 0x8c7d64),
        tint(new THREE.BoxGeometry(0.46, 0.42, 0.025).rotateX(0.22).translate(0, 0.68, 0.25), 0x8c7d64),
        limb([0.22, 0.95, 0.3], [0.22, 0, -0.2], 0.012, 0.012, 0x8d979c, 5), limb([-0.22, 0.95, 0.3], [-0.22, 0, -0.2], 0.012, 0.012, 0x8d979c, 5),
        limb([0.22, 0.42, -0.2], [0.22, 0, 0.24], 0.012, 0.012, 0x8d979c, 5), limb([-0.22, 0.42, -0.2], [-0.22, 0, 0.24], 0.012, 0.012, 0x8d979c, 5),
      ]),
      -3.0, -1.3, 0.35,
    );
    this.scene.add(new THREE.Mesh(merge(parts), mat));
    this.lamp.set(5.13, groundY(5.2, -0.6) + 1.7, -0.78);
    u.uLamp.value.set(this.lamp.x, this.lamp.y, this.lamp.z, 5);

    // seal
    const g = merge([
      tint(new THREE.SphereGeometry(0.19, 20, 14).scale(0.95, 1.0, 1.12), 0x2b2d31),
      tint(new THREE.SphereGeometry(0.1, 14, 10).scale(1, 0.8, 1).translate(0, -0.03, 0.18), 0x3a3b3f),
      tint(new THREE.SphereGeometry(0.03, 8, 8).translate(0.09, 0.05, 0.155), 0x020203),
      tint(new THREE.SphereGeometry(0.03, 8, 8).translate(-0.09, 0.05, 0.155), 0x020203),
      tint(new THREE.SphereGeometry(0.25, 18, 10).scale(1, 0.8, 1.2).translate(0, -0.27, -0.12), 0x2b2d31),
    ]);
    this.seal = new THREE.Group();
    this.seal.add(new THREE.Mesh(g, this.solidMaterial(u, null, 0.8)));
    this.seal.position.set(-27, -1, -9.5);
    this.seal.position.z = Math.min(-16, shoreZ(-27) - 8);
    this.seal.rotation.y = Math.atan2(27, 14);
    this.scene.add(this.seal);
  }

  private buildWater(u: LagoonUniforms) {
    const geo = new THREE.PlaneGeometry(1, 1, 1, 1).rotateX(-Math.PI / 2).scale(16000, 1, 16000);
    this.water = new THREE.Mesh(
      geo,
      new THREE.ShaderMaterial({
        uniforms: { ...u, tRefl: { value: this.mirror!.target.texture }, uReflMat: { value: this.mirror!.matrix }, uRing: { value: new THREE.Vector4(-27, -16, -10, 0) } },
        vertexShader: LG_VERT,
        transparent: true,
        depthWrite: false,
        fragmentShader: /* glsl */ `
          ${LG_GLSL}
          varying vec3 vWorld; varying vec3 vNormal;
          uniform sampler2D tRefl; uniform mat4 uReflMat; uniform vec3 uLDir, uLCol; uniform vec4 uRing;
          vec2 rip(vec2 p, float t){
            float e = 0.35;
            float a = lgN2(p + vec2(t, t * 0.4)), b = lgN2(p + vec2(e + t, t * 0.4)), c = lgN2(p + vec2(t, e + t * 0.4));
            return vec2(b - a, c - a) / e;
          }
          void main(){
            vec3 V = vWorld - cameraPosition; float dist = length(V); vec3 rd = V / dist;
            float fade = 1.0 / (1.0 + dist * 0.02);
            vec2 g = rip(vWorld.xz * vec2(0.55, 0.9), uTime * 0.10) * 0.016
                   + rip(vWorld.xz * vec2(2.3, 3.4) + 17.0, uTime * 0.23) * 0.010 * fade;
            // calm patches
            g *= 0.35 + 1.1 * smoothstep(0.3, 0.7, lgN2(vWorld.xz * 0.025 + uTime * 0.01));
            float rr = distance(vWorld.xz, uRing.xy); float age = uTime - uRing.z;
            float ring = sin(rr * 5.0 - age * 6.0) * exp(-abs(rr - age * 1.2) * 1.1) * exp(-age * 0.35) * step(0.0, age);
            g += normalize(vWorld.xz - uRing.xy + 1e-4) * ring * 0.05;
            vec3 n = normalize(vec3(-g.x, 1.0, -g.y));
            vec4 pr = uReflMat * vec4(vWorld, 1.0);
            vec2 uv = pr.xy / pr.w;
            // ripples stretch reflections vertically far more than sideways
            uv += vec2(g.x * 0.35, g.y * 1.1) * vec2(1.0, 1.0) * (0.35 + 0.65 * (1.0 - fade));
            vec3 refl = textureLod(tRefl, uv, 0.6).rgb;
            float nv = max(dot(n, -rd), 0.0);
            float fr = 0.03 + 0.97 * pow(1.0 - nv, 4.4);
            fr = clamp(fr * 1.05 + 0.10, 0.0, 0.97);
            vec3 deep = (lgAmbient(vec3(0.0, 1.0, 0.0), vWorld) + uLCol * 0.25 * max(uLDir.y, 0.0)) * vec3(0.020, 0.075, 0.085);
            vec3 col = mix(deep, refl, fr);
            vec3 h = normalize(uLDir - rd);
            col += uLCol * pow(max(dot(n, h), 0.0), 900.0) * 3.0;
            col = lgFog(col, cameraPosition, rd, dist);
            // clear shallows at the very edge
            float a = mix(0.72, 1.0, smoothstep(2.0, 9.0, dist * abs(rd.y) + dist * 0.2));
            gl_FragColor = vec4(col, a);
          }`,
      }),
    );
    this.water.renderOrder = 5;
    this.scene.add(this.water);
  }

  /* ───────── state ───────── */

  protected onWeather(w: Weather, immediate: boolean) {
    this.atmo.setOvercast(w === 'snow' ? 0.75 : w === 'cloudy' ? 0.55 : 0, immediate);
    this.atmo.setFog(w === 'snow' ? 0.0006 : w === 'cloudy' ? 0.00012 : 0.00007, immediate);
    this.tCloud = w === 'snow' ? 0.85 : w === 'cloudy' ? 0.58 : 0.05;
    this.snow.intensity = w === 'snow' ? 0.9 : 0;
    if (immediate) this.u.uCloud.value.x = this.tCloud;
  }

  protected onTime(_h: number, immediate: boolean) {
    const n = this.night;
    this.ctx.post.setLook(
      { exposure: lerp(0.66, 1.3, n), bloom: lerp(0.18, 0.34, n), bloomThreshold: lerp(1.2, 0.75, n), contrast: 1.07, saturation: 1.06, vignette: 0.36, grain: 0.03, temperature: -0.05 },
      immediate,
    );
  }

  /** the display builds toward midnight, so waiting pays off */
  private activity() {
    if (this.forced >= 0) return this.forced;
    let h = this.tod;
    if (h < 12) h += 24;
    return 0.3 + 0.62 * smoothstep(21.8, 23.3, h) * (1 - 0.6 * smoothstep(25.5, 28, h));
  }

  protected tick(dt: number, time: number) {
    const u = this.u;
    const n = this.night;
    this.onTime(this.tod, false);
    u.uTime.value = time;
    const act = (u.uAurAct.value = damp(u.uAurAct.value, this.activity(), 0.5, dt || 10));
    this.surgeT += dt;
    const sg = Math.pow(Math.max(0, Math.sin(this.surgeT * 0.17)), 6) * act;
    u.uAurSurge.value.set(Math.sin(this.surgeT * 0.06) * 4, sg);
    u.uAurTime.value += dt * (0.8 + act * 1.8 + sg * 2);
    const w = this.weather === 'snow' ? 0.35 : 1;
    u.uAurGain.value = damp(u.uAurGain.value, Math.pow(n, 1.5) * w, 1, dt || 10);
    u.uAurCol.value.setRGB(0.05, 0.34, 0.16).multiplyScalar(u.uAurGain.value * (0.12 + 0.5 * act + 0.4 * sg));
    u.uCloud.value.x = damp(u.uCloud.value.x, this.tCloud, 0.6, dt);
    u.uCloud.value.z += dt * 0.004;
    u.uMist.value.set(0.0035, 0.35, 1);
    u.uMoonCol.value.setRGB(0.42, 0.55, 0.9).multiplyScalar(0.5 * n);
    this.uL.uLDir.value.copy(this.atmo.lightDir);
    this.uL.uLCol.value.copy(this.atmo.lightColor).multiplyScalar(this.atmo.elevation > -3 ? 1 : 0.85);
    u.uLampCol.value.setRGB(1.0, 0.07, 0.03).multiplyScalar(0.9 * n * (0.92 + 0.08 * Math.sin(time * 1.7)));
    this.snow.update(dt);

    for (const b of this.bergs) {
      b.items.forEach((o, i) => {
        this.q.setFromEuler(new THREE.Euler(Math.sin(time * 0.21 + o.ph) * 0.008, o.ry + time * o.spin, Math.cos(time * 0.17 + o.ph) * 0.008));
        this.m.compose(o.p.clone().setY(o.p.y + Math.sin(time * 0.3 + o.ph) * 0.025), this.q, o.s);
        b.mesh.setMatrixAt(i, this.m);
      });
      b.mesh.instanceMatrix.needsUpdate = true;
    }

    // the seal surfaces for ~9 s every ~24 s
    const phase = (time + 14) % 24;
    const up = smoothstep(0, 1.4, phase) * (1 - smoothstep(8.5, 10, phase));
    if (phase < this.sealT) (this.water.material as THREE.ShaderMaterial).uniforms.uRing.value.set(this.seal.position.x, this.seal.position.z, time, 0);
    this.sealT = phase;
    this.seal.position.y = lerp(-0.75, 0.02, up) + Math.sin(time * 1.1) * 0.015;
    this.seal.visible = up > 0.01;
  }

  render() {
    const { renderer, post } = this.ctx;
    if (this.mirror) {
      const b = post.bufferSize;
      this.mirror.setSize(b.w, b.h);
      this.mirror.render(renderer, this.scene, this.camera, [this.water, this.snow]);
    }
    post.render(this.scene, this.camera);
  }

  debug(cmd: string, value?: unknown) {
    const rail = this.rail as any;
    if (cmd === 'stop') rail.progress = rail.target = rail.stops[clamp(Number(value) | 0, 0, rail.stops.length - 1)];
    if (cmd === 'look') this.look.lookAt((value as any).yaw ?? 0, (value as any).pitch ?? 0, true);
    if (cmd === 'aurora') this.forced = Number(value);
  }

  dispose() {
    this.mirror?.dispose();
    super.dispose();
  }
}
