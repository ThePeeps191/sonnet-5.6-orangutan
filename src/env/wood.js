// Branches, trunk and lianas: displaced tubes with a procedural bark / lichen /
// moss material, plus thousands of tiny moss sprigs to break up silhouettes.
import * as THREE from 'three';
import { NOISE, TEXNOISE, LIGHTING, BRDF, BUMP } from '../render/glsl.js';
import { snoise, fbm, smooth, clamp, mulberry32 } from '../lib/noise.js';

export function buildTube({ curve, radius, segments = 200, sides = 64, rough = 1, ridge = 26, moss = 1, seed = 0, ao = null, cap = true }) {
  const C = [], T = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    C.push(new THREE.Vector3(...curve(t)));
  }
  for (let i = 0; i <= segments; i++) {
    T.push(C[Math.min(segments, i + 1)].clone().sub(C[Math.max(0, i - 1)]).normalize());
  }
  // parallel-transported frame
  const N = [], B = [];
  let n = new THREE.Vector3(0, 0, 1);
  if (Math.abs(T[0].dot(n)) > 0.9) n.set(1, 0, 0);
  for (let i = 0; i <= segments; i++) {
    n = n.clone().addScaledVector(T[i], -n.dot(T[i])).normalize();
    N.push(n);
    B.push(new THREE.Vector3().crossVectors(T[i], n));
  }
  const pos = new Float32Array((segments + 1) * (sides + 1) * 3);
  const bark = new Float32Array((segments + 1) * (sides + 1) * 4);
  let s = 0;
  const p = new THREE.Vector3(), dir = new THREE.Vector3();
  let v = 0;
  for (let i = 0; i <= segments; i++) {
    if (i > 0) s += C[i].distanceTo(C[i - 1]);
    const t = i / segments;
    const r0 = radius(t);
    for (let j = 0; j <= sides; j++) {
      const a = (j % sides) / sides * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      dir.copy(N[i]).multiplyScalar(ca).addScaledVector(B[i], sa);
      const bx = ca * r0, by = sa * r0;
      // long fissured plates, swellings and the odd knot
      const warp = snoise(bx * 9 + seed, by * 9, s * 3) * 0.5;
      const f = 1 - Math.abs(snoise(bx * ridge + warp, by * ridge + seed, s * ridge * 0.22));
      let disp = (Math.pow(f, 3) * 0.055 - 0.028) * rough;
      disp += fbm(bx * 7 + seed, by * 7, s * 5.2, 3) * 0.13 * rough;
      disp += Math.pow(Math.max(0, snoise(bx * 5 + 3, by * 5, s * 3.4 + seed) - 0.55), 2) * 0.9 * rough;
      disp += fbm(bx * 40, by * 40, s * 22 + seed, 2) * 0.025 * rough;
      const r = r0 * (1 + disp * Math.min(1, 0.07 / r0 + 0.45));
      p.copy(C[i]).addScaledVector(dir, r);
      pos[v * 3] = p.x; pos[v * 3 + 1] = p.y; pos[v * 3 + 2] = p.z;
      bark[v * 4] = bx; bark[v * 4 + 1] = by; bark[v * 4 + 2] = s;
      bark[v * 4 + 3] = ao ? ao(p.x, p.y, p.z) : 1;
      v++;
    }
  }
  const idx = [];
  for (let i = 0; i < segments; i++) {
    for (let j = 0; j < sides; j++) {
      const a = i * (sides + 1) + j, b = a + sides + 1;
      idx.push(a, a + 1, b + 1, a, b + 1, b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  // weld the seam normals
  const nr = g.attributes.normal;
  for (let i = 0; i <= segments; i++) {
    const a = i * (sides + 1), b = a + sides;
    const x = nr.getX(a) + nr.getX(b), y = nr.getY(a) + nr.getY(b), z = nr.getZ(a) + nr.getZ(b);
    const l = Math.hypot(x, y, z) || 1;
    nr.setXYZ(a, x / l, y / l, z / l); nr.setXYZ(b, x / l, y / l, z / l);
  }
  const mossAttr = new Float32Array(v);
  for (let k = 0; k < v; k++) {
    const x = pos[k * 3], y = pos[k * 3 + 1], z = pos[k * 3 + 2];
    const up = nr.getY(k);
    const patch = fbm(x * 4.2 + seed, y * 4.2, z * 4.2, 4);
    mossAttr[k] = clamp((up * 0.55 + patch * 1.35 - 0.02) * moss);
  }
  g.setAttribute('aBark', new THREE.BufferAttribute(bark, 4));
  g.setAttribute('aMoss', new THREE.BufferAttribute(mossAttr, 1));
  g.computeBoundingSphere();
  return g;
}

const VERT = /* glsl */ `
attribute vec4 aBark;
attribute float aMoss;
out vec4 vBark;
out float vMoss;
out vec3 vWorld;
out vec3 vNormal;
void main(){
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  vNormal = normalize(mat3(modelMatrix) * normal);
  vBark = aBark;
  vMoss = aMoss;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const FRAG = /* glsl */ `
uniform vec3 uTone;
uniform float uMossAmt;
in vec4 vBark;
in float vMoss;
in vec3 vWorld;
in vec3 vNormal;
${NOISE}
${TEXNOISE}
${LIGHTING}
${BRDF}
${BUMP}

float ridged(vec3 p){ return 1.0 - abs(tnoise(p) * 2.0 - 1.0); }

void main(){
  vec3 q = vBark.xyz;
  vec3 N = normalize(vNormal);
  vec3 V = normalize(cameraPosition - vWorld);
  float px = length(fwidth(q));
  float fine = 1.0 - smoothstep(0.002, 0.008, px);

  float warp = tfbm(q * vec3(14.0, 14.0, 5.0));
  float fis = pow(ridged(vec3(q.xy * 34.0 + warp * 2.4, q.z * 7.0)), 5.0);
  float fis2 = pow(ridged(vec3(q.xy * 95.0 + warp * 4.0, q.z * 26.0)), 4.0) * fine;
  float flake = tfbm(q * vec3(42.0, 42.0, 19.0));
  float grain = mix(0.5, tnoise(q * 260.0), fine);

  vec3 albedo = mix(vec3(0.030, 0.019, 0.011), vec3(0.135, 0.092, 0.056), smoothstep(0.28, 0.72, flake));
  albedo *= (1.0 - 0.62 * fis) * (1.0 - 0.34 * fis2) * (0.72 + 0.56 * grain);
  // crusts of pale lichen
  float lich = smoothstep(0.60, 0.66, tfbm(q * 11.0 + 7.0) + (tnoise(q * 90.0) - 0.5) * 0.10);
  vec3 lichCol = mix(vec3(0.115, 0.140, 0.090), vec3(0.300, 0.320, 0.245), tnoise(q * 140.0));
  albedo = mix(albedo, lichCol, lich * 0.78);
  float rust = smoothstep(0.64, 0.74, tfbm(q * 17.0 + 31.0));
  albedo = mix(albedo, vec3(0.150, 0.055, 0.016), rust * 0.45);

  float mn = tfbm(q * 38.0);
  float moss = smoothstep(0.36, 0.60, vMoss * uMossAmt + (mn - 0.5) * 0.85);
  float tuft = tnoise(q * 230.0), tuft2 = tnoise(q * 95.0);
  vec3 mossCol = mix(vec3(0.014, 0.024, 0.0045), vec3(0.074, 0.098, 0.017), smoothstep(0.25, 0.80, mn * 0.7 + tuft * 0.45));
  mossCol *= 0.55 + 0.9 * mix(0.5, tuft2, fine);
  albedo = mix(albedo, mossCol, moss) * uTone;

  float hBark = -fis * 0.0052 - fis2 * 0.0016 + flake * 0.0042 + grain * 0.0006 + lich * 0.0007;
  float hMoss = 0.0045 * tuft2 + 0.0018 * tuft * fine + 0.004;
  float h = mix(hBark, hMoss, moss);
  vec3 Nb = bumpNormal(N, vWorld, h * (1.0 - smoothstep(0.004, 0.012, px)));

  float ao = vBark.w * (1.0 - 0.45 * fis * (1.0 - moss));
  float ang = hash12(gl_FragCoord.xy) * 6.2831;
  vec3 col = vec3(0.0);
  for (int i = 0; i < 2; i++){
    vec3 L = i == 0 ? uKeyDir : uRimDir;
    vec3 Lc = i == 0 ? uKeyColor : uRimColor;
    float vis = i == 0 ? shadowTaps(uShadowKey, uShadowKeyMat, vWorld + N * 0.008, 3.2, 0.0011, ang, 6)
                       : shadowTaps(uShadowRim, uShadowRimMat, vWorld + N * 0.008, 3.2, 0.0011, ang, 4);
    vis *= canopyDapple(vWorld, L) * mix(1.0, vBark.w, 0.6);
    float ndl = dot(Nb, L);
    float wrap = mix(clamp(ndl, 0.0, 1.0), clamp((ndl + 0.5) / 1.5, 0.0, 1.0), moss);
    col += albedo * Lc * wrap * vis * 0.318;
    col += Lc * ggxSpec(Nb, V, L, mix(0.52, 0.85, moss), 0.035) * vis * (1.0 - fis) * 0.8;
  }
  col += albedo * ambientLight(Nb) * ao;
  float nv = max(dot(N, V), 0.0);
  col += moss * vec3(0.11, 0.16, 0.030) * pow(1.0 - nv, 3.0) * (ambientLight(N) * 0.45 + uRimColor * 0.010 * canopyDapple(vWorld, uRimDir)) * ao;
  col += ambientLight(reflect(-V, Nb)) * (0.03 + 0.5 * pow(1.0 - max(dot(Nb, V), 0.0), 5.0)) * (1.0 - moss) * ao * 0.35;

  col = applyFog(col, vWorld, cameraPosition);
  gl_FragColor = vec4(col, 1.0);
}
`;

const DEPTH_VERT = /* glsl */ `void main(){ gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const DEPTH_FRAG = /* glsl */ `void main(){ gl_FragColor = vec4(1.0); }`;

export function makeBarkMaterial(lights, tone = [1, 1, 1], mossAmt = 1) {
  return new THREE.ShaderMaterial({
    uniforms: { ...lights, uTone: { value: new THREE.Vector3(...tone) }, uMossAmt: { value: mossAmt } },
    vertexShader: VERT, fragmentShader: FRAG,
  });
}

export const makeSolidDepth = () => new THREE.ShaderMaterial({ vertexShader: DEPTH_VERT, fragmentShader: DEPTH_FRAG, side: THREE.DoubleSide });

// ---------------------------------------------------------------- moss sprigs
const MOSS_VERT = /* glsl */ `
attribute vec3 aTint;
out vec3 vTint;
out float vH;
out vec3 vWorld;
out vec3 vUp;
void main(){
  mat4 M = modelMatrix * instanceMatrix;
  vec4 wp = M * vec4(position, 1.0);
  vWorld = wp.xyz;
  vUp = normalize(mat3(M) * vec3(0.0, 1.0, 0.0));
  vTint = aTint;
  vH = position.y;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
const MOSS_FRAG = /* glsl */ `
in vec3 vTint;
in float vH;
in vec3 vWorld;
in vec3 vUp;
${NOISE}
${LIGHTING}
void main(){
  vec3 albedo = vTint * (0.35 + 0.95 * smoothstep(0.0, 1.0, vH));
  vec3 V = normalize(cameraPosition - vWorld);
  float vk = shadowTaps(uShadowKey, uShadowKeyMat, vWorld + vUp * 0.012, 3.0, 0.0014, 1.0, 4) * canopyDapple(vWorld, uKeyDir);
  float vr = shadowTaps(uShadowRim, uShadowRimMat, vWorld + vUp * 0.012, 3.0, 0.0014, 2.0, 4) * canopyDapple(vWorld, uRimDir);
  vec3 col = albedo * uKeyColor * vk * clamp(dot(vUp, uKeyDir) * 0.6 + 0.4, 0.0, 1.0) * 0.32;
  col += albedo * uRimColor * vr * (clamp(dot(vUp, uRimDir) * 0.6 + 0.4, 0.0, 1.0) * 0.25 + 0.55 * pow(max(dot(-V, uRimDir), 0.0), 3.0) * vH);
  col += albedo * ambientLight(vUp) * (0.45 + 0.55 * vH);
  col = applyFog(col, vWorld, cameraPosition);
  gl_FragColor = vec4(col, 1.0);
}
`;

export function buildMossSprigs(lights, geometries, count = 26000, avoid = null) {
  const rnd = mulberry32(31337);
  const base = [];
  for (let i = 0; i < 9; i++) {
    const a = rnd() * 6.283, lean = 0.2 + rnd() * 0.65, h = 0.55 + rnd() * 0.55, w = 0.10;
    const ox = (rnd() - 0.5) * 0.9, oz = (rnd() - 0.5) * 0.9;
    const tx = ox + Math.cos(a) * lean, tz = oz + Math.sin(a) * lean;
    const px = -Math.sin(a) * w, pz = Math.cos(a) * w;
    base.push(ox - px, 0, oz - pz, ox + px, 0, oz + pz, tx, h, tz);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(base, 3));

  const spots = [];
  for (const geo of geometries) {
    const p = geo.attributes.position, n = geo.attributes.normal, m = geo.attributes.aMoss, b = geo.attributes.aBark;
    for (let i = 0; i < p.count; i++) {
      if (m.getX(i) > 0.50 && b.getW(i) > 0.75 && Math.abs(p.getX(i)) < 1.9) spots.push([geo, i, m.getX(i)]);
    }
  }
  const tint = new Float32Array(count * 3);
  const mesh = new THREE.InstancedMesh(g, new THREE.ShaderMaterial({
    uniforms: { ...lights }, vertexShader: MOSS_VERT, fragmentShader: MOSS_FRAG, side: THREE.DoubleSide,
  }), count);
  const M = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  const pos = new THREE.Vector3(), nor = new THREE.Vector3(), sc = new THREE.Vector3(), spin = new THREE.Quaternion();
  let made = 0;
  for (let k = 0; k < count * 3 && made < count && spots.length; k++) {
    const [geo, i] = spots[Math.floor(rnd() * spots.length)];
    const p = geo.attributes.position, n = geo.attributes.normal;
    pos.fromBufferAttribute(p, i);
    nor.fromBufferAttribute(n, i);
    pos.x += (rnd() - 0.5) * 0.016; pos.y += (rnd() - 0.5) * 0.008; pos.z += (rnd() - 0.5) * 0.016;
    // clumps: sprigs only where a medium-scale noise says so
    const clump = snoise(pos.x * 17, pos.y * 17, pos.z * 17);
    if (clump < -0.05) continue;
    if (avoid && avoid(pos.x, pos.y, pos.z) < 0.014) continue;
    q.setFromUnitVectors(up, nor);
    spin.setFromAxisAngle(up, rnd() * 6.283);
    q.multiply(spin);
    const size = (0.0036 + rnd() * 0.0070) * (0.7 + 0.9 * Math.max(0, clump));
    sc.set(size, size * (0.75 + rnd() * 0.8), size);
    M.compose(pos, q, sc);
    mesh.setMatrixAt(made, M);
    const yellow = rnd();
    tint[made * 3] = 0.028 + yellow * 0.052;
    tint[made * 3 + 1] = 0.052 + yellow * 0.056;
    tint[made * 3 + 2] = 0.008 + rnd() * 0.010;
    made++;
  }
  mesh.count = made;
  g.setAttribute('aTint', new THREE.InstancedBufferAttribute(tint, 3));
  mesh.computeBoundingSphere();
  return mesh;
}
