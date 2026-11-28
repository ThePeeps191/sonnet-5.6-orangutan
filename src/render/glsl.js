// Shared GLSL: every material in the scene is lit by exactly this code so the
// ape, the fur, the bark, the leaves and the haze all sit in the same light.

export const NOISE = /* glsl */ `
float hash11(float p){ p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float hash13(vec3 p3){ p3 = fract(p3 * 0.1031); p3 += dot(p3, p3.zyx + 31.32); return fract((p3.x + p3.y) * p3.z); }
float vnoise(vec3 x){
  vec3 i = floor(x), f = fract(x); f = f*f*(3.0-2.0*f);
  return mix(mix(mix(hash13(i+vec3(0,0,0)), hash13(i+vec3(1,0,0)), f.x),
                 mix(hash13(i+vec3(0,1,0)), hash13(i+vec3(1,1,0)), f.x), f.y),
             mix(mix(hash13(i+vec3(0,0,1)), hash13(i+vec3(1,0,1)), f.x),
                 mix(hash13(i+vec3(0,1,1)), hash13(i+vec3(1,1,1)), f.x), f.y), f.z);
}
float fbm3(vec3 p){ float a = 0.5, s = 0.0; for(int i=0;i<4;i++){ s += a*vnoise(p); p = p*2.03 + 17.1; a *= 0.5; } return s; }
`;

// same look as vnoise/fbm3, read from a small 3D lattice texture
export const TEXNOISE = /* glsl */ `
precision highp sampler3D;
uniform sampler3D uNoise3;
float tnoise(vec3 x){
  vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return textureLod(uNoise3, (i + f + 0.5) / 32.0, 0.0).r;
}
float tfbm(vec3 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++){ s += a * tnoise(p); p = p * 2.03 + 17.1; a *= 0.5; } return s; }
`;

// Light uniforms + helpers usable in both vertex and fragment stages.
export const LIGHTING = /* glsl */ `
uniform vec3 uKeyDir, uKeyColor;
uniform vec3 uRimDir, uRimColor;
uniform vec3 uFillDir, uFillColor;
uniform vec3 uSkyColor, uHorizonColor, uGroundColor;
uniform highp sampler2DShadow uShadowKey;
uniform highp sampler2DShadow uShadowRim;
uniform mat4 uShadowKeyMat, uShadowRimMat;
uniform float uShadowTexel;
uniform sampler2D uGobo;
uniform float uTime;
uniform vec3 uHeroCenter;
uniform vec3 uFogColor, uFogSunColor;
uniform float uFogDensity;
uniform float uExposureScale;

vec3 ambientLight(vec3 n){
  vec3 c = mix(uHorizonColor, uSkyColor, smoothstep(0.0, 1.0, n.y));
  c = mix(c, uGroundColor, smoothstep(0.0, 1.0, -n.y));
  float f = max(dot(n, uFillDir) * 0.6 + 0.4, 0.0);
  return c + uFillColor * f * f;
}

// moving patches of sun that have squeezed through the canopy
float canopyDapple(vec3 wp, vec3 L){
  vec3 r = normalize(cross(L, vec3(0.0, 0.0, 1.0)));
  vec3 u = cross(r, L);
  vec2 q = vec2(dot(wp, r), dot(wp, u));
  float sway = sin(uTime * 0.43) * 0.006 + sin(uTime * 1.1 + q.x * 3.0) * 0.0025;
  float a = textureLod(uGobo, q * 0.30 + vec2(sway, uTime * 0.0006), 0.0).r;
  float b = textureLod(uGobo, q * 0.92 - vec2(sway * 1.7, 0.0), 0.0).g;
  float v = smoothstep(0.44, 0.66, a * 0.68 + b * 0.32);
  vec3 d = (wp - uHeroCenter) * vec3(1.0, 0.85, 1.0);
  float hero = exp(-dot(d, d) * 4.2);
  v = mix(v, max(v, 0.74 + 0.26 * smoothstep(0.35, 0.6, b)), hero);
  return mix(0.07, 1.0, v);
}

const vec2 POISSON[12] = vec2[12](
  vec2(-0.326,-0.406), vec2(-0.840,-0.074), vec2(-0.696, 0.457), vec2(-0.203, 0.621),
  vec2( 0.962,-0.195), vec2( 0.473,-0.480), vec2( 0.519, 0.767), vec2( 0.185,-0.893),
  vec2( 0.507, 0.064), vec2( 0.896, 0.412), vec2(-0.322,-0.933), vec2(-0.792,-0.598));

float shadowTaps(highp sampler2DShadow map, mat4 m, vec3 wp, float radius, float bias, float ang, int taps){
  vec4 sc = m * vec4(wp, 1.0);
  vec3 p = sc.xyz / sc.w;
  if (p.x <= 0.0 || p.x >= 1.0 || p.y <= 0.0 || p.y >= 1.0 || p.z >= 1.0) return 1.0;
  float c = cos(ang), s = sin(ang);
  mat2 R = mat2(c, s, -s, c);
  float sum = 0.0;
  for (int i = 0; i < taps; i++){
    vec2 o = R * POISSON[i] * radius * uShadowTexel;
    sum += texture(map, vec3(p.xy + o, p.z - bias));
  }
  return sum / float(taps);
}

vec3 fogTint(vec3 dir){
  float s = pow(max(dot(dir, uRimDir * vec3(1.0, 0.55, 1.0)) , 0.0), 3.0);
  vec3 c = mix(uFogColor * 0.42, uFogColor, smoothstep(-0.35, 0.12, dir.y));
  c = mix(c, uFogColor * 1.55, smoothstep(0.12, 0.6, dir.y));
  return c + uFogSunColor * s;
}

vec3 applyFog(vec3 col, vec3 wp, vec3 cam){
  vec3 v = wp - cam;
  float dist = length(v);
  vec3 dir = v / max(dist, 1e-4);
  float heroD = distance(wp, uHeroCenter);
  float d = max(heroD - 1.5, 0.0);
  float low = 1.0 + 0.7 * smoothstep(0.2, -2.5, wp.y);
  float f = 1.0 - exp(-d * uFogDensity * low);
  return mix(col, fogTint(dir), f);
}
`;

// GGX specular, energy-reasonable and cheap
export const BRDF = /* glsl */ `
float ggxSpec(vec3 N, vec3 V, vec3 L, float rough, float F0){
  vec3 H = normalize(L + V);
  float nl = max(dot(N, L), 0.0), nv = max(dot(N, V), 1e-3), nh = max(dot(N, H), 0.0), vh = max(dot(V, H), 0.0);
  float a = rough * rough, a2 = a * a;
  float den = nh * nh * (a2 - 1.0) + 1.0;
  float D = a2 / (3.14159 * den * den);
  float k = a * 0.5;
  float G = 0.25 / ((nl * (1.0 - k) + k) * (nv * (1.0 - k) + k));
  float F = F0 + (1.0 - F0) * pow(1.0 - vh, 5.0);
  return D * G * F * nl;
}
`;

// Mikkelsen: perturb a normal from a scalar height field using derivatives
export const BUMP = /* glsl */ `
vec3 bumpNormal(vec3 N, vec3 wp, float h){
  vec3 dpx = dFdx(wp), dpy = dFdy(wp);
  float hx = dFdx(h), hy = dFdy(h);
  vec3 r1 = cross(dpy, N), r2 = cross(N, dpx);
  float det = dot(dpx, r1);
  vec3 g = sign(det) * (hx * r1 + hy * r2);
  return normalize(abs(det) * N - g);
}
`;
