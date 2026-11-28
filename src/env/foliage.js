// Instanced leaves: geometry per species, wind, waxy highlights and the
// glow of sunlight passing through the blade.
import * as THREE from 'three';
import { NOISE, LIGHTING, BRDF } from '../render/glsl.js';
import { mulberry32 } from '../lib/noise.js';

// a blade running along +Y from the stalk, folded at the midrib and drooping
export function leafGeometry({ cols = 4, rows = 8, fold = 0.16, droop = 0.30, wave = 0.025, curlTip = 0.0 } = {}) {
  const pos = [], uv = [], idx = [];
  for (let j = 0; j <= rows; j++) {
    const v = j / rows;
    for (let i = 0; i <= cols; i++) {
      const u = i / cols;
      const x = u - 0.5;
      const a = droop * v * v * 1.6;
      const z = Math.abs(x) * fold - droop * v * v + wave * Math.sin(v * 11 + x * 4) * Math.abs(x) * 3 - curlTip * Math.pow(v, 5);
      pos.push(x, v * Math.cos(a * 0.45), z);
      uv.push(u, v);
    }
  }
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const a = j * (cols + 1) + i, b = a + 1, c = a + cols + 2, d = a + cols + 1;
      idx.push(a, b, c, a, c, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

const VERT = /* glsl */ `
attribute vec4 aTint;   // rgb multiplier, ambient visibility
attribute float aPhase;
uniform vec2 uTile;
uniform float uTime, uWind;
out vec2 vUv;
out vec2 vLocalUv;
out vec3 vWorld;
out vec3 vNormal;
out vec4 vTint;
void main(){
  vec3 p = position;
  mat4 M = modelMatrix * instanceMatrix;
  float k = uv.y * uv.y;
  float t = uTime;
  float gust = 0.5 + 0.5 * sin(t * 0.41 + instanceMatrix[3].x * 1.3 + instanceMatrix[3].z);
  p.z += (sin(t * 1.7 + aPhase) * 0.040 + sin(t * 4.1 + aPhase * 2.3) * 0.014) * k * (0.4 + gust) * uWind;
  p.x += sin(t * 1.1 + aPhase * 1.7) * 0.020 * k * gust * uWind;
  vec4 wp = M * vec4(p, 1.0);
  wp.xyz += vec3(sin(t * 0.8 + aPhase * 0.31), 0.35 * sin(t * 1.3 + aPhase), cos(t * 0.7 + aPhase * 0.53)) * 0.004 * gust * uWind;
  vWorld = wp.xyz;
  // inverse-transpose for the non-uniform leaf scale
  mat3 m3 = mat3(M);
  vec3 s2 = vec3(dot(m3[0], m3[0]), dot(m3[1], m3[1]), dot(m3[2], m3[2]));
  vNormal = normalize(m3 * (normal / s2));
  vLocalUv = uv;
  vUv = (uv + uTile) * 0.5;
  vTint = aTint;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const FRAG = /* glsl */ `
uniform sampler2D uAlbedo, uNormalMap;
in vec2 vUv;
in vec2 vLocalUv;
in vec3 vWorld;
in vec3 vNormal;
in vec4 vTint;
${NOISE}
${LIGHTING}
${BRDF}

mat3 cotangentFrame(vec3 N, vec3 p, vec2 uv){
  vec3 dp1 = dFdx(p), dp2 = dFdy(p);
  vec2 du1 = dFdx(uv), du2 = dFdy(uv);
  vec3 dp2p = cross(dp2, N), dp1p = cross(N, dp1);
  vec3 T = dp2p * du1.x + dp1p * du2.x;
  vec3 B = dp2p * du1.y + dp1p * du2.y;
  float inv = inversesqrt(max(max(dot(T, T), dot(B, B)), 1e-20));
  return mat3(T * inv, B * inv, N);
}

void main(){
  vec4 tex = texture(uAlbedo, vUv);
  vec2 texel = vUv * 2048.0;
  float mip = max(0.0, 0.5 * log2(max(dot(dFdx(texel), dFdx(texel)), dot(dFdy(texel), dFdy(texel)))));
  float alpha = tex.a * (1.0 + mip * 0.22);
  if (alpha < 0.30) discard;
  alpha = clamp((alpha - 0.5) / max(fwidth(alpha), 0.05) + 0.5, 0.0, 1.0);

  vec3 V = normalize(cameraPosition - vWorld);
  vec3 N = normalize(vNormal);
  bool under = !gl_FrontFacing;
  if (under) N = -N;
  vec4 nm = texture(uNormalMap, vUv);
  vec3 tn = nm.xyz * 2.0 - 1.0;
  if (under) tn.xy *= -1.0;
  vec3 Nb = normalize(cotangentFrame(N, -V * length(cameraPosition - vWorld), vUv) * tn);
  float thick = nm.a;

  vec3 albedo = tex.rgb * vTint.rgb;
  if (under) albedo = mix(albedo, vec3(dot(albedo, vec3(0.33))), 0.25) * 1.18 + vec3(0.006, 0.010, 0.004);

  float ang = hash12(gl_FragCoord.xy) * 6.2831;
  vec3 col = vec3(0.0);
  for (int i = 0; i < 2; i++){
    vec3 L = i == 0 ? uKeyDir : uRimDir;
    vec3 Lc = i == 0 ? uKeyColor : uRimColor;
    float vis = i == 0 ? shadowTaps(uShadowKey, uShadowKeyMat, vWorld + N * 0.01, 3.5, 0.0016, ang, 2)
                       : shadowTaps(uShadowRim, uShadowRimMat, vWorld - N * 0.01, 3.5, 0.0016, ang, 2);
    vis *= canopyDapple(vWorld, L);
    float ndl = dot(Nb, L);
    col += albedo * Lc * max(ndl, 0.0) * vis * 0.30;
    // transmitted light comes out saturated yellow-green, veins stay darker
    float back = max(-dot(N, L), 0.0);
    float fwd = 0.55 + 1.6 * pow(max(dot(-V, L), 0.0), 4.0);
    col += albedo * vec3(1.55, 1.85, 0.42) * Lc * back * fwd * vis * 0.30 * (1.25 - thick * 0.85);
    col += Lc * ggxSpec(Nb, V, L, under ? 0.62 : 0.34, 0.042) * vis * 0.55;
  }
  float ao = vTint.a * mix(0.55, 1.0, smoothstep(0.0, 0.4, vLocalUv.y));
  col += albedo * ambientLight(Nb) * ao;
  // light sifting through from the sky above
  col += albedo * vec3(1.2, 1.5, 0.5) * uSkyColor * max(-Nb.y, 0.0) * 0.20 * ao;
  float fres = 0.04 + 0.96 * pow(1.0 - max(dot(Nb, V), 0.0), 5.0);
  col += ambientLight(reflect(-V, Nb)) * fres * (under ? 0.2 : 0.55) * ao;

  col = applyFog(col, vWorld, cameraPosition);
  gl_FragColor = vec4(col, alpha);
}
`;

export class LeafBank {
  constructor(lights, shared, atlas) {
    this.lights = lights;
    this.shared = shared;
    this.atlas = atlas;
    this.lists = new Map();
    this.species = {
      broad: { tile: [0, 0], geo: leafGeometry({ fold: 0.15, droop: 0.28 }), width: 0.62 },
      small: { tile: [1, 0], geo: leafGeometry({ cols: 2, rows: 5, fold: 0.22, droop: 0.20 }), width: 0.58 },
      heart: { tile: [0, 1], geo: leafGeometry({ cols: 6, rows: 9, fold: 0.20, droop: 0.34, wave: 0.045 }), width: 0.86 },
      frond: { tile: [1, 1], geo: leafGeometry({ cols: 2, rows: 14, fold: 0.07, droop: 0.55, curlTip: 0.06 }), width: 0.42 },
    };
    this.rnd = mulberry32(99);
  }

  // pos: stalk position, dir: direction of the blade, face: approximate upper-surface normal
  add(kind, pos, dir, face, length, tint = [1, 1, 1], ao = 1, widthScale = 1, group = 'main') {
    const y = new THREE.Vector3().copy(dir).normalize();
    const z = new THREE.Vector3().copy(face);
    z.addScaledVector(y, -z.dot(y));
    if (z.lengthSq() < 1e-6) z.set(0, 0, 1).addScaledVector(y, -y.z);
    z.normalize();
    const x = new THREE.Vector3().crossVectors(y, z);
    const w = length * this.species[kind].width * widthScale;
    const m = new THREE.Matrix4().makeBasis(x.multiplyScalar(w), y.multiplyScalar(length), z.multiplyScalar(length));
    m.setPosition(pos);
    const key = `${kind}|${group}`;
    if (!this.lists.has(key)) this.lists.set(key, []);
    this.lists.get(key).push({ m, tint: [...tint, ao], phase: this.rnd() * 6.283 });
  }

  material(kind, wind = 1) {
    const m = new THREE.ShaderMaterial({
      uniforms: {
        ...this.lights, uAlbedo: { value: this.atlas.albedo }, uNormalMap: { value: this.atlas.normal },
        uTile: { value: new THREE.Vector2(...this.species[kind].tile) }, uWind: this.shared.uWind,
      },
      vertexShader: VERT, fragmentShader: FRAG, side: THREE.DoubleSide,
    });
    m.alphaToCoverage = true;
    return m;
  }

  build(parent) {
    const meshes = [];
    for (const [key, list] of this.lists) {
      const [kind] = key.split('|');
      const geo = this.species[kind].geo.clone();
      const tint = new Float32Array(list.length * 4), phase = new Float32Array(list.length);
      list.forEach((l, i) => { tint.set(l.tint, i * 4); phase[i] = l.phase; });
      geo.setAttribute('aTint', new THREE.InstancedBufferAttribute(tint, 4));
      geo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phase, 1));
      const mesh = new THREE.InstancedMesh(geo, this.material(kind), list.length);
      list.forEach((l, i) => mesh.setMatrixAt(i, l.m));
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
      parent.add(mesh);
      meshes.push(mesh);
    }
    this.lists.clear();
    return meshes;
  }
}
