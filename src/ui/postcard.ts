import { hosted, hostUse, type HostDownloads } from '@/core/host';
import type { PhotoMeta } from '@/game/types';
import { World } from '@/game/world';
import { stampInk, stampMarkup } from './journal/stamps';
import { fmtDateEn } from './util';

const SERIF = `'Cormorant Garamond','Songti SC','Noto Serif SC','Source Han Serif SC','STSong','SimSun',serif`;
export const contextName = (p: PhotoMeta) =>
  World.node(p.node)?.name ?? (p.context === 'flight' ? '飞机舷窗' : p.context === 'train' ? '列车车窗' : p.context === 'flyover' ? '飞越世界' : '途中');

const load = (src: string) =>
  new Promise<HTMLImageElement>((res, rej) => {
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = rej;
    i.src = src;
  });

/** Compose a print-ready postcard: picture, paper margin, caption, real cancellation stamp. */
export async function makePostcard(src: CanvasImageSource & { width: number; height: number }, p: PhotoMeta, name: string): Promise<HTMLCanvasElement> {
  const landscape = src.width >= src.height;
  const W = landscape ? 1800 : 1350, m = Math.round(W * 0.035), pw = W - m * 2;
  const ph = Math.round(Math.min((pw * src.height) / src.width, landscape ? W * 0.62 : W * 1.2));
  const foot = Math.round(W * (landscape ? 0.115 : 0.17)), H = m + ph + foot;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
  g.fillStyle = '#f3eee2';
  g.fillRect(0, 0, W, H);
  // cover-crop the picture into its window
  const k = Math.max(pw / src.width, ph / src.height), sw = pw / k, sh = ph / k;
  g.drawImage(src, (src.width - sw) / 2, (src.height - sh) / 2, sw, sh, m, m, pw, ph);
  await document.fonts.load(`500 40px "Cormorant Garamond"`).catch(() => {});
  const d = World.dest(p.dest), base = m + ph + foot * 0.45, f = (n: number) => Math.round(W * n * (landscape ? 1 : 1.35));
  const text = (s: string, x: number, y: number, size: number, color: string, ls = 0, align: CanvasTextAlign = 'left') => {
    g.font = `400 ${size}px ${SERIF}`;
    g.fillStyle = color;
    g.textAlign = align;
    if ('letterSpacing' in g) (g as any).letterSpacing = `${ls}px`;
    g.fillText(s, x, y);
  };
  const maxChars = landscape ? 30 : 18;
  const cap = p.caption || contextName(p);
  text(cap.length > maxChars ? cap.slice(0, maxChars) + '…' : cap, m, base, f(0.0185), '#2b2721', W * 0.0022);
  const place = d ? `${contextName(p)} · ${d.name}` : contextName(p);
  text(`${p.caption ? place + '    ' : d ? d.name + '    ' : ''}${fmtDateEn(p.at)}${name ? `    ${name}` : ''}`, m, base + f(0.02), f(0.0112), '#8a8070', W * 0.0012);
  const s = Math.round(foot * 0.86);
  text('WORLD ROAMER', W - m - (d ? s + W * 0.022 : 0), base + f(0.02), f(0.0105), '#a89d8a', W * 0.003, 'right');
  if (d) {
    try {
      const img = await load('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(stampMarkup(d, { at: p.at, ink: stampInk(d), uid: 'pc' })));
      g.save();
      g.globalCompositeOperation = 'multiply';
      g.globalAlpha = 0.86;
      g.translate(W - m - s * 0.5, m + ph + foot * 0.5);
      g.rotate(-0.14);
      g.drawImage(img, -s / 2, -s / 2, s, s);
      g.restore();
    } catch {
      /* the card is complete without it */
    }
  }
  return c;
}

export const toBlob = (c: HTMLCanvasElement, q = 0.92) => new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('toBlob'))), 'image/jpeg', q));

export async function blobToCanvas(b: Blob): Promise<HTMLCanvasElement> {
  const url = URL.createObjectURL(b);
  try {
    const i = await load(url), c = document.createElement('canvas');
    c.width = i.naturalWidth;
    c.height = i.naturalHeight;
    c.getContext('2d')!.drawImage(i, 0, 0);
    return c;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** System share sheet on phones when available, otherwise a file download. */
export async function saveFile(blob: Blob, name: string, touch: boolean): Promise<'shared' | 'saved' | 'cancelled' | 'unavailable'> {
  if (hosted()) {
    // a sandboxed preview blocks ordinary downloads; its host may offer them instead
    const d = await hostUse<HostDownloads>('downloads');
    if (!d) return 'unavailable';
    try {
      await d.save({ filename: name, data: blob });
      return 'saved';
    } catch {
      return 'cancelled';
    }
  }
  const file = new File([blob], name, { type: blob.type });
  if (touch && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return 'shared';
    } catch (e) {
      if ((e as Error).name === 'AbortError') return 'cancelled';
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 20000);
  return 'saved';
}

export const NO_DOWNLOAD = '这个页面不允许下载，可以长按或右键图片保存';
