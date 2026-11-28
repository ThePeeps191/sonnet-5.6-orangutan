// Turns a sculpt into a render-ready skin mesh: polygonize, press the folds in,
// then bake pigment, occlusion and thickness onto the vertices.
import * as THREE from 'three';
import { polygonize, computeNormals, sdfAO } from '../lib/sdf.js';
import { smooth, clamp } from '../lib/noise.js';

export function buildSkin({ sdf, bounds, voxel, fold, paint, aoField, anim, opaque, aoReach = 0.05 }) {
  const m = polygonize(sdf, bounds, voxel);
  const count = m.position.length / 3;
  const crease = new Float32Array(count);

  if (fold) {
    const base = m.position.slice();
    for (let v = 0; v < count; v++) {
      const i = v * 3;
      const r = fold([base[i], base[i + 1], base[i + 2]], [m.normal[i], m.normal[i + 1], m.normal[i + 2]]);
      m.position[i] += m.normal[i] * r.disp;
      m.position[i + 1] += m.normal[i + 1] * r.disp;
      m.position[i + 2] += m.normal[i + 2] * r.disp;
      crease[v] = r.crease;
    }
  }
  const normal = fold ? computeNormals(m.position, m.index) : m.normal;

  const color = new Float32Array(count * 3);
  const skin = new Float32Array(count * 4);   // ao, thickness, gloss, wrinkle
  const anims = new Float32Array(count * 2);  // jaw, breathe
  for (let v = 0; v < count; v++) {
    const i = v * 3;
    const p = [m.position[i], m.position[i + 1], m.position[i + 2]];
    const n = [normal[i], normal[i + 1], normal[i + 2]];
    const bn = [m.normal[i], m.normal[i + 1], m.normal[i + 2]];
    const c = paint(p, n, crease[v]);
    color[i] = c.col[0]; color[i + 1] = c.col[1]; color[i + 2] = c.col[2];
    let ao = sdfAO(aoField || sdf, p, bn, aoReach);
    // micro occlusion from the pressed folds
    ao *= 1 - 0.38 * crease[v];
    const inner = sdf.eval(p[0] - bn[0] * 0.022, p[1] - bn[1] * 0.022, p[2] - bn[2] * 0.022);
    let thick = clamp(-inner / 0.018);
    if (opaque && opaque(p)) thick = 1;
    skin[v * 4] = ao;
    skin[v * 4 + 1] = thick;
    skin[v * 4 + 2] = c.gloss;
    skin[v * 4 + 3] = c.wrinkle;
    if (anim) {
      const a = anim(p, n);
      anims[v * 2] = a[0]; anims[v * 2 + 1] = a[1];
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(m.position, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  g.setAttribute('aColor', new THREE.BufferAttribute(color, 3));
  g.setAttribute('aSkin', new THREE.BufferAttribute(skin, 4));
  g.setAttribute('aAnim', new THREE.BufferAttribute(anims, 2));
  g.setIndex(new THREE.BufferAttribute(m.index, 1));
  g.computeBoundingSphere();
  return g;
}

export const jawWeight = (p) =>
  smooth(-0.0915, -0.101, p[1]) * smooth(0.035, 0.085, p[2]) * smooth(0.068, 0.035, Math.abs(p[0])) * smooth(-0.185, -0.135, p[1]);
