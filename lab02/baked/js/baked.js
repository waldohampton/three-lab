import * as THREE from 'three';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createBook } from '../../js/book.js';
import Lenis from 'lenis';

/* ------------------------------------------------------------------ *
 *  Lab 02b: the same stage as Lab 02, with its light already in a
 *  texture. The stage is drawn by one unlit basic material. The object
 *  keeps the live sky, the live sun and its own shadow map, because it
 *  is the part that swaps.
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

// No composer on this page, so there is no render target to lose MSAA to:
// the default framebuffer's antialias flag is live again.
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.6));
renderer.setSize(canvas.clientWidth || innerWidth, canvas.clientHeight || innerHeight, false);
renderer.toneMapping = THREE.AgXToneMapping;
renderer.toneMappingExposure = 0.9;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.VSMShadowMap;
renderer.setClearColor(0xefece5, 1);

/* ---------- scene ---------- */

// three draws scene.background with a material that is not tone mapped: the
// composer's OutputPass used to be what tone mapped it. This page has no
// composer, so the gradient is tone mapped here, with the same AgX curve, and
// the background material samples the result unchanged. Without it the sky
// renders about 40 levels brighter than lab02's.
const AGX = {
  srgbTo2020: [[0.6274, 0.0691, 0.0164], [0.3293, 0.9195, 0.0880], [0.0433, 0.0113, 0.8956]],
  inset: [
    [0.856627153315983, 0.137318972929847, 0.11189821299995],
    [0.0951212405381588, 0.761241990602591, 0.0767994186031903],
    [0.0482516061458583, 0.101439036467562, 0.811302368396859],
  ],
  outset: [
    [1.1271005818144368, -0.1413297634984383, -0.14132976349843826],
    [-0.11060664309660323, 1.157823702216272, -0.11060664309660294],
    [-0.016493938717834573, -0.016493938717834257, 1.2519364065950405],
  ],
  rec2020ToSrgb: [[1.6605, -0.1246, -0.0182], [-0.5876, 1.1329, -0.1006], [-0.0728, -0.0083, 1.1187]],
  minEv: -12.47393,
  maxEv: 4.026069,
};

const mul = (m, v) => [
  m[0][0] * v[0] + m[1][0] * v[1] + m[2][0] * v[2],
  m[0][1] * v[0] + m[1][1] * v[1] + m[2][1] * v[2],
  m[0][2] * v[0] + m[1][2] * v[1] + m[2][2] * v[2],
];

const srgbToLinear = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const linearToSrgb = (c) => (c <= 0.0031308 ? c * 12.92 : Math.pow(c, 0.41666) * 1.055 - 0.055);

function agxSrgb(r, g, b, exposure) {
  let c = mul(AGX.srgbTo2020, [r * exposure, g * exposure, b * exposure]);
  c = mul(AGX.inset, c);
  c = c.map((v) => {
    const x = (Math.log2(Math.max(v, 1e-10)) - AGX.minEv) / (AGX.maxEv - AGX.minEv);
    return Math.min(1, Math.max(0, x));
  });
  c = c.map((x) => {
    const x2 = x * x;
    const x4 = x2 * x2;
    return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
  });
  c = mul(AGX.outset, c);
  c = c.map((v) => Math.pow(Math.max(0, v), 2.2));
  c = mul(AGX.rec2020ToSrgb, c);
  return c.map((v) => linearToSrgb(Math.min(1, Math.max(0, v))));
}

const scene = new THREE.Scene();
scene.background = backdrop();
scene.fog = new THREE.Fog(0xe9e7df, 10, 42);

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
  g.addColorStop(1.00, '#e9e7df');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  const img = ctx.getImageData(0, 0, W, H);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const out = agxSrgb(srgbToLinear(d[i] / 255), srgbToLinear(d[i + 1] / 255), srgbToLinear(d[i + 2] / 255), 0.9);
    const n = (Math.random() - 0.5) * 3;
    d[i] = Math.max(0, Math.min(255, Math.round(out[0] * 255) + n));
    d[i + 1] = Math.max(0, Math.min(255, Math.round(out[1] * 255) + n));
    d[i + 2] = Math.max(0, Math.min(255, Math.round(out[2] * 255) + n));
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

const PLINTH_TOP = 0.24;

/* ---------- no contact decal here ---------- */

// Lab 02 fakes the contact darkening with a radial decal because a VSM shadow
// map is too soft to carry it. This bake has the real thing: the scan occludes
// the sky and the sun in Cycles, so its own shadow darkens the seam. Adding the
// decal on top measured 5 to 30 levels too dark. It is gone, with one less draw.

/* ---------- lights: the same two, for the object only ---------- */

const sun = new THREE.DirectionalLight(0xfff2dc, 3.6);
sun.position.set(-4.5, 7.0, 6.0);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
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

const bounce = new THREE.DirectionalLight(0xc2d6ff, 0.4);
bounce.position.set(5, 3, -4);
scene.add(bounce);

/* ---------- the stage, from the bake ---------- */

const STAGE_TEX = {
  chair: '../assets/stage/stage_chair.png',
  pot: '../assets/stage/stage_pot.png',
  book: '../assets/stage/stage_book.png',
};

const texLoader = new THREE.TextureLoader();
const stageMaps = {};

function loadStageMap(id) {
  return new Promise((resolve, reject) => {
    texLoader.load(STAGE_TEX[id], (tex) => {
      // display referred: the PNG already holds the AgX result, so the page
      // must not tone map it twice. sRGB in, same bytes out.
      tex.colorSpace = THREE.SRGBColorSpace;
      // glTF UVs already put the origin top left: flipping here samples the
      // atlas upside down and the plinth reads the floor texels.
      tex.flipY = false;
      tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
      tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
      stageMaps[id] = tex;
      resolve(tex);
    }, undefined, reject);
  });
}

const stageMat = new THREE.MeshBasicMaterial({
  map: null,
  toneMapped: false,
  fog: true,
});

async function loadStage() {
  const gltf = await new GLTFLoader().loadAsync('../assets/stage/stage.glb');
  const mesh = gltf.scene.getObjectByProperty('isMesh', true);
  mesh.material = stageMat;
  mesh.castShadow = false;   // its shadow is painted into the map
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  scene.add(gltf.scene);
  return mesh;
}

/* ---------- the scans, normalised exactly as lab02 does ---------- */

const OBJECTS = [
  {
    id: 'chair',
    name: 'chair',
    title: 'Mid century lounge chair, leather and bent wood, 84 cm',
    file: '../assets/chair/mid_century_lounge_chair_1k.gltf',
    height: 0.95,
    env: 1.0,
    lift: 0,
  },
  {
    id: 'pot',
    name: 'brass pot',
    title: 'Hand beaten brass pot, 30 cm, Poly Haven CC0',
    file: '../assets/pot/brass_pot_01_1k.gltf',
    height: 0.66,
    env: 1.9,
    lift: -0.15,
  },
  {
    // built from parts, not a scan: the same module the live build uses, so the
    // flutter is identical. Drawn at 2.33x its real size, and the bake was told that
    id: 'book',
    name: 'open book',
    title: 'Open book, a page in a draught, built from parts',
    normalize: 'max',
    size: 0.70,
    env: 1.0,
    lift: -0.3,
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
        load('../assets/book/page.jpg', true),
        load('../assets/book/page_nor.jpg', false),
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
    api = built.api || null;
  } else {
    const gltf = await new GLTFLoader().loadAsync(spec.file);
    model = gltf.scene;
  }

  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  if (spec.normalize === 'max') {
    model.scale.setScalar((spec.size || spec.height) / (Math.max(size.x, size.y, size.z) || 1));
  } else {
    model.scale.setScalar(spec.height / (size.y || 1));
  }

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
  const map = stageMaps[spec.id];
  if (map) stageMat.map = map;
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
  if (e.key === 'o' || e.key === 'O') cycleObject();
});

/* ---------- scroll keyframes, identical to lab02 ---------- */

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

/* ---------- loop ---------- */

const clock = new THREE.Clock();
let frames = 0;
let hudClock = 0;
let focusY = 0;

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
  const narrow = innerWidth / innerHeight < 0.9;
  const camZ = k.cam[2] + (narrow ? 2.2 : 0);

  camera.position.set(k.cam[0] * (narrow ? 0.3 : 1) + pointer.x * 0.12, k.cam[1], camZ);
  camera.lookAt(
    narrow ? 0 : k.target[0],
    (narrow ? 0.02 : k.target[1]) + focusY,
    narrow ? 0 : k.target[2]
  );

  const live = objects[active];
  if (live && live.api && live.api.update) live.api.update(dt);

  renderer.render(scene, camera);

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
  camera.aspect = w / h;
  camera.updateProjectionMatrix();

  const widthChanged = Math.abs(innerWidth - lastW) > 1;
  const bigHeightChange = Math.abs(innerHeight - viewH) > 260;
  if (widthChanged || bigHeightChange) refreshMetrics();
  lastW = innerWidth;
}

addEventListener('resize', resize);
if ('ResizeObserver' in window) new ResizeObserver(resize).observe(canvas);
resize();

/* ---------- go ---------- */

const pmrem = new THREE.PMREMGenerator(renderer);
pmrem.compileEquirectangularShader();

async function loadSky() {
  const tex = await new RGBELoader().loadAsync('../assets/hdri/kloofendal_1k.hdr');
  tex.mapping = THREE.EquirectangularReflectionMapping;
  scene.environment = pmrem.fromEquirectangular(tex).texture;
  scene.environmentIntensity = 0.5;
  return tex;
}

const loader = document.createElement('div');
loader.className = 'loader';
loader.textContent = 'loading baked stage and scans';
document.body.appendChild(loader);

Promise.all([
  loadSky(),
  loadStage(),
  Promise.all(OBJECTS.map((o) => loadStageMap(o.id))),
  Promise.allSettled(OBJECTS.map(loadObject)),
]).then(([, stageMesh, , results]) => {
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
    THREE, renderer, scene, camera, objects, stage: stageMesh, stageMat, stageMaps,
    cycleObject,
    get progress() { return scrollProgress; },
    setObject: showObject,
  };
}).catch((err) => {
  console.error('lab02b load failed', err);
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