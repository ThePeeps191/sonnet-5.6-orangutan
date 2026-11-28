// Torso, limbs, hands and feet (body space; the head attaches at HEAD_ORIGIN).
import { Sculpt, sphere, ellipsoid, cone, tube } from '../lib/sdf.js';
import { snoise, fbm, clamp, lerp, smooth } from '../lib/noise.js';
import { HERO_BRANCH, UPPER_BRANCH, branchAtX } from '../layout.js';
import { srgb, mix3 } from './head.js';

export const HEAD_ORIGIN = [0.0, 0.858, 0.120];

const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const norm = (a) => mul(a, 1 / (Math.hypot(...a) || 1));
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const mixv = (a, b, t) => add(a, mul(sub(b, a), t));

// ---------------------------------------------------------------- grip poses
function gripPoint(g, deg, r, along) {
  const a = (deg * Math.PI) / 180;
  const c = -Math.cos(a) * r, s = Math.sin(a) * r;
  return [
    g.c[0] + g.d[0] * along + g.f[0] * c + g.u[0] * s,
    g.c[1] + g.d[1] * along + g.f[1] * c + g.u[1] * s,
    g.c[2] + g.d[2] * along + g.f[2] * c + g.u[2] * s,
  ];
}

// right hand hooked over the upper branch
function hookHand() {
  const g = branchAtX(UPPER_BRANCH, -0.50);
  const vr = g.r;
  const offs = [-0.040, -0.0135, 0.0135, 0.0392];
  const vary = [[0, 0, -4, -8], [3, 6, 6, 4], [-1, 2, 1, -3], [-6, -9, -13, -18]];
  const wrist = gripPoint(g, -56, vr + 0.062, -0.002);
  const fingers = offs.map((o, i) => {
    const v = vary[i];
    const pts = [
      gripPoint(g, 36 + v[0], vr + 0.0225, o * 0.93),
      gripPoint(g, 98 + v[1], vr + 0.0160, o),
      gripPoint(g, 147 + v[2], vr + 0.0136, o * 1.05),
      gripPoint(g, 186 + v[3], vr + 0.0120, o * 1.09),
    ];
    const outTip = norm(sub(pts[3], gripPoint(g, 186 + v[3], 0, o * 1.09)));
    return { pts, dorsal: outTip };
  });
  const thumbPts = [
    add(mixv(wrist, fingers[0].pts[0], 0.30), mul(g.d, -0.012)),
    gripPoint(g, -22, vr + 0.021, -0.068),
    gripPoint(g, -66, vr + 0.0135, -0.072),
  ];
  const thumb = { pts: thumbPts, dorsal: norm(sub(thumbPts[2], gripPoint(g, -66, 0, -0.072))) };
  return { wrist, fingers, thumb, grip: g };
}

// left hand draped loosely over the raised knee
function drapedHand() {
  const wrist = [0.268, 0.402, 0.296];
  const a = norm([-0.26, -0.60, 0.60]);
  const orth = (v) => norm(sub(v, mul(a, dot(v, a))));
  const pn = orth([0.05, -0.45, -1.0]);
  const s = norm(sub(orth([-1, 0.05, 0]), mul(pn, dot(orth([-1, 0.05, 0]), pn))));
  const scale = [0.95, 1.05, 1.0, 0.85];
  const curls = [[0.10, 0.34, 0.34], [0.22, 0.48, 0.40], [0.36, 0.60, 0.46], [0.50, 0.66, 0.50]];
  const reach = [0.100, 0.108, 0.104, 0.092];
  const fingers = scale.map((sc, i) => {
    const off = (1.5 - i) * 0.0268;
    const base = add(add(wrist, mul(a, reach[i])), mul(s, off));
    const lens = [0.058 * sc, 0.043 * sc, 0.029 * sc];
    let dir = norm(add(a, mul(s, (1.5 - i) * 0.085)));
    const pts = [base];
    let ang = 0;
    let last = dir;
    for (let j = 0; j < 3; j++) {
      ang += curls[i][j];
      const d = norm(add(mul(dir, Math.cos(ang)), mul(pn, Math.sin(ang))));
      pts.push(add(pts[j], mul(d, lens[j])));
      last = d;
    }
    const dorsal = norm(sub(mul(pn, -1), mul(last, dot(mul(pn, -1), last))));
    return { pts, dorsal };
  });
  const t0 = add(add(wrist, mul(a, 0.034)), mul(s, 0.040));
  const t1 = add(add(t0, mul(norm(add(add(mul(a, 0.7), mul(s, 0.7)), mul(pn, 0.15))), 0.040)), [0, 0, 0]);
  const t2 = add(t1, mul(norm(add(add(mul(a, 0.85), mul(s, 0.2)), mul(pn, 0.45))), 0.032));
  const thumb = { pts: [t0, t1, t2], dorsal: norm(add(s, mul(pn, -0.5))) };
  return { wrist, fingers, thumb };
}

// feet gripping the hero branch
function gripFoot(x, side) {
  const g = branchAtX(HERO_BRANCH, x);
  const vr = g.r;
  const ankle = gripPoint(g, 84, vr + 0.058, side * 0.004);
  const offs = [-0.030, -0.005, 0.021, 0.046].map((o) => o * side);
  const trim = [0, 3, -2, -10];
  const fingers = offs.map((o, i) => {
    const pts = [
      gripPoint(g, 114 + trim[i] * 0.3, vr + 0.024, o * 0.95),
      gripPoint(g, 134 + trim[i] * 0.6, vr + 0.0165, o),
      gripPoint(g, 151 + trim[i] * 0.9, vr + 0.0136, o * 1.05),
      gripPoint(g, 165 + trim[i], vr + 0.0118, o * 1.09),
    ];
    return { pts, dorsal: norm(sub(pts[3], gripPoint(g, 165 + trim[i], 0, o * 1.09))) };
  });
  const tp = [
    add(mixv(ankle, fingers[0].pts[0], 0.55), mul(g.d, -side * 0.026)),
    gripPoint(g, 112, vr + 0.025, -side * 0.083),
    gripPoint(g, 139, vr + 0.017, -side * 0.093),
  ];
  return { wrist: ankle, fingers, thumb: { pts: tp, dorsal: norm(sub(tp[2], gripPoint(g, 139, 0, -side * 0.093))) }, grip: g, foot: true };
}

export const HANDS = {
  handR: hookHand(),
  handL: drapedHand(),
  footL: gripFoot(0.205, 1),
  footR: gripFoot(-0.285, -1),
};

// ---------------------------------------------------------------- skeleton
export const J = {
  pelvis: [0.0, 0.185, -0.005],
  belly: [0.0, 0.315, 0.055],
  chest: [0.0, 0.505, 0.005],
  neck: [0.0, 0.800, 0.015],
  shR: [-0.215, 0.615, -0.015], shL: [0.215, 0.615, -0.015],
  elR: [-0.565, 0.668, 0.040], elL: [0.508, 0.408, -0.006],
  wrR: HANDS.handR.wrist, wrL: HANDS.handL.wrist,
  hipR: [-0.125, 0.175, -0.01], hipL: [0.125, 0.175, -0.01],
  knR: [-0.345, 0.235, 0.205], knL: [0.250, 0.292, 0.252],
  anR: HANDS.footR.wrist, anL: HANDS.footL.wrist,
};

export function buildBodySDF() {
  const s = new Sculpt();
  s.add(ellipsoid(J.pelvis, [0.185, 0.138, 0.150]), 0.05);
  s.add(ellipsoid([0, 0.318, 0.050], [0.188, 0.178, 0.160]), 0.07);        // heavy belly
  s.add(ellipsoid(J.chest, [0.212, 0.165, 0.138]), 0.06);
  s.add(ellipsoid([0, 0.600, -0.062], [0.235, 0.135, 0.125]), 0.06);       // upper back
  s.add(ellipsoid([0, 0.400, -0.068], [0.170, 0.200, 0.105]), 0.06);       // spine mass
  s.add(cone([0, 0.62, -0.035], [0, 0.835, 0.000], 0.125, 0.084), 0.05);   // huge neck
  s.add(ellipsoid([0, 0.545, 0.075], [0.150, 0.095, 0.080]), 0.05);        // chest pads

  for (const [m, sh, el, wr] of [[-1, J.shR, J.elR, J.wrR], [1, J.shL, J.elL, J.wrL]]) {
    // trapezius slope from neck to shoulder
    s.add(cone([0.04 * m, 0.775, -0.050], [sh[0] * 0.93, sh[1] + 0.022, sh[2] - 0.02], 0.085, 0.082), 0.06);
    s.add(sphere(sh, 0.096), 0.05);
    const biceps = mixv(sh, el, 0.46);
    s.add(cone(sh, el, 0.082, 0.052), 0.035);
    s.add(ellipsoid(biceps, [0.095, 0.064, 0.066], [0, 0, Math.atan2(el[1] - sh[1], el[0] - sh[0])]), 0.04);
    s.add(sphere(el, 0.055), 0.02);
    const fm = mixv(el, wr, 0.30);
    const stop = mixv(el, wr, 0.97);
    s.add(tube([[...el, 0.052], [...fm, 0.063], [...mixv(el, wr, 0.68), 0.043], [...stop, 0.0285]]), 0.022);
  }

  for (const [m, hip, kn, an] of [[-1, J.hipR, J.knR, J.anR], [1, J.hipL, J.knL, J.anL]]) {
    const mid = mixv(hip, kn, 0.42);
    s.add(tube([[...hip, 0.105], [...mid, 0.096], [...kn, 0.058]]), 0.045);
    s.add(sphere(kn, 0.060), 0.02);
    const calf = mixv(kn, an, 0.30);
    s.add(tube([[...kn, 0.056], [...calf, 0.062], [...mixv(kn, an, 0.72), 0.043], [...mixv(kn, an, 0.97), 0.033]]), 0.02);
  }
  s.warp = null;
  return s;
}

// ---------------------------------------------------------------- hands/feet
export function buildHandSDF(h) {
  const s = new Sculpt();
  const foot = !!h.foot;
  const W = h.wrist;
  const bases = h.fingers.map((f) => f.pts[0]);
  const center = bases.reduce((a, b) => add(a, mul(b, 0.25)), [0, 0, 0]);
  // palm
  for (const b of bases) s.add(cone(mixv(W, center, 0.06), b, foot ? 0.034 : 0.0305, 0.0172), 0.020);
  s.add(sphere(mixv(W, center, 0.28), foot ? 0.040 : 0.0345), 0.022);
  s.add(cone(h.thumb.pts[0], mixv(W, center, 0.25), 0.022, 0.030), 0.018);
  // knuckle web
  for (let i = 0; i < 3; i++) s.add(cone(mixv(W, bases[i], 0.86), mixv(W, bases[i + 1], 0.86), 0.0150, 0.0150), 0.010);

  const digit = (pts, radii, kBase) => {
    for (let j = 0; j < pts.length - 1; j++) {
      const mid = mixv(pts[j], pts[j + 1], 0.5);
      const waist = (radii[j] + radii[j + 1]) * 0.5 * 0.92;
      s.add(tube([[...pts[j], radii[j]], [...mid, waist], [...pts[j + 1], radii[j + 1]]]), j === 0 ? kBase : 0.0042);
    }
  };
  for (const f of h.fingers) digit(f.pts, [0.0160, 0.0137, 0.0120, 0.0098], 0.0075);
  digit(h.thumb.pts, foot ? [0.0215, 0.0170, 0.0128] : [0.0175, 0.0140, 0.0104], 0.012);

  // nails
  h.nails = [];
  for (const f of [...h.fingers, h.thumb]) {
    const n = f.pts.length;
    const tip = f.pts[n - 1], prev = f.pts[n - 2];
    const along = norm(sub(tip, prev));
    const rTip = f === h.thumb ? (foot ? 0.0128 : 0.0104) : 0.0098;
    const c = add(add(tip, mul(along, -0.0055)), mul(f.dorsal, rTip * 0.80));
    const side = norm([
      along[1] * f.dorsal[2] - along[2] * f.dorsal[1],
      along[2] * f.dorsal[0] - along[0] * f.dorsal[2],
      along[0] * f.dorsal[1] - along[1] * f.dorsal[0],
    ]);
    const nail = { c, along, side, up: f.dorsal, a: 0.0100, b: 0.0064, h: 0.0034 };
    h.nails.push(nail);
    const fn = (x, y, z) => {
      const p = [x - c[0], y - c[1], z - c[2]];
      const u = dot(p, along) / nail.a, v = dot(p, side) / nail.b, w = dot(p, nail.up) / nail.h;
      const k0 = Math.hypot(u, v, w);
      const k1 = Math.hypot(u / nail.a, v / nail.b, w / nail.h) || 1e-9;
      return (k0 * (k0 - 1)) / k1;
    };
    s.add({ fn, bound: [c[0], c[1], c[2], 0.011] }, 0.0011);
  }
  s.warp = null;
  return s;
}

export function handBounds(h) {
  const min = [1e9, 1e9, 1e9], max = [-1e9, -1e9, -1e9];
  const all = [h.wrist, ...h.thumb.pts, ...h.fingers.flatMap((f) => f.pts)];
  for (const p of all) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], p[k]); max[k] = Math.max(max[k], p[k]); }
  return { min: min.map((v) => v - 0.052), max: max.map((v) => v + 0.052) };
}

// Joint flexion creases plus leathery relief on hands and feet.
export function handFolds(h, p) {
  let disp = 0, crease = 0;
  const digits = [...h.fingers, h.thumb];
  for (const f of digits) {
    for (let j = 0; j < f.pts.length - 1; j++) {
      const a = f.pts[j], b = f.pts[j + 1];
      const axis = sub(b, a);
      const len = Math.hypot(...axis);
      const dir = mul(axis, 1 / len);
      const rel = sub(p, a);
      const t = dot(rel, dir);
      const radial = Math.hypot(...sub(rel, mul(dir, t)));
      if (radial > 0.024) continue;
      if (Math.abs(t) < 0.011) {
        const wob = 0.0015 * snoise(p[0] * 170, p[1] * 170, p[2] * 170);
        for (const o of [-0.0042, 0.0004, 0.0048]) {
          const g = Math.exp(-(((t + wob - o) / 0.0011) ** 2));
          disp -= g * 0.0011;
          crease = Math.max(crease, g);
        }
      }
    }
  }
  disp += 0.0009 * fbm(p[0] * 120, p[1] * 120, p[2] * 120, 3);
  return { disp, crease };
}

const HC = {
  skin: srgb('#3d302b'),
  palm: srgb('#5b4339'),
  knuckle: srgb('#2a201d'),
  nail: srgb('#2b1f1a'),
  body: srgb('#3a2a24'),
  chest: srgb('#4a3830'),
};

export function paintHand(h, p, n, crease) {
  const n1 = fbm(p[0] * 42, p[1] * 42, p[2] * 42, 4);
  const n2 = snoise(p[0] * 210, p[1] * 210, p[2] * 210);
  let col = mix3(HC.skin, HC.palm, smooth(0.0, 0.45, n1) * 0.7);
  col = mix3(col, HC.knuckle, smooth(0.05, 0.5, fbm(p[0] * 75 + 5, p[1] * 75, p[2] * 75, 3)));
  const m = 1 + 0.22 * n1 + 0.1 * n2;
  col = col.map((v) => v * m);
  col = mix3(col, col.map((v) => v * 0.4), crease);
  let gloss = 0.34, wrinkle = 0.9;
  for (const nail of h.nails) {
    const q = sub(p, nail.c);
    const u = dot(q, nail.along) / (nail.a * 1.04), v = dot(q, nail.side) / (nail.b * 1.05), w = dot(q, nail.up) / (nail.h * 2.0);
    const d = Math.hypot(u, v, w);
    if (d < 1.25) {
      const t = smooth(1.18, 0.9, d);
      const ridge = 1 + 0.18 * snoise(dot(q, nail.side) * 900, 0.3, 1.7);
      col = mix3(col, HC.nail.map((c) => c * ridge * (1 + 0.5 * smooth(0.4, 1.0, u))), t);
      gloss = lerp(gloss, 0.78, t);
      wrinkle = lerp(wrinkle, 0.08, t);
    }
  }
  return { col, gloss, wrinkle };
}

export function paintBody(p) {
  const n1 = fbm(p[0] * 22, p[1] * 22, p[2] * 22, 4);
  const n2 = snoise(p[0] * 130, p[1] * 130, p[2] * 130);
  const front = smooth(0.02, 0.14, p[2]) * smooth(0.24, 0.12, Math.abs(p[0]));
  let col = mix3(HC.body, HC.chest, front * smooth(-0.2, 0.4, n1));
  const m = 1 + 0.26 * n1 + 0.1 * n2;
  col = col.map((v) => v * m);
  return { col, gloss: 0.22, wrinkle: 0.7 };
}
