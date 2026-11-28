// Boot, render loop and controls.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { LightRig } from './render/lighting.js';
import { PostPipeline } from './render/post.js';
import { buildOrangutan } from './orangutan/orangutan.js';
import { Performer } from './orangutan/rig.js';
import { buildEnvironment } from './env/environment.js';
import { Director, SHOTS } from './camera/director.js';

const params = new URLSearchParams(location.search);
const shotMode = params.has('shot'); // deterministic frames, no animation loop
const loader = document.getElementById('loader');
const bar = document.querySelector('#bar i');
const status = document.getElementById('status');

const nextFrame = () => new Promise((r) => setTimeout(r, 16));
async function step(label, f) {
  status.textContent = label;
  bar.style.width = `${Math.round(f * 100)}%`;
  await nextFrame();
}

async function boot() {
  const renderer = new THREE.WebGLRenderer({ antialias: false, alpha: false, powerPreference: 'high-performance' });
  if (!renderer.capabilities.isWebGL2) throw new Error('This scene needs WebGL 2.');
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.setClearColor(0x0a1006, 1);
  document.body.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(26, innerWidth / innerHeight, 0.08, 90);
  const lights = new LightRig();

  const density = Math.min(1.4, Math.max(0.25, Number(params.get('hair')) || 1));
  const ape = await buildOrangutan(lights, step, density);
  scene.add(ape.group);
  const env = await buildEnvironment(renderer, lights, ape.shared, ape, step);
  scene.add(env.group);

  await step('Focusing the lens', 0.99);
  const post = new PostPipeline(renderer, lights);
  const performer = new Performer(ape);
  const director = new Director(camera, ape);

  // ------------------------------------------------------------ resolution
  // The internal render is capped at a pixel budget and adapts to the GPU.
  const quality = params.get('quality') || 'auto';
  const budget = quality === '4k' ? 3840 * 2160 : quality === 'low' ? 1600 * 900 : 2560 * 1440;
  let scale = 1;
  let bufW = 1, bufH = 1;
  let capturing = false;
  const resize = () => {
    if (capturing) return;
    const w = innerWidth, h = innerHeight;
    const dpr = quality === '4k' ? Math.max(devicePixelRatio, 3840 / w) : devicePixelRatio;
    const ratio = Math.min(dpr, Math.sqrt(budget / (w * h))) * scale;
    renderer.setPixelRatio(ratio);
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    const v = renderer.getDrawingBufferSize(new THREE.Vector2());
    bufW = v.x; bufH = v.y;
    post.setSize(bufW, bufH);
    ape.shared.uResolution.value.set(bufW, bufH);
  };
  addEventListener('resize', resize);
  resize();

  let frameNo = 0;
  const renderFrame = (time, { shadows = true } = {}) => {
    lights.uniforms.uTime.value = time;
    ape.shared.uFrame.value = frameNo++ % 256;
    env.update(time);
    scene.updateMatrixWorld();
    if (shadows) lights.renderShadows(renderer, scene);
    post.focus = director.focus;
    post.aperture = director.aperture;
    post.render(scene, camera, {
      time, overlay: env.overlay,
      onBeforeOverlay: (depth, d, w, h) => {
        const u = env.moteUniforms;
        u.uDepth.value = depth; u.uRes.value.set(w, h); u.uHeight.value = h;
        u.uNear.value = d.uNear.value; u.uFar.value = d.uFar.value;
        u.uFocus.value = d.uFocus.value; u.uAperture.value = d.uAperture.value; u.uMaxCoc.value = d.uMaxCoc.value;
      },
    });
  };

  // deterministic still of a composed shot, accumulated over several frames
  const composeStill = (index, u = 0.5, time = 4.0, { blink = 0 } = {}) => {
    director.cinematic = false;
    director.index = index;
    director.frame(u, time, 0);
    performer.still(camera, director.shot.follow, blink);
    director.focus = director.focusTarget(u);
    director.aperture = director.shot.aperture;
  };
  const accumulate = (time, frames) => {
    post.resetHistory();
    post.stillCount = 0;
    for (let i = 0; i < frames; i++) renderFrame(time, { shadows: i === 0 });
    post.stillCount = -1;
  };

  // ------------------------------------------------------------ interaction
  const orbit = new OrbitControls(camera, renderer.domElement);
  orbit.enableDamping = true;
  orbit.dampingFactor = 0.07;
  orbit.minDistance = 0.5;
  orbit.maxDistance = 7.5;
  orbit.minPolarAngle = 0.35;
  orbit.maxPolarAngle = 2.15;
  orbit.enabled = false;
  let free = false, paused = false, clock = 0;

  const hud = document.getElementById('hud');
  const toast = document.getElementById('toast');
  let toastTimer = 0;
  const say = (msg, ms = 2600) => {
    toast.textContent = msg;
    toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('show'), ms);
  };
  const buttons = {};
  const button = (id, label, fn) => {
    const b = document.createElement('button');
    b.textContent = label;
    b.onclick = () => { fn(); b.blur(); };
    hud.appendChild(b);
    buttons[id] = b;
  };
  const gap = () => hud.appendChild(Object.assign(document.createElement('span'), { className: 'gap' }));
  const sync = () => {
    if (!buttons.orbit) return;
    SHOTS.forEach((s, i) => buttons[s.id].classList.toggle('on', !free && director.index === i));
    buttons.cine.classList.toggle('on', !free && director.cinematic);
    buttons.orbit.classList.toggle('on', free);
  };
  const choose = (i) => {
    free = false; orbit.enabled = false; director.cinematic = false;
    director.cut(i, clock); sync();
  };
  const playCinematic = () => {
    free = false; orbit.enabled = false; director.cinematic = true;
    director.cut(director.index, clock); sync();
  };
  const freeOrbit = () => {
    free = true; director.cinematic = false; orbit.enabled = true;
    orbit.target.copy(director.at);
    orbit.update();
    say('Drag to orbit, scroll to zoom, right-drag to pan. Focus follows the eyes.');
    sync();
  };
  director.onCut = () => { post.resetHistory(); sync(); };

  const download = (blob, name) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  };

  let recorder = null;
  const still4K = async () => {
    if (capturing || recorder) return;
    capturing = true;
    say('Exposing a 3840 × 2160 frame…', 8000);
    await nextFrame();
    const aspect = camera.aspect;
    const wide = innerWidth >= innerHeight;
    const W = wide ? 3840 : 2160, H = wide ? 2160 : 3840;
    renderer.setPixelRatio(1);
    renderer.setSize(W, H, false);
    camera.aspect = W / H;
    camera.updateProjectionMatrix();
    post.samples = 4;
    post.dispose(); post.width = 0;
    post.setSize(W, H);
    ape.shared.uResolution.value.set(W, H);
    accumulate(lights.uniforms.uTime.value, 32);
    renderer.domElement.toBlob((blob) => {
      download(blob, `orangutan-4k-${director.shot.id}.png`);
      camera.aspect = aspect;
      post.samples = 2;
      post.dispose(); post.width = 0;
      capturing = false;
      resize();
      say('Saved the 4K frame');
    }, 'image/png');
  };

  const record = () => {
    if (recorder) { recorder.stop(); return; }
    if (!window.MediaRecorder) { say('Recording is not supported in this browser'); return; }
    const stream = renderer.domElement.captureStream(30);
    const type = ['video/webm;codecs=vp9', 'video/webm', 'video/mp4'].find((m) => MediaRecorder.isTypeSupported(m));
    const chunks = [];
    recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 40_000_000 });
    recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    recorder.onstop = () => {
      download(new Blob(chunks, { type }), `orangutan.${type.includes('mp4') ? 'mp4' : 'webm'}`);
      recorder = null;
      buttons.rec.textContent = 'Record (R)';
      buttons.rec.classList.remove('on');
      say('Saved the recording');
    };
    recorder.start(500);
    buttons.rec.textContent = 'Stop recording (R)';
    buttons.rec.classList.add('on');
  };

  SHOTS.forEach((s, i) => button(s.id, `${i + 1}  ${s.label}`, () => choose(i)));
  gap();
  button('cine', 'Cinematic (C)', playCinematic);
  button('orbit', 'Free orbit (O)', freeOrbit);
  gap();
  button('still', '4K still (P)', still4K);
  button('rec', 'Record (R)', record);
  button('hide', 'Hide (H)', () => hud.classList.add('hidden'));

  let idle = 0;
  const wake = () => {
    clearTimeout(idle);
    document.body.style.cursor = '';
    idle = setTimeout(() => { if (!free) { hud.classList.add('hidden'); document.body.style.cursor = 'none'; } }, 4200);
  };
  addEventListener('pointermove', () => { hud.classList.remove('hidden'); wake(); });

  addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key.toLowerCase();
    const n = Number(k);
    if (n >= 1 && n <= SHOTS.length) choose(n - 1);
    else if (k === 'c') playCinematic();
    else if (k === 'o') freeOrbit();
    else if (k === 'p') still4K();
    else if (k === 'r') record();
    else if (k === 'h') hud.classList.toggle('hidden');
    else if (k === 'f') (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen());
    else if (k === ' ') { paused = !paused; say(paused ? 'Paused' : 'Rolling'); e.preventDefault(); }
  });

  // ------------------------------------------------------------ loop
  let last = performance.now(), fade = 0;
  let acc = 0, accN = 0, settle = 0;
  const stats = { frames: 0, time: 0 };
  const loop = (now) => {
    requestAnimationFrame(loop);
    if (capturing) { last = now; return; }
    const raw = Math.max(0, (now - last) / 1000);
    last = now;
    const dt = Math.min(raw, 0.05);
    stats.frames++; stats.time += raw;
    if (!paused) clock += dt;
    if (free) {
      orbit.update();
      director.eyeDistance();
      const eyeD = director.depthOf(director._eye.clone());
      director.eyeDistance();
      const near = director._eye.distanceTo(orbit.target) < 0.6;
      const tgtD = camera.position.distanceTo(orbit.target);
      director.focus += ((near ? eyeD : tgtD) - director.focus) * Math.min(1, dt * 6);
      director.aperture = 20;
    } else {
      director.update(clock, dt);
    }
    performer.update(clock, paused ? 0 : dt, camera);
    fade = Math.min(1, fade + dt / 1.6);
    post.m.grade.uniforms.uFade.value = fade * fade * (3 - 2 * fade);
    renderFrame(clock, { shadows: frameNo % 2 === 0 });

    // adaptive resolution: trade pixels for a steady frame rate
    if (quality === 'auto' && clock > 7 && !document.hidden && raw < 0.25 && !recorder) {
      acc += raw; accN++; settle += raw;
      if (accN >= 45) {
        const avg = acc / accN;
        acc = 0; accN = 0;
        if (settle > 3) {
          // never below 70 % of the budget: past that, softness costs more than it buys
          if (avg > 1 / 27 && scale > 0.7) { scale = Math.max(0.7, scale - 0.1); resize(); settle = 0; }
          else if (avg < 1 / 50 && scale < 1) { scale = Math.min(1, scale + 0.1); resize(); settle = 0; }
        }
      }
    }
  };

  window.__app = {
    renderer, scene, camera, lights, ape, env, post, director, performer, shots: SHOTS,
    renderFrame, composeStill, accumulate, stats,
    get resolution() { return [bufW, bufH, scale]; },
    get clock() { return clock; },
    // used by automated screenshots: "portrait", "eyes@0.8", ...
    snapshot(name, frames = 20) {
      const [id, at] = String(name).split('@');
      const i = Math.max(0, SHOTS.findIndex((s) => s.id === id));
      composeStill(i, at === undefined ? 0.5 : Number(at), 4.0);
      accumulate(4.0, frames);
    },
  };

  // warm up shaders so the first visible frame does not stutter
  composeStill(0, 0);
  renderFrame(0);
  post.resetHistory();
  director.cinematic = true;
  director.cut(0, 0);

  bar.style.width = '100%';
  loader.classList.add('done');
  if (shotMode) loader.style.display = 'none';
  else {
    setTimeout(() => loader.remove(), 1400);
    hud.classList.remove('hidden');
    wake();
    requestAnimationFrame((t) => { last = t; loop(t); });
  }
  window.__ready = true;
}

boot().catch((err) => {
  console.error(err);
  status.textContent = `Could not start: ${err.message}`;
  window.__failed = true;
});
