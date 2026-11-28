// Skin and eye materials.
import * as THREE from 'three';
import { NOISE, LIGHTING, BRDF } from '../render/glsl.js';
import { EYE } from './head.js';
import { LID } from './lids.js';

const SKIN_VERT = /* glsl */ `
attribute vec3 aColor;
attribute vec4 aSkin;
attribute vec2 aAnim;
#ifdef LID
attribute vec2 aLid;
attribute vec3 aRest;
uniform float uBlink;
#endif
uniform float uJaw, uBreath;
out vec3 vColor;
out vec4 vSkin;
out vec3 vWorld;
out vec3 vObjNormal;
out vec3 vRest;
out mat3 vRot;
void main(){
  vec3 p = position;
  vec3 n = normal;
#ifdef LID
  float a = uBlink * aLid.x * aLid.y;
  float c = cos(a), s = sin(a);
  p.yz = vec2(p.y * c - p.z * s, p.y * s + p.z * c);
  n.yz = vec2(n.y * c - n.z * s, n.y * s + n.z * c);
  vRest = aRest;
#else
  vRest = position;
#endif
  p.y -= uJaw * aAnim.x * 0.0052;
  p.z -= uJaw * aAnim.x * 0.0010;
  p += n * aAnim.y * uBreath * 0.0065;
  vec4 wp = modelMatrix * vec4(p, 1.0);
  vWorld = wp.xyz;
  vObjNormal = n;
  vRot = mat3(modelMatrix);
  vColor = aColor;
  vSkin = aSkin;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const SKIN_FRAG = /* glsl */ `
precision highp sampler3D;
uniform sampler3D uDetail;
in vec3 vColor;
in vec4 vSkin;
in vec3 vWorld;
in vec3 vObjNormal;
in vec3 vRest;
in mat3 vRot;
${NOISE}
${LIGHTING}
${BRDF}

float skinH(vec3 p, float wr){
  vec4 a = texture(uDetail, p / 0.0375);
  vec4 b = texture(uDetail, p.zxy / 0.0158 + 0.37);
  // wrinkles stretched horizontally so they read as folds, not as noise
  vec4 w = texture(uDetail, p * vec3(1.0 / 0.095, 1.0 / 0.030, 1.0 / 0.070) + 0.11);
  float h = (a.r - 1.0) * 0.00030 * wr
          + (b.r - 1.0) * 0.00018 * (0.35 + wr * 0.65)
          + (b.g - 1.0) * 0.00011
          + (w.a - 1.0) * 0.00072 * wr
          + (a.b - 0.5) * 0.00036;
  return h;
}

void main(){
  vec3 Ng = normalize(vObjNormal);
  vec3 V = normalize(cameraPosition - vWorld);
  float wr = vSkin.w;

  vec3 p = vRest + (texture(uDetail, vRest * 9.0).bbb - 0.5) * 0.0014;
  float fp = length(fwidth(vRest));
  float e = max(0.00030, fp * 0.55);
  float h0 = skinH(p, wr);
  vec3 grad = vec3(skinH(p + vec3(e,0,0), wr) - h0, skinH(p + vec3(0,e,0), wr) - h0, skinH(p + vec3(0,0,e), wr) - h0) / e;
  grad -= Ng * dot(grad, Ng);
  float gl2 = length(grad);
  grad *= min(1.0, 0.75 / max(gl2, 1e-4));
  float bumpFade = 1.0 - smoothstep(0.0012, 0.0050, fp);
  vec3 Nd = normalize(Ng - grad * bumpFade * 1.05);
  vec3 N = normalize(vRot * Nd);
  vec3 Nsoft = normalize(vRot * normalize(Ng - grad * bumpFade * 0.45));
  vec3 NgW = normalize(vRot * Ng);

  vec4 da = texture(uDetail, p / 0.0375);
  vec4 db = texture(uDetail, p.zxy / 0.0158 + 0.37);
  vec4 dm = texture(uDetail, vRest / 0.21 + 0.5);
  float furrow = (1.0 - da.r) * wr;
  float pore = 1.0 - db.g;

  vec3 albedo = vColor * (0.80 + 0.40 * dm.b) * (0.90 + 0.20 * db.b);
  albedo *= 1.0 - 0.17 * furrow - 0.10 * pore;
  // sparse pale scurf catching on the leathery ridges
  albedo += vec3(0.020, 0.015, 0.012) * smoothstep(0.62, 0.9, da.b * db.b * 1.8) * da.r;

  float ao = vSkin.x;
  float cav = clamp(1.0 - furrow * 0.75 - pore * 0.30, 0.0, 1.0);
  float gloss = vSkin.z;
  float rough = clamp(mix(0.66, 0.27, gloss) + (dm.a - 0.5) * 0.10 + furrow * 0.12, 0.16, 0.85);

  float ang = hash12(gl_FragCoord.xy) * 6.2831;
  vec3 col = vec3(0.0);

  // two shadowed suns
  for (int i = 0; i < 2; i++){
    vec3 L = i == 0 ? uKeyDir : uRimDir;
    vec3 Lc = i == 0 ? uKeyColor : uRimColor;
    float vis = i == 0
      ? shadowTaps(uShadowKey, uShadowKeyMat, vWorld + NgW * 0.004, 3.2, 0.0012, ang, 8)
      : shadowTaps(uShadowRim, uShadowRimMat, vWorld + NgW * 0.004, 3.0, 0.0012, ang, 5);
    vis *= canopyDapple(vWorld, L);
    float ndl = dot(Nsoft, L);
    // wavelength-dependent wrap stands in for light scattering under the skin
    vec3 w = vec3(0.34, 0.17, 0.11) * (0.4 + 0.6 * vSkin.y);
    vec3 diff = clamp((vec3(ndl) + w) / (1.0 + w), 0.0, 1.0);
    diff *= diff * (1.0 + w) * 0.5 + 0.5;
    vec3 sv = mix(vec3(vis), vec3(sqrt(vis), vis, vis), 0.55);
    col += albedo * Lc * diff * sv * 0.318 * mix(1.0, ao, 0.45);
    float spec = ggxSpec(N, V, L, rough, 0.032) * 0.85 + ggxSpec(N, V, L, rough * 0.55, 0.028) * 0.38 * gloss;
    col += Lc * spec * (i == 0 ? 1.0 : 0.38) * vis * cav * mix(1.0, ao, 0.6) * smoothstep(-0.05, 0.25, dot(NgW, L));
    // light bleeding through thin rims
    float thin = (1.0 - vSkin.y);
    col += Lc * albedo * vec3(2.2, 0.75, 0.35) * pow(max(dot(-V, L), 0.0), 3.0) * thin * 0.09 * canopyDapple(vWorld, L);
  }

  col += albedo * ambientLight(Nsoft) * ao * (0.92 + 0.08 * cav);

  float nv = max(dot(N, V), 0.0);
  float fres = 0.030 + 0.97 * pow(1.0 - nv, 5.0);
  vec3 R = reflect(-V, N);
  col += ambientLight(R) * fres * (1.0 - rough) * 0.85 * ao * ao * cav;
  // soft broad sheen from the open sky in front of the animal
  col += uFillColor * ggxSpec(N, V, uFillDir, min(rough + 0.12, 0.9), 0.04) * 1.5 * ao * cav;

  // faint peach fuzz at grazing angles
  float fz = pow(1.0 - max(dot(NgW, V), 0.0), 4.0);
  col += vec3(0.55, 0.30, 0.16) * fz * ao * (ambientLight(NgW) * 0.10 + uRimColor * 0.008);

  col = applyFog(col, vWorld, cameraPosition);
  gl_FragColor = vec4(col, 1.0);
}
`;

const DEPTH_FRAG = /* glsl */ `void main(){ gl_FragColor = vec4(1.0); }`;

export function makeSkinMaterial(lights, shared, detail, { lid = false } = {}) {
  const uniforms = { ...lights, uDetail: { value: detail }, uJaw: shared.uJaw, uBreath: shared.uBreath };
  if (lid) uniforms.uBlink = shared.uBlink;
  const defines = lid ? { LID: 1 } : {};
  const material = new THREE.ShaderMaterial({
    uniforms, defines, vertexShader: SKIN_VERT, fragmentShader: SKIN_FRAG,
    side: lid ? THREE.DoubleSide : THREE.FrontSide,
  });
  const depth = new THREE.ShaderMaterial({
    uniforms: { uJaw: shared.uJaw, uBreath: shared.uBreath, uBlink: shared.uBlink },
    defines, vertexShader: SKIN_VERT, fragmentShader: DEPTH_FRAG, side: THREE.DoubleSide,
  });
  return { material, depth };
}

// ---------------------------------------------------------------- eyes
export function makeEyeGeometry() {
  const g = new THREE.SphereGeometry(EYE.r, 96, 72);
  g.rotateX(Math.PI / 2); // pole toward +Z
  const p = g.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const a = Math.acos(THREE.MathUtils.clamp(v.z / v.length(), -1, 1));
    const lim = 0.60;
    if (a < lim) {
      const t = Math.cos((a / lim) * Math.PI * 0.5);
      v.multiplyScalar(1 + 0.062 * t * t);
    }
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
}

const EYE_VERT = /* glsl */ `
out vec3 vObj;
out vec3 vObjN;
out vec3 vWorld;
out vec3 vObjCam;
out vec3 vHeadPos;
out mat3 vRot;
uniform mat3 uGaze; // eye rotation inside the socket, to find the lid-space position
void main(){
  vObj = position;
  vObjN = normal;
  vHeadPos = uGaze * position;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  vRot = mat3(modelMatrix);
  vObjCam = transpose(mat3(modelMatrix)) * (cameraPosition - modelMatrix[3].xyz);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const EYE_FRAG = /* glsl */ `
in vec3 vObj;
in vec3 vObjN;
in vec3 vWorld;
in vec3 vObjCam;
in vec3 vHeadPos;
in mat3 vRot;
uniform float uBlink;
uniform float uSide;
${NOISE}
${LIGHTING}
${BRDF}

// what the wet cornea sees: dark forest, a bright broken sky and soft gaps
vec3 eyeEnv(vec3 d){
  float y = d.y;
  vec3 c = mix(vec3(0.016, 0.022, 0.008), vec3(0.075, 0.115, 0.045), smoothstep(-0.35, 0.25, y));
  float n = fbm3(d * 5.5 + 3.0);
  float n2 = vnoise(d * 17.0);
  float sky = smoothstep(0.18, 0.52, y) * smoothstep(0.40, 0.66, n * 0.8 + n2 * 0.22);
  c = mix(c, vec3(1.55, 1.85, 2.15), sky);
  c += vec3(0.25, 0.34, 0.16) * smoothstep(0.62, 0.8, vnoise(d * 9.0 + 11.0)) * smoothstep(-0.2, 0.2, y);
  // dark silhouettes of branches crossing the opening
  c *= 1.0 - 0.7 * smoothstep(0.05, 0.0, abs(d.x * 0.7 + d.y * 0.5 - 0.42 + 0.1 * n));
  return c;
}

void main(){
  vec3 N = normalize(vObjN);
  vec3 Vo = normalize(vObjCam - vObj);
  vec3 V = normalize(cameraPosition - vWorld);
  float R = ${EYE.r.toFixed(5)};

  float irisR = R * 0.585;
  vec3 albedo;
  float irisMask = 0.0;
  vec2 q = vec2(9.0);
  if (vObj.z > R * 0.55) {
    vec3 rd = refract(-Vo, N, 1.0 / 1.376);
    float t = (R * 0.835 - vObj.z) / min(rd.z, -0.2);
    q = (vObj + rd * t).xy / irisR;
    irisMask = 1.0 - smoothstep(0.93, 1.05, length(q));
  }
  float rr = length(q);
  float th = atan(q.y, q.x);

  // sclera: apes have little white; theirs is a deep warm brown
  vec3 P = vObj / R;
  float limb = length(vObj.xy) / irisR;
  vec3 sclera = mix(vec3(0.0095, 0.0045, 0.0028), vec3(0.046, 0.024, 0.016), smoothstep(1.05, 1.75, limb));
  sclera *= 0.72 + 0.56 * fbm3(P * 6.0);
  float vein = smoothstep(0.055, 0.0, abs(fbm3(P * 9.0 + 4.0) - 0.47));
  sclera = mix(sclera, vec3(0.11, 0.020, 0.012), vein * 0.4 * smoothstep(1.15, 1.9, limb));

  // iris
  vec3 irisCol = vec3(0.0);
  if (irisMask > 0.0) {
    float fib = fbm3(vec3(cos(th) * 11.0, sin(th) * 11.0, rr * 2.6));
    float fib2 = vnoise(vec3(cos(th) * 27.0, sin(th) * 27.0, rr * 6.0 + fib * 3.0));
    irisCol = mix(vec3(0.046, 0.0160, 0.0048), vec3(0.013, 0.0047, 0.0018), smoothstep(0.40, 0.88, rr + (fib - 0.5) * 0.35));
    irisCol *= 0.45 + 1.05 * fib2 * fib2 + 0.5 * fib;
    irisCol += vec3(0.024, 0.0095, 0.0017) * exp(-pow((rr - 0.45) / 0.07, 2.0)) * (0.4 + fib2);
    irisCol *= 1.0 - 0.80 * smoothstep(0.78, 1.0, rr);
    float pupil = smoothstep(0.375, 0.335, rr + (fib2 - 0.5) * 0.025);
    irisCol = mix(irisCol, vec3(0.0016, 0.0010, 0.0008), pupil);
  }
  albedo = mix(sclera, irisCol, irisMask);

  // shade cast by the lids onto the ball
  vec3 hp = normalize(vHeadPos);
  float elev = degrees(asin(clamp(hp.y, -1.0, 1.0)));
  float phi = degrees(atan(hp.x * uSide, hp.z));
  float mid = ${((LID.phiIn + LID.phiOut) / 2).toFixed(2)}, half_ = ${((LID.phiOut - LID.phiIn) / 2).toFixed(2)};
  float tn = clamp((phi - mid) / half_, -1.0, 1.0);
  float tilt = -3.0 + 3.6 * tn;
  float w = max(1.0 - tn * tn, 0.0);
  float mu = tilt + ${LID.upper.toFixed(2)} * pow(w, 0.62) * (1.0 - 0.10 * tn);
  float ml = tilt - ${LID.lower.toFixed(2)} * pow(w, 0.78) * (1.0 + 0.06 * tn);
  float muB = mu - (mu - ml) * 0.86 * uBlink;
  float lidAO = mix(0.16, 1.0, smoothstep(-1.0, 15.0, muB - elev)) * mix(0.45, 1.0, smoothstep(-1.0, 7.0, elev - ml));
  lidAO *= mix(0.45, 1.0, smoothstep(0.0, 0.4, w));

  vec3 Nw = normalize(vRot * N);
  float vis = shadowTaps(uShadowKey, uShadowKeyMat, vWorld + Nw * 0.006, 3.0, 0.002, hash12(gl_FragCoord.xy) * 6.28, 8);
  vis = mix(0.4, 1.0, vis) * canopyDapple(vWorld, uKeyDir);

  // inside the eye the iris catches light on the side away from the source
  vec3 Lo = transpose(vRot) * uKeyDir;
  float caustic = irisMask * pow(max(dot(normalize(vec3(q, 0.35)), normalize(vec3(-Lo.xy, 0.35))), 0.0), 3.0);
  vec3 col = albedo * (uKeyColor * vis * (max(dot(Nw, uKeyDir), 0.0) * 0.24 + 0.04) + ambientLight(Nw) * 0.85);
  col += irisCol * irisMask * caustic * uKeyColor * vis * 0.22;
  col *= lidAO;

  // wet surface: reflections and catch-lights
  vec3 Rv = reflect(-V, Nw);
  float F = 0.028 + 0.972 * pow(1.0 - max(dot(Nw, V), 0.0), 5.0);
  col += eyeEnv(Rv) * F * 1.45 * mix(0.25, 1.0, lidAO);
  col += uKeyColor * ggxSpec(Nw, V, uKeyDir, 0.075, 0.03) * vis * 0.42 * smoothstep(0.35, 0.85, lidAO);
  // one soft "window" of open sky, the glint that makes the eye feel alive
  vec3 Wd = normalize(vec3(-0.22, 0.40, 0.89));
  vec3 wx = normalize(cross(vec3(0.0, 1.0, 0.0), Wd));
  vec3 wy = cross(Wd, wx);
  vec2 wp2 = vec2(dot(Rv, wx), dot(Rv, wy));
  float win = smoothstep(0.23, 0.10, length(wp2 * vec2(1.0, 1.4)) + (vnoise(Rv * 24.0) - 0.5) * 0.09) * step(0.0, dot(Rv, Wd));
  col += vec3(1.5, 1.72, 1.9) * win * smoothstep(0.22, 0.7, lidAO) * 1.35;

  // tear film along the lower lid
  float men = exp(-pow((elev - ml - 2.6) / 1.3, 2.0)) * w;
  col += vec3(0.22, 0.24, 0.24) * men * (0.35 + 0.65 * vnoise(vObj * 1400.0)) * (1.0 - uBlink);

  gl_FragColor = vec4(col, 1.0);
}
`;

export function makeEyeMaterial(lights, shared, side) {
  return new THREE.ShaderMaterial({
    uniforms: { ...lights, uBlink: shared.uBlink, uSide: { value: side }, uGaze: { value: new THREE.Matrix3() } },
    vertexShader: EYE_VERT,
    fragmentShader: EYE_FRAG,
  });
}
