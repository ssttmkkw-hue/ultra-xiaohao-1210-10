import * as THREE from 'three';
import type { Input } from './input';
import { clamp, damp } from './math';

export interface LookOptions {
  /** radians, max yaw offset from the base direction (each side). Infinity = free 360°. */
  yawLimit?: number;
  /** radians [down, up] pitch offset limits. */
  pitchLimit?: [number, number];
  /** drag sensitivity (radians per CSS pixel at fov 60). */
  sensitivity?: number;
  /** How quickly the view eases toward the target (1/s). */
  smoothing?: number;
  /** Subtle idle "breathing" sway amplitude in radians (0 disables). */
  sway?: number;
  /** Amount of pointer-position parallax on desktop (radians at screen edge). */
  hoverParallax?: number;
  /** After this many idle seconds the view slowly returns to centre (0 = never). */
  recenterAfter?: number;
}

/**
 * "Passenger / stroller" look-around: the scene owns the camera's base pose;
 * the player adds a bounded yaw/pitch offset by dragging. Used by transport
 * windows and place nodes so that looking around always feels the same.
 *
 * Usage per frame:
 *   camera.position / camera.quaternion = base pose
 *   look.update(dt); look.apply(camera);
 */
export class LookController {
  yaw = 0;
  pitch = 0;
  private tYaw = 0;
  private tPitch = 0;
  private idle = 0;
  private time = Math.random() * 100;
  private off: (() => void)[] = [];
  enabled = true;
  opts: Required<LookOptions>;

  private static readonly qYaw = new THREE.Quaternion();
  private static readonly qPitch = new THREE.Quaternion();
  private static readonly Y = new THREE.Vector3(0, 1, 0);
  private static readonly X = new THREE.Vector3(1, 0, 0);

  constructor(
    private input: Input,
    opts: LookOptions = {},
  ) {
    this.opts = {
      yawLimit: 0.9,
      pitchLimit: [-0.35, 0.45],
      sensitivity: 0.0032,
      smoothing: 7,
      sway: 0.004,
      hoverParallax: 0.03,
      recenterAfter: 0,
      ...opts,
    };
    this.off.push(
      input.on('drag', (e) => {
        if (!this.enabled) return;
        this.idle = 0;
        this.tYaw += e.dx * this.opts.sensitivity;
        this.tPitch += e.dy * this.opts.sensitivity;
        this.clampTargets();
      }),
    );
  }

  private clampTargets() {
    const { yawLimit, pitchLimit } = this.opts;
    if (Number.isFinite(yawLimit)) this.tYaw = clamp(this.tYaw, -yawLimit, yawLimit);
    this.tPitch = clamp(this.tPitch, -pitchLimit[1], -pitchLimit[0]);
  }

  /** Programmatically aim (offsets in radians relative to base pose). */
  lookAt(yaw: number, pitch: number, immediate = false) {
    this.tYaw = yaw;
    this.tPitch = -pitch;
    this.clampTargets();
    this.idle = 0;
    if (immediate) {
      this.yaw = this.tYaw;
      this.pitch = this.tPitch;
    }
  }

  reset(immediate = false) {
    this.lookAt(0, 0, immediate);
  }

  update(dt: number) {
    this.time += dt;
    this.idle += dt;
    if (this.opts.recenterAfter > 0 && this.idle > this.opts.recenterAfter && !this.input.down) {
      this.tYaw = damp(this.tYaw, 0, 0.35, dt);
      this.tPitch = damp(this.tPitch, 0, 0.35, dt);
    }
    this.yaw = damp(this.yaw, this.tYaw, this.opts.smoothing, dt);
    this.pitch = damp(this.pitch, this.tPitch, this.opts.smoothing, dt);
  }

  /** Multiply the look offset onto a camera that already has its base pose set. */
  apply(camera: THREE.Camera) {
    const { sway, hoverParallax } = this.opts;
    const t = this.time;
    const hx = this.input.down ? 0 : this.input.nx * hoverParallax;
    const hy = this.input.down ? 0 : this.input.ny * hoverParallax * 0.6;
    const yaw = -this.yaw - hx + Math.sin(t * 0.31) * sway + Math.sin(t * 0.13 + 1.7) * sway * 0.6;
    const pitch = -this.pitch + hy + Math.sin(t * 0.23 + 0.4) * sway * 0.7;
    const C = LookController;
    C.qYaw.setFromAxisAngle(C.Y, yaw);
    C.qPitch.setFromAxisAngle(C.X, pitch);
    // yaw in the camera's parent/world-up frame, pitch in local frame
    camera.quaternion.premultiply(C.qYaw).multiply(C.qPitch);
  }

  dispose() {
    this.off.forEach((f) => f());
  }
}
