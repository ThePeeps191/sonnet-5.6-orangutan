// The coat. Strands are rooted on the sculpted skin, combed along per-region
// flow fields, pulled down by gravity, draped over the body with SDF collision,
// gathered into locks, then given baked volumetric self-shadowing.
import * as THREE from 'three';
import { mulberry32, snoise, fbm, clamp, lerp, smooth } from '../lib/noise.js';
import { J, HEAD_ORIGIN } from './body.js';
import { EYE, padOutline } from './head.js';

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

// ---------------------------------------------------------------- collision
// A lazily-filled distance grid over the whole animal and its branches.
export class DistanceGrid {
  constructor(fn, min, max, cell) {
    this.fn = fn; this.min = min; this.cell = cell;
    this.nx = Math.ceil((max[0] - min[0]) / cell) + 2;
    this.ny = Math.ceil((max[1] - min[1]) / cell) + 2;
    this.nz = Math.ceil((max[2] - min[2]) / cell) + 2;
    this.data = new Float32Array(this.nx * this.ny * this.nz).fill(NaN);
  }
  at(i, j, k) {
    const id = i + this.nx * (j + this.ny * k);
    let v = this.data[id];
    if (v !== v) {
      v = this.fn(this.min[0] + i * this.cell, this.min[1] + j * this.cell, this.min[2] + k * this.cell);
      this.data[id] = v;
    }
    return v;
  }
  // value + gradient by trilinear interpolation; returns distance
  sample(x, y, z, grad) {
    const fx = (x - this.min[0]) / this.cell, fy = (y - this.min[1]) / this.cell, fz = (z - this.min[2]) / this.cell;
    const i = Math.floor(fx), j = Math.floor(fy), k = Math.floor(fz);
    if (i < 0 || j < 0 || k < 0 || i >= this.nx - 1 || j >= this.ny - 1 || k >= this.nz - 1) return 1;
    const u = fx - i, v = fy - j, w = fz - k;
    const a = this.at(i, j, k), b = this.at(i + 1, j, k), c = this.at(i, j + 1, k), d = this.at(i + 1, j + 1, k);
    const e = this.at(i, j, k + 1), f = this.at(i + 1, j, k + 1), g = this.at(i, j + 1, k + 1), h = this.at(i + 1, j + 1, k + 1);
    const ab = a + (b - a) * u, cd = c + (d - c) * u, ef = e + (f - e) * u, gh = g + (h - g) * u;
    const lo = ab + (cd - ab) * v, hi = ef + (gh - ef) * v;
    if (grad) {
      grad[0] = lerp(lerp(b - a, d - c, v), lerp(f - e, h - g, v), w);
      grad[1] = lerp(cd - ab, gh - ef, w);
      grad[2] = hi - lo;
      const l = Math.hypot(grad[0], grad[1], grad[2]) || 1;
      grad[0] /= l; grad[1] /= l; grad[2] /= l;
    }
    return lo + (hi - lo) * w;
  }
}

// ---------------------------------------------------------------- sampling
function surfaceSamples(geo, perM2, rnd, visit) {
  const pos = geo.attributes.position.array, nrm = geo.attributes.normal.array, idx = geo.index.array;
  const an = geo.attributes.aAnim ? geo.attributes.aAnim.array : null;
  let carry = rnd();
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
    const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
    const area = 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
    carry += area * perM2;
    while (carry >= 1) {
      carry -= 1;
      let r1 = rnd(), r2 = rnd();
      if (r1 + r2 > 1) { r1 = 1 - r1; r2 = 1 - r2; }
      const r0 = 1 - r1 - r2;
      const p = [0, 1, 2].map((k) => pos[a + k] * r0 + pos[b + k] * r1 + pos[c + k] * r2);
      const n = norm([0, 1, 2].map((k) => nrm[a + k] * r0 + nrm[b + k] * r1 + nrm[c + k] * r2));
      const anim = an ? [an[(a / 3) * 2], an[(a / 3) * 2 + 1]] : [0, 0];
      visit(p, n, anim);
    }
  }
}

// ---------------------------------------------------------------- palette
const HAIR = {
  deep: [0.052, 0.0128, 0.0062],
  rust: [0.158, 0.0345, 0.0112],
  orange: [0.318, 0.0840, 0.0200],
  gold: [0.440, 0.1520, 0.0380],
  maroon: [0.074, 0.0160, 0.0078],
  beard: [0.385, 0.1300, 0.0360],
  pale: [0.360, 0.1950, 0.0900],
  dark: [0.022, 0.0082, 0.0052],
};
const mixc = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

// ---------------------------------------------------------------- body groom
const BONES = [
  { type: 'upperArm', a: J.shR, b: J.elR, ra: 0.085, rb: 0.056, m: -1 },
  { type: 'upperArm', a: J.shL, b: J.elL, ra: 0.085, rb: 0.056, m: 1 },
  { type: 'forearm', a: J.elR, b: J.wrR, ra: 0.063, rb: 0.034, m: -1 },
  { type: 'forearm', a: J.elL, b: J.wrL, ra: 0.063, rb: 0.034, m: 1 },
  { type: 'thigh', a: J.hipR, b: J.knR, ra: 0.105, rb: 0.062, m: -1 },
  { type: 'thigh', a: J.hipL, b: J.knL, ra: 0.105, rb: 0.062, m: 1 },
  { type: 'shin', a: J.knR, b: J.anR, ra: 0.060, rb: 0.036, m: -1 },
  { type: 'shin', a: J.knL, b: J.anL, ra: 0.060, rb: 0.036, m: 1 },
  { type: 'torso', a: J.pelvis, b: J.belly, ra: 0.19, rb: 0.19, m: 0 },
  { type: 'torso', a: J.belly, b: J.chest, ra: 0.19, rb: 0.19, m: 0 },
  { type: 'shoulder', a: [-0.22, 0.62, -0.02], b: [0, 0.69, -0.04], ra: 0.105, rb: 0.14, m: -1 },
  { type: 'shoulder', a: [0.22, 0.62, -0.02], b: [0, 0.69, -0.04], ra: 0.105, rb: 0.14, m: 1 },
  { type: 'neck', a: [0, 0.68, -0.03], b: [0, 0.84, 0.0], ra: 0.13, rb: 0.095, m: 0 },
];

function nearestBone(p) {
  let best = null, bd = 1e9, bt = 0;
  for (const bn of BONES) {
    const bx = bn.b[0] - bn.a[0], by = bn.b[1] - bn.a[1], bz = bn.b[2] - bn.a[2];
    const px = p[0] - bn.a[0], py = p[1] - bn.a[1], pz = p[2] - bn.a[2];
    const t = clamp((px * bx + py * by + pz * bz) / (bx * bx + by * by + bz * bz));
    const d = Math.hypot(px - bx * t, py - by * t, pz - bz * t) - lerp(bn.ra, bn.rb, t);
    if (d < bd) { bd = d; best = bn; bt = t; }
  }
  return [best, bt];
}

// returns the grooming recipe at a body-surface point, or null for bare skin
function bodyRecipe(p, n, rnd) {
  const [bone, t] = nearestBone(p);
  const axis = norm(sub(bone.b, bone.a));
  const under = smooth(0.35, -0.6, n[1]);       // hair on the underside hangs longest
  const patch = fbm(p[0] * 11, p[1] * 11, p[2] * 11, 3);
  const r = { flow: [0, -1, 0], len: 0.12, lift: 0.28, grav: 1.9, density: 1, clump: 0.66, wave: 0.006, tone: 0.55 };
  switch (bone.type) {
    case 'upperArm':
      r.flow = norm([axis[0], axis[1] - 0.55, axis[2]]);
      r.len = lerp(0.105, 0.235, under) + 0.03 * patch;
      r.grav = 2.3; r.tone = 0.68 + 0.2 * patch;
      break;
    case 'forearm': {
      // forearm hair grows back toward the elbow, as in life
      r.flow = norm([-axis[0], -axis[1] * 0.75 - 0.45, -axis[2]]);
      r.len = lerp(0.085, 0.200, under) * smooth(1.02, 0.60, t) + 0.032;
      r.grav = 2.0; r.tone = 0.72 + 0.2 * patch;
      {
        const w = smooth(0.66, 0.98, t + (rnd() - 0.5) * 0.22);
        r.flow = norm(mixc(r.flow, axis, w));
        r.len = lerp(r.len, 0.036, w); r.lift = lerp(r.lift, 0.12, w);
        r.grav = lerp(r.grav, 0.8, w); r.clump = lerp(r.clump, 0.3, w);
        r.density *= 1 - 0.4 * smooth(0.9, 1.0, t);
      }
      break;
    }
    case 'thigh':
      r.flow = norm([axis[0], axis[1] - 0.7, axis[2] * 0.6]);
      r.len = lerp(0.085, 0.165, under) + 0.025 * patch;
      r.tone = 0.50 + 0.25 * patch;
      if (n[2] > 0.35 && p[0] * bone.m < 0.2) r.density = 0.62;
      break;
    case 'shin':
      r.flow = norm([axis[0] * 0.5, axis[1] - 0.5, axis[2] * 0.5]);
      r.len = lerp(0.06, 0.125, under) * smooth(1.05, 0.65, t) + 0.028;
      r.tone = 0.55 + 0.2 * patch;
      break;
    case 'shoulder':
      r.flow = norm([bone.m * 0.55, -0.85, -0.05]);
      r.len = 0.175 + 0.085 * patch + 0.04 * under;
      r.grav = 1.7; r.lift = 0.34; r.tone = 0.50 + 0.3 * patch; r.wave = 0.009;
      break;
    case 'neck':
      r.flow = norm([Math.sign(p[0]) * 0.35, -1, -0.1]);
      r.len = 0.150 + 0.06 * patch; r.tone = 0.48;
      break;
    default: {
      r.flow = norm([Math.sign(p[0]) * 0.35, -1, 0]);
      r.len = 0.125 + 0.05 * patch;
      r.tone = n[2] < -0.1 ? 0.24 : 0.44 + 0.2 * patch;
    }
  }
  // the chest and belly are thinly haired and show dark skin
  const bellyness = smooth(0.30, 0.82, n[2]) * smooth(0.215, 0.11, Math.abs(p[0])) * smooth(0.73, 0.62, p[1]) * smooth(0.10, 0.2, p[1]);
  if (bone.type === 'torso' || bone.type === 'shoulder' || bone.type === 'neck') {
    r.density *= 1 - 0.74 * bellyness;
    r.len *= 1 - 0.46 * bellyness;
    r.clump *= 1 - 0.35 * bellyness;
    r.lift += 0.1 * bellyness;
  }
  // nothing grows where the ape rests on the branch
  if (p[1] < 0.085 && n[1] < -0.5) r.density *= 0.25;
  r.len *= 0.78 + 0.5 * rnd();
  return r;
}

// ---------------------------------------------------------------- head groom
function headRecipe(p, n, rnd, layer) {
  const [x, y, z] = p;
  const ax = Math.abs(x);
  const patch = fbm(x * 31, y * 31, z * 31, 3);

  // skin that stays essentially bare: eyes, nose, lips
  const eyeD = Math.hypot((ax - EYE.x) / 0.030, (y - EYE.y) / 0.022);
  if (eyeD < 1 && z > 0.05) return null;
  const mouth = Math.exp(-(((y + 0.0955) / 0.0075) ** 2)) * smooth(0.058, 0.045, ax) * smooth(0.08, 0.1, z);
  if (mouth > 0.3) return null;
  if (Math.hypot(x / 0.027, (y + 0.035) / 0.019) < 1 && z > 0.1) return null;

  const frontness = smooth(-0.05, 0.35, n[2]);
  const outline = padOutline(ax, y, x)[0];
  const onPad = smooth(0.062, 0.088, ax) * smooth(-0.115, -0.09, y) * smooth(1.10, 0.98, outline);
  const centralFace = smooth(0.084, 0.060, ax) * smooth(0.068, 0.050, y) * smooth(-0.142, -0.112, y) * smooth(0.03, 0.06, z);

  if (layer === 'vellus') {
    // the fine pale down that catches light all over the bare face
    const m = Math.max(centralFace * smooth(-0.045, -0.075, y), onPad);
    if (m < 0.3 || Math.hypot((ax - EYE.x) / 0.036, (y - EYE.y) / 0.030) < 1) return null;
    return {
      flow: norm([x * 1.6, y < -0.05 ? -1 : -0.35, 0.05]), len: 0.0030 + 0.0055 * rnd() + 0.003 * onPad,
      lift: 0.6, grav: 0.5, density: m * (0.11 + 0.20 * onPad), clump: 0, wave: 0.0005,
      width: 0.00011 + 0.000025 * onPad, color: mixc(HAIR.rust, HAIR.gold, rnd()), tip: HAIR.pale, segs: 3, alpha: 0.55 + 0.15 * onPad,
    };
  }

  // the thick orange moustache that wraps the sides of the muzzle
  const wrap = smooth(0.012, 0.030, ax) * smooth(0.078, 0.058, ax) * smooth(-0.050, -0.068, y) *
    smooth(-0.118, -0.100, y) * smooth(0.062, 0.085, z);
  if (wrap > 0.18) {
    return {
      flow: norm([Math.sign(x) * (0.35 + ax * 9), -0.75, -0.1]), len: (0.008 + 0.022 * rnd()) * (0.6 + 0.7 * smooth(0.02, 0.055, ax)),
      lift: 0.30, grav: 0.9, density: 0.92 * wrap, clump: 0.34, wave: 0.0016,
      width: 0.00017, color: mixc(HAIR.rust, HAIR.orange, clamp(0.5 + patch * 1.4)), tip: HAIR.beard, segs: 5, alpha: 0.9,
    };
  }

  // chin beard and the straggling whiskers along the jaw
  const beard = smooth(-0.102, -0.113, y) * smooth(-0.178, -0.140, y) * smooth(0.005, 0.045, z) * smooth(0.104, 0.074, ax);
  if (beard > 0.05) {
    const long = smooth(-0.108, -0.13, y);
    return {
      flow: norm([x * 2.4, -1, 0.16]), len: (0.022 + 0.062 * long) * (0.55 + 0.75 * rnd()), lift: 0.42, grav: 1.8,
      density: beard * (0.30 + 0.62 * long) * (0.75 + 0.5 * smooth(0.1, -0.5, patch)), clump: 0.46, wave: 0.004,
      width: 0.00027, color: mixc(HAIR.deep, HAIR.orange, clamp(0.55 + patch)), tip: HAIR.beard, segs: 7, alpha: 0.95,
    };
  }
  // sparse moustache over the long upper lip
  const stache = smooth(-0.056, -0.068, y) * smooth(-0.092, -0.082, y) * smooth(0.075, 0.095, z) * smooth(0.062, 0.048, ax);
  if (stache > 0.2) {
    return {
      flow: norm([x * 9 + (x >= 0 ? 0.15 : -0.15), -0.55, 0]), len: 0.008 + 0.017 * rnd() * smooth(0.0, 0.035, ax),
      lift: 0.34, grav: 0.8, density: 0.16 * stache * smooth(0.004, 0.012, ax), clump: 0.2, wave: 0.001,
      width: 0.00014, color: mixc(HAIR.rust, HAIR.beard, rnd()), tip: HAIR.beard, segs: 4, alpha: 0.75,
    };
  }
  // thin eyebrows
  const brow = Math.exp(-(((y - 0.0525) / 0.0065) ** 2)) * smooth(0.064, 0.048, ax) * smooth(0.055, 0.07, z) * smooth(0.004, 0.012, ax);
  if (brow > 0.25) {
    return {
      flow: norm([x * 26, 0.65, 0]), len: 0.006 + 0.010 * rnd(), lift: 0.45, grav: 0.35, density: 0.055 * brow, clump: 0.1,
      wave: 0.0010, width: 0.00013, color: mixc(HAIR.deep, HAIR.orange, rnd()), tip: HAIR.orange, segs: 4, alpha: 0.75,
    };
  }

  if (centralFace > 0.35) return null;
  // the high bare forehead between the pads
  if (z > 0.03 && y > 0.035 && y < 0.078 + 0.008 * patch && ax < 0.080 && n[2] > 0.25) return null;

  // front of the cheek pads: only stubble
  if (onPad > 0.2 && frontness > 0.4 && outline < 0.9) {
    if (rnd() > 0.022) return null;
    return {
      flow: norm([Math.sign(x), y * 4, 0]), len: 0.005 + 0.011 * rnd(), lift: 0.5, grav: 0.6, density: onPad, clump: 0,
      wave: 0.001, width: 0.00014, color: mixc(HAIR.deep, HAIR.orange, rnd()), tip: HAIR.gold, segs: 4, alpha: 0.7,
    };
  }
  // pad rims carry a soft ragged fringe
  const rim = smooth(0.80, 1.0, outline);
  if (onPad > 0.1 && n[2] > -0.35) {
    return {
      flow: norm([Math.sign(x), y * 3 - 0.35, -0.4]), len: 0.012 + 0.032 * rnd(), lift: 0.30, grav: 1.1,
      density: 0.55 * (0.03 + rim * rim), clump: 0.35, wave: 0.003, width: 0.00021,
      color: mixc(HAIR.deep, HAIR.orange, clamp(0.5 + patch)), tip: HAIR.orange, segs: 6, alpha: 0.85,
    };
  }

  // throat pouch: sparse, dark skin showing through
  if (y < -0.125 && z > 0.025) {
    return {
      flow: norm([x * 2, -1, 0.05]), len: 0.025 + 0.055 * rnd(), lift: 0.3, grav: 1.5,
      density: 0.13 + 0.15 * smooth(0.06, 0.095, ax), clump: 0.35, wave: 0.004, width: 0.00030,
      color: mixc(HAIR.rust, HAIR.orange, rnd()), tip: HAIR.gold, segs: 6, alpha: 0.9,
    };
  }

  // forehead and crown: swept up and out from a parting above the brows
  const crown = smooth(0.066, 0.090, y) * smooth(-0.055, -0.01, z);
  if (crown > 0.3) {
    const hairline = smooth(0.080, 0.101, y + (z - 0.05) * -0.20 + patch * 0.010);
    const r = rnd();
    return {
      flow: norm([x * 14 + patch * 0.35, 0.40, -0.95]), len: lerp(0.020, 0.062, smooth(0.07, 0.13, y)) * (0.55 + 0.8 * r),
      lift: 0.27, grav: 0.65, density: 0.06 + 0.80 * hairline * (0.75 + 0.25 * smooth(0.09, 0.12, y)), clump: 0.5, wave: 0.0045, width: 0.00033,
      color: mixc(HAIR.maroon, HAIR.rust, clamp(0.45 + patch * 1.5)), tip: mixc(HAIR.rust, HAIR.orange, rnd()), segs: 7, alpha: 1,
    };
  }

  // back of the head, behind the pads, sides of the neck
  const side = smooth(0.06, 0.095, ax);
  return {
    flow: norm([Math.sign(x) * (0.35 + side * 0.7), -0.75 + smooth(0.0, 0.1, y) * 0.55, -0.45]),
    len: lerp(0.055, 0.135, smooth(0.05, -0.09, y)) * (0.65 + 0.7 * rnd()), lift: 0.30, grav: 1.4, density: 0.9, clump: 0.55,
    wave: 0.006, width: 0.00048, color: mixc(HAIR.deep, HAIR.rust, clamp(0.55 + patch * 1.5)), tip: HAIR.orange, segs: 8, alpha: 1,
  };
}

// ---------------------------------------------------------------- hands
function handRecipe(h, p, n, rnd) {
  // find the closest digit segment to know which side is the back of the hand
  let best = 1e9, dorsal = null, axis = null, digit = false;
  for (const f of [...h.fingers, h.thumb]) {
    for (let j = 0; j < f.pts.length - 1; j++) {
      const a = f.pts[j], ab = sub(f.pts[j + 1], a), ap = sub(p, a);
      const t = clamp((ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / (ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2));
      const d = Math.hypot(ap[0] - ab[0] * t, ap[1] - ab[1] * t, ap[2] - ab[2] * t);
      if (d < best) { best = d; dorsal = f.dorsal; axis = norm(ab); digit = j; }
    }
  }
  const mid = h.fingers[1].pts[0];
  const palmAxis = norm(sub(mid, h.wrist));
  if (best > 0.024) {
    // palm / back of hand: dorsal = average of knuckle dorsals
    dorsal = norm(sub(h.fingers[1].dorsal, palmAxis.map((v) => v * 0.0)));
    axis = palmAxis;
  }
  const back = n[0] * dorsal[0] + n[1] * dorsal[1] + n[2] * dorsal[2];
  if (back < 0.2) return null;
  const fingerFade = best <= 0.024 ? [0.55, 0.22, 0.04, 0.0][digit] : 1;
  const near = Math.hypot(...sub(p, h.wrist));
  const wristy = smooth(0.085, 0.03, near);
  return {
    flow: norm([axis[0], axis[1] - 0.35, axis[2]]), len: (0.009 + 0.022 * rnd()) * (1 + 0.7 * wristy), lift: 0.24, grav: 0.8,
    density: smooth(0.2, 0.7, back) * fingerFade * (0.34 + 0.3 * wristy), clump: 0.25, wave: 0.002, width: 0.00022,
    color: mixc(HAIR.rust, HAIR.orange, rnd()), tip: HAIR.gold, segs: 5, alpha: 0.9,
  };
}

// ---------------------------------------------------------------- strand build
class StrandSet {
  constructor() { this.strands = []; }
}

function grow(set, grid, origin, p, n, anim, r, rnd, collideLift) {
  const segs = r.segs;
  const pts = new Float32Array((segs + 1) * 3);
  // flow projected into the tangent plane, then lifted along the normal
  const fn = r.flow[0] * n[0] + r.flow[1] * n[1] + r.flow[2] * n[2];
  let tx = r.flow[0] - n[0] * fn, ty = r.flow[1] - n[1] * fn, tz = r.flow[2] - n[2] * fn;
  let tl = Math.hypot(tx, ty, tz);
  if (tl < 0.15) { tx += (rnd() - 0.5); ty -= 0.5; tz += (rnd() - 0.5); tl = Math.hypot(tx, ty, tz); }
  tx /= tl; ty /= tl; tz /= tl;
  const lift = clamp(r.lift * (0.6 + 0.8 * rnd()));
  const jit = 0.30;
  let dx = tx * (1 - lift) + n[0] * lift + (rnd() - 0.5) * jit;
  let dy = ty * (1 - lift) + n[1] * lift + (rnd() - 0.5) * jit;
  let dz = tz * (1 - lift) + n[2] * lift + (rnd() - 0.5) * jit;
  let dl = Math.hypot(dx, dy, dz); dx /= dl; dy /= dl; dz /= dl;

  const step = r.len / segs;
  let x = p[0] - n[0] * 0.0006, y = p[1] - n[1] * 0.0006, z = p[2] - n[2] * 0.0006;
  pts[0] = x; pts[1] = y; pts[2] = z;
  const loft = (0.2 + 0.8 * rnd() * rnd()) * collideLift * Math.min(1, r.len / 0.08);
  const g = [0, 0, 0];
  for (let i = 1; i <= segs; i++) {
    const t = i / segs;
    dy -= r.grav * (1.0 / segs) * (0.35 + t);
    dl = Math.hypot(dx, dy, dz); dx /= dl; dy /= dl; dz /= dl;
    let nx = x + dx * step, ny = y + dy * step, nz = z + dz * step;
    if (grid) {
      const want = 0.0012 + loft * Math.min(1, t * 2.2);
      for (let it = 0; it < 2; it++) {
        const d = grid.sample(nx + origin[0], ny + origin[1], nz + origin[2], g);
        if (d < want) {
          const push = want - d;
          nx += g[0] * push; ny += g[1] * push; nz += g[2] * push;
        } else break;
      }
      dx = nx - x; dy = ny - y; dz = nz - z;
      dl = Math.hypot(dx, dy, dz) || 1; dx /= dl; dy /= dl; dz /= dl;
      nx = x + dx * step; ny = y + dy * step; nz = z + dz * step;
    }
    x = nx; y = ny; z = nz;
    pts[i * 3] = x; pts[i * 3 + 1] = y; pts[i * 3 + 2] = z;
  }

  const c = r.color, tip = r.tip;
  set.strands.push({
    pts, segs, root: p, n, anim, len: r.len, clump: r.clump, wave: r.wave,
    width: r.width * (0.7 + 0.6 * rnd()), color: c, tip, rand: rnd(), alpha: r.alpha ?? 1, guide: null,
  });
}

// Pull neighbouring strands into shared locks, then add waviness and frizz.
function styleStrands(set, rnd, guideEvery, cellSize) {
  const guides = new Map();
  const key = (x, y, z, s) => `${x},${y},${z},${s}`;
  const isGuide = [];
  for (const s of set.strands) {
    const g = s.clump > 0 && rnd() < 1 / guideEvery;
    isGuide.push(g);
    if (!g) continue;
    s.phase = rnd() * 6.28;
    s.shade = rnd();
    const k = key(Math.floor(s.root[0] / cellSize), Math.floor(s.root[1] / cellSize), Math.floor(s.root[2] / cellSize), s.segs);
    if (!guides.has(k)) guides.set(k, []);
    guides.get(k).push(s);
  }
  set.strands.forEach((s, si) => {
    if (s.clump <= 0 || isGuide[si]) return;
    const cx = Math.floor(s.root[0] / cellSize), cy = Math.floor(s.root[1] / cellSize), cz = Math.floor(s.root[2] / cellSize);
    let best = null, bd = (cellSize * 1.1) ** 2;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) {
      const l = guides.get(key(cx + i, cy + j, cz + k, s.segs));
      if (!l) continue;
      for (const g of l) {
        const d = (g.root[0] - s.root[0]) ** 2 + (g.root[1] - s.root[1]) ** 2 + (g.root[2] - s.root[2]) ** 2;
        if (d < bd && g.n[0] * s.n[0] + g.n[1] * s.n[1] + g.n[2] * s.n[2] > 0.2) { bd = d; best = g; }
      }
    }
    s.guide = best;
  });
  for (const s of set.strands) {
    const g = s.guide;
    if (!g) continue;
    const strength = s.clump * (0.55 + 0.5 * rnd());
    for (let i = 1; i <= s.segs; i++) {
      const t = i / s.segs;
      const w = clamp(strength * Math.pow(t, 0.75) * 1.25);
      for (let k = 0; k < 3; k++) {
        const target = g.pts[i * 3 + k] + (s.root[k] - g.root[k]) * (1 - 0.86 * t);
        s.pts[i * 3 + k] = lerp(s.pts[i * 3 + k], target, w);
      }
    }
  }
  // waves are coherent within a lock
  for (const s of set.strands) {
    const g = s.guide || s;
    const phase = g.phase ?? s.rand * 6.28;
    const freq = 7 + (g.shade ?? s.rand) * 7;
    s.shade = g.shade ?? s.rand;
    const fx = rnd() - 0.5, fy = rnd() - 0.5, fz = rnd() - 0.5;
    for (let i = 1; i <= s.segs; i++) {
      const t = i / s.segs;
      const arc = t * s.len;
      const a = s.wave * Math.sin(arc * freq * 6.28 * 1.2 + phase) * t;
      const b = s.wave * Math.cos(arc * freq * 6.28 * 0.9 + phase * 1.7) * t;
      const frz = Math.min(0.0045, s.len * 0.05) * t * t * Math.sin(t * 5 + s.rand * 20);
      s.pts[i * 3] += a + fx * frz * 2;
      s.pts[i * 3 + 1] += b * 0.3 + fy * frz * 2;
      s.pts[i * 3 + 2] += b + fz * frz * 2;
    }
  }
}

// ---------------------------------------------------------------- self shadow
class DensityGrid {
  constructor(min, max, cell) {
    this.min = min; this.cell = cell;
    this.nx = Math.ceil((max[0] - min[0]) / cell) + 1;
    this.ny = Math.ceil((max[1] - min[1]) / cell) + 1;
    this.nz = Math.ceil((max[2] - min[2]) / cell) + 1;
    this.data = new Float32Array(this.nx * this.ny * this.nz);
  }
  splat(x, y, z, v) {
    const fx = (x - this.min[0]) / this.cell - 0.5, fy = (y - this.min[1]) / this.cell - 0.5, fz = (z - this.min[2]) / this.cell - 0.5;
    const i = Math.floor(fx), j = Math.floor(fy), k = Math.floor(fz);
    if (i < 0 || j < 0 || k < 0 || i >= this.nx - 1 || j >= this.ny - 1 || k >= this.nz - 1) return;
    const u = fx - i, vv = fy - j, w = fz - k;
    for (let c = 0; c < 8; c++) {
      const a = (c & 1) ? u : 1 - u, b = (c & 2) ? vv : 1 - vv, d = (c & 4) ? w : 1 - w;
      this.data[i + (c & 1) + this.nx * (j + ((c >> 1) & 1) + this.ny * (k + ((c >> 2) & 1)))] += v * a * b * d;
    }
  }
  march(x, y, z, d, steps, stride, start) {
    let tau = 0;
    const inv = 1 / this.cell;
    for (let s = 0; s < steps; s++) {
      const t = start + s * stride;
      const i = ((x + d[0] * t - this.min[0]) * inv) | 0;
      const j = ((y + d[1] * t - this.min[1]) * inv) | 0;
      const k = ((z + d[2] * t - this.min[2]) * inv) | 0;
      if (i < 0 || j < 0 || k < 0 || i >= this.nx || j >= this.ny || k >= this.nz) break;
      tau += this.data[i + this.nx * (j + this.ny * k)];
    }
    return tau * stride;
  }
}

// ---------------------------------------------------------------- geometry
function toGeometry(set, bake) {
  let nv = 0, ni = 0;
  for (const s of set.strands) { nv += (s.segs + 1) * 2; ni += s.segs * 6; }
  const position = new Float32Array(nv * 3);
  const tangent = new Int8Array(nv * 4);
  const rootN = new Int8Array(nv * 4);
  const color = new Uint8Array(nv * 4);
  const light = new Uint8Array(nv * 4);
  const extra = new Float32Array(nv * 3); // width, breathe, jaw
  const index = new Uint32Array(ni);
  let v = 0, ii = 0;
  const i8 = (f) => Math.max(-127, Math.min(127, Math.round(f * 127)));
  const u8 = (f) => Math.max(0, Math.min(255, Math.round(f * 255)));

  for (const s of set.strands) {
    const base = v;
    const bright = (0.42 + 1.10 * Math.pow(s.shade, 1.5)) * (0.86 + 0.28 * s.rand);
    for (let i = 0; i <= s.segs; i++) {
      const t = i / s.segs;
      const a = Math.max(0, i - 1), b = Math.min(s.segs, i + 1);
      let tx = s.pts[b * 3] - s.pts[a * 3], ty = s.pts[b * 3 + 1] - s.pts[a * 3 + 1], tz = s.pts[b * 3 + 2] - s.pts[a * 3 + 2];
      const l = Math.hypot(tx, ty, tz) || 1; tx /= l; ty /= l; tz /= l;
      const x = s.pts[i * 3], y = s.pts[i * 3 + 1], z = s.pts[i * 3 + 2];
      const tipMix = smooth(0.35, 1.0, t);
      let cr = lerp(s.color[0] * 0.78, s.tip[0], tipMix), cg = lerp(s.color[1] * 0.7, s.tip[1], tipMix), cb = lerp(s.color[2] * 0.75, s.tip[2], tipMix);
      cr *= bright; cg *= bright * (0.92 + 0.16 * s.shade); cb *= bright;
      const L = bake(x, y, z, s, t);
      const w = s.width * (1 - 0.82 * Math.pow(t, 2.2));
      for (let side = 0; side < 2; side++) {
        position[v * 3] = x; position[v * 3 + 1] = y; position[v * 3 + 2] = z;
        tangent[v * 4] = i8(tx); tangent[v * 4 + 1] = i8(ty); tangent[v * 4 + 2] = i8(tz); tangent[v * 4 + 3] = side ? 127 : -127;
        rootN[v * 4] = i8(s.n[0]); rootN[v * 4 + 1] = i8(s.n[1]); rootN[v * 4 + 2] = i8(s.n[2]);
        rootN[v * 4 + 3] = u8(s.alpha) >> 1;
        color[v * 4] = u8(Math.sqrt(cr)); color[v * 4 + 1] = u8(Math.sqrt(cg)); color[v * 4 + 2] = u8(Math.sqrt(cb)); color[v * 4 + 3] = u8(s.rand);
        light[v * 4] = u8(L[0]); light[v * 4 + 1] = u8(L[1]); light[v * 4 + 2] = u8(L[2]); light[v * 4 + 3] = u8(t);
        extra[v * 3] = w; extra[v * 3 + 1] = s.anim[1]; extra[v * 3 + 2] = s.anim[0];
        v++;
      }
    }
    for (let i = 0; i < s.segs; i++) {
      const a = base + i * 2;
      index[ii++] = a; index[ii++] = a + 1; index[ii++] = a + 3;
      index[ii++] = a; index[ii++] = a + 3; index[ii++] = a + 2;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(position, 3));
  g.setAttribute('aTan', new THREE.BufferAttribute(tangent, 4, true));
  g.setAttribute('aRoot', new THREE.BufferAttribute(rootN, 4, true));
  g.setAttribute('aColor', new THREE.BufferAttribute(color, 4, true));
  g.setAttribute('aLight', new THREE.BufferAttribute(light, 4, true));
  g.setAttribute('aExtra', new THREE.BufferAttribute(extra, 3));
  g.setIndex(new THREE.BufferAttribute(index, 1));
  g.computeBoundingSphere();
  return g;
}

// Order strands randomly so any prefix of the index buffer is an even thinning.
function shuffle(arr, rnd) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    const t = arr[i]; arr[i] = arr[j]; arr[j] = t;
  }
}

// ---------------------------------------------------------------- main entry
export async function groomOrangutan(ape, lights, step, density = 1) {
  const rnd = mulberry32(8675309);
  const { fields, geometry } = ape;
  const O = HEAD_ORIGIN;
  const handList = Object.entries(fields.hands).map(([k, h]) => ({ h, sdf: fields.handSDFs[k], b: fields.handBounds[k] }));

  const solid = (x, y, z) => {
    let d = Math.min(fields.bodySDF.eval(x, y, z), fields.headSDF.eval(x - O[0], y - O[1], z - O[2]));
    for (const h of handList) {
      const b = h.b;
      if (x > b.min[0] && x < b.max[0] && y > b.min[1] && y < b.max[1] && z > b.min[2] && z < b.max[2]) {
        d = Math.min(d, h.sdf.eval(x, y, z));
      }
    }
    return Math.min(d, fields.branchD(x, y, z));
  };
  const grid = new DistanceGrid(solid, [-0.92, -0.45, -0.45], [0.78, 1.36, 0.60], 0.0085);

  const bodySet = new StrandSet(), underSet = new StrandSet(), headSet = new StrandSet(), fineSet = new StrandSet(), headFine = new StrandSet();

  await step('Combing the long outer coat', 0.48);
  surfaceSamples(geometry.body, 41000 * density, rnd, (p, n, anim) => {
    const r = bodyRecipe(p, n, rnd);
    if (!r || rnd() > r.density) return;
    r.segs = 10;
    r.width = 0.00068;
    const deep = mixc(HAIR.maroon, HAIR.rust, clamp(r.tone * 1.25 - 0.1));
    // pale, sun-bleached tops; dark undersides, belly and flanks
    const shadeUnder = 0.52 + 0.48 * smooth(-0.55, 0.55, n[1] + 0.9 * fbm(p[0] * 7, p[1] * 7, p[2] * 7, 3));
    r.color = mixc(deep, HAIR.orange, smooth(0.55, 1.0, r.tone) * 0.55).map((c) => c * shadeUnder);
    r.tip = mixc(HAIR.rust, HAIR.orange, clamp(r.tone * 1.1 + (rnd() - 0.5) * 0.45));
    if (rnd() < 0.07) r.tip = HAIR.gold;
    r.tip = r.tip.map((c) => c * (0.35 + 0.65 * shadeUnder));
    grow(bodySet, grid, [0, 0, 0], p, n, anim, r, rnd, 0.027);
  });

  await step('Laying the dense undercoat', 0.58);
  surfaceSamples(geometry.body, 36000 * density, rnd, (p, n, anim) => {
    const r = bodyRecipe(p, n, rnd);
    if (!r || rnd() > r.density * r.density) return;
    r.segs = 4;
    r.len = Math.min(r.len * 0.38, 0.062);
    r.width = 0.00086;
    r.lift = r.lift + 0.1;
    r.grav *= 0.7;
    r.clump *= 0.55;
    r.wave *= 0.5;
    r.color = mixc(HAIR.dark, HAIR.deep, clamp(r.tone));
    r.tip = mixc(HAIR.maroon, HAIR.rust, clamp(r.tone));
    grow(underSet, grid, [0, 0, 0], p, n, anim, r, rnd, 0.008);
  });

  await step('Placing every whisker on the face', 0.66);
  surfaceSamples(geometry.head, 150000 * density, rnd, (p, n, anim) => {
    const r = headRecipe(p, n, rnd, 'main');
    if (!r || rnd() > r.density) return;
    grow(headSet, grid, O, p, n, anim, r, rnd, 0.010);
  });
  surfaceSamples(geometry.head, 150000 * density, rnd, (p, n, anim) => {
    const r = headRecipe(p, n, rnd, 'vellus');
    if (!r || rnd() > r.density) return;
    grow(headFine, null, O, p, n, anim, r, rnd, 0);
  });
  for (const [name, geo] of Object.entries(geometry.hands)) {
    const h = fields.hands[name];
    surfaceSamples(geo, 62000 * density, rnd, (p, n, anim) => {
      const r = handRecipe(h, p, n, rnd);
      if (!r || rnd() > r.density) return;
      grow(fineSet, grid, [0, 0, 0], p, n, anim, r, rnd, 0.005);
    });
  }

  await step('Gathering the hair into locks', 0.74);
  styleStrands(bodySet, rnd, 26, 0.034);
  styleStrands(underSet, rnd, 12, 0.020);
  styleStrands(headSet, rnd, 17, 0.016);
  styleStrands(headFine, rnd, 12, 0.01);
  styleStrands(fineSet, rnd, 10, 0.012);

  await step('Baking light through the fur', 0.82);
  // extinction field: projected strand area per unit volume
  const cell = 0.0125;
  const dens = new DensityGrid([-0.92, -0.45, -0.45], [0.78, 1.36, 0.60], cell);
  const vol = cell ** 3;
  const splatSet = (set, origin) => {
    for (const s of set.strands) {
      const area = (s.len / s.segs) * s.width * s.alpha * 0.55 / vol;
      for (let i = 0; i < s.segs; i++) {
        dens.splat(
          (s.pts[i * 3] + s.pts[i * 3 + 3]) / 2 + origin[0],
          (s.pts[i * 3 + 1] + s.pts[i * 3 + 4]) / 2 + origin[1],
          (s.pts[i * 3 + 2] + s.pts[i * 3 + 5]) / 2 + origin[2], area);
      }
    }
  };
  splatSet(bodySet, [0, 0, 0]);
  splatSet(underSet, [0, 0, 0]);
  splatSet(headSet, O);
  splatSet(fineSet, [0, 0, 0]);

  const keyD = lights.uniforms.uKeyDir.value.toArray();
  const rimD = lights.uniforms.uRimDir.value.toArray();
  const AO_DIRS = [[0, 1, 0], norm([0.2, 0.3, 1]), norm([-0.8, 0.3, 0.2]), norm([0.8, 0.3, 0.1]), norm([0, 0.35, -1])];
  const bakeAt = (origin) => (x, y, z, s) => {
    const X = x + origin[0], Y = y + origin[1], Z = z + origin[2];
    const tk = Math.exp(-0.95 * dens.march(X, Y, Z, keyD, 11, cell, cell * 0.8));
    const tr = Math.exp(-0.80 * dens.march(X, Y, Z, rimD, 11, cell, cell * 0.8));
    let ao = 0;
    for (let k = 0; k < 5; k++) ao += Math.exp(-0.9 * dens.march(X, Y, Z, AO_DIRS[k], 6, cell, cell * 0.8)) * (k === 0 ? 1.4 : 1);
    ao /= 5.4;
    // look along the strand's own surface normal too: is skin or branch in the way?
    const open = clamp(grid.sample(X + s.n[0] * 0.045, Y + s.n[1] * 0.045, Z + s.n[2] * 0.045) / 0.040);
    return [tk, tr, clamp(ao * (0.45 + 0.55 * open))];
  };

  await step('Weaving the strands', 0.88);
  for (const set of [bodySet, underSet, headSet, headFine, fineSet]) shuffle(set.strands, rnd);
  const merge = (...sets) => { const m = new StrandSet(); for (const s of sets) for (const x of s.strands) m.strands.push(x); shuffle(m.strands, rnd); return m; };
  const body = merge(bodySet, underSet, fineSet);
  const headAll = merge(headSet, headFine);
  const out = {
    body: toGeometry(body, bakeAt([0, 0, 0])),
    head: toGeometry(headAll, bakeAt(O)),
    count: body.strands.length + headAll.strands.length,
  };

  // the coat shades the skin beneath it
  const shadeSkin = (geo, origin) => {
    const pos = geo.attributes.position.array, nrm = geo.attributes.normal.array, skin = geo.attributes.aSkin.array;
    const n = pos.length / 3;
    for (let v = 0; v < n; v++) {
      const X = pos[v * 3] + origin[0] + nrm[v * 3] * 0.004, Y = pos[v * 3 + 1] + origin[1] + nrm[v * 3 + 1] * 0.004,
        Z = pos[v * 3 + 2] + origin[2] + nrm[v * 3 + 2] * 0.004;
      const nn = [nrm[v * 3], nrm[v * 3 + 1], nrm[v * 3 + 2]];
      const t = 0.55 * Math.exp(-0.8 * dens.march(X, Y, Z, nn, 6, cell, cell * 0.6)) +
        0.45 * Math.exp(-0.8 * dens.march(X, Y, Z, keyD, 7, cell, cell * 0.6));
      skin[v * 4] *= 0.26 + 0.74 * t;
    }
    geo.attributes.aSkin.needsUpdate = true;
  };
  shadeSkin(geometry.body, [0, 0, 0]);
  shadeSkin(geometry.head, O);
  for (const geo of Object.values(geometry.hands)) shadeSkin(geo, [0, 0, 0]);

  return out;
}
