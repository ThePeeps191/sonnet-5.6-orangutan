// Assembles the animal: skin meshes, eyes, lids (and later the coat), plus rig.
import * as THREE from 'three';
import { buildHeadSDF, headFolds, paintHead, EYE } from './head.js';
import { buildBodySDF, buildHandSDF, handBounds, handFolds, paintHand, paintBody, HANDS, HEAD_ORIGIN } from './body.js';
import { buildSkin, jawWeight } from './surface.js';
import { buildLidGeometry } from './lids.js';
import { makeSkinDetail } from './detailTexture.js';
import { makeSkinMaterial, makeEyeGeometry, makeEyeMaterial } from './materials.js';
import { groomOrangutan } from './groom.js';
import { makeFurMaterial } from './furMaterial.js';
import { HERO_BRANCH, UPPER_BRANCH, branchCapsules, capsulesDistance } from '../layout.js';
import { smooth } from '../lib/noise.js';

export async function buildOrangutan(lights, step, density = 1) {
  const shared = {
    uJaw: { value: 0 }, uBlink: { value: 0 }, uBreath: { value: 0 },
    uWind: { value: 1 }, uResolution: { value: new THREE.Vector2(1920, 1080) }, uFrame: { value: 0 }, uDither: { value: 0.46 },
  };
  const group = new THREE.Group();
  const head = new THREE.Group();
  head.position.fromArray(HEAD_ORIGIN);
  group.add(head);

  await step('Sculpting the head', 0.04);
  const headSDF = buildHeadSDF();
  const bodySDF = buildBodySDF();
  const handSDFs = Object.fromEntries(Object.entries(HANDS).map(([k, h]) => [k, buildHandSDF(h)]));

  const branchCaps = [...branchCapsules(HERO_BRANCH, 48), ...branchCapsules(UPPER_BRANCH, 48)];
  const branchD = (x, y, z) => capsulesDistance(branchCaps, x, y, z);
  const O = HEAD_ORIGIN;
  const headInBody = (x, y, z) => headSDF.eval(x - O[0], y - O[1], z - O[2]);
  const bodyInHead = (x, y, z) => bodySDF.eval(x + O[0], y + O[1], z + O[2]);

  await step('Detailing skin micro-structure', 0.10);
  const detail = makeSkinDetail(96);

  await step('Pressing wrinkles into the face', 0.18);
  const headGeo = buildSkin({
    sdf: headSDF,
    bounds: { min: [-0.205, -0.29, -0.15], max: [0.205, 0.175, 0.172] },
    voxel: 0.00172,
    fold: (p, n) => headFolds(p[0], p[1], p[2], n[2]),
    paint: (p, n, c) => paintHead(p[0], p[1], p[2], n[0], n[1], n[2], c),
    aoField: { eval: (x, y, z) => Math.min(headSDF.eval(x, y, z), y < -0.1 ? bodyInHead(x, y, z) : 1) },
    anim: (p) => [jawWeight(p), smooth(-0.13, -0.2, p[1]) * smooth(0.0, 0.08, p[2]) * 0.55],
    aoReach: 0.045,
    opaque: () => true, // the head is thick tissue everywhere: no backlit glow
  });
  const headMat = makeSkinMaterial(lights.uniforms, shared, detail);
  const headMesh = new THREE.Mesh(headGeo, headMat.material);
  head.add(headMesh);
  lights.addCaster(headMesh, headMat.depth);

  await step('Sculpting torso and limbs', 0.34);
  const bodyGeo = buildSkin({
    sdf: bodySDF,
    bounds: { min: [-0.74, -0.06, -0.25], max: [0.60, 1.15, 0.37] },
    voxel: 0.0062,
    paint: (p) => paintBody(p),
    aoField: { eval: (x, y, z) => Math.min(bodySDF.eval(x, y, z), headInBody(x, y, z), branchD(x, y, z)) },
    anim: (p, n) => [0, smooth(0.22, 0.38, p[1]) * smooth(0.70, 0.52, p[1]) * smooth(0.26, 0.10, Math.abs(p[0])) * smooth(-0.1, 0.5, n[2])],
    aoReach: 0.09,
  });
  const skinMat = makeSkinMaterial(lights.uniforms, shared, detail);
  const bodyMesh = new THREE.Mesh(bodyGeo, skinMat.material);
  group.add(bodyMesh);
  lights.addCaster(bodyMesh, skinMat.depth);

  await step('Sculpting hands and feet', 0.42);
  const handGeos = {};
  for (const [name, h] of Object.entries(HANDS)) {
    const s = handSDFs[name];
    const geo = buildSkin({
      sdf: s,
      bounds: handBounds(h),
      voxel: 0.00215,
      fold: (p) => handFolds(h, p),
      paint: (p, n, c) => paintHand(h, p, n, c),
      aoField: { eval: (x, y, z) => Math.min(s.eval(x, y, z), branchD(x, y, z)) },
      aoReach: 0.03,
    });
    handGeos[name] = geo;
    const mesh = new THREE.Mesh(geo, skinMat.material);
    group.add(mesh);
    lights.addCaster(mesh, skinMat.depth);
  }

  // eyes
  const eyeGeo = makeEyeGeometry();
  const eyes = [];
  const lidMat = makeSkinMaterial(lights.uniforms, shared, detail, { lid: true });
  for (const side of [-1, 1]) {
    const socket = new THREE.Group();
    socket.position.set(EYE.x * side, EYE.y, EYE.z);
    socket.rotation.y = EYE.yaw * side;
    const mat = makeEyeMaterial(lights.uniforms, shared, side);
    const eye = new THREE.Mesh(eyeGeo, mat);
    socket.add(eye);
    const lids = new THREE.Mesh(buildLidGeometry(side, headSDF), lidMat.material);
    lids.frustumCulled = false;
    socket.add(lids);
    head.add(socket);
    lights.addCaster(lids, lidMat.depth);
    eyes.push({ socket, eye, mat, side });
  }

  const fields = {
    headSDF, bodySDF, handSDFs, branchD, headInBody, bodyInHead,
    hands: HANDS,
    handBounds: Object.fromEntries(Object.entries(HANDS).map(([k, h]) => [k, handBounds(h)])),
  };
  const ape = {
    group, head, eyes, shared, fields,
    geometry: { head: headGeo, body: bodyGeo, hands: handGeos },
  };

  const coat = await groomOrangutan(ape, lights, step, density);
  const furMat = makeFurMaterial(lights.uniforms, shared);
  const bodyFur = new THREE.Mesh(coat.body, furMat);
  const headFur = new THREE.Mesh(coat.head, furMat);
  bodyFur.frustumCulled = false;
  headFur.frustumCulled = false;
  group.add(bodyFur);
  head.add(headFur);
  ape.fur = { body: bodyFur, head: headFur, material: furMat, count: coat.count };
  group.traverse((o) => { if (o.isMesh) o.renderOrder = -3; });
  bodyFur.renderOrder = headFur.renderOrder = -2;
  return ape;
}
