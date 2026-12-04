"""
Bake the lab02 stage (floor + plinth) with Cycles, headless.

Rebuilds the same stage as lab02/js/main.js in Blender (metric units, Blender is
Z up, so three's (x, y, z) maps to Blender (x, -z, y)), imports the same two
scans at the same normalised size, hides each object from camera rays but keeps
it in the shadow path, and bakes COMBINED light into one 2k atlas per object.

The atlas is hand laid out, not Smart UV Project: the floor gets the biggest
island because the camera lives on it, and its UV grid is warped so texel
density is highest around the plinth where the shadow lands.

Outputs, per object:
  stage_<id>.png    2k baked stage, AgX view transform applied (display referred)
  preview_<id>.png  a camera match render of the full scene
and once:
  stage.glb         floor + plinth, UVs, no material

Run from tools/bake/run.sh. Windows Blender cannot read the Linux repo path, so
inputs and outputs are staged under the Windows temp dir.
"""

import bpy
import math
import os
import struct
import sys
import time
import zlib

import numpy as np
from mathutils import Vector

# ---------------------------------------------------------------- args

argv = sys.argv
args = argv[argv.index("--") + 1:] if "--" in argv else []
opt = {"in": None, "out": None, "res": 2048, "samples": 128, "preview": 1, "floor": None, "only": None}
for i in range(0, len(args) - 1, 2):
    opt[args[i].lstrip("-")] = args[i + 1]
IN_DIR = opt["in"]
OUT_DIR = opt["out"]
RES = int(opt["res"])
SAMPLES = int(opt["samples"])
ONLY = opt["only"] if opt["only"] not in (None, "", "all") else None
PREVIEW = int(opt["preview"])
os.makedirs(OUT_DIR, exist_ok=True)

# ---------------------------------------------------------------- the scene

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.unit_settings.system = "METRIC"

# lab02 constants, straight from main.js
G = {
    "plinth_w": 3.2,
    "plinth_h": 0.24,
    "floor_half": 40.0,      # 80 x 80, fog ends at 42 so the edge is invisible
    "floor_cells": 32,       # 2048 tris, warped grid for near field density
    "floor_colour": 0xADA595,
    "plinth_colour": 0xE6DFD0,
    "sun_pos": (-4.5, -6.0, 7.0),     # three (-4.5, 7.0, 6.0)
    "bounce_pos": (5.0, 4.0, 3.0),    # three (5.0, 3.0, -4.0)
    "sun_colour": 0xFFF2DC,
    "bounce_colour": 0xC2D6FF,
    "sun_intensity": 3.6,
    "bounce_intensity": 0.4,
    "env_intensity": 0.5,
    "exposure": 0.9,
    "cam": (2.6, -3.5, 1.65),         # three (2.6, 1.65, 3.5)
    "target": (-0.8, 0.0, 0.8),       # three (-0.8, 0.8, 0)
    "fov": 34.0,
}


def srgb_to_linear(c):
    c = c / 255.0
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def rgb3(hexv):
    return (
        srgb_to_linear((hexv >> 16) & 255),
        srgb_to_linear((hexv >> 8) & 255),
        srgb_to_linear(hexv & 255),
        1.0,
    )


# ---------------------------------------------------------------- atlas layout
# pixels, origin bottom-left, RES square
#   floor       2048 x 1408   warped, so the middle of the floor (plinth and
#                             its shadow) gets the texel budget
#   plinth top   640 x  640   200 px per unit across 3.2
#   plinth sides 1408 x 192   four strips of 352 x 192
#   pad          640 x  448   unused

FLOOR_RECT = (0, 0, 2048, 1408)
TOP_RECT = (0, 1408, 640, 640)
SIDE_RECT = (640, 1408, 1408, 192)
WARP_P = 2.0                          # x = half * |t|^p * sign(t)


def rect_uv(rect, u, v):
    """rect is authored against a 2048 atlas; scale it to whatever --res is"""
    s = RES / 2048.0
    x, y, w, h = rect
    return ((x + u * w) * s / RES, (y + v * h) * s / RES)


def build_stage():
    verts, faces, uvs = [], [], []
    half = G["floor_half"]
    cells = G["floor_cells"]

    # --- floor: uniform in t, warped in space
    idx = {}
    for j in range(cells + 1):
        for i in range(cells + 1):
            t = -1.0 + 2.0 * i / cells
            s = -1.0 + 2.0 * j / cells
            x = half * math.copysign(abs(t) ** WARP_P, t)
            y = half * math.copysign(abs(s) ** WARP_P, s)
            idx[(i, j)] = len(verts)
            verts.append((x, y, 0.0))
            uvs.append(rect_uv(FLOOR_RECT, (t + 1) / 2, (s + 1) / 2))
    for j in range(cells):
        for i in range(cells):
            a, b, c, d = idx[(i, j)], idx[(i + 1, j)], idx[(i + 1, j + 1)], idx[(i, j + 1)]
            faces.append((a, b, c, d))

    # --- plinth: 5 faces, the bottom is never seen.
    # Winding matters: a face turned inward still renders, because Cycles flips
    # the normal for the camera, but the bake fires rays into the inside of the
    # box and writes black. Each row below is counter-clockwise seen from
    # outside, so no recalc_face_normals pass is needed or wanted.
    w = G["plinth_w"] / 2
    h = G["plinth_h"]
    quad = [
        ((-w, -w, h), (w, -w, h), (w, w, h), (-w, w, h)),      # top, +z
        ((-w, -w, 0), (w, -w, 0), (w, -w, h), (-w, -w, h)),    # -y
        ((w, -w, 0), (w, w, 0), (w, w, h), (w, -w, h)),        # +x
        ((w, w, 0), (-w, w, 0), (-w, w, h), (w, w, h)),        # +y
        ((-w, w, 0), (-w, -w, 0), (-w, -w, h), (-w, w, h)),    # -x
    ]
    uv_rects = [TOP_RECT] + [
        (SIDE_RECT[0] + k * 352, SIDE_RECT[1], 352, 192) for k in range(4)
    ]
    corners = [(0, 0), (1, 0), (1, 1), (0, 1)]
    for face, r in zip(quad, uv_rects):
        base = len(verts)
        for p in face:
            verts.append(p)
        for c in corners:
            uvs.append(rect_uv(r, c[0], c[1]))
        faces.append((base, base + 1, base + 2, base + 3))

    me = bpy.data.meshes.new("stage")
    me.from_pydata(verts, [], faces)
    me.update()
    layer = me.uv_layers.new(name="UVMap")
    for poly in me.polygons:
        for li in poly.loop_indices:
            # uv list is per vertex; faces were built so corner i is vertex i
            layer.data[li].uv = uvs[me.loops[li].vertex_index]

    ob = bpy.data.objects.new("stage", me)
    scene.collection.objects.link(ob)

    # assert outward facing instead of recalculating: recalc turns the open box
    # inside out once the floor plane is part of the same mesh
    me.calc_loop_triangles()
    for pi, poly in enumerate(me.polygons):
        n = poly.normal
        if pi < len(me.polygons) - 5:
            ok = n.z > 0.99
        else:
            c = poly.center - Vector((0.0, 0.0, G["plinth_h"] / 2))
            ok = n.dot(c) > 0
        if not ok:
            raise RuntimeError("face %d wound inward, normal %s" % (pi, tuple(n)))

    # one material for the whole stage, albedo per face through a colour
    # attribute: two materials is where the bake silently dropped the plinth
    col = me.color_attributes.new(name="albedo", type="FLOAT_COLOR", domain="CORNER")
    quad_count = cells * cells
    for pi, poly in enumerate(me.polygons):
        c = rgb3(G["floor_colour"] if pi < quad_count else G["plinth_colour"])
        for li in poly.loop_indices:
            col.data[li].color = c

    # The plinth top is bamboo flooring in the live page, so the bake has to
    # carry the same planks or the "same stage" claim is a lie. Second UV layer
    # for the plank atlas, plus a mask so only the top face samples it: the
    # floor and the sides keep the vertex colour.
    plank = me.uv_layers.new(name="plankUV")
    mask = me.color_attributes.new(name="plankmask", type="FLOAT_COLOR", domain="CORNER")
    for pi, poly in enumerate(me.polygons):
        on = 1.0 if pi == quad_count else 0.0
        for li in poly.loop_indices:
            vi = me.loops[li].vertex_index
            vx, vy, _vz = me.vertices[vi].co
            if on:
                plank.data[li].uv = ((vx + w) / (2.0 * w), (vy + w) / (2.0 * w))
            else:
                plank.data[li].uv = (0.5, 0.5)
            mask.data[li].color = (on, on, on, 1.0)
    return ob


def make_material(name, roughness, image, floor_image=None):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    attr = nt.nodes.new("ShaderNodeVertexColor")
    attr.layer_name = "albedo"
    if floor_image is not None:
        uvn = nt.nodes.new("ShaderNodeUVMap")
        uvn.uv_map = "plankUV"
        planks = nt.nodes.new("ShaderNodeTexImage")
        planks.image = floor_image
        maskn = nt.nodes.new("ShaderNodeVertexColor")
        maskn.layer_name = "plankmask"
        mix = nt.nodes.new("ShaderNodeMix")
        mix.data_type = "RGBA"
        mix.blend_type = "MIX"
        mix.clamp_factor = True
        nt.links.new(uvn.outputs["UV"], planks.inputs["Vector"])
        nt.links.new(maskn.outputs["Color"], mix.inputs[0])
        nt.links.new(attr.outputs["Color"], mix.inputs[6])   # A, RGBA
        nt.links.new(planks.outputs["Color"], mix.inputs[7])  # B, RGBA
        nt.links.new(mix.outputs[2], bsdf.inputs["Base Color"])  # Result, RGBA
        print("floor planks wired, mix inputs", [s.name for s in mix.inputs][:10])
    else:
        nt.links.new(attr.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = 0.0
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = image
    tex.select = True
    nt.nodes.active = tex
    return mat


def add_world():
    w = bpy.data.worlds.new("sky")
    scene.world = w
    w.use_nodes = True
    nt = w.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputWorld")
    bg = nt.nodes.new("ShaderNodeBackground")
    env = nt.nodes.new("ShaderNodeTexEnvironment")
    env.image = bpy.data.images.load(os.path.join(IN_DIR, "hdri", "kloofendal_1k.hdr"))
    bg.inputs["Strength"].default_value = G["env_intensity"]
    nt.links.new(env.outputs["Color"], bg.inputs["Color"])
    nt.links.new(bg.outputs["Background"], out.inputs["Surface"])


def add_sun(name, pos, colour, intensity, angle_deg):
    data = bpy.data.lights.new(name, "SUN")
    data.color = colour[:3]
    data.energy = intensity
    data.angle = math.radians(angle_deg)
    ob = bpy.data.objects.new(name, data)
    scene.collection.objects.link(ob)
    ob.location = pos
    ob.rotation_euler = (-Vector(pos)).normalized().to_track_quat("-Z", "Y").to_euler()
    return ob


def add_camera():
    data = bpy.data.cameras.new("cam")
    data.sensor_fit = "VERTICAL"
    data.angle_y = math.radians(G["fov"])
    ob = bpy.data.objects.new("cam", data)
    scene.collection.objects.link(ob)
    ob.location = G["cam"]
    d = Vector(G["target"]) - Vector(G["cam"])
    ob.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()
    scene.camera = ob
    return ob


def world_bbox(objects):
    mins = Vector((1e9, 1e9, 1e9))
    maxs = Vector((-1e9, -1e9, -1e9))
    for ob in objects:
        for v in ob.data.vertices:
            p = ob.matrix_world @ v.co
            for i in range(3):
                mins[i] = min(mins[i], p[i])
                maxs[i] = max(maxs[i], p[i])
    return mins, maxs


def import_object(gltf, height, max_size=None):
    before = set(scene.objects)
    bpy.ops.import_scene.gltf(filepath=gltf)
    meshes = [o for o in scene.objects if o not in before and o.type == "MESH"]
    mins, maxs = world_bbox(meshes)
    size = maxs - mins
    if max_size:
        # the viewer normalises flat objects by their widest side, not by height
        biggest = max(size.x, size.y, size.z)
        scale = max_size / biggest if biggest else 1.0
    else:
        scale = height / size.z if size.z else 1.0
    for ob in meshes:
        ob.scale = ob.scale * scale
    bpy.context.view_layer.update()
    mins, maxs = world_bbox(meshes)
    cx = (mins.x + maxs.x) / 2
    cy = (mins.y + maxs.y) / 2
    for ob in meshes:
        ob.location.x -= cx
        ob.location.y -= cy
        ob.location.z += G["plinth_h"] - mins.z
    bpy.context.view_layer.update()
    mins, maxs = world_bbox(meshes)
    tris = 0
    for ob in meshes:
        ob.data.calc_loop_triangles()
        tris += len(ob.data.loop_triangles)
    print("OBJ bbox", [round(v, 3) for v in mins], [round(v, 3) for v in maxs], "tris", tris)
    return meshes, tris


# ---------------------------------------------------------------- display transform
# three r187 AgXToneMapping + sRGB encode, ported so the texture is exactly the
# bytes the live page would have computed for the same linear light.

M_SRGB_TO_2020 = np.array([
    [0.6274, 0.0691, 0.0164],
    [0.3293, 0.9195, 0.0880],
    [0.0433, 0.0113, 0.8956],
])
M_2020_TO_SRGB = np.array([
    [1.6605, -0.1246, -0.0182],
    [-0.5876, 1.1329, -0.1006],
    [-0.0728, -0.0083, 1.1187],
])
# rows are the vec3 lines of three's mat3() constructors exactly as written.
# GLSL reads those lines as columns, so the multiply is c @ M, not M @ c.
AGX_INSET = np.array([
    [0.856627153315983, 0.137318972929847, 0.11189821299995],
    [0.0951212405381588, 0.761241990602591, 0.0767994186031903],
    [0.0482516061458583, 0.101439036467562, 0.811302368396859],
])
AGX_OUTSET = np.array([
    [1.1271005818144368, -0.1413297634984383, -0.14132976349843826],
    [-0.11060664309660323, 1.157823702216272, -0.11060664309660294],
    [-0.016493938717834573, -0.016493938717834257, 1.2519364065950405],
])
AGX_MIN_EV = -12.47393
AGX_MAX_EV = 4.026069


def agx_srgb(linear, exposure):
    c = np.asarray(linear, dtype=np.float64) * exposure
    c = c @ M_SRGB_TO_2020
    c = c @ AGX_INSET
    c = np.maximum(c, 1e-10)
    c = np.log2(c)
    c = (c - AGX_MIN_EV) / (AGX_MAX_EV - AGX_MIN_EV)
    c = np.clip(c, 0.0, 1.0)
    x2 = c * c
    x4 = x2 * x2
    c = (15.5 * x4 * x2 - 40.14 * x4 * c + 31.96 * x4
         - 6.868 * x2 * c + 0.4298 * x2 + 0.1191 * c - 0.00232)
    c = c @ AGX_OUTSET
    c = np.power(np.maximum(0.0, c), 2.2)
    c = c @ M_2020_TO_SRGB
    c = np.clip(c, 0.0, 1.0)
    # sRGB encode, the OETF three uses on output
    return np.where(c <= 0.0031308, c * 12.92, np.power(c, 0.41666) * 1.055 - 0.055)


def write_png(path, rgb01, dither=True):
    """8 bit RGB PNG, adaptive per row filter, +-1/255 dither against banding."""
    if dither:
        rgb01 = rgb01 + (np.random.random(rgb01.shape) - 0.5) / 255.0
    data = np.clip(np.round(rgb01 * 255.0), 0, 255).astype(np.uint8)
    h, w, _ = data.shape
    raw = bytearray()
    prev = np.zeros((w * 3,), dtype=np.int16)
    for y in range(h):
        row = data[y].reshape(-1).astype(np.int16)
        # filter 0 (none) or 2 (up), whichever has the smaller residual
        up = row - prev
        cost0 = np.abs(row).sum()
        cost2 = np.abs(up).sum()
        if cost2 < cost0:
            raw.append(2)
            raw.extend(np.mod(up, 256).astype(np.uint8).tobytes())
        else:
            raw.append(0)
            raw.extend(row.astype(np.uint8).tobytes())
        prev = row

    def chunk(tag, body):
        return (struct.pack(">I", len(body)) + tag + body
                + struct.pack(">I", zlib.crc32(tag + body) & 0xFFFFFFFF))

    with open(path, "wb") as f:
        f.write(b"\x89PNG\r\n\x1a\n")
        f.write(chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)))
        f.write(chunk(b"IDAT", zlib.compress(bytes(raw), 9)))
        f.write(chunk(b"IEND", b""))


def bake_stage(stage, image, path):
    for ob in bpy.context.view_layer.objects:
        ob.select_set(False)
    stage.select_set(True)
    bpy.context.view_layer.objects.active = stage
    scene.render.bake.margin = 16
    scene.render.bake.margin_type = "EXTEND"
    scene.render.bake.use_clear = True
    scene.render.bake.target = "IMAGE_TEXTURES"
    t0 = time.time()
    bpy.ops.object.bake(type="COMBINED")
    dt = time.time() - t0
    # Image.save_render() writes the raw buffer: on a float bake image it skips
    # both the view transform and the sRGB encode, so the plinth came out white.
    # Do the display transform here, with the same AgX curve three uses, and
    # hand the page a display referred map it can sample with toneMapped=false.
    pixels = np.empty(len(image.pixels), dtype=np.float32)
    image.pixels.foreach_get(pixels)
    linear = pixels.reshape(image.size[1], image.size[0], 4)[::-1, :, :3]
    write_png(path, agx_srgb(linear, G["exposure"]))
    print("BAKE %s %.1fs" % (path, dt))
    return dt


def setup_preview_fog():
    """three's scene.fog is linear 10..42 at 0xe9e7df: mist pass + compositor mix"""
    vl = scene.view_layers[0]
    vl.use_pass_mist = True
    scene.world.mist_settings.start = 10.0
    scene.world.mist_settings.depth = 32.0
    scene.world.mist_settings.falloff = "LINEAR"
    # Blender 5 took the compositor out of Scene.node_tree into a node group
    # with a Group Output socket instead of CompositorNodeComposite
    nt = bpy.data.node_groups.get("Compositing")
    if nt is None:
        nt = bpy.data.node_groups.new("Compositing", "CompositorNodeTree")
        nt.interface.new_socket("Image", in_out="OUTPUT", socket_type="NodeSocketColor")
        scene.compositing_node_group = nt
    scene.use_nodes = True
    nt.nodes.clear()
    rl = nt.nodes.new("CompositorNodeRLayers")
    mix = nt.nodes.new("ShaderNodeMix")     # 5.1 dropped CompositorNodeMixRGB
    mix.data_type = "RGBA"
    mix.inputs[7].default_value = rgb3(0xE9E7DF)
    comp = nt.nodes.new("NodeGroupOutput")
    nt.links.new(rl.outputs["Mist"], mix.inputs[0])
    nt.links.new(rl.outputs["Image"], mix.inputs[6])
    nt.links.new(mix.outputs[2], comp.inputs[0])


def render_preview(path, w=1280, h=800):
    scene.render.resolution_x = w
    scene.render.resolution_y = h
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGB"
    scene.render.filepath = path
    scene.cycles.samples = 96
    t0 = time.time()
    bpy.ops.render.render(write_still=True)
    print("PREVIEW %s %.1fs" % (path, time.time() - t0))


# ---------------------------------------------------------------- build

add_world()
setup_preview_fog()
add_sun("sun", G["sun_pos"], rgb3(G["sun_colour"]), G["sun_intensity"], 2.0)
add_sun("bounce", G["bounce_pos"], rgb3(G["bounce_colour"]), G["bounce_intensity"], 1.0)
add_camera()

scene.render.engine = "CYCLES"
scene.cycles.device = "CPU"
scene.cycles.samples = SAMPLES
scene.cycles.use_adaptive_sampling = True
scene.cycles.use_denoising = True
scene.cycles.denoiser = "OPENIMAGEDENOISE"
scene.cycles.max_bounces = 6
scene.cycles.diffuse_bounces = 3
scene.cycles.glossy_bounces = 2
scene.cycles.transmission_bounces = 2

scene.view_settings.view_transform = "AgX"
try:
    scene.view_settings.look = "None"
except Exception as e:
    print("look:", e)
scene.view_settings.exposure = math.log2(G["exposure"])
scene.view_settings.gamma = 1.0
scene.render.image_settings.file_format = "PNG"
scene.render.image_settings.color_mode = "RGB"
scene.render.image_settings.color_depth = "8"

stage = build_stage()
stage_tris = sum(len(p.vertices) - 2 for p in stage.data.polygons)
print("STAGE triangles", stage_tris)

bake_image = bpy.data.images.new("stage_bake", RES, RES, alpha=False, float_buffer=True)
bake_image.colorspace_settings.name = "Non-Color"

floor_img = None
if opt["floor"]:
    floor_img = bpy.data.images.load(opt["floor"])
    floor_img.colorspace_settings.name = "sRGB"
    print("floor image", floor_img.size[0], floor_img.size[1])
stage.data.materials.append(make_material("stage", 0.95, bake_image, floor_img))

OBJECTS = [
    ("chair", os.path.join(IN_DIR, "chair", "mid_century_lounge_chair_1k.gltf"), 0.95),
    ("pot", os.path.join(IN_DIR, "pot", "brass_pot_01_1k.gltf"), 0.66),
    ("book", os.path.join(IN_DIR, "book", "book.glb"), 0.0312, 0.70),  # widest side 0.70 m, same rule as the page
]

for entry in OBJECTS:
    oid, path, height = entry[0], entry[1], entry[2]
    max_size = entry[3] if len(entry) > 3 else None
    if ONLY and oid != ONLY:
        continue
    meshes, tris = import_object(path, height, max_size)
    for ob in meshes:
        ob.visible_camera = False   # in the shadows, not in the frame
        ob.visible_shadow = True
        ob.visible_diffuse = True
    png = os.path.join(OUT_DIR, "stage_%s.png" % oid)
    bake_stage(stage, bake_image, png)

    # camera match render: object back on, same light, AgX
    for ob in meshes:
        ob.visible_camera = True
    if PREVIEW:
        render_preview(os.path.join(OUT_DIR, "preview_%s.png" % oid))
    for ob in meshes:
        bpy.data.objects.remove(ob, do_unlink=True)

# export the stage once, no material: three assigns the baked map
stage.data.materials.clear()
for ob in scene.objects:
    ob.select_set(ob is stage)
bpy.context.view_layer.objects.active = stage
glb = os.path.join(OUT_DIR, "stage.glb")
bpy.ops.export_scene.gltf(
    filepath=glb,
    export_format="GLB",
    use_selection=True,
    export_apply=True,
    export_yup=True,
    export_texcoords=True,
    export_normals=True,
    export_materials="NONE",
)
print("GLB", glb, os.path.getsize(glb), "bytes")
print("DONE")