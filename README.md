# Three Lab 01

Live: https://waldohampton.github.io/three-lab/
Lab 02 (daylight): https://waldohampton.github.io/three-lab/lab02/

A working study of the "one object, rendered like film" play: a single faceted
metal column, lit live, with the camera driven by scroll. Modelled on the
techniques behind the 2026 Three.js gallery picks (Oryzo, Hubtown).

No build step. No framework. Three files.

## Run

```bash
python3 serve.py 8124
# http://localhost:8124
```

Hosted on GitHub Pages from `master` (repo root, no build step), so the live URL is
just these files. Push to master and Pages rebuilds in about a minute.

Press `d` for the dev readout (fps, three revision, draw calls, scroll progress),
`p` for the bloom pass, `a` to flip the composer's MSAA on and off.

## What is in here

| File | Job |
|---|---|
| `index.html` | real HTML content first, so the page is readable and indexable without the canvas |
| `css/main.css` | type scale, scrim, grid overlay, CSS grain |
| `js/main.js` | three.js r187 scene, GLSL backdrop, Lenis smooth scroll, scroll keyframes |

## The four techniques, and where they live

1. **Scroll as the only timeline.** `readProgress()` turns scroll height into 0..1.
   `sample()` interpolates camera position, object rotation and focus point from that
   one number. Nothing is triggered by a timer, so a stalled scroll freezes the frame.
2. **One object with real material response.** `MeshPhysicalMaterial`, metalness 1,
   roughness 0.11, clearcoat 1, flat shading on a 6-sided cylinder. Lit by a room
   environment plus three point lights.
3. **Camera-follow fill light.** A near-black metal object reads as background at
   close camera range. A fill light repositioned to the camera each frame keeps the
   front face legible without lifting the blacks.
4. **A shader backdrop, not a photograph.** Full-screen fragment shader: two passes
   of domain-warped fbm noise, a warm column that drifts with scroll, pointer-tracked
   light, vignette, in-shader grain. CSS grain sits on top of the whole page.

## Budget

3 draw calls, ~4.5k triangles. The cost is fill rate: the backdrop shader runs per
pixel every frame, so device pixel ratio is capped at 1.75.

## Known next steps

- WebGPU renderer with a WebGL fallback (three's `WebGPURenderer`, TSL materials).
- A second object state: swap geometry on a scroll beat rather than moving the camera only.
- Mobile: portrait now pulls the camera back, centres the column and lifts it above the
  text. Still wants a real phone pass.
- Scroll stability: the canvas is sized with `lvh` and progress uses a cached track height,
  so a phone URL bar collapsing cannot resize the object or move the camera.

## Lab 02: daylight

`lab02/` is the same renderer under different light. Real HDRI sky (Poly Haven, CC0, 1k) for
environment light only, AgX tone mapping, a scanned object with diffuse/normal/ORM maps, a sun
with VSM soft shadows, a contact decal, and one bloom pass.

Two objects, both Poly Haven CC0 scans: a mid century lounge chair (leather, bent wood) and a
hand beaten brass pot. The pill in the header swaps them, `o` does the same from the keyboard.
Both load up front and sit in memory, so a swap is a visibility flip rather than a fetch; the
canvas dips for 170ms so the change does not pop. Everything is normalised by height, so the
scan's own units never matter, and each entry carries a `lift` that eases the camera's focus
point because a 30cm pot is not framed like an 84cm chair. Metals need more environment than
cloth: the pot sets `envMapIntensity` 1.9 against the chair's 1.0, because a metal's only light
is the sky reflection and at 0.5 scene intensity it reads as matte clay.

### The lens

Sharp to the horizon reads as a render. A depth of field pass rides after bloom and puts a focus
plane on the active object, so the plinth and the far floor fall away from it.

The implementation is three's `BokehPass`, and the cost is measured, not guessed: with bloom on and
the chair in frame at 625x420, a frame went from 23 draw calls and 6,196 triangles to 33 and
12,379. It adds one full scene submission (9 draw calls, a second copy of every triangle) plus a
fullscreen quad. The pass re-renders the scene into its own depth target with a
`MeshDepthMaterial`, shadow map included. The cheaper route would be a shader reading a depth
texture off the composer's buffer, but that buffer is multisampled (`samples: 4`) and a
multisampled depth attachment cannot be sampled as a texture without a resolve three does not do.
Trading MSAA for a cheaper blur is the wrong trade on this page.

Focus is the distance from the camera to the active object measured along the view axis, eased
over about a third of a second, so the pill or `o` racks the plane to the new subject instead of
snapping. Aperture and the blur cap both ramp with scroll: nearly flat in the wide opening shot, a
visible falloff at the close keyframe. `f` toggles the pass and the post readout reads `dof`.

Rules learned the hard way:

- **`antialias: true` does nothing once a composer exists.** The renderer's MSAA only
  applies to its default framebuffer; the moment an EffectComposer renders the scene into
  a texture, that texture is what gets sampled, and it has zero samples unless you build
  it with `samples: 4`. Every silhouette stair-steps at 1x device pixel ratio and it is
  easy to blame the model. Pass a multisampled `WebGLRenderTarget` as the composer's
  second argument, set `samples` on both buffers (clone has not always carried it), and
  press `a` to flip it live.
- **The HDRI goes in `scene.environment`, not `scene.background`.** As a background a sunny sky is
  a five-stop white frame and the subject disappears. Use a pale gradient backdrop instead, with
  the fog colour matched to the gradient below the horizon, and the seam vanishes.
- **Backlight is not lighting.** A sun behind the subject leaves the camera-facing side lit only by
  the environment, which reads flat. Put the sun on the camera's side and the bounce behind.
- **Bloom threshold is in linear HDR, not display values.** 0.95 blooms the floor and the whole
  frame hazes over. 1.6 with strength 0.45 blooms only real highlights.
- **Soft shadows: VSM, not PCFSoft.** `PCFSoftShadowMap` ignores `shadow.radius`; VSM with
  `radius` and `blurSamples` gives the penumbra a daylight sun actually has.
- **Objects float without contact darkening.** A radial alpha decal under the subject is cheap and
  fixes it faster than an AO pass.
- **A depth of field pass is a second scene render, not a filter.** `BokehPass` draws the whole
  scene again into a depth target before it blurs. Budget it like a pass, not like a blit: it is
  the expensive one in this chain, and it doubles triangles and draw calls.
- **Multisampled targets hold no readable depth.** Depth of field wants a depth texture; a target
  built with `samples: 4` does not give you one you can sample, so the choice is a second depth
  render or no MSAA. Pick deliberately and say which.
