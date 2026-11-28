// Shared scene layout: the two load-bearing branches the ape sits on and holds.
// Both the anatomy (grip poses, hair collision) and the environment use these.

import { clamp, lerp } from './lib/noise.js';

export function catmull(pts, t) {
  const n = pts.length - 1;
  const s = clamp(t, 0, 1) * n;
  const i = Math.min(n - 1, Math.floor(s));
  const u = s - i;
  const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(n, i + 2)];
  const out = [0, 0, 0];
  for (let k = 0; k < 3; k++) {
    out[k] = 0.5 * (2 * p1[k] + (-p0[k] + p2[k]) * u + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * u * u +
      (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * u * u * u);
  }
  return out;
}

export const HERO_BRANCH = {
  pts: [
    [-2.55, 0.22, -0.55], [-1.55, -0.04, -0.17], [-0.72, -0.135, 0.035], [0.0, -0.140, 0.062],
    [0.72, -0.125, 0.055], [1.50, 0.06, -0.13], [2.35, 0.44, -0.46],
  ],
  radius(t) {
    // thick where it leaves the trunk, tapering outward
    return t < 0.5 ? lerp(0.215, 0.137, Math.pow(t / 0.5, 0.7)) : lerp(0.137, 0.062, (t - 0.5) / 0.5);
  },
};

export const UPPER_BRANCH = {
  pts: [
    [-2.40, 0.76, 0.20], [-1.35, 1.015, 0.245], [-0.50, 1.125, 0.190], [0.36, 1.300, -0.050],
    [1.18, 1.575, -0.340], [2.10, 2.020, -0.700],
  ],
  radius(t) {
    return t < 0.4 ? lerp(0.058, 0.0325, t / 0.4) : lerp(0.0325, 0.020, (t - 0.4) / 0.6);
  },
};

// nearest sample of a branch to a given x coordinate
export function branchAtX(br, x) {
  let best = null, bd = 1e9;
  for (let i = 0; i <= 600; i++) {
    const t = i / 600;
    const p = catmull(br.pts, t);
    const d = Math.abs(p[0] - x);
    if (d < bd) { bd = d; best = { p, t }; }
  }
  const a = catmull(br.pts, Math.max(0, best.t - 0.004));
  const b = catmull(br.pts, Math.min(1, best.t + 0.004));
  let dir = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const l = Math.hypot(...dir);
  dir = dir.map((v) => v / l);
  // frame: u = up, f = toward the camera side
  let u = [-dir[0] * dir[1], 1 - dir[1] * dir[1], -dir[2] * dir[1]];
  const ul = Math.hypot(...u);
  u = u.map((v) => v / ul);
  const f = [dir[1] * u[2] - dir[2] * u[1], dir[2] * u[0] - dir[0] * u[2], dir[0] * u[1] - dir[1] * u[0]];
  return { c: best.p, d: dir, u, f, r: br.radius(best.t), t: best.t };
}

// polyline approximation as capsules [ax,ay,az,bx,by,bz,ra,rb]
export function branchCapsules(br, n = 40, grow = 0) {
  const caps = [];
  let prev = catmull(br.pts, 0), pr = br.radius(0) + grow;
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    const p = catmull(br.pts, t), r = br.radius(t) + grow;
    caps.push([...prev, ...p, pr, r]);
    prev = p; pr = r;
  }
  return caps;
}

export function capsulesDistance(caps, x, y, z) {
  let d = 1e3;
  for (let i = 0; i < caps.length; i++) {
    const c = caps[i];
    const bx = c[3] - c[0], by = c[4] - c[1], bz = c[5] - c[2];
    const px = x - c[0], py = y - c[1], pz = z - c[2];
    const t = clamp((px * bx + py * by + pz * bz) / (bx * bx + by * by + bz * bz));
    const s = Math.hypot(px - bx * t, py - by * t, pz - bz * t) - (c[6] + (c[7] - c[6]) * t);
    if (s < d) d = s;
  }
  return d;
}
