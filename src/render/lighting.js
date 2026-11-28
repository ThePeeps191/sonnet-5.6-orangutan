// Light rig, shared uniforms, canopy "gobo" texture and the two sun shadow maps.
import * as THREE from 'three';
import { mulberry32 } from '../lib/noise.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z).normalize();

function makeGobo(size = 512) {
  const rnd = mulberry32(2024);
  const lattice = (n) => {
    const a = new Float32Array(n * n);
    for (let i = 0; i < a.length; i++) a[i] = rnd();
    return (u, v) => {
      const x = u * n, y = v * n;
      const xi = Math.floor(x), yi = Math.floor(y);
      let fx = x - xi, fy = y - yi;
      fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
      const x0 = xi % n, x1 = (xi + 1) % n, y0 = yi % n, y1 = (yi + 1) % n;
      const t = a[y0 * n + x0] + (a[y0 * n + x1] - a[y0 * n + x0]) * fx;
      const b = a[y1 * n + x0] + (a[y1 * n + x1] - a[y1 * n + x0]) * fx;
      return t + (b - t) * fy;
    };
  };
  const layers = [0, 1].map(() => [lattice(7), lattice(17), lattice(37), lattice(79)]);
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      for (let c = 0; c < 2; c++) {
        const L = layers[c];
        const u = x / size, v = y / size;
        let s = L[0](u, v) * 0.42 + L[1](u, v) * 0.31 + L[2](u, v) * 0.19 + L[3](u, v) * 0.08;
        s = (s - 0.5) * 1.45 + 0.5;
        data[(y * size + x) * 4 + c] = Math.max(0, Math.min(255, s * 255));
      }
      data[(y * size + x) * 4 + 3] = 255;
    }
  }
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

// 32^3 random lattice: one filtered fetch replaces eight hashes of value noise
function makeNoise3(n = 32) {
  const rnd = mulberry32(77);
  const data = new Uint8Array(n * n * n);
  for (let i = 0; i < data.length; i++) data[i] = Math.floor(rnd() * 256);
  const t = new THREE.Data3DTexture(data, n, n, n);
  t.format = THREE.RedFormat;
  t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping;
  t.magFilter = t.minFilter = THREE.LinearFilter;
  t.unpackAlignment = 1;
  t.needsUpdate = true;
  return t;
}

class SunShadow {
  constructor(dir, center, extent, size) {
    this.camera = new THREE.OrthographicCamera(-extent, extent, extent, -extent, 0.5, 12);
    this.camera.position.copy(center).addScaledVector(dir, 6);
    this.camera.lookAt(center);
    this.camera.updateMatrixWorld();
    this.camera.layers.set(1);
    const depth = new THREE.DepthTexture(size, size, THREE.FloatType);
    depth.compareFunction = THREE.LessEqualCompare;
    depth.magFilter = THREE.LinearFilter;
    depth.minFilter = THREE.LinearFilter;
    this.target = new THREE.WebGLRenderTarget(size, size, { depthTexture: depth, type: THREE.UnsignedByteType });
    this.matrix = new THREE.Matrix4()
      .set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
      .multiply(this.camera.projectionMatrix)
      .multiply(this.camera.matrixWorldInverse);
  }
}

export class LightRig {
  constructor() {
    const hero = new THREE.Vector3(-0.05, 0.62, 0.1);
    const keyDir = V(-0.50, 0.66, 0.56);
    const rimDir = V(0.66, 0.50, -0.56);
    this.keyShadow = new SunShadow(keyDir, hero, 1.55, 2048);
    this.rimShadow = new SunShadow(rimDir, hero, 1.55, 2048);
    const u = (value) => ({ value });
    this.uniforms = {
      uKeyDir: u(keyDir),
      uKeyColor: u(new THREE.Color().setRGB(1.0, 0.875, 0.69).multiplyScalar(5.3)),
      uRimDir: u(rimDir),
      uRimColor: u(new THREE.Color().setRGB(1.0, 0.745, 0.43).multiplyScalar(8.4)),
      uFillDir: u(V(0.55, 0.15, 0.82)),
      uFillColor: u(new THREE.Color(0.0, 0.0, 0.0).setRGB(0.40, 0.49, 0.52)),
      uSkyColor: u(new THREE.Color().setRGB(0.62, 0.76, 0.80)),
      uHorizonColor: u(new THREE.Color().setRGB(0.215, 0.285, 0.155)),
      uGroundColor: u(new THREE.Color().setRGB(0.085, 0.090, 0.042)),
      uShadowKey: u(this.keyShadow.target.depthTexture),
      uShadowRim: u(this.rimShadow.target.depthTexture),
      uShadowKeyMat: u(this.keyShadow.matrix),
      uShadowRimMat: u(this.rimShadow.matrix),
      uShadowTexel: u(1 / 2048),
      uGobo: u(makeGobo()),
      uNoise3: u(makeNoise3()),
      uTime: u(0),
      uHeroCenter: u(hero),
      uFogColor: u(new THREE.Color().setRGB(0.100, 0.152, 0.118)),
      uFogSunColor: u(new THREE.Color().setRGB(0.50, 0.37, 0.14)),
      uFogDensity: u(0.074),
      uExposureScale: u(1.0),
    };
    this.casters = [];
  }

  // meshes register with a matching depth-only material
  addCaster(mesh, depthMaterial) {
    mesh.layers.enable(1);
    this.casters.push({ mesh, depthMaterial });
  }

  renderShadows(renderer, scene) {
    const saved = this.casters.map((c) => c.mesh.material);
    this.casters.forEach((c) => { c.mesh.material = c.depthMaterial; });
    const prev = renderer.getRenderTarget();
    for (const s of [this.keyShadow, this.rimShadow]) {
      renderer.setRenderTarget(s.target);
      renderer.clear();
      renderer.render(scene, s.camera);
    }
    renderer.setRenderTarget(prev);
    this.casters.forEach((c, i) => { c.mesh.material = saved[i]; });
  }
}
