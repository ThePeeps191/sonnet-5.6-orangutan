// Camera-facing hair ribbons with a Marschner-style three-lobe shading model.
// Lighting is evaluated per vertex (eleven samples along each long strand).
import * as THREE from 'three';
import { NOISE, LIGHTING } from '../render/glsl.js';

const VERT = /* glsl */ `
attribute vec4 aTan;
attribute vec4 aRoot;
attribute vec4 aColor;
attribute vec4 aLight;
attribute vec3 aExtra;
uniform float uJaw, uBreath, uWind, uWidthScale;
uniform vec2 uResolution;
uniform float uIsDepth;
out vec3 vColor;
out float vAlpha;
${NOISE}
${LIGHTING}

float gauss(float x, float s){ return exp(-0.5 * x * x / (s * s)) / (s * 2.5066); }

void main(){
  float t = aLight.w;
  float side = sign(aTan.w);
  vec3 p = position;
  vec3 n = normalize(aRoot.xyz);
  float rnd = aColor.a;

  p.y -= uJaw * aExtra.z * 0.0052;
  p += n * aExtra.y * uBreath * 0.0065;

  vec4 wp = modelMatrix * vec4(p, 1.0);
  // a slow breeze: whole locks drift together, tips flutter
  float gust = 0.55 + 0.45 * sin(uTime * 0.37 + wp.x * 1.7) * sin(uTime * 0.23 + 1.3);
  float a = uTime * 1.35 + wp.x * 7.0 + wp.y * 9.0 + wp.z * 6.0;
  vec3 sway = vec3(sin(a) + 0.35 * sin(a * 2.7 + rnd * 6.0), 0.25 * sin(a * 1.9 + rnd * 9.0), 0.7 * cos(a * 0.83));
  wp.xyz += sway * t * t * 0.0033 * gust * uWind * smoothstep(0.0006, 0.0003, 0.0007 - aExtra.x * 0.8);

  vec3 T = normalize(mat3(modelMatrix) * aTan.xyz);
  vec3 N = normalize(mat3(modelMatrix) * n);
  vec3 toCam = isOrthographic ? vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]) : cameraPosition - wp.xyz;
  float dist = length(toCam);
  vec3 V = toCam / dist;
  vec3 S = normalize(cross(T, V));

  float width = aExtra.x * uWidthScale;
  float pixel = isOrthographic ? 0.0 : 2.0 * dist / (projectionMatrix[1][1] * uResolution.y);
  float minW = pixel * 1.15;
  float alpha = aRoot.w * 2.0;
  if (width < minW) {
    float cov = width / minW;
    // judge each strand by its root width, so one choice holds along its length
    float baseCov = cov / max(1.0 - 0.82 * pow(t, 2.2), 0.18);
    float rootW = aExtra.x / max(1.0 - 0.82 * pow(t, 2.2), 0.18);
    // very fine down fades with distance instead of turning into a dot screen
    float fine = 1.0 - smoothstep(0.00015, 0.00026, rootW);
    // far away, draw fewer but more solid strands: a crowd of faint ones reads as gauze
    float keep = mix(clamp(baseCov * 1.45, 0.42, 1.0), 1.0, fine);
    float pick = fract(rnd * 7.31 + aRoot.x * 13.7 + aRoot.y * 5.3);   // per-strand constants only
    // a soft hand-over, so strands never pop while the camera moves
    float present = keep >= 0.999 ? 1.0 : smoothstep(pick - 0.09, pick + 0.09, keep);
    alpha *= clamp(mix(cov * 2.1, cov * cov * 2.2, fine) / keep, 0.0, 1.0) * present;
    width = present > 0.0 ? minW : 0.0;
  }
  alpha *= 1.0 - smoothstep(0.82, 1.0, t) * 0.50;
  wp.xyz += S * side * width * 0.5;
  gl_Position = projectionMatrix * viewMatrix * wp;
  vAlpha = alpha;

  if (uIsDepth > 0.5) { vColor = vec3(0.0); return; }

  vec3 albedo = aColor.rgb * aColor.rgb;
  // fake cylindrical roundness across the ribbon
  vec3 Nc = normalize(cross(S, T));
  if (dot(Nc, V) < 0.0) Nc = -Nc;

  float sinV = clamp(dot(T, V), -0.999, 0.999);
  float thV = asin(sinV);
  vec3 col = vec3(0.0);
  float jitter = (rnd - 0.5) * 0.12;

  for (int i = 0; i < 2; i++) {
    vec3 L = i == 0 ? uKeyDir : uRimDir;
    vec3 Lc = i == 0 ? uKeyColor : uRimColor;
    float baked = i == 0 ? aLight.x : aLight.y;
    float vis = i == 0
      ? shadowTaps(uShadowKey, uShadowKeyMat, wp.xyz + L * 0.016, 3.0, 0.0009, rnd * 6.28, 2)
      : shadowTaps(uShadowRim, uShadowRimMat, wp.xyz + L * 0.016, 3.0, 0.0009, rnd * 6.28, 2);
    vis *= canopyDapple(wp.xyz, L);
    float sinL = clamp(dot(T, L), -0.999, 0.999);
    float thL = asin(sinL);
    float thH = 0.5 * (thL + thV);
    float cosD = cos(0.5 * (thL - thV));

    float R = gauss(thH + 0.075 + jitter, 0.105);
    float TRT = gauss(thH - 0.14 - jitter, 0.175);
    float TT = gauss(thH - 0.03, 0.20);

    vec3 lp = L - T * sinL, vp = V - T * sinV;
    float cosPhi = dot(lp, vp) / max(length(lp) * length(vp), 1e-4);
    float back = pow(clamp(0.5 - 0.5 * cosPhi, 0.0, 1.0), 3.0);
    float front = 0.5 + 0.5 * cosPhi;

    float kk = sqrt(max(1.0 - sinL * sinL, 0.0));
    float volume = clamp(dot(N, L) * 0.55 + 0.45, 0.0, 1.0);
    float shadow = vis * baked * mix(0.52, 1.0, smoothstep(0.12, 0.72, aLight.z));   // shade between locks

    vec3 tint = pow(albedo, vec3(0.74));   // transmitted light stays red-dominant
    vec3 s = vec3(0.0);
    s += mix(vec3(0.85, 0.66, 0.50), tint, 0.45) * R * (0.0028 + 0.0060 * front) * (0.4 + volume);
    s += albedo * tint * TRT * 0.185 * (0.35 + 0.65 * front) * (0.4 + volume);
    s += tint * TT * back * (i == 0 ? 0.24 : 0.50);
    s *= cosD;
    s += albedo * kk * (0.030 + 0.215 * volume * volume);
    col += Lc * s * shadow;
    // multiple scattering keeps shadowed fur warm instead of black
    col += Lc * albedo * albedo * 0.11 * sqrt(max(baked, 0.0)) * vis * (0.3 + 0.7 * volume);
  }

  float ao = aLight.z;
  vec3 amb = ambientLight(normalize(N * 0.75 + vec3(0.0, 0.45, 0.0) + Nc * 0.35));
  col += albedo * amb * ao * (0.18 + 0.82 * ao) * 1.0;
  float graze = pow(1.0 - abs(sinV), 2.0);
  col += sqrt(albedo) * ambientLight(reflect(-V, Nc)) * 0.034 * ao * graze;
  // roots sit in their own shade
  col *= mix(0.48, 1.0, smoothstep(0.0, 0.42, t));

  vColor = applyFog(col, wp.xyz, cameraPosition);
}
`;

const FRAG = /* glsl */ `
uniform float uFrame, uDither;
in vec3 vColor;
in float vAlpha;
${NOISE}
void main(){
  // dither the 4-step coverage; temporal accumulation resolves it to smooth alpha
  float n = hash12(gl_FragCoord.xy + fract(uFrame * 0.618034) * 431.0) - 0.5;
  float a = clamp(vAlpha + n * uDither * step(vAlpha, 0.97), 0.0, 1.0);
  gl_FragColor = vec4(vColor, a);
}
`;

const DEPTH_FRAG = /* glsl */ `
in float vAlpha;
void main(){ if (vAlpha < 0.3) discard; gl_FragColor = vec4(1.0); }
`;

export function makeFurMaterial(lights, shared) {
  const uniforms = {
    ...lights,
    uJaw: shared.uJaw,
    uBreath: shared.uBreath,
    uWind: shared.uWind,
    uResolution: shared.uResolution,
    uWidthScale: { value: 1.0 },
    uIsDepth: { value: 0 },
    uFrame: shared.uFrame,
    uDither: shared.uDither,
  };
  const material = new THREE.ShaderMaterial({
    uniforms, vertexShader: VERT, fragmentShader: FRAG, side: THREE.DoubleSide,
  });
  material.alphaToCoverage = true;
  return material;
}
