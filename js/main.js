import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import Lenis from 'lenis';

/* ------------------------------------------------------------------ *
 *  Lab 01: one object. Scroll is the only timeline in this file.
 * ------------------------------------------------------------------ */

const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const canvas = document.querySelector('#stage');

/* ---------- scroll ---------- */

const lenis = new Lenis({
  lerp: reduceMotion ? 1 : 0.085,
  wheelMultiplier: 1,
  smoothWheel: !reduceMotion,
});

let scrollProgress = 0;

// Phone URL bars change innerHeight mid-scroll. Cache the height and only
// refresh it on a real resize (width change, desktop window drag), so a bar
// appearing or hiding never nudges progress and therefore never moves the camera.
let viewH = innerHeight;
let trackH = document.documentElement.scrollHeight;
let lastW = innerWidth;

function refreshMetrics() {
  viewH = innerHeight;
  trackH = document.documentElement.scrollHeight;
}

function readProgress() {
  // pin the last frame exactly when the page is actually at its end, then use
  // the cached track height so a shifting URL bar cannot drag the camera around
  const liveMax = document.documentElement.scrollHeight - innerHeight;
  if (liveMax > 0 && scrollY >= liveMax - 2) {
    scrollProgress = 1;
    return;
  }
  const max = trackH - viewH;
  scrollProgress = max > 0 ? Math.min(1, Math.max(0, scrollY / max)) : 0;
}

/* ---------- pointer ---------- */

const pointer = { x: 0, y: 0, tx: 0, ty: 0 };

addEventListener('pointermove', (e) => {
  pointer.tx = (e.clientX / innerWidth) * 2 - 1;
  pointer.ty = (e.clientY / innerHeight) * 2 - 1;
}, { passive: true });

/* ---------- renderer ---------- */

let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
} catch (err) {
  document.body.classList.add('no-3d');
  console.error('WebGL unavailable', err);
}

if (renderer) {
  const dpr = Math.min(devicePixelRatio || 1, innerWidth < 760 ? 1.75 : 1.75);
  renderer.setPixelRatio(dpr);
  renderer.setSize(innerWidth, innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.06;

  /* ---------- backdrop: full-screen shader ---------- */

  const bgScene = new THREE.Scene();
  const bgCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  const bgMat = new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uRes: { value: new THREE.Vector2(innerWidth, innerHeight) },
      uTime: { value: 0 },
      uPointer: { value: new THREE.Vector2(0, 0) },
      uProgress: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      varying vec2 vUv;
      uniform vec2 uRes;
      uniform vec2 uPointer;
      uniform float uTime;
      uniform float uProgress;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      float fbm(vec2 p) {
        float value = 0.0;
        float amp = 0.5;
        for (int i = 0; i < 4; i++) {
          value += amp * noise(p);
          p *= 2.02;
          amp *= 0.5;
        }
        return value;
      }

      void main() {
        vec2 p = (gl_FragCoord.xy * 2.0 - uRes) / uRes.y;
        float t = uTime * 0.035 + uProgress * 1.6;

        // domain warp: two passes, this is the expensive-looking part
        vec2 q = vec2(fbm(p * 1.5 + vec2(0.0, t)), fbm(p * 1.5 + vec2(4.7, -t)));
        vec2 r = vec2(
          fbm(p * 2.1 + 3.4 * q + vec2(1.7, 9.2) + t * 1.3),
          fbm(p * 2.1 + 3.4 * q + vec2(8.3, 2.8) - t * 1.1)
        );
        float f = fbm(p * 1.3 + 2.6 * r);

        vec3 amber = vec3(0.886, 0.663, 0.294);
        vec3 ink = vec3(0.028, 0.027, 0.031);

        // column of warmth behind the object, drifts with progress
        float column = exp(-pow((p.x - 0.55 + uProgress * 0.5) * 1.05, 2.0));
        float cloud = smoothstep(0.25, 0.95, f) * column;

        vec3 col = ink + amber * cloud * 0.34;

        // pointer light, soft falloff
        vec2 mp = uPointer * vec2(1.0, -1.0);
        float d = length((p - mp * 0.55) * vec2(0.85, 1.15));
        col += amber * exp(-d * 1.9) * 0.10;

        // horizon glow, low and wide
        col += vec3(0.09, 0.07, 0.05) * exp(-abs(p.y + 0.75) * 2.2);

        // vignette
        col *= 1.0 - 0.62 * smoothstep(0.45, 1.85, length(p));

        // faint grain in-shader, then CSS grain on top of the whole page
        float g = (hash(gl_FragCoord.xy + fract(uTime) * 91.0) - 0.5) * 0.022;
        col += g;

        gl_FragColor = vec4(max(col, 0.0), 1.0);
      }
    `,
  });

  const bgQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), bgMat);
  bgQuad.frustumCulled = false;
  bgScene.add(bgQuad);

  /* ---------- main scene ---------- */

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(36, innerWidth / innerHeight, 0.1, 60);
  camera.position.set(0, 0.1, 6.6);

  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.05).texture;
  scene.environmentIntensity = 0.7;

  // the one object: faceted, metal, no texture
  const monolith = new THREE.Mesh(
    new THREE.CylinderGeometry(0.9, 0.9, 2.6, 6, 12, false),
    new THREE.MeshPhysicalMaterial({
      color: 0x101014,
      metalness: 1,
      roughness: 0.11,
      clearcoat: 1,
      clearcoatRoughness: 0.18,
      envMapIntensity: 1.5,
      flatShading: true,
    })
  );

  const group = new THREE.Group();
  group.add(monolith);

  // hairline amber ring at the base, the only saturated element
  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(1.32, 0.005, 6, 180),
    new THREE.MeshBasicMaterial({ color: 0xe2a94b, transparent: true, opacity: 0.55 })
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = -1.34;
  group.add(ring);

  // a second, wider ring, dimmer, gives the eye a floor
  const ring2 = new THREE.Mesh(
    new THREE.TorusGeometry(1.9, 0.003, 6, 180),
    new THREE.MeshBasicMaterial({ color: 0xe2a94b, transparent: true, opacity: 0.2 })
  );
  ring2.rotation.x = -Math.PI / 2;
  ring2.position.y = -1.36;
  group.add(ring2);

  scene.add(group);

  const key = new THREE.PointLight(0xffb15c, 42, 0, 2);
  key.position.set(2.4, 1.6, 2.2);
  scene.add(key);

  const rim = new THREE.PointLight(0x7f9dff, 26, 0, 2);
  rim.position.set(-2.6, -0.6, 1.2);
  scene.add(rim);

  const back = new THREE.PointLight(0xe2a94b, 18, 0, 2);
  back.position.set(-0.4, 0.3, -3.2);
  scene.add(back);

  // camera-follow fill: keeps the front face readable from any scroll angle
  const fill = new THREE.PointLight(0xffd9a8, 26, 0, 2);
  scene.add(fill);


  /* ---------- scroll keyframes ---------- */

  const KEYS = [
    { p: 0.00, cam: [0.00, 0.10, 6.6], rot: [0.02, 0.00], focus: -0.85 },
    { p: 0.32, cam: [-0.75, 0.50, 5.2], rot: [0.06, 1.15], focus: -0.95 },
    { p: 0.66, cam: [0.70, 0.95, 4.4], rot: [-0.05, 2.35], focus: -1.00 },
    { p: 1.00, cam: [0.15, 0.20, 4.4], rot: [0.03, 3.15], focus: -0.90 },
  ];

  const smooth = (t) => t * t * (3 - 2 * t);

  function sample(progress) {
    let a = KEYS[0];
    let b = KEYS[KEYS.length - 1];
    for (let i = 0; i < KEYS.length - 1; i++) {
      if (progress >= KEYS[i].p && progress <= KEYS[i + 1].p) {
        a = KEYS[i];
        b = KEYS[i + 1];
        break;
      }
    }
    const span = b.p - a.p || 1;
    const t = smooth(Math.min(1, Math.max(0, (progress - a.p) / span)));
    const mix = (x, y) => x + (y - x) * t;
    return {
      cam: [mix(a.cam[0], b.cam[0]), mix(a.cam[1], b.cam[1]), mix(a.cam[2], b.cam[2])],
      rot: [mix(a.rot[0], b.rot[0]), mix(a.rot[1], b.rot[1])],
      focus: mix(a.focus, b.focus),
    };
  }

  /* ---------- hud ---------- */

  const hud = document.querySelector('#hud');
  const hudFps = document.querySelector('#hud-fps');
  const hudDraws = document.querySelector('#hud-draws');
  const hudProgress = document.querySelector('#hud-progress');
  document.querySelector('#hud-engine').textContent = 'three.js r' + THREE.REVISION;

  addEventListener('keydown', (e) => {
    if (e.key === 'd' || e.key === 'D') hud.hidden = !hud.hidden;
  });

  /* ---------- loop ---------- */

  const clock = new THREE.Clock();
  let frames = 0;
  let hudClock = 0;

  function frame() {
    const dt = Math.min(clock.getDelta(), 0.05);
    const time = clock.elapsedTime;

    lenis.raf(time * 1000);
    readProgress();

    // pointer inertia
    pointer.x += (pointer.tx - pointer.x) * Math.min(1, dt * 3.2);
    pointer.y += (pointer.ty - pointer.y) * Math.min(1, dt * 3.2);

    const k = sample(scrollProgress);

    // portrait: pull back, centre the object, lift it above the text block
    const narrow = innerWidth / innerHeight < 0.9;
    const camZ = k.cam[2] + (narrow ? 2.1 : 0);
    const focusX = narrow ? 0 : k.focus;
    const lookY = narrow ? -0.62 : k.cam[1] * 0.35 - pointer.y * 0.06;

    camera.position.set(k.cam[0] * (narrow ? 0.35 : 1), k.cam[1], camZ);
    camera.lookAt(focusX, lookY, 0);

    // fill light rides with the camera, a touch high and off to one side
    fill.position.set(
      camera.position.x + 0.9,
      camera.position.y + 1.2,
      camera.position.z - 0.6
    );

    group.rotation.y = k.rot[1] + pointer.x * 0.14 + (reduceMotion ? 0 : Math.sin(time * 0.22) * 0.05);
    group.rotation.x = k.rot[0] + pointer.y * 0.06 + (reduceMotion ? 0 : Math.cos(time * 0.17) * 0.02);
    group.position.y = reduceMotion ? 0 : Math.sin(time * 0.55) * 0.045;

    ring.rotation.z = time * (reduceMotion ? 0 : 0.06);
    ring2.rotation.z = -time * (reduceMotion ? 0 : 0.04);

    bgMat.uniforms.uTime.value = time;
    bgMat.uniforms.uPointer.value.set(pointer.x, pointer.y);
    bgMat.uniforms.uProgress.value = scrollProgress;

    renderer.autoClear = true;
    renderer.render(bgScene, bgCamera);
    renderer.autoClear = false;
    renderer.clearDepth();
    renderer.render(scene, camera);

    // hud
    frames++;
    hudClock += dt;
    if (hudClock > 0.5) {
      hudFps.textContent = Math.round(frames / hudClock);
      hudDraws.textContent = renderer.info.render.calls;
      hudProgress.textContent = scrollProgress.toFixed(2);
      frames = 0;
      hudClock = 0;
    }
  }

  renderer.setAnimationLoop(frame);

  /* ---------- resize ---------- */

  function resize() {
    const w = canvas.clientWidth || innerWidth;
    const h = canvas.clientHeight || innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    bgMat.uniforms.uRes.value.set(w, h);

    // refresh only on a real resize: width change (orientation, window drag)
    // or a height jump too big to be a phone URL bar (those are 60-120px)
    const widthChanged = Math.abs(innerWidth - lastW) > 1;
    const bigHeightChange = Math.abs(innerHeight - viewH) > 260;
    if (widthChanged || bigHeightChange) {
      refreshMetrics();
    }
    lastW = innerWidth;
  }

  addEventListener('resize', resize);
  if ('ResizeObserver' in window) new ResizeObserver(resize).observe(canvas);
  resize();

  // sanity handle for the dev bench
  window.__lab = { THREE, renderer, scene, camera, get progress() { return scrollProgress; } };
}

/* ---------- reveals ---------- */

const io = new IntersectionObserver((entries) => {
  for (const entry of entries) {
    if (entry.isIntersecting) {
      entry.target.classList.add('in');
      io.unobserve(entry.target);
    }
  }
}, { threshold: 0.25 });

document.querySelectorAll('.reveal').forEach((el, i) => {
  el.style.transitionDelay = `${Math.min(i * 70, 420)}ms`;
  io.observe(el);
});

/* ---------- nav: keep the active link honest as you scroll ---------- */

const navLinks = [...document.querySelectorAll('.links a')];
const sections = navLinks
  .map((a) => document.querySelector(a.getAttribute('href')))
  .filter(Boolean);

let navTick = false;

function updateNav() {
  navTick = false;
  const mid = innerHeight / 2;
  let best = null;
  let bestDist = Infinity;
  for (const section of sections) {
    const r = section.getBoundingClientRect();
    if (r.bottom < 0 || r.top > innerHeight) continue;
    const dist = Math.abs(r.top + r.height / 2 - mid);
    if (dist < bestDist) {
      bestDist = dist;
      best = section;
    }
  }
  if (!best) return;
  navLinks.forEach((a) => a.classList.toggle('is-active', a.getAttribute('href') === '#' + best.id));
}

addEventListener('scroll', () => {
  if (navTick) return;
  navTick = true;
  requestAnimationFrame(updateNav);
}, { passive: true });

updateNav();

requestAnimationFrame(() => readProgress());