import type { Weather } from '@/game/types';

export const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const pad2 = (n: number) => String(Math.floor(n)).padStart(2, '0');

/** 13.5 → "13:30" */
export function todToClock(tod: number) {
  const t = ((tod % 24) + 24) % 24;
  let hh = Math.floor(t);
  let mm = Math.round((t - hh) * 60);
  if (mm === 60) {
    mm = 0;
    hh = (hh + 1) % 24;
  }
  return `${pad2(hh)}:${pad2(mm)}`;
}

export function todWord(tod: number) {
  const t = ((tod % 24) + 24) % 24;
  if (t < 4.5) return '深夜';
  if (t < 6.5) return '拂晓';
  if (t < 9) return '清晨';
  if (t < 11.5) return '上午';
  if (t < 13.5) return '正午';
  if (t < 16.5) return '午后';
  if (t < 18.5) return '傍晚';
  if (t < 20) return '黄昏';
  return '夜晚';
}

export const isNight = (tod: number) => tod < 5.8 || tod > 19.2;

export const WEATHER_WORD: Record<Weather, string> = { clear: '晴', cloudy: '多云', rain: '雨', snow: '雪', fog: '雾' };

/** current wall-clock time at a UTC offset → "HH:MM" */
export function localTime(utcOffset: number, now = new Date()) {
  const m = now.getUTCHours() * 60 + now.getUTCMinutes() + utcOffset * 60;
  const t = ((m % 1440) + 1440) % 1440;
  return `${pad2(t / 60)}:${pad2(t % 60)}`;
}

export function haversineKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const R = 6371;
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

export const fmtKm = (km: number) => Math.round(km / 10) * 10 >= 1000 ? (Math.round(km / 10) * 10).toLocaleString('en-US') : String(Math.round(km / 10) * 10);

/** rough block time for a commercial flight */
export function flightTime(km: number) {
  const hours = km / 830 + 0.6;
  const total = Math.round((hours * 60) / 5) * 5;
  const hh = Math.floor(total / 60);
  const mm = total % 60;
  return { hh, mm, text: hh ? (mm ? `${hh} 小时 ${mm} 分` : `${hh} 小时`) : `${mm} 分` };
}

export function fmtDate(at: number) {
  const d = new Date(at);
  return `${d.getFullYear()}.${pad2(d.getMonth() + 1)}.${pad2(d.getDate())}`;
}

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
/** "10 DEC 2026" — for stamps and postcards */
export function fmtDateEn(at: number) {
  const d = new Date(at);
  return `${pad2(d.getDate())} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

const ROMAN: [number, string][] = [[10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
export function roman(n: number) {
  let out = '';
  for (const [v, s] of ROMAN) while (n >= v) { out += s; n -= v; }
  return out || 'I';
}

const CN = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];
/** 1..99 → 一 / 十二 / 二十三 */
export function cnNum(n: number) {
  n = Math.max(0, Math.floor(n));
  if (n <= 10) return CN[n];
  if (n < 20) return '十' + (n % 10 ? CN[n % 10] : '');
  if (n < 100) return CN[Math.floor(n / 10)] + '十' + (n % 10 ? CN[n % 10] : '');
  return String(n);
}

/** deterministic 0..1 from a string (stable "random" rotations for stamps and prints) */
export function hash01(s: string, salt = 0) {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 13;
  h = Math.imul(h, 0x5bd1e995);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

export const isTouch = () => window.matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;
export const isWeChat = () => /MicroMessenger/i.test(navigator.userAgent);
export const isIOS = () => /iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.userAgent));

/** darken a hex colour toward ink for use on paper (stamps) */
export function inkOf(hex: string, amount = 0.55) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return '#3a3f4a';
  const n = parseInt(m[1], 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  const mix = (c: number, t: number) => Math.round(c * (1 - amount) + t * amount);
  return `rgb(${mix(r, 30)},${mix(g, 28)},${mix(b, 40)})`;
}
