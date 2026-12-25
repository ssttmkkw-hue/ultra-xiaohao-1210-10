import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** Give a geometry a flat vertex colour and strip attributes that are not shared by every part. */
export function tint(geo: THREE.BufferGeometry, color: THREE.ColorRepresentation) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
  const c = new THREE.Color(color);
  const n = g.attributes.position.count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) c.toArray(a, i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
}

export const merge = (parts: THREE.BufferGeometry[]) => mergeGeometries(parts, false)!;

/** Tapered limb between two points. */
export function limb(a: [number, number, number], b: [number, number, number], r0: number, r1: number, color: THREE.ColorRepresentation, seg = 10) {
  const A = new THREE.Vector3(...a);
  const B = new THREE.Vector3(...b);
  const len = A.distanceTo(B);
  const cyl = new THREE.CylinderGeometry(r1, r0, len, seg, 1);
  const s0 = new THREE.SphereGeometry(r0, seg, 6).translate(0, -len / 2, 0);
  const s1 = new THREE.SphereGeometry(r1, seg, 6).translate(0, len / 2, 0);
  const g = merge([tint(cyl, color), tint(s0, color), tint(s1, color)]);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), B.clone().sub(A).normalize()));
  g.translate((A.x + B.x) / 2, (A.y + B.y) / 2, (A.z + B.z) / 2);
  return g;
}

export interface FigureStyle {
  coat: THREE.ColorRepresentation;
  trousers: THREE.ColorRepresentation;
  head: THREE.ColorRepresentation;
  /** beanie / hood / hair */
  hat: THREE.ColorRepresentation;
  boots?: THREE.ColorRepresentation;
  /** 1 = long padded parka, 0 = light clothes */
  bulk?: number;
  hood?: boolean;
}

/**
 * Small, stylised person (≈1.75 m, facing -z). Deliberately simple and mostly seen from
 * behind or at a distance: a clean silhouette reads better than an uncanny face.
 */
export function createFigure(pose: 'stand' | 'bend' | 'sit', s: FigureStyle): THREE.BufferGeometry {
  const b = s.bulk ?? 0.5;
  const boots = s.boots ?? 0x16130f;
  const parts: THREE.BufferGeometry[] = [];
  const torsoProfile = (h: number) =>
    [
      [0.0, 0],
      [0.17 + b * 0.05, 0],
      [0.18 + b * 0.05, h * 0.25],
      [0.165 + b * 0.05, h * 0.55],
      [0.19 + b * 0.05, h * 0.82],
      [0.13 + b * 0.04, h * 0.96],
      [0.06, h * 1.02],
      [0.0, h * 1.02],
    ].map(([x, y]) => new THREE.Vector2(x, y));
  const torso = (h: number) => tint(new THREE.LatheGeometry(torsoProfile(h), 16).scale(1, 1, 0.74), s.coat);
  const head = () => {
    const g = [tint(new THREE.SphereGeometry(0.1, 14, 12).scale(0.92, 1.12, 1), s.head), tint(new THREE.SphereGeometry(0.116, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.56).scale(0.96, 1.08, 1.03).rotateX(0.28).translate(0, 0.012, 0.008), s.hat)];
    if (s.hood) g.push(tint(new THREE.TorusGeometry(0.115, 0.045, 8, 16).rotateX(Math.PI / 2.3).translate(0, -0.1, 0.03), s.coat));
    return merge(g);
  };
  if (pose === 'stand') {
    const hip = 0.86 - b * 0.12;
    parts.push(limb([-0.09, hip + 0.08, 0], [-0.11, 0.09, 0.01], 0.085, 0.055, s.trousers), limb([0.09, hip + 0.08, 0], [0.12, 0.09, -0.03], 0.085, 0.055, s.trousers));
    parts.push(limb([-0.11, 0.06, 0.03], [-0.115, 0.05, -0.12], 0.055, 0.045, boots), limb([0.12, 0.06, 0], [0.13, 0.05, -0.15], 0.055, 0.045, boots));
    parts.push(torso(1.47 - hip).translate(0, hip, 0));
    parts.push(limb([-0.21, 1.36, 0], [-0.27, 1.1, 0.03], 0.062 + b * 0.02, 0.055 + b * 0.015, s.coat), limb([-0.27, 1.1, 0.03], [-0.17, 0.95, -0.14], 0.055 + b * 0.015, 0.045, s.coat));
    parts.push(limb([0.21, 1.36, 0], [0.28, 1.1, 0.02], 0.062 + b * 0.02, 0.055 + b * 0.015, s.coat), limb([0.28, 1.1, 0.02], [0.18, 0.96, -0.15], 0.055 + b * 0.015, 0.045, s.coat));
    parts.push(head().rotateX(-0.05).translate(0, 1.63, -0.02));
  } else if (pose === 'bend') {
    parts.push(limb([-0.09, 0.9, 0.12], [-0.13, 0.09, 0.0], 0.085, 0.055, s.trousers), limb([0.09, 0.9, 0.12], [0.14, 0.09, 0.2], 0.085, 0.055, s.trousers));
    parts.push(limb([-0.13, 0.06, 0.03], [-0.13, 0.05, -0.12], 0.055, 0.045, boots), limb([0.14, 0.06, 0.23], [0.14, 0.05, 0.08], 0.055, 0.045, boots));
    parts.push(torso(0.62).rotateX(-0.72).translate(0, 0.88, 0.12));
    parts.push(limb([-0.2, 1.3, -0.24], [-0.24, 1.03, -0.4], 0.062, 0.052, s.coat), limb([-0.24, 1.03, -0.4], [-0.14, 0.93, -0.62], 0.052, 0.042, s.coat));
    parts.push(limb([0.2, 1.3, -0.24], [0.26, 1.05, -0.36], 0.062, 0.052, s.coat), limb([0.26, 1.05, -0.36], [0.2, 0.92, -0.6], 0.052, 0.042, s.coat));
    parts.push(head().rotateX(-0.6).translate(0, 1.47, -0.43));
  } else {
    parts.push(limb([-0.1, 0.5, 0], [-0.13, 0.5, -0.42], 0.085, 0.07, s.trousers), limb([-0.13, 0.5, -0.42], [-0.14, 0.09, -0.4], 0.065, 0.05, s.trousers));
    parts.push(limb([0.1, 0.5, 0], [0.15, 0.52, -0.4], 0.085, 0.07, s.trousers), limb([0.15, 0.52, -0.4], [0.16, 0.09, -0.48], 0.065, 0.05, s.trousers));
    parts.push(limb([-0.14, 0.06, -0.38], [-0.14, 0.05, -0.54], 0.055, 0.045, boots), limb([0.16, 0.06, -0.46], [0.16, 0.05, -0.62], 0.055, 0.045, boots));
    parts.push(torso(0.64).rotateX(-0.12).translate(0, 0.44, 0.04));
    parts.push(limb([-0.21, 0.98, -0.06], [-0.27, 0.74, -0.12], 0.06, 0.05, s.coat), limb([-0.27, 0.74, -0.12], [-0.1, 0.64, -0.32], 0.05, 0.042, s.coat));
    parts.push(limb([0.21, 0.98, -0.06], [0.27, 0.74, -0.12], 0.06, 0.05, s.coat), limb([0.27, 0.74, -0.12], [0.1, 0.64, -0.32], 0.05, 0.042, s.coat));
    parts.push(head().rotateX(-0.1).translate(0, 1.24, -0.1));
  }
  return merge(parts);
}
