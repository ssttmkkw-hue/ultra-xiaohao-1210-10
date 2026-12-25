import * as THREE from 'three';
import { rng } from '@/core/math';

/**
 * Tileable 256² noise texture shared by every Kyoto material.
 *   R  fine value noise (≈ 2 px features)        → grain, speckle
 *   G  tileable fbm (broad, cloudy)               → stains, puddles, moss
 *   B  second fbm (decorrelated)                  → tint variation
 *   A  white noise                                → dither / sparkle
 */
export function makeNoiseTexture(): THREE.DataTexture {
  const N = 256;
  const r = rng(20241);
  const lattice = (size: number) => {
    const a = new Float32Array(size * size);
    for (let i = 0; i < a.length; i++) a[i] = r();
    return a;
  };
  const sample = (a: Float32Array, size: number, x: number, y: number) => {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    let fx = x - xi;
    let fy = y - yi;
    fx = fx * fx * (3 - 2 * fx);
    fy = fy * fy * (3 - 2 * fy);
    const x0 = ((xi % size) + size) % size;
    const y0 = ((yi % size) + size) % size;
    const x1 = (x0 + 1) % size;
    const y1 = (y0 + 1) % size;
    const v00 = a[y0 * size + x0];
    const v10 = a[y0 * size + x1];
    const v01 = a[y1 * size + x0];
    const v11 = a[y1 * size + x1];
    return (v00 * (1 - fx) + v10 * fx) * (1 - fy) + (v01 * (1 - fx) + v11 * fx) * fy;
  };
  const fbm = (octs: number[], lats: Float32Array[], u: number, v: number) => {
    let s = 0;
    let amp = 0.5;
    let norm = 0;
    for (let i = 0; i < octs.length; i++) {
      s += amp * sample(lats[i], octs[i], u * octs[i], v * octs[i]);
      norm += amp;
      amp *= 0.55;
    }
    return s / norm;
  };
  const fine = lattice(128);
  const octG = [4, 8, 16, 32, 64];
  const octB = [3, 7, 14, 28, 56];
  const latG = octG.map(lattice);
  const latB = octB.map(lattice);
  const data = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const u = x / N;
      const v = y / N;
      const i = (y * N + x) * 4;
      const f = 0.65 * sample(fine, 128, u * 128, v * 128) + 0.35 * r();
      // stretch the fbm contrast so thresholds are useful
      const g = Math.min(1, Math.max(0, (fbm(octG, latG, u, v) - 0.5) * 2.1 + 0.5));
      const b = Math.min(1, Math.max(0, (fbm(octB, latB, u, v) - 0.5) * 2.1 + 0.5));
      data[i] = f * 255;
      data[i + 1] = g * 255;
      data[i + 2] = b * 255;
      data[i + 3] = r() * 255;
    }
  const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// ------------------------------------------------------------------ sign atlas

export type UVRect = [number, number, number, number];

const SERIF = '"Yu Mincho","Hiragino Mincho ProN","Songti SC","Noto Serif CJK JP","Noto Serif SC","STSong","SimSun","IPAMincho",serif';

interface Cell {
  x: number;
  y: number;
  w: number;
  h: number;
  draw: (g: CanvasRenderingContext2D, w: number, h: number, r: () => number) => void;
}

/** slightly irregular brush-like text: draw twice with tiny offsets and a soft edge */
function brush(g: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, color: string, vertical = false, weight = 600) {
  g.save();
  g.fillStyle = color;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `${weight} ${size}px ${SERIF}`;
  const chars = vertical ? [...text] : [text];
  const step = size * 1.08;
  const y0 = vertical ? y - ((chars.length - 1) * step) / 2 : y;
  chars.forEach((ch, i) => {
    const cy = vertical ? y0 + i * step : y;
    g.globalAlpha = 0.9;
    g.fillText(ch, x, cy);
    g.globalAlpha = 0.5;
    g.fillText(ch, x + size * 0.012, cy + size * 0.016);
  });
  g.restore();
}

function clothWeave(g: CanvasRenderingContext2D, w: number, h: number, r: () => number, alpha = 0.06) {
  g.save();
  g.globalAlpha = alpha;
  for (let i = 0; i < 260; i++) {
    g.fillStyle = r() > 0.5 ? '#ffffff' : '#000000';
    if (r() > 0.5) g.fillRect(0, r() * h, w, 1);
    else g.fillRect(r() * w, 0, 1, h);
  }
  g.restore();
}

function norenCell(bg: string, fg: string, text: string, crest: 'circle' | 'none' | 'bars' = 'none'): Cell['draw'] {
  return (g, w, h, r) => {
    const grad = g.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, bg);
    grad.addColorStop(1, bg);
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);
    // sun-faded lower edge
    const fade = g.createLinearGradient(0, h * 0.5, 0, h);
    fade.addColorStop(0, 'rgba(255,255,255,0)');
    fade.addColorStop(1, 'rgba(255,255,255,0.07)');
    g.fillStyle = fade;
    g.fillRect(0, 0, w, h);
    clothWeave(g, w, h, r);
    if (crest === 'circle') {
      g.strokeStyle = fg;
      g.lineWidth = h * 0.045;
      g.beginPath();
      g.arc(w / 2, h * 0.52, h * 0.3, 0, Math.PI * 2);
      g.stroke();
      brush(g, text, w / 2, h * 0.53, h * 0.34, fg);
    } else if (crest === 'bars') {
      g.fillStyle = fg;
      g.globalAlpha = 0.85;
      g.fillRect(w * 0.08, h * 0.2, w * 0.84, h * 0.035);
      g.fillRect(w * 0.08, h * 0.8, w * 0.84, h * 0.035);
      g.globalAlpha = 1;
      if (text) brush(g, text, w / 2, h * 0.52, h * 0.42, fg);
    } else if (text) {
      // characters spread across the cloth
      const chars = [...text];
      chars.forEach((ch, i) => brush(g, ch, (w * (i + 0.5)) / chars.length, h * 0.52, h * 0.5, fg));
    }
  };
}

function lanternCell(paper: string, ink: string, text: string, band = ''): Cell['draw'] {
  return (g, w, h) => {
    // warm paper: brighter around the flame height
    const grad = g.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#8a8580');
    grad.addColorStop(0.3, paper);
    grad.addColorStop(0.62, paper);
    grad.addColorStop(1, '#a8a29c');
    g.fillStyle = paper;
    g.fillRect(0, 0, w, h);
    g.globalCompositeOperation = 'multiply';
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);
    g.globalCompositeOperation = 'source-over';
    // bamboo ribs
    g.strokeStyle = 'rgba(40,20,8,0.34)';
    g.lineWidth = 1.4;
    const ribs = 15;
    for (let i = 1; i < ribs; i++) {
      const y = (i / ribs) * h;
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(w, y);
      g.stroke();
    }
    if (band) {
      g.fillStyle = band;
      g.fillRect(0, h * 0.06, w, h * 0.07);
      g.fillRect(0, h * 0.87, w, h * 0.07);
    }
    if (text) brush(g, text, w / 2, h * 0.5, [...text].length > 1 ? h * 0.27 : h * 0.4, ink, true, 700);
  };
}

function boardCell(text: string, vertical: boolean, bg = '#3a2616', fg = '#e8dcc0'): Cell['draw'] {
  return (g, w, h, r) => {
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);
    // wood grain along the long side
    g.globalAlpha = 0.16;
    for (let i = 0; i < 90; i++) {
      g.fillStyle = r() > 0.5 ? '#000' : '#8a6a48';
      if (vertical) g.fillRect(r() * w, 0, 1 + r() * 1.5, h);
      else g.fillRect(0, r() * h, w, 1 + r() * 1.5);
    }
    g.globalAlpha = 1;
    // border groove
    g.strokeStyle = 'rgba(0,0,0,0.5)';
    g.lineWidth = 3;
    g.strokeRect(3, 3, w - 6, h - 6);
    const n = [...text].length;
    if (vertical) brush(g, text, w / 2, h / 2, Math.min(w * 0.72, (h * 0.86) / (n * 1.08)), fg, true);
    else {
      const size = Math.min(h * 0.66, (w * 0.86) / n);
      [...text].forEach((ch, i) => brush(g, ch, w / 2 + (i - (n - 1) / 2) * size * 1.08, h / 2, size, fg));
    }
  };
}

const CELLS: Record<string, Cell> = {
  // ---- noren (cloth) 512×224
  'noren-cha': { x: 0, y: 0, w: 512, h: 224, draw: norenCell('#1d2b4f', '#e9e4d6', '茶', 'circle') },
  'noren-kanmi': { x: 512, y: 0, w: 512, h: 224, draw: norenCell('#e6dcc6', '#2a2018', '甘味処') },
  'noren-maru': { x: 0, y: 232, w: 512, h: 224, draw: norenCell('#7a3a22', '#ecdcc0', '京', 'circle') },
  'noren-furin': { x: 512, y: 232, w: 512, h: 224, draw: norenCell('#2c4368', '#e9e4d6', '風鈴') },
  // ---- short full-width shop-front noren 512×96
  'noren-long-a': { x: 0, y: 464, w: 512, h: 96, draw: norenCell('#1d2b4f', '#e9e4d6', '', 'bars') },
  'noren-long-b': { x: 512, y: 464, w: 512, h: 96, draw: norenCell('#6a2f1f', '#ecdcc0', '', 'bars') },
  // ---- paper lanterns 112×224
  'lan-cha': { x: 0, y: 568, w: 112, h: 224, draw: lanternCell('#f6e8cf', '#1c120c', '茶') },
  'lan-red': { x: 120, y: 568, w: 112, h: 224, draw: lanternCell('#e5482c', '#1a0c08', '酒') },
  'lan-yasaka': { x: 240, y: 568, w: 112, h: 224, draw: lanternCell('#f6e8cf', '#a02c1c', '八坂', '#a02c1c') },
  'lan-dango': { x: 360, y: 568, w: 112, h: 224, draw: lanternCell('#f6e8cf', '#1c120c', '団子') },
  'lan-plain': { x: 480, y: 568, w: 112, h: 224, draw: lanternCell('#f8ead0', '#000', '') },
  'lan-kyo': { x: 600, y: 568, w: 112, h: 224, draw: lanternCell('#f6e8cf', '#1c120c', '京', '#1c120c') },
  'lan-redplain': { x: 720, y: 568, w: 112, h: 224, draw: lanternCell('#e8502f', '#000', '', '#1a0c08') },
  'lan-yado': { x: 840, y: 568, w: 112, h: 224, draw: lanternCell('#f6e8cf', '#1c120c', '宿') },
  // ---- wooden sign boards
  'sign-kanmi': { x: 0, y: 800, w: 80, h: 220, draw: boardCell('甘味', true) },
  'sign-furin': { x: 88, y: 800, w: 80, h: 220, draw: boardCell('風鈴', true, '#e9dfc8', '#2a1c12') },
  'sign-cha': { x: 176, y: 800, w: 80, h: 220, draw: boardCell('御茶', true) },
  'sign-soba': { x: 264, y: 800, w: 80, h: 220, draw: boardCell('そば', true, '#2a1c12', '#d9c8a4') },
  'sign-dango': { x: 352, y: 800, w: 80, h: 220, draw: boardCell('みたらし', true, '#e9dfc8', '#2a1c12') },
  'sign-stone': { x: 440, y: 800, w: 64, h: 220, draw: boardCell('八坂通', true, '#77746e', '#22201c') },
  'hsign-fushimi': { x: 512, y: 800, w: 256, h: 80, draw: boardCell('伏見稲荷', false, '#3a2616', '#e8dcc0') },
  'hsign-kiyomizu': { x: 512, y: 888, w: 256, h: 80, draw: boardCell('清水寺', false, '#e9dfc8', '#2a1c12') },
  // okiandon (floor lantern sign) faces: paper with text
  'andon-kanmi': { x: 776, y: 800, w: 104, h: 220, draw: lanternCell('#f5e6c8', '#2a1810', '甘味') },
  'andon-cha': { x: 888, y: 800, w: 104, h: 220, draw: lanternCell('#f5e6c8', '#2a1810', '抹茶') },
  // hanging scroll (tea room)
  scroll: {
    x: 960,
    y: 568,
    w: 64,
    h: 224,
    draw: (g, w, h, r) => {
      g.fillStyle = '#e9e0cc';
      g.fillRect(0, 0, w, h);
      // brocade borders top/bottom
      g.fillStyle = '#5b5646';
      g.fillRect(0, 0, w, h * 0.13);
      g.fillRect(0, h * 0.89, w, h * 0.11);
      g.fillStyle = '#8c7a52';
      g.fillRect(0, h * 0.13, w, h * 0.02);
      g.fillRect(0, h * 0.87, w, h * 0.02);
      // ink: an ensō and a few trailing strokes
      g.strokeStyle = 'rgba(20,18,16,0.86)';
      g.lineCap = 'round';
      g.lineWidth = w * 0.085;
      g.beginPath();
      g.arc(w / 2, h * 0.38, w * 0.27, -0.6, Math.PI * 1.72);
      g.stroke();
      g.lineWidth = w * 0.03;
      for (let i = 0; i < 3; i++) {
        g.beginPath();
        const x = w * (0.42 + i * 0.09);
        g.moveTo(x, h * (0.6 + r() * 0.02));
        g.lineTo(x + (r() - 0.5) * 3, h * (0.68 + i * 0.03 + r() * 0.04));
        g.stroke();
      }
      g.fillStyle = '#b3402a';
      g.fillRect(w * 0.62, h * 0.78, w * 0.11, w * 0.11);
    },
  },
};

export interface SignAtlas {
  texture: THREE.CanvasTexture;
  rect(name: string): UVRect;
}

export function makeSignAtlas(): SignAtlas {
  const S = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = S;
  const g = canvas.getContext('2d')!;
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, S, S);
  const r = rng(77);
  for (const c of Object.values(CELLS)) {
    g.save();
    g.beginPath();
    g.rect(c.x, c.y, c.w, c.h);
    g.clip();
    g.translate(c.x, c.y);
    c.draw(g, c.w, c.h, r);
    g.restore();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.needsUpdate = true;
  return {
    texture,
    rect(name: string): UVRect {
      const c = CELLS[name] ?? CELLS['lan-plain'];
      const pad = 1.5;
      return [(c.x + pad) / S, 1 - (c.y + c.h - pad) / S, (c.x + c.w - pad) / S, 1 - (c.y + pad) / S];
    },
  };
}
