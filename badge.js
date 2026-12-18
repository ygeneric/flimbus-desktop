const { nativeImage } = require('electron');

const FONT = {
  '0': ['111', '101', '101', '101', '111'],
  '1': ['010', '110', '010', '010', '111'],
  '2': ['111', '001', '111', '100', '111'],
  '3': ['111', '001', '111', '001', '111'],
  '4': ['101', '101', '111', '001', '001'],
  '5': ['111', '100', '111', '001', '111'],
  '6': ['111', '100', '111', '101', '111'],
  '7': ['111', '001', '001', '001', '001'],
  '8': ['111', '101', '111', '101', '111'],
  '9': ['111', '101', '111', '001', '111'],
  '+': ['000', '010', '111', '010', '000'],
};

const RED = [235, 64, 52];

function label(n) {
  if (n > 9) return '9+';
  return String(Math.max(0, n));
}

function blend(buf, w, x, y, rgb, a) {
  if (x < 0 || y < 0 || x >= w || y >= w || a <= 0) return;
  const i = (y * w + x) * 4;
  const da = buf[i + 3] / 255;
  const oa = a + da * (1 - a);
  if (oa <= 0) return;
  buf[i] = Math.round((rgb[2] * a + buf[i] * da * (1 - a)) / oa);
  buf[i + 1] = Math.round((rgb[1] * a + buf[i + 1] * da * (1 - a)) / oa);
  buf[i + 2] = Math.round((rgb[0] * a + buf[i + 2] * da * (1 - a)) / oa);
  buf[i + 3] = Math.round(oa * 255);
}

function disc(buf, w, cx, cy, r, rgb) {
  const x0 = Math.floor(cx - r - 1);
  const x1 = Math.ceil(cx + r + 1);
  for (let y = Math.floor(cy - r - 1); y <= Math.ceil(cy + r + 1); y++) {
    for (let x = x0; x <= x1; x++) {
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      const a = Math.max(0, Math.min(1, r - d + 0.5));
      if (a > 0) blend(buf, w, x, y, rgb, a);
    }
  }
}

function overlay(n) {
  const w = 32;
  const buf = Buffer.alloc(w * w * 4);
  disc(buf, w, 16, 16, 15, [255, 255, 255]);
  disc(buf, w, 16, 16, 13.5, RED);
  const text = label(n);
  const scale = 3;
  const gap = 3;
  const glyphW = 3 * scale;
  const total = text.length * glyphW + (text.length - 1) * gap;
  let x0 = Math.round(16 - total / 2);
  const y0 = Math.round(16 - (5 * scale) / 2);
  for (const ch of text) {
    const g = FONT[ch];
    if (g) {
      for (let r = 0; r < 5; r++) {
        for (let c = 0; c < 3; c++) {
          if (g[r][c] !== '1') continue;
          for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) blend(buf, w, x0 + c * scale + dx, y0 + r * scale + dy, [255, 255, 255], 1);
        }
      }
    }
    x0 += glyphW + gap;
  }
  return nativeImage.createFromBitmap(buf, { width: w, height: w });
}

function withDot(base, size) {
  const img = base.resize({ width: size, height: size, quality: 'best' });
  const buf = Buffer.from(img.toBitmap());
  const r = size * 0.24;
  const cx = size - r - size * 0.02;
  const cy = r + size * 0.02;
  disc(buf, size, cx, cy, r + Math.max(1, size * 0.05), [27, 24, 32]);
  disc(buf, size, cx, cy, r, RED);
  return { buf, size };
}

function trayImage(base, unread) {
  const sizes = [16, 24, 32, 48];
  const out = nativeImage.createEmpty();
  const factors = { 16: 1, 24: 1.5, 32: 2, 48: 3 };
  for (const s of sizes) {
    let buffer;
    if (unread > 0) {
      const d = withDot(base, s);
      buffer = d.buf;
      out.addRepresentation({ scaleFactor: factors[s], width: s, height: s, buffer });
    } else {
      const img = base.resize({ width: s, height: s, quality: 'best' });
      out.addRepresentation({ scaleFactor: factors[s], width: s, height: s, buffer: Buffer.from(img.toBitmap()) });
    }
  }
  return out;
}

module.exports = { overlay, trayImage, label };
