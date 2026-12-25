import * as THREE from 'three';
import { DEG, latLonToVec3 } from '@/core/math';

export interface LatLon {
  lat: number;
  lon: number;
}

/** lat/lon (degrees) → point on the sphere of radius r. Same convention as the equirectangular textures. */
export function toVec3(lat: number, lon: number, r = 1, out = new THREE.Vector3()): THREE.Vector3 {
  const [x, y, z] = latLonToVec3(lat, lon, r);
  return out.set(x, y, z);
}

export function wrapLon(lon: number) {
  return ((((lon + 180) % 360) + 360) % 360) - 180;
}

/** Shortest signed longitude difference b − a, in degrees. */
export function lonDelta(a: number, b: number) {
  return wrapLon(b - a);
}

/** Great-circle angle between two points, radians. */
export function angleBetween(a: LatLon, b: LatLon) {
  const va = toVec3(a.lat, a.lon);
  const vb = toVec3(b.lat, b.lon);
  return va.angleTo(vb);
}

export function vecToLatLon(v: THREE.Vector3): LatLon {
  const n = v.clone().normalize();
  const lat = Math.asin(Math.max(-1, Math.min(1, n.y))) / DEG;
  // inverse of latLonToVec3: x = -sinφ·cosθ, z = sinφ·sinθ, θ = lon + 180°
  const lon = Math.atan2(n.z, -n.x) / DEG - 180;
  return { lat, lon: wrapLon(lon) };
}

/**
 * Sub-solar point for a given instant (NOAA low-precision solar position):
 * the latitude is the sun's declination (seasons), the longitude follows UTC
 * time corrected by the equation of time. Accurate to a fraction of a degree —
 * the day/night line on the globe is where it really is right now.
 */
export function subsolarPoint(date: Date): LatLon {
  const start = Date.UTC(date.getUTCFullYear(), 0, 1);
  const dayOfYear = Math.floor((date.getTime() - start) / 86400000) + 1;
  const hours = date.getUTCHours() + date.getUTCMinutes() / 60 + date.getUTCSeconds() / 3600;
  const g = ((2 * Math.PI) / 365) * (dayOfYear - 1 + (hours - 12) / 24);
  const eqTime =
    229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g)); // minutes
  const decl =
    0.006918 -
    0.399912 * Math.cos(g) +
    0.070257 * Math.sin(g) -
    0.006758 * Math.cos(2 * g) +
    0.000907 * Math.sin(2 * g) -
    0.002697 * Math.cos(3 * g) +
    0.00148 * Math.sin(3 * g); // radians
  const lon = -15 * (hours - 12 + eqTime / 60);
  return { lat: decl / DEG, lon: wrapLon(lon) };
}

/**
 * Great-circle arc lifted above the surface. Height grows with the distance
 * travelled so that long hauls read as grand gestures and short hops stay low.
 */
export function arcPoints(from: LatLon, to: LatLon, segments: number): { points: THREE.Vector3[]; angle: number; lift: number } {
  const a = toVec3(from.lat, from.lon);
  const b = toVec3(to.lat, to.lon);
  let angle = a.angleTo(b);
  // antipodal / identical points: nudge so the slerp stays well defined
  if (angle < 1e-4) angle = 1e-4;
  const lift = 0.012 + 0.2 * Math.pow(angle / Math.PI, 0.9);
  const sinA = Math.sin(angle);
  const points: THREE.Vector3[] = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const p = new THREE.Vector3();
    if (sinA < 1e-4) p.copy(a);
    else {
      const wa = Math.sin((1 - t) * angle) / sinA;
      const wb = Math.sin(t * angle) / sinA;
      p.set(a.x * wa + b.x * wb, a.y * wa + b.y * wb, a.z * wa + b.z * wb).normalize();
    }
    const h = Math.sin(Math.PI * t);
    p.multiplyScalar(1.003 + lift * Math.pow(h, 0.85));
    points.push(p);
  }
  return { points, angle, lift };
}
