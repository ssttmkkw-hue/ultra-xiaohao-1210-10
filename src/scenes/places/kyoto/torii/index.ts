import * as THREE from 'three';
import type { SceneParams, Weather } from '@/core/types';
import type { LookOptions } from '@/core/look';
import { clamp, damp } from '@/core/math';
import { SkyDome } from '@/gfx/atmosphere';
import { PlaceBase, Rail } from '../../placeBase';
import { EYE, Layout } from './layout';
import { ToriiLight } from './light';
import { createGates } from './gates';
import { createPath, createTerrain, groundHeight } from './ground';
import { createForest } from './forest';
import { createProps, type ToriiProps } from './props';
import { Rays } from './rays';

/**
 * 伏见稻荷 · 千本鸟居 — a stone-stepped path through hundreds of vermilion gates.
 * See layout.ts (path space), light.ts (analytic gate shadows / bounce / lantern light),
 * rays.ts (volumetric shafts), forest.ts and props.ts.
 */
export default class ToriiScene extends PlaceBase {
  readonly id = 'place-kyo-torii';
  protected hFov = 80;
  protected maxVFov = 76;
  // morning sun rakes through the gates from the front-right of the first tunnel
  protected sunPeak = 58;
  protected sunAzimuthNoon = 192;

  private layout!: Layout;
  private light!: ToriiLight;
  private stopsS: number[] = [];
  private rays!: Rays;
  private props!: ToriiProps;
  // eased weather state
  private fogK = 1;
  private rainK = 0;
  private tFog = 1;
  private tRain = 0;

  protected lookOptions(): LookOptions {
    return { yawLimit: 2.3, pitchLimit: [-0.55, 0.62], recenterAfter: 0, sway: 0.0035 };
  }

  protected build(_params: SceneParams) {
    const tier = this.ctx.quality.tier;
    const L = (this.layout = new Layout());
    const light = (this.light = new ToriiLight(this.atmo, L));
    this.atmo.tuning.fogFalloff = 0.075;

    this.scene.add(
      new SkyDome(
        this.atmo,
        /* glsl */ `vec3 wrSkyExtra(vec3 col, vec3 rd){
          float hz = clamp(uFogDensity * 28.0, 0.0, 1.0);
          return mix(col, wrFogColor(rd), hz * exp(-max(rd.y, 0.0) * 2.2));
        }`,
      ),
    );
    this.scene.add(createTerrain(L, light, tier));
    this.scene.add(createPath(L, light));
    this.scene.add(createGates(L.gates, [], light, tier));

    // sites
    const lookout = L.pos(78.4, -4.6, 0, new THREE.Vector3(), true);
    const vistaDir = lookout.clone().sub(L.pos(77.0, -1.2, 0, new THREE.Vector3(), true)).setY(0).normalize();
    const shrine = L.pos(64.75, 10.4, 0, new THREE.Vector3(), true);
    shrine.y = groundHeight(L, shrine.x, shrine.z);
    const trailFrom = L.pos(63.9, 1.9, 0, new THREE.Vector3(), true);
    (light.uniforms.uSpot.value as THREE.Vector4).set(shrine.x, shrine.y + 0.5, shrine.z, 1.25);
    const forest = createForest(L, light, tier, { vistaPos: lookout, vistaDir, shrine, trailFrom, keepOut: [] });
    this.props = createProps(L, this.atmo, shrine);
    this.scene.add(this.props.group);
    const sp = this.props.spots;
    for (const id of ['gates', 'fox', 'student', 'ema', 'dango'] as const) this.addHotspot(id, sp[id]);
    this.addHotspot('shrine', sp.shrine, { hidden: true });
    this.scene.add(forest.group);

    this.rays = new Rays(this.ctx.post, light, tier);

    this.buildRail();
    this.camera.near = 0.08;
    this.camera.far = 4000;
  }

  private buildRail() {
    const L = this.layout;
    const pts: THREE.Vector3[] = [];
    const sAt: number[] = [];
    const END = 74.6;
    for (let s = 0; s <= END + 1e-3; s += 1.4) {
      const u = -0.42 * (1 - clamp(s / 5)) ** 2;
      pts.push(L.pos(s, u, EYE, new THREE.Vector3(), true));
      sAt.push(s);
    }
    // leave the paving for the lookout terrace
    for (const [s, u] of [
      [76.0, -0.5],
      [77.2, -1.7],
      [78.0, -3.3],
      [78.4, -4.6],
    ]) {
      pts.push(L.pos(s, u, EYE, new THREE.Vector3(), true));
      sAt.push(s + Math.abs(u) * 0.8);
    }
    const cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + pts[i].distanceTo(pts[i - 1]));
    const total = cum[cum.length - 1];
    const norm = (s: number) => {
      let i = 1;
      while (i < sAt.length - 1 && sAt[i] < s) i++;
      const t = clamp((s - sAt[i - 1]) / (sAt[i] - sAt[i - 1]));
      return (cum[i - 1] + (cum[i] - cum[i - 1]) * t) / total;
    };
    this.stopsS = [0, 20.6, 44.4, 63.7, 999];
    const stops = this.stopsS.map((s) => (s > 900 ? 1 : norm(s)));
    this.rail = new Rail(pts, stops, 0);
    this.rail.pace = 1.3;
  }

  protected onTime(_hours: number, immediate: boolean) {
    this.applyLook(immediate);
  }

  protected onWeather(w: Weather, immediate: boolean) {
    this.tFog = w === 'fog' ? 1 : w === 'rain' ? 0.55 : 0.12;
    this.tRain = w === 'rain' ? 1 : 0;
    this.atmo.setOvercast(w === 'rain' ? 0.92 : w === 'fog' ? 0.22 : w === 'cloudy' ? 0.6 : 0, immediate);
    this.atmo.setFog(w === 'fog' ? 0.03 : w === 'rain' ? 0.02 : 0.008, immediate);
    if (immediate) {
      this.fogK = this.tFog;
      this.rainK = this.tRain;
    }
    this.applyLook(immediate);
  }

  private applyLook(immediate: boolean) {
    const n = this.night;
    this.ctx.post.setLook(
      {
        exposure: 0.62 + n * 0.5,
        bloom: 0.3,
        bloomThreshold: 1.1,
        contrast: 1.08,
        saturation: 1.06,
        vignette: 0.42,
        grain: 0.04,
        lift: new THREE.Color(0.004, 0.012, 0.01),
        gain: new THREE.Color(1.03, 1.0, 0.95),
        temperature: 0.05,
      },
      immediate,
    );
  }

  protected tick(dt: number, _time: number) {
    this.fogK = damp(this.fogK, this.tFog, 0.8, dt);
    this.rainK = damp(this.rainK, this.tRain, 0.8, dt);
    const u = this.light.uniforms;
    const shaft = 1 - this.rainK * 0.9;
    this.light.update(dt, shaft);
    u.uWet.value = this.rainK;
    u.uLamp.value = Math.max(this.night, this.rainK * 0.45);
    this.props.update(u.uLamp.value);
    u.uForestAmb.value = 0.5 + this.night * 0.35;
    u.uCanopyOpen.value = 0.02 - this.fogK * 0.02;
    this.rays.gain = 0.09 * (0.6 + 0.6 * this.fogK) * (1 - this.rainK * 0.5);
    this.rays.dust = 0.0035 * (1 - this.rainK);
  }

  render() {
    this.rays.render(this.ctx.renderer, this.scene, this.camera);
  }

  debug(cmd: string, value?: unknown) {
    const rail = this.rail as any;
    if (cmd === 'stop' && rail) {
      const i = clamp(Number(value) | 0, 0, rail.stops.length - 1);
      rail.progress = rail.target = rail.stops[i];
    } else if (cmd === 'progress' && rail) {
      rail.progress = rail.target = clamp(Number(value));
    } else if (cmd === 'look') {
      const v = (value ?? {}) as { yaw?: number; pitch?: number };
      this.look.lookAt(v.yaw ?? 0, v.pitch ?? 0, true);
    } else if (cmd === 'tod') {
      this.setTimeOfDay(Number(value), true);
    } else if (cmd === 'weather') {
      this.setWeather(value as Weather, true);
    }
  }

  dispose() {
    super.dispose();
    this.light?.dispose();
    this.rays?.dispose();
  }
}
