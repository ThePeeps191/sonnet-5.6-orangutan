// Sculpt of an adult flanged male Bornean orangutan head (head-local metres,
// origin between and behind the eyes, +Z forward, +Y up).
import { Sculpt, sphere, ellipsoid, cone, tube, custom } from '../lib/sdf.js';
import { snoise, fbm, clamp, lerp, smooth } from '../lib/noise.js';

export const EYE = {
  x: 0.0295,
  y: 0.0215,
  z: 0.0705,
  r: 0.0128,
  yaw: 0.17,   // eyes follow the curvature of the face
};

// ---------------------------------------------------------------- cheek pads
// Outline of the face disc in the frontal plane. k < 1 inside, 1 on the edge.
export function padOutline(ax, y, side = 1) {
  const dy = y - 0.006;
  const aw = 0.154 - 0.014 * smooth(0.035, 0.108, dy) - 0.016 * smooth(-0.035, -0.108, dy);
  const bh = dy > 0 ? 0.108 : 0.106;
  const P = 2.6;
  const u = ax / aw, v = Math.abs(dy) / bh;
  const k = Math.pow(Math.pow(u, P) + Math.pow(v, P), 1 / P);
  let d;
  if (k < 0.45) d = (k - 1) * bh;
  else {
    const s = Math.pow(k, 1 - P);
    d = (k - 1) / Math.hypot((s * Math.pow(u, P - 1)) / aw, (s * Math.pow(v, P - 1)) / bh);
  }
  // soft irregularity, different on each side
  d += snoise(ax * 19, y * 19, side > 0 ? 3.1 : 8.4) * 0.0036;
  return [k, d];
}

// A pad is a thick cushion: front flush with the cheekbones and gently convex,
// turning back only near its blunt outer edge.
function flangeFn(x, y, z) {
  const ax = Math.abs(x);
  const d2 = padOutline(ax, y, x)[1];
  const outer = smooth(0.088, 0.158, ax);
  let front = 0.0735
    + 0.0048 * Math.exp(-(((ax - 0.100) / 0.040) ** 2))
    - 0.022 * outer * outer
    - 0.022 * smooth(0.048, 0.112, y)
    - 0.014 * smooth(-0.048, -0.100, y)
    + 0.0022 * snoise(ax * 27, y * 27, 7.7);
  // sink behind the eyes, nose and muzzle
  front -= 0.050 * smooth(0.062, 0.028, ax) * smooth(0.086, 0.046, y);
  const thick = lerp(0.046, 0.034, outer);
  const th = thick / 2;
  const zc = front - th;
  const rr = th * 0.94;
  const wx = d2 + rr, wz = Math.abs(z - zc) - th + rr;
  return Math.min(Math.max(wx, wz), 0) + Math.hypot(Math.max(wx, 0), Math.max(wz, 0)) - rr;
}

export function buildHeadSDF() {
  const s = new Sculpt();
  const M = (fn) => { fn(1); fn(-1); };

  // cranium and forehead
  s.add(ellipsoid([0, 0.040, -0.022], [0.082, 0.086, 0.094]), 0.02);
  s.add(ellipsoid([0, 0.088, -0.008], [0.058, 0.050, 0.062]), 0.032);
  s.add(ellipsoid([0, 0.100, -0.040], [0.060, 0.027, 0.056]), 0.036);  // crown pad
  s.add(ellipsoid([0, 0.072, 0.048], [0.040, 0.034, 0.026]), 0.022);   // brow-to-forehead swell

  // central face plate
  s.add(ellipsoid([0, -0.006, 0.030], [0.074, 0.072, 0.058]), 0.03);

  // brow ridge
  M((m) => {
    s.add(tube([
      [0.000 * m, 0.0445, 0.0765, 0.0100],
      [0.019 * m, 0.0480, 0.0790, 0.0105],
      [0.036 * m, 0.0490, 0.0755, 0.0100],
      [0.052 * m, 0.0385, 0.0610, 0.0095],
      [0.060 * m, 0.0220, 0.0500, 0.0090],
    ]), 0.016);
  });

  // cheek bones under the eyes
  M((m) => {
    s.add(ellipsoid([0.042 * m, -0.012, 0.062], [0.026, 0.021, 0.022], [0, 0.3 * m, 0.25 * m]), 0.020);
    s.add(ellipsoid([0.055 * m, -0.045, 0.048], [0.034, 0.042, 0.030]), 0.026);
  });

  // cheek pads
  s.add(custom(flangeFn, [0, 0.006, 0.035, 0.215]), 0.021);
  // fatty tissue that carries the pads back into the skull, and a continuous brow plate
  M((m) => s.add(ellipsoid([0.078 * m, -0.004, 0.022], [0.050, 0.078, 0.034], [0, 0.28 * m, 0]), 0.03));
  // fill from cheekbone to pad so the two form one surface
  M((m) => s.add(ellipsoid([0.0605 * m, -0.006, 0.0525], [0.027, 0.062, 0.0225], [0, 0.22 * m, 0]), 0.026));
  s.add(ellipsoid([0, 0.076, 0.040], [0.066, 0.030, 0.034]), 0.026);

  // muzzle: the big rounded prognathic mouth region
  s.add(ellipsoid([0, -0.066, 0.077], [0.057, 0.046, 0.060]), 0.022);
  s.add(ellipsoid([0, -0.068, 0.116], [0.043, 0.030, 0.029], [-0.18, 0, 0]), 0.018); // long upper lip
  M((m) => s.add(ellipsoid([0.026 * m, -0.070, 0.107], [0.024, 0.024, 0.025]), 0.016));
  s.add(ellipsoid([0, -0.106, 0.092], [0.046, 0.019, 0.040], [0.12, 0, 0]), 0.008);  // lower jaw + lip
  s.add(ellipsoid([0, -0.121, 0.064], [0.049, 0.027, 0.045]), 0.024);   // chin
  M((m) => s.add(cone([0.050 * m, -0.075, 0.050], [0.020 * m, -0.115, 0.075], 0.024, 0.022), 0.026));

  // mouth line
  s.sub(tube([
    [-0.0520, -0.1010, 0.0890, 0.0012],
    [-0.0390, -0.0945, 0.1160, 0.0021],
    [-0.0200, -0.0910, 0.1355, 0.0023],
    [0.0000, -0.0920, 0.1405, 0.0022],
    [0.0200, -0.0910, 0.1355, 0.0023],
    [0.0390, -0.0945, 0.1160, 0.0021],
    [0.0520, -0.1010, 0.0890, 0.0012],
  ]), 0.0032);
  // thin rim of the lips
  s.add(tube([
    [-0.040, -0.0905, 0.1135, 0.0030],
    [-0.020, -0.0862, 0.1335, 0.0036],
    [0.000, -0.0872, 0.1392, 0.0036],
    [0.020, -0.0862, 0.1335, 0.0036],
    [0.040, -0.0905, 0.1135, 0.0030],
  ]), 0.005);
  s.add(tube([
    [-0.038, -0.0995, 0.1120, 0.0030],
    [-0.019, -0.0968, 0.1302, 0.0041],
    [0.000, -0.0977, 0.1352, 0.0043],
    [0.019, -0.0968, 0.1302, 0.0041],
    [0.038, -0.0995, 0.1120, 0.0030],
  ]), 0.005);

  // eye sockets
  M((m) => {
    const ex = EYE.x * m;
    s.sub(ellipsoid([ex * 1.03, EYE.y - 0.001, EYE.z + 0.019], [0.0192, 0.0140, 0.0145], [0, EYE.yaw * m, 0.04 * m]), 0.009);
    s.sub(sphere([ex, EYE.y, EYE.z], EYE.r + 0.0040), 0.0035);
  });

  // nose: narrow low bridge widening into a small flat pad
  s.add(tube([
    [0, 0.0380, 0.0800, 0.0062],
    [0, 0.0180, 0.0868, 0.0060],
    [0, -0.0020, 0.0965, 0.0080],
    [0, -0.0200, 0.1080, 0.0105],
  ]), 0.012);
  s.add(ellipsoid([0, -0.0335, 0.1180], [0.0215, 0.0140, 0.0170], [-0.35, 0, 0]), 0.011);
  M((m) => {
    s.add(ellipsoid([0.0148 * m, -0.0372, 0.1195], [0.0110, 0.0090, 0.0115], [0, 0.35 * m, -0.35 * m]), 0.0055);
  });
  M((m) => {
    s.sub(ellipsoid([0.0083 * m, -0.0392, 0.1335], [0.0058, 0.0036, 0.0120], [0.42, 0.18 * m, -0.52 * m]), 0.0030);
  });
  // philtrum
  s.sub(tube([[0, -0.052, 0.1405, 0.0012], [0, -0.068, 0.1505, 0.0016], [0, -0.082, 0.1480, 0.0010]]), 0.006);

  // throat sac and thick neck
  s.add(ellipsoid([0, -0.150, 0.026], [0.076, 0.056, 0.062]), 0.038);
  s.add(ellipsoid([0, -0.198, 0.040], [0.080, 0.058, 0.060]), 0.040);
  s.add(ellipsoid([0.004, -0.236, 0.038], [0.056, 0.036, 0.046]), 0.030);
  s.add(cone([0, -0.040, -0.035], [0, -0.185, -0.050], 0.078, 0.092), 0.04);

  // small ears tucked behind the pads
  M((m) => {
    s.add(ellipsoid([0.094 * m, 0.012, -0.030], [0.012, 0.028, 0.019], [0, 0.5 * m, 0]), 0.012);
    s.sub(ellipsoid([0.104 * m, 0.012, -0.022], [0.007, 0.017, 0.010], [0, 0.5 * m, 0]), 0.004);
  });

  // gentle asymmetry so the face never reads as mirrored
  const out = [0, 0, 0];
  s.warp = (x, y, z) => {
    out[0] = x + 0.0016 * snoise(x * 19 + 4.2, y * 19, z * 19);
    out[1] = y + 0.0016 * snoise(x * 19, y * 19 + 9.1, z * 19);
    out[2] = z + 0.0009 * snoise(x * 19, y * 19, z * 19 + 2.7);
    return out;
  };
  return s;
}

// ---------------------------------------------------------------- skin folds
// Folds are polylines drawn on the frontal projection (mirrored in x unless
// "solo").  [width, depth] are metres.
const F = (pts, w, d, solo = false, minZ = 0.035) => ({ pts, w, d, solo, minZ });

const FOLDS = [
  // upper-lid sulcus below the brow
  F([[0.008, 0.0315], [0.020, 0.0392], [0.034, 0.0398], [0.047, 0.0330], [0.054, 0.0240]], 0.0021, 0.0029),
  F([[0.012, 0.0415], [0.026, 0.0462], [0.042, 0.0425], [0.053, 0.0335]], 0.0016, 0.0013),
  // heavy under-eye bags
  F([[0.0105, 0.0205], [0.017, 0.0095], [0.029, 0.0060], [0.041, 0.0095], [0.0505, 0.0170]], 0.0017, 0.0019),
  F([[0.0100, 0.0125], [0.019, 0.0000], [0.031, -0.0035], [0.044, 0.0005], [0.056, 0.0110]], 0.0017, 0.0015),
  F([[0.0125, 0.0035], [0.022, -0.0095], [0.035, -0.0130], [0.049, -0.0075], [0.061, 0.0045]], 0.0021, 0.0011),
  F([[0.024, -0.0185], [0.038, -0.0235], [0.053, -0.0180]], 0.0017, 0.0012),
  // crow's feet
  F([[0.046, 0.0240], [0.056, 0.0262], [0.065, 0.0250]], 0.0011, 0.0011),
  F([[0.045, 0.0180], [0.056, 0.0150], [0.066, 0.0085]], 0.0012, 0.0013),
  // glabella
  F([[0.0055, 0.0345], [0.0072, 0.0470], [0.0060, 0.0600]], 0.0017, 0.0019),
  F([[0.0140, 0.0385], [0.0195, 0.0520]], 0.0013, 0.0011),
  F([[0.0, 0.0300], [0.0085, 0.0318]], 0.0012, 0.0014),
  F([[0.0, 0.0165], [0.0100, 0.0185]], 0.0013, 0.0012),
  F([[0.0, 0.0040], [0.0095, 0.0070]], 0.0013, 0.0009),
  // forehead
  F([[0.0, 0.0640], [0.017, 0.0665], [0.034, 0.0640], [0.050, 0.0560]], 0.0019, 0.0015),
  F([[0.0, 0.0785], [0.020, 0.0805], [0.040, 0.0750]], 0.0022, 0.0013),
  // nose-to-mouth fold swinging around the muzzle
  F([[0.0225, -0.0290], [0.0330, -0.0425], [0.0450, -0.0605], [0.0525, -0.0830], [0.0510, -0.1060]], 0.0031, 0.0027),
  F([[0.0230, -0.0180], [0.0390, -0.0330], [0.0550, -0.0540], [0.0640, -0.0800]], 0.0024, 0.0009),
  // fine upper-lip pleats
  F([[0.0060, -0.0710], [0.0072, -0.0835]], 0.0009, 0.0009),
  F([[0.0150, -0.0660], [0.0178, -0.0830]], 0.0009, 0.0008),
  F([[0.0245, -0.0690], [0.0285, -0.0855]], 0.0010, 0.0009),
  F([[0.0340, -0.0755], [0.0385, -0.0895]], 0.0009, 0.0008),
  F([[0.0, -0.0580], [0.0150, -0.0565], [0.0270, -0.0615]], 0.0012, 0.0007),
  // chin crease
  F([[0.0, -0.1100], [0.020, -0.1095], [0.038, -0.1085]], 0.0022, 0.0021),
  F([[0.0, -0.1240], [0.022, -0.1230], [0.040, -0.1180]], 0.0020, 0.0014),
];

function polyDist(pts, x, y) {
  let best = 1e9, bt = 0, total = 0, acc = 0;
  const lens = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const l = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
    lens.push(l); total += l;
  }
  for (let i = 0; i < pts.length - 1; i++) {
    const ax = pts[i][0], ay = pts[i][1], bx = pts[i + 1][0] - ax, by = pts[i + 1][1] - ay;
    const t = clamp(((x - ax) * bx + (y - ay) * by) / (bx * bx + by * by));
    const d = Math.hypot(x - ax - bx * t, y - ay - by * t);
    if (d < best) { best = d; bt = (acc + lens[i] * t) / total; }
    acc += lens[i];
  }
  return [best, bt];
}

// returns { disp, crease }  — displacement along the normal and a cavity amount
export function headFolds(x, y, z, nz) {
  let disp = 0, crease = 0;
  // small wobble so folds are never perfectly smooth curves
  const wx = x + 0.0012 * snoise(x * 160, y * 160, 1.0);
  const wy = y + 0.0012 * snoise(x * 160, y * 160, 5.0);
  if (z > -0.01 && nz > -0.15) {
    const face = smooth(-0.15, 0.25, nz);
    for (const f of FOLDS) {
      if (z < f.minZ) continue;
      const px = f.solo ? wx : Math.abs(wx);
      const p0 = f.pts[0];
      if (Math.abs(px - p0[0]) > 0.12 || Math.abs(wy - p0[1]) > 0.12) continue;
      const [d, t] = polyDist(f.pts, px, wy);
      if (d > f.w * 4.5) continue;
      const taper = smooth(0.0, 0.18, t) * smooth(1.0, 0.82, t) * 0.8 + 0.2;
      const g = Math.exp(-((d / f.w) ** 2));
      const ridge = Math.exp(-(((d - 2.1 * f.w) / (1.1 * f.w)) ** 2));
      disp += face * taper * f.d * (-g + 0.34 * ridge);
      crease = Math.max(crease, face * taper * g * Math.min(1, f.d / 0.0022));
    }
  }
  // leathery lumpiness
  const pad = smooth(0.055, 0.095, Math.abs(x));
  disp += 0.00085 * fbm(x * 95, y * 95, z * 95, 3) * (0.7 + 0.5 * pad);
  // pebbled bumps
  disp += 0.00045 * Math.max(0, snoise(x * 260, y * 260, z * 260)) * (0.5 + pad);
  return { disp, crease };
}

// ---------------------------------------------------------------- pigment
const srgb = (hex) => {
  const n = parseInt(hex.slice(1), 16);
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  return c.map((v) => Math.pow(v / 255, 2.2));
};
const mix3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

const C = {
  base: srgb('#443b39'),
  pad: srgb('#4b4442'),
  padWarm: srgb('#50443d'),
  padDark: srgb('#2b2625'),
  lid: srgb('#66524b'),
  orbit: srgb('#2b2321'),
  muzzle: srgb('#645049'),
  muzzlePale: srgb('#8a6c5e'),
  lip: srgb('#4a3331'),
  lipInner: srgb('#1c1010'),
  nose: srgb('#352a28'),
  nostril: srgb('#0c0807'),
  throat: srgb('#463833'),
  brow: srgb('#40312c'),
  scalp: srgb('#3d2a22'),
};

const blob = (x, y, cx, cy, rx, ry) => {
  const d = Math.hypot((x - cx) / rx, (y - cy) / ry);
  return smooth(1.25, 0.55, d);
};

export function paintHead(x, y, z, nx, ny, nz, crease) {
  const ax = Math.abs(x);
  const n1 = fbm(x * 38, y * 38, z * 38, 4);
  const n2 = fbm(x * 90 + 11, y * 90, z * 90, 3);
  const n3 = snoise(x * 240, y * 240, z * 240);

  let col = C.base.slice();
  let gloss = 0.35; // 0 matte .. 1 oily

  // cheek pads: much the same slate as the face, a shade greyer
  const pad = smooth(0.038, 0.104, ax) * smooth(-0.16, -0.095, y);
  if (pad > 0) {
    let pc = mix3(C.pad, C.padWarm, smooth(-0.1, 0.45, n1) * 0.55);
    pc = mix3(pc, C.padDark, smooth(0.05, 0.5, n2) * 0.32);
    pc = mix3(pc, C.padDark, smooth(0.72, 1.02, padOutline(ax, y, x)[0]) * 0.45);
    col = mix3(col, pc, pad);
    gloss = lerp(gloss, 0.46, pad);
  }

  const front = smooth(0.03, 0.06, z);

  // dark orbits
  const orbit = Math.max(blob(ax, y, EYE.x, EYE.y - 0.001, 0.030, 0.025), 0) * front;
  col = mix3(col, C.orbit, orbit * 0.55);
  // pale upper lids and the pale crescent under the eye
  const lidUp = blob(ax, y, EYE.x - 0.001, EYE.y + 0.0118, 0.0185, 0.0090) * front;
  col = mix3(col, C.lid, lidUp * 0.55);
  const lidLo = blob(ax, y, EYE.x - 0.002, EYE.y - 0.0128, 0.0200, 0.0070) * front;
  col = mix3(col, C.lid, lidLo * 0.42);

  // muzzle
  const muz = blob(x, y, 0, -0.074, 0.050, 0.036) * smooth(0.07, 0.11, z);
  col = mix3(col, C.muzzle, muz * 0.85);
  col = mix3(col, C.muzzlePale, muz * smooth(-0.02, 0.42, n1 + 0.35 * n2) * 0.62);
  gloss = lerp(gloss, 0.30, muz);

  // chin and throat
  const chin = smooth(-0.100, -0.125, y);
  col = mix3(col, C.throat, chin);

  // lips
  const mouthY = -0.0925 + 0.006 * smooth(0.025, 0.0, ax) * 0.4 - 0.008 * smooth(0.025, 0.052, ax);
  const lipBand = Math.exp(-(((y - mouthY) / 0.0072) ** 2)) * smooth(0.054, 0.040, ax) * smooth(0.085, 0.100, z);
  col = mix3(col, C.lip, lipBand * 0.85);
  gloss = lerp(gloss, 0.62, lipBand);
  const slit = Math.exp(-(((y - mouthY) / 0.0021) ** 2)) * smooth(0.054, 0.042, ax) * smooth(0.080, 0.095, z);
  col = mix3(col, C.lipInner, slit * 0.9);
  gloss = lerp(gloss, 0.8, slit);

  // nose
  const nose = blob(ax, y, 0.0, -0.033, 0.026, 0.018) * smooth(0.095, 0.11, z);
  col = mix3(col, C.nose, nose * 0.8);
  gloss = lerp(gloss, 0.55, nose);
  const nostril = blob(ax, y, 0.0087, -0.0398, 0.0058, 0.0037) * smooth(0.100, 0.115, z);
  col = mix3(col, C.nostril, nostril);
  gloss *= 1 - nostril;

  // brow and scalp
  const brow = blob(ax, y, 0.028, 0.050, 0.038, 0.012) * front;
  col = mix3(col, C.brow, brow * 0.6);
  const scalp = Math.max(smooth(0.092, 0.122, y), smooth(0.01, -0.04, z) * smooth(-0.12, -0.05, y));
  col = mix3(col, C.scalp, scalp * 0.9);
  gloss *= 1 - 0.7 * scalp;

  // mottling, freckles and cavity staining
  const m = 1 + 0.28 * n1 + 0.16 * n2 + 0.09 * n3;
  col = [col[0] * m, col[1] * m * (1 - 0.02 * n2), col[2] * m * (1 - 0.04 * n2)];
  const freckle = smooth(0.48, 0.75, snoise(x * 190 + 3, y * 190, z * 190));
  col = mix3(col, C.padDark, freckle * 0.45);
  col = mix3(col, [col[0] * 0.38, col[1] * 0.34, col[2] * 0.33], crease);

  return { col, gloss, wrinkle: clamp(0.45 + 0.55 * Math.max(orbit, muz * 0.7, lidUp)) + 0.75 * smooth(0.06, 0.10, ax) };
}

export { srgb, mix3 };
