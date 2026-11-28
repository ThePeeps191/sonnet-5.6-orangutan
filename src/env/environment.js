import * as THREE from 'three';
import { makeLeafAtlas } from './leafTextures.js';
import { bakeBackdrop } from './backdrop.js';
import { buildHabitat } from './habitat.js';
import { buildLife } from './life.js';
import { HEAD_ORIGIN } from '../orangutan/body.js';

export async function buildEnvironment(renderer, lights, shared, ape, step) {
  const group = new THREE.Group();

  await step('Painting leaves', 0.91);
  const atlas = makeLeafAtlas();

  await step('Growing the forest', 0.94);
  const f = ape.fields;
  const O = HEAD_ORIGIN;
  const handList = Object.entries(f.hands).map(([k]) => ({ sdf: f.handSDFs[k], b: f.handBounds[k] }));
  const apeDistance = (x, y, z) => {
    let d = Math.min(f.bodySDF.eval(x, y, z), f.headSDF.eval(x - O[0], y - O[1], z - O[2]));
    for (const h of handList) {
      const b = h.b;
      if (x > b.min[0] && x < b.max[0] && y > b.min[1] && y < b.max[1] && z > b.min[2] && z < b.max[2]) d = Math.min(d, h.sdf.eval(x, y, z));
    }
    return d;
  };
  const habitat = buildHabitat(lights, shared, atlas, apeDistance);
  group.add(habitat.group);

  await step('Letting the light in', 0.97);
  const backdrop = bakeBackdrop(renderer, lights, atlas);
  group.add(backdrop.dome);

  const life = buildLife(lights.uniforms, shared, atlas);
  group.add(life.group);

  return {
    group, overlay: life.overlay, moteUniforms: life.moteUniforms,
    update: (t) => life.update(t),
  };
}
