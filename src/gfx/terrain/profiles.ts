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
