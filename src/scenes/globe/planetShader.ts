/**
 * The planet is not a mesh: it is ray-traced on a full-screen triangle so that the
 * surface, the cloud deck, the air in front of it and the halo around it are one
 * continuous function (no polygon silhouette, analytic limb anti-aliasing, and the
 * same scattering integral colours the day-side haze, the terminator and the rim).
 *
 * World space: planet radius 1 at the origin, +Y north. Output is linear HDR.
 */

export const PLANET_VERT = /* glsl */ `
in vec3 position;
out vec2 vNdc;
void main(){
  vNdc = position.xy;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const HEAD = /* glsl */ `
precision highp float;
precision highp sampler2D;

uniform sampler2D tDay;      // sRGB colour
uniform sampler2D tNight;    // R: sqrt(city lights)
uniform sampler2D tClouds;   // R: cloud density
uniform sampler2D tSurf;     // R: 0 = water, 32/255.. = land elevation

uniform vec3 uCamPos, uCamR, uCamU, uCamF;
uniform vec2 uShift;         // lens shift (NDC position of the optical axis)
uniform vec3 uSunDir;
uniform float uTime;
uniform float uPix;          // world units per buffer pixel at distance 1
uniform float uAspect;
uniform float uCloudRot;     // cloud deck rotation (texture u units)
uniform float uSurfTexel;    // angular size of one elevation texel (radians)
uniform float uDetail;       // 0..1 close-up procedural detail
uniform float uVeil;         // 0..1 dive: cloud veil rushing past the lens
uniform vec3 uVeilColor;
uniform float uStars;        // star field gain

in vec2 vNdc;
out vec4 fragColor;

#define PI 3.14159265359

// atmosphere (heights exaggerated about 9x so the air reads at planetary scale)
const float R_ATM = 1.07;
const float H_R = 0.0125;
const float H_M = 0.0055;
const vec3  BETA_R = vec3(2.3, 5.4, 13.2);      // scattering along the view ray
const vec3  BETA_SUN = vec3(2.9, 6.9, 16.6);     // extinction of the sunlight on its way in (a touch stronger: richer twilights)
const float BETA_M = 4.2;
const float BETA_ME = 4.6;
const float G_M = 0.80;
const float SUN = 3.1;                 // radiance of a white diffuse surface facing the sun
const float SUN_E = SUN * PI * 1.0;   // irradiance used for in-scattering (art-directed gain)

const float R_CLOUD = 1.0042;
const float H_SHADOW = 0.0065;

vec3 hash33(vec3 p3){ p3 = fract(p3 * vec3(.1031, .1030, .0973)); p3 += dot(p3, p3.yxz + 33.33); return fract((p3.xxy + p3.yxx) * p3.zyx); }
float hash13(vec3 p3){ p3 = fract(p3 * .1031); p3 += dot(p3, p3.zyx + 31.32); return fract((p3.x + p3.y) * p3.z); }
float vnoise(vec3 p){
  vec3 i = floor(p), f = fract(p);
  vec3 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash13(i), hash13(i + vec3(1,0,0)), u.x), mix(hash13(i + vec3(0,1,0)), hash13(i + vec3(1,1,0)), u.x), u.y),
    mix(mix(hash13(i + vec3(0,0,1)), hash13(i + vec3(1,0,1)), u.x), mix(hash13(i + vec3(0,1,1)), hash13(i + vec3(1,1,1)), u.x), u.y),
    u.z);
}
float fbm(vec3 p){
  float a = 0.5, s = 0.0;
  for (int i = 0; i < FBM_OCT; i++){ s += a * vnoise(p); p = p * 2.03 + vec3(13.1, 7.7, 3.3); a *= 0.5; }
  return s;
}

// Schueler's approximation of the Chapman function: air mass (in scale heights)
// along a ray leaving a point at height h (in scale heights) with zenith cosine c.
// Below the horizon the ray dips through denser air, so twilight reddening and the
// planet's own shadow fall out of the same expression.
float chapman(float X, float h, float c){
  float k = sqrt(1.5707963 * (X + h));
  if (c >= 0.0) return k / (k * c + 1.0) * exp(-h);
  float x0 = sqrt(1.0 - c * c) * (X + h);
  float k0 = sqrt(1.5707963 * x0);
  return 2.0 * k0 * exp(min(X - x0, 30.0)) - k / (1.0 - k * c) * exp(-h);
}

// colour of direct sunlight arriving at altitude alt, where the sun's zenith cosine is cz
vec3 sunlight(float alt, float cz){
  float od = H_R * chapman(1.0 / H_R, alt / H_R, cz);
  return exp(-(BETA_SUN + 0.35) * od);
}

vec2 dirToUv(vec3 n){
  return vec2(atan(-n.z, n.x) / (2.0 * PI) + 0.5, asin(clamp(n.y, -1.0, 1.0)) / PI + 0.5);
}
`;

const SPACE = /* glsl */ `
float starLayer(vec3 rd, float scale, float density){
  vec3 p = rd * scale;
  vec3 ip = floor(p);
  vec3 h = hash33(ip);
  vec3 sp = 0.2 + 0.6 * vec3(h.x, h.y, fract(h.z * 57.31));
  float d = length(p - ip - sp);
  float rad = max(uPix * scale * 1.15, 0.012);
  float mag = pow(fract(h.z * 931.7), 7.0);
  float keep = step(h.z, density);
  return keep * exp(-d * d / (rad * rad) * 1.4) * (0.035 + 0.1 * fract(h.x * 13.7) + 1.25 * mag);
}

vec3 space(vec3 rd){
  float s1 = starLayer(rd, 95.0, 0.11);
  float s2 = starLayer(rd, 190.0, 0.13);
  float s3 = starLayer(rd, 40.0, 0.045);
  vec3 col = vec3(0.78, 0.86, 1.0) * (s1 * 0.8 + s2 * 0.4) + vec3(1.0, 0.88, 0.74) * s3 * 1.5;
  // faint milky way: a tilted great-circle band of unresolved stars and dust
  vec3 axis = normalize(vec3(0.42, 0.64, -0.64));
  float lat = dot(rd, axis);
  float band = exp(-lat * lat * 9.0);
  #if MILKY > 0
  float n = fbm(rd * 3.1 + 4.0);
  float dust = fbm(rd * 7.3 - 9.0);
  float mw = band * smoothstep(0.25, 0.85, n + band * 0.35) * (0.45 + 0.55 * smoothstep(0.65, 0.3, dust));
  col += vec3(0.40, 0.48, 0.72) * mw * 0.034;
  col += vec3(0.80, 0.88, 1.0) * starLayer(rd, 260.0, 0.22) * mw * 0.35;
  #else
  col += vec3(0.40, 0.48, 0.72) * band * 0.008;
  #endif
  return col * uStars;
}
`;

const MAIN = /* glsl */ `
void main(){
  vec3 ro = uCamPos;
  vec3 rd = normalize(uCamF + (vNdc.x - uShift.x) * uCamR + (vNdc.y - uShift.y) * uCamU);
  vec3 L = uSunDir;

  float tca = -dot(ro, rd);                    // closest approach to the planet centre
  float p2 = dot(ro, ro) - tca * tca;          // squared impact parameter
  float p = sqrt(max(p2, 0.0));
  bool front = tca > 0.0;
  float disc = 1.0 - p2;
  bool hit = front && disc > 0.0;
  float tHit = tca - sqrt(max(disc, 0.0));

  // surface point (clamped onto the limb for rays that miss, so derivatives stay continuous)
  vec3 N = hit ? normalize(ro + rd * tHit) : normalize(ro + rd * tca);
  vec2 uv = dirToUv(N);
  float uAlt = fract(uv.x + 0.5);
  vec2 dx = vec2(dFdx(uv.x), dFdx(uv.y));
  vec2 dy = vec2(dFdy(uv.x), dFdy(uv.y));
  float dxa = dFdx(uAlt), dya = dFdy(uAlt);
  if (abs(dxa) < abs(dx.x)) dx.x = dxa;
  if (abs(dya) < abs(dy.x)) dy.x = dya;
  dx = clamp(dx, -0.08, 0.08) * 0.8;
  dy = clamp(dy, -0.08, 0.08) * 0.8;

  // limb anti-aliasing: world size of a pixel at the limb
  float aa = max(uPix * max(tca, 0.0) * 1.25, 1e-5);
  float cov = hit ? clamp((1.0 - p) / aa, 0.0, 1.0) : 0.0;

  float mu = dot(rd, L);
  float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));

  // ---------------- surface ----------------
  vec3 surf = vec3(0.0);
  if (hit) {
    vec3 V = -rd;
    float ndl = dot(N, L);
    float cosLat = max(sqrt(1.0 - N.y * N.y), 0.12);
    vec3 east = normalize(vec3(N.z, 0.0, -N.x) + vec3(0.0, 0.0, 1e-6));   // direction of increasing longitude
    vec3 north = cross(N, east);

    // elevation + ocean mask
    float s0 = textureGrad(tSurf, uv, dx, dy).r;
    float water = 1.0 - smoothstep(0.02, 0.105, s0);
    float eA = max(uSurfTexel, uPix * tHit * 1.3);
    vec2 eo = vec2(eA / (2.0 * PI * cosLat), eA / PI);
    #if TIER > 0
    float hE = max(textureGrad(tSurf, uv + vec2(eo.x, 0.0), dx, dy).r, 0.1255) - max(textureGrad(tSurf, uv - vec2(eo.x, 0.0), dx, dy).r, 0.1255);
    float hN = max(textureGrad(tSurf, uv + vec2(0.0, eo.y), dx, dy).r, 0.1255) - max(textureGrad(tSurf, uv - vec2(0.0, eo.y), dx, dy).r, 0.1255);
    vec2 slope = vec2(hE, hN) * 0.5;
    #else
    float h0 = max(s0, 0.1255);
    vec2 slope = vec2(max(textureGrad(tSurf, uv + vec2(eo.x, 0.0), dx, dy).r, 0.1255) - h0, max(textureGrad(tSurf, uv + vec2(0.0, eo.y), dx, dy).r, 0.1255) - h0);
    #endif
    slope *= BUMP / eA;
    vec3 Nb = normalize(N - (slope.x * east + slope.y * north));
    float ndlB = dot(Nb, L);

    // albedo
    vec3 day = textureGrad(tDay, uv, dx, dy).rgb;
    vec3 alb = pow(day, vec3(0.80)) * 0.60;
    float lum = dot(alb, vec3(0.3, 0.55, 0.15));
    vec3 land = mix(vec3(lum), alb, 1.18);
    if (uDetail > 0.001) {
      // the map is magnified several times up close: a little procedural grain keeps it from going soft
      float g = fbm(N * 420.0) - 0.5;
      land *= 1.0 + g * 0.55 * uDetail;
    }
    // oceans: deep, slightly desaturated navy; shelves and shallows lean toward teal
    // (the map's sea-floor relief is flattened away: from orbit only shelves and reefs show)
    float shallow = smoothstep(0.075, 0.24, day.b);
    vec3 deep = vec3(0.0042, 0.0105, 0.026) + alb * vec3(0.2, 0.22, 0.2);
    vec3 sea = mix(deep, alb * vec3(0.42, 0.66, 0.60), shallow * 0.85);
    alb = max(mix(land, sea, water), 0.0);

    // clouds (parallax: sampled where the view ray crosses the cloud deck)
    float tC = tca - sqrt(max(R_CLOUD * R_CLOUD - p2, 0.0));
    vec3 Nc = normalize(ro + rd * tC);
    vec2 uvC = dirToUv(Nc); uvC.x += uCloudRot;
    float cd = textureGrad(tClouds, uvC, dx, dy).r;
    #if TIER > 0
    if (uDetail > 0.001) {
      float n = fbm(Nc * 190.0 + vec3(0.0, uTime * 0.004, 0.0));
      cd = clamp(cd + (n - 0.5) * 0.9 * uDetail * smoothstep(0.02, 0.3, cd) * (1.0 - 0.6 * cd), 0.0, 1.0);
    }
    #endif
    cd = smoothstep(0.0, 0.8, cd);
    float cloudA = 1.0 - exp(-cd * cd * 5.5 - cd * 1.9);
    // density toward the sun: self-shading on the deck + shadow cast on the ground
    vec3 Lt = L - Nc * dot(Nc, L);
    vec2 uvS = dirToUv(normalize(Nc + Lt * 0.0045)); uvS.x += uCloudRot;
    float cdSun = smoothstep(0.0, 0.8, textureGrad(tClouds, uvS, dx, dy).r);
    vec2 uvG = dirToUv(normalize(N + L * (H_SHADOW / max(ndl, 0.16)))); uvG.x += uCloudRot;
    float cdGround = smoothstep(0.0, 0.8, textureGrad(tClouds, uvG, dx, dy).r);
    float shadow = 1.0 - 0.62 * (1.0 - exp(-cdGround * cdGround * 7.0 - cdGround * 1.2)) * smoothstep(-0.05, 0.15, ndl);

    // sunlight after its path through the air: white at noon, amber then red at the terminator
    vec3 sunCol = sunlight(0.0, ndl) * SUN;
    float lambert = pow(max(ndlB, 0.0), 0.92) * smoothstep(-0.02, 0.10, ndl);
    float twilight = smoothstep(-0.2, 0.04, ndl) * 0.11;
    float dayAmt = smoothstep(-0.12, 0.35, ndl);
    vec3 skyFill = vec3(0.13, 0.21, 0.36) * dayAmt * 0.42;
    vec3 moon = vec3(0.030, 0.046, 0.085);

    vec3 irr = sunCol * (lambert + twilight) * shadow + skyFill * (0.5 + 0.5 * shadow) + moon;
    vec3 col = alb * irr;

    // sun glint on water
    vec3 Hv = normalize(L + V);
    float ndh = max(dot(N, Hv), 0.0);
    float fres = 0.02 + 0.98 * pow(1.0 - max(dot(V, Hv), 0.0), 5.0);
    float rough = 1.0;
    #if TIER > 0
    if (uDetail > 0.001) rough = 1.0 + (vnoise(N * 900.0) - 0.5) * 1.2 * uDetail;
    #endif
    float spec = pow(ndh, 150.0) * 16.0 * rough + pow(ndh, 28.0) * 2.0 + pow(ndh, 5.0) * 0.14;
    col += sunCol * vec3(1.0, 0.93, 0.82) * min(spec * min(fres, 0.3), 1.15) * water * shadow * smoothstep(0.02, 0.22, ndl) * (1.0 - cloudA);

    // city lights
    float nl = textureGrad(tNight, uv, dx, dy).r;
    nl *= nl;
    float night = smoothstep(0.10, -0.14, ndl);
    col += vec3(1.0, 0.70, 0.36) * nl * (1.0 + 2.0 * nl) * NIGHT_GAIN * night * (1.0 - 0.8 * cloudA);

    // cloud deck lighting
    float ndlC = dot(Nc, L);
    vec3 sunC = sunlight(R_CLOUD - 1.0 + 0.004, ndlC) * SUN;
    float relief = clamp(1.0 + (cd - cdSun) * 2.4, 0.5, 1.14);
    float lambC = smoothstep(-0.10, 0.9, ndlC);
    lambC = mix(lambC, sqrt(lambC), 0.5);
    // the deck sits above the ground haze: it keeps catching red light a little past the terminator
    float ember = smoothstep(-0.16, 0.0, ndlC) * (1.0 - smoothstep(0.0, 0.3, ndlC)) * 0.22;
    vec3 cloudCol = vec3(0.74, 0.76, 0.79) * (sunC * (lambC * relief * (0.70 + 0.30 * cloudA) + ember) + skyFill * 1.1 + moon * 0.5);
    col = mix(col, cloudCol, cloudA * (0.86 + 0.14 * cloudA));

    surf = col;
  }

  // ---------------- air ----------------
  vec3 inscatter = vec3(0.0);
  vec3 trans = vec3(1.0);
  float discA = R_ATM * R_ATM - p2;
  if (discA > 0.0 && (front || dot(ro, ro) < R_ATM * R_ATM)) {
    float sA = sqrt(discA);
    float t0 = max(tca - sA, 0.0);
    float t1 = hit ? tHit : tca + sA;
    float len = max(t1 - t0, 0.0);
    float odR = 0.0, odM = 0.0;
    vec3 sumR = vec3(0.0), sumM = vec3(0.0);
    for (int i = 0; i < STEPS; i++) {
      float x = (float(i) + (hit ? 0.5 : jitter)) / float(STEPS);
      float s = x, w = 1.0;
      if (!hit) {
        // denser sampling around the tangent point, where almost all the air is
        float y = 2.0 * x - 1.0;
        s = 0.5 + 0.5 * (0.3 * y + 0.7 * y * y * y);
        w = 0.3 + 2.1 * y * y;
      }
      float dt = len * w / float(STEPS);
      vec3 q = ro + rd * (t0 + len * s);
      float r = length(q);
      float alt = max(r - 1.0, 0.0);
      float dR = exp(-alt / H_R) * dt;
      float dM = exp(-alt / H_M) * dt;
      odR += dR * 0.5; odM += dM * 0.5;
      float cz = dot(q, L) / r;
      float odSun = H_R * chapman(1.0 / H_R, alt / H_R, cz);
      vec3 T = exp(-(BETA_R * odR + (BETA_SUN + 0.35) * odSun + BETA_ME * odM));
      sumR += T * dR;
      sumM += T * dM;
      odR += dR * 0.5; odM += dM * 0.5;
    }
    float phR = 3.0 / (16.0 * PI) * (1.0 + mu * mu);
    float g2 = G_M * G_M;
    float phM = 3.0 / (8.0 * PI) * ((1.0 - g2) * (1.0 + mu * mu)) / ((2.0 + g2) * pow(1.0 + g2 - 2.0 * G_M * mu, 1.5)) + 0.05;
    inscatter = SUN_E * (BETA_R * phR * sumR + BETA_M * phM * sumM);
    // a whisper of multiple scattering so the day-side haze never goes grey-black
    inscatter += SUN_E * BETA_R * sumR * 0.012;
    trans = exp(-(BETA_R * odR + BETA_ME * odM));
  }
  // soft aura: the long faint tail of the upper air (and a breath of night airglow),
  // which a handful of samples cannot resolve
  if (front) {
    vec3 Nt = normalize(ro + rd * tca);
    float lit = smoothstep(-0.25, 0.45, dot(Nt, L));
    float hT = p - 1.0;
    float edge = hT > 0.0 ? 1.0 : exp(hT / 0.012);
    hT = max(hT, 0.0);
    inscatter += edge * (vec3(0.10, 0.26, 0.62) * (exp(-hT / 0.05) * 0.055 + exp(-hT / 0.16) * 0.012) * lit * (0.6 + 0.4 * mu * mu)
                       + vec3(0.05, 0.11, 0.16) * exp(-hT / 0.014) * 0.11 * (1.0 - lit));
  }

  // ---------------- composite ----------------
  vec3 col;
  if (cov >= 1.0) {
    col = surf * trans + inscatter;
  } else {
    vec3 bg = space(rd);
    // the sun itself (only ever seen when the camera swings round to the night side)
    float sunVis = smoothstep(0.99990, 0.99996, mu);
    float m = max(mu, 0.0);
    bg += vec3(1.0, 0.96, 0.90) * (sunVis * 90.0 + pow(m, 2600.0) * 5.0 + pow(m, 180.0) * 0.22 + pow(m, 14.0) * 0.018);
    if (hit) {
      // partially covered limb pixel: the far half of the air column mirrors the near half
      vec3 miss = inscatter + trans * inscatter + trans * trans * bg;
      col = mix(miss, surf * trans + inscatter, cov);
    } else {
      col = bg * trans + inscatter;
    }
  }

  // ---------------- dive veil ----------------
  if (uVeil > 0.001) {
    vec2 q = (vNdc - uShift) * vec2(uAspect, 1.0);
    float r = length(q) + 1e-3;
    vec2 d = q / r;
    float n = fbm(vec3(d * 1.7, log(r) * 1.3 - uTime * 1.9));
    float n2 = vnoise(vec3(d * 5.0, log(r) * 3.0 - uTime * 4.2));
    float v = smoothstep(0.0, 1.0, uVeil * 1.9 - (1.0 - n) * 1.1 + (n2 - 0.5) * 0.25 + r * 0.25 * uVeil);
    col = mix(col, uVeilColor * (0.82 + 0.36 * n), v * 0.97);
  }

  fragColor = vec4(max(col, 0.0), 1.0);
}`;

export const PLANET_FRAG = HEAD + SPACE + MAIN;
