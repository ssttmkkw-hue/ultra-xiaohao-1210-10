#!/usr/bin/env node
/**
 * Prepares the Earth textures for the globe scene.
 *
 *   node tools/build-assets.mjs            → writes public/assets/earth/{hi,lo}/*.webp
 *
 * Sources: NASA Blue Marble derived imagery shipped inside the MIT-licensed
 * `three-globe` package (devDependency) — nothing is downloaded.
 *
 * Outputs (per set):
 *   day.webp      sRGB colour   Blue Marble day map
 *   night.webp    grey, linear  city lights only (the blue "moonlit" land/ocean of the source is removed)
 *   clouds.webp   grey, linear  cloud density
 *   surface.webp  grey, linear  packed ocean mask + elevation:
 *                               0 = open water, 32‥255 = land with elevation (v-32)/223
 *                               (coast texels fall between 0 and 32 → anti-aliased shoreline)
 *
 * Masks are stored as single-channel (grey) WebP on purpose: lossy WebP is always
 * 4:2:0, so packing unrelated masks into R/G/B makes them bleed into each other
 * along coastlines. Grey files have no chroma, are tiny, and are uploaded as R8
 * (a quarter of the GPU memory of an RGBA texture).
 */
import { createRequire } from 'node:module';
import { mkdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const sharp = require('sharp');

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'node_modules/three-globe/example');
const OUT = join(ROOT, 'public/assets/earth');

const SETS = {
  hi: { day: [4096, 88], night: [4096, 80], clouds: [4096, 68], surface: [2048, 90] },
  lo: { day: [2048, 86], night: [2048, 80], clouds: [2048, 70], surface: [1024, 90] },
};

const grey = (data, w, h) => sharp(data, { raw: { width: w, height: h, channels: 1 } });

/** City lights: the source is a "moonlit" night Earth; lights are the only warm pixels. */
async function buildNight(w, q, file) {
  const h = w / 2;
  const { data } = await sharp(join(SRC, 'img/earth-night.jpg')).resize(w, h, { kernel: 'lanczos3' }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const out = Buffer.alloc(w * h);
  for (let i = 0, j = 0; j < out.length; i += 3, j++) {
    const r = data[i], b = data[i + 2];
    // moonlit land / ice is blue-grey (r « b); lights are r ≈ b and bright
    let l = (r - 0.3 * b - 5) / 68;
    l = l < 0 ? 0 : l > 1 ? 1 : l;
    // gamma-encode: more precision for the faint outskirts of cities (shader squares it back)
    out[j] = Math.round(Math.sqrt(l) * 255);
  }
  await grey(out, w, h).webp({ quality: q, effort: 6, smartSubsample: false }).toFile(file);
}

/** Cloud density from the alpha channel of the cloud layer. */
async function buildClouds(w, q, file) {
  const h = w / 2;
  await sharp(join(SRC, 'clouds/clouds.png'))
    .extractChannel(3)
    .resize(w, h, { kernel: 'lanczos3' })
    .webp({ quality: q, effort: 6 })
    .toFile(file);
}

/** Ocean mask + elevation packed into one grey channel. */
async function buildSurface(w, q, file) {
  const h = w / 2;
  const water = await sharp(join(SRC, 'img/earth-water.png')).extractChannel(0).resize(w, h, { kernel: 'cubic' }).raw().toBuffer();
  // a touch of blur removes the 8-bit terracing that would show up as stair-steps in the bump shading
  const elev = await sharp(join(SRC, 'img/earth-topology.png')).extractChannel(0).resize(w, h, { kernel: 'cubic' }).blur(0.6).raw().toBuffer();
  const out = Buffer.alloc(w * h);
  for (let i = 0; i < out.length; i++) {
    const wet = water[i] / 255;
    const land = 32 + (elev[i] / 255) * 223;
    out[i] = Math.round(land * (1 - wet));
  }
  await grey(out, w, h).webp({ quality: q, effort: 6 }).toFile(file);
}

async function buildDay(w, q, file) {
  const h = w / 2;
  // The source JPEG is heavily compressed: its 8×8 blocks show as squares on snow-capped
  // ranges once the map is magnified. A light blur dissolves the block edges; a gentle
  // unsharp afterwards restores the apparent crispness without bringing them back.
  let img = sharp(join(SRC, 'img/earth-blue-marble.jpg')).blur(0.75);
  if (w !== 4096) img = img.resize(w, h, { kernel: 'lanczos3' });
  img = img.sharpen({ sigma: 1.1, m1: 0.5, m2: 0.9 });
  await img.webp({ quality: q, effort: 6, smartSubsample: true }).toFile(file);
}

const kb = (f) => statSync(f).size / 1024;

for (const [name, s] of Object.entries(SETS)) {
  const dir = join(OUT, name);
  mkdirSync(dir, { recursive: true });
  const files = {
    day: join(dir, 'day.webp'),
    night: join(dir, 'night.webp'),
    clouds: join(dir, 'clouds.webp'),
    surface: join(dir, 'surface.webp'),
  };
  await Promise.all([
    buildDay(s.day[0], s.day[1], files.day),
    buildNight(s.night[0], s.night[1], files.night),
    buildClouds(s.clouds[0], s.clouds[1], files.clouds),
    buildSurface(s.surface[0], s.surface[1], files.surface),
  ]);
  let total = 0;
  for (const [k, f] of Object.entries(files)) {
    const size = kb(f);
    total += size;
    console.log(`${name}/${k}.webp`.padEnd(22), `${s[k][0]}×${s[k][0] / 2}`.padEnd(11), `${size.toFixed(0)} KB`);
  }
  console.log(`${name} total`.padEnd(34), `${total.toFixed(0)} KB\n`);
}
