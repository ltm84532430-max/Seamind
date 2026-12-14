"""Blender 5: model in metres, +Z faces the bay in the exported glTF."""

import os
import math
from math import sin, cos, pi, exp
from pathlib import Path

import bpy
import bmesh
import numpy as np

cache = Path(os.environ["RIO_CACHE"])
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.unit_settings.system = "METRIC"


def material(name, color, rough=0.76, metal=0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bs = m.node_tree.nodes.get("Principled BSDF")
    bs.inputs["Base Color"].default_value = (*color, 1)
    bs.inputs["Roughness"].default_value = rough
    bs.inputs["Metallic"].default_value = metal
    return m


stone = material("Soapstone", (0.76, 0.738, 0.668))
slate = material("Basalt", (0.086, 0.096, 0.096), 0.43)
trim = material("Granite", (0.34, 0.324, 0.29))
tile = material("Paving", (0.55, 0.53, 0.48))
brass = material("Bronze", (0.14, 0.119, 0.077), 0.43, 0.55)
gap = material("Recess", (0.036, 0.034, 0.029))
hair = material("Carved stone", (0.56, 0.54, 0.49))


# UV-space triangular tessera relief. Bake normals and cavity into tileable PBR maps.
def relief():
    y, x = np.mgrid[0:1024, 0:1024] / 32
    u, v = x - y * 0.5, y
    a, b = u % 1, v % 1
    edge = np.minimum.reduce([a, 1 - a, b, 1 - b, abs(1 - a - b)])
    rng = np.random.default_rng(1971)
    t = rng.random((32, 32, 2))[
        np.floor(v).astype(int) % 32,
        np.floor(u).astype(int) % 32,
        (a + b > 1).astype(int),
    ]
    wear = rng.normal(size=u.shape)
    height = np.clip(edge * 14, 0, 1) * 0.12 + 0.09 * t + 0.006 * wear
    dy, dx = np.gradient(height)
    normal = np.stack([-dx * 2, -dy * 2, np.ones_like(dx)], axis=-1)
    normal = normal / np.linalg.norm(normal, axis=2)[:, :, None]
    value = np.clip(
        0.89 + 0.11 * t + 0.023 * wear - 0.18 * (1 - np.clip(edge * 14, 0, 1)), 0, 1
    )
    for name, ch in [
        ("Tiles", np.dstack([value, value, value * 0.985])),
        ("Relief", normal * 0.5 + 0.5),
    ]:
        image = bpy.data.images.new(name, width=1024, height=1024, alpha=False)
        image.colorspace_settings.name = "Non-Color"
        image.pixels.foreach_set(
            np.dstack([ch, np.ones_like(value)]).astype("f").ravel()
        )
        image.filepath_raw = str(cache / (name + ".png"))
        image.file_format = "PNG"
        image.save()
        image.pack()
        tree = stone.node_tree
        sampler = tree.nodes.new("ShaderNodeTexImage")
        sampler.image = image
        bs = tree.nodes.get("Principled BSDF")
        if name == "Tiles":
            image.colorspace_settings.name = "sRGB"
            tree.links.new(sampler.outputs[0], bs.inputs["Base Color"])
        else:
            bump = tree.nodes.new("ShaderNodeNormalMap")
            bump.inputs["Strength"].default_value = 0.52
            tree.links.new(sampler.outputs[0], bump.inputs["Color"])
            tree.links.new(bump.outputs[0], bs.inputs["Normal"])


def vec(v):
    x, y, z = v
    return (x, -z, y)


def obj(name, vertices, faces, mat=stone, smooth=True, uv=None):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata([vec(p) for p in vertices], [], faces)
    mesh.materials.append(mat)
    if smooth:
        mesh.polygons.foreach_set("use_smooth", np.ones(len(faces), dtype=bool))
    if uv is not None:
        layer = mesh.uv_layers.new()
        loops = np.empty(len(mesh.loops), dtype="i")
        mesh.loops.foreach_get("vertex_index", loops)
        layer.data.foreach_set("uv", np.array(uv, dtype="f")[loops].ravel())
    mesh.update()
    ob = bpy.data.objects.new(name, mesh)
    scene.collection.objects.link(ob)
    return ob


def grid(name, nu, nv, sample, flip=False, scale=(8, 8), mat=stone):
    coords = [(i / nu, j / nv) for j in range(nv + 1) for i in range(nu + 1)]
    faces = []
    for j in range(nv):
        for i in range(nu):
            k = i + j * (nu + 1)
            f = (k, k + 1, k + nu + 2, k + nu + 1)
            faces.append(f[::-1] if flip else f)
    return obj(
        name,
        [sample(u, v) for u, v in coords],
        faces,
        mat,
        True,
        [(u * scale[0], v * scale[1]) for u, v in coords],
    )


def oval(name, center, r, mat=stone, rot=0):
    def point(u, v):
        a, h = 2 * pi * u, (v - 0.5) * pi
        x, y, z = r[0] * cos(h) * cos(a), r[1] * sin(h), r[2] * cos(h) * sin(a)
        return (
            center[0] + x * cos(rot) - y * sin(rot),
            center[1] + y * cos(rot) + x * sin(rot),
            center[2] + z,
        )

    return grid(name, 24, 12, point, True, (r[0] * 5, r[1] * 3), mat)


def line(name, points, r, mat=stone):
    c = bpy.data.curves.new(name, "CURVE")
    c.dimensions = "3D"
    c.bevel_depth = r
    c.bevel_resolution = 2
    c.use_fill_caps = True
    c.resolution_u = 5
    spline = c.splines.new("BEZIER")
    spline.bezier_points.add(len(points) - 1)
    for p, v in zip(spline.bezier_points, points):
        p.co = vec(v[:3])
        p.handle_left_type = p.handle_right_type = "AUTO"
        if len(v) > 3:
            p.radius = v[3]
    c.materials.append(mat)
    ob = bpy.data.objects.new(name, c)
    scene.collection.objects.link(ob)
    return ob


def solid(name, outline, low, high, mat, bevel=0.045):
    n = len(outline)
    ob = obj(
        name,
        [(x, y, z) for y in [low, high] for x, z in outline],
        [tuple(range(n)), tuple(range(2 * n - 1, n - 1, -1))]
        + [(i, i + n, (i + 1) % n + n, (i + 1) % n) for i in range(n)],
        mat,
        False,
    )
    if bevel:
        m = ob.modifiers.new("Cut edges", "BEVEL")
        m.width = bevel
        m.segments = 2
        m.harden_normals = True
    return ob


def block(name, x, y, z, w, h, d, mat, bevel=0.035):
    return solid(
        name,
        [
            (x - w / 2, z - d / 2),
            (x + w / 2, z - d / 2),
            (x + w / 2, z + d / 2),
            (x - w / 2, z + d / 2),
        ],
        y - h / 2,
        y + h / 2,
        mat,
        bevel,
    )


def profile(t, keys):
    for (a, b), (c, d) in zip(keys, keys[1:]):
        if t <= c:
            return b + (d - b) * max(0, (t - a) / (c - a))
    return keys[-1][1]


def bell(d, w):
    return exp(-((d / w) ** 2))


def torso(u, v):
    a, y = u * 2 * pi, v * 25.85
    sx, sz = cos(a), sin(a)
    rx = profile(
        y,
        [
            (0, 2.88),
            (9, 2.78),
            (17, 3.02),
            (22, 3.48),
            (23.94, 3.61),
            (24.66, 3.32),
            (25.25, 2.85),
            (25.85, 1.04),
        ],
    )
    rz = profile(y, [(0, 2.04), (13, 1.97), (22, 2.24), (24.6, 2.08), (25.85, 1.11)])
    x = rx * math.copysign(abs(sx) ** 0.82, sx)
    hem = 7.6 - 1.5 * sx + 1.08 * sx * sx
    # Narrow vertical tunic flutes beneath an asymmetrical, diagonally wrapped mantle.
    wrap = 1 / (1 + exp((hem - y) * 17))
    flute = 0.14 * cos(31 * a + 0.15 * sin(y * 0.56)) - 0.044 * cos(62 * a)
    front = max(0, sz)
    back = max(0, -sz)
    fold = 0.11 * cos(a * 12 + 0.3 * sin(y * 0.39)) + 0.08 * cos(a * 19 + y * 0.18)
    fold += 0.26 * bell(x - 1.78 + 0.015 * (25 - y), 0.47) * front
    fold -= 0.12 * bell(x - 1.34, 0.12) * front
    fold += 0.24 * bell(x + 1.92 - 0.055 * (y - 12), 0.28) * front
    fold += front * (
        0.31 * bell(y - 18.75 - 0.37 * x * x, 0.67)
        - 0.145 * bell(y - 17.8 - 0.34 * x * x, 0.32)
    )
    fold += front * 0.2 * bell(y - 12 + 1.28 * x, 0.45)
    fold += back * (
        0.28 * bell(y - 18.1 - 0.37 * x * x, 0.69)
        - 0.11 * bell(y - 17.2 - 0.37 * x * x, 0.28)
    )
    drape = wrap * (0.21 + fold) + (1 - wrap) * flute
    return (x + sx * drape, 8.11 + y, (rz + drape) * math.copysign(abs(sz) ** 0.85, sz))


def arm(u, v, sign):
    d = 2.42 + 8.47 * v
    a = u * pi * 2
    top = profile(
        d,
        [
            (2, 25.52),
            (3.5, 25.10),
            (4.9, 24.44),
            (7.7, 23.94),
            (9.6, 23.55),
            (10.89, 23.49),
        ],
    )
    bottom = profile(
        d, [(2, 18.1), (3.6, 18.69), (5.63, 19.43), (8.49, 19.39), (10.89, 22.24)]
    )
    t = (sin(a) + 1) / 2
    sleeve = 0.26 + 0.74 * min(1, (10.89 - d) / 6)
    folds = sin((d + 3 * t) * 3.55) * 0.18 + sin((d + 3.5 * t) * 6.4) * 0.034
    w = profile(d, [(2, 1.96), (4, 1.39), (8, 0.86), (10.89, 0.65)]) + sleeve * folds
    depth = math.copysign(abs(cos(a)) ** 0.7, cos(a)) * w
    return (sign * d, 8 + bottom + (top - bottom) * t, 0.07 + depth + 0.23 * v)


def head(u, v):
    a, y = 2 * pi * u, 24.25 + 5.75 * v
    rx = profile(
        y,
        [
            (24.25, 1.22),
            (25.56, 0.85),
            (26.1, 0.88),
            (26.83, 1.15),
            (28.26, 1.36),
            (29.04, 1.32),
            (29.6, 1.01),
            (29.9, 0.55),
            (30, 0.025),
        ],
    )
    rz = profile(
        y,
        [
            (24.25, 1.42),
            (25.6, 1.14),
            (26.3, 1.43),
            (27.9, 1.55),
            (29, 1.38),
            (29.7, 0.92),
            (30, 0.02),
        ],
    )
    x = rx * cos(a)
    face = max(0, sin(a)) ** 3
    detail = 0.19 * bell(y - 27.98, 0.158) - 0.21 * bell(y - 27.72, 0.153) * bell(
        abs(x) - 0.54, 0.39
    )
    detail += 0.43 * bell(x, 0.205) * bell(y - 27.49, 0.55) + 0.27 * bell(
        x, 0.22
    ) * bell(y - 27.18, 0.15)
    detail += 0.17 * bell(y - 26.78, 0.096) * bell(x, 0.43) + 0.12 * bell(
        y - 26.62, 0.081
    ) * bell(x, 0.39)
    detail += 0.38 * bell(y - 26.22, 0.36) * bell(x, 0.58) - 0.09 * bell(
        y - 26.7, 0.032
    )
    z = rz * sin(a) + face * detail + 0.11
    return (x, 8 + y - 0.18 * z, z + (y - 25.5) * 0.124)


def sculpture():
    grid("Pleated tunic and mantle", 240, 184, torso, True, (17, 26))
    grid("Portrait", 152, 108, head, True, (8, 6))
    for sign in [-1, 1]:
        grid("Hanging sleeve", 68, 84, lambda u, v: arm(u, v, sign), sign > 0, (9, 9))
        oval("Cuff", (sign * 10.86, 30.89, 0.30), (0.12, 0.63, 0.65), hair)
        oval("Palm", (sign * 11.68, 30.80, 0.39), (1.02, 0.607, 0.34))
        for k, length in enumerate([1.46, 1.74, 1.63, 1.30]):
            y = 31.165 - 0.269 * k
            end = 12.19 + length
            line(
                "Finger",
                [
                    (sign * 12, y, 0.42, 1.17),
                    (sign * (end - 0.6), y - 0.045, 0.55, 1),
                    (sign * (end - 0.14), y - 0.052, 0.63, 0.92),
                    (sign * end, y - 0.074, 0.63, 0.3),
                ],
                0.155,
            )
        line(
            "Thumb",
            [
                (sign * 11.32, 31.03, 0.57, 1.6),
                (sign * 11.94, 31.24, 0.8, 1.22),
                (sign * 12.63, 31.20, 0.95, 0.86),
                (sign * 12.74, 31.16, 0.97, 0.32),
            ],
            0.186,
        )
        line(
            "Brow",
            [
                (sign * 0.12, 35.67, 2.179, 0.4),
                (sign * 0.55, 35.73, 1.988, 1),
                (sign * 1.02, 35.69, 1.55, 0.2),
            ],
            0.106,
        )
        line(
            "Lid",
            [
                (sign * 0.19, 35.387, 1.854, 0.25),
                (sign * 0.53, 35.379, 1.745, 0.65),
                (sign * 0.83, 35.45, 1.591, 0.05),
            ],
            0.098,
            hair,
        )
        for i in range(12):
            a = (i / 11) * 2.15 - 0.57
            dx, dz = sign * cos(a), -sin(a)
            line(
                "Centre-parted hair",
                [
                    (sign * 0.08, 37.98, 0.64 + dz * 0.12, 0.6),
                    (dx * 0.99, 37.51, 0.57 + dz * 1.01, 1),
                    (dx * 1.32, 36.49, 0.4 + dz * 1.42, 1.2),
                    (dx * 1.41, 34.64, 0.22 + dz * 1.43, 1.09),
                    (dx * 1.6, 33.46 + i * 0.016, 0.16 + dz * 1.32, 0.37),
                ],
                0.22,
                hair if i % 3 == 1 else stone,
            )
        for i in range(5):
            line(
                "Beard",
                [
                    (sign * (0.78 - 0.145 * i), 34.83, 1.48 + 0.067 * i, 0.7),
                    (sign * (0.62 - 0.13 * i), 34.15, 1.7 + 0.062 * i, 1),
                    (sign * 0.09, 33.42 + 0.09 * i, 1.68, 0.21),
                ],
                0.145,
                hair,
            )
        oval("Foot", (sign * 1.36, 8.21, 2.01), (0.81, 0.25, 0.87))
        for i in range(5):
            oval(
                "Toe",
                (sign * (0.75 + i * 0.29), 8.15, 2.67 - i * 0.054),
                (0.185, 0.15, 0.33),
            )
        line(
            "Neck trim",
            [
                (sign * 1.57, 33.5, 1.39),
                (sign * 1.25, 31.76, 2.48),
                (sign * 0.67, 29.7, 2.48),
                (0, 29.27, 2.46),
            ],
            0.099,
            hair,
        )
    oval("Sacred Heart", (0, 30.27, 2.495), (0.32, 0.43, 0.15))
    line(
        "Lappet",
        [
            (2.45, 33.4, 1.66, 0.25),
            (2.03, 29.76, 2.29, 1),
            (1.77, 24, 2.34, 1),
            (1.48, 17.12, 2.29, 0.78),
            (1.46, 15.92, 2.18, 0.35),
        ],
        0.21,
    )


def plaza():
    octagon = [
        (-2.9, -4.44),
        (2.9, -4.44),
        (4.44, -2.9),
        (4.44, 2.9),
        (2.9, 4.44),
        (-2.9, 4.44),
        (-4.44, 2.9),
        (-4.44, -2.9),
    ]

    def ring(f):
        return [(x * f, z * f) for x, z in octagon]

    solid("Chapel", ring(1), 0, 8.01, slate, 0.10)
    solid("Footing", ring(1.045), -0.1, 0.5, slate)
    solid("Abacus", ring(0.964), 7.98, 8.12, trim)
    for i in range(9):
        solid("Stone course", ring(1.002), i * 0.83 + 0.56, i * 0.83 + 0.58, gap, 0.004)
    for side in [-1, 1]:
        block("Chapel entrance", 0, 1.54, side * 4.485, 2.07, 3.08, 0.08, gap)
        for j in range(9):
            block(
                "Door slat",
                0.24 * j - 0.96,
                1.47,
                side * 4.545,
                0.043,
                2.96,
                0.072,
                brass,
                0.012,
            )
        for j in [-1, 1]:
            block("Jamb", j * 1.13, 1.6, side * 4.56, 0.26, 3.2, 0.33, trim)
        block("Lintel", 0, 3.16, side * 4.64, 2.58, 0.3, 0.51, trim)
    outline = [
        (-10, -8),
        (-7, -12),
        (6, -12),
        (11, -9),
        (12, 6),
        (7, 11),
        (2.3, 13),
        (-2.3, 13),
        (-9, 12),
        (-13, 7),
        (-13, -4),
    ]
    solid("Retaining wall", outline, -5, -0.42, slate)
    solid("Lookout", outline, -0.43, 0.013, tile)
    block("Walkway edge", 0, -3, 20.5, 4.72, 5.92, 16.8, trim)
    block("Paved path", 0, 0.026, 16.4, 4.5, 0.061, 24, slate)
    for i in range(30):
        block(
            "Stair", 0, -1.22 - i * 0.16, 29 + i * 0.414, 5.6, 2.42, 0.439, trim, 0.017
        )
    for s in [-1, 1]:
        for i in range(13):
            block(
                "Approach",
                s * 7.9,
                -0.25 - i * 0.16,
                -7 - i * 0.4,
                2.84,
                0.5,
                0.434,
                tile,
            )
        for i in range(6):
            block(
                "Paving inlay",
                0,
                0.017,
                s * (5.13 + i * 1.06),
                18,
                0.012,
                0.019,
                trim,
                0.002,
            )
    for i, (a, b) in enumerate(zip(outline, outline[1:] + outline[:1])):
        if i == 6:
            continue
        rail(a, b)
    for side in [-1, 1]:
        rail((side * 2.3, 13), (side * 2.3, 28.7))


def rail(a, b):
    length = math.dist(a, b)
    steps = math.ceil(length / 1.62)
    for i in range(steps + 1):
        x, z = (a[j] + i * (b[j] - a[j]) / steps for j in [0, 1])
        block("Post", x, 0.54, z, 0.175, 1.12, 0.175, trim, 0.015)
    for y in [0.28, 0.61, 1.08]:
        line("Balustrade", [(a[0], y, a[1]), (b[0], y, b[1])], 0.056, brass)


def build():
    relief()
    sculpture()
    plaza()
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.convert(target="MESH")
    bpy.context.view_layer.objects.active = next(iter(scene.objects))
    bpy.ops.object.join()
    monument = bpy.context.active_object
    monument.name = "Corcovado"
    # Project local coordinates onto unmapped trim and curves for stone detail.
    mesh = monument.data
    uv = mesh.uv_layers.active
    for poly in mesh.polygons:
        if all(uv.data[i].uv.length_squared == 0 for i in poly.loop_indices):
            for i in poly.loop_indices:
                x, y, z = mesh.vertices[mesh.loops[i].vertex_index].co
                uv.data[i].uv = (x + y * 0.35, z + y * 0.39)
    # Weld parametric seams before subdivision. Maintain cut edges on the masonry.
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.remove_doubles(bm, verts=bm.verts[:], dist=0.0003)
    bm.to_mesh(mesh)
    bm.free()
    mesh.update()
    high = monument.modifiers.new("Sculpt master", "SUBSURF")
    high.levels = 0
    high.render_levels = 2
    high.show_viewport = False
    high.show_render = False
    bpy.context.scene.render.engine = "CYCLES"
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(
        filepath=str(Path(__file__).with_name("corcovado.blend")), compress=True
    )
    bpy.ops.export_scene.gltf(
        filepath=str(cache / "master.glb"),
        export_format="GLB",
        export_apply=False,
        export_yup=True,
        export_tangents=True,
    )


build()
