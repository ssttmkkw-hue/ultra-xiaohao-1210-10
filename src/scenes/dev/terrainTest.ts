import * as THREE from 'three';
import type { GameScene, SceneContext, SceneParams, Viewport } from '@/core/types';
import { Atmosphere, SkyDome } from '@/gfx/atmosphere';
import { LookController } from '@/core/look';
import { Terrain } from '@/gfx/terrain/terrain';
import * as PROFILES from '@/gfx/terrain/profiles';
import { CloudLayer } from '@/gfx/clouds';

/**
 * Dev scene for the terrain engine.
 * ?scene=dev-terrain&p={"profile":"ALPS","x":0,"z":0,"alt":300,"yaw":0,"pitch":-0.1,"tod":17,"az":200}
 * alt = metres above ground. WASD/QE to fly (shift = fast).
 */
export default class TerrainTest implements GameScene {
  readonly id = 'dev-terrain';
  camera = new THREE.PerspectiveCamera(55, 1, 1, 90000);
  private scene = new THREE.Scene();
  private atmo = new Atmosphere();
  private terrain!: Terrain;
  private ctx!: SceneContext;
  private look!: LookController;
  private pos = new THREE.Vector3();
  private yaw = 0;
  private pitch = 0;
  private keys = new Set<string>();
  private off: (() => void)[] = [];
  private clouds: CloudLayer | null = null;

  init(ctx: SceneContext, params: SceneParams) {
    this.ctx = ctx;
    const profile = (PROFILES as any)[(params.profile as string) ?? 'ALPS'] ?? PROFILES.ALPS;
    this.atmo.setTimeOfDay((params.tod as number) ?? 16.8, { immediate: true, azimuthAtNoon: (params.az as number) ?? 180 });
    this.atmo.tuning.fogDensity = (params.fog as number) ?? 0.00006;
    this.atmo.setFog(this.atmo.tuning.fogDensity, true);
    this.atmo.tuning.fogFalloff = 0.0006;
    this.scene.add(new SkyDome(this.atmo));
    const x = (params.x as number) ?? 0;
    const z = (params.z as number) ?? 0;
    const t0 = performance.now();
    this.terrain = new Terrain(ctx.renderer, this.atmo, profile, { tier: ctx.quality.tier, baseCell: (params.cell as number) ?? 2, center: [(params.cx as number) ?? 0, (params.cz as number) ?? 0] });
    console.info('[terrain] bake ms', Math.round(performance.now() - t0));
    this.scene.add(this.terrain.object);
    this.pos.set(x, this.terrain.surfaceAt(x, z) + ((params.alt as number) ?? 250), z);
    this.yaw = (params.yaw as number) ?? 0;
    this.pitch = (params.pitch as number) ?? -0.08;
    this.look = new LookController(ctx.input, { yawLimit: Infinity, pitchLimit: [-1.4, 1.4], sway: 0 , hoverParallax: 0});
    this.off.push(ctx.input.on('key', (e) => (e.down ? this.keys.add(e.code) : this.keys.delete(e.code))));
    ctx.post.setLook({ exposure: (params.exp as number) ?? 0.75, bloom: 0.18, bloomThreshold: 1.4 }, true);
    if (params.clouds) {
      ctx.post.enableDepthTexture(true);
      this.clouds = new CloudLayer(ctx.renderer, ctx.post, this.atmo, ctx.quality.tier);
      this.clouds.set(params.clouds as any, true);
      this.clouds.linkTerrain(this.terrain);
      this.clouds.whiteout = (params.white as number) ?? 0;
    }
    if (params.absAlt !== undefined) this.pos.y = params.absAlt as number;
    (window as any).__terrain = { field: this.terrain.field, terrain: this.terrain, pos: this.pos };
  }

  update(dt: number) {
    this.atmo.update(dt);
    const sp = (this.keys.has('ShiftLeft') ? 600 : 120) * dt;
    const f = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);
    const r = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion);
    if (this.keys.has('KeyW')) this.pos.addScaledVector(f, sp);
    if (this.keys.has('KeyS')) this.pos.addScaledVector(f, -sp);
    if (this.keys.has('KeyA')) this.pos.addScaledVector(r, -sp);
    if (this.keys.has('KeyD')) this.pos.addScaledVector(r, sp);
    if (this.keys.has('KeyE')) this.pos.y += sp;
    if (this.keys.has('KeyQ')) this.pos.y -= sp;
    this.camera.position.copy(this.pos);
    this.camera.quaternion.setFromEuler(new THREE.Euler(this.pitch, this.yaw, 0, 'YXZ'));
    this.look.update(dt);
    this.look.apply(this.camera);
    this.terrain.update(this.camera, this.ctx.post.bufferSize.h, dt);
    this.clouds?.update(dt);
  }

  render() {
    const post = this.ctx.post;
    if (!this.clouds) return post.render(this.scene, this.camera);
    post.begin();
    this.ctx.renderer.render(this.scene, this.camera);
    post.end(this.clouds.render(this.camera));
  }
  resize(v: Viewport) {
    this.camera.aspect = v.aspect;
    this.camera.updateProjectionMatrix();
  }
  dispose() {
    this.look.dispose();
    this.off.forEach((f) => f());
    this.terrain.dispose();
    this.clouds?.dispose();
    this.ctx.post.enableDepthTexture(false);
  }
}
