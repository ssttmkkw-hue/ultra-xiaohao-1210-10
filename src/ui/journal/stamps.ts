import type { DestinationDef } from '@/game/types';
import { esc, svgEl } from '../dom';
import { fmtDateEn, hash01, inkOf, pad2 } from '../util';

/**
 * Vector passport stamps — one design per destination motif.
 * Inked look: slight displacement of the edges + speckled ink loss, via SVG filters.
 * The same markup is rasterised for postcards (see postcard.ts).
 */

export interface StampOptions {
  /** epoch ms of arrival */
  at?: number;
  day?: number;
  /** faint dashed outline for places not visited yet */
  ghost?: boolean;
  /** explicit ink colour (needed when the SVG is rasterised outside the DOM) */
  ink?: string;
  /** unique suffix for filter / path ids */
  uid?: string;
}

const FONT = `font-family="'Cormorant Garamond', Georgia, 'Times New Roman', serif"`;

const txt = (s: string, x: number, y: number, size: number, ls: number, weight = 600) =>
  `<text x="${x}" y="${y}" font-size="${size}" letter-spacing="${ls}" font-weight="${weight}" text-anchor="middle" ${FONT} fill="currentColor" stroke="none">${esc(s)}</text>`;
const line = (d: string, sw = 1.3) => `<path d="${d}" stroke-width="${sw}"/>`;
const dot = (x: number, y: number, r = 1.3) => `<circle cx="${x}" cy="${y}" r="${r}" fill="currentColor" stroke="none"/>`;

function arcText(u: string, top: string, bottom: string) {
  return (
    `<path id="${u}t" d="M 32.5 100 A 67.5 67.5 0 0 1 167.5 100" fill="none" stroke="none"/>` +
    `<path id="${u}b" d="M 24 100 A 76 76 0 0 0 176 100" fill="none" stroke="none"/>` +
    `<text font-size="${top.length > 15 ? 11 : 12.5}" letter-spacing="${top.length > 15 ? 2 : 3}" font-weight="600" ${FONT} fill="currentColor" stroke="none"><textPath href="#${u}t" startOffset="50%" text-anchor="middle">${esc(top)}</textPath></text>` +
    `<text font-size="10.5" letter-spacing="3" font-weight="600" ${FONT} fill="currentColor" stroke="none"><textPath href="#${u}b" startOffset="50%" text-anchor="middle">${esc(bottom)}</textPath></text>` +
    dot(28.2, 100, 1.7) + dot(171.8, 100, 1.7)
  );
}

const ROUND_FRAME = `<circle cx="100" cy="100" r="92" stroke-width="2.6"/><circle cx="100" cy="100" r="85.5" stroke-width="0.9"/><circle cx="100" cy="100" r="57.5" stroke-width="0.9"/>`;
const OVAL_FRAME = `<ellipse cx="100" cy="100" rx="94" ry="66" stroke-width="2.6"/><ellipse cx="100" cy="100" rx="87.5" ry="59.5" stroke-width="0.9"/>`;
const RECT_FRAME = `<rect x="12" y="38" width="176" height="124" rx="3" stroke-width="2.6"/><rect x="17.5" y="43.5" width="165" height="113" rx="1" stroke-width="0.9"/>`;
const HEX_FRAME = `<path d="M100 6L181.4 53V147L100 194L18.6 147V53Z" stroke-width="2.6"/><path d="M100 14L174.5 57V143L100 186L25.5 143V57Z" stroke-width="0.9"/>`;

const dateLines = (date: string, day: string, x: number, y: number) => (date ? txt(date, x, y, 10, 1.4) + (day ? txt(day, x, y + 12.5, 7.5, 2.4, 500) : '') : '');

/** right-hand text block used by the rect and oval (side-motif) layouts */
function sideText(name: string, country: string, date: string, day: string, cx: number, top: number, w: number) {
  const size = Math.min(22, (w / Math.max(4, name.length)) * 1.25);
  return (
    txt(name, cx, top, size, name.length > 7 ? 1.5 : 3.2) +
    line(`M${cx - w / 2} ${top + 9}H${cx + w / 2}`, 0.9) +
    txt(country, cx, top + 24, 9.5, 3.2) +
    dateLines(date, day, cx, top + 44)
  );
}

type Draw = (ctx: { u: string; name: string; country: string; date: string; day: string }) => string;

const MOTIFS: Record<string, Draw> = {
  alps: ({ u, name, country, date, day }) =>
    ROUND_FRAME + arcText(u, name, country) +
    line('M48 118L72 88l10 12 18-34 14 24 8-8 30 36', 1.5) + line('M93 79.5l4.2 5 3-4.2 3.6 5 2.4-3.6M67.6 93.6l3 3.4 2.6-3', 1) +
    line('M44 118H156', 0.9) + `<circle cx="126" cy="70" r="6.5" stroke-width="1.1"/>` +
    dateLines(date, day, 100, 134),
  pyramid: ({ u, name, country, date, day }) =>
    ROUND_FRAME + arcText(u, name, country) +
    line('M48 119L80 78l30 41zM80 78l9 41', 1.4) + line('M100 119l22-28 24 28M122 91l5 28', 1.2) + line('M44 119H156', 0.9) +
    `<circle cx="128" cy="68" r="6" stroke-width="1.1"/>` + line('M56 126h10M74 126h22M106 126h8', 0.8) +
    dateLines(date, day, 100, 137),
  torii: ({ name, country, date, day }) =>
    RECT_FRAME +
    line('M27 70Q58 60.5 89 70M29.5 75.5Q58 67 86.5 75.5', 1.6) + line('M34.5 91H81.5', 1.5) +
    line('M42 75.5L40 141M74 75.5L76 141', 1.9) + line('M58 71.5V91M35 141h10M71 141h10', 1.2) +
    sideText(name, country, date, day, 137, 84, 72),
  aurora: ({ name, country, date, day }) =>
    HEX_FRAME +
    line('M38 78C54 52 74 86 96 60S136 44 162 70', 1.5) + line('M46 94C62 72 80 100 102 78S140 64 156 86', 0.9) +
    line('M50 68v10M60 66v9M70 70v10M80 71v9M90 66v10M100 60v12M110 56v10M120 54v12M130 55v9M140 58v10M150 63v9', 0.8) +
    line('M36 126L62 106l16 12 22-20 24 22 14-10 26 16', 1.3) +
    dot(62, 42, 1.1) + dot(100, 32, 1.3) + dot(140, 40, 1.1) + dot(84, 46, 0.8) + dot(122, 46, 0.8) +
    txt(country, 100, 148, Math.min(17, 150 / Math.max(5, country.length)), country.length > 8 ? 2 : 5) +
    (name === country ? '' : txt(name, 100, 159, 7.5, 2.6, 500)) +
    dateLines(date, day, 100, name === country ? 163 : 171),
  eiffel: ({ name, country, date, day }) =>
    OVAL_FRAME +
    line('M38 146Q53 118 55.5 54M73 146Q58 118 55.5 54', 1.5) + line('M44.5 126H66.5M49.6 104H61.4M52.8 82H58.2M55.5 54V46', 1.3) +
    line('M45 146Q55.5 128 66 146', 1.1) + line('M30 146H82', 0.9) +
    sideText(name, country, date, day, 130, 86, 76),
  gondola: ({ name, country, date, day }) =>
    OVAL_FRAME +
    txt(name, 100, 76, Math.min(20, 150 / Math.max(5, name.length)), 5) + txt(country, 100, 89, 8, 3.2, 500) +
    line('M30 102C42 118 62 122 88 122S142 116 160 96', 1.6) + line('M38 107C54 112 72 114 92 114S136 110 151 100', 0.9) +
    line('M30 102l-2.5-11 6 4M160 96l3-8', 1.3) + line('M116 92L104 121', 1) +
    line('M44 132q6-4 12 0t12 0M88 134q6-4 12 0t12 0M130 130q6-4 12 0', 0.8) +
    dateLines(date, '', 100, 149),
  generic: ({ u, name, country, date, day }) =>
    ROUND_FRAME + arcText(u, name, country) +
    line('M100 62l5.5 27.5L133 95l-27.5 5.5L100 128l-5.5-27.5L67 95l27.5-5.5z', 1.2) + `<circle cx="100" cy="95" r="3" stroke-width="1"/>` +
    dateLines(date, day, 100, 142),
};

/** SVG markup for a destination's stamp (static artwork + escaped text). */
export function stampMarkup(d: DestinationDef, o: StampOptions = {}): string {
  const u = `st${o.uid ?? d.id}${o.ghost ? 'g' : ''}`;
  const seed = Math.floor(hash01(d.id + (o.at ?? 0)) * 90) + 1;
  const draw = MOTIFS[d.stamp.motif] ?? MOTIFS.generic;
  const body = draw({
    u,
    name: d.nameEn.toUpperCase(),
    country: d.countryEn.toUpperCase(),
    date: o.ghost || !o.at ? '' : fmtDateEn(o.at),
    day: o.ghost || !o.day ? '' : `DAY ${pad2(o.day)}`,
  }).replace(/(\d)\.(\d)00/g, '$1.$2');
  const color = o.ink ?? 'currentColor';
  const filter = o.ghost
    ? ''
    : `<filter id="${u}f" x="-8%" y="-8%" width="116%" height="116%" color-interpolation-filters="sRGB">` +
      `<feTurbulence type="fractalNoise" baseFrequency="0.045" numOctaves="2" seed="${seed}" result="w"/>` +
      `<feDisplacementMap in="SourceGraphic" in2="w" scale="2.4" xChannelSelector="R" yChannelSelector="G" result="d"/>` +
      `<feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" seed="${seed + 11}" result="g"/>` +
      `<feColorMatrix in="g" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -5.2 3.9" result="m"/>` +
      `<feComposite in="d" in2="m" operator="in" result="e"/>` +
      `<feColorMatrix in="w" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -1.5 1.62" result="m2"/>` +
      `<feComposite in="e" in2="m2" operator="in"/>` +
      `</filter>`;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" width="200" height="200" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" style="color:${esc(color)}" aria-hidden="true">` +
    `<defs>${filter}</defs>` +
    `<g ${o.ghost ? 'stroke-dasharray="1.5 4.5" opacity="0.5"' : `filter="url(#${u}f)"`}>${body}</g>` +
    `</svg>`
  );
}

export function stampEl(d: DestinationDef, o: StampOptions = {}): SVGSVGElement {
  return svgEl(stampMarkup(d, o), 'stamp-svg');
}

/** ink colour of a destination's stamp on paper */
export const stampInk = (d: DestinationDef) => inkOf(d.accent, 0.4);

/** stable small rotation for a stamp / print, in degrees */
export const tilt = (key: string, max = 7) => (hash01(key, 3) * 2 - 1) * max;
