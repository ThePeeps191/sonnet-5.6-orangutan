// Composes the living space around the ape: its branches and trunk, lianas,
// epiphytes, the leaves of the middle distance and the understorey below.
import * as THREE from 'three';
import { buildTube, makeBarkMaterial, makeSolidDepth, buildMossSprigs } from './wood.js';
import { LeafBank } from './foliage.js';
import { HERO_BRANCH, UPPER_BRANCH, catmull } from '../layout.js';
import { mulberry32 } from '../lib/noise.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);

export function buildHabitat(lights, shared, atlas, apeDistance) {
  const group = new THREE.Group();
  const rnd = mulberry32(1234);
  const R = (a, b) => a + rnd() * (b - a);
  const bank = new LeafBank(lights.uniforms, shared, atlas);

  const contact = (x, y, z) => {
    if (Math.abs(x) > 0.85 || y > 1.45 || y < -0.5) return 1;
    const d = apeDistance(x, y, z);
    return 0.22 + 0.78 * Math.min(1, Math.max(0, (d - 0.004) / 0.085));
  };

  const bark = makeBarkMaterial(lights.uniforms, [1, 1, 1], 1.0);
  const depth = makeSolidDepth();
  const addWood = (geo, mat = bark, cast = true) => {
    const mesh = new THREE.Mesh(geo, mat);
    group.add(mesh);
    if (cast) lights.addCaster(mesh, depth);
    return mesh;
  };

  const hero = buildTube({ curve: (t) => catmull(HERO_BRANCH.pts, t), radius: HERO_BRANCH.radius, segments: 560, sides: 150, rough: 0.72, ridge: 27, moss: 1.0, seed: 2.0, ao: contact });
  const upper = buildTube({ curve: (t) => catmull(UPPER_BRANCH.pts, t), radius: UPPER_BRANCH.radius, segments: 460, sides: 56, rough: 0.55, ridge: 55, moss: 0.78, seed: 8.0, ao: contact });
  addWood(hero);
  addWood(upper);

  // the great bole the branch grows from
  const trunkPts = [[-2.80, -5.2, -0.86], [-2.74, -2.6, -0.78], [-2.62, -0.8, -0.68], [-2.66, 0.35, -0.64], [-2.78, 2.1, -0.76], [-2.70, 4.8, -0.9]];
  const trunk = buildTube({ curve: (t) => catmull(trunkPts, t), radius: (t) => 0.38 + 0.30 * Math.pow(Math.max(0, 0.3 - t) / 0.3, 2) - 0.07 * t, segments: 260, sides: 130, rough: 0.95, ridge: 12, moss: 1.05, seed: 15.0 });
  addWood(trunk);
  // a collar where the limb joins the trunk
  const collar = [[-2.66, 0.02, -0.66], [-2.42, 0.20, -0.52], [-2.10, 0.10, -0.38], [-1.80, 0.01, -0.26]];
  addWood(buildTube({ curve: (t) => catmull(collar, t), radius: (t) => 0.33 - 0.15 * t, segments: 90, sides: 80, rough: 0.8, ridge: 16, seed: 3.3, moss: 1.1 }));

  const moss = buildMossSprigs(lights.uniforms, [hero, upper, trunk], 30000, apeDistance);
  group.add(moss);

  // ---------------- lianas
  const vineMat = makeBarkMaterial(lights.uniforms, [1.15, 1.0, 0.82], 0.75);
  const liana = (pts, r, twist = true, seg = 220) => {
    const strands = twist ? 2 : 1;
    for (let k = 0; k < strands; k++) {
      const turns = 7 + rnd() * 6;
      const curve = (t) => {
        const p = catmull(pts, t);
        if (strands === 2) {
          const a = t * turns * Math.PI * 2 + k * Math.PI;
          p[0] += Math.cos(a) * r * 0.72; p[2] += Math.sin(a) * r * 0.72;
        }
        return p;
      };
      addWood(buildTube({ curve, radius: (t) => r * (strands === 2 ? 0.72 : 1) * (1 + 0.14 * Math.sin(t * 41 + k)), segments: seg, sides: 14, rough: 0.8, ridge: 80, seed: rnd() * 40, moss: 0.65 }), vineMat, false);
    }
  };
  liana([[-1.95, 3.9, -0.95], [-1.66, 2.2, -0.62], [-1.60, 1.0, -0.50], [-1.78, -0.3, -0.52], [-1.56, -2.6, -0.45]], 0.034);
  liana([[1.02, 3.9, -1.05], [1.22, 2.0, -0.82], [1.06, 0.7, -0.92], [1.14, -0.8, -1.05], [1.30, -3.2, -0.9]], 0.024);
  liana([[1.60, 3.8, -0.10], [1.40, 1.9, -0.22], [1.52, 0.6, -0.34], [1.43, -0.9, -0.25], [1.62, -2.8, -0.2]], 0.0085, false);
  liana([[-0.95, 3.9, -2.7], [-0.62, 1.7, -2.9], [-0.86, 0.3, -2.75], [-1.12, -3.1, -2.55]], 0.055);
  liana([[-2.55, 2.05, -0.72], [-1.45, 1.55, -1.25], [-0.30, 1.50, -1.70], [0.90, 1.90, -1.85], [2.5, 3.1, -2.1]], 0.028);
  liana([[2.15, 4.0, -1.8], [1.88, 1.6, -1.55], [2.05, -0.4, -1.7], [1.8, -3.4, -1.5]], 0.045);
  liana([[0.52, 3.9, -2.2], [0.66, 1.5, -2.45], [0.48, -0.4, -2.3], [0.7, -3.2, -2.1]], 0.016, false);
  // a creeper spiralling along the upper limb, clear of the hand
  for (const [t0, t1, turns] of [[0.09, 0.355, 9], [0.52, 0.86, 8]]) {
    const curve = (u) => {
      const t = t0 + (t1 - t0) * u;
      const p = catmull(UPPER_BRANCH.pts, t), rr = UPPER_BRANCH.radius(t) + 0.0075;
      const a = u * turns * Math.PI * 2;
      return [p[0], p[1] + Math.cos(a) * rr, p[2] + Math.sin(a) * rr];
    };
    addWood(buildTube({ curve, radius: () => 0.0062, segments: 340, sides: 8, rough: 0.5, ridge: 120, seed: 21, moss: 0.4 }), vineMat, false);
  }
  // limbs further back, to give the middle distance some structure
  const limbs = [
    [[[-4.6, 0.4, -3.4], [-2.2, -0.35, -3.9], [-0.4, -0.75, -3.5], [2.4, -0.15, -4.4]], 0.12],
    [[[-0.9, 3.9, -4.6], [0.7, 2.35, -4.2], [2.2, 1.85, -3.6], [4.6, 2.3, -3.2]], 0.085],
    [[[4.3, -1.5, -2.8], [2.6, -0.45, -2.5], [1.7, 0.15, -3.1], [1.2, 1.5, -4.0]], 0.07],
    [[[-4.2, 2.9, -2.6], [-2.6, 2.3, -3.0], [-1.5, 2.55, -3.9], [-0.6, 3.6, -4.6]], 0.06],
    [[[3.8, 0.9, 0.2], [2.7, 0.45, -0.9], [2.4, -0.3, -2.0], [2.9, -2.2, -2.6]], 0.075],
  ];
  const farBark = makeBarkMaterial(lights.uniforms, [0.9, 0.95, 0.9], 1.2);
  for (const [pts, r] of limbs) addWood(buildTube({ curve: (t) => catmull(pts, t), radius: (t) => r * (1.15 - 0.4 * t), segments: 130, sides: 28, rough: 0.9, ridge: 24, seed: rnd() * 30, moss: 1.15 }), farBark, false);

  // ---------------- foliage helpers
  const TINT = [[1.0, 1.0, 0.95], [1.28, 1.18, 0.72], [0.72, 0.9, 0.88], [1.1, 1.12, 0.62], [0.86, 1.0, 1.05], [1.5, 1.25, 0.5]];
  const tint = () => TINT[Math.floor(rnd() * (rnd() < 0.9 ? 5 : 6))];

  // a spray: a short twig with leaves set alternately along it
  const twigMat = makeBarkMaterial(lights.uniforms, [0.9, 0.95, 0.75], 0.5);
  const spray = (base, dir, len, kind, n, leaf, { twig = true, col = tint(), ao = 1, group: gname = 'main' } = {}) => {
    const d = dir.clone().normalize();
    const side = V(-d.z, 0.15, d.x).normalize();
    const pts = [];
    for (let i = 0; i <= 4; i++) {
      const t = i / 4;
      pts.push([base.x + d.x * len * t + R(-0.015, 0.015), base.y + d.y * len * t - 0.12 * len * t * t, base.z + d.z * len * t + R(-0.015, 0.015)]);
    }
    if (twig) addWood(buildTube({ curve: (t) => catmull(pts, t), radius: (t) => 0.0065 * (1 - 0.75 * t) * Math.min(1.5, len / 0.35), segments: 14, sides: 5, rough: 0.4, seed: rnd() * 9, moss: 0.2 }), twigMat, false);
    for (let i = 0; i < n; i++) {
      const t = (i + 0.7) / n;
      const p = V(...catmull(pts, Math.min(1, t)));
      const s = i % 2 ? 1 : -1;
      const ld = d.clone().multiplyScalar(0.55).addScaledVector(side, s * R(0.5, 1.1)).add(V(R(-0.25, 0.25), R(-0.65, 0.1), R(-0.25, 0.25)));
      if (i === n - 1) ld.copy(d).add(V(0, -0.35, 0));
      const face = V(R(-0.45, 0.45), 1, R(-0.2, 0.65));
      const k = 0.82 + rnd() * 0.36;
      bank.add(kind, p, ld, face, leaf * R(0.68, 1.22), [col[0] * k, col[1] * k, col[2] * k], ao * R(0.7, 1), 1, gname);
    }
  };

  const bush = (c, radius, sprays, kind, leaf, opts = {}) => {
    const col = opts.col || tint();
    for (let i = 0; i < sprays; i++) {
      const d = V(R(-1, 1), R(-0.55, 0.7), R(-1, 1)).normalize();
      const start = c.clone().addScaledVector(d, radius * R(0.05, 0.45));
      spray(start, d, radius * R(0.6, 1.0), kind, 6 + Math.floor(rnd() * 5), leaf, { ...opts, col, ao: R(0.55, 1) });
    }
  };

  // ---------------- leaves on the two near limbs
  const onBranch = (br, t, up = 1) => {
    const p = catmull(br.pts, t);
    return V(p[0], p[1] + br.radius(t) * 0.85 * up, p[2]);
  };
  for (const t of [0.06, 0.11, 0.19, 0.27]) {
    for (let i = 0; i < 3; i++) spray(onBranch(UPPER_BRANCH, t + R(-0.02, 0.02)), V(R(-0.7, 0.7), R(-0.5, 0.8), R(-0.8, 0.5)), R(0.18, 0.34), 'broad', 7, 0.13);
  }
  for (const t of [0.70, 0.77, 0.84, 0.91, 0.97]) {
    for (let i = 0; i < 3; i++) spray(onBranch(UPPER_BRANCH, t + R(-0.02, 0.02)), V(R(-0.4, 0.9), R(-0.7, 0.7), R(-0.8, 0.6)), R(0.2, 0.38), 'broad', 7, 0.135);
  }
  spray(onBranch(UPPER_BRANCH, 0.555), V(0.35, 0.75, -0.65), 0.28, 'small', 9, 0.075);
  spray(onBranch(UPPER_BRANCH, 0.60, -1), V(0.45, -0.35, -0.8), 0.30, 'small', 8, 0.070);

  // bird's-nest fern perched near the fork
  const nest = (c, n, len, widthScale, col) => {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + R(-0.2, 0.2);
      const tilt = R(0.35, 1.25);
      const d = V(Math.cos(a) * Math.cos(tilt), Math.sin(tilt), Math.sin(a) * Math.cos(tilt));
      const face = V(-Math.cos(a), 1.3, -Math.sin(a));
      const k = R(0.8, 1.25);
      bank.add('broad', c.clone().add(V(R(-0.03, 0.03), R(-0.02, 0.01), R(-0.03, 0.03))), d, face, len * R(0.65, 1.15), [col[0] * k, col[1] * k, col[2] * k], R(0.6, 1), widthScale);
    }
  };
  nest(onBranch(HERO_BRANCH, 0.185), 22, 0.50, 0.46, [1.35, 1.35, 0.7]);
  nest(onBranch(HERO_BRANCH, 0.80), 13, 0.30, 0.42, [1.15, 1.2, 0.75]);
  nest(V(-2.28, 1.55, -0.50), 16, 0.46, 0.45, [1.2, 1.25, 0.75]);

  // ferns trailing from the underside and fork
  const fronds = (c, n, len, spread, droop, col = [1.05, 1.15, 0.8]) => {
    for (let i = 0; i < n; i++) {
      const a = R(0, Math.PI * 2);
      const d = V(Math.cos(a) * spread, R(droop - 0.35, droop + 0.45), Math.sin(a) * spread);
      const k = R(0.75, 1.25);
      bank.add('frond', c.clone().add(V(R(-0.05, 0.05), R(-0.03, 0.03), R(-0.05, 0.05))), d, V(R(-0.3, 0.3), 1, R(-0.3, 0.5)), len * R(0.65, 1.2), [col[0] * k, col[1] * k, col[2] * k], R(0.6, 1), 1);
    }
  };
  fronds(onBranch(HERO_BRANCH, 0.265, -1), 13, 0.46, 0.8, -0.55);
  fronds(onBranch(HERO_BRANCH, 0.15), 11, 0.40, 0.9, 0.3);
  fronds(onBranch(HERO_BRANCH, 0.74, -1), 9, 0.40, 0.75, -0.6);
  fronds(onBranch(HERO_BRANCH, 0.90), 10, 0.34, 0.9, 0.35);
  fronds(V(-2.30, -0.45, -0.36), 14, 0.62, 0.85, -0.1);
  fronds(V(-2.36, 0.95, -0.40), 8, 0.40, 0.9, 0.15);

  // creeping leaves pressed against the trunk
  for (let i = 0; i < 190; i++) {
    const t = R(0.32, 0.86);
    const c = catmull(trunkPts, t);
    const a = R(-0.5, 2.4);
    const rr = 0.38 - 0.06 * t + 0.02;
    const n = V(Math.sin(a), 0.1, Math.cos(a)).normalize();
    const p = V(c[0] + n.x * rr, c[1], c[2] + n.z * rr);
    bank.add('heart', p, V(R(-0.6, 0.6), R(-1, -0.2), R(-0.3, 0.3)), n, R(0.07, 0.19), tint(), R(0.55, 1), 1);
  }

  // ---------------- out-of-focus foreground, framing the shot
  spray(V(-1.55, 1.50, 0.50), V(0.75, -0.30, 0.25), 0.50, 'broad', 9, 0.17, { col: [0.9, 1.0, 0.8], ao: 0.8 });
  spray(V(-1.62, 1.35, 0.70), V(0.55, -0.55, 0.30), 0.42, 'broad', 7, 0.15, { col: [1.2, 1.15, 0.65], ao: 0.85 });
  for (const [x, y, z, dx, dy, dz, L] of [[1.17, -0.40, 0.80, -0.35, 0.80, 0.15, 0.40], [1.34, -0.22, 0.62, -0.7, 0.55, 0.1, 0.36], [1.10, -0.55, 0.60, 0.1, 0.9, 0.3, 0.34], [-1.38, -0.62, 0.78, 0.45, 0.72, 0.1, 0.38], [-1.55, -0.45, 0.60, 0.2, 0.9, 0.0, 0.33]]) {
    bank.add('heart', V(x, y, z), V(dx, dy, dz), V(-dx * 0.3, 0.35, 1), L, [0.85, 1.0, 0.8], 0.85, 1);
  }
  fronds(V(-1.45, -0.62, 0.62), 7, 0.55, 0.65, 0.55, [0.9, 1.05, 0.75]);

  // ---------------- middle distance: real parallax behind the ape
  let placed = 0;
  for (let i = 0; i < 900 && placed < 150; i++) {
    const x = R(-6.0, 6.0), y = R(-2.6, 3.9), z = R(-7.0, -2.1);
    const behind = Math.hypot(x + z * 0.12, (y - 0.65) * 1.15);
    if (behind < 1.35 && z > -4.2) continue;   // keep calm, darker space behind the head
    if (behind < 0.85) continue;
    const kind = rnd() < 0.55 ? 'broad' : rnd() < 0.7 ? 'small' : 'heart';
    const leaf = kind === 'small' ? 0.12 : kind === 'heart' ? 0.28 : 0.21;
    bush(V(x, y, z), R(0.28, 0.62), 3 + Math.floor(rnd() * 4), kind, leaf, { twig: false, group: 'mid' });
    placed++;
  }
  // flanking masses either side, so orbiting never finds a bare edge
  for (let i = 0; i < 44; i++) {
    const side = i % 2 ? 1 : -1;
    const a = side * R(1.05, 2.9);
    const d = R(3.2, 5.6);
    bush(V(Math.sin(a) * d, R(-2.2, 3.0), Math.cos(a) * d), R(0.35, 0.7), 4, rnd() < 0.6 ? 'broad' : 'heart', 0.24, { twig: false, group: 'mid' });
  }
  // overhead canopy
  for (let i = 0; i < 30; i++) {
    bush(V(R(-4, 4), R(2.7, 4.6), R(-3.4, 1.2)), R(0.3, 0.65), 4, 'broad', 0.2, { twig: false, group: 'mid' });
  }

  // ---------------- understorey far below
  for (let i = 0; i < 150; i++) {
    const x = R(-6.5, 6.5), z = R(-6.0, 3.0), y = R(-4.4, -1.55);
    if (z > 0.9 && Math.abs(x) < 2.2 && y > -2.4) continue;
    if (rnd() < 0.55) fronds(V(x, y, z), 9, R(0.45, 0.95), 0.9, 0.35, [0.85, 1.0, 0.75]);
    else bush(V(x, y, z), R(0.3, 0.7), 4, 'heart', 0.3, { twig: false, group: 'mid' });
  }

  const meshes = bank.build(group);
  return { group, meshes };
}
