import * as THREE from 'three';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';

/* ------------------------------------------------------------------ *
 *  Three skies, scrubbed by scroll.
 *
 *  Each HDRI is preloaded and pre-filtered by PMREMGenerator, so all
 *  three are resident before the first frame. Scroll is a timeline:
 *  sun elevation, sun colour, sun intensity, shadow softness, exposure
 *  and environment strength all move continuously. The environment
 *  itself is the one thing three will not blend for us (scene.environment
 *  is a single slot), so the material's IBL lookup is patched to take a
 *  second cubemap and a mix weight. The base slot only changes at the
 *  moment the weight reaches 1, where both textures would render the
 *  same frame, so the swap cannot be seen.
 *
 *  Sun placement comes from the files, not from taste: the brightest
 *  disc in each 1k equirect was measured (azimuth, elevation in degrees
 *  below) and the directional light is put there. The overcast file has
 *  no disc, so its light is set high and dim.
 * ------------------------------------------------------------------ */

const DEG = Math.PI / 180;

function sunDir(azDeg, elDeg) {
  const az = azDeg * DEG;
  const el = elDeg * DEG;
  const c = Math.cos(el);
  return new THREE.Vector3(c * Math.cos(az), Math.sin(el), c * Math.sin(az));
}

// Measured off the 1k HDRIs with a Radiance reader.
// qwantani_morning: disc at az 36.1, el 20.2, peak luminance 127710
// kloofendal_overcast: no disc, peak 5.9, sky is the light
// spruit_sunrise: disc at az 35.8, el 8.0, peak 161520
//
// All three files happen to put the sun at az 36, which lights the subject
// from behind the camera. Each sky is therefore rotated about Y by `yaw`
// before it is pre-filtered, and the lamp takes the same rotation, so the
// shadow lands where the reflection says it should.
export const SKIES = [
  {
    id: 'morning',
    label: 'Soft morning',
    file: './assets/hdri/sky/qwantani_morning_puresky_1k.hdr',
    credit: 'Qwantani Morning (Pure Sky) by Greg Zaal, Poly Haven, CC0',
    yaw: 90,
    sun: { dir: sunDir(36.1 + 90, 20.2), color: 0xffe2bd, intensity: 3.6, radius: 12 },
    exposure: 0.93,
    env: 0.9,
    bounce: { color: 0xc8d9f0, intensity: 0.45 },
    fog: 0xe1e2dc,
    backdrop: 1.0,
  },
  {
    id: 'overcast',
    label: 'Overcast noon',
    file: './assets/hdri/sky/kloofendal_overcast_puresky_1k.hdr',
    credit: 'Kloofendal Overcast (Pure Sky) by Greg Zaal, Poly Haven, CC0',
    yaw: 0,
    // no sun disc in the file: a high, weak lamp stands in for the cloud deck
    sun: { dir: sunDir(33.0, 68.0), color: 0xe6eefc, intensity: 0.3, radius: 34 },
    exposure: 1.04,
    env: 1.2,
    bounce: { color: 0xd6e2f2, intensity: 0.35 },
    fog: 0xe3e5e6,
    backdrop: 1.02,
  },
  {
    id: 'golden',
    label: 'Golden hour',
    file: './assets/hdri/sky/spruit_sunrise_1k.hdr',
    credit: 'Spruit Sunrise by Greg Zaal, Poly Haven, CC0',
    yaw: 100,
    sun: { dir: sunDir(35.8 + 100, 8.0), color: 0xffb271, intensity: 5.2, radius: 7 },
    exposure: 0.82,
    env: 0.8,
    bounce: { color: 0xbcd0ee, intensity: 0.3 },
    fog: 0xe4c7a8,
    backdrop: 0.9,
  },
];

/* ---------- the IBL patch ---------- *
 * r187 samples a PMREM cubemap with textureLod and exposes no hook for
 * a second one. Insert a two-texture sample in envmap_physical_pars and
 * keep the rest of the chunk byte identical.
 */

const CACHE_KEY = 'lab02-sky-blend';

function patchedPhysicalChunk() {
  let chunk = THREE.ShaderChunk.envmap_physical_pars_fragment;
  const sample = 'vec4 labSkySample( vec3 dir, float lod ) {\n' +
    '\t\tvec4 a = textureLod( envMap, dir, lod );\n' +
    '\t\tif ( uSkyMix > 0.0001 ) a = mix( a, textureLod( uSkyEnvB, dir, lod ), uSkyMix );\n' +
    '\t\ta.rgb *= uSkyEnvMul;\n' +
    '\t\treturn a;\n' +
    '\t}\n';
  const head = '#ifdef USE_ENVMAP\nuniform samplerCube uSkyEnvB;\nuniform float uSkyMix;\nuniform float uSkyEnvMul;\n';

  let hits = 0;
  chunk = chunk.replace('textureLod( envMap, envMapRotation * worldNormal, ENVMAP_MAX_LOD )', () => {
    hits++;
    return 'labSkySample( envMapRotation * worldNormal, ENVMAP_MAX_LOD )';
  });
  chunk = chunk.replace('textureLod( envMap, envMapRotation * reflectVec, roughnessToMip( roughness ) )', () => {
    hits++;
    return 'labSkySample( envMapRotation * reflectVec, roughnessToMip( roughness ) )';
  });
  if (hits < 2) return null;
  return chunk.replace('#ifdef USE_ENVMAP', head + sample);
}

function makeUniforms() {
  return {
    uSkyEnvB: { value: null },
    uSkyMix: { value: 0 },
    uSkyEnvMul: { value: 1 },
  };
}

/* Rotate an equirect about Y before it reaches PMREM. The image is a half
 * float RGBA buffer, so this is a column copy of the four channel words.
 * Positive yaw moves the sun clockwise in the file, matching +azimuth. */
function rotateEquirect(hdr, deg) {
  if (!deg) return;
  const img = hdr.image;
  const w = img.width;
  const h = img.height;
  const k = Math.round((deg / 360) * w) % w;
  if (!k) return;
  const src = img.data;
  const out = new src.constructor(src.length);
  const row = w * 4;
  const split = (w - k) * 4;
  for (let y = 0; y < h; y++) {
    const o = y * row;
    out.set(src.subarray(o + split, o + row), o);
    out.set(src.subarray(o, o + split), o + k * 4);
  }
  img.data = out;
  hdr.needsUpdate = true;
}

/* ---------- module ---------- */

export async function createSky({ renderer, scene, sun, bounce, pmrem }) {
  const gen = pmrem || new THREE.PMREMGenerator(renderer);
  const loader = new RGBELoader();
  const u = makeUniforms();

  const chunk = patchedPhysicalChunk();
  const canBlend = chunk !== null;
  if (!canBlend) console.warn('sky: IBL chunk did not match, falling back to a hard swap');

  const textures = [];
  const sources = [];
  const loaded = [];

  for (const spec of SKIES) {
    const hdr = await loader.loadAsync(spec.file);
    rotateEquirect(hdr, spec.yaw || 0);
    hdr.mapping = THREE.EquirectangularReflectionMapping;
    const cube = gen.fromEquirectangular(hdr);
    cube.texture.name = 'sky:' + spec.id;
    textures.push(cube.texture);
    sources.push(hdr);
    loaded.push({ spec, texture: cube.texture, size: cube.width });
  }

  // the pre-filtered cubemaps are on the GPU now, the equirects are not needed
  for (const t of sources) t.dispose();
  if (!pmrem) gen.dispose();

  let pinned = null;
  const col = new THREE.Color();
  const colB = new THREE.Color();
  const dir = new THREE.Vector3();
  const fog = new THREE.Color(SKIES[0].fog);

  function patchMaterial(m) {
    if (!m || !m.isMeshStandardMaterial || m.userData.skyBlend) return;
    m.userData.skyBlend = true;
    const prev = m.onBeforeCompile;
    m.onBeforeCompile = function (shader, r) {
      if (prev) prev.call(this, shader, r);
      shader.uniforms.uSkyEnvB = u.uSkyEnvB;
      shader.uniforms.uSkyMix = u.uSkyMix;
      shader.uniforms.uSkyEnvMul = u.uSkyEnvMul;
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <envmap_physical_pars_fragment>',
        chunk
      );
    };
    m.customProgramCacheKey = () => CACHE_KEY;
    m.needsUpdate = true;
  }

  // Ground and plinth exist at init. Scans arrive on their own promise, so
  // keep sweeping for a few seconds and catch materials as they appear.
  function patchScene() {
    let n = 0;
    scene.traverse((o) => {
      if (!o.isMesh) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (m && m.isMeshStandardMaterial && !m.userData.skyBlend) {
          patchMaterial(m);
          n++;
        }
      }
    });
    return n;
  }

  function baseTexture(i) {
    return textures[Math.max(0, Math.min(textures.length - 1, i))];
  }

  function applySky(i, bIndex, otherIndex, mix, t) {
    const a = SKIES[i];
    const b = SKIES[Math.min(SKIES.length - 1, i + 1)];

    // sun direction, colour and strength
    dir.lerpVectors(a.sun.dir, b.sun.dir, t).normalize();
    sun.position.copy(dir).multiplyScalar(10);
    sun.color.copy(col.setHex(a.sun.color)).lerp(colB.setHex(b.sun.color), t);
    sun.intensity = a.sun.intensity + (b.sun.intensity - a.sun.intensity) * t;
    sun.shadow.radius = a.sun.radius + (b.sun.radius - a.sun.radius) * t;

    bounce.color.copy(col.setHex(a.bounce.color)).lerp(colB.setHex(b.bounce.color), t);
    bounce.intensity = a.bounce.intensity + (b.bounce.intensity - a.bounce.intensity) * t;

    renderer.toneMappingExposure = a.exposure + (b.exposure - a.exposure) * t;
    scene.backgroundIntensity = a.backdrop + (b.backdrop - a.backdrop) * t;
    scene.fog.color.copy(fog.setHex(a.fog)).lerp(colB.setHex(b.fog), t);

    u.uSkyEnvMul.value = a.env + (b.env - a.env) * t;
    u.uSkyMix.value = canBlend ? mix : 0;

    // once the mix is complete the base slot can move without a visible change
    let slot = bIndex;
    if (canBlend && mix > 0.999) {
      slot = otherIndex;
      u.uSkyMix.value = 0;
    }
    u.uSkyEnvB.value = baseTexture(otherIndex);

    const next = baseTexture(slot);
    if (next !== scene.environment) scene.environment = next;
  }

  function sample(p) {
    const segs = SKIES.length - 1;
    if (segs < 1) return { i: 0, t: 0 };
    const x = Math.min(segs - 1e-6, Math.max(0, p * segs));
    const i = Math.min(segs - 1, Math.floor(x));
    return { i, t: x - i };
  }

  const ease = (t) => t * t * (3 - 2 * t);
  const BW = 0.22; // crossfade half width inside each segment
  const smoothstep = (e0, e1, x) => {
    const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
  };

  let lastP = -1;
  let lastE = 0;

  function update(p) {
    if (pinned !== null) return;
    const { i, t } = sample(p);
    const e = ease(t);
    const mix = canBlend ? smoothstep(0.5 - BW, 0.5 + BW, t) : (t < 0.5 ? 0 : 1);

    if (p === lastP && e === lastE) return;
    lastP = p;
    lastE = e;
    applySky(i, i, i + 1, mix, e);
  }

  function setSky(i) {
    if (i === null || i === undefined) {
      pinned = null;
      lastP = -1;
      return;
    }
    const n = (Math.round(i) + SKIES.length) % SKIES.length;
    pinned = n;
    applySky(n, n, Math.min(SKIES.length - 1, n + 1), 0, 0);
  }

  // a wheel or touch means the reader wants the scroll back
  const release = () => { if (pinned !== null) { pinned = null; lastP = -1; } };
  addEventListener('wheel', release, { passive: true });
  addEventListener('touchstart', release, { passive: true });

  // first state, so the page is lit before the loop starts
  patchScene();
  applySky(0, 0, 1, 0, 0);
  const warm = setInterval(() => {
    if (patchScene() === 0) clearInterval(warm);
  }, 250);
  setTimeout(() => clearInterval(warm), 6000);

  return {
    skies: SKIES,
    textures,
    loaded,
    blendSupported: canBlend,
    get current() {
      return pinned !== null ? pinned : Math.round((lastP < 0 ? 0 : lastP) * (SKIES.length - 1));
    },
    get mix() {
      return u.uSkyMix.value;
    },
    update,
    setSky,
    patch: patchScene,
  };
}
