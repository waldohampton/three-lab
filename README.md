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

The platform is light bamboo flooring. No CC0 bamboo FLOOR exists: Poly Haven ships bamboo
veneer and bamboo wall, AmbientCG ships seven bamboo sets, all walls or veneer sheets. So
`tools/make_bamboo_floor.py` draws the plank layout from the veneer: twenty 160 mm boards
across the 3.2 m platform, staggered end joints, a groove normal at every seam, per board
tone and sheen jitter, and a per crop colour normalisation so the source's own banding does
not turn into stripes across the boards. One 2k atlas for the whole top face, repeat 1, so
nothing tiles. The sides stay a plain veneered edge and the room floor stays neutral.

Lessons from this one, both caught by measurement rather than by eye:

- **A normal map is a vector, not a colour.** Decode it (`rgb * 2 - 1`), do whatever maths you
  are doing, and re-encode. Re-encoding a raw normal map without decoding first tilted every
  normal about 24 degrees: the platform went from 200 to 113 in mean brightness and read as
  grey concrete. One line, half the light.
- **A contact decal sized for a blank slab eats the floor.** The 2.4 m radial darkening that
  made the old plinth sit right put a shadow across most of the bamboo and desaturated it.
  Size the decal to the object's footprint (1.15 m chair, 0.78 m pot here) and drop it to 0.5,
  or a textured platform loses its texture.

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

The first tuning pass was wrong and the measurement caught it. `BokehShader` blurs by
`(focus - depth) * aperture`, so the aperture that looks right on a distant backdrop also eats the
subject when the subject is a metre deep: at aperture 0.0032 the chair kept 56 percent of its own
high-frequency detail, which reads as a soft focus shot, not a sharp one. Dropping to 0.0009 at the
close keyframe keeps 82 percent of the chair while the floor and backdrop, ten to forty metres
behind the plane, still clamp out to the full blur radius. Stop down, let the distance do the work.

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

## The book, and why it is built rather than scanned

The third object is an open book with its pages moving in a draught. There is no open book in any
CC0 library: Poly Haven ships a closed leather notebook, a closed encyclopedia stack and a shelf of
books, and nothing with pages you can turn. So `lab02/js/book.js` builds it: two cloth covers, a
spine, two page blocks with a struck edge texture, and seven loose leaves on top, plus one leaf on
the left block. The page of type is drawn by `tools/make_book_page.py`, a justified Times page with
a running head, a folio and a gutter shadow, because a downloaded paper texture has no type on it
and type is what makes a book read as a book at a metre.

The bend is an arc of constant length, computed on the CPU for 58 vertices per leaf: the inner part
of a leaf stays on the block, the free part rolls up around a radius that shrinks as the bend
grows, and the normals rotate with the surface. Roughly 400 vertices a frame, which is less work
than the uniform plumbing it replaces. Wind is 1D value noise plus a gust envelope that picks a
leaf, lifts it, and lets it fall back half turned. The abort is the part that reads as air.

What this one cost, all of it worth writing down:

- **Height normalisation is wrong for a flat object.** Every scan in this lab is scaled by its
  height, so a 5 cm book became the size of a car. Objects can now normalise by their widest side,
  and they can carry their own camera framing (`cam: { yMul, zAdd }`): the shared scroll keys were
  built around a chair, and a book on the platform is a sliver of them. The framing eases, so a
  swap does not cut.
- **Per material uniforms do not survive cloned materials.** Seven leaves cloned from one page
  material, each with its own bend uniform, all rendered flat: three compiles one program per cache
  key, and the clones after the first never run `onBeforeCompile`, so their uniform objects are
  never the ones uploaded. An attribute per vertex fixed it, and then the CPU rewrite beat both.
- **If you bend a plane, ADD to its depth, do not write over it.** The first CPU version wrote the
  lift into the depth coordinate instead of adding to it, so every leaf collapsed to a line. The
  geometry still submitted triangles, the draw calls were all there, and the mesh drew nothing. A
  zero difference between leaves visible and leaves hidden was the tell.
- **Only the top two leaves cast shadows.** Paper on paper at this scale is shadow acne and
  floating page shadows; the shading does the rest.

## Bake proof: Lab 02b

`lab02/baked/` is Lab 02 with the stage light baked. Same camera keyframes, same two
scans, same normalised placement. The floor, the plinth and the object's cast shadow
are one mesh with one 2048 by 2048 texture, drawn by a single `MeshBasicMaterial`.
The object is still lit live, because it swaps and its material is the thing the sky
is for.

Rebuild it with:

    tools/bake/run.sh 128 2048      # samples, atlas size

The script (`tools/bake/stage_bake.py`) does five things:

1. Rebuilds the stage from the constants in `main.js`: 3.2 by 3.2 by 0.24 plinth at
   y 0.12, an 80 m floor, the same warm sun from (-4.5, 7.0, 6.0), the same cool
   bounce and the same 0.5 strength HDRI world. Exposure 0.9 in AgX, so the render
   can be compared with the page pixel for pixel.
2. Imports each scan, scales it by height, centres it and sits it on the plinth top,
   using the same maths as `loadObject()`.
3. Hides the scan from camera rays only. It still occludes the sun and the sky, so
   its shadow and its contact darkening land in the bake.
4. Bakes COMBINED light into a hand laid out 2k atlas. The plinth top gets 640 px of
   the map (200 px per metre); the floor is a warped grid, dense around the plinth
   and sparse at the horizon, so an 80 m plane fits without wasting texels.
5. Applies the display transform in numpy (three's own AgX and sRGB encode) and
   writes the PNG. Two maps, one per object, plus `stage.glb`.

The platform planks are in the bake too: `run.sh` passes the bamboo atlas as `--floor`, the
plinth top gets a second UV layer plus a per-face mask, and the material mixes the atlas over
the vertex colour for that face only. Same twenty boards, same 160 mm scale as the live page.

One honest difference remains: the bake is a single moment, the overcast noon sky and one sun.
Lab 02 scrubs three skies, so the two pages match at noon and part company as you scroll. The
baked page says so in its copy instead of pretending.

Measured in Chromium at 1280 by 800, chair active, scroll 0, `renderer.info` sampled
over five frames:

| | Lab 02, live | Lab 02b, baked |
|---|---|---|
| Draw calls, frame | 24 | 6 |
| Draw calls, stage | 3 | 1 |
| Triangles, frame | 12,344 | 14,358 |
| Stage meshes | floor, plinth, contact decal | one baked mesh |
| Shadow map | VSM 1024, 2 casters | VSM 1024, 1 caster |
| Stage receives shadow | yes | no, it is in the map |
| Post passes | render, bloom, output | none |
| Textures in memory | 25 | 12 |
| Stage bytes | 0 | 4.5 MB |
| Bake time, CPU | n/a | 246 s chair, 186 s pot |

Triangles rise because the floor is a 2,058 triangle warped grid. The win is in draw
calls, materials, passes and the shadow work the stage no longer does. No frame times
are quoted: this machine renders WebGL in software, so a timing here would measure
SwiftShader.

Fidelity: the baked page differs from the live page by a median of 1 level per channel
over the stage area, both objects, same framing.

Things the bake taught, in order of how long they cost:

- **`Image.save_render()` writes the raw float buffer.** No view transform, no sRGB
  encode. A 0.5 linear pixel lands as 128, and anything above 1 clips to white, so the
  plinth baked out solid. Do the display transform yourself, or save through a
  colourspace-managed path.
- **An inward-wound face renders fine and bakes black.** Cycles flips the normal for
  camera rays, so the box looks right in the preview and the bake fires its rays into
  the inside of the box. `recalc_face_normals` cannot fix an open box that shares a
  mesh with a flat floor; wind the faces correctly and assert them.
- **Two materials on a bake target dropped the plinth silently.** One material with a
  vertex colour attribute for the floor and plinth albedo is what actually baked.
- **`flipY` bit the page.** glTF UVs are top left; a `TextureLoader` texture defaults
  to `flipY = true`; the two flips cancel into an upside down atlas where the plinth
  samples the floor. Set `flipY = false` on any texture paired with glTF UVs.
- **A VSM shadow plus a contact decal is not the same as a physical bake.** With the
  decal kept, the stage measured 5 to 30 levels too dark around the object. Cycles
  already darkens the seam through occlusion, so the decal came out, along with a draw
  call.
- **`scene.background` is not tone mapped, so the composer was doing it.** Drop
  the composer and the backdrop sky renders about 40 levels brighter than lab02's,
  because three draws the background with `toneMapped: false` and the OutputPass was
  the pass applying AgX to it. The baked page tone maps the gradient itself, with the
  same AgX constants, before handing it over as a canvas texture.
- **The bake is an atlas, so lay it out by hand.** Smart UV Project gives the floor
  most of the map because it has the most area, and the plinth, where the shadow
  actually is, gets nothing.

### Book pass

- Paper needs an albedo under 1.0. A white page lit by a 3.6 sun sits at the top of the display
  range and reads as a light source. `color: 0xe6dfd2` on the page material keeps the printed
  texture and gives the page some range.
- Bloom threshold 1.6 in linear HDR bloomed that paper. 3.0 with strength 0.32 blooms only metal
  highlights, which is what the pass is for.

### Book in the baked stage

- The book is procedural, so it is exported once to `tools/book_src/book.glb` and baked like any
  other caster: `ONLY=book bash tools/bake/run.sh`.
- The bake must scale an object by the **same rule the page uses**. The page normalises the book by
  its widest side (0.70 m); the baker's default is height. A height-normalised book came out 18%
  too large and its painted shadow no longer matched the geometry. `import_object` now takes
  `max_size`.
- A book GLB is a hierarchy, not one mesh, so offsets applied per mesh can land in the parent's
  rotated space. Check the printed `OBJ bbox` after any change to the import.
