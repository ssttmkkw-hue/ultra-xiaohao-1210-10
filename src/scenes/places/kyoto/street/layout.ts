/**
 * Yasaka-dōri layout. The lane climbs toward -z on a constant grade, so the whole street
 * lies in one tilted plane (which is what lets a single planar mirror give exact wet
 * reflections), and drifts gently left, then bends right around the pagoda precinct.
 */
export const SLOPE = 0.046;
/** half width of the paved lane (façade to façade ≈ 4.7 m) */
export const HW = 2.35;

export const gy = (z: number) => -z * SLOPE;
/** lane centre line */
export const cx = (z: number) => 2.2 * Math.sin((z + 10) * 0.028) + 0.02 * Math.max(-z - 92, 0) ** 2;
export const dcx = (z: number) => (cx(z + 0.25) - cx(z - 0.25)) / 0.5;

/** GLSL twin of cx() for analytic canyon shadows */
export const LANE_GLSL = /* glsl */ `
float kyLaneX(float z){ float b = max(-z - 92.0, 0.0); return 2.2 * sin((z + 10.0) * 0.028) + 0.02 * b * b; }
`;

export const PAGODA = { x: -5.0, z: -118 };
/** the hidden passage on the right-hand side */
export const ALLEY = { z0: -25.25, z1: -24.0, depth: 9.2 };
/** side street on the left near the start */
export const SIDE_ST = { z0: 3.7, z1: 7.3, depth: 11 };
