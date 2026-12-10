import * as THREE from 'three';
import type { GameScene, Hotspot, PlaceScene, SceneContext, SceneParams, SceneTimeline, Viewport, Weather } from '@/core/types';
import { Atmosphere, SkyDome } from '@/gfx/atmosphere';
import { LookController } from '@/core/look';
import { World } from '@/game/world';
import type { GlobeData, GlobeMarker, GlobeSceneApi } from '@/game/controller';

/**
 * Stand-in for scenes that are not built yet. Implements the place, transport and
 * globe contracts minimally so the game flow and UI can be developed end-to-end.
 */
export default class Placeholder implements PlaceScene, GlobeSceneApi {
  id = 'placeholder';
  camera = new THREE.PerspectiveCamera(60, 1, 0.1, 500);
  timeline?: SceneTimeline;
  private scene = new THREE.Scene();
  private atmo = new Atmosphere();
  private ctx!: SceneContext;
  private look!: LookController;
  private spots: Hotspot[] = [];
  private data: GlobeData | null = null;
  private lastChapter = -1;
  private done = false;

  init(ctx: SceneContext, params: SceneParams) {
    this.ctx = ctx;
    this.scene.add(new SkyDome(this.atmo));
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.MeshBasicMaterial({ color: 0x1b2430 }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -2;
    this.scene.add(ground);
    this.look = new LookController(ctx.input, { yawLimit: Infinity });
    this.atmo.setTimeOfDay(typeof params.tod === 'number' ? params.tod : 17.4, { immediate: true, azimuthAtNoon: 0 });

    const node = World.node(params.node as string);
    if (node) {
      node.hotspots.forEach((h, i) => {
        const a = (i / node.hotspots.length) * Math.PI * 1.2 - Math.PI * 0.6;
        const p = new THREE.Vector3(Math.sin(a) * 8, (i % 3) * 0.8 - 0.6, -Math.cos(a) * 8);
        this.spots.push({ id: h.id, position: p });
        const m = new THREE.Mesh(new THREE.SphereGeometry(0.15), new THREE.MeshBasicMaterial({ color: 0xffc27a }));
        m.position.copy(p);
        this.scene.add(m);
      });
    } else if (!params.title && (params.from || params.to || Object.keys(params).length === 0)) {
      // transport stand-in: a short timeline that reports chapters and finishes
      const self = this;
      const tl: SceneTimeline = {
        duration: 14,
        position: 0,
        paused: false,
        linger: false,
        chapters: [
          { at: 0, title: '出发' },
          { at: 5, title: '途中' },
          { at: 10, title: '抵达' },
        ],
        skip() {
          this.position = this.duration;
          self.finish();
        },
      };
      this.timeline = tl;
    }
  }

  private finish() {
    if (this.done) return;
    this.done = true;
    this.ctx.emit('done');
  }

  update(dt: number) {
    this.atmo.update(dt);
    const tl = this.timeline;
    if (tl && !tl.paused && !this.done) {
      tl.position = Math.min(tl.duration, tl.position + dt);
      if (tl.linger && tl.position > 9) tl.position = 6;
      const ci = tl.chapters!.reduce((acc, c, i) => (tl.position >= c.at ? i : acc), 0);
      if (ci !== this.lastChapter) {
        this.lastChapter = ci;
        this.ctx.emit('chapter', { title: tl.chapters![ci].title });
      }
      if (tl.position >= tl.duration) this.finish();
    }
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

  // place
  hotspots() {
    return this.spots;
  }
  setTimeOfDay(h: number) {
    this.atmo.setTimeOfDay(h, { azimuthAtNoon: 0 });
  }
  setWeather(w: Weather) {
    this.atmo.setOvercast(w === 'clear' ? 0 : 0.8);
  }
  focus() {}

  // globe
  setData(d: GlobeData) {
    this.data = d;
  }
  select() {}
  playRoute() {
    return new Promise<void>((r) => setTimeout(r, 600));
  }
  diveTo() {
    return new Promise<void>((r) => setTimeout(r, 600));
  }
  setTitleMode() {}
  markers(): GlobeMarker[] {
    const d = this.data;
    if (!d) return [];
    const { w, h } = this.ctx.size;
    return d.destinations.map((m, i) => ({ id: m.id, x: w * (0.2 + 0.12 * i), y: h * (0.35 + 0.06 * (i % 3)), visible: true, facing: 1 }));
  }
}
