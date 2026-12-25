import type { TerrainProfile } from './terrain';

/**
 * A glacial lake valley in the Bernese-Oberland manner, shared by the lakeside village, the
 * mountain train and the fly-over. The lake runs along z; the village shore is at x ≈ 0,
 * inland is +x, and a massif of 4000 m peaks closes the valley toward -z.
 */
export const VALLEY_WATER = 564;
const TRACK_D = 96;

/** Lake centre line and half width (JS mirror of the GLSL below). */
export const lakeCx = (z: number) => -760 + 420 * Math.sin(z / 2900);
export const lakeHalf = (z: number) => 760 + 150 * Math.sin(z / 1700 + 1.2) - 150 * Math.sin(1.2);
/** x of the village-side shoreline at z */
export const shoreX = (z: number) => lakeCx(z) + lakeHalf(z);
export const trackX = (z: number) => shoreX(z) + TRACK_D;

export const VALLEY: TerrainProfile = {
  name: 'valley',
  waterLevel: VALLEY_WATER,
  range: [420, 4600],
  fineSize: 9000,
  coarseSize: 56000,
  water: { shallow: 0x86ead2, deep: 0x1f9a98, absorb: 0.16, waves: 0.2, foam: 0.12 },
  macro: /* glsl */ `
float wrMacroH(vec2 p){
  float z = p.y;
  float cx = -760.0 + 420.0 * sin(z / 2900.0);
  float hw = 760.0 + 150.0 * sin(z / 1700.0 + 1.2) - 150.0 * sin(1.2);
  // the lake ends up-valley and down-valley
  float ends = smoothstep(-7400.0, -5600.0, z) * (1.0 - smoothstep(6800.0, 9000.0, z));
  float d = abs(p.x - cx) - hw * mix(0.12, 1.0, ends);
  float east = step(cx, p.x);
  // lake bed / shore terrace
  float bed = 564.0 - 1.2 - 80.0 * smoothstep(0.0, 260.0, -d) - 7.0 * smoothstep(0.0, 30.0, -d);
  float terr = 564.0 + 1.5 * smoothstep(0.0, 10.0, d) + 0.035 * max(d, 0.0);
  terr = mix(565.8 + 0.02 * max(d, 0.0), terr, ends);
  float land = mix(bed, terr, smoothstep(-3.0, 3.0, d));
  // valley walls
  vec2 q = p / 7000.0 + vec2(5.3, 2.1);
  vec3 n = wrFbmD(q, 5, 0.42);
  float wallStart = mix(150.0, 270.0, east) + 180.0 * (snoise(p / 900.0) - 0.4);
  float w = max(d - wallStart, 0.0);
  float ramp = 1.0 - exp(-w / 1500.0);
  float crest = mix(1500.0, 2700.0, smoothstep(0.25, 0.75, n.x)) + 500.0 * smoothstep(3500.0, 9000.0, w);
  float wall = ramp * crest;
  // steep cliff band above the pastures
  float bandN = smoothstep(0.35, 0.75, snoise(p / 1500.0 + 21.0));
  wall += 330.0 * bandN * smoothstep(420.0, 640.0, w + 420.0 * (snoise(p / 480.0 + 9.0) - 0.5));
  vec2 grad = n.yz * 0.6 + vec2(sign(p.x - cx) * 1.1, 0.0) * exp(-w / 2600.0);
  vec3 er = wrErosion(p / 1900.0, grad, 1.9, 2.4, 5);
  wall += (er.x - 0.1) * mix(0.0, 520.0, smoothstep(60.0, 1700.0, w)) * (1.0 - 0.6 * smoothstep(-7000.0, -10500.0, z));
  // ridged high ground
  float rid = wrFbmR(p / 5200.0 + 3.7, 6.0);
  wall += (rid - 0.45) * 1100.0 * smoothstep(900.0, 3600.0, w);
  // head of the valley: the great massif
  float hz = smoothstep(-7200.0, -13500.0, z);
  float mass = hz * (900.0 + 2500.0 * wrFbmR(p / 7600.0 + 1.9, 7.0)) * (0.7 + 0.5 * snoise(p / 5200.0 + 4.0));
  vec3 er2 = wrErosion(p / 3400.0 + 7.0, n.yz, 1.6, 1.7, 4);
  mass += hz * er2.x * 420.0;
  return max(land + max(wall, 0.0) + max(mass, 0.0), 430.0);
}`,
  detail: /* glsl */ `
float wrDetailH(vec2 p, float minWave, float baseH, float slope){
  float d = wrFbm(p / 34.0, wrOct(34.0, minWave)) - 0.45;
  float calm = smoothstep(uWaterLevel + 4.0, uWaterLevel + 60.0, baseH);
  return d * mix(mix(0.22, 1.4, calm), 13.0, smoothstep(0.10, 0.5, slope));
}`,
  surface: /* glsl */ `
uniform float uSnowLine;
void wrSurface(inout WrSurface s){
  vec2 p = s.pos.xz;
  float n0 = snoise(p * 0.0011 + 3.0);
  float n1 = snoise(p * 0.0045);
  float n2 = snoise(p * 0.028);
  float n3 = snoise(p * 0.21);
  float n4 = snoise(p * 1.7);
  float nearK = 1.0 - smoothstep(60.0, 420.0, s.dist);
  // rock: pale limestone, darker streaks down the fall line, tilted strata
  float strata = snoise(vec2((s.h + p.x * 0.10 + n1 * 120.0) * 0.055, n1 * 4.0)) * 0.6 + snoise(p * 0.09 + s.h * 0.03) * 0.4;
  float streak = snoise(vec2(dot(p, vec2(0.05, 0.043)), s.h * 0.004));
  vec3 rock = mix(vec3(0.115, 0.115, 0.125), vec3(0.34, 0.325, 0.305), clamp(0.18 + 0.5 * strata + 0.35 * streak, 0.0, 1.0));
  // meadow
  vec3 grass = mix(vec3(0.050, 0.098, 0.022), vec3(0.108, 0.150, 0.036), n1 * 0.55 + n2 * 0.45);
  grass = mix(grass, vec3(0.20, 0.19, 0.075), smoothstep(1500.0, 2150.0, s.h) * 0.85);
  grass *= 0.86 + 0.28 * n4;
  // forest: solid belts with meadow clearings; crowns lit from the sun side so they read as volume
  float treeLine = 1780.0 + (n0 - 0.5) * 380.0;
  float belt = n0 * 0.55 + n1 * 0.45 + smoothstep(0.10, 0.30, s.slopeLo) * 0.30;
  float fm = smoothstep(0.50, 0.57, belt + (n3 - 0.5) * 0.07 + (n2 - 0.5) * 0.10);
  fm *= 1.0 - smoothstep(treeLine - 170.0, treeLine, s.h + (n2 - 0.5) * 160.0);
  fm *= 1.0 - smoothstep(0.42, 0.60, s.slopeLo);
  fm *= smoothstep(uWaterLevel + 5.0, uWaterLevel + 16.0, s.h);
  float fw = clamp(7.0 / max(s.mw, 0.01), 0.0, 1.0);
  vec2 cp = p / 7.0;
  vec3 cr = noised(cp) * vec3(1.0, 1.0, 1.0);
  float crown = mix(0.5, cr.x, fw);
  vec3 fn = normalize(s.nLo + vec3(-cr.y, 0.0, -cr.z) * 0.55 * fw);
  vec3 forest = mix(vec3(0.010, 0.026, 0.013), vec3(0.040, 0.075, 0.028), crown * 0.75 + n2 * 0.25);
  forest = mix(forest, vec3(0.060, 0.082, 0.024), smoothstep(0.62, 0.8, n3) * 0.35);

  float rk = smoothstep(0.34, 0.52, s.slope + (n3 - 0.5) * 0.10);
  vec3 col = mix(grass, rock, rk);
  float high = smoothstep(1900.0, 2350.0, s.h + (n1 - 0.5) * 300.0);
  col = mix(col, vec3(0.23, 0.22, 0.21) * (0.8 + 0.4 * n4), high * (1.0 - rk) * 0.85);
  col = mix(col, forest, fm);
  s.n = normalize(mix(s.n, fn, fm));
  // gravel beach
  float shore = 1.0 - smoothstep(uWaterLevel + 0.25, uWaterLevel + 1.3, s.h + (n3 - 0.5) * 0.5);
  vec3 peb = vec3(0.27, 0.26, 0.24) * (0.6 + 0.8 * mix(0.5, snoise(p * 9.0), nearK));
  col = mix(col, peb, shore);

  float snowLine = uSnowLine + (n0 - 0.5) * 420.0 + (n2 - 0.5) * 150.0;
  float snow = smoothstep(snowLine - 160.0, snowLine + 200.0, s.h + (n3 - 0.5) * 80.0);
  snow *= 1.0 - smoothstep(0.46, 0.72, s.slope + (n4 - 0.5) * 0.08 - smoothstep(2600.0, 3600.0, s.h) * 0.10);
  col = mix(col, vec3(0.84, 0.88, 0.94), snow);
  s.snow = snow;
  s.spec = snow * 0.25;
  s.rough = mix(1.0, 0.6, snow);
  s.albedo = col;
}`,
  uniforms: { uSnowLine: { value: 2050 } },
};
