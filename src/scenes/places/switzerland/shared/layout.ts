import * as THREE from 'three';

/**
 * Shared site plan of the Iseltwald-like village used by the lake scene and by the view out
 * of the café window. World units are metres; +y up. The lake runs along z: up-lake (toward
 * the snow massif) is -z, the village sits on the east shore (x > 0 is inland) on a small
 * round peninsula ("the lobe").
 *
 * Compass convention of the Atmosphere: azimuth 0 = +z, 90 = +x, 180 = -z, 270 = -x.
 */

export const WL = 564;

/** peninsula: circle smooth-unioned with the shore */
export const LOBE = { x: -25, z: 25, r: 70 };
/** centre of the flattened village terrace (terrain detail is suppressed around it) */
export const VILLAGE = { x: 0, z: 10 };

const dirFromAz = (az: number) => new THREE.Vector2(Math.sin((az * Math.PI) / 180), Math.cos((az * Math.PI) / 180));

/** the jetty points up-lake at azimuth 195 (hero view direction) */
export const HERO_AZ = 195;
const jd = dirFromAz(HERO_AZ);
export const JETTY = {
  /** shore end (deck starts a little inland) */
  root: new THREE.Vector2(-43.2, -39.5),
  dir: jd,
  /** screen-right when looking along the jetty */
  right: new THREE.Vector2(-jd.y, jd.x),
  length: 37,
  width: 2.3,
  deckY: WL + 0.92,
};

export const along = (base: THREE.Vector2, f: number, r: number) =>
  new THREE.Vector2(base.x + JETTY.dir.x * f + JETTY.right.x * r, base.y + JETTY.dir.y * f + JETTY.right.y * r);

/** rotation about +y that turns local -z into the given horizontal direction (three.js yaw) */
export const yawOf = (dir: THREE.Vector2) => Math.atan2(-dir.x, -dir.y);

/** key places (x, z) */
export const SITE = {
  stop0: along(JETTY.root, -10.5, 0.2),
  boathouse: along(JETTY.root, -4.0, -8.4),
  boatman: along(JETTY.root, -5.4, -3.4),
  chapel: new THREE.Vector2(-71.5, -24.5),
  cafe: new THREE.Vector2(-22.5, -36.5),
  station: new THREE.Vector2(22, -112),
};

/**
 * Art-directed sun path. The elevation follows the shared Atmosphere mapping (so `night` etc.
 * stay consistent across the game), but the azimuth sweeps only ±45° around a noon direction
 * over the west wall: the morning sun rakes in from the side-rear (az ≈ 270), and the evening
 * sun sets down-lake (az ≈ 335) — opposite the snow massif, which therefore catches alpenglow.
 */
export const SUN = { peak: 46, noonAz: 291, rate: 7.5 };
export function sunAt(hours: number): { elev: number; az: number } {
  const a = ((hours - 6) / 12) * Math.PI;
  const s = Math.sin(a);
  const elev = s >= 0 ? s * SUN.peak : s * Math.max(30, SUN.peak * 0.9);
  // after dusk keep travelling so the night side is consistent
  const az = SUN.noonAz + (hours - 12) * SUN.rate;
  return { elev, az };
}
