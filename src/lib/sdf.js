// Signed-distance sculpting toolkit + sparse "surface nets" polygonizer.
// Every organic surface in the scene (head, torso, hands, feet) is sculpted
// as a smooth-blended SDF and then meshed here.

// ------------------------------------------------------------------ sculptor
export class Sculpt {
  constructor() {
    this.ops = [];
    this.warp = null; // optional (x,y,z,out) domain warp for asymmetry
  }

  _push(fn, bound, k, sub) {
    this.ops.push({ fn, cx: bound[0], cy: bound[1], cz: bound[2], r: bound[3], k: Math.max(k, 1e-5), sub });
    return this;
  }

  add(prim, k = 0.01) { return this._push(prim.fn, prim.bound, k, false); }
  sub(prim, k = 0.005) { return this._push(prim.fn, prim.bound, k, true); }

  eval(x, y, z) {
    if (this.warp) {
      const w = this.warp(x, y, z);
      x = w[0]; y = w[1]; z = w[2];
    }
    let d = 1e3;
    const ops = this.ops;
    for (let i = 0; i < ops.length; i++) {
      const o = ops[i];
      const dx = x - o.cx, dy = y - o.cy, dz = z - o.cz;
      const dist2 = dx * dx + dy * dy + dz * dz;
      if (!o.sub) {
        // cannot influence the running minimum if its bound is too far away
        const lim = d + o.k + o.r;
        if (lim < 0) continue;
        if (dist2 > lim * lim) continue;
        const b = o.fn(x, y, z);
        const h = Math.max(0, Math.min(1, 0.5 + (0.5 * (b - d)) / o.k));
        d = b + (d - b) * h - o.k * h * (1 - h);
      } else {
        const lim = o.k - d + o.r;
        if (lim < 0) continue;
        if (dist2 > lim * lim) continue;
        const b = -o.fn(x, y, z);
        // smooth max(d, b)
        const h = Math.max(0, Math.min(1, 0.5 - (0.5 * (b - d)) / o.k));
        d = b + (d - b) * h + o.k * h * (1 - h);
      }
    }
    return d;
  }

  gradient(x, y, z, e, out) {
    const a = this.eval(x + e, y - e, z - e);
    const b = this.eval(x - e, y - e, z + e);
    const c = this.eval(x - e, y + e, z - e);
    const d = this.eval(x + e, y + e, z + e);
    let gx = a - b - c + d, gy = -a - b + c + d, gz = -a + b - c + d;
    const l = Math.hypot(gx, gy, gz) || 1;
    out[0] = gx / l; out[1] = gy / l; out[2] = gz / l;
    return out;
  }
}

// ------------------------------------------------------------------ primitives
export function sphere(c, r) {
  const [cx, cy, cz] = c;
  return {
    fn: (x, y, z) => Math.hypot(x - cx, y - cy, z - cz) - r,
    bound: [cx, cy, cz, r],
  };
}

// 3x3 rotation (XYZ euler, radians), returned as row-major array of the INVERSE
function invRot(rx = 0, ry = 0, rz = 0) {
  const a = Math.cos(rx), b = Math.sin(rx), c = Math.cos(ry), d = Math.sin(ry), e = Math.cos(rz), f = Math.sin(rz);
  // forward matrix R = Rx * Ry * Rz ; inverse is transpose
  const m = [
    c * e, -c * f, d,
    a * f + b * e * d, a * e - b * f * d, -b * c,
    b * f - a * e * d, b * e + a * f * d, a * c,
  ];
  return [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
}

export function ellipsoid(c, r, rot = null) {
  const [cx, cy, cz] = c;
  const [rx, ry, rz] = r;
  const ix = 1 / rx, iy = 1 / ry, iz = 1 / rz;
  const M = rot ? invRot(rot[0], rot[1], rot[2]) : null;
  const rmin = Math.min(rx, ry, rz);
  return {
    fn: (x, y, z) => {
      let px = x - cx, py = y - cy, pz = z - cz;
      if (M) {
        const qx = M[0] * px + M[1] * py + M[2] * pz;
        const qy = M[3] * px + M[4] * py + M[5] * pz;
        const qz = M[6] * px + M[7] * py + M[8] * pz;
        px = qx; py = qy; pz = qz;
      }
      const ax = px * ix, ay = py * iy, az = pz * iz;
      const k0 = Math.sqrt(ax * ax + ay * ay + az * az);
      const bx = ax * ix, by = ay * iy, bz = az * iz;
      const k1 = Math.sqrt(bx * bx + by * by + bz * bz);
      if (k1 < 1e-9) return -rmin;
      return (k0 * (k0 - 1)) / k1;
    },
    bound: [cx, cy, cz, Math.max(rx, ry, rz)],
  };
}

// exact tapered capsule between a (radius r1) and b (radius r2)
function roundConeFn(a, b, r1, r2) {
  const ax = a[0], ay = a[1], az = a[2];
  const bx = b[0] - ax, by = b[1] - ay, bz = b[2] - az;
  const l2 = bx * bx + by * by + bz * bz;
  const rr = r1 - r2;
  const a2 = l2 - rr * rr;
  const il2 = 1 / l2;
  return (x, y, z) => {
    const px = x - ax, py = y - ay, pz = z - az;
    const yy = px * bx + py * by + pz * bz;
    const zz = yy - l2;
    const qx = px * l2 - bx * yy, qy = py * l2 - by * yy, qz = pz * l2 - bz * yy;
    const x2 = qx * qx + qy * qy + qz * qz;
    const y2 = yy * yy * l2;
    const z2 = zz * zz * l2;
    const k = Math.sign(rr) * rr * rr * x2;
    if (Math.sign(zz) * a2 * z2 > k) return Math.sqrt(x2 + z2) * il2 - r2;
    if (Math.sign(yy) * a2 * y2 < k) return Math.sqrt(x2 + y2) * il2 - r1;
    return (Math.sqrt(x2 * a2 * il2) + yy * rr) * il2 - r1;
  };
}

export function cone(a, b, r1, r2) {
  const c = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
  const half = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / 2;
  return { fn: roundConeFn(a, b, r1, r2), bound: [c[0], c[1], c[2], half + Math.max(r1, r2)] };
}

// chain of tapered capsules through points [[x,y,z,r], ...] (hard union)
export function tube(pts) {
  const segs = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    segs.push(cone([a[0], a[1], a[2]], [b[0], b[1], b[2]], a[3], b[3]));
  }
  let cx = 0, cy = 0, cz = 0;
  for (const p of pts) { cx += p[0]; cy += p[1]; cz += p[2]; }
  cx /= pts.length; cy /= pts.length; cz /= pts.length;
  let R = 0;
  for (const p of pts) R = Math.max(R, Math.hypot(p[0] - cx, p[1] - cy, p[2] - cz) + p[3]);
  return {
    fn: (x, y, z) => {
      let d = 1e3;
      for (let i = 0; i < segs.length; i++) {
        const s = segs[i].fn(x, y, z);
        if (s < d) d = s;
      }
      return d;
    },
    bound: [cx, cy, cz, R],
  };
}

export const custom = (fn, bound) => ({ fn, bound });

// ------------------------------------------------------------------ surface nets
// bounds: {min:[x,y,z], max:[x,y,z]}, h: voxel edge length
export function polygonize(sdf, bounds, h) {
  const B = 6; // cells per coarse block
  const nx = Math.ceil((bounds.max[0] - bounds.min[0]) / h) + 1;
  const ny = Math.ceil((bounds.max[1] - bounds.min[1]) / h) + 1;
  const nz = Math.ceil((bounds.max[2] - bounds.min[2]) / h) + 1;
  const x0 = bounds.min[0], y0 = bounds.min[1], z0 = bounds.min[2];
  const val = new Float32Array(nx * ny * nz).fill(NaN);
  const sample = (i, j, k) => {
    const id = i + nx * (j + ny * k);
    let v = val[id];
    if (v !== v) {
      v = sdf.eval(x0 + i * h, y0 + j * h, z0 + k * h);
      if (v === 0) v = 1e-7;
      val[id] = v;
    }
    return v;
  };

  const cellVert = new Map();
  const verts = [];
  const cells = [];
  const halfDiag = (B * h * Math.sqrt(3)) / 2;
  const cx = nx - 1, cy = ny - 1, cz = nz - 1;

  const EDGES = [
    [0, 1], [2, 3], [4, 5], [6, 7],
    [0, 2], [1, 3], [4, 6], [5, 7],
    [0, 4], [1, 5], [2, 6], [3, 7],
  ];
  const cv = new Float64Array(8);

  for (let bk = 0; bk < cz; bk += B) {
    for (let bj = 0; bj < cy; bj += B) {
      for (let bi = 0; bi < cx; bi += B) {
        const dc = sdf.eval(x0 + (bi + B / 2) * h, y0 + (bj + B / 2) * h, z0 + (bk + B / 2) * h);
        if (Math.abs(dc) > halfDiag * 1.45 + h) continue;
        const ie = Math.min(bi + B, cx), je = Math.min(bj + B, cy), ke = Math.min(bk + B, cz);
        for (let k = bk; k < ke; k++) {
          for (let j = bj; j < je; j++) {
            for (let i = bi; i < ie; i++) {
              let mask = 0;
              for (let c = 0; c < 8; c++) {
                const v = sample(i + (c & 1), j + ((c >> 1) & 1), k + ((c >> 2) & 1));
                cv[c] = v;
                if (v < 0) mask |= 1 << c;
              }
              if (mask === 0 || mask === 255) continue;
              let sx = 0, sy = 0, sz = 0, n = 0;
              for (let e = 0; e < 12; e++) {
                const a = EDGES[e][0], b = EDGES[e][1];
                const va = cv[a], vb = cv[b];
                if ((va < 0) === (vb < 0)) continue;
                const t = va / (va - vb);
                sx += (a & 1) + t * ((b & 1) - (a & 1));
                sy += ((a >> 1) & 1) + t * (((b >> 1) & 1) - ((a >> 1) & 1));
                sz += ((a >> 2) & 1) + t * (((b >> 2) & 1) - ((a >> 2) & 1));
                n++;
              }
              const id = i + cx * (j + cy * k);
              cellVert.set(id, verts.length / 3);
              verts.push(x0 + (i + sx / n) * h, y0 + (j + sy / n) * h, z0 + (k + sz / n) * h);
              cells.push(i, j, k, mask);
            }
          }
        }
      }
    }
  }

  const index = [];
  const get = (i, j, k) => cellVert.get(i + cx * (j + cy * k));
  const quad = (a, b, c, d, flip) => {
    if (a === undefined || b === undefined || c === undefined || d === undefined) return;
    if (flip) index.push(a, c, b, a, d, c);
    else index.push(a, b, c, a, c, d);
  };
  for (let n = 0; n < cells.length; n += 4) {
    const i = cells[n], j = cells[n + 1], k = cells[n + 2], mask = cells[n + 3];
    const s0 = mask & 1;
    // edge along +x from corner 0
    if (j > 0 && k > 0 && s0 !== ((mask >> 1) & 1)) {
      quad(get(i, j - 1, k - 1), get(i, j, k - 1), get(i, j, k), get(i, j - 1, k), !s0);
    }
    // +y
    if (i > 0 && k > 0 && s0 !== ((mask >> 2) & 1)) {
      quad(get(i - 1, j, k - 1), get(i - 1, j, k), get(i, j, k), get(i, j, k - 1), !s0);
    }
    // +z
    if (i > 0 && j > 0 && s0 !== ((mask >> 4) & 1)) {
      quad(get(i - 1, j - 1, k), get(i, j - 1, k), get(i, j, k), get(i - 1, j, k), !s0);
    }
  }

  // snap vertices onto the true surface and take analytic normals
  const pos = new Float32Array(verts);
  const nrm = new Float32Array(pos.length);
  const g = [0, 0, 0];
  for (let v = 0; v < pos.length; v += 3) {
    let x = pos[v], y = pos[v + 1], z = pos[v + 2];
    for (let it = 0; it < 2; it++) {
      const d = sdf.eval(x, y, z);
      sdf.gradient(x, y, z, h * 0.35, g);
      const step = Math.max(-h * 0.6, Math.min(h * 0.6, d));
      x -= g[0] * step; y -= g[1] * step; z -= g[2] * step;
    }
    sdf.gradient(x, y, z, h * 0.6, g);
    pos[v] = x; pos[v + 1] = y; pos[v + 2] = z;
    nrm[v] = g[0]; nrm[v + 1] = g[1]; nrm[v + 2] = g[2];
  }

  return { position: pos, normal: nrm, index: new Uint32Array(index) };
}

// Ambient occlusion measured directly from the distance field.
export function sdfAO(sdf, p, n, reach = 0.06, extra = null) {
  let occ = 0, w = 1, total = 0;
  for (let i = 1; i <= 5; i++) {
    const t = (reach * i) / 5;
    let d = sdf.eval(p[0] + n[0] * t, p[1] + n[1] * t, p[2] + n[2] * t);
    if (extra) d = Math.min(d, extra(p[0] + n[0] * t, p[1] + n[1] * t, p[2] + n[2] * t));
    occ += w * Math.max(0, t - d) / t;
    total += w;
    w *= 0.75;
  }
  return Math.max(0, Math.min(1, 1 - (occ / total) * 1.15));
}

// Recompute smooth vertex normals from triangles (after displacement).
export function computeNormals(position, index, out) {
  const nrm = out || new Float32Array(position.length);
  nrm.fill(0);
  for (let t = 0; t < index.length; t += 3) {
    const a = index[t] * 3, b = index[t + 1] * 3, c = index[t + 2] * 3;
    const ux = position[b] - position[a], uy = position[b + 1] - position[a + 1], uz = position[b + 2] - position[a + 2];
    const vx = position[c] - position[a], vy = position[c + 1] - position[a + 1], vz = position[c + 2] - position[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    nrm[a] += nx; nrm[a + 1] += ny; nrm[a + 2] += nz;
    nrm[b] += nx; nrm[b + 1] += ny; nrm[b + 2] += nz;
    nrm[c] += nx; nrm[c + 1] += ny; nrm[c + 2] += nz;
  }
  for (let v = 0; v < nrm.length; v += 3) {
    const l = Math.hypot(nrm[v], nrm[v + 1], nrm[v + 2]) || 1;
    nrm[v] /= l; nrm[v + 1] /= l; nrm[v + 2] /= l;
  }
  return nrm;
}
