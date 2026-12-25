/** A quiet far-off aurora for the night leg north (SkyDome hook). */
export const AURORA_GLSL = /* glsl */ `
uniform float uAurora;
float auH(float n){ return fract(sin(n) * 43758.5453); }
float auN(float x){ float i = floor(x), f = fract(x); f = f*f*(3.0-2.0*f); return mix(auH(i), auH(i + 1.0), f); }
vec3 wrSkyExtra(vec3 col, vec3 rd){
  if (uAurora < 0.01 || rd.y < 0.0) return col;
  float az = atan(rd.x, -rd.z);
  for (int k = 0; k < 2; k++){
    float o = float(k);
    float base = 0.10 + o * 0.12 + 0.05 * sin(az * 2.3 + uSkyTime * 0.05 + o * 2.0) + 0.05 * auN(az * 3.0 + uSkyTime * 0.04 + o * 9.0);
    float h = rd.y - base;
    float ray = 0.45 + 0.55 * auN(az * 34.0 + uSkyTime * 0.5 + o * 30.0) * (0.5 + auN(az * 9.0 - uSkyTime * 0.13));
    float g = smoothstep(-0.012, 0.012, h) * exp(-max(h, 0.0) * (9.0 + 4.0 * o)) * ray;
    float sw = smoothstep(0.25, 0.7, auN(az * 1.4 + uSkyTime * 0.03 + o * 4.0) );
    col += (mix(vec3(0.10, 0.75, 0.36), vec3(0.34, 0.20, 0.62), smoothstep(0.05, 0.30, h)) * g * sw) * uAurora * 0.5;
  }
  return col;
}`;
