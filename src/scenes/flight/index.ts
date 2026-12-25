import * as THREE from 'three';
import type { GameScene, SceneContext, SceneParams, Viewport } from '@/core/types';
import { Atmosphere, SkyDome } from '@/gfx/atmosphere';
import { CloudLayer } from '@/gfx/clouds';
import { LookController } from '@/core/look';
import { clamp, lerp, smoothstep } from '@/core/math';
import { Terrain, type TerrainProfile } from '@/gfx/terrain/terrain';
import { ISLES, LAGOON, PLAIN } from '@/gfx/terrain/profiles';
import { VALLEY } from '@/gfx/terrain/valley';
import { AURORA_GLSL } from './aurora';
import { SKY_GLSL } from '@/gfx/atmosphere';
import { Ride } from '../ride';
import { Cabin, createWing } from './cabin';

interface Arrival {
  profile: TerrainProfile;
  snowy?: boolean;
  /** position over the terrain at the end of the descent, heading (deg, aircraft forward) */
  end: [number, number, number];
  heading: number;
  alt: [number, number];
  /** sun elevation: take-off, cruise start, cruise end, landing */
  sun: [number, number, number, number];
  az: number;
  line: string;
}
const ARRIVALS: Record<string, Arrival> = {
  switzerland: { profile: VALLEY, end: [900, 0, -2600], heading: 88, alt: [2700, 1500], sun: [9, 20, 11, 17], az: -48, line: '云层下面，是阿尔卑斯的湖与雪线' },
  kyoto: { profile: ISLES, end: [3600, 0, 1200], heading: 70, alt: [1900, 700], sun: [20, 12, 3, 6], az: -36, line: '海面上散落着岛屿，陆地就在前面' },
  paris: { profile: PLAIN, end: [3600, 0, 1200], heading: 70, alt: [2100, 620], sun: [24, 17, 9, 12], az: -36, line: '田野像拼布一样铺开，一条河在里面慢慢拐弯' },
  venice: { profile: LAGOON, end: [3600, 0, 1200], heading: 70, alt: [1900, 520], sun: [6, 13, 20, 27], az: -36, line: '陆地碎成了小岛，中间全是水' },
  iceland: { profile: ISLES, snowy: true, end: [3600, 0, 1200], heading: 70, alt: [1900, 800], sun: [12, 5, -3, -9], az: -36, line: '最后一点天光沉进北大西洋' },
};

/** Window seat: misty take-off, through the overcast, golden hour over a sea of cloud, descent. */
export default class Flight implements GameScene {
  readonly id = 'flight';
  readonly camera = new THREE.PerspectiveCamera(55, 1, 1.2, 90000);
  timeline!: Ride;
  private inner = new THREE.PerspectiveCamera(55, 1, 0.02, 30);
  private scene = new THREE.Scene();
  private atmo = new Atmosphere();
  private ctx!: SceneContext;
  private look!: LookController;
  private clouds!: CloudLayer;
  private terrain!: Terrain;
  private cabin!: Cabin;
  private wing!: ReturnType<typeof createWing>;
  private runway!: THREE.Mesh;
  private body = new THREE.Object3D();
  private a!: Arrival;
  private aurora = { uAurora: { value: 0 } };
  private stage = -1;
  private dist = 0;
  private chimed = 0;

  init(ctx: SceneContext, params: SceneParams) {
    this.ctx = ctx;
    const to = (params.to ?? {}) as { id?: string; country?: string; name?: string };
    const from = (params.from ?? {}) as { name?: string };
    this.a = ARRIVALS[to.id ?? ''] ?? ARRIVALS.switzerland;
    this.timeline = new Ride(ctx, 62, [
      { at: 1, title: '起飞', subtitle: from.name ? `再见，${from.name}` : '跑道灯一盏盏退到身后' },
      { at: 13, title: '穿过云层', subtitle: '有几秒钟，世界只剩下白色' },
      { at: 21, title: '云海之上', subtitle: '万米高空，窗外零下五十度' },
      { at: 45, title: '开始下降', subtitle: this.a.line },
    ], [[21 / 62, 41 / 62]], Number(params.rideLength ?? 1));
    this.scene.add(new SkyDome(this.atmo, AURORA_GLSL, this.aurora));
    ctx.post.enableDepthTexture(true);
    this.clouds = new CloudLayer(ctx.renderer, ctx.post, this.atmo, ctx.quality.tier);
    this.terrain = new Terrain(ctx.renderer, this.atmo, this.a.profile, { tier: ctx.quality.tier, center: [this.a.end[0], this.a.end[2]], baseCell: 3, levels: 11 });
    if (this.a.profile.uniforms?.uSnowy) this.a.profile.uniforms.uSnowy.value = this.a.snowy ? 1 : 0;
    this.terrain.object.visible = false;
    this.scene.add(this.terrain.object);
    this.clouds.linkTerrain(this.terrain);
    this.wing = createWing(this.atmo);
    this.body.add(this.wing.group);
    this.scene.add(this.body);
    this.runway = this.buildRunway();
    this.scene.add(this.runway);
    this.cabin = new Cabin(this.atmo);
    // forward is to the right; rest the gaze slightly ahead so that the wing sits in the frame
    this.look = new LookController(ctx.input, { yawLimit: 0.75, pitchLimit: [-0.42, 0.38], sway: 0.004 });
    ctx.audio.setAmbience('cabin', { fade: 1.6, params: { thrust: 0.7, altitude: 0, ground: 1 } });
    ctx.audio.setMusic('departure', { fade: 3 });
    this.update(0);
  }

  private buildRunway() {
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
      new THREE.ShaderMaterial({
        uniforms: { ...this.atmo.uniforms, uX: { value: 0 }, uSpeed: { value: 0 } },
        vertexShader: `varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
        fragmentShader: /* glsl */ `
          ${SKY_GLSL}
          uniform float uX, uSpeed; varying vec3 vW;
          float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
          float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
          void main(){
            vec3 rd = vW - cameraPosition; float dist = length(rd); rd /= dist;
            vec2 p = vec2(vW.x + uX, vW.z);
            float z = -p.y;
            float w = fwidth(p.x) + uSpeed * 0.02;           // motion blur along the runway
            float bl = 1.0 / (1.0 + w * 1.5);
            vec3 tar = vec3(0.055, 0.057, 0.06) * (0.8 + 0.4 * mix(0.5, n(p * vec2(0.6, 6.0)), bl));
            vec3 gr = mix(vec3(0.045, 0.085, 0.022), vec3(0.10, 0.125, 0.04), mix(0.5, n(p * 0.4), bl) * 0.5 + n(p * 0.02) * 0.5);
            float road = 1.0 - smoothstep(24.0, 24.6, z);
            float taxi = smoothstep(118.0, 118.5, z) * (1.0 - smoothstep(141.0, 141.5, z));
            vec3 alb = mix(gr, tar, max(road, taxi));
            alb = mix(alb, vec3(0.62), smoothstep(0.5, 0.35, abs(z - 21.5)));
            alb = mix(alb, vec3(0.65, 0.42, 0.05), smoothstep(0.35, 0.15, abs(z - 129.8)));
            vec3 col = alb * (wrAmbient(vec3(0, 1, 0)) + uSunColor * max(uSunDir.y, 0.0));
            col += wrSkyBase(reflect(rd, vec3(0, 1, 0))) * max(road, taxi) * 0.35 * pow(1.0 - max(-rd.y, 0.0), 5.0);
            // edge lights: warm runway, blue taxiway
            float lx = abs(fract(p.x / 30.0) - 0.5) * 30.0, len = 0.35 + uSpeed * 0.035 + dist * 0.004;
            float spot = smoothstep(len, 0.0, 15.0 - lx) * smoothstep(0.5 + dist * 0.004, 0.0, abs(z - 25.2));
            col += vec3(5.0, 3.6, 1.9) * spot * (0.35 / len + 0.25);
            float lt = abs(fract(p.x / 24.0) - 0.5) * 24.0;
            col += vec3(0.4, 0.9, 5.0) * smoothstep(len, 0.0, 12.0 - lt) * smoothstep(0.4 + dist * 0.004, 0.0, abs(z - 143.0)) * 0.7;
            col = wrHeightFog(col, cameraPosition, rd, dist);
            gl_FragColor = vec4(col, 1.0);
          }`,
      }),
    );
    m.scale.set(30000, 1, 30000);
    m.frustumCulled = false;
    return m;
  }

  private setStage(i: number) {
    if (i === this.stage) return;
    this.stage = i;
    const c = this.clouds, ctx = this.ctx;
    this.runway.visible = i === 0;
    this.terrain.object.visible = i === 2;
    if (i === 0) {
      this.atmo.tuning.fogFalloff = 0.004;
      this.atmo.setFog(0.00075, true);
      c.set({ base: 700, top: 1900, coverage: 0.8, density: 0.012, scale: 5200, detail: 800, erosion: 0.45, curvature: 0, cirrus: 0, shadow: 0 }, true);
    } else if (i === 1) {
      this.atmo.tuning.fogFalloff = 0.0004;
      this.atmo.setFog(0.00005, true);
      c.set({ base: 7000, top: 8600, coverage: 0.84, density: 0.016, scale: 7800, detail: 1050, erosion: 0.52, curvature: 1, cirrus: 0.55, shadow: 0 }, true);
      ctx.audio.setMusic('cruise', { fade: 4 });
    } else {
      this.atmo.tuning.fogFalloff = 0.0005;
      this.atmo.setFog(0.00008, true);
      c.set({ base: 3300, top: 4500, coverage: 0.5, density: 0.014, scale: 5600, detail: 800, erosion: 0.55, curvature: 0, cirrus: 0.4, shadow: 0.4 }, true);
    }
  }

  update(dt: number) {
    const tl = this.timeline;
    tl.update(dt);
    const T = tl.p * 62; // design seconds
    const moving = tl.paused ? 0 : dt;
    const a = this.a;
    this.setStage(T < 17.5 ? 0 : T < 44.5 ? 1 : 2);
    const st = this.stage;

    // veil while inside the overcast
    const w1 = smoothstep(12.2, 15.4, T) * (1 - smoothstep(18.2, 21.2, T));
    const w2 = smoothstep(42.4, 44.2, T) * (1 - smoothstep(45, 48, T));
    this.clouds.whiteout = Math.max(w1, w2);

    // sun
    const s = a.sun;
    const el = st === 0 ? s[0] : st === 1 ? lerp(s[1], s[2], smoothstep(19, 44, T)) : lerp(s[2], s[3], smoothstep(44, 58, T));
    // aircraft pose
    const speed = st === 0 ? lerp(12, 82, smoothstep(0, 6.5, T)) : 230;
    this.dist += speed * moving;
    let y: number, pitch = 0, roll = 0;
    const lift = 6.8;
    if (st === 0) {
      const c = Math.max(0, T - lift);
      y = 4.4 + c * c * 3.4 + c * c * c * 0.55;
      pitch = smoothstep(lift - 1.3, lift + 1.6, T) * 0.16;
      roll = smoothstep(9.5, 12.5, T) * 0.05;
    } else if (st === 1) {
      y = 9250 + 450 * smoothstep(17.5, 30, T) - 700 * smoothstep(40, 44.5, T);
      pitch = 0.05 * (1 - smoothstep(18, 25, T)) - 0.03 * smoothstep(40, 44, T);
      roll = Math.sin(tl.motion * 0.21) * 0.025 + 0.14 * smoothstep(30.5, 33, T) * (1 - smoothstep(37, 40, T));
    } else {
      const u = smoothstep(44.5, 62, T);
      y = lerp(a.alt[0], a.alt[1], u);
      pitch = -0.03;
      roll = 0.17 * smoothstep(48, 51, T) * (1 - smoothstep(55, 59, T));
    }
    // light turbulence in cloud
    const tb = this.clouds.whiteout * 0.6 + (st === 0 ? smoothstep(2, 6, T) * (1 - smoothstep(lift, lift + 0.5, T)) * 0.6 : 0.05);
    const nt = tl.motion;
    const shake = (f: number, p: number) => Math.sin(nt * f + p) * 0.6 + Math.sin(nt * f * 1.73 + p * 2) * 0.4;
    pitch += shake(7.1, 0) * 0.0035 * tb;
    roll += shake(5.3, 2) * 0.006 * tb;

    const heading = st === 2 ? (a.heading * Math.PI) / 180 : 0;
    const f = new THREE.Vector3(Math.cos(heading), 0, -Math.sin(heading));
    const pos = this.body.position;
    if (st === 2) {
      const back = (62 - T) * 145 + 200;
      pos.set(a.end[0], y, a.end[2]).addScaledVector(f, -back);
      pos.y = Math.max(y, this.terrain.field.heightAt(pos.x, pos.z) + 260);
    } else pos.set(st === 0 ? 0 : this.dist, y + shake(6, 1) * 0.03 * tb, 0);
    (this.runway.material as THREE.ShaderMaterial).uniforms.uX.value = this.dist;
    (this.runway.material as THREE.ShaderMaterial).uniforms.uSpeed.value = speed;
    // aircraft axes: +x forward, -z left. roll > 0 lowers the left wing (our side)
    this.body.quaternion.setFromEuler(new THREE.Euler(-roll, heading, pitch, 'YZX'));
    this.atmo.setSun(el, 180 + a.az + (heading * 180) / Math.PI, true);
    this.atmo.update(dt);

    // camera: looking out to the left, a touch forward
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.045, -0.12, 0, 'YXZ'));
    this.look.update(dt);
    const portrait = this.camera.aspect < 1;
    const eye = new THREE.Vector3(shake(1.1, 0) * 0.002, shake(9, 1) * 0.0016 * tb, portrait ? 0.2 : 0);
    this.inner.position.copy(eye);
    this.inner.quaternion.copy(q);
    this.look.apply(this.inner);
    this.inner.updateMatrixWorld();
    this.camera.position.copy(pos);
    this.camera.quaternion.copy(this.body.quaternion).multiply(this.inner.quaternion);
    this.camera.updateMatrixWorld();
    // the wing flexes a little and lifts at rotation
    this.wing.group.rotation.x = 0.02 - smoothstep(4, 8, T) * 0.035 + shake(3.1, 0) * 0.0025 * (0.4 + tb);
    this.wing.strobe.visible = nt % 1.15 < 0.05;

    const night = clamp((1 - this.atmo.elevation) / 9);
    const low = clamp(1 - Math.abs(this.atmo.elevation) / 12);
    this.aurora.uAurora.value = a === ARRIVALS.iceland ? smoothstep(-1, -6, this.atmo.elevation) : 0;
    const cu = this.cabin.uniforms;
    // the cabin shader works in aircraft space
    const inv = this.body.quaternion.clone().invert();
    const sun = this.atmo.uniforms.uSunDir.value as THREE.Vector3;
    cu.uSunDir = { value: sun.clone().applyQuaternion(inv) };
    ((this.cabin.scene.children[0] as THREE.Mesh).material as THREE.ShaderMaterial).uniforms.uSunDir = cu.uSunDir;
    (cu.uEye.value as THREE.Vector3).copy(eye);
    cu.uCabin.value = 0.09 + 0.05 * night;
    cu.uFrost.value = st === 1 ? smoothstep(20, 34, T) * 0.42 : st === 2 ? 0.42 * (1 - smoothstep(45, 54, T)) : 0;
    cu.uRain.value = w1 + w2 * 0.6;
    cu.uTime.value = nt;
    cu.uVeil.value = this.clouds.whiteout;

    this.ctx.post.setLook({ exposure: lerp(0.66, 1.25, night) + low * 0.12, bloom: 0.22, bloomThreshold: 1.25, contrast: 1.08, saturation: 1.08, vignette: 0.36, grain: 0.028, temperature: 0.02 + low * 0.04 }, dt === 0);
    if (st === 2) this.terrain.update(this.camera, this.ctx.post.bufferSize.h, dt);
    this.clouds.wind.set(st === 0 ? 0 : 8, 2);
    if (st === 0) this.clouds.offset.x += speed * moving;
    this.clouds.update(dt);

    const au = this.ctx.audio;
    au.setParam('thrust', st === 0 ? 0.35 + 0.65 * smoothstep(0, 3, T) : st === 1 ? 0.5 : 0.3);
    au.setParam('altitude', st === 0 ? clamp(y / 2000) : st === 1 ? 1 : 0.4);
    au.setParam('ground', st === 0 && T < lift ? 1 : 0);
    if (this.chimed < 1 && T > 22) { this.chimed = 1; au.sfx('chime', { volume: 0.5 }); }
    if (this.chimed < 2 && T > 48) { this.chimed = 2; au.sfx('chime', { volume: 0.5 }); }
  }

  render() {
    const { post, renderer } = this.ctx;
    post.begin();
    renderer.render(this.scene, this.camera);
    this.clouds.render(this.camera);
    post.end(this.clouds.overlay(this.cabin.scene, this.inner));
  }

  resize(v: Viewport) {
    for (const c of [this.camera, this.inner]) {
      c.aspect = v.aspect;
      c.fov = v.aspect < 1 ? 60 : v.aspect < 1.5 ? 60 : 56;
      c.updateProjectionMatrix();
    }
  }

  debug(cmd: string, value?: unknown) {
    if (cmd === 'at') this.timeline.position = Number(value) * this.timeline.duration;
    if (cmd === 'look') this.look.lookAt((value as any).yaw ?? 0, (value as any).pitch ?? 0, true);
  }

  dispose() {
    this.look?.dispose();
    this.terrain?.dispose();
    this.clouds?.dispose();
    this.ctx.post.enableDepthTexture(false);
  }
}
