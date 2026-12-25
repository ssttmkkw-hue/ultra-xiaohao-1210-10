import type { TerrainProfile } from './terrain';

/**
 * Landscape "biomes". Each profile is a height function + a surface (material) function.
 * Heights are metres. Keep `range` generous — it is only used for CPU height baking.
 */

export const ALPS: TerrainProfile = {
  name: 'alps',
  waterLevel: 560,
  range: [0, 5200],
  water: { shallow: 0x3fb3a6, deep: 0x0a3d4a, absorb: 0.05, waves: 0.35, foam: 0.25 },
  macro: /* glsl */ `
float wrMacroH(vec2 p){
  const float TILE = 9000.0;
  vec2 q = p / TILE + vec2(3.7, 1.2);
  vec3 n = wrFbmD(q, 4, 0.36) / 0.77;            // value 0..1 + gradient
  float m = snoise(p / 38000.0 + 11.3);          // massifs vs. lowlands
  float shaped = smoothstep(0.16, 0.92, n.x);
  float baseH = 430.0 + pow(shaped, 1.35) * mix(2300.0, 3800.0, m);
  // erosion: gullies and aretes running down the fall line, stronger on high ground
  vec3 er = wrErosion(q * 4.0, n.yz, 2.6, 2.8, 5);
  float strength = mix(110.0, 560.0, smoothstep(650.0, 2500.0, baseH));
  return baseH + (er.x - 0.25) * strength;
}`,
  detail: /* glsl */ `
float wrDetailH(vec2 p, float minWave, float baseH, float slope){
  float d = wrFbm(p / 40.0, wrOct(40.0, minWave)) - 0.42;
  return d * mix(1.5, 11.0, smoothstep(0.12, 0.5, slope));
}`,
  surface: /* glsl */ `
void wrSurface(inout WrSurface s){
  vec2 p = s.pos.xz;
  float n1 = snoise(p * 0.0021);
  float n2 = snoise(p * 0.031);
  float n3 = snoise(p * 0.37);
  float n4 = snoise(p * 2.9);
  // rock: cool grey limestone/gneiss with tilted strata
  float strata = snoise(vec2((s.h + n1 * 260.0 + p.x * 0.12) * 0.045, n1 * 5.0));
  vec3 rock = mix(vec3(0.165, 0.16, 0.16), vec3(0.36, 0.34, 0.32), 0.25 + 0.5 * strata + 0.25 * n3);
  rock = mix(rock, vec3(0.30, 0.25, 0.20), smoothstep(0.55, 0.9, n2) * 0.5);
  // meadow: yellow-green alpine grass, darker and lusher lower down
  vec3 grass = mix(vec3(0.085, 0.145, 0.035), vec3(0.20, 0.25, 0.07), n2 * 0.7 + n4 * 0.3);
  grass = mix(grass, vec3(0.26, 0.24, 0.10), smoothstep(1700.0, 2200.0, s.h));
  // conifer forest: very dark, clumpy
  float treeLine = 1820.0 + (n1 - 0.5) * 320.0;
  float forestMask = smoothstep(0.42, 0.6, snoise(p * 0.006) * 0.6 + n2 * 0.5)
                   * (1.0 - smoothstep(treeLine - 160.0, treeLine, s.h))
                   * (1.0 - smoothstep(0.32, 0.5, s.slopeLo))
                   * smoothstep(uWaterLevel + 2.0, uWaterLevel + 14.0, s.h);
  float crowns = snoise(p * 0.55) * 0.6 + n4 * 0.4;
  vec3 forest = mix(vec3(0.018, 0.045, 0.022), vec3(0.055, 0.10, 0.04), crowns);

  vec3 col = mix(grass, rock, smoothstep(0.22, 0.42, s.slope + (n3 - 0.5) * 0.12));
  // scree fans: mid-grey, only where it is steep-ish and high
  col = mix(col, vec3(0.30, 0.29, 0.28), smoothstep(1900.0, 2400.0, s.h) * (1.0 - smoothstep(0.3, 0.5, s.slope)) * 0.7);
  col = mix(col, forest, forestMask);
  s.rough = 1.0;

  // shoreline: pale gravel just above the water
  float shore = 1.0 - smoothstep(uWaterLevel + 0.5, uWaterLevel + 5.0, s.h);
  col = mix(col, vec3(0.34, 0.33, 0.30), shore * 0.8);

  // snow: altitude with noisy line, sheds off steep faces, lingers in gullies
  float snowLine = 2230.0 + (n1 - 0.5) * 420.0 + (n2 - 0.5) * 130.0;
  float snow = smoothstep(snowLine - 120.0, snowLine + 260.0, s.h + (n3 - 0.5) * 90.0);
  snow *= 1.0 - smoothstep(0.50, 0.78, s.slope + (n4 - 0.5) * 0.10);
  // patchy first snow below the line on shaded flat ground
  snow = max(snow, smoothstep(snowLine - 520.0, snowLine - 120.0, s.h) * smoothstep(0.62, 0.8, n2) * (1.0 - smoothstep(0.2, 0.4, s.slope)) * 0.85);
  col = mix(col, vec3(0.86, 0.89, 0.93), snow);
  s.snow = snow;
  s.spec = snow * 0.35;
  s.rough = mix(1.0, 0.55, snow);
  s.albedo = col;
}`,
};

/** A sea of sand: long asymmetric crests with fine wind ripples. */
export const DUNES: TerrainProfile = {
  name: 'dunes',
  waterLevel: null,
  range: [300, 900],
  fineSize: 9000,
  coarseSize: 60000,
  macro: /* glsl */ `
float duneRidge(vec2 p){ float n = snoise(p); float r = 1.0 - abs(n * 2.0 - 1.0); return r * r; }
float wrMacroH(vec2 p){
  vec2 w = p + 260.0 * (vec2(snoise(p / 1300.0), snoise(p / 1300.0 + 7.0)) - 0.5) * 2.0;
  mat2 m = mat2(0.85, 0.52, -0.52, 0.85);
  vec2 q = m * w;
  float big = duneRidge(q / vec2(1250.0, 3400.0));
  float mid = duneRidge(q / vec2(520.0, 1300.0) + 3.1);
  float base = snoise(p / 6000.0) * 160.0;
  float h = 380.0 + base + big * 210.0 + mid * 62.0 * (0.35 + big) + duneRidge(q / vec2(190.0, 420.0) + 9.0) * 14.0;
  float d = length(p) ;
  float mesa = smoothstep(0.62, 0.70, snoise(p / 9000.0 + 11.0)) * smoothstep(7000.0, 14000.0, d);
  return h + mesa * (260.0 + 60.0 * snoise(p / 500.0));
}`,
  detail: /* glsl */ `
float wrDetailH(vec2 p, float minWave, float baseH, float slope){
  float r = 0.0;
  if (minWave < 5.0) r += sin(dot(p, vec2(0.95, 0.5)) + snoise(p * 0.03) * 9.0) * 0.06 * (1.0 - minWave / 5.0) * (1.0 - smoothstep(0.1, 0.2, slope));
  return r + (snoise(p / 60.0) - 0.5) * 2.4;
}`,
  surface: /* glsl */ `
void wrSurface(inout WrSurface s){
  vec2 p = s.pos.xz;
  vec3 a = vec3(0.50, 0.27, 0.115), b = vec3(0.62, 0.38, 0.19);
  vec3 col = mix(a, b, snoise(p * 0.0012) * 0.6 + snoise(p * 0.02) * 0.4);
  col = mix(col, vec3(0.26, 0.13, 0.075), smoothstep(0.30, 0.45, s.slopeLo));
  s.albedo = col; s.spec = 0.03; s.rough = 0.9;
}`,
};

/** Volcanic islands scattered over a warm sea. */
export const ISLES: TerrainProfile = {
  name: 'isles',
  waterLevel: 0,
  range: [-160, 1500],
  fineSize: 16000,
  coarseSize: 90000,
  water: { shallow: 0x6fe3cf, deep: 0x0b4f78, absorb: 0.085, waves: 0.45, foam: 0.6 },
  macro: /* glsl */ `
float wrMacroH(vec2 p){
  vec2 w = p + 700.0 * (vec2(snoise(p / 2600.0 + 3.0), snoise(p / 2600.0 + 19.0)) - 0.5);
  float m = wrFbmR(w / 9000.0 + vec2(0.35, 0.8), 3.0) * 0.55 + snoise(w / 6200.0 + 4.0) * 0.45;
  float land = smoothstep(0.50, 0.80, m);
  float h = -90.0 + 120.0 * smoothstep(0.36, 0.52, m) + land * 760.0;
  vec3 n = wrFbmD(p / 2600.0, 4, 0.5);
  vec3 er = wrErosion(p / 1100.0, n.yz * 1.4, 2.0, 2.2, 5);
  h += land * (er.x * 300.0 + (n.x - 0.5) * 420.0);
  // cliffs at the shore
  h += 38.0 * smoothstep(3.0, 26.0, h) * smoothstep(0.42, 0.6, snoise(p / 1500.0));
  return clamp(h, -150.0, 1450.0);
}`,
  detail: /* glsl */ `
float wrDetailH(vec2 p, float minWave, float baseH, float slope){
  float d = wrFbm(p / 40.0, wrOct(40.0, minWave)) - 0.45;
  return d * mix(1.5, 16.0, smoothstep(0.12, 0.5, slope)) * smoothstep(-2.0, 12.0, baseH);
}`,
  surface: /* glsl */ `
uniform float uSnowy;
void wrSurface(inout WrSurface s){
  vec2 p = s.pos.xz;
  float n1 = snoise(p * 0.004), n2 = snoise(p * 0.03), n3 = snoise(p * 0.2);
  vec3 rock = mix(vec3(0.10, 0.075, 0.06), vec3(0.27, 0.215, 0.17), snoise(vec2(s.h * 0.05 + n1 * 5.0, n1 * 3.0)));
  vec3 green = mix(vec3(0.022, 0.060, 0.016), vec3(0.085, 0.125, 0.030), n1 * 0.5 + n2 * 0.3 + n3 * 0.2);
  vec3 col = mix(green, rock, smoothstep(0.32, 0.5, s.slope + (n3 - 0.5) * 0.1));
  float sand = 1.0 - smoothstep(2.0, 6.0, s.h + (n2 - 0.5) * 3.0);
  col = mix(col, vec3(0.62, 0.53, 0.40), sand * (1.0 - smoothstep(0.2, 0.4, s.slope)));
  float sn = uSnowy * smoothstep(120.0, 380.0, s.h + (n1 - 0.5) * 260.0) * (1.0 - smoothstep(0.3, 0.5, s.slope));
  col = mix(mix(col, vec3(0.09, 0.08, 0.07), uSnowy * 0.6), vec3(0.8, 0.85, 0.92), sn);
  s.snow = sn;
  s.albedo = col;
}`,
  uniforms: { uSnowy: { value: 0 } },
};

/** Shared by the two lowlands: a patchwork of fields, each with its own crop and plough direction. */
const FIELDS = /* glsl */ `
float cropHash(vec2 p){ p = fract(p * vec2(0.1031, 0.1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
vec3 cropField(vec2 p, out float hedge){
  vec2 w = p + 90.0 * (vec2(snoise(p / 900.0), snoise(p / 900.0 + 31.0)) - 0.5);
  float a = floor(snoise(p / 5200.0 + 5.0) * 4.0) * 0.55 + 0.2;
  w = mat2(cos(a), -sin(a), sin(a), cos(a)) * w;
  float row = floor(w.y / 260.0);
  vec2 g = vec2(w.x / mix(210.0, 520.0, cropHash(vec2(row, 3.0))) + cropHash(vec2(row, 7.0)) * 9.0, w.y / 260.0);
  vec2 id = floor(g), f = fract(g);
  float k = cropHash(id + 11.0), t = cropHash(id + 47.0);
  vec3 c = k < 0.34 ? vec3(0.085, 0.125, 0.032) : k < 0.56 ? vec3(0.32, 0.25, 0.105) : k < 0.74 ? vec3(0.14, 0.165, 0.05) : k < 0.88 ? vec3(0.185, 0.125, 0.075) : vec3(0.40, 0.34, 0.07);
  c *= 0.8 + 0.4 * t;
  c *= 0.93 + 0.07 * sin((t < 0.5 ? w.x : w.y) * 0.55);
  float e = min(min(f.x, 1.0 - f.x) * 330.0, min(f.y, 1.0 - f.y) * 260.0);
  hedge = (1.0 - smoothstep(4.0, 10.0, e)) * step(0.4, cropHash(id + 5.0));
  return c;
}`;

const RIVER = (name: string) => /* glsl */ `float ${name}(vec2 p){
  float c = 1500.0 * sin(p.y / 2300.0) + 700.0 * sin(p.y / 1050.0 + 1.7) + 260.0 * (snoise(p / 1600.0) - 0.5) + 700.0;
  return abs(p.x - c) / sqrt(1.0 + pow(0.65 * cos(p.y / 2300.0) + 0.66 * cos(p.y / 1050.0 + 1.7), 2.0));
}`;

/** Paris basin: rolling farmland, dark woods and a slow river in wide loops. */
export const PLAIN: TerrainProfile = {
  name: 'plain',
  waterLevel: 0,
  range: [-30, 260],
  fineSize: 16000,
  coarseSize: 90000,
  water: { shallow: 0x6f8f72, deep: 0x23413f, absorb: 0.3, waves: 0.12, foam: 0.0 },
  macro: /* glsl */ `
${RIVER("riverD")}
float wrMacroH(vec2 p){
  float d = riverD(p);
  float hills = 16.0 + 95.0 * pow(snoise(p / 5200.0 + 2.0), 1.6) + 34.0 * snoise(p / 1700.0 + 9.0);
  return mix(-9.0, 5.0 + hills * smoothstep(120.0, 1900.0, d), smoothstep(62.0, 92.0, d));
}`,
  detail: /* glsl */ `
float wrDetailH(vec2 p, float minWave, float baseH, float slope){
  float wood = smoothstep(0.60, 0.63, snoise(p * 0.00085 + 3.0) * 0.8 + snoise(p * 0.006) * 0.2) * smoothstep(4.0, 9.0, baseH);
  return wood * (9.0 + 7.0 * snoise(p * 0.09));
}`,
  surface: FIELDS + RIVER('riverS') + /* glsl */ `
void wrSurface(inout WrSurface s){
  vec2 p = s.pos.xz;
  float hedge;
  vec3 col = cropField(p, hedge);
  float n = snoise(p * 0.09), wood = smoothstep(0.60, 0.63, snoise(p * 0.00085 + 3.0) * 0.8 + snoise(p * 0.006) * 0.2);
  vec3 tree = mix(vec3(0.016, 0.034, 0.012), vec3(0.07, 0.10, 0.028), n);
  col = mix(col, tree, max(wood, hedge * 0.9));
  // villages: a scatter of pale walls and slate along the river
  float d = riverS(p), v = smoothstep(0.66, 0.72, snoise(p * 0.0016 + 21.0)) * (1.0 - wood) * smoothstep(110.0, 160.0, d);
  vec2 h = floor(p / 17.0);
  float b = cropHash(h);
  col = mix(col, b > 0.62 ? mix(vec3(0.42, 0.37, 0.30), vec3(0.20, 0.15, 0.13), step(0.8, b)) : tree * 1.6, v);
  col = mix(col, vec3(0.10, 0.12, 0.05), 1.0 - smoothstep(90.0, 135.0, d));
  s.albedo = col; s.rough = 1.0;
}`,
};

/** The Venetian lagoon: salt marsh cut by winding channels, sand bars, farmland behind. */
export const LAGOON: TerrainProfile = {
  name: 'lagoon',
  waterLevel: 0,
  range: [-30, 60],
  fineSize: 16000,
  coarseSize: 90000,
  water: { shallow: 0x7fb8a0, deep: 0x1f5a62, absorb: 0.32, waves: 0.18, foam: 0.05 },
  macro: /* glsl */ `
float wrMacroH(vec2 p){
  vec2 w = p + 420.0 * (vec2(snoise(p / 1500.0), snoise(p / 1500.0 + 17.0)) - 0.5);
  float n = snoise(w / 2700.0 + 6.0) * 0.62 + snoise(w / 900.0) * 0.38;
  float c1 = abs(snoise(w / 1300.0 + 40.0) - 0.5), c2 = abs(snoise(w / 420.0 + 70.0) - 0.5);
  float marsh = smoothstep(0.50, 0.58, n) * smoothstep(0.012, 0.045, c1) * smoothstep(0.02, 0.06, c2);
  float inland = smoothstep(4200.0, 6200.0, length(p - vec2(3600.0, 1200.0)) + 1500.0 * (n - 0.5));
  float h = mix(-5.0 - 9.0 * smoothstep(0.5, 0.2, n), 1.6, marsh);
  return mix(h, 5.0 + 3.0 * n, inland * smoothstep(0.01, 0.03, c1));
}`,
  detail: /* glsl */ `
float wrDetailH(vec2 p, float minWave, float baseH, float slope){ return (snoise(p / 22.0) - 0.5) * 0.8 * smoothstep(0.0, 1.5, baseH); }`,
  surface: FIELDS + /* glsl */ `
void wrSurface(inout WrSurface s){
  vec2 p = s.pos.xz;
  float hedge, n1 = snoise(p * 0.006), n2 = snoise(p * 0.05);
  vec3 crop = cropField(p, hedge);
  crop = mix(crop, vec3(0.03, 0.05, 0.018), hedge * 0.8);
  vec3 marsh = mix(vec3(0.115, 0.12, 0.045), vec3(0.24, 0.165, 0.105), smoothstep(0.35, 0.7, n1 * 0.7 + n2 * 0.3));
  vec3 col = mix(marsh, crop, smoothstep(3.6, 5.0, s.h));
  col = mix(vec3(0.24, 0.205, 0.15), col, smoothstep(0.2, 1.2, s.h + (n2 - 0.5) * 0.6));
  s.albedo = col; s.rough = 0.95;
}`,
};
