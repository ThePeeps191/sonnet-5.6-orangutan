// Eyelids: thick spherical shells that slide over the eyeball. Blinking is a
// true rotation about the eye centre, done in the vertex shader.
import * as THREE from 'three';
import { EYE, srgb, mix3, paintHead } from './head.js';
import { computeNormals } from '../lib/sdf.js';
import { snoise, fbm, smooth, clamp, mulberry32 } from '../lib/noise.js';

const D = Math.PI / 180;
export const LID = { phiIn: -58, phiOut: 62, upper: 20.5, lower: 15.5 };

// margin elevations (degrees) across the aperture, t in [-1, 1]
export function lidMargins(phiDeg) {
  const mid = (LID.phiIn + LID.phiOut) / 2, half = (LID.phiOut - LID.phiIn) / 2;
  const t = (phiDeg - mid) / half;
  const tc = clamp(t, -1, 1);
  const tilt = -3.0 + 3.6 * tc;
  const w = Math.max(0, 1 - tc * tc);
  const up = tilt + LID.upper * Math.pow(w, 0.62) * (1 - 0.10 * tc);
  const lo = tilt - LID.lower * Math.pow(w, 0.78) * (1 + 0.06 * tc);
  return [up, lo];
}

const COL = {
  lid: srgb('#58443d'),
  lidDark: srgb('#40332f'),
  margin: srgb('#20120e'),
  lidLo: srgb('#4a3a35'),
  skin: srgb('#332622'),
  lash: srgb('#120b08'),
};

// Cubic Hermite through [v, radius] rows. (Easing each interval separately
// would leave a flat spot at every row and read as ribbing.)
function profile(rows, v) {
  const n = rows.length;
  let i = 0;
  while (i < n - 2 && v > rows[i + 1][0]) i++;
  const slope = (k) => {
    const a = rows[Math.max(0, k - 1)], b = rows[Math.min(n - 1, k + 1)];
    return (b[1] - a[1]) / (b[0] - a[0]);
  };
  const h = rows[i + 1][0] - rows[i][0];
  const t = clamp((v - rows[i][0]) / h);
  const t2 = t * t, t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * rows[i][1] + (t3 - 2 * t2 + t) * h * slope(i) +
    (-2 * t3 + 3 * t2) * rows[i + 1][1] + (t3 - t2) * h * slope(i + 1);
}

// side: +1 for the ape's left eye (+x), -1 for the right
export function buildLidGeometry(side, headSDF) {
  const NU = 120, NV = 56;
  const pos = [], color = [], skin = [], anim = [], lid = [], rest = [], idx = [];
  const yaw = EYE.yaw * side;
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  const toHead = (p) => [cy * p[0] + sy * p[2] + EYE.x * side, p[1] + EYE.y, -sy * p[0] + cy * p[2] + EYE.z];
  const sph = (phi, th, r) => [
    r * Math.sin(phi * D) * Math.cos(th * D) * side,
    r * Math.sin(th * D),
    r * Math.cos(phi * D) * Math.cos(th * D),
  ];

  const sheet = (upper) => {
    const start = pos.length / 3;
    const edgeRows = [[-1, 0.00025, 1.2], [-0.66, 0.0006, 0.35], [-0.33, 0.00115, 0.0]];
    // a mostly smooth hood with a single soft fold, flaring out to meet the socket
    const rows = upper
      ? [[0, 0.00175], [0.06, 0.00255], [0.20, 0.00292], [0.36, 0.00290], [0.50, 0.00350], [0.70, 0.00440], [1.0, 0.00520]]
      : [[0, 0.00150], [0.06, 0.00232], [0.22, 0.00270], [0.36, 0.00280], [0.50, 0.00340], [0.70, 0.00430], [1.0, 0.00510]];
    const vs = [...edgeRows.map((e) => e[0]), ...Array.from({ length: NV + 1 }, (_, i) => Math.pow(i / NV, 1.25))];

    // distance from the eye centre to the face along each ray, sampled coarsely
    // and blurred so that folds in the skin cannot put teeth into the lid edge
    const GU = 40, GV = 12;
    const grid = [];
    for (let gu = 0; gu <= GU; gu++) {
      const phi = -86 + (176 * gu) / GU;
      const [mu, ml] = lidMargins(phi);
      const margin = upper ? mu : ml, outer = upper ? 58 : -52;
      const col = [];
      for (let gv = 0; gv <= GV; gv++) {
        const th = margin + (outer - margin) * (0.35 + 0.65 * (gv / GV));
        const d = toHead(sph(phi, th, 1)).map((q, k) => q - [EYE.x * side, EYE.y, EYE.z][k]);
        let hit = EYE.r + 0.0072;
        for (let t = EYE.r + 0.0022; t < EYE.r + 0.0088; t += 0.0002) {
          if (headSDF.eval(EYE.x * side + d[0] * t, EYE.y + d[1] * t, EYE.z + d[2] * t) < 0) { hit = t; break; }
        }
        col.push(Math.max(EYE.r + 0.0030, hit));
      }
      grid.push(col);
    }
    for (let pass = 0; pass < 3; pass++) {
      const copy = grid.map((c) => c.slice());
      for (let gu = 0; gu <= GU; gu++) for (let gv = 0; gv <= GV; gv++) {
        let sum = 0, n = 0;
        for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
          const c = copy[gu + a];
          if (c && c[gv + b] !== undefined) { sum += c[gv + b]; n++; }
        }
        grid[gu][gv] = sum / n;
      }
    }
    const skinAt = (iu, v) => {
      const x = (iu / NU) * GU, y = clamp((v - 0.35) / 0.65) * GV;
      const i0 = Math.min(GU - 1, Math.floor(x)), j0 = Math.min(GV - 1, Math.floor(y));
      const fx = x - i0, fy = y - j0;
      const top = grid[i0][j0] + (grid[i0 + 1][j0] - grid[i0][j0]) * fx;
      const bot = grid[i0][j0 + 1] + (grid[i0 + 1][j0 + 1] - grid[i0][j0 + 1]) * fx;
      return top + (bot - top) * fy;
    };
    for (let iu = 0; iu <= NU; iu++) {
      const phi = -86 + (176 * iu) / NU;
      const [mu, ml] = lidMargins(phi);
      const outer = upper ? 58 : -52;
      const margin = upper ? mu : ml;
      const outsideCorner = smooth(LID.phiOut - 6, LID.phiOut + 8, phi) + smooth(LID.phiIn + 6, LID.phiIn - 8, phi);
      for (let iv = 0; iv < vs.length; iv++) {
        const v = vs[iv];
        let th, r;
        if (v < 0) {
          const e = edgeRows[iv];
          th = margin + (upper ? e[2] : -e[2]);
          r = EYE.r + e[1];
        } else {
          th = margin + (outer - margin) * v;
          if (!upper) th += 0;
          r = EYE.r + profile(rows, v);
        }
        // past the corners the two sheets overlap slightly to stay watertight
        if (outsideCorner > 0 && v < 0.12) th += (upper ? -1 : 1) * 2.2 * clamp(outsideCorner) * (1 - v / 0.12);
        r += 0.00009 * fbm(phi * 0.09, th * 0.12, side * 3.1 + (upper ? 0 : 9), 3) * smooth(0.04, 0.2, v);
        const wav = 0;
        // meet the surrounding face, then dive just under it so no rim is visible
        const join = smooth(0.40, 0.76, v);
        if (join > 0) {
          const target = skinAt(iu, v) - 0.00025 + 0.0019 * smooth(0.70, 1.0, v);
          r += (target - r) * join;
        }
        const p = sph(phi, th, r);
        pos.push(p[0], p[1], p[2]);
        const h = toHead(p);
        rest.push(h[0], h[1], h[2]);

        let c = upper ? mix3(COL.lid, COL.lidDark, smooth(0.24, 0.72, v)) : mix3(COL.lidLo, COL.lidDark, smooth(0.18, 0.66, v));
        c = mix3(c, COL.skin, smooth(0.55, 1.0, v));
        c = mix3(c, COL.skin, clamp(outsideCorner) * 0.75);
        c = mix3(c, COL.margin, smooth(0.085, 0.0, v));
        const crs = 0.6 * Math.exp(-(((v - (upper ? 0.360 : 0.31)) / 0.026) ** 2));
        c = mix3(c, COL.lidDark.map((q) => q * 0.55), clamp(crs) * 0.55);
        const m = 1 + 0.25 * fbm(h[0] * 180, h[1] * 180, h[2] * 180, 3);
        const hr = toHead(p);
        const face = paintHead(hr[0], hr[1], hr[2], 0, 0, 1, 0).col;
        const blendFace = smooth(0.34, 0.78, v);
        c = mix3([c[0] * m, c[1] * m, c[2] * m], face, blendFace);
        color.push(c[0], c[1], c[2]);
        const ao = clamp((upper ? 0.92 : 0.9) - 0.18 * clamp(crs) - 0.04 * smooth(0.75, 1.0, v) - (v < 0 ? 0.35 : 0));
        skin.push(ao, 1.0, v < 0.03 ? 0.85 : 0.34, v < 0.04 ? 0.05 : 0.12 + 0.6 * smooth(0.35, 0.9, v));
        anim.push(0, 0);
        // blink: x = weight, y = radians of travel to close the aperture here
        const gap = (mu - ml) * D;
        const w = v < 0 ? 1 : Math.pow(1 - smooth(0.0, upper ? 0.70 : 0.58, v), 1.1);
        lid.push(w, upper ? gap * 0.86 : -gap * 0.17);
      }
    }
    const H = vs.length;
    for (let iu = 0; iu < NU; iu++) {
      for (let iv = 0; iv < H - 1; iv++) {
        const a = start + iu * H + iv, b = start + (iu + 1) * H + iv, c = b + 1, d = a + 1;
        if (upper === (side > 0)) idx.push(a, b, c, a, c, d);
        else idx.push(a, c, b, a, d, c);
      }
    }
  };
  sheet(true);
  sheet(false);

  const lidVerts = pos.length / 3;
  const lidIndexCount = idx.length;
  const normals = computeNormals(new Float32Array(pos), new Uint32Array(idx));

  // eyelashes: short curved slivers along the margins
  const rnd = mulberry32(side > 0 ? 71 : 93);
  const nrm = Array.from(normals.slice(0, lidVerts * 3));
  const lash = (upper, n, len) => {
    for (let k = 0; k < n; k++) {
      const phi = LID.phiIn + 8 + (LID.phiOut - LID.phiIn - 12) * ((k + rnd()) / n);
      const [mu, ml] = lidMargins(phi);
      const m = upper ? mu : ml;
      const dir = upper ? 1 : -1;
      const L = len * (0.55 + 0.65 * rnd()) * (0.6 + 0.4 * smooth(LID.phiIn, 10, phi));
      const sway = (rnd() - 0.5) * 9;
      const pts = [];
      for (let s = 0; s <= 4; s++) {
        const f = s / 4;
        const th = m + dir * (1.4 - 7.5 * f + 15 * f * f);
        pts.push(sph(phi + sway * f, th, EYE.r + 0.00215 + L * f));
      }
      const base = pos.length / 3;
      for (let s = 0; s <= 4; s++) {
        const wd = 0.00011 * (1 - s / 4.4);
        for (const e of [-1, 1]) {
          const p = [pts[s][0] + e * wd, pts[s][1], pts[s][2]];
          pos.push(...p);
          rest.push(...toHead(p));
          const o = Math.hypot(...p);
          nrm.push(p[0] / o, p[1] / o, p[2] / o);
          color.push(...COL.lash);
          skin.push(0.7, 1, 0.05, 0);
          anim.push(0, 0);
          lid.push(1, upper ? (mu - ml) * D * 0.86 : -(mu - ml) * D * 0.17);
        }
      }
      for (let s = 0; s < 4; s++) {
        const a = base + s * 2;
        idx.push(a, a + 1, a + 3, a, a + 3, a + 2);
      }
    }
  };
  lash(true, 70, 0.0048);
  lash(false, 34, 0.0022);

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('aColor', new THREE.Float32BufferAttribute(color, 3));
  g.setAttribute('aSkin', new THREE.Float32BufferAttribute(skin, 4));
  g.setAttribute('aAnim', new THREE.Float32BufferAttribute(anim, 2));
  g.setAttribute('aLid', new THREE.Float32BufferAttribute(lid, 2));
  g.setAttribute('aRest', new THREE.Float32BufferAttribute(rest, 3));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}
