// The deep forest. Tens of thousands of real leaves and dozens of trunks are
// rendered once into an HDR cubemap, hazed by distance, with openings to a
// bright sky. Seen through the lens blur it behaves like a real far canopy.
import * as THREE from 'three';
import { NOISE, TEXNOISE, LIGHTING } from '../render/glsl.js';
import { leafGeometry } from './foliage.js';
import { mulberry32, fbm, smooth } from '../lib/noise.js';

const SKY_FRAG = /* glsl */ `
in vec3 vDir;
${NOISE}
${LIGHTING}
void main(){
  vec3 d = normalize(vDir);
  float y = d.y;
  vec3 haze = fogTint(d);
  vec3 c = mix(vec3(0.006, 0.011, 0.004), haze * 0.78, smoothstep(-0.55, 0.02, y));
  // far wall of foliage: ragged clumps in three octaves of size
  float n1 = fbm3(d * 5.0 + 2.0), n2 = fbm3(d * 13.0 + 9.0), n3 = vnoise(d * 46.0);
  float clump = n1 * 0.55 + n2 * 0.33 + n3 * 0.12;
  vec3 dark = vec3(0.018, 0.036, 0.012), lit = vec3(0.135, 0.205, 0.050);
  vec3 wall = mix(dark, lit, smoothstep(0.44, 0.66, n2 + (n3 - 0.5) * 0.4));
  wall = mix(wall, haze, 0.42);
  c = mix(c, wall, smoothstep(0.42, 0.52, clump) * smoothstep(-0.45, -0.05, y));
  // sky shows through wherever the canopy thins
  float open = smoothstep(0.02, 0.55, y);
  float gap = smoothstep(0.50, 0.38, clump - open * 0.13) * open;
  vec3 sky = mix(vec3(0.62, 0.84, 0.60), vec3(1.35, 1.75, 2.05), smoothstep(0.2, 0.9, y));
  c = mix(c, sky, gap);
  // pinholes of daylight scattered through the leaves
  float pin = smoothstep(0.80, 0.86, vnoise(d * 58.0 + 3.0)) * smoothstep(0.52, 0.68, fbm3(d * 6.5 + 17.0));
  c += vec3(0.85, 1.15, 0.62) * pin * smoothstep(-0.22, 0.1, y);
  // low openings where distant clearings glow through the haze
  float glow = smoothstep(0.66, 0.80, fbm3(d * 9.0 + 41.0)) * smoothstep(-0.18, 0.12, y) * smoothstep(0.6, 0.2, y);
  c += vec3(0.34, 0.44, 0.20) * glow;
  float sun = max(dot(d, uRimDir), 0.0);
  c += vec3(1.6, 1.12, 0.52) * pow(sun, 14.0) * (0.35 + gap * 1.3);
  gl_FragColor = vec4(c, 1.0);
}
`;
const DIR_VERT = /* glsl */ `
out vec3 vDir;
void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;

const FAR_LEAF_VERT = /* glsl */ `
attribute vec4 aTint;
uniform vec2 uTile;
out vec2 vUv;
out vec3 vWorld;
out vec3 vNormal;
out vec4 vTint;
void main(){
  mat4 M = modelMatrix * instanceMatrix;
  vec4 wp = M * vec4(position, 1.0);
  vWorld = wp.xyz;
  vNormal = normalize(mat3(M) * normal);
  vUv = (uv + uTile) * 0.5;
  vTint = aTint;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
const FAR_LEAF_FRAG = /* glsl */ `
uniform sampler2D uAlbedo;
in vec2 vUv;
in vec3 vWorld;
in vec3 vNormal;
in vec4 vTint;
${NOISE}
${LIGHTING}
void main(){
  vec4 tex = texture(uAlbedo, vUv, -0.4);
  if (tex.a < 0.36) discard;
  vec3 N = normalize(vNormal);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(cameraPosition - vWorld);
  vec3 a = tex.rgb * vTint.rgb;
  float sunlit = vTint.a;
  vec3 col = a * ambientLight(N) * (0.55 + 0.35 * sunlit);
  col += a * uKeyColor * max(dot(N, uKeyDir), 0.0) * 0.28 * sunlit;
  col += a * vec3(1.5, 1.85, 0.40) * uRimColor * max(-dot(N, uRimDir), 0.0) * 0.20 * sunlit;
  col += a * uRimColor * max(dot(N, uRimDir), 0.0) * 0.14 * sunlit;
  // a few leaves caught full in the sun
  float spark = step(0.86, sunlit) * step(0.80, hash13(floor(vWorld * 2.3)));
  col += (a * vec3(6.0, 7.4, 1.7) + vec3(0.035, 0.055, 0.008)) * spark;
  float dist = length(vWorld - cameraPosition);
  float f = 1.0 - exp(-max(dist - 4.5, 0.0) * 0.074);
  vec3 dir = (vWorld - cameraPosition) / dist;
  col = mix(col, fogTint(dir) * 0.86, f);
  gl_FragColor = vec4(col, 1.0);
}
`;

const FAR_TRUNK_FRAG = /* glsl */ `
in vec3 vWorld;
in vec3 vNormal;
${NOISE}
${LIGHTING}
void main(){
  vec3 N = normalize(vNormal);
  float n = fbm3(vWorld * vec3(7.0, 1.4, 7.0));
  vec3 a = mix(vec3(0.030, 0.022, 0.014), vec3(0.150, 0.125, 0.085), smoothstep(0.35, 0.7, n));
  a = mix(a, vec3(0.040, 0.075, 0.012), smoothstep(0.52, 0.64, fbm3(vWorld * 2.3 + 5.0)));
  vec3 col = a * (ambientLight(N) * 0.9 + uKeyColor * max(dot(N, uKeyDir), 0.0) * 0.2 * smoothstep(0.4, 0.7, vnoise(vWorld * 1.3)));
  col += a * uRimColor * pow(max(dot(N, uRimDir), 0.0), 2.0) * 0.18;
  float dist = length(vWorld - cameraPosition);
  float f = 1.0 - exp(-max(dist - 4.5, 0.0) * 0.074);
  col = mix(col, fogTint((vWorld - cameraPosition) / dist) * 0.86, f);
  gl_FragColor = vec4(col, 1.0);
}
`;
const TRUNK_VERT = /* glsl */ `
out vec3 vWorld;
out vec3 vNormal;
void main(){
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  vNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

export function bakeBackdrop(renderer, lights, atlas, size = 1280) {
  const rnd = mulberry32(7771);
  const scene = new THREE.Scene();
  const center = lights.uniforms.uHeroCenter.value.clone();

  const sky = new THREE.Mesh(new THREE.SphereGeometry(70, 64, 48), new THREE.ShaderMaterial({
    uniforms: { ...lights.uniforms }, vertexShader: DIR_VERT, fragmentShader: SKY_FRAG, side: THREE.BackSide, depthWrite: false,
  }));
  sky.position.copy(center);
  sky.renderOrder = -1;
  scene.add(sky);

  const kinds = [
    { tile: [0, 0], geo: leafGeometry({ cols: 2, rows: 4 }), w: 0.62, list: [] },
    { tile: [1, 0], geo: leafGeometry({ cols: 2, rows: 3 }), w: 0.58, list: [] },
    { tile: [0, 1], geo: leafGeometry({ cols: 2, rows: 4, droop: 0.3 }), w: 0.86, list: [] },
    { tile: [1, 1], geo: leafGeometry({ cols: 2, rows: 6, droop: 0.5 }), w: 0.42, list: [] },
  ];
  const q = new THREE.Quaternion(), m = new THREE.Matrix4(), dir = new THREE.Vector3(), pos = new THREE.Vector3();
  const Y = new THREE.Vector3(0, 1, 0), s = new THREE.Vector3();

  const cluster = (cx, cy, cz, rad, kind, n, leaf, tint, sun) => {
    const k = kinds[kind];
    for (let i = 0; i < n; i++) {
      let x, y, z;
      do { x = rnd() * 2 - 1; y = rnd() * 2 - 1; z = rnd() * 2 - 1; } while (x * x + y * y + z * z > 1);
      pos.set(cx + x * rad, cy + y * rad * 0.62, cz + z * rad);
      dir.set(x + (rnd() - 0.5), -0.35 + (rnd() - 0.5) * 1.1, z + (rnd() - 0.5)).normalize();
      if (kind === 3) dir.y = 0.25 + rnd() * 0.5, dir.normalize();
      q.setFromUnitVectors(Y, dir);
      q.multiply(new THREE.Quaternion().setFromAxisAngle(Y, rnd() * 6.283));
      const L = leaf * (0.65 + rnd() * 0.7);
      s.set(L * k.w, L, L);
      m.compose(pos, q, s);
      const b = (0.72 + rnd() * 0.56) * (0.8 + 0.35 * (y * 0.5 + 0.5));
      k.list.push({ m: m.clone(), tint: [tint[0] * b, tint[1] * b, tint[2] * b, sun * (0.35 + 0.65 * (y * 0.5 + 0.5))] });
    }
  };

  // canopy shell around the hero
  const TINTS = [[0.9, 1.0, 0.9], [1.2, 1.15, 0.75], [0.65, 0.85, 0.85], [1.0, 1.1, 0.65], [0.8, 0.95, 1.0], [1.45, 1.2, 0.55]];
  for (let i = 0; i < 2300; i++) {
    const az = rnd() * Math.PI * 2;
    const u = rnd();
    const elev = u < 0.62 ? (rnd() - 0.5) * 0.85 : u < 0.80 ? -0.35 - rnd() * 0.85 : 0.35 + rnd() * 1.1;
    const dist = 6.5 + Math.pow(rnd(), 0.8) * 17;
    const x = Math.cos(elev) * Math.sin(az) * dist, y = Math.sin(elev) * dist, z = Math.cos(elev) * Math.cos(az) * dist;
    // leave ragged openings overhead for the sky to burn through
    if (elev > 0.16 && fbm(x * 0.19, y * 0.19, z * 0.19, 3) > 0.14 - (elev - 0.16) * 0.14) continue;
    const sunny = smooth(-0.05, 0.38, fbm(x * 0.27 + 9, y * 0.27, z * 0.27, 3));
    const kind = rnd() < 0.48 ? 0 : rnd() < 0.66 ? 1 : rnd() < 0.5 ? 2 : 3;
    const leaf = (kind === 1 ? 0.17 : kind === 2 ? 0.40 : kind === 3 ? 0.58 : 0.29);
    cluster(center.x + x, center.y + y, center.z + z, 0.38 + rnd() * 0.9, kind, 22 + Math.floor(rnd() * 34), leaf,
      TINTS[Math.floor(rnd() * TINTS.length)], sunny);
  }

  for (const k of kinds) {
    const g = k.geo;
    const tint = new Float32Array(k.list.length * 4);
    k.list.forEach((l, i) => tint.set(l.tint, i * 4));
    g.setAttribute('aTint', new THREE.InstancedBufferAttribute(tint, 4));
    const mat = new THREE.ShaderMaterial({
      uniforms: { ...lights.uniforms, uAlbedo: { value: atlas.albedo }, uTile: { value: new THREE.Vector2(...k.tile) } },
      vertexShader: FAR_LEAF_VERT, fragmentShader: FAR_LEAF_FRAG, side: THREE.DoubleSide,
    });
    const mesh = new THREE.InstancedMesh(g, mat, k.list.length);
    k.list.forEach((l, i) => mesh.setMatrixAt(i, l.m));
    mesh.frustumCulled = false;
    scene.add(mesh);
  }

  // buttressed boles and hanging lianas receding into the haze
  const trunkMat = new THREE.ShaderMaterial({ uniforms: { ...lights.uniforms }, vertexShader: TRUNK_VERT, fragmentShader: FAR_TRUNK_FRAG });
  for (let i = 0; i < 46; i++) {
    const az = rnd() * Math.PI * 2, dist = 7 + rnd() * 15;
    const r = i < 30 ? 0.07 + rnd() * rnd() * 0.42 : 0.012 + rnd() * 0.035;
    const x = center.x + Math.sin(az) * dist, z = center.z + Math.cos(az) * dist;
    const pts = [];
    for (let k = 0; k <= 6; k++) pts.push(new THREE.Vector3(x + (rnd() - 0.5) * (i < 30 ? 0.35 : 1.1), -14 + k * 5.2, z + (rnd() - 0.5) * 0.5));
    scene.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 60, r, 12), trunkMat));
  }

  const target = new THREE.WebGLCubeRenderTarget(size, {
    type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter,
  });
  const cube = new THREE.CubeCamera(0.2, 120, target);
  cube.position.copy(center);
  scene.add(cube);
  cube.update(renderer, scene);

  scene.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose?.(); });

  const dome = new THREE.Mesh(new THREE.SphereGeometry(40, 48, 32), new THREE.ShaderMaterial({
    uniforms: { uCube: { value: target.texture }, uTime: lights.uniforms.uTime, uIntensity: { value: 1.0 }, uNoise3: lights.uniforms.uNoise3 },
    vertexShader: DIR_VERT,
    fragmentShader: /* glsl */ `
      uniform samplerCube uCube;
      uniform float uTime, uIntensity;
      in vec3 vDir;
      ${TEXNOISE}
      void main(){
        vec3 d = normalize(vDir);
        // the faintest stir of distant leaves
        float w = tnoise(d * 23.0 + vec3(0.0, uTime * 0.21, uTime * 0.13)) - 0.5;
        vec3 jit = vec3(w, tnoise(d * 23.0 + 7.0 + uTime * 0.17) - 0.5, -w) * 0.0022;
        vec3 s = d + jit;
        vec3 c = textureLod(uCube, vec3(s.x, s.y, s.z), 0.8).rgb;
        c *= 1.0 + w * 0.10;
        gl_FragColor = vec4(c * uIntensity, 1.0);
      }`,
    side: THREE.BackSide,
  }));
  dome.position.copy(center);
  dome.frustumCulled = false;
  dome.renderOrder = 20;
  return { dome, target };
}
