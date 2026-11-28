// The "camera": temporal anti-aliasing, volumetric haze, bokeh depth of field,
// bloom and the film-style grade that turns linear light into footage.
import * as THREE from 'three';
import { NOISE, LIGHTING } from './glsl.js';

const VERT = /* glsl */ `
out vec2 vUv;
void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

const DEPTH_UTIL = /* glsl */ `
uniform float uNear, uFar;
float viewDepth(float d){ return uNear * uFar / (uFar - d * (uFar - uNear)); }
`;

// ---------------------------------------------------------------- haze + shafts
const VOLUME = /* glsl */ `
in vec2 vUv;
uniform sampler2D uDepth;
uniform mat4 uInvViewProj;
uniform vec3 uCamPos;
uniform float uFrame;
uniform float uShafts;
${NOISE}
${LIGHTING}
void main(){
  float d = texture(uDepth, vUv).r;
  vec4 w = uInvViewProj * vec4(vUv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
  vec3 wp = w.xyz / w.w;
  vec3 ray = wp - uCamPos;
  float len = length(ray);
  ray /= len;
  float tMax = min(len, 8.5);
  const int STEPS = 22;
  float jitter = hash12(gl_FragCoord.xy + fract(uFrame * 0.7548) * 191.0);
  float mu = dot(ray, uRimDir);
  float g = 0.55;
  float phase = (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * mu, 1.5) * 0.25;
  vec3 acc = vec3(0.0);
  float dt = tMax / float(STEPS);
  vec3 r = normalize(cross(uRimDir, vec3(0.0, 0.0, 1.0)));
  vec3 u = cross(r, uRimDir);
  for (int i = 0; i < STEPS; i++){
    float t = (float(i) + jitter) * dt;
    vec3 p = uCamPos + ray * t;
    vec2 q = vec2(dot(p, r), dot(p, u));
    // narrow beams: only where gaps in the canopy line up
    float a = textureLod(uGobo, q * 0.125 + vec2(uTime * 0.0009, 0.0), 0.0).r;
    float b = textureLod(uGobo, q * 0.41 - vec2(0.0, uTime * 0.0007), 0.0).g;
    float beam = smoothstep(0.55, 0.74, a * 0.68 + b * 0.32);
    float heroD = distance(p, uHeroCenter);
    float dens = smoothstep(1.0, 2.7, heroD) * (0.55 + 0.75 * smoothstep(1.2, -1.8, p.y));
    float wisp = textureLod(uGobo, vec2(p.x * 0.11 + uTime * 0.004, p.y * 0.23 + p.z * 0.07), 0.0).g;
    dens *= 0.45 + 1.15 * wisp * wisp;
    acc += (uRimColor * beam * phase * uShafts * 0.030 + uSkyColor * 0.0018) * dens * dt;
  }
  gl_FragColor = vec4(acc, 1.0);
}
`;

const COMBINE = /* glsl */ `
in vec2 vUv;
uniform sampler2D uScene, uVolume;
uniform vec2 uVolTexel;
void main(){
  vec3 v = vec3(0.0);
  v += texture(uVolume, vUv + uVolTexel * vec2(-0.75, -0.75)).rgb;
  v += texture(uVolume, vUv + uVolTexel * vec2( 0.75, -0.75)).rgb;
  v += texture(uVolume, vUv + uVolTexel * vec2(-0.75,  0.75)).rgb;
  v += texture(uVolume, vUv + uVolTexel * vec2( 0.75,  0.75)).rgb;
  vec3 c = texture(uScene, vUv).rgb + v * 0.25;
  gl_FragColor = vec4(max(c, 0.0), 1.0);
}
`;

// ---------------------------------------------------------------- TAA
const TAA = /* glsl */ `
in vec2 vUv;
uniform sampler2D uCurrent, uHistory, uDepth;
uniform vec2 uTexel;
uniform mat4 uInvViewProj, uPrevViewProj;
uniform float uBlend, uStill;
uniform vec2 uJitter;

vec3 toY(vec3 c){ c = c / (1.0 + max(c.r, max(c.g, c.b))); return vec3(dot(c, vec3(0.25, 0.5, 0.25)), dot(c, vec3(0.5, 0.0, -0.5)), dot(c, vec3(-0.25, 0.5, -0.25))); }
vec3 fromY(vec3 y){ vec3 c = vec3(y.x + y.y - y.z, y.x + y.z, y.x - y.y - y.z); return c / max(1.0 - max(c.r, max(c.g, c.b)), 1e-3); }

vec3 catmullRom(sampler2D tex, vec2 uv){
  vec2 pos = uv / uTexel;
  vec2 c1 = floor(pos - 0.5) + 0.5;
  vec2 f = pos - c1;
  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  vec2 w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  vec2 w3 = f * f * (-0.5 + 0.5 * f);
  vec2 w12 = w1 + w2;
  vec2 t0 = (c1 - 1.0) * uTexel, t3 = (c1 + 2.0) * uTexel, t12 = (c1 + w2 / w12) * uTexel;
  vec3 r = texture(tex, vec2(t12.x, t0.y)).rgb * (w12.x * w0.y)
         + texture(tex, vec2(t0.x, t12.y)).rgb * (w0.x * w12.y)
         + texture(tex, vec2(t12.x, t12.y)).rgb * (w12.x * w12.y)
         + texture(tex, vec2(t3.x, t12.y)).rgb * (w3.x * w12.y)
         + texture(tex, vec2(t12.x, t3.y)).rgb * (w12.x * w3.y);
  float ws = w12.x * w0.y + w0.x * w12.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y;
  return max(r / ws, 0.0);
}

void main(){
  vec3 cur = texture(uCurrent, vUv).rgb;
  // reproject using the nearest depth in a small neighbourhood
  float dmin = 1.0;
  vec3 m1 = vec3(0.0), m2 = vec3(0.0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++){
    vec2 o = vec2(float(x), float(y)) * uTexel;
    vec3 s = toY(texture(uCurrent, vUv + o).rgb);
    m1 += s; m2 += s * s;
    dmin = min(dmin, texture(uDepth, vUv + o).r);
  }
  vec4 w = uInvViewProj * vec4(vUv * 2.0 - 1.0, dmin * 2.0 - 1.0, 1.0);
  vec4 pc = uPrevViewProj * vec4(w.xyz / w.w, 1.0);
  vec2 prevUv = pc.xy / pc.w * 0.5 + 0.5;
  if (uBlend >= 0.999 || any(lessThan(prevUv, vec2(0.0))) || any(greaterThan(prevUv, vec2(1.0)))) {
    gl_FragColor = vec4(cur, 1.0); return;
  }
  m1 /= 9.0; m2 /= 9.0;
  vec3 sig = sqrt(max(m2 - m1 * m1, 0.0));
  vec3 hist = toY(catmullRom(uHistory, prevUv));
  float gam = mix(1.30, 3.2, uStill);   // nothing moves in a still, so trust history
  vec3 lo = m1 - sig * gam, hi = m1 + sig * gam;
  vec3 center = 0.5 * (lo + hi), ext = 0.5 * (hi - lo) + 1e-4;
  vec3 off = hist - center;
  vec3 unit = abs(off / ext);
  float mx = max(unit.x, max(unit.y, unit.z));
  if (mx > 1.0) hist = center + off / mx;
  float speed = length((prevUv - vUv) / uTexel);
  float blend = uStill > 0.5 ? uBlend : clamp(uBlend + speed * 0.004, 0.0, 0.35);
  vec3 res = mix(hist, toY(cur), blend);
  gl_FragColor = vec4(fromY(res), 1.0);
}
`;

// ---------------------------------------------------------------- depth of field
const COC = /* glsl */ `
uniform float uFocus, uAperture, uMaxCoc;
float cocAt(float z){ // signed, in full-resolution pixels; negative = in front of focus
  float c = uAperture * (z - uFocus) / max(z, 0.05);
  return clamp(c, -uMaxCoc, uMaxCoc);
}
`;

const DOF_PREP = /* glsl */ `
in vec2 vUv;
uniform sampler2D uColor, uDepth;
uniform vec2 uTexel;
${DEPTH_UTIL}
${COC}
void main(){
  vec3 c[4]; float k[4];
  float cMin = 1e5, cMax = -1e5;
  for (int i = 0; i < 4; i++){
    vec2 o = (vec2(float(i & 1), float(i >> 1)) - 0.5) * uTexel;
    c[i] = texture(uColor, vUv + o).rgb;
    k[i] = cocAt(viewDepth(texture(uDepth, vUv + o).r));
    cMin = min(cMin, k[i]); cMax = max(cMax, k[i]);
  }
  // this plate stands for the blurred layer: sharp detail comes from full res
  bool near = cMin < -1.5;
  float coc = near ? cMin : cMax;
  vec3 col = vec3(0.0); float wsum = 0.0;
  for (int i = 0; i < 4; i++){
    float layer = near ? max(-k[i], 0.0) : max(k[i], 0.0);
    float wt = (0.08 + layer * layer) / (1.0 + max(c[i].r, max(c[i].g, c[i].b)) * 0.12);
    col += c[i] * wt; wsum += wt;
  }
  gl_FragColor = vec4(col / wsum, coc);
}
`;

// strongest foreground blur nearby, so soft foreground can spill over sharp detail
const DOF_NEAR = /* glsl */ `
in vec2 vUv;
uniform sampler2D uColor;
uniform vec2 uStep;
void main(){
  float m = 0.0;
  for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++){
    m = max(m, -textureLod(uColor, vUv + vec2(float(x), float(y)) * uStep, 0.0).a);
  }
  gl_FragColor = vec4(m);
}
`;

const DOF_GATHER = /* glsl */ `
in vec2 vUv;
uniform sampler2D uColor, uNearMax;
uniform vec2 uTexel;
uniform float uMaxCoc;
${NOISE}
#define SAMPLES 71
void main(){
  vec4 c = texture(uColor, vUv);
  float c0 = c.a * 0.5;                       // radius in half-res pixels
  float nearR = texture(uNearMax, vUv).r * 0.5;
  float R = max(abs(c0), nearR);
  if (R < 0.6) { gl_FragColor = vec4(c.rgb, 0.0); return; }
  float rot = hash12(gl_FragCoord.xy) * 6.2831;
  vec3 sum = c.rgb; float wsum = 1.0; float fg = 0.0;
  float spacing = R / sqrt(float(SAMPLES));
  float lod = max(0.0, log2(max(spacing * 0.95, 1.0)));
  for (int i = 0; i < SAMPLES; i++){
    float fi = float(i) + 0.5;
    float r = sqrt(fi / float(SAMPLES)) * R;
    float a = fi * 2.39996323 + rot * 0.16;
    vec2 uv = vUv + vec2(cos(a), sin(a)) * r * uTexel;
    vec4 s = textureLod(uColor, uv, lod);
    float sc = s.a * 0.5;
    float reach = abs(sc);
    if (sc > c0) reach = min(reach, max(abs(c0) * 1.6, 0.0));  // keep background off sharp subjects
    float w = smoothstep(r - spacing, r + spacing, reach);
    sum += mix(sum / wsum, s.rgb, w);
    wsum += 1.0;
    if (sc < -0.5) fg += w;
  }
  float cover = clamp(fg / float(SAMPLES) * 2.4, 0.0, 1.0);
  gl_FragColor = vec4(sum / wsum, cover);
}
`;

const DOF_COMP = /* glsl */ `
in vec2 vUv;
uniform sampler2D uColor, uDepth, uBlur;
uniform vec2 uHalfTexel;
${DEPTH_UTIL}
${COC}
void main(){
  vec3 sharp = texture(uColor, vUv).rgb;
  vec4 b = vec4(0.0);
  b += texture(uBlur, vUv) * 0.28;
  b += texture(uBlur, vUv + uHalfTexel * vec2(-1.0, -0.5)) * 0.18;
  b += texture(uBlur, vUv + uHalfTexel * vec2( 0.5, -1.0)) * 0.18;
  b += texture(uBlur, vUv + uHalfTexel * vec2( 1.0,  0.5)) * 0.18;
  b += texture(uBlur, vUv + uHalfTexel * vec2(-0.5,  1.0)) * 0.18;
  // thin hair makes depth flicker pixel to pixel, so decide sharp-versus-blurred
  // from a small neighbourhood rather than from a single sample
  float k = 0.0;
  vec2 full = uHalfTexel * 0.5;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++){
    float w = (x == 0 ? 2.0 : 1.0) * (y == 0 ? 2.0 : 1.0);
    float coc = abs(cocAt(viewDepth(texture(uDepth, vUv + vec2(x, y) * full * 1.35).r)));
    k += smoothstep(0.9, 2.8, coc) * w;
  }
  k = max(k / 16.0, b.a);
  gl_FragColor = vec4(mix(sharp, b.rgb, k), 1.0);
}
`;

// ---------------------------------------------------------------- bloom
const DOWN = /* glsl */ `
in vec2 vUv; uniform sampler2D uTex; uniform vec2 uTexel; uniform float uFirst;
vec3 s(vec2 o){ vec3 c = texture(uTex, vUv + o * uTexel).rgb; if (uFirst > 0.5) c /= 1.0 + max(c.r, max(c.g, c.b)) * 0.06; return c; }
void main(){
  vec3 a = s(vec2(-2,2)), b = s(vec2(0,2)), c = s(vec2(2,2)), d = s(vec2(-2,0)), e = s(vec2(0,0)), f = s(vec2(2,0));
  vec3 g = s(vec2(-2,-2)), h = s(vec2(0,-2)), i = s(vec2(2,-2)), j = s(vec2(-1,1)), k = s(vec2(1,1)), l = s(vec2(-1,-1)), m = s(vec2(1,-1));
  vec3 o = e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125;
  gl_FragColor = vec4(o, 1.0);
}
`;
const UP = /* glsl */ `
in vec2 vUv; uniform sampler2D uTex, uBase; uniform vec2 uTexel; uniform float uSpread;
void main(){
  vec3 o = vec3(0.0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++){
    float w = (x == 0 ? 2.0 : 1.0) * (y == 0 ? 2.0 : 1.0);
    o += texture(uTex, vUv + vec2(x, y) * uTexel).rgb * w;
  }
  gl_FragColor = vec4(mix(texture(uBase, vUv).rgb, o / 16.0, uSpread), 1.0);
}
`;

// ---------------------------------------------------------------- final grade
const GRADE = /* glsl */ `
in vec2 vUv;
uniform sampler2D uColor, uBloom;
uniform vec2 uTexel;
uniform float uExposure, uBloomAmt, uTime, uGrain, uSharpen, uFade;
${NOISE}

vec3 agxCurve(vec3 x){
  vec3 x2 = x * x, x4 = x2 * x2;
  return 15.5*x4*x2 - 40.14*x4*x + 31.96*x4 - 6.868*x2*x + 0.4298*x2 + 0.1191*x - 0.00232;
}
vec3 agx(vec3 c){
  const mat3 inM = mat3(0.842479062253094, 0.0423282422610123, 0.0423756549057051,
                        0.0784335999999992, 0.878468636469772, 0.0784336,
                        0.0792237451477643, 0.0791661274605434, 0.879142973793104);
  const mat3 outM = mat3(1.19687900512017, -0.0528968517574562, -0.0529716355144438,
                        -0.0980208811401368, 1.15190312639708, -0.0980434501171241,
                        -0.0990297440797205, -0.0989611768448433, 1.15107367264116);
  c = inM * max(c, 1e-8);
  c = clamp(log2(max(c, 1e-8)), -12.47393, 4.026069);
  c = (c + 12.47393) / 16.5;
  c = agxCurve(c);
  // look: a touch more contrast and saturation than the base transform
  c = pow(max(c, 0.0), vec3(1.31));
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = l + (c - l) * 1.18;
  c = outM * c;
  return pow(max(c, 0.0), vec3(2.2));
}

vec3 fetch(vec2 uv){ return texture(uColor, uv).rgb; }

void main(){
  vec2 d = vUv - 0.5;
  float r2 = dot(d, d);
  vec2 ca = d * r2 * 0.0042;
  vec3 col = vec3(fetch(vUv - ca).r, fetch(vUv).g, fetch(vUv + ca).b);
  // restrained sharpening to recover fine hair after temporal filtering
  vec3 n = fetch(vUv + vec2(uTexel.x, 0)), s = fetch(vUv - vec2(uTexel.x, 0)), e = fetch(vUv + vec2(0, uTexel.y)), w = fetch(vUv - vec2(0, uTexel.y));
  vec3 blur = (n + s + e + w) * 0.25;
  vec3 mn = min(min(n, s), min(e, w)), mx = max(max(n, s), max(e, w));
  col = clamp(col + (col - blur) * uSharpen, min(mn, col) * 0.92, max(mx, col) * 1.08);

  vec3 bloom = texture(uBloom, vUv).rgb;
  col = mix(col, bloom, uBloomAmt);
  col *= uExposure;
  col *= 1.0 - smoothstep(0.08, 0.62, r2) * 0.52;     // lens falloff
  col = agx(col);

  // split tone: cool green shadows, warm highlights
  float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col *= mix(vec3(0.955, 1.012, 1.015), vec3(1.035, 1.0, 0.955), smoothstep(0.03, 0.5, l));
  col += vec3(0.0006, 0.0013, 0.0012) * (1.0 - smoothstep(0.0, 0.2, l));

  vec3 srgb = mix(col * 12.92, 1.055 * pow(max(col, 0.0), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, col));
  float gr = hash12(gl_FragCoord.xy + fract(uTime * 7.31) * 913.0) + hash12(gl_FragCoord.yx * 1.37 + fract(uTime * 3.77) * 517.0) - 1.0;
  srgb += gr * uGrain * (1.0 - 0.6 * l);
  gl_FragColor = vec4(srgb * uFade, 1.0);
}
`;

const HALTON = (i, b) => { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; };

export class PostPipeline {
  constructor(renderer, lights) {
    this.renderer = renderer;
    this.lights = lights;
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const tri = new THREE.BufferGeometry();
    tri.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    tri.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));
    this.quad = new THREE.Mesh(tri);
    this.quad.frustumCulled = false;
    this.scene = new THREE.Scene();
    this.scene.add(this.quad);

    const mat = (frag, uniforms) => new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: frag, uniforms, depthTest: false, depthWrite: false });
    const t = () => ({ value: null });
    const v2 = () => ({ value: new THREE.Vector2() });
    const f = (x = 0) => ({ value: x });
    const m4 = () => ({ value: new THREE.Matrix4() });
    const dof = { uFocus: f(1.5), uAperture: f(20), uMaxCoc: f(30), uNear: f(0.1), uFar: f(100) };
    this.dofUniforms = dof;
    this.m = {
      volume: mat(VOLUME, { ...lights.uniforms, uDepth: t(), uInvViewProj: m4(), uCamPos: { value: new THREE.Vector3() }, uFrame: f(), uShafts: f(2.9) }),
      combine: mat(COMBINE, { uScene: t(), uVolume: t(), uVolTexel: v2() }),
      taa: mat(TAA, { uCurrent: t(), uHistory: t(), uDepth: t(), uTexel: v2(), uInvViewProj: m4(), uPrevViewProj: m4(), uBlend: f(1), uStill: f(), uJitter: v2() }),
      prep: mat(DOF_PREP, { uColor: t(), uDepth: t(), uTexel: v2(), ...dof }),
      near: mat(DOF_NEAR, { uColor: t(), uStep: v2() }),
      gather: mat(DOF_GATHER, { uColor: t(), uNearMax: t(), uTexel: v2(), uMaxCoc: dof.uMaxCoc }),
      comp: mat(DOF_COMP, { uColor: t(), uDepth: t(), uBlur: t(), uHalfTexel: v2(), ...dof }),
      down: mat(DOWN, { uTex: t(), uTexel: v2(), uFirst: f() }),
      up: mat(UP, { uTex: t(), uBase: t(), uTexel: v2(), uSpread: f(0.65) }),
      grade: mat(GRADE, { uColor: t(), uBloom: t(), uTexel: v2(), uExposure: f(1.34), uBloomAmt: f(0.055), uTime: f(), uGrain: f(0.016), uSharpen: f(0.42), uFade: f(1) }),
    };

    this.frame = 0;
    this.history = false;
    this.stillCount = -1;
    this.prevViewProj = new THREE.Matrix4();
    this.targets = null;
    this.width = 0; this.height = 0;
    this.samples = 2; // temporal accumulation does the rest
    this.focus = 1.5;
    this.aperture = 22;   // background blur radius in pixels at 1080p
  }

  setSize(w, h) {
    if (w === this.width && h === this.height) return;
    this.dispose();
    this.width = w; this.height = h;
    const rt = (W, H, opts = {}) => new THREE.WebGLRenderTarget(Math.max(1, W), Math.max(1, H), {
      type: THREE.HalfFloatType, depthBuffer: false, ...opts,
    });
    const depth = new THREE.DepthTexture(w, h, THREE.FloatType);
    depth.minFilter = depth.magFilter = THREE.NearestFilter;
    const hw = w >> 1, hh = h >> 1;
    const mip = { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter };
    this.targets = {
      scene: rt(w, h, { samples: this.samples, depthBuffer: true, depthTexture: depth }),
      volume: rt(hw, hh),
      lit: rt(w, h),
      taaA: rt(w, h), taaB: rt(w, h),
      prep: rt(hw, hh, mip),
      near: rt(w >> 3, h >> 3),
      gather: rt(hw, hh),
      dof: rt(w, h, { depthBuffer: false }),
      bloomDown: [], bloomUp: [],
    };
    let bw = hw, bh = hh;
    for (let i = 0; i < 6; i++) {
      this.targets.bloomDown.push(rt(bw, bh));
      this.targets.bloomUp.push(rt(bw, bh));
      bw >>= 1; bh >>= 1;
    }
    this.history = false;
  }

  dispose() {
    if (!this.targets) return;
    for (const v of Object.values(this.targets)) (Array.isArray(v) ? v : [v]).forEach((t) => t.dispose());
    this.targets = null;
  }

  pass(material, target) {
    this.quad.material = material;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.scene, this.camera);
  }

  resetHistory() { this.history = false; }

  // overlay: optional scene drawn after depth of field (bokeh motes)
  render(scene, camera, { time = 0, toScreen = null, overlay = null, onBeforeOverlay = null } = {}) {
    const r = this.renderer, T = this.targets, w = this.width, h = this.height;
    this.frame++;

    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();
    const clean = camera.projectionMatrix.clone();
    const unjitteredVP = new THREE.Matrix4().multiplyMatrices(clean, camera.matrixWorldInverse);
    const jx = HALTON((this.frame % 16) + 1, 2) - 0.5, jy = HALTON((this.frame % 16) + 1, 3) - 0.5;
    camera.projectionMatrix.elements[8] += (2 * jx) / w;
    camera.projectionMatrix.elements[9] += (2 * jy) / h;
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();

    r.setRenderTarget(T.scene);
    r.clear();
    r.render(scene, camera);

    const vp = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const invVP = vp.clone().invert();
    camera.projectionMatrix.copy(clean);
    camera.projectionMatrixInverse.copy(clean).invert();

    const m = this.m;
    m.volume.uniforms.uDepth.value = T.scene.depthTexture;
    m.volume.uniforms.uInvViewProj.value.copy(invVP);
    m.volume.uniforms.uCamPos.value.copy(camera.position);
    m.volume.uniforms.uFrame.value = this.frame % 64;
    this.pass(m.volume, T.volume);

    m.combine.uniforms.uScene.value = T.scene.texture;
    m.combine.uniforms.uVolume.value = T.volume.texture;
    m.combine.uniforms.uVolTexel.value.set(2 / w, 2 / h);
    this.pass(m.combine, T.lit);

    const u = m.taa.uniforms;
    u.uCurrent.value = T.lit.texture;
    u.uHistory.value = T.taaB.texture;
    u.uDepth.value = T.scene.depthTexture;
    u.uTexel.value.set(1 / w, 1 / h);
    u.uInvViewProj.value.copy(invVP);
    u.uPrevViewProj.value.copy(this.history ? this.prevViewProj : unjitteredVP);
    u.uStill.value = this.stillCount >= 0 ? 1 : 0;
    u.uBlend.value = !this.history ? 1.0 : this.stillCount >= 0 ? 1 / (this.stillCount + 1) : 0.09;
    if (this.stillCount >= 0) this.stillCount++;
    this.pass(m.taa, T.taaA);
    const resolved = T.taaA;
    T.taaA = T.taaB; T.taaB = resolved;
    this.history = true;
    this.prevViewProj.copy(unjitteredVP);

    // depth of field
    const d = this.dofUniforms;
    d.uFocus.value = this.focus;
    d.uAperture.value = this.aperture * (h / 1080);
    d.uMaxCoc.value = 34 * (h / 1080);
    d.uNear.value = camera.near; d.uFar.value = camera.far;
    m.prep.uniforms.uColor.value = resolved.texture;
    m.prep.uniforms.uDepth.value = T.scene.depthTexture;
    m.prep.uniforms.uTexel.value.set(1 / w, 1 / h);
    this.pass(m.prep, T.prep);
    m.near.uniforms.uColor.value = T.prep.texture;
    const reach = (d.uMaxCoc.value * 0.5) / 2.5;
    m.near.uniforms.uStep.value.set(reach / (w / 2), reach / (h / 2));
    this.pass(m.near, T.near);
    m.gather.uniforms.uColor.value = T.prep.texture;
    m.gather.uniforms.uNearMax.value = T.near.texture;
    m.gather.uniforms.uTexel.value.set(2 / w, 2 / h);
    this.pass(m.gather, T.gather);
    m.comp.uniforms.uColor.value = resolved.texture;
    m.comp.uniforms.uDepth.value = T.scene.depthTexture;
    m.comp.uniforms.uBlur.value = T.gather.texture;
    m.comp.uniforms.uHalfTexel.value.set(2 / w, 2 / h);
    this.pass(m.comp, T.dof);

    if (overlay) {
      onBeforeOverlay?.(T.scene.depthTexture, d, w, h);
      r.setRenderTarget(T.dof);
      r.autoClear = false; // draw on top of the finished plate
      r.render(overlay, camera);
      r.autoClear = true;
    }

    // bloom
    let src = T.dof;
    for (let i = 0; i < 6; i++) {
      m.down.uniforms.uTex.value = src.texture;
      m.down.uniforms.uTexel.value.set(1 / src.width, 1 / src.height);
      m.down.uniforms.uFirst.value = i === 0 ? 1 : 0;
      this.pass(m.down, T.bloomDown[i]);
      src = T.bloomDown[i];
    }
    let acc = T.bloomDown[5];
    for (let i = 4; i >= 0; i--) {
      m.up.uniforms.uTex.value = acc.texture;
      m.up.uniforms.uBase.value = T.bloomDown[i].texture;
      m.up.uniforms.uTexel.value.set(1 / acc.width, 1 / acc.height);
      this.pass(m.up, T.bloomUp[i]);
      acc = T.bloomUp[i];
    }

    m.grade.uniforms.uColor.value = T.dof.texture;
    m.grade.uniforms.uBloom.value = acc.texture;
    m.grade.uniforms.uTexel.value.set(1 / w, 1 / h);
    m.grade.uniforms.uTime.value = time;
    this.pass(m.grade, toScreen);
  }
}
