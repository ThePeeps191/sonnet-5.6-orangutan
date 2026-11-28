// Performance: breathing, unhurried head turns, saccades with eye contact,
// natural blinks and the occasional slow chew.
import * as THREE from 'three';
import { HEAD_ORIGIN } from './body.js';
import { mulberry32, snoise, clamp, smooth } from '../lib/noise.js';

const PIVOT = new THREE.Vector3(0, -0.075, -0.045); // base of the skull, head space

export class Performer {
  constructor(ape) {
    this.ape = ape;
    this.rnd = mulberry32(20261128);
    this.yaw = 0; this.pitch = 0; this.roll = 0;
    this.vy = 0; this.vp = 0; this.vr = 0;
    this.goal = { yaw: 0.06, pitch: 0.0, roll: 0.0, follow: 0.4 };
    this.nextHead = 5.5;
    this.nextGaze = 2.2;
    this.gazeOffset = new THREE.Vector2();
    this.gazeToCamera = true;
    this.eyeYaw = [0, 0]; this.eyePitch = [0, 0];
    this.nextBlink = 2.8; this.blinkStart = -10; this.blinkLen = 0.3; this.double = false;
    this.nextChew = 11; this.chewStart = -100; this.chewLen = 4;
    this._v = new THREE.Vector3(); this._w = new THREE.Vector3();
  }

  // how far the head must turn so the face points toward the camera
  camAngles(camera) {
    const g = this.ape.group;
    const local = g.worldToLocal(this._v.copy(camera.position));
    const dx = local.x - HEAD_ORIGIN[0], dy = local.y - HEAD_ORIGIN[1], dz = local.z - HEAD_ORIGIN[2];
    return { yaw: Math.atan2(dx, dz), pitch: -Math.atan2(dy, Math.hypot(dx, dz)) };
  }

  pose(yaw, pitch, roll, lift) {
    const head = this.ape.head;
    head.rotation.set(pitch, yaw, roll, 'YXZ');
    const p = this._w.copy(PIVOT).applyEuler(head.rotation);
    head.position.set(HEAD_ORIGIN[0] + PIVOT.x - p.x, HEAD_ORIGIN[1] + PIVOT.y - p.y + lift, HEAD_ORIGIN[2] + PIVOT.z - p.z);
  }

  gaze(camera, dt, instant = false) {
    this.ape.head.updateMatrixWorld(true);
    this.ape.eyes.forEach((e, i) => {
      const t = e.socket.worldToLocal(this._v.copy(camera.position));
      let yaw = Math.atan2(t.x, t.z), pitch = -Math.atan2(t.y, Math.hypot(t.x, t.z));
      if (!this.gazeToCamera) { yaw = -e.side * 0.14 + this.gazeOffset.x; pitch = this.gazeOffset.y; }
      else { yaw += this.gazeOffset.x * 0.12; pitch += this.gazeOffset.y * 0.12; }
      yaw = clamp(yaw, -0.36, 0.36); pitch = clamp(pitch, -0.17, 0.22);
      const k = instant ? 1 : 1 - Math.exp(-dt / 0.035);
      this.eyeYaw[i] += (yaw - this.eyeYaw[i]) * k;
      this.eyePitch[i] += (pitch - this.eyePitch[i]) * k;
      e.eye.rotation.set(this.eyePitch[i], this.eyeYaw[i], 0, 'YXZ');
      e.eye.updateMatrix();
      e.mat.uniforms.uGaze.value.setFromMatrix4(e.eye.matrix);
    });
  }

  // deterministic pose for stills: head part-turned to the lens, steady eye contact
  still(camera, follow = 0.45, blink = 0, yawBias = 0) {
    const a = this.camAngles(camera);
    this.yaw = clamp(a.yaw * follow + yawBias, -0.34, 0.34);
    this.pitch = clamp(a.pitch * follow * 0.5 + 0.035, -0.10, 0.12);
    this.roll = -this.yaw * 0.10;
    this.vy = this.vp = this.vr = 0;
    this.pose(this.yaw, this.pitch, this.roll, 0);
    this.gazeToCamera = true;
    this.gazeOffset.set(0, 0);
    this.gaze(camera, 0, true);
    const s = this.ape.shared;
    s.uBlink.value = blink; s.uJaw.value = 0; s.uBreath.value = 0.35;
  }

  update(t, dt, camera) {
    const rnd = this.rnd, s = this.ape.shared;
    const breath = Math.pow(0.5 + 0.5 * Math.sin(t * 1.38 + 0.4 * Math.sin(t * 0.21)), 1.4);
    s.uBreath.value = breath;

    if (t > this.nextHead) {
      const r = rnd();
      if (r < 0.46) this.goal = { yaw: (rnd() - 0.5) * 0.06, pitch: 0.02 + (rnd() - 0.5) * 0.05, roll: (rnd() - 0.5) * 0.07, follow: 0.62 };
      else if (r < 0.64) this.goal = { yaw: 0.16 + rnd() * 0.14, pitch: (rnd() - 0.3) * 0.08, roll: -0.05 * rnd(), follow: 0.1 };
      else if (r < 0.82) this.goal = { yaw: -0.14 - rnd() * 0.14, pitch: (rnd() - 0.5) * 0.08, roll: 0.06 * rnd(), follow: 0.1 };
      else if (r < 0.91) this.goal = { yaw: 0.12, pitch: 0.14, roll: 0.04, follow: 0.15 };
      else this.goal = { yaw: -0.1 + rnd() * 0.2, pitch: -0.09, roll: 0.03, follow: 0.25 };
      this.nextHead = t + 3.5 + rnd() * 5.5;
    }
    const a = this.camAngles(camera);
    const ty = clamp(this.goal.yaw + a.yaw * this.goal.follow, -0.34, 0.34);
    const tp = clamp(this.goal.pitch + a.pitch * this.goal.follow * 0.35, -0.12, 0.15);
    const spring = (x, v, target) => {
      const w = 2.5; // critically damped, heavy and deliberate
      v += ((target - x) * w * w - 2 * w * v) * dt;
      return [x + v * dt, v];
    };
    [this.yaw, this.vy] = spring(this.yaw, this.vy, ty);
    [this.pitch, this.vp] = spring(this.pitch, this.vp, tp);
    [this.roll, this.vr] = spring(this.roll, this.vr, this.goal.roll);
    this.pose(
      this.yaw + snoise(t * 0.31, 1.7, 0) * 0.012,
      this.pitch + snoise(t * 0.27, 7.1, 0) * 0.009 - breath * 0.006,
      this.roll, breath * 0.0028);

    if (t > this.nextGaze) {
      this.gazeToCamera = rnd() < 0.58;
      this.gazeOffset.set((rnd() - 0.5) * 0.36, (rnd() - 0.45) * 0.18);
      this.nextGaze = t + 0.5 + rnd() * rnd() * 3.4;
      if (Math.abs(this.gazeOffset.x) > 0.14 && rnd() < 0.3) this.nextBlink = Math.min(this.nextBlink, t + 0.04);
    }
    this.gaze(camera, dt);

    if (t > this.nextBlink) {
      this.blinkStart = t;
      this.blinkLen = rnd() < 0.12 ? 0.9 : 0.24 + rnd() * 0.12;
      this.nextBlink = t + (rnd() < 0.14 ? this.blinkLen + 0.1 : 2.4 + rnd() * 5.0);
    }
    const bp = (t - this.blinkStart) / this.blinkLen;
    s.uBlink.value = bp >= 0 && bp <= 1 ? smooth(0, 0.34, bp) * smooth(1.0, 0.5, bp) : 0.04 + 0.04 * Math.max(0, snoise(t * 0.4, 0, 3));

    if (t > this.nextChew) {
      this.chewStart = t; this.chewLen = 2.5 + rnd() * 3.5;
      this.nextChew = t + this.chewLen + 8 + rnd() * 16;
    }
    const cp = (t - this.chewStart) / this.chewLen;
    const env = cp >= 0 && cp <= 1 ? smooth(0, 0.15, cp) * smooth(1, 0.8, cp) : 0;
    s.uJaw.value = env * Math.pow(Math.max(0, Math.sin(t * 7.4)), 1.4) * 0.75;

    s.uWind.value = 0.8 + 0.45 * snoise(t * 0.17, 3.3, 0);
  }
}
