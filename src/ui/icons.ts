import { svgEl } from './dom';

/**
 * Hand-drawn thin-line icon set (stroke 1.25px, round caps). No icon fonts, no emoji.
 * All markup here is static; nothing dynamic is ever interpolated into it.
 */

const wrap = (body: string, size = 24, sw = 1.25) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

const P = (d: string) => `<path d="${d}"/>`;
const C = (cx: number, cy: number, r: number, extra = '') => `<circle cx="${cx}" cy="${cy}" r="${r}"${extra}/>`;
const DOT = (cx: number, cy: number, r = 0.9) => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="currentColor" stroke="none"/>`;

const CLOUD = 'M7.4 16.5a3.7 3.7 0 01-.5-7.37 5.1 5.1 0 019.92.97A3.25 3.25 0 0116.6 16.5z';
const CLOUD_HI = 'M7.4 13.5a3.7 3.7 0 01-.5-7.37 5.1 5.1 0 019.92.97A3.25 3.25 0 0116.6 13.5z';

const ICONS = {
  globe: C(12, 12, 8.5) + `<ellipse cx="12" cy="12" rx="3.7" ry="8.5"/>` + P('M3.5 12h17M4.9 7.6h14.2M4.9 16.4h14.2'),
  journal: P('M12 6.6C10.2 5.3 7.7 4.8 4.5 5.1v13c3.2-.3 5.7.2 7.5 1.5 1.8-1.3 4.3-1.8 7.5-1.5v-13c-3.2-.3-5.7.2-7.5 1.5zM12 6.6v13'),
  camera: P('M4 8.4h3.3l1.4-2.2h6.6l1.4 2.2H20v10H4z') + C(12, 13.2, 3.2),
  immersive: P('M4 9V5h4M16 5h4v4M20 15v4h-4M8 19H4v-4'),
  settings: P('M4 7h9.8M17.7 7H20M4 12h3M10.9 12H20M4 17h7.6M15.5 17H20') + C(15.75, 7, 1.95) + C(8.95, 12, 1.95) + C(13.55, 17, 1.95),
  close: P('M6.5 6.5l11 11M17.5 6.5l-11 11'),
  chevR: P('M9.5 5.5L16 12l-6.5 6.5'),
  chevL: P('M14.5 5.5L8 12l6.5 6.5'),
  chevU: P('M5.5 14.75L12 8.25l6.5 6.5'),
  chevD: P('M5.5 9.25L12 15.75l6.5-6.5'),
  arrowR: P('M4 12h15.5M14.5 7l5 5-5 5'),
  arrowL: P('M20 12H4.5M9.5 7l-5 5 5 5'),
  pause: P('M9 6.5v11M15 6.5v11'),
  play: P('M8.5 6v12l10-6z'),
  skip: P('M6 6.5l8.5 5.5L6 17.5zM18 6.5v11'),
  linger: P('M12 12c-1.7-2.5-3.3-3.7-5.1-3.7a3.7 3.7 0 000 7.4c1.8 0 3.4-1.2 5.1-3.7zm0 0c1.7 2.5 3.3 3.7 5.1 3.7a3.7 3.7 0 000-7.4c-1.8 0-3.4 1.2-5.1 3.7z'),
  pen: P('M5 19l1.1-4.2L16.6 4.3l3.1 3.1L9.2 17.9zM14.4 6.5l3.1 3.1'),
  headphones: P('M5 14.5V12a7 7 0 0114 0v2.5M5 14.5h2.7v5H6.3A1.3 1.3 0 015 18.2zM19 14.5h-2.7v5h1.4a1.3 1.3 0 001.3-1.3z'),
  mail: P('M4 6.5h16v11H4zM4.3 7l7.7 6.4L19.7 7'),
  lines: P('M5 7.5h14M5 12h14M5 16.5h8.5'),
  rotate: `<rect x="8.2" y="4.2" width="7.6" height="13.6" rx="1.2" transform="rotate(-28 12 11)"/>` + P('M4 15.5c.9 2.9 3.5 4.9 6.6 5.2M10.6 20.7l-1.9-2.1M10.6 20.7l-2.4 1.2'),
  fullscreen: P('M4 9.5V5h4.5M15.5 5H20v4.5M20 14.5V19h-4.5M8.5 19H4v-4.5'),
  check: P('M5.5 12.6l4.1 4.1 8.9-9.4'),
  plane: P('M3.5 11.4L20.5 4l-4.9 16.5-3.7-6.9zM11.9 13.6L20.5 4'),
  person: C(12, 8.4, 3.2) + P('M5.5 19.5c.6-3.6 3.2-5.6 6.5-5.6s5.9 2 6.5 5.6'),
  trash: P('M5 7.2h14M9.6 7.2V5h4.8v2.2M7 7.2l.8 11.8h8.4L17 7.2M10.3 10.5v5.4M13.7 10.5v5.4'),
  download: P('M12 4.5v10.6M7.6 10.8L12 15.2l4.4-4.4M5 19h14'),
  share: P('M12 14.8V4.3M8.1 7.8L12 4.3l3.9 3.5M6 11.8V19h12v-7.2'),
  postcard: P('M3.5 6h17v12h-17zM15.2 8.6h2.9v3.4h-2.9zM6 10.4h5.2M6 13.2h5.2M6 15.6h3'),
  pin: P('M12 20.5s6-5.6 6-10.3a6 6 0 10-12 0c0 4.7 6 10.3 6 10.3z') + C(12, 10.2, 2.1),
  back: P('M9 7L4.5 11.5 9 16M4.5 11.5H14a5 5 0 010 10h-1.5'),

  /* weather */
  sun: C(12, 12, 3.7) + P('M12 3.8v2M12 18.2v2M3.8 12h2M18.2 12h2M6.2 6.2l1.4 1.4M16.4 16.4l1.4 1.4M6.2 17.8l1.4-1.4M16.4 7.6l1.4-1.4'),
  moon: P('M19 14.4A7.6 7.6 0 019.6 5a7.6 7.6 0 109.4 9.4z'),
  cloudy: P(CLOUD),
  rain: P(CLOUD_HI) + P('M8.5 16.4l-.9 2.6M12.2 16.4l-.9 2.6M15.9 16.4l-.9 2.6'),
  snow: P(CLOUD_HI) + DOT(8.2, 17) + DOT(12, 18.8) + DOT(15.8, 17) + DOT(10.1, 20.6) + DOT(13.9, 20.6),
  fog: P('M4.5 8.5h15M6.5 12h13M4.5 15.5h11M8.5 19h9'),

  /* hotspot glyphs (drawn inside a 24 box, centred) */
  hsMove: P('M10 7.5l4.5 4.5-4.5 4.5'),
  hsNpc: P('M7.6 8.2h8.8v6.4h-4.6l-2.6 2.3v-2.3H7.6z'),
  hsLook: P('M12 7.4l4.6 4.6-4.6 4.6L7.4 12z'),
  hsActivity: C(12, 12, 3.1) + DOT(12, 12, 0.95),
  hsSecret: P('M12 6.2c.4 3.4 2.4 5.4 5.8 5.8-3.4.4-5.4 2.4-5.8 5.8-.4-3.4-2.4-5.4-5.8-5.8 3.4-.4 5.4-2.4 5.8-5.8z'),

  /* option kinds */
  optAsk: P('M9.4 9.6a2.7 2.7 0 115 1.4c-.7 1-2.2 1.3-2.4 2.8') + DOT(12, 16.6, 0.8),
  optGo: P('M6 12h11.5M13.5 8l4 4-4 4'),
  optDo: C(12, 12, 2.6),
  optPlan: P('M6.5 17.5c2-5.5 5-8.5 11-11M17.5 6.5l-.4 3.9M17.5 6.5l-3.9.4'),
  optWait: C(12, 12, 6.2) + P('M12 8.6V12l2.4 1.6'),
  optLeave: P('M14 6.5h4v11h-4M6 12h8.5M11 8.5l3.5 3.5-3.5 3.5'),
} as const;

export type IconName = keyof typeof ICONS;

export function icon(name: IconName, cls = ''): SVGSVGElement {
  return svgEl(wrap(ICONS[name]), ('ic ' + cls).trim());
}

export const iconMarkup = (name: IconName) => wrap(ICONS[name]);

/* ───────────────────────── collectible motifs (48 box) ───────────────────────── */

const STEAM = (x: number, y: number) => `M${x} ${y}c-1.6-1.6 1.6-3.2 0-4.8s1.6-3.2 0-4.8`;

const MOTIFS: Record<string, string> = {
  // caquelon on a burner, long fork with a cube of bread
  fondue:
    P('M10 22h24v5.5a8.5 8.5 0 01-8.5 8.5h-7A8.5 8.5 0 0110 27.5zM34 24.5h7.5M13 22c2.6-2.2 5-2.2 7.4 0s4.8 2.2 7.2 0 4-1.6 5.4-.6') +
    P('M17 36l-2.5 5.5M27 36l2.5 5.5M13 41.5h18M22 38.2c-1.3 1-1.3 2.2 0 3.3 1.3-1.1 1.3-2.3 0-3.3z') +
    P('M27.5 20.5L37 6.5M34.4 6.2l4.6 3.1-2 3-4.6-3.1z'),
  // tall mug, whipped top, steam
  cocoa:
    P('M12 19h20v13a7 7 0 01-7 7h-6a7 7 0 01-7-7zM32 22.5h3a4.2 4.2 0 010 8.4h-3M12 23.5c3.3 1.6 6.6 1.6 10 0s6.7-1.6 10 0') +
    P(STEAM(18, 15.5)) + P(STEAM(26, 15.5)) + P('M9 42.5h26'),
  // swiss cowbell on a wide embroidered strap
  cowbell:
    P('M17 8.5h14v6.5H17zM19.5 15l-6 20.5c3.4 2.2 17.6 2.2 21 0l-6-20.5M13.5 35.5c1.5 3.4 19.5 3.4 21 0M24 37.8v3.4') +
    C(24, 42.6, 1.3) + P('M20.5 11.7h7M21 21.5h6M19.6 26.5h8.8'),
  // three dumplings on a skewer with a glaze drip
  dango:
    C(15.6, 31.4, 5.4) + C(24, 23, 5.4) + C(32.4, 14.6, 5.4) + P('M8.5 38.5l3.2-3.2M36.3 10.7L41 6M19.5 27.5l.6-.6M27.9 19.1l.6-.6') +
    P('M12.6 28.4c1.6-1.8 3.6-2.2 5.6-1.2M21 20c1.6-1.8 3.6-2.2 5.6-1.2M29.4 11.6c1.6-1.8 3.6-2.2 5.6-1.2'),
  // glass wind chime with a paper strip
  furin:
    P('M24 4.5v5M14 22.5a10 10 0 0120 0c0 1.6-.5 2.7-1.4 3.5H15.4c-.9-.8-1.4-1.9-1.4-3.5zM24 26v6.5') +
    C(24, 27.4, 1.1) + P('M20 32.5h8v11.5l-4-2.4-4 2.4zM18.5 18.5c1.3-2.6 3.1-3.9 5.5-3.9') + C(24, 9.5, 0.9),
  // five-sided votive plaque with a cord
  ema:
    P('M24 13L8.5 21.5V39h31V21.5zM20.5 13.2c0-4.6 7-4.6 7 0M24 9.7V6') +
    P('M19 27.5l2.2-3 2.8 2.6 2.8-2.6 2.2 3M18 31.5c1.8 2.6 10.2 2.6 12 0M21.5 29.2v.2M26.5 29.2v.2'),
  // tea bowl and bamboo whisk
  matcha:
    P('M7 21.5h25c0 9-5.2 15-12.5 15S7 30.5 7 21.5zM15 36.5v3h9v-3M10.5 25.5c3 1.5 6 1.5 9 0s6-1.5 9 0') +
    P('M35.5 6.5v10M32.5 16.5h6v3.6h-6zM32.9 20.1l-1.6 13M35.5 20.1v13.4M38.1 20.1l1.6 13'),
  // deep bowl of soup, spoon, steam
  soup:
    P('M6.5 23.5h35c0 8.6-7 14-17.5 14s-17.5-5.4-17.5-14zM16.5 37.5l-1.5 3.5h18l-1.5-3.5') +
    P(STEAM(17, 19.5)) + P(STEAM(24, 19.5)) + P(STEAM(31, 19.5)) + P('M33 23.5L42.5 11.5'),
  // lidded tub and a small spoon
  skyr:
    P('M13 16.5h22l-2.4 22.5H15.4zM11 12.5h26v4H11zM15.5 12.5l1.2-3.5h14.6l1.2 3.5M14.2 25h19.6M14.9 31h18.2') +
    P('M24 4v5'),
  // croissant on a plate, small cup
  croissant:
    P('M7 31.500c.5-8 6-14.500 14-14.500s13.500 6.500 14 14.500c-2.600.4-4.800-.6-5.900-2.700-1.500-2.900-4.400-4.600-8.100-4.600s-6.600 1.700-8.100 4.600C11.800 30.900 9.600 31.900 7 31.500z') +
    P('M13.500 20l1.800 5.900M21 17v7.200M28.500 20l-1.800 5.900M4.500 36.500h33c-1 2.600-3 3.500-5.500 3.500H10c-2.500 0-4.500-.9-5.500-3.500z') + P('M37.500 11h5.500v4a2.700 2.700 0 01-5.500 0zM40.200 8.500c-.8-1 .8-1.700 0-2.800'),
  // small landscape print with a curled corner
  print:
    P('M9 8.500h30v24l-7 7H9zM39 32.500h-7v7') + P('M13.500 12.500h21v15h-21zM13.500 23.500c3.500-1.600 7-1.600 10.500 0s7 1.600 10.500 0M16 21c0-5 6-5 6 0M23 21c0-5 6-5 6 0M13.500 33h9') + C(29.8, 15.8, 1.3),
  // stemmed glass and a toothpicked bite
  wineglass:
    P('M10 8h13c.8 9-1.700 14.500-6.500 14.500S9.200 17 10 8zM16.500 22.500V38M11 38.500h11M10 14.500h13') + P('M27.500 33.500h15v4h-15zM29 33.500c.5-3 2.500-3.500 6-3.500s5.500.5 6 3.500M35 30V19') + C(35, 26, 2),
  // walnut oarlock: a twisted fork on a post
  forcola:
    P('M19 42.500h11l-1.500-13c4.500-1.500 7.500-4.500 8-9-3 1.500-6 1.500-8.500 0 3-2.500 4-6.500 2.500-12-4.500 2-8 5.500-9 10.500-1.200 5.500-3 8-3 13.500z') + P('M12.500 21.500c1 3 3 5 6.500 5.700M22 39c0-6 .5-10 2-14'),
  // a tied parcel
  generic: P('M9 16.5h30V39H9zM24 16.5V39M9 26.5h30M24 16.5c-5-1-7.5-3.2-7-5.7.600-2.8 4.5-2.3 7 5.7zM24 16.5c5-1 7.5-3.2 7-5.7-.6-2.8-4.5-2.3-7 5.7z'),
};

/** Line icon for a food / souvenir, chosen by the item's `icon` motif key. */
export function motifIcon(key: string | undefined, cls = ''): SVGSVGElement {
  const body = MOTIFS[key ?? ''] ?? MOTIFS[guessMotif(key)] ?? MOTIFS.generic;
  return svgEl(wrap(body, 48, 1.25), ('ic-motif ' + cls).trim());
}

export function motifMarkup(key: string | undefined) {
  return wrap(MOTIFS[key ?? ''] ?? MOTIFS[guessMotif(key)] ?? MOTIFS.generic, 48, 1.25);
}

/** tolerate near-miss keys from content authors (e.g. 'hot-chocolate', 'bell', 'tea') */
function guessMotif(key: string | undefined): string {
  const k = (key ?? '').toLowerCase();
  if (/choc|cocoa|coffee|mug|cup|drink/.test(k)) return 'cocoa';
  if (/cheese|fondue|pot/.test(k)) return 'fondue';
  if (/bell/.test(k)) return 'cowbell';
  if (/dango|sweet|mochi|wagashi/.test(k)) return 'dango';
  if (/chime|furin|wind/.test(k)) return 'furin';
  if (/ema|plaque|charm|omamori|fox/.test(k)) return 'ema';
  if (/tea|matcha/.test(k)) return 'matcha';
  if (/soup|stew|lamb|bowl|noodle|ramen/.test(k)) return 'soup';
  if (/skyr|yog|dairy/.test(k)) return 'skyr';
  return 'generic';
}
