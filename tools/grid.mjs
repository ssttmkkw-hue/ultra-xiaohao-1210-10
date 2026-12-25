import sharp from 'sharp';
const [out, ...f] = process.argv.slice(2); const W = 700, H = 394;
const b = await Promise.all(f.map((x) => sharp(`shots/${x}.png`).resize(W, H, { fit: 'contain' }).toBuffer()));
await sharp({ create: { width: W * 2, height: H * Math.ceil(b.length / 2), channels: 3, background: '#000' } }).composite(b.map((input, k) => ({ input, left: (k % 2) * W, top: (k >> 1) * H }))).png().toFile(`shots/${out}.png`);
