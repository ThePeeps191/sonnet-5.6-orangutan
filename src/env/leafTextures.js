// Paints the rainforest leaf atlas on 2D canvases: colour + cut-out in one
// texture, vein relief (normal) + thickness (for translucency) in another.
//   tile 0: broad dipterocarp leaf with a drip tip
//   tile 1: small glossy elliptic leaf
//   tile 2: large heart-shaped aroid leaf
//   tile 3: fern frond
import * as THREE from 'three';
import { mulberry32, fbm, smooth, clamp } from '../lib/noise.js';

const S = 1024;

function canvas() {
  const c = document.createElement('canvas');
  c.width = S; c.height = S;
  return c;
}

const hsl = (h, s, l, a = 1) => `hsla(${h}, ${s}%, ${l}%, ${a})`;

// outline half-width (0..0.5 of the tile) as a function of t = 0 stem .. 1 tip
const SHAPES = [
  (t) => {
    if (t < 0.05) return 0.008;
    const u = (t - 0.05) / 0.95;
    const body = Math.pow(Math.sin(Math.PI * Math.min(1, Math.pow(u, 0.82) * 1.02)), 0.82);
    const tip = u > 0.86 ? Math.max(0.035 * (1 - u) / 0.14, 0) : 0;
    return Math.max(0.40 * body * (u > 0.86 ? 1 - smooth(0.86, 0.97, u) * 0.8 : 1), tip);
  },
  (t) => (t < 0.07 ? 0.01 : 0.34 * Math.pow(Math.sin(Math.PI * Math.pow((t - 0.07) / 0.93, 0.9)), 0.9)),
  (t) => {
    if (t < 0.02) return 0.012;
    const u = t;
    const lobe = 0.47 * Math.pow(Math.sin(Math.PI * clamp(0.14 + u * 0.86, 0, 1)), 0.7);
    return lobe * (1 - Math.pow(u, 5) * 0.25);
  },
];

function outlinePath(ctx, shape, rnd, wob) {
  const N = 140;
  const phase = rnd() * 6;
  const pt = (i, side) => {
    const t = i / N;
    const w = shape(t) * (1 + wob * fbm(t * 9 + phase, side * 3.7, 0.5, 3) + 0.010 * Math.sin(t * 46 + side));
    return [S / 2 + side * w * S, S - 10 - t * (S - 20)];
  };
  ctx.beginPath();
  for (let i = 0; i <= N; i++) { const [x, y] = pt(i, 1); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
  for (let i = N; i >= 0; i--) { const [x, y] = pt(i, -1); ctx.lineTo(x, y); }
  ctx.closePath();
}

function paintBlade(rnd, kind) {
  const col = canvas(), mask = canvas(), hgt = canvas();
  const c = col.getContext('2d'), m = mask.getContext('2d'), h = hgt.getContext('2d');
  const shape = SHAPES[kind];
  const hue = [96, 104, 108][kind], sat = [52, 56, 50][kind], lum = [19, 16, 17][kind];

  c.fillStyle = hsl(hue, sat, lum); c.fillRect(0, 0, S, S);
  for (let i = 0; i < 900; i++) {
    const x = rnd() * S, y = rnd() * S, r = 12 + rnd() * rnd() * 130;
    const g = c.createRadialGradient(x, y, 0, x, y, r);
    const dh = (rnd() - 0.55) * 20, dl = (rnd() - 0.5) * 11;
    g.addColorStop(0, hsl(hue + dh, sat, lum + dl, 0.28));
    g.addColorStop(1, hsl(hue + dh, sat, lum + dl, 0));
    c.fillStyle = g; c.fillRect(x - r, y - r, r * 2, r * 2);
  }
  h.fillStyle = '#707070'; h.fillRect(0, 0, S, S);

  // venation
  const baseY = S - 10, topY = 14;
  const vein = (pts, width, light, relief) => {
    for (const [ctx, style, wm] of [[c, hsl(hue - 22, 46, lum + light, 0.78), 1], [h, `rgba(255,255,255,${relief})`, 1.5]]) {
      ctx.strokeStyle = style; ctx.lineCap = 'round';
      for (let i = 0; i < pts.length - 1; i++) {
        ctx.lineWidth = Math.max(0.7, width * (1 - (i / pts.length) * 0.82) * wm);
        ctx.beginPath(); ctx.moveTo(pts[i][0], pts[i][1]); ctx.lineTo(pts[i + 1][0], pts[i + 1][1]); ctx.stroke();
      }
    }
  };
  // fine net
  for (let i = 0; i < 5200; i++) {
    const x = rnd() * S, y = rnd() * S, a = rnd() * 6.28, l = 6 + rnd() * 22;
    c.strokeStyle = hsl(hue - 16, 40, lum + 9, 0.20); c.lineWidth = 0.9;
    c.beginPath(); c.moveTo(x, y); c.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); c.stroke();
    h.strokeStyle = 'rgba(255,255,255,0.16)'; h.lineWidth = 1.6;
    h.beginPath(); h.moveTo(x, y); h.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); h.stroke();
  }
  const pairs = [11, 8, 7][kind];
  const mid = [];
  for (let i = 0; i <= 30; i++) mid.push([S / 2 + Math.sin(i / 30 * 3.1) * 7, baseY + (topY - baseY) * (i / 30)]);
  for (let k = 0; k < pairs; k++) {
    for (const side of [-1, 1]) {
      const t0 = kind === 2 ? 0.05 + (k / pairs) * 0.72 : 0.07 + ((k + (side > 0 ? 0.35 : 0)) / pairs) * 0.80;
      const y0 = baseY + (topY - baseY) * t0;
      const reach = kind === 2 ? 0.20 + 0.05 * rnd() : 0.13 + 0.03 * rnd();
      const pts = [];
      for (let i = 0; i <= 18; i++) {
        const u = i / 18;
        const tt = Math.min(0.99, t0 + reach * Math.pow(u, 1.5) + (kind === 2 && k === 0 ? -0.04 * u : 0));
        const w = shape(tt) * 0.95 * Math.pow(u, 0.86);
        pts.push([S / 2 + side * w * S + (rnd() - 0.5) * 3, i === 0 ? y0 : baseY + (topY - baseY) * tt]);
      }
      vein(pts, kind === 2 ? 11 : 7, 17, 0.62);
      for (let s = 3; s < 15; s += 3) {
        const a = pts[s];
        vein([a, [a[0] + side * 26, a[1] - 4 - rnd() * 18], [a[0] + side * 54, a[1] - 20 - rnd() * 26]], 2.4, 12, 0.35);
      }
    }
  }
  vein(mid, kind === 2 ? 22 : 15, 24, 0.95);

  // age: spots, nibbles, browned margins
  const spots = [26, 12, 18][kind];
  for (let i = 0; i < spots; i++) {
    const x = S / 2 + (rnd() - 0.5) * S * 0.7, y = rnd() * S, r = 3 + rnd() * rnd() * 22;
    const g = c.createRadialGradient(x, y, 0, x, y, r * 2.1);
    g.addColorStop(0, hsl(30, 45, 14, 0.85)); g.addColorStop(0.42, hsl(38, 52, 22, 0.7)); g.addColorStop(0.65, hsl(60, 58, 28, 0.4)); g.addColorStop(1, hsl(70, 50, 30, 0));
    c.fillStyle = g; c.beginPath(); c.arc(x, y, r * 2.1, 0, 7); c.fill();
  }
  outlinePath(c, shape, mulberry32(kind * 17 + 3), 0.07);
  c.strokeStyle = hsl(44, 52, 24, 0.40); c.lineWidth = 16; c.stroke();
  c.strokeStyle = hsl(28, 46, 17, 0.45); c.lineWidth = 6; c.stroke();

  m.fillStyle = '#000'; m.fillRect(0, 0, S, S);
  outlinePath(m, shape, mulberry32(kind * 17 + 3), 0.07);
  m.fillStyle = '#fff'; m.fill();
  // stalk
  m.fillRect(S / 2 - 7, S - 60, 14, 60);
  // insect holes
  m.fillStyle = '#000';
  for (let i = 0; i < [7, 2, 4][kind]; i++) {
    const x = S / 2 + (rnd() - 0.5) * S * 0.46, y = S * (0.18 + rnd() * 0.62), r = 3 + rnd() * rnd() * 17;
    m.beginPath();
    for (let a = 0; a < 6.28; a += 0.5) {
      const rr = r * (0.6 + rnd() * 0.8);
      a === 0 ? m.moveTo(x + rr, y) : m.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
    }
    m.fill();
    c.strokeStyle = hsl(34, 48, 18, 0.85); c.lineWidth = 5; c.beginPath(); c.arc(x, y, r * 1.08, 0, 7); c.stroke();
  }
  if (kind === 2) { // basal notch of the heart shape
    m.beginPath(); m.moveTo(S / 2 - 70, S); m.quadraticCurveTo(S / 2 - 8, S - 40, S / 2 - 7, S - 128);
    m.lineTo(S / 2 + 7, S - 128); m.quadraticCurveTo(S / 2 + 8, S - 40, S / 2 + 70, S); m.fill();
    m.fillStyle = '#fff'; m.fillRect(S / 2 - 7, S - 130, 14, 130);
  }
  return { col, mask, hgt };
}

function paintFrond(rnd) {
  const col = canvas(), mask = canvas(), hgt = canvas();
  const c = col.getContext('2d'), m = mask.getContext('2d'), h = hgt.getContext('2d');
  c.fillStyle = hsl(98, 52, 18); c.fillRect(0, 0, S, S);
  h.fillStyle = '#707070'; h.fillRect(0, 0, S, S);
  m.fillStyle = '#000'; m.fillRect(0, 0, S, S);
  const N = 30;
  for (let k = 0; k < N; k++) {
    const t = 0.05 + (k / N) * 0.93;
    const y = S - 12 - t * (S - 30);
    const len = S * 0.45 * Math.pow(Math.sin(Math.PI * (0.10 + t * 0.88)), 0.8);
    for (const side of [-1, 1]) {
      const wdt = (S / N) * 0.50 * (1 - 0.4 * t);
      const lift = len * (0.20 + 0.12 * rnd()) + 14;
      const x0 = S / 2, y0 = y + (side > 0 ? 8 : -6);
      const leaf = (ctx) => {
        ctx.beginPath(); ctx.moveTo(x0, y0 + wdt * 0.5);
        for (let i = 1; i <= 14; i++) {
          const u = i / 14, w = wdt * Math.pow(Math.sin(Math.PI * (0.18 + u * 0.82)), 0.8) * (1 + (i % 2) * 0.17);
          ctx.lineTo(x0 + side * len * u, y0 - lift * Math.pow(u, 1.3) + w);
        }
        for (let i = 13; i >= 0; i--) {
          const u = i / 14, w = wdt * Math.pow(Math.sin(Math.PI * (0.18 + u * 0.82)), 0.8) * (1 + (i % 2) * 0.17);
          ctx.lineTo(x0 + side * len * u, y0 - lift * Math.pow(u, 1.3) - w);
        }
        ctx.closePath();
      };
      leaf(m); m.fillStyle = '#fff'; m.fill();
      leaf(c); c.fillStyle = hsl(92 + rnd() * 18, 50, 15 + rnd() * 9, 0.9); c.fill();
      for (const [ctx, style] of [[c, hsl(76, 44, 34, 0.75)], [h, 'rgba(255,255,255,0.7)']]) {
        ctx.strokeStyle = style; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.moveTo(x0, y0); ctx.quadraticCurveTo(x0 + side * len * 0.5, y0 - lift * 0.34, x0 + side * len * 0.94, y0 - lift * 0.92); ctx.stroke();
      }
    }
  }
  for (const [ctx, style] of [[c, hsl(60, 40, 28)], [m, '#fff'], [h, '#fff']]) {
    ctx.strokeStyle = style; ctx.lineWidth = 11; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(S / 2, S); ctx.lineTo(S / 2, 24); ctx.stroke();
  }
  return { col, mask, hgt };
}

export function makeLeafAtlas() {
  const rnd = mulberry32(424242);
  const tiles = [paintBlade(rnd, 0), paintBlade(rnd, 1), paintBlade(rnd, 2), paintFrond(rnd)];
  const A = S * 2;
  const albedo = new Uint8Array(A * A * 4);
  const normal = new Uint8Array(A * A * 4);
  tiles.forEach((tile, n) => {
    const ox = (n % 2) * S, oy = Math.floor(n / 2) * S;
    const col = tile.col.getContext('2d').getImageData(0, 0, S, S).data;
    const msk = tile.mask.getContext('2d').getImageData(0, 0, S, S).data;
    // soften the height field before differentiating it
    const blur = canvas();
    const bx = blur.getContext('2d');
    bx.filter = 'blur(2.2px)';
    bx.drawImage(tile.hgt, 0, 0);
    const hd = bx.getImageData(0, 0, S, S).data;
    const H = (x, y) => hd[(Math.min(S - 1, Math.max(0, y)) * S + Math.min(S - 1, Math.max(0, x))) * 4];
    for (let y = 0; y < S; y++) {
      const src = S - 1 - y; // flip: texture v = 0 is the stalk
      for (let x = 0; x < S; x++) {
        const s = (src * S + x) * 4;
        const d = ((oy + y) * A + ox + x) * 4;
        albedo[d] = col[s]; albedo[d + 1] = col[s + 1]; albedo[d + 2] = col[s + 2];
        albedo[d + 3] = msk[s];
        const dx = (H(x + 2, src) - H(x - 2, src)) / 255;
        const dy = (H(x, src - 2) - H(x, src + 2)) / 255;
        let nx = -dx * 2.2, ny = -dy * 2.2, nz = 1;
        const l = Math.hypot(nx, ny, nz);
        nx /= l; ny /= l; nz /= l;
        normal[d] = (nx * 0.5 + 0.5) * 255;
        normal[d + 1] = (ny * 0.5 + 0.5) * 255;
        normal[d + 2] = (nz * 0.5 + 0.5) * 255;
        normal[d + 3] = H(x, src); // thickness
      }
    }
  });
  const make = (data, srgb) => {
    const t = new THREE.DataTexture(data, A, A, THREE.RGBAFormat);
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 8;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.needsUpdate = true;
    return t;
  };
  return { albedo: make(albedo, true), normal: make(normal, false) };
}
