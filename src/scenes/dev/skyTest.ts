import * as THREE from 'three';
import type { GameScene, SceneContext, SceneParams, Viewport } from '@/core/types';
import { Atmosphere, SkyDome } from '@/gfx/atmosphere';
import { LookController } from '@/core/look';

/** Dev scene: verifies the post pipeline + shared sky. `?scene=dev-sky&p={"tod":18.5}` */
export default class SkyTest implements GameScene {
  readonly id = 'dev-sky';
  camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
  private scene = new THREE.Scene();
  private atmo = new Atmosphere();
  private ctx!: SceneContext;
  private look!: LookController;
  private tod = 17.5;
  private auto = false;

  init(ctx: SceneContext, params: SceneParams) {
    this.ctx = ctx;
    if (typeof params.tod === 'number') this.tod = params.tod;
    this.auto = !!params.auto;
    this.atmo.setTimeOfDay(this.tod, { immediate: true, azimuthAtNoon: 0 });
    this.scene.add(new SkyDome(this.atmo));
    const ball = new THREE.Mesh(
      new THREE.SphereGeometry(0.6, 48, 32),
      new THREE.MeshStandardMaterial({ color: 0xd8d2c4, roughness: 0.6 }),
    );
    ball.position.set(0, -0.4, -4);
    this.scene.add(ball);
    const sun = new THREE.DirectionalLight();
    sun.name = 'sun';
    this.scene.add(sun, new THREE.HemisphereLight());
    this.look = new LookController(ctx.input, { yawLimit: Infinity, pitchLimit: [-1, 1.2] });
  }

  update(dt: number) {
    if (this.auto) {
      this.tod = (this.tod + dt * 0.6) % 24;
      this.atmo.setTimeOfDay(this.tod, { azimuthAtNoon: 0 });
    }
    this.atmo.update(dt);
    const sun = this.scene.getObjectByName('sun') as THREE.DirectionalLight;
    sun.position.copy(this.atmo.lightDir);
    sun.color.copy(this.atmo.lightColor);
    sun.intensity = 1;
    const hemi = this.scene.children.find((c) => (c as any).isHemisphereLight) as THREE.HemisphereLight;
    hemi.color.copy(this.atmo.uniforms.uAmbientSky.value);
    hemi.groundColor.copy(this.atmo.uniforms.uAmbientGround.value);
    hemi.intensity = 1;
    this.camera.position.set(0, 0, 0);
    this.camera.quaternion.identity();
    this.look.update(dt);
    this.look.apply(this.camera);
  }

  render() {
    this.ctx.post.render(this.scene, this.camera);
  }

  resize(v: Viewport) {
    this.camera.aspect = v.aspect;
    this.camera.updateProjectionMatrix();
  }

  dispose() {
    this.look.dispose();
  }
}
