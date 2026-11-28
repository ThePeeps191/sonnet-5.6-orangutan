// A tileable 3D volume of skin micro-structure, computed on load.
//  R: polygonal skin-cell furrows   G: pores   B: soft mottling   A: wrinkles
import * as THREE from 'three';
import { mulberry32, smooth } from '../lib/noise.js';

export function makeSkinDetail(size = 96) {
  const rnd = mulberry32(555);
  const cellGrid = (n) => {
    const pts = new Float32Array(n * n * n * 3);
    for (let i = 0; i < pts.length; i++) pts[i] = rnd();
    return { n, pts };
  };
  const worley = (g, u, v, w, out) => {
    const n = g.n;
    const x = u * n, y = v * n, z = w * n;
    const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
    let f1 = 9, f2 = 9;
    for (let k = -1; k <= 1; k++) {
      const zz = (zi + k + n) % n;
      for (let j = -1; j <= 1; j++) {
        const yy = (yi + j + n) % n;
        for (let i = -1; i <= 1; i++) {
          const xx = (xi + i + n) % n;
          const id = (xx + n * (yy + n * zz)) * 3;
          const dx = xi + i + g.pts[id] - x, dy = yi + j + g.pts[id + 1] - y, dz = zi + k + g.pts[id + 2] - z;
          const d = dx * dx + dy * dy + dz * dz;
          if (d < f1) { f2 = f1; f1 = d; } else if (d < f2) f2 = d;
        }
      }
    }
    out[0] = Math.sqrt(f1); out[1] = Math.sqrt(f2);
    return out;
  };
  const lattice = (n) => {
    const a = new Float32Array(n * n * n);
    for (let i = 0; i < a.length; i++) a[i] = rnd();
    const s = (t) => t * t * (3 - 2 * t);
    return (u, v, w) => {
      const x = u * n, y = v * n, z = w * n;
      const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
      const fx = s(x - xi), fy = s(y - yi), fz = s(z - zi);
      const g = (i, j, k) => a[((xi + i) % n) + n * (((yi + j) % n) + n * ((zi + k) % n))];
      const l = (p, q, t) => p + (q - p) * t;
      return l(
        l(l(g(0, 0, 0), g(1, 0, 0), fx), l(g(0, 1, 0), g(1, 1, 0), fx), fy),
        l(l(g(0, 0, 1), g(1, 0, 1), fx), l(g(0, 1, 1), g(1, 1, 1), fx), fy), fz);
    };
  };

  const cells = cellGrid(11), pores = cellGrid(24);
  const n1 = lattice(6), n2 = lattice(13), w1 = lattice(8), w2 = lattice(15);
  const data = new Uint8Array(size * size * size * 4);
  const o = [0, 0];
  let p = 0;
  for (let z = 0; z < size; z++) {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const u = x / size, v = y / size, w = z / size;
        const jx = (n2(u, v, w) - 0.5) * 0.05;
        worley(cells, (u + jx + 1) % 1, (v - jx + 1) % 1, w, o);
        const furrow = smooth(0.0, 0.24, o[1] - o[0]) * (0.86 + 0.14 * (1 - o[0]));
        worley(pores, u, v, w, o);
        const pore = smooth(0.10, 0.36, o[0]);
        const mot = n1(u, v, w) * 0.65 + n2(u, v, w) * 0.35;
        const r = 1 - Math.abs(w1(u, v, w) * 2 - 1);
        const r2 = 1 - Math.abs(w2(u, v, w) * 2 - 1);
        const wr = 1 - Math.min(1, Math.pow(r, 7) * 0.9 + Math.pow(r2, 9) * 0.55);
        data[p++] = furrow * 255;
        data[p++] = pore * 255;
        data[p++] = mot * 255;
        data[p++] = wr * 255;
      }
    }
  }
  const t = new THREE.Data3DTexture(data, size, size, size);
  t.format = THREE.RGBAFormat;
  t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.unpackAlignment = 1;
  t.needsUpdate = true;
  return t;
}
