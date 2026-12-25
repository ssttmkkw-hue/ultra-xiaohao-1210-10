import * as THREE from 'three';
import type { GameScene, SceneContext, Viewport } from '@/core/types';
import { Atmosphere, SkyDome } from '@/gfx/atmosphere';
import { CloudLayer, type CloudParams } from '@/gfx/clouds';
import { LookController } from '@/core/look';
import { clamp, lerp, smoothstep } from '@/core/math';
import { Terrain, type TerrainProfile } from '@/gfx/terrain/terrain';
import { DUNES, ISLES } from '@/gfx/terrain/profiles';
import { VALLEY } from '@/gfx/terrain/valley';
import { Ride } from '../ride';

type Key = [number, number, number, number]; // t (0..1), x, y, z

interface Shot {
  title: string;
  subtitle: string;
  seconds: number;
  profile: TerrainProfile;
  center: [number, number];
  path: Key[];
  /** sun elevation from → to, azimuth */
  sun: [number, number, number];
  fog: number;
  clouds: Partial<CloudParams>;
  exposure: number;
  pitch: number;
}

const SHOTS: Shot[] = [
  {
    title: '云海之上', subtitle: '第一缕光，落在四千米的山尖', seconds: 17, profile: VALLEY, center: [0, -10500],
    path: [[0, 900, 3560, -3600], [0.4, 100, 3300, -6200], [0.75, -900, 3180, -8600], [1, -1500, 2950, -10400]],
    sun: [5, 10, 112], fog: 0.00005, clouds: { base: 1500, top: 2650, coverage: 0.86, density: 0.02, scale: 5200, detail: 700, erosion: 0.5, cirrus: 0.45, shadow: 0.3 }, exposure: 0.62, pitch: -0.13,
  },
  {
    title: '沿着湖谷俯冲', subtitle: '冰川退去之后，留下一整条蓝绿色的湖', seconds: 17, profile: VALLEY, center: [-700, -1500],
    path: [[0, 500, 1900, 5600], [0.3, -500, 1050, 3300], [0.6, -780, 680, 700], [0.85, -900, 640, -1900], [1, -900, 900, -3300]],
    sun: [30, 24, 285], fog: 0.00008, clouds: { base: 2700, top: 3700, coverage: 0.42, density: 0.014, scale: 5200, detail: 800, erosion: 0.6, cirrus: 0.35, shadow: 0.6 }, exposure: 0.6, pitch: -0.05,
  },
  {
    title: '沙的海洋', subtitle: '风花了几千年，把它们推成这样', seconds: 15, profile: DUNES, center: [0, 0],
    path: [[0, 2600, 1150, 3300], [0.4, 1100, 850, 1200], [0.75, 100, 760, -700], [1, -900, 900, -2800]],
    sun: [17, 8, 250], fog: 0.00009, clouds: { base: 4200, top: 5000, coverage: 0.2, density: 0.01, scale: 6000, detail: 900, erosion: 0.7, cirrus: 0.6, shadow: 0.2 }, exposure: 0.6, pitch: -0.13,
  },
  {
    title: '最后的岛屿', subtitle: '太阳落进海里，下一程就在地平线后面', seconds: 17, profile: ISLES, center: [0, 0],
    path: [[0, 7200, 1250, 5200], [0.35, 5400, 760, 2300], [0.7, 4200, 640, -900], [1, 2600, 1000, -4200]],
    sun: [9, 1.4, 205], fog: 0.00006, clouds: { base: 1500, top: 2500, coverage: 0.42, density: 0.014, scale: 5600, detail: 760, erosion: 0.55, cirrus: 0.6, shadow: 0.4 }, exposure: 0.66, pitch: -0.07,
  },
];

/** Fly over the world: four landscapes joined by passages through cloud. */
export default class Flyover implements GameScene {
  readonly id = 'flyover';
  readonly camera = new THREE.PerspectiveCamera(58, 1, 2, 90000);
  timeline!: Ride;
  private scene = new THREE.Scene();
  private atmo = new Atmosphere();
  private ctx!: SceneContext;
  private look!: LookController;
  private clouds!: CloudLayer;
  private terrain: Terrain | null = null;
  private terrainFor: TerrainProfile | null = null;
  private terrainCenter = '';
  private shot = -1;
  private starts: number[] = [];
  private curves = SHOTS.map((s) => new THREE.CatmullRomCurve3(s.path.map((k) => new THREE.Vector3(k[1], k[2], k[3])), false, 'centripetal'));
  private yaw = 0;
  private roll = 0;
  private drift = 0;

  init(ctx: SceneContext) {
    this.ctx = ctx;
    let t = 0;
    const chapters = SHOTS.map((s) => {
      this.starts.push(t);
      const c = { at: t + (t ? 1.2 : 0.8), title: s.title, subtitle: s.subtitle };
      t += s.seconds;
      return c;
    });
    this.starts.push(t);
    const holds = SHOTS.map((_, i) => [(this.starts[i] + 2) / t, (this.starts[i + 1] - 2) / t] as [number, number]);
    this.timeline = new Ride(ctx, t, chapters, holds);
    this.scene.add(new SkyDome(this.atmo));
    this.atmo.tuning.fogFalloff = 0.0005;
    ctx.post.enableDepthTexture(true);
    this.clouds = new CloudLayer(ctx.renderer, ctx.post, this.atmo, ctx.quality.tier);
    this.look = new LookController(ctx.input, { yawLimit: 1.5, pitchLimit: [-0.7, 0.6], sway: 0.004, recenterAfter: 5 });
    ctx.audio.setAmbience('wind-high', { fade: 2.5, params: { speed: 0.5, altitude: 0.7 } });
    ctx.audio.setMusic('soaring', { fade: 3 });
    this.enter(0);
  }

  private enter(i: number) {
    this.shot = i;
    const s = SHOTS[i];
    const key = s.center.join();
    if (this.terrainFor !== s.profile || this.terrainCenter !== key) {
      if (this.terrain) {
        this.scene.remove(this.terrain.object);
        this.terrain.dispose();
      }
      this.terrain = new Terrain(this.ctx.renderer, this.atmo, s.profile, { tier: this.ctx.quality.tier, center: s.center, baseCell: 2.5, levels: 11 });
      this.terrainFor = s.profile;
      this.terrainCenter = key;
      this.scene.add(this.terrain.object);
      this.clouds.linkTerrain(this.terrain);
    }
    this.clouds.set(s.clouds, true);
    this.atmo.setFog(s.fog, true);
    this.atmo.setSun(s.sun[0], s.sun[2], true);
    this.look.lookAt(0, 0, true);
    this.drift = 0;
    this.yaw = NaN;
  }

  update(dt: number) {
    const tl = this.timeline;
    tl.update(dt);
    const t = Math.min(tl.position, this.starts[4] - 0.001);
    let i = 3;
    while (i > 0 && t < this.starts[i]) i--;
    if (i !== this.shot) this.enter(i);
    const s = SHOTS[i];
    const local = clamp((t - this.starts[i]) / s.seconds);
    this.atmo.setSun(lerp(s.sun[0], s.sun[1], local), s.sun[2], true);
    this.atmo.update(dt);
    // veil at the joins
    const age = t - this.starts[i], left = this.starts[i + 1] - t;
    this.clouds.whiteout = Math.max(i > 0 ? 1 - smoothstep(0.15, 1.9, age) : 0, i < 3 ? smoothstep(1.7, 0.1, left) : 0);

    const c = this.curves[i];
    // while lingering the clock stands still: float in a slow orbit instead of freezing
    if (tl.linger && !tl.paused) this.drift += dt;
    const u = clamp(local * 0.97 + 0.004);
    const pos = c.getPoint(u);
    const dir = c.getPoint(Math.min(1, u + 0.03)).sub(c.getPoint(Math.max(0, u - 0.03))).normalize();
    pos.x += Math.sin(this.drift * 0.09) * 260 * smoothstep(0, 6, this.drift);
    pos.z += (1 - Math.cos(this.drift * 0.09)) * -260;
    const floor = this.terrain!.field.heightAt(pos.x, pos.z) + 90;
    if (pos.y < floor) pos.y = floor;
    const yaw = Math.atan2(-dir.x, -dir.z);
    if (!Number.isFinite(this.yaw)) this.yaw = yaw;
    let d = yaw - this.yaw;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    const k = 1 - Math.exp(-dt * 1.2);
    this.yaw += d * k;
    this.roll += (clamp(d * 0.9, -0.16, 0.16) - this.roll) * (1 - Math.exp(-dt * 0.8));
    this.camera.position.copy(pos);
    this.camera.quaternion.setFromEuler(new THREE.Euler(s.pitch, this.yaw, this.roll, 'YXZ'));
    this.look.update(dt);
    this.look.apply(this.camera);
    this.camera.updateMatrixWorld();

    const low = clamp(1 - this.atmo.elevation / 14);
    this.ctx.post.setLook({ exposure: s.exposure + low * 0.12, bloom: 0.2, bloomThreshold: 1.35, contrast: 1.09, saturation: 1.08, vignette: 0.34, grain: 0.025, temperature: 0.02 + low * 0.03 }, dt === 0);
    this.terrain!.update(this.camera, this.ctx.post.bufferSize.h, dt);
    this.clouds.update(dt);
    this.ctx.audio.setParam('speed', 0.45 + 0.35 * Math.abs(dir.y) * 3);
  }

  render() {
    const { post, renderer } = this.ctx;
    post.begin();
    renderer.render(this.scene, this.camera);
    post.end(this.clouds.render(this.camera));
  }

  resize(v: Viewport) {
    this.camera.aspect = v.aspect;
    this.camera.fov = v.aspect < 1 ? 68 : 54;
    this.camera.updateProjectionMatrix();
  }

  debug(cmd: string, value?: unknown) {
    if (cmd === 'at') this.timeline.position = Number(value) * this.timeline.duration;
    if (cmd === 'pause') this.timeline.paused = !!value;
  }

  dispose() {
    this.look?.dispose();
    this.terrain?.dispose();
    this.clouds?.dispose();
    this.ctx.post.enableDepthTexture(false);
  }
}
