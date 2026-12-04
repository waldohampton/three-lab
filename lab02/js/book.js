// The open book: two covers, two page blocks, and a handful of loose leaves.
//
// No CC0 open book exists, so this is built from parts. The leaves bend on the
// CPU, 58 vertices each, seven leaves, about 400 vertices a frame: cheap enough
// that the shader plumbing is not worth it, and the arithmetic is visible here
// instead of hidden in a patched chunk.
//
// The bend is an arc of constant length: the inner part of the leaf lies on the
// block, the free part rolls up around a radius that shrinks as the bend grows.
// Normals are rotated with the surface, so the paper catches the sky on the roll.
//
// Wind is 1D value noise plus a gust envelope that now and then picks a leaf and
// nearly turns it before letting go. The abort is the part that reads as air.

import * as THREE from 'three';

const PAGE_W = 0.148;
const PAGE_D = 0.206;
const COVER_T = 0.0055;
const COVER_OVERHANG = 0.006;
const BLOCK_T = 0.017;
const LEAVES = 6;
const LEAF_GAP = 0.0007;
const SEGMENTS = 28;

/* deterministic 1D value noise, enough for wind */
function hash(n) {
  const s = Math.sin(n * 127.1) * 43758.5453123;
  return s - Math.floor(s);
}
function noise1(t) {
  const i = Math.floor(t);
  const f = t - i;
  const u = f * f * (3 - 2 * f);
  return hash(i) * (1 - u) + hash(i + 1) * u;
}
function fbm(t, seed) {
  return 0.6 * noise1(t + seed) + 0.3 * noise1(t * 2.17 + seed * 3.1) + 0.1 * noise1(t * 4.3 + seed * 7.7);
}

/* page edges: the striation of a stacked block, drawn once on a canvas */
function edgeTexture() {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#efe8da';
  g.fillRect(0, 0, 64, 256);
  for (let y = 0; y < 256; y++) {
    const v = 200 + Math.floor(Math.random() * 30);
    g.fillStyle = `rgba(${v},${v - 6},${v - 18},${0.35 + Math.random() * 0.35})`;
    g.fillRect(0, y, 64, 0.7 + Math.random() * 0.6);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

export function createBook({ pageMap, pageNormal }) {
  const group = new THREE.Group();

  const pageMat = new THREE.MeshStandardMaterial({
    // paper, not light: a pure white albedo under a 3.6 sun pins at the top of the range
    color: 0xe6dfd2,
    map: pageMap,
    normalMap: pageNormal,
    normalScale: new THREE.Vector2(0.22, 0.22),
    roughness: 0.94,
    metalness: 0,
    side: THREE.DoubleSide,
  });
  if (pageMat.map) pageMat.map.anisotropy = 8;
  if (pageMat.normalMap) pageMat.normalMap.anisotropy = 8;

  // a back face must not read as mirrored type
  pageMat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <map_fragment>',
      `#ifdef USE_MAP
         vec2 pageUv = vMapUv;
         #ifdef DOUBLE_SIDED
           if (!gl_FrontFacing) pageUv.x = 1.0 - pageUv.x;
         #endif
         diffuseColor *= texture2D(map, pageUv);
       #endif`
    );
  };
  pageMat.customProgramCacheKey = () => 'bookpage-face';

  const clothMat = new THREE.MeshStandardMaterial({
    color: 0x33403a,
    roughness: 0.72,
    metalness: 0,
  });
  const edgeMat = new THREE.MeshStandardMaterial({
    map: edgeTexture(),
    roughness: 0.95,
    metalness: 0,
  });

  /* ---------- covers + spine, merged into one draw ---------- */
  const coverGeo = new THREE.BoxGeometry(PAGE_W + 0.002, COVER_T, PAGE_D + 2 * COVER_OVERHANG);
  const left = coverGeo.clone();
  left.translate(-(PAGE_W + 0.002) / 2, 0, 0);
  const right = coverGeo.clone();
  right.translate((PAGE_W + 0.002) / 2, 0, 0);
  const spine = new THREE.BoxGeometry(0.014, COVER_T, PAGE_D + 2 * COVER_OVERHANG);
  const coverMesh = new THREE.Mesh(mergeGeos([left, right, spine]), clothMat);
  coverMesh.position.y = COVER_T / 2;
  group.add(coverMesh);

  /* ---------- page blocks ---------- */
  const blockGeo = new THREE.BoxGeometry(PAGE_W - 0.004, BLOCK_T, PAGE_D - 0.004);
  for (const side of [-1, 1]) {
    const block = new THREE.Mesh(blockGeo, edgeMat);
    block.position.set(side * (PAGE_W / 2), COVER_T + BLOCK_T / 2, 0);
    group.add(block);

    const topGeo = new THREE.PlaneGeometry(PAGE_W - 0.004, PAGE_D - 0.004);
    topGeo.rotateX(-Math.PI / 2);
    topGeo.translate(side * (PAGE_W / 2), COVER_T + BLOCK_T + 0.0002, 0);
    if (side < 0) flipU(topGeo);
    const top = new THREE.Mesh(topGeo, pageMat);
    top.receiveShadow = true;
    group.add(top);
  }

  /* ---------- loose leaves ---------- */
  const leaves = [];

  function addLeaf(side, i) {
    const geo = new THREE.PlaneGeometry(PAGE_W - 0.004, PAGE_D - 0.004, SEGMENTS, 1);
    geo.rotateX(-Math.PI / 2);
    geo.translate(side * (PAGE_W / 2 - 0.002), 0, 0);
    if (side < 0) flipU(geo);
    const leaf = new THREE.Mesh(geo, pageMat);
    leaf.position.y = COVER_T + BLOCK_T + 0.0004 + i * LEAF_GAP;
    leaf.castShadow = i >= LEAVES - 2;
    leaf.receiveShadow = true;
    leaf.frustumCulled = false; // the bend lifts it outside the flat bounds
    group.add(leaf);
    leaves.push({
      leaf,
      geo,
      base: Float32Array.from(geo.attributes.position.array),
      baseNormals: Float32Array.from(geo.attributes.normal.array),
      seed: side > 0 ? i * 13.7 + 2.1 : 91.3,
      amp: side > 0 ? 0.5 - i * 0.055 : 0.26,
      gust: null,
      nextGust: side > 0 ? 2.5 + i * 1.9 : 6.0,
      side,
      bend: 0.04,
    });
  }

  for (let i = 0; i < LEAVES; i++) addLeaf(1, i);
  addLeaf(-1, 0);

  let t = 0;

  function bendLeaf(l, bend) {
    const pos = l.geo.attributes.position;
    const nor = l.geo.attributes.normal;
    const R = Math.max(PAGE_W / Math.max(bend * 6.0, 0.0001), 0.012);
    const s0 = PAGE_W * (0.55 - 0.3 * bend);
    for (let i = 0; i < pos.count; i++) {
      const x = l.base[i * 3];
      const y = l.base[i * 3 + 1];
      const z = l.base[i * 3 + 2]; // the page's depth: the bend ADDS to it
      const s = Math.abs(x);
      const sign = x >= 0 ? 1 : -1;
      const th = Math.max(s - s0, 0) / R;
      pos.setXYZ(
        i,
        sign * (Math.min(s, s0) + R * Math.sin(th)),
        y,
        z + R * (1 - Math.cos(th))
      );
      nor.setXYZ(i, -Math.sin(th) * sign, 0, Math.cos(th));
    }
    pos.needsUpdate = true;
    nor.needsUpdate = true;
    l.bend = bend;
  }

  function update(dt) {
    dt = Math.min(dt, 0.05);
    t += dt;

    for (const l of leaves) {
      const breath = fbm(t * 0.42, l.seed);
      let bend = 0.04 + l.amp * 1.05 * breath;

      if (!l.gust && t > l.nextGust) {
        l.gust = { t0: t, dur: 1.6 + Math.random() * 1.9, peak: 0.55 + Math.random() * 0.45 };
        l.nextGust = t + 3.5 + Math.random() * 6.5;
      }
      if (l.gust) {
        const p = (t - l.gust.t0) / l.gust.dur;
        if (p >= 1) {
          l.gust = null;
        } else {
          // lift and settle, never a bounce
          const env = Math.sin(Math.PI * p) ** 2 * (0.6 + 0.4 * Math.sin(Math.PI * p * 0.5));
          bend += l.gust.peak * env;
        }
      }

      bendLeaf(l, bend);
    }
  }

  // settle once at build, so the first frame is already alive
  for (const l of leaves) bendLeaf(l, l.bend);

  return { group, api: { update, leaves, PAGE_W, PAGE_D } };
}

/* ---------- small helpers ---------- */

function flipU(geo) {
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setX(i, 1 - uv.getX(i));
  uv.needsUpdate = true;
}

function mergeGeos(list) {
  const pos = [];
  const nor = [];
  const uv = [];
  const idx = [];
  let offset = 0;
  for (const g of list) {
    const p = g.attributes.position;
    const n = g.attributes.normal;
    const u = g.attributes.uv;
    for (let i = 0; i < p.count; i++) {
      pos.push(p.getX(i), p.getY(i), p.getZ(i));
      nor.push(n.getX(i), n.getY(i), n.getZ(i));
      uv.push(u.getX(i), u.getY(i));
    }
    const ix = g.index;
    if (ix) for (let i = 0; i < ix.count; i++) idx.push(ix.getX(i) + offset);
    else for (let i = 0; i < p.count; i++) idx.push(i + offset);
    offset += p.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  out.setIndex(idx);
  return out;
}