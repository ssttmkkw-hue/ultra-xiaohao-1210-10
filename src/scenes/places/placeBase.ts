import * as THREE from 'three';
import type { Hotspot, PlaceScene, SceneContext, SceneParams, Stroll, Viewport, Weather } from '@/core/types';
import { Atmosphere } from '@/gfx/atmosphere';
import { LookController, type LookOptions } from '@/core/look';
import { clamp, damp } from '@/core/math';

/**
 * A walkable camera rail with named stops. The player strolls between stops
 * (HUD chevrons, mouse wheel, pinch or arrow keys); the camera eases along a
 * Catmull-Rom curve and faces along the path (plus the look offset).
 */
export class Rail implements Stroll {
  readonly curve: THREE.CatmullRomCurve3;
  /** normalised positions (0..1) of the places you can stop at, ascending */
  readonly stops: number[];
  progress = 0;
  private target = 0;
  /** world units per second walking pace */
  pace = 1.25;
  private length: number;
  private tangent = new THREE.Vector3();
  /** bob phase */
  private walked = 0;
  /** current instantaneous speed (0..1 of pace) for footstep audio etc. */
  speed = 0;

  constructor(points: THREE.Vector3[], stops?: number[], start = 0) {
    this.curve = new THREE.CatmullRomCurve3(points, false, 'centripetal');
    this.length = this.curve.getLength();
    this.stops = stops ?? [0, 1];
    this.progress = this.target = start;
  }

  get canForward() {
    return this.target < this.stops[this.stops.length - 1] - 1e-3;
  }
  get canBack() {
    return this.target > this.stops[0] + 1e-3;
  }

  step(dir: 1 | -1) {
    const eps = 0.004;
    if (dir > 0) {
      const next = this.stops.find((s) => s > this.target + eps);
      if (next !== undefined) this.target = next;
    } else {
      const prev = [...this.stops].reverse().find((s) => s < this.target - eps);
      if (prev !== undefined) this.target = prev;
    }
  }

  /** continuous nudge (wheel / keys), in world units */
  nudge(units: number) {
    this.target = clamp(this.target + units / this.length, this.stops[0], this.stops[this.stops.length - 1]);
  }

  update(dt: number) {
    const before = this.progress;
    const maxStep = (this.pace / this.length) * dt;
    const d = this.target - this.progress;
    // ease-out near the target, constant pace otherwise
    const step = clamp(d * Math.min(1, dt * 2.2), -maxStep, maxStep);
    this.progress += step;
    const moved = Math.abs(this.progress - before) * this.length;
    this.walked += moved;
    this.speed = damp(this.speed, clamp(moved / Math.max(dt, 1e-4) / this.pace), 6, dt);
  }

  /** Writes position and yaw (radians, facing along the path) for the camera base pose. */
  sample(pos: THREE.Vector3): number {
    this.curve.getPointAt(clamp(this.progress), pos);
    this.curve.getTangentAt(clamp(this.progress), this.tangent);
    // gentle walking bob
    pos.y += Math.sin(this.walked * 4.4) * 0.018 * this.speed;
    return Math.atan2(-this.tangent.x, -this.tangent.z);
  }
}

/**
 * Base class for explorable place nodes. Handles the boring, must-be-consistent parts:
 * camera + look-around, time-of-day / weather plumbing, hotspots, focus, strolling,
 * resize (portrait-aware FOV) and disposal. Subclasses build the world in `build()`
 * and animate it in `tick()`.
 */
export abstract class PlaceBase implements PlaceScene {
  abstract readonly id: string;
  readonly camera = new THREE.PerspectiveCamera(55, 1, 0.1, 6000);
  readonly scene = new THREE.Scene();
  readonly atmo = new Atmosphere();
  look!: LookController;
  stroll?: Stroll;

  protected ctx!: SceneContext;
  protected tod = 12;
  protected weather: Weather = 'clear';
  protected spots: Hotspot[] = [];
  /** Base camera pose; subclasses set these (or attach a `rail`). */
  protected basePos = new THREE.Vector3(0, 1.6, 0);
  protected baseYaw = 0;
  protected basePitch = 0;
  protected rail?: Rail;
  /** Horizontal FOV to preserve in landscape; portrait widens vertically up to maxVFov. */
  protected hFov = 78;
  protected maxVFov = 78;
  /** Noon sun elevation and compass direction (deg; 0 = +z, 90 = +x). Tune for the best light. */
  protected sunPeak = 50;
  protected sunAzimuthNoon = 180;
  protected photoMode = false;
  private offs: (() => void)[] = [];
  private focusYaw: number | null = null;
  private euler = new THREE.Euler(0, 0, 0, 'YXZ');

  async init(ctx: SceneContext, params: SceneParams) {
    this.ctx = ctx;
    if (typeof params.tod === 'number') this.tod = params.tod;
    if (typeof params.weather === 'string') this.weather = params.weather as Weather;
    this.look = new LookController(ctx.input, this.lookOptions());
    await this.build(params);
    if (this.rail) {
      this.stroll = this.rail;
      this.offs.push(
        ctx.input.on('zoom', (e) => this.rail!.nudge(Math.log(e.factor) * 6)),
        ctx.input.on('key', (e) => {
          if (!e.down) return;
          if (e.code === 'ArrowUp' || e.code === 'KeyW') this.rail!.step(1);
          if (e.code === 'ArrowDown' || e.code === 'KeyS') this.rail!.step(-1);
        }),
      );
    }
    this.setTimeOfDay(this.tod, true);
    this.setWeather(this.weather, true);
    this.resize(ctx.size);
    this.update(0, 0);
  }

  /** Create geometry, materials, hotspots. May be async. */
  protected abstract build(params: SceneParams): Promise<void> | void;
  /** Per-frame animation hook. */
  protected abstract tick(dt: number, time: number): void;
  /** React to time-of-day changes (lamps on/off, window glow…). `night` is 0..1. */
  protected onTime(_hours: number, _immediate: boolean) {}
  protected onWeather(_weather: Weather, _immediate: boolean) {}

  protected lookOptions(): LookOptions {
    return { yawLimit: 1.15, pitchLimit: [-0.4, 0.5], recenterAfter: 0 };
  }

  /** Register a hotspot (id must exist in the world data for this node). */
  protected addHotspot(id: string, position: THREE.Vector3, opts: { hidden?: boolean; range?: number } = {}) {
    this.spots.push({ id, position, ...opts });
  }

  /** Register a disposer (event unsubscribe etc.) to run on dispose. */
  protected own(off: () => void) {
    this.offs.push(off);
  }

  hotspots() {
    return this.spots;
  }

  setTimeOfDay(hours: number, immediate = false) {
    this.tod = hours;
    this.atmo.setTimeOfDay(hours, { peak: this.sunPeak, azimuthAtNoon: this.sunAzimuthNoon, immediate });
    this.onTime(hours, immediate);
  }

  setWeather(weather: Weather, immediate = false) {
    this.weather = weather;
    this.onWeather(weather, immediate);
  }

  /** 0 by day → 1 at night, following the eased sun elevation. */
  protected get night() {
    return clamp((-this.atmo.elevation + 1) / 9);
  }

  focus(hotspotId: string | null) {
    if (!hotspotId) return;
    const hs = this.spots.find((s) => s.id === hotspotId);
    if (!hs) return;
    const d = hs.position.clone().sub(this.camera.position);
    const yawWorld = Math.atan2(-d.x, -d.z);
    const pitch = Math.atan2(d.y, Math.hypot(d.x, d.z));
    let yaw = yawWorld - this.baseYaw;
    while (yaw > Math.PI) yaw -= Math.PI * 2;
    while (yaw < -Math.PI) yaw += Math.PI * 2;
    // LookController yaw is positive to the right (negative world yaw)
    this.look.lookAt(-yaw, pitch - this.basePitch);
  }

  setPhotoMode(on: boolean) {
    this.photoMode = on;
  }

  update(dt: number, time: number) {
    this.atmo.update(dt);
    if (this.rail) {
      this.rail.update(dt);
      this.baseYaw = this.rail.sample(this.basePos);
    }
    this.tick(dt, time);
    this.camera.position.copy(this.basePos);
    this.euler.set(this.basePitch, this.baseYaw, 0);
    this.camera.quaternion.setFromEuler(this.euler);
    this.look.update(dt);
    this.look.apply(this.camera);
    this.camera.updateMatrixWorld();
  }

  render() {
    this.ctx.post.render(this.scene, this.camera);
  }

  resize(v: Viewport) {
    this.camera.aspect = v.aspect;
    // keep the designed horizontal field of view; in portrait let the vertical FOV grow (capped)
    const h = (this.hFov * Math.PI) / 180;
    const vFov = (2 * Math.atan(Math.tan(h / 2) / v.aspect) * 180) / Math.PI;
    this.camera.fov = Math.min(this.maxVFov, vFov);
    this.camera.updateProjectionMatrix();
  }

  dispose() {
    this.look?.dispose();
    this.offs.forEach((f) => f());
    this.offs = [];
    const textures = new Set<THREE.Texture>();
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose?.();
      const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
      for (const mat of mats) {
        for (const v of Object.values(mat as any)) if (v && (v as any).isTexture) textures.add(v as THREE.Texture);
        const u = (mat as THREE.ShaderMaterial).uniforms;
        if (u) for (const k in u) if (u[k]?.value?.isTexture) textures.add(u[k].value);
        mat.dispose();
      }
    });
    textures.forEach((t) => t.dispose());
  }
}
