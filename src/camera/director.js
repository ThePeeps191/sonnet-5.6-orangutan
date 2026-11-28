// The camera operator: a set of composed telephoto shots with slow dolly
// moves, handheld micro-motion and focus pulls, like wildlife footage.
import * as THREE from 'three';
import { snoise, lerp, smooth } from '../lib/noise.js';

// orbit-style placement: azimuth/elevation in degrees around a look-at point
const around = (at, az, el, dist) => {
  const a = (az * Math.PI) / 180, e = (el * Math.PI) / 180;
  return [at[0] + Math.sin(a) * Math.cos(e) * dist, at[1] + Math.sin(e) * dist, at[2] + Math.cos(a) * Math.cos(e) * dist];
};
const key = (at, az, el, dist, fov) => ({ at, pos: around(at, az, el, dist), fov });

export const SHOTS = [
  {
    id: 'portrait', label: 'Portrait', length: 13, follow: 0.55, focus: 'eyes', aperture: 24,
    from: key([-0.090, 0.705, 0.12], 27, 3.5, 2.74, 26.5), to: key([-0.060, 0.735, 0.13], 17, 2.0, 2.44, 26.5),
  },
  {
    id: 'eyes', label: 'Eye contact', length: 10, follow: 0.62, focus: 'eyes', aperture: 17,
    from: key([0.000, 0.862, 0.19], -19, 1.0, 1.22, 21), to: key([0.002, 0.868, 0.20], -9, 0.5, 0.98, 21),
  },
  {
    id: 'habitat', label: 'Habitat', length: 14, follow: 0.5, focus: 'eyes', aperture: 15,
    from: key([-0.42, 0.56, -0.08], 33, 7.0, 4.85, 30), to: key([-0.24, 0.62, -0.02], 13, 3.5, 4.05, 30),
  },
  {
    id: 'hands', label: 'Hands', length: 11, follow: 0.25, focus: 'rack', rack: [0.235, 0.335, 0.37], aperture: 21,
    from: key([0.190, 0.395, 0.30], 43, 12, 1.30, 22), to: key([0.150, 0.455, 0.29], 28, 8, 1.22, 23),
  },
  {
    id: 'canopy', label: 'Canopy light', length: 12, follow: 0.35, focus: 'eyes', aperture: 22,
    from: key([-0.16, 0.80, 0.10], -48, -17, 2.20, 27), to: key([-0.10, 0.84, 0.12], -31, -12, 1.95, 27),
  },
  {
    id: 'profile', label: 'Profile', length: 11, follow: 0.18, focus: 'eyes', aperture: 24,
    from: key([0.00, 0.80, 0.14], 69, 3, 1.95, 23), to: key([0.00, 0.82, 0.16], 55, 5, 1.80, 23),
  },
];

export class Director {
  constructor(camera, ape) {
    this.camera = camera;
    this.ape = ape;
    this.index = 0;
    this.start = 0;
    this.cinematic = true;
    this.focus = 2.4;
    this.aperture = 24;
    this.at = new THREE.Vector3();
    this._eye = new THREE.Vector3();
    this._v = new THREE.Vector3();
    this.onCut = () => {};
  }

  get shot() { return SHOTS[this.index]; }

  cut(i, t) {
    this.index = (i + SHOTS.length) % SHOTS.length;
    this.start = t;
    this.snap = true;
    this.onCut(this.index);
  }

  frame(u, t, handheld) {
    const s = this.shot, c = this.camera;
    const e = u * u * (3 - 2 * u) * 0.65 + u * 0.35;
    const p = s.from.pos.map((v, i) => lerp(v, s.to.pos[i], e));
    const at = s.from.at.map((v, i) => lerp(v, s.to.at[i], e));
    const dist = Math.hypot(p[0] - at[0], p[1] - at[1], p[2] - at[2]);
    const h = handheld * dist * 0.0016;
    c.position.set(p[0] + snoise(t * 0.33, 0.5, 0) * h, p[1] + snoise(t * 0.29, 4.5, 0) * h, p[2] + snoise(t * 0.25, 9.5, 0) * h);
    this.at.set(at[0] + snoise(t * 0.41, 14.5, 0) * h * 0.8, at[1] + snoise(t * 0.37, 19.5, 0) * h * 0.8, at[2]);
    let fov = lerp(s.from.fov, s.to.fov, e);
    // keep the composition on narrow (portrait) screens
    const aspect = c.aspect;
    if (aspect < 1.6) fov = (2 * Math.atan(Math.tan((fov * Math.PI) / 360) * Math.min(2.4, Math.pow(1.6 / aspect, 0.85))) * 180) / Math.PI;
    c.fov = fov;
    c.lookAt(this.at);
    c.updateProjectionMatrix();
    c.updateMatrixWorld();
  }

  eyeDistance() {
    this.ape.head.updateMatrixWorld(true);
    this._eye.set(0, 0.021, 0.086);
    this.ape.head.localToWorld(this._eye);
    return this.camera.position.distanceTo(this._eye);
  }

  // distance along the view axis, which is what the lens focuses on
  depthOf(point) {
    this.camera.getWorldDirection(this._v);
    return point.sub(this.camera.position).dot(this._v);
  }

  focusTarget(u) {
    this.eyeDistance();
    const eyes = this.depthOf(this._eye.clone());
    const s = this.shot;
    if (s.focus === 'rack') {
      const near = this.depthOf(new THREE.Vector3(...s.rack));
      return lerp(near, eyes, smooth(0.52, 0.68, u));
    }
    return eyes;
  }

  progress(t) { return Math.min(1, Math.max(0, (t - this.start) / this.shot.length)); }

  update(t, dt) {
    if (this.cinematic && t - this.start > this.shot.length) this.cut(this.index + 1, t);
    let u = this.progress(t);
    if (!this.cinematic) {
      // when a single shot is held, breathe slowly back and forth along the move
      const k = (t - this.start) / (this.shot.length * 1.6);
      u = 0.5 - 0.5 * Math.cos(k * Math.PI);
    }
    this.frame(u, t, 1);
    const target = this.focusTarget(u);
    this.focus = this.snap ? target : this.focus + (target - this.focus) * (1 - Math.exp(-dt / 0.22));
    this.snap = false;
    this.aperture = this.shot.aperture;
  }
}
