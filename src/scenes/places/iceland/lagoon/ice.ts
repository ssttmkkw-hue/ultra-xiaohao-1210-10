import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { rng } from '@/core/math';
import { LG_GLSL, LG_VERT, type LagoonUniforms } from './common';

/** Cheap CPU value noise for sculpting. */
export function makeNoise3(seed: number) {
  const h = (x: number, y: number, z: number) => {
    let n = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483647) ^ Math.imul(seed, 1274126177);
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
  };
  const f = (t: number) => t * t * (3 - 2 * t);
  return (x: number, y: number, z: number) => {
    const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z);
    const u = f(x - X), v = f(y - Y), w = f(z - Z);
    const l = (a: number, b: number, t: number) => a + (b - a) * t;
    return l(
      l(l(h(X, Y, Z), h(X + 1, Y, Z), u), l(h(X, Y + 1, Z), h(X + 1, Y + 1, Z), u), v),
      l(l(h(X, Y, Z + 1), h(X + 1, Y, Z + 1), u), l(h(X, Y + 1, Z + 1), h(X + 1, Y + 1, Z + 1), u), v),
      w,
    );
  };
}

/** A weathered berg: rough boulder → planar fractures → melt scallops, flat-ish below the waterline. */
export function sculptIce(seed: number, detail: number, cuts = 9, rough = 0.34): THREE.BufferGeometry {
  const r = rng(seed * 7919 + 13);
  const n = makeNoise3(seed);
  let g: THREE.BufferGeometry = new THREE.IcosahedronGeometry(1, detail);
  g.deleteAttribute('uv');
  g.deleteAttribute('normal');
  g = mergeVertices(g, 1e-4);
  const planes: [THREE.Vector3, number][] = [];
  for (let i = 0; i < cuts; i++) {
    const a = r() * Math.PI * 2;
    const y = r() * 1.5 - 0.45;
    planes.push([new THREE.Vector3(Math.cos(a), y, Math.sin(a)).normalize(), 0.46 + r() * 0.42]);
  }
  // a tilted old waterline shelf gives bergs their overturned look
  const p = g.attributes.position as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  const sx = 1.1 + r() * 0.8, sz = 0.8 + r() * 0.6, lean = (r() - 0.5) * 0.7;
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const big = n(v.x * 1.4 + 5, v.y * 1.4, v.z * 1.4) - 0.5;
    const mid = n(v.x * 3.6, v.y * 3.6 + 9, v.z * 3.6) - 0.5;
    v.multiplyScalar(1 + big * rough * 2.2 + mid * rough * 0.7);
    for (const [pn, d] of planes) {
      const k = v.dot(pn) - d;
      if (k > 0) v.addScaledVector(pn, -k * 0.94);
    }
    const sc = n(v.x * 9, v.y * 5, v.z * 9) - 0.5;
    v.multiplyScalar(1 + sc * 0.06);
    v.x += v.y * lean;
    // spires: exaggerate height near the crest
    if (v.y > 0) v.y *= 0.85 + n(v.x * 2 + 3, 1, v.z * 2) * 0.7;
    p.setXYZ(i, v.x * sx, v.y, v.z * sz);
  }
  g.computeVertexNormals();
  return g;
}

export const ICE_FRAG = /* glsl */ `
${LG_GLSL}
varying vec3 vWorld;
varying vec3 vNormal;
varying float vTint;
uniform vec3 uLDir, uLCol;
void main(){
  vec3 rd = normalize(vWorld - cameraPosition);
  float dist = length(vWorld - cameraPosition);
  vec3 n = normalize(vNormal);
  // fine melt texture
  float lod = clamp(1.0 - dist / 160.0, 0.0, 1.0);
  vec3 q = vWorld * 2.3 + vTint * 30.0;
  vec3 bn = vec3(lgN3(q), lgN3(q + 11.0), lgN3(q + 23.0)) - 0.5;
  vec3 bn2 = vec3(lgN3(q * 4.1), lgN3(q * 4.1 + 11.0), lgN3(q * 4.1 + 23.0)) - 0.5;
  n = normalize(n + (bn * 0.55 + bn2 * 0.35) * (0.35 + 0.65 * lod));
  // compressed blue ice vs. bubbly white ice, in tilted layers
  float layer = lgN2(vec2(vWorld.y * 1.4 + vWorld.x * 0.35 + vTint * 40.0, vTint * 9.0 + vWorld.z * 0.12));
  float blue = clamp(smoothstep(0.35, 0.8, layer * 0.6 + vTint * 0.75), 0.0, 1.0);
  vec3 white = vec3(0.78, 0.87, 0.93);
  vec3 deep = vec3(0.10, 0.44, 0.66);
  vec3 alb = mix(white, deep, blue * 0.85);
  // volcanic ash bands
  float ash = smoothstep(0.80, 0.86, lgN2(vec2(vWorld.y * 3.0 - vWorld.x * 0.7 + vTint * 71.0, vTint * 5.0)));
  alb = mix(alb, vec3(0.05, 0.055, 0.06), ash * 0.5 * step(0.45, vTint));
  float snow = smoothstep(0.55, 0.85, n.y + bn.x * 0.3) * smoothstep(0.6, 1.6, vWorld.y);
  alb = mix(alb, vec3(0.86, 0.90, 0.95), snow);
  float nv = max(dot(n, -rd), 0.0);
  // light: wrapped diffuse (light travels through ice), plus back-lit glow
  float ndl = dot(n, uLDir);
  float wrap = clamp((ndl + 0.45) / 1.45, 0.0, 1.0);
  vec3 col = alb * (lgAmbient(n, vWorld) + uLCol * wrap * 0.8);
  float back = pow(max(dot(rd, uLDir), 0.0), 3.0) * (1.0 - snow);
  vec3 through = mix(vec3(0.25, 0.75, 0.95), vec3(0.03, 0.34, 0.62), blue);
  col += through * (uLCol * (0.10 + 0.5 * back) + lgAmbient(-n, vWorld) * 0.55) * (1.0 - snow) * (0.45 + 0.55 * (1.0 - nv));
  // the wet foot glows turquoise where thin ice meets the water
  float foot = smoothstep(0.9, 0.0, vWorld.y);
  col += through * lgAmbient(vec3(0.0, 1.0, 0.0), vWorld) * foot * 0.45;
  // glossy facets
  vec3 r = reflect(rd, n);
  float fr = 0.03 + 0.55 * pow(1.0 - nv, 5.0);
  col += lgSkyEnv(r) * fr * (1.0 - snow * 0.9);
  vec3 h = normalize(uLDir - rd);
  col += uLCol * lgGGX(n, h, 0.32) * 0.05 * step(0.0, ndl) * (1.0 - snow);
  col += uLCol * smoothstep(0.93, 1.0, lgN3(vWorld * 26.0)) * snow * 0.35 * lod;
  col = lgFog(col, cameraPosition, rd, dist);
  gl_FragColor = vec4(col, 1.0);
}`;

export function iceMaterial(u: LagoonUniforms) {
  return new THREE.ShaderMaterial({
    uniforms: u,
    vertexShader: /* glsl */ `
      attribute float aTint;
      varying float vTint; varying vec3 vWorld; varying vec3 vNormal;
      void main(){
        #ifdef USE_INSTANCING
          mat4 m = modelMatrix * instanceMatrix;
        #else
          mat4 m = modelMatrix;
        #endif
        vec4 wp = m * vec4(position, 1.0);
        vTint = aTint;
        vWorld = wp.xyz;
        mat3 nm = mat3(m);
        vNormal = normalize(nm * (normal / vec3(dot(nm[0], nm[0]), dot(nm[1], nm[1]), dot(nm[2], nm[2]))));
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: ICE_FRAG,
  });
}

export { LG_VERT };
