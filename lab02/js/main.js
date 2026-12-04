import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { createLens } from './lens.js';
import { createBook } from './book.js';
import Lenis from 'lenis';
import { createSky } from './sky.js';

/* ------------------------------------------------------------------ *
 *  Lab 02: daylight. Real sky, real scans, live shadows.
 *  The difference from Lab 01 is light and assets, not engine.
 * ------------------------------------------------------------------ */

const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const canvas = document.querySelector('#stage');

/* ---------- scroll ---------- */

const lenis = new Lenis({ lerp: reduceMotion ? 1 : 0.085, smoothWheel: !reduceMotion });

let scrollProgress = 0;
let viewH = innerHeight;
let trackH = document.documentElement.scrollHeight;
let lastW = innerWidth;

function refreshMetrics() {
  viewH = innerHeight;
  trackH = document.documentElement.scrollHeight;
}

function readProgress() {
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

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.6));
renderer.setSize(canvas.clientWidth || innerWidth, canvas.clientHeight || innerHeight, false);
renderer.toneMapping = THREE.AgXToneMapping;
renderer.toneMappingExposure = 0.9;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.VSMShadowMap; // soft-edged shadows, closest to daylight
renderer.setClearColor(0xefece5, 1);

/* ---------- scene ---------- */

const scene = new THREE.Scene();
scene.background = backdrop();
scene.fog = new THREE.Fog(0xe9e7df, 10, 42);

// A pale studio gradient, not the sky. The HDRI stays for light and reflection only:
// as a background it is a 5-stop white frame and swallows the subject.
function backdrop() {
  const W = 8;
  const H = 512;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0.00, '#cfdde8');
  g.addColorStop(0.34, '#e2e4e3');
  g.addColorStop(0.50, '#e9e7df');
  g.addColorStop(1.00, '#e9e7df'); // constant below the horizon: the fog colour
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  // dither the gradient by a level or two, or 8-bit banding shows on big screens
  const img = ctx.getImageData(0, 0, W, H);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (Math.random() - 0.5) * 3;
    img.data[i] = Math.max(0, Math.min(255, img.data[i] + n));
    img.data[i + 1] = Math.max(0, Math.min(255, img.data[i + 1] + n));
    img.data[i + 2] = Math.max(0, Math.min(255, img.data[i + 2] + n));
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  return tex;
}

const camera = new THREE.PerspectiveCamera(34, innerWidth / innerHeight, 0.1, 120);
camera.position.set(2.9, 1.8, 4.4);

/* ---------- ground and stage ---------- */

const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(90, 90),
  new THREE.MeshStandardMaterial({ color: 0xada595, roughness: 0.96, metalness: 0 })
);
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);

// The platform is light bamboo flooring. Poly Haven has no CC0 bamboo FLOOR,
// only veneer and wall, so tools/make_bamboo_floor.py draws the plank layout
// from the veneer: twenty 160 mm boards across 3.2 m, staggered joints, seams
// with a groove normal. One atlas for the whole top, repeat 1, so nothing tiles.
const bamboo = new THREE.TextureLoader();
const bambooTop = bamboo.load('./assets/stage/bamboo_floor_diff.jpg');
bambooTop.colorSpace = THREE.SRGBColorSpace;
bambooTop.anisotropy = renderer.capabilities.getMaxAnisotropy();
const bambooNor = bamboo.load('./assets/stage/bamboo_floor_nor.jpg');
const bambooRough = bamboo.load('./assets/stage/bamboo_floor_rough.jpg');

const plinthTop = new THREE.MeshStandardMaterial({
  map: bambooTop,
  normalMap: bambooNor,
  normalScale: new THREE.Vector2(0.95, 0.95),
  roughnessMap: bambooRough,
  roughness: 1,
  metalness: 0,
});
// the edge is a veneered ply side, not more planks: keep it simple and quiet
// the plinth edge stays the pale studio colour: the Cycles bake carries that
// same albedo on the sides, and a tan edge would make lab02b's stage differ
const plinthEdge = new THREE.MeshStandardMaterial({ color: 0xe6dfd0, roughness: 0.9, metalness: 0 });

const plinth = new THREE.Mesh(
  new THREE.BoxGeometry(3.2, 0.24, 3.2),
  // box material order: +x, -x, +y, -y, +z, -z
  [plinthEdge, plinthEdge, plinthTop, plinthEdge, plinthEdge, plinthEdge]
);
plinth.position.y = 0.12;
plinth.castShadow = true;
plinth.receiveShadow = true;
scene.add(plinth);

const PLINTH_TOP = 0.24;

// contact darkening under the chair: the cheapest fix for a floating object
function contactShadow() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(128, 128, 8, 128, 128, 124);
  g.addColorStop(0.00, 'rgba(0,0,0,0.50)');
  g.addColorStop(0.45, 'rgba(0,0,0,0.16)');
  g.addColorStop(1.00, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(c);
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(2.4, 2.4),
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, opacity: 0.5 })
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = PLINTH_TOP + 0.004;
  return mesh;
}

const contact = contactShadow();
scene.add(contact);

/* ---------- lights: one sun and one bounce ---------- */

const sun = new THREE.DirectionalLight(0xfff2dc, 3.6);
sun.position.set(-4.5, 7.0, 6.0);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024); // coarser map plus VSM blur reads as daylight
sun.shadow.camera.near = 0.5;
sun.shadow.camera.far = 40;
sun.shadow.camera.left = -5;
sun.shadow.camera.right = 5;
sun.shadow.camera.top = 5;
sun.shadow.camera.bottom = -5;
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.02;
sun.shadow.radius = 14;
sun.shadow.blurSamples = 24;
scene.add(sun);

// cool bounce from the opposite side, no shadow: cheap, sells the direction
const bounce = new THREE.DirectionalLight(0xc2d6ff, 0.4);
bounce.position.set(5, 3, -4);
scene.add(bounce);

/* ---------- post ---------- */

// MSAA on the composer's own buffer. `antialias: true` on the renderer only ever
// applied to the default framebuffer, and the moment a composer renders the scene
// into a texture that path is gone: the target had zero samples, so every
// silhouette stair-stepped and the chair's wooden rim showed it worst.
const AA_SAMPLES = new URLSearchParams(location.search).get('aa') === '0' ? 0 : 4;
const cssW = canvas.clientWidth || innerWidth;
const cssH = canvas.clientHeight || innerHeight;
const sceneBuffer = new THREE.WebGLRenderTarget(cssW, cssH, {
  type: THREE.HalfFloatType, // linear HDR, the bloom threshold assumes it
  samples: AA_SAMPLES,
});
const composer = new EffectComposer(renderer, sceneBuffer);
composer.renderTarget2.samples = AA_SAMPLES; // clone() has not always carried samples
composer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.6));
composer.addPass(new RenderPass(scene, camera));

const bloom = new UnrealBloomPass(
  new THREE.Vector2(innerWidth, innerHeight),
  0.32,  // strength
  0.6,   // radius
  3.0    // threshold: linear HDR. 1.6 bloomed white paper; 3.0 only metal highlights
);
composer.addPass(bloom);
composer.addPass(new OutputPass());

// Depth of field: the object stays sharp, the plinth and backdrop fall off.
// It owns its `f` key and its slot in the HUD post line; this file only
// hands it the subject and the scroll progress each frame.
const lens = createLens({
  composer, scene, camera,
  state: () => ({ bloom: bloom.enabled, aa: sceneBuffer.samples }),
});

/* ---------- scroll keyframes ---------- */

const KEYS = [
  { p: 0.00, cam: [2.6, 1.65, 3.5], target: [-0.80, 0.80, 0] },
  { p: 0.34, cam: [-2.2, 1.40, 3.1], target: [-0.75, 0.84, 0] },
  { p: 0.68, cam: [-0.95, 0.42, 2.7], target: [-0.70, 0.62, 0] },
  { p: 1.00, cam: [0.80, 1.00, 1.75], target: [-0.65, 0.86, 0] },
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
    target: [mix(a.target[0], b.target[0]), mix(a.target[1], b.target[1]), 0],
  };
}

/* ---------- load: sky first, then the scan ---------- */

const loader = document.createElement('div');
loader.className = 'loader';
loader.textContent = 'loading sky and scans';
document.body.appendChild(loader);

const pmrem = new THREE.PMREMGenerator(renderer);
pmrem.compileEquirectangularShader();

let sky = null;

async function loadSky() {
  sky = await createSky({ renderer, scene, sun, bounce, pmrem });
  return sky;
}

/* ---------- the scans ---------- */

// Everything is normalised by height, so a scan in whatever units the scanner
// happened to use still reads at the right size on the plinth. `lift` nudges the
// camera's focus point for objects that are not as tall as the chair, and
// `contact` sizes the darkening decal underneath.
const OBJECTS = [
  {
    id: 'chair',
    name: 'chair',
    title: 'Mid century lounge chair, leather and bent wood, 84 cm',
    file: './assets/chair/mid_century_lounge_chair_1k.gltf',
    height: 0.95,
    env: 1.0,
    lift: 0,
    contact: 1.15,
  },
  {
    id: 'pot',
    name: 'brass pot',
    title: 'Hand beaten brass pot, 30 cm, Poly Haven CC0',
    file: './assets/pot/brass_pot_01_1k.gltf',
    height: 0.66,
    env: 1.9, // a metal lit only by a 0.5 strength environment goes matte
    lift: -0.15,
    contact: 0.78,
  },
  {
    // No CC0 open book exists, so this one is built: covers, two page blocks and
    // six loose leaves on a curl shader. It is normalised by its widest side, not
    // by height, because height would make a 5 cm book the size of a car.
    id: 'book',
    name: 'open book',
    title: 'Open book, a page in the wind, built from parts',
    normalize: 'max',
    size: 0.70,
    env: 1.0,
    lift: -0.3,
    contact: 1.05,
    // a flat object needs its own framing: the shared camera keys were built
    // around a chair, and a book on the platform is a sliver of them
    cam: { yMul: 1.55, zAdd: -0.95 },
    build: async () => {
      const loader = new THREE.TextureLoader();
      const aniso = renderer.capabilities.getMaxAnisotropy();
      const load = (url, srgb) =>
        new Promise((res, rej) =>
          loader.load(url, (t) => {
            if (srgb) t.colorSpace = THREE.SRGBColorSpace;
            t.anisotropy = aniso;
            res(t);
          }, undefined, rej)
        );
      const [pageMap, pageNormal] = await Promise.all([
        load('./assets/book/page.jpg', true),
        load('./assets/book/page_nor.jpg', false),
      ]);
      return createBook({ pageMap, pageNormal });
    },
  },
];

async function loadObject(spec) {
  let model;
  let api = null;
  if (spec.build) {
    const built = await spec.build();
    model = built.group;
    api = built.api;
  } else {
    const gltf = await new GLTFLoader().loadAsync(spec.file);
    model = gltf.scene;
  }

  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  const widest = Math.max(size.x, size.y, size.z) || 1;
  model.scale.setScalar(
    spec.normalize === 'max' ? (spec.size || 0.6) / widest : spec.height / (size.y || 1)
  );

  const scaledBox = new THREE.Box3().setFromObject(model);
  const center = scaledBox.getCenter(new THREE.Vector3());
  model.position.x -= center.x;
  model.position.z -= center.z;
  model.position.y += PLINTH_TOP - scaledBox.min.y;

  model.traverse((child) => {
    if (!child.isMesh) return;
    child.castShadow = true;
    child.receiveShadow = true;
    const mats = Array.isArray(child.material) ? child.material : [child.material];
    for (const m of mats) {
      if (!m) continue;
      m.envMapIntensity = spec.env;
      if (m.map) m.map.anisotropy = renderer.capabilities.getMaxAnisotropy();
    }
  });

  model.visible = false;
  scene.add(model);
  return { spec, model, api };
}

/* ---------- swapping objects ---------- */

// Both scans are loaded up front and left in memory, so a swap is a visibility
// flip, not a fetch. The canvas dips for 170ms so the change does not pop.
const objects = [];
let active = 0;
let swapping = false;
const switchBtn = document.querySelector('#object-switch');
const objectName = document.querySelector('#object-name');

function showObject(index) {
  active = (index + objects.length) % objects.length;
  objects.forEach((o, i) => { o.model.visible = i === active; });
  const spec = objects[active].spec;
  objectName.textContent = spec.name;
  switchBtn.title = spec.title;
  switchBtn.setAttribute('aria-label', `Object: ${spec.title}. Press to load the next one.`);
  contact.scale.setScalar(spec.contact / 2.4);
}

function cycleObject() {
  if (swapping || objects.length < 2) return;
  swapping = true;
  canvas.classList.add('is-swapping');
  setTimeout(() => {
    showObject(active + 1);
    requestAnimationFrame(() => {
      canvas.classList.remove('is-swapping');
      swapping = false;
    });
  }, reduceMotion ? 0 : 170);
}

switchBtn.addEventListener('click', cycleObject);

/* ---------- hud ---------- */

const hud = document.querySelector('#hud');
const hudFps = document.querySelector('#hud-fps');
const hudDraws = document.querySelector('#hud-draws');
const hudTris = document.querySelector('#hud-tris');
document.querySelector('#hud-engine').textContent = 'three.js r' + THREE.REVISION;

addEventListener('keydown', (e) => {
  if (e.key === 'd' || e.key === 'D') hud.hidden = !hud.hidden;
  if (e.key === 'p' || e.key === 'P') {
    bloom.enabled = !bloom.enabled;
    lens.sync();
  }
  // flip AA on and off while looking at an edge: samples live on the render
  // target, so the buffer has to be rebuilt for the change to take
  if (e.key === 'a' || e.key === 'A') {
    const next = sceneBuffer.samples > 0 ? 0 : (AA_SAMPLES || 4);
    sceneBuffer.samples = next;
    composer.renderTarget2.samples = next;
    sceneBuffer.dispose();
    composer.renderTarget2.dispose();
    lens.sync();
  }
  if (e.key === 'o' || e.key === 'O') cycleObject();
});
lens.sync();

/* ---------- loop ---------- */

const clock = new THREE.Clock();
let frames = 0;
let hudClock = 0;
let focusY = 0; // eases toward the active object's lift when you swap
// per object camera framing, eased so a swap does not cut
const camEase = { yMul: 1, zAdd: 0 };

function frame() {
  const dt = Math.min(clock.getDelta(), 0.05);
  const time = clock.elapsedTime;

  lenis.raf(time * 1000);
  readProgress();

  pointer.x += (pointer.tx - pointer.x) * Math.min(1, dt * 3.0);
  pointer.y += (pointer.ty - pointer.y) * Math.min(1, dt * 3.0);

  const spec = objects[active] ? objects[active].spec : null;
  const lift = spec ? spec.lift : 0;
  focusY += (lift - focusY) * Math.min(1, dt * 5.0);

  const k = sample(scrollProgress);
  if (sky) sky.update(scrollProgress);
  const narrow = innerWidth / innerHeight < 0.9;
  // portrait: pull back and aim low, so the object sits above the text block
  const camZ = k.cam[2] + (narrow ? 2.2 : 0);

  // the active object can pull the camera closer and lower without touching the
  // scroll keys, which is how a 6 cm book gets a frame it can live in
  const want = (spec && spec.cam) || {};
  const ease = Math.min(1, dt * 3);
  camEase.yMul += ((want.yMul ?? 1) - camEase.yMul) * ease;
  camEase.zAdd += ((want.zAdd ?? 0) - camEase.zAdd) * ease;
  const camY = k.cam[1] * camEase.yMul;

  camera.position.set(k.cam[0] * (narrow ? 0.3 : 1) + pointer.x * 0.12, camY, camZ + camEase.zAdd);
  camera.lookAt(
    narrow ? 0 : k.target[0],
    (narrow ? 0.02 : k.target[1]) + focusY,
    narrow ? 0 : k.target[2]
  );

  // per object animation: the book flutters on time while scroll drives the camera
  const live = objects[active];
  if (live && live.api && live.api.update) live.api.update(dt);

  // hold the focus plane on the active object, whichever one that is
  lens.update(dt, live && live.model, scrollProgress);

  composer.render();

  frames++;
  hudClock += dt;
  if (hudClock > 0.5) {
    hudFps.textContent = Math.round(frames / hudClock);
    hudDraws.textContent = renderer.info.render.calls;
    hudTris.textContent = (renderer.info.render.triangles / 1000).toFixed(1) + 'k';
    frames = 0;
    hudClock = 0;
  }
}

/* ---------- resize ---------- */

function resize() {
  const w = canvas.clientWidth || innerWidth;
  const h = canvas.clientHeight || innerHeight;
  renderer.setSize(w, h, false);
  composer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();

  // a phone URL bar is 60-120px: ignore it, keep the cached metrics
  const widthChanged = Math.abs(innerWidth - lastW) > 1;
  const bigHeightChange = Math.abs(innerHeight - viewH) > 260;
  if (widthChanged || bigHeightChange) refreshMetrics();
  lastW = innerWidth;
}

addEventListener('resize', resize);
if ('ResizeObserver' in window) new ResizeObserver(resize).observe(canvas);
resize();

/* ---------- go ---------- */

Promise.all([loadSky(), Promise.allSettled(OBJECTS.map(loadObject))])
  .then(([, results]) => {
    for (const r of results) {
      if (r.status === 'fulfilled') objects.push(r.value);
      else console.error('scan failed to load', r.reason);
    }
    if (!objects.length) throw new Error('no scans loaded');
    showObject(0);
    switchBtn.disabled = objects.length < 2;
    loader.remove();
    renderer.setAnimationLoop(frame);
    window.__lab = {
      THREE, renderer, scene, camera, composer, bloom, lens, sky, objects, cycleObject,
      get progress() { return scrollProgress; },
      setObject: showObject,
    };
  })
  .catch((err) => {
    console.error('lab02 load failed', err);
    loader.textContent = 'load failed: ' + err.message;
    renderer.setAnimationLoop(frame);
  });

/* ---------- reveals and nav ---------- */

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

const navLinks = [...document.querySelectorAll('.links a')].filter((a) => a.hash);
const sections = navLinks.map((a) => document.querySelector(a.hash)).filter(Boolean);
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
    if (dist < bestDist) { bestDist = dist; best = section; }
  }
  if (!best) return;
  navLinks.forEach((a) => a.classList.toggle('is-active', a.hash === '#' + best.id));
}

addEventListener('scroll', () => {
  if (navTick) return;
  navTick = true;
  requestAnimationFrame(updateNav);
}, { passive: true });

updateNav();
refreshMetrics();