// Small things that make footage feel alive: drifting motes that bloom into
// bokeh, a few falling leaves and a passing birdwing butterfly.
import * as THREE from 'three';
import { LIGHTING } from '../render/glsl.js';
import { mulberry32 } from '../lib/noise.js';
import { leafGeometry } from './foliage.js';

const MOTE_VERT = /* glsl */ `
attribute vec4 aSeed;
uniform float uFocus, uAperture, uMaxCoc, uHeight;
out float vAlpha;
out vec3 vColor;
out float vDepth;
out float vSoft;
${LIGHTING}
void main(){
  float t = uTime;
  vec3 p = position;
  p.x += sin(t * 0.13 + aSeed.x * 40.0) * 0.16 + sin(t * 0.47 + aSeed.y * 17.0) * 0.025;
  p.y = mod(p.y + 1.4 + t * (aSeed.z - 0.42) * 0.028, 3.6) - 1.4;
  p.y += sin(t * 0.31 + aSeed.w * 31.0) * 0.06;
  p.z += cos(t * 0.11 + aSeed.w * 23.0) * 0.16;
  vec4 mv = viewMatrix * vec4(p, 1.0);
  float z = max(-mv.z, 0.05);
  gl_Position = projectionMatrix * mv;
  float base = projectionMatrix[1][1] * uHeight * 0.5 * (0.0009 + 0.0017 * aSeed.x * aSeed.x) / z;
  float coc = min(abs(uAperture * (z - uFocus) / z), uMaxCoc);
  float size = max(max(base * 2.0, coc * 1.7), 1.6);
  gl_PointSize = size;
  // light is spread over the whole blur disc
  float energy = clamp((base * base * 4.0 + 3.0) / (size * size), 0.0, 1.0);
  vec3 r = normalize(cross(uRimDir, vec3(0.0, 0.0, 1.0))), u = cross(r, uRimDir);
  vec2 q = vec2(dot(p, r), dot(p, u));
  float a = textureLod(uGobo, q * 0.19 + vec2(t * 0.0013, 0.0), 0.0).r;
  float b = textureLod(uGobo, q * 0.53 - vec2(0.0, t * 0.0009), 0.0).g;
  float beam = smoothstep(0.46, 0.72, a * 0.62 + b * 0.38);
  vec3 V = normalize(p - cameraPosition);
  float fwd = 0.35 + 3.0 * pow(max(dot(V, uRimDir), 0.0), 3.0);
  float twinkle = 0.6 + 0.4 * sin(t * (1.0 + aSeed.y * 3.0) + aSeed.z * 50.0);
  vColor = uRimColor * beam * fwd * 0.17 * twinkle + uSkyColor * 0.10;
  vAlpha = sqrt(energy) * (0.20 + 0.55 * aSeed.y) * smoothstep(0.25, 0.6, z);
  vDepth = z;
  vSoft = clamp(coc / max(size, 1.0), 0.0, 1.0);
}
`;
const MOTE_FRAG = /* glsl */ `
uniform sampler2D uDepth;
uniform vec2 uRes;
uniform float uNear, uFar;
in float vAlpha;
in vec3 vColor;
in float vDepth;
in float vSoft;
void main(){
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float d = texture(uDepth, gl_FragCoord.xy / uRes).r;
  float zs = uNear * uFar / (uFar - d * (uFar - uNear));
  if (vDepth > zs) discard;
  float soft = smoothstep(1.0, 0.0, r);
  float disc = smoothstep(1.0, 0.82, r) * (0.82 + 0.30 * smoothstep(0.55, 0.9, r));
  float shape = mix(soft, disc * 0.62, vSoft);
  gl_FragColor = vec4(vColor * shape * vAlpha, 1.0);
}
`;

function butterflyTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  const wing = () => {
    g.beginPath();
    g.moveTo(6, 120);
    g.bezierCurveTo(60, 30, 170, 2, 250, 22);
    g.bezierCurveTo(238, 70, 180, 108, 96, 128);
    g.bezierCurveTo(150, 140, 168, 190, 128, 222);
    g.bezierCurveTo(80, 250, 28, 208, 6, 140);
    g.closePath();
  };
  wing(); g.fillStyle = '#0b0a08'; g.fill();
  g.save(); wing(); g.clip();
  // the row of emerald "teeth" that names Rajah Brooke's birdwing
  g.fillStyle = '#35e08a';
  for (let i = 0; i < 7; i++) {
    const x = 26 + i * 30, y = 112 - i * 11;
    g.beginPath(); g.moveTo(x, y + 8); g.lineTo(x + 26, y - 30 + i); g.lineTo(x + 30, y - 2); g.closePath(); g.fill();
  }
  g.beginPath(); g.ellipse(62, 176, 40, 26, 0.7, 0, 7); g.fill();
  g.restore();
  g.fillStyle = '#b3202a'; g.beginPath(); g.arc(10, 128, 8, 0, 7); g.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function makeButterfly(lights) {
  const tex = butterflyTexture();
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...lights, uMap: { value: tex } },
    vertexShader: `out vec2 vUv; out vec3 vWorld; out vec3 vN;
      void main(){ vUv = uv; vec4 wp = modelMatrix * vec4(position, 1.0); vWorld = wp.xyz; vN = normalize(mat3(modelMatrix) * normal);
      gl_Position = projectionMatrix * viewMatrix * wp; }`,
    fragmentShader: `uniform sampler2D uMap; in vec2 vUv; in vec3 vWorld; in vec3 vN;
      ${LIGHTING}
      void main(){ vec4 t = texture(uMap, vUv); if (t.a < 0.5) discard;
        vec3 N = normalize(vN); if (!gl_FrontFacing) N = -N;
        vec3 col = t.rgb * (ambientLight(N) * 1.2 + uKeyColor * (abs(dot(N, uKeyDir)) * 0.30) * canopyDapple(vWorld, uKeyDir) + uRimColor * 0.07);
        col += vec3(0.0, 0.10, 0.05) * smoothstep(0.1, 0.5, t.g - t.r) * pow(max(dot(N, uKeyDir), 0.0), 3.0) * 3.0;
        gl_FragColor = vec4(applyFog(col, vWorld, cameraPosition), 1.0); }`,
    side: THREE.DoubleSide,
  });
  const root = new THREE.Group();
  const wings = [];
  for (const side of [-1, 1]) {
    const geo = new THREE.PlaneGeometry(0.082, 0.082, 1, 1);
    geo.rotateX(-Math.PI / 2);
    geo.translate(0.041, 0, 0);
    const mesh = new THREE.Mesh(geo, mat);
    const pivot = new THREE.Group();
    pivot.scale.x = side;
    pivot.add(mesh);
    root.add(pivot);
    wings.push({ pivot, side });
  }
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.0042, 0.03, 4, 8), new THREE.ShaderMaterial({
    vertexShader: 'void main(){ gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'void main(){ gl_FragColor = vec4(0.01, 0.006, 0.004, 1.0); }',
  }));
  body.rotation.x = Math.PI / 2;
  root.add(body);
  return { root, wings };
}

export function buildLife(lights, shared, atlas) {
  const rnd = mulberry32(5150);
  const group = new THREE.Group();

  // motes are drawn after the lens blur so each can form its own bokeh disc
  const N = 1100;
  const pos = new Float32Array(N * 3), seed = new Float32Array(N * 4);
  for (let i = 0; i < N; i++) {
    pos.set([(rnd() - 0.5) * 5.4, rnd() * 3.6 - 1.4, rnd() * 4.6 - 3.0], i * 3);
    seed.set([rnd(), rnd(), rnd(), rnd()], i * 4);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4));
  const moteUniforms = {
    ...lights,
    uDepth: { value: null }, uRes: { value: new THREE.Vector2(1, 1) }, uHeight: { value: 1080 },
    uNear: { value: 0.1 }, uFar: { value: 100 }, uFocus: { value: 1.5 }, uAperture: { value: 20 }, uMaxCoc: { value: 30 },
  };
  const motes = new THREE.Points(g, new THREE.ShaderMaterial({
    uniforms: moteUniforms, vertexShader: MOTE_VERT, fragmentShader: MOTE_FRAG,
    transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  motes.frustumCulled = false;
  const overlay = new THREE.Scene();
  overlay.add(motes);

  // falling leaves
  const leafGeo = leafGeometry({ cols: 3, rows: 6, fold: 0.35, droop: 0.25, curlTip: 0.12 });
  leafGeo.translate(0, -0.5, 0);
  const falling = [];
  const fallMat = new THREE.ShaderMaterial({
    uniforms: { ...lights, uAlbedo: { value: atlas.albedo } },
    vertexShader: `out vec2 vUv; out vec3 vWorld; out vec3 vN;
      void main(){ vUv = uv * 0.5; vec4 wp = modelMatrix * vec4(position, 1.0); vWorld = wp.xyz; vN = normalize(mat3(modelMatrix) * normal);
      gl_Position = projectionMatrix * viewMatrix * wp; }`,
    fragmentShader: `uniform sampler2D uAlbedo; in vec2 vUv; in vec3 vWorld; in vec3 vN;
      ${LIGHTING}
      void main(){ vec4 t = texture(uAlbedo, vUv); if (t.a < 0.4) discard;
        vec3 N = normalize(vN); if (!gl_FrontFacing) N = -N;
        float l = dot(t.rgb, vec3(0.3, 0.6, 0.1));
        vec3 a = vec3(0.42, 0.20, 0.025) * (0.4 + l * 9.0);
        float d = canopyDapple(vWorld, uRimDir);
        vec3 col = a * (ambientLight(N) + uKeyColor * max(dot(N, uKeyDir), 0.0) * 0.30 * canopyDapple(vWorld, uKeyDir) + uRimColor * max(-dot(N, uRimDir), 0.0) * 0.35 * d);
        gl_FragColor = vec4(applyFog(col, vWorld, cameraPosition), 1.0); }`,
    side: THREE.DoubleSide,
  });
  for (let i = 0; i < 6; i++) {
    const m = new THREE.Mesh(leafGeo, fallMat);
    const L = 0.045 + rnd() * 0.05;
    m.scale.set(L * 0.6, L, L);
    group.add(m);
    const side = i % 2 ? 1 : -1;
    falling.push({ m, x: side * (0.75 + rnd() * 1.3), z: -1.4 + rnd() * 2.0, off: rnd() * 40, speed: 0.10 + rnd() * 0.09, spin: 0.7 + rnd() * 1.6, amp: 0.1 + rnd() * 0.16 });
  }

  const butterfly = makeButterfly(lights);
  group.add(butterfly.root);
  const bp = (t, out) => out.set(
    1.05 + Math.sin(t * 0.21) * 0.62 + Math.sin(t * 0.67) * 0.14,
    1.02 + Math.sin(t * 0.37 + 1.2) * 0.30 + Math.sin(t * 1.9) * 0.055,
    -0.95 + Math.cos(t * 0.17) * 0.55 + Math.sin(t * 0.83) * 0.09);
  const a = new THREE.Vector3(), b = new THREE.Vector3();

  const update = (t) => {
    for (const f of falling) {
      const h = ((f.off - t * f.speed) % 4.2 + 4.2) % 4.2;
      f.m.position.set(f.x + Math.sin(t * f.spin * 0.7 + f.off) * f.amp, h - 1.7, f.z + Math.cos(t * f.spin * 0.5 + f.off) * f.amp);
      f.m.rotation.set(Math.sin(t * f.spin + f.off) * 1.1, t * f.spin * 0.6 + f.off, Math.cos(t * f.spin * 0.8) * 0.9);
    }
    bp(t, a); bp(t + 0.06, b);
    butterfly.root.position.copy(a);
    butterfly.root.lookAt(b);
    // bursts of wingbeats with short glides between
    const beat = Math.sin(t * 17.0 + Math.sin(t * 2.3) * 2.0);
    const glide = 0.5 + 0.5 * Math.sin(t * 0.9);
    const ang = 0.18 + beat * (0.35 + 0.65 * Math.min(1, glide * 2.2));
    for (const w of butterfly.wings) w.pivot.rotation.z = ang * w.side;
  };

  return { group, overlay, moteUniforms, update };
}
