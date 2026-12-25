/** Text helpers for the simulated director's free-input understanding (Chinese, no tokenizer). */

const PUNCT = /[\s，。！？、,.!?~…“”"'‘’「」『』（）()：:；;—\-·]/g;

/** lower-case, strip whitespace and punctuation */
export const norm = (s: string): string => s.toLowerCase().replace(PUNCT, '');

export const hasAny = (text: string, words: readonly string[]): boolean => words.some((w) => text.includes(w));

export const firstOf = (text: string, words: readonly string[]): string | undefined => words.find((w) => text.includes(w));

/** length of the longest common substring */
export function lcs(a: string, b: string): number {
  if (!a || !b) return 0;
  let best = 0;
  let prev = new Uint16Array(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    const cur = new Uint16Array(b.length + 1);
    for (let j = 1; j <= b.length; j++) {
      if (a[i - 1] === b[j - 1]) {
        cur[j] = prev[j - 1] + 1;
        if (cur[j] > best) best = cur[j];
      }
    }
    prev = cur;
  }
  return best;
}

/**
 * How strongly `input` refers to `phrase` (both already normalised).
 * Full containment scores len²; a partial overlap of at least two characters that
 * covers half of the phrase scores a fraction of that. Single characters barely count.
 */
export function phraseScore(input: string, phrase: string): number {
  const p = norm(phrase);
  if (!p) return 0;
  if (input.includes(p)) return p.length === 1 ? 1 : p.length * p.length;
  if (p.length < 3) return 0;
  const l = lcs(input, p);
  if (l >= 2 && l / p.length >= 0.5) return l * l * 0.55;
  return 0;
}

/** Sum of phrase scores, counting each distinct phrase once. */
export function scorePhrases(input: string, phrases: readonly string[]): number {
  let total = 0;
  const seen = new Set<string>();
  for (const ph of phrases) {
    const p = norm(ph);
    if (!p || seen.has(p)) continue;
    seen.add(p);
    total += phraseScore(input, p);
  }
  return total;
}

/** split a label such as 「登山列车 · 前往高山草甸」 into matchable parts */
export const labelParts = (label: string): string[] =>
  label
    .split(/[·・,，、/]|\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

/** Fill {slots} in a template. */
export const fill = (tpl: string, vars: Record<string, string>): string => tpl.replace(/\{(\w+)\}/g, (_, k: string) => vars[k] ?? '');

/** 「傍晚 · 17:50」 */
export function clockText(tod: number): string {
  const t = ((tod % 24) + 24) % 24;
  let h = Math.floor(t);
  let m = Math.round((t - h) * 60);
  if (m === 60) {
    m = 0;
    h = (h + 1) % 24;
  }
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function dayPart(tod: number): string {
  const t = ((tod % 24) + 24) % 24;
  if (t < 4.5) return '深夜';
  if (t < 6.5) return '黎明';
  if (t < 8.5) return '清晨';
  if (t < 11.3) return '上午';
  if (t < 13.3) return '正午';
  if (t < 16.6) return '下午';
  if (t < 18.6) return '傍晚';
  if (t < 22.5) return '夜晚';
  return '深夜';
}

export const WEATHER_WORD: Record<string, string> = { clear: '晴', cloudy: '多云', rain: '雨', snow: '雪', fog: '雾' };
