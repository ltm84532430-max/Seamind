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
    # Wrap the stole from the right shoulder to the hem. Each carved roll
    # casts a narrow asymmetric crease on the less pronounced inner fold.
    x = rx * math.copysign(abs(sx) ** 0.82, sx)
    front = max(0, sz)
    back = max(0, -sz)
    hem = 7.3 - 1.81 * sx + 1.19 * sx * sx + 0.42 * sin(3 * a)
    wrap = smooth((y - hem + 0.17) / 0.37)
    flare = 1 - y / 26
    phase = (
        27 * a
        + 0.39 * sin(5 * a)
        + 0.16 * flare * sin(a * 7)
        + 0.17 * sin(y * 0.26 + 3 * a)
    )
    flute = 0.11 * cos(phase) - 0.045 * cos(phase * 2) + 0.068 * cos(13 * a + 0.16 * y)
    fold = 0.045 * cos(8 * a + 0.12 * y) + 0.047 * cos(17 * a - 0.13 * y)
    band = x - 1.94 - 0.27 * math.sin((y - 15) * 0.15)
    fold += front * (
        0.38 * bell(band, 0.51)
        - 0.101 * bell(band + 0.50, 0.105)
        + 0.11 * bell(band - 0.41, 0.199)
        - 0.081 * bell(band - 0.69, 0.105)
    )
    fold += front * (
        0.203 * bell(x + 2.38 - (y - 12) * 0.036, 0.39)
        - 0.111 * bell(x + 2.02 - (y - 12) * 0.036, 0.125)
    )
    # Fan out broad ridges from the centre of the mantle towards the axillae.
    b = y - 18.49 - 0.29 * x * x
    cowl = 0.308 * bell(b - 0.462, 0.78) - 0.092 * bell(b + 0.36, 0.21)
    cowl += 0.104 * bell(b - 1.46 - 0.24 * x, 0.43) * bell(x + 1.88, 1.19)
    cowl += 0.166 * bell(b - 1.141 + 0.39 * x, 0.29) * bell(x - 0.96, 1.22)
    fold += front * cowl * (1 - smooth((x - 1.06) / 0.68))
    fold += front * (
        0.13 * bell(y - 10.7 + 1.78 * x, 0.48) - 0.052 * bell(y - 9.9 + 1.78 * x, 0.24)
    )
    fold += back * (
        0.25 * bell(b, 0.78)
        - 0.096 * bell(b + 0.69, 0.26)
        + 0.093 * bell(b - 1.45, 0.445)
    )
    # Carve a double border into the cowl rather than laying a cord over it.
    collar = y - 21.2 - 1.41 * x * x
    fold += (
        front
        * (0.10 * bell(collar, 0.34) - 0.069 * bell(collar + 0.32, 0.178))
        * smooth((y - 20.5) / 0.54)
    )
    fold += 0.121 * bell(y - hem - 0.20, 0.136)
    drape = wrap * (0.214 + fold) + (1 - wrap) * flute
    drop = 0.59 * front * smooth((y - 22.9) / 2.82) * bell(x, 1.25)
    return (
        x + sx * drape,
        8.11 + y - drop,
        (rz + drape) * math.copysign(abs(sz) ** 0.85, sz),
    )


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
    sleeve = 1 - smooth((d - 8.43) / 2.46)
    seam = d + 3.51 * t - 0.39 * t * t + 0.22 * sin(1.25 * d) * t
    folds = 0
    for center, depth, width in [
        (4.92, 0.169, 0.48),
        (6.61, 0.228, 0.53),
        (8.45, 0.223, 0.64),
        (10.23, 0.123, 0.43),
    ]:
        folds += depth * bell(seam - center, width) - depth * 0.48 * bell(
            seam - center + 0.73 * width, 0.34 * width
        )
    bottom += 0.188 * folds
    w = profile(d, [(2, 1.56), (4, 1.33), (8, 0.897), (10.89, 0.586)]) + sleeve * folds
    w += 0.086 * bell(d - 10.716, 0.092) - 0.039 * bell(d - 10.517, 0.054)
    depth = math.copysign(abs(cos(a)) ** 0.7, cos(a)) * w
    return (sign * d, 8 + bottom + (top - bottom) * t, 0.07 + depth + 0.23 * v)


def sat(value):
    return max(0.0, min(1.0, value))


def smooth(value):
    t = sat(value)
    return t * t * (3 - 2 * t)


def head(u, v):
    # Concentrate samples in the face and keep the bridge, eyelids, lips and
    # short, angular beard on one surface. The profile leans over the bay.
    a = 2 * pi * u
    a += 0.51 * cos(a)
    y = 24.70 + 5.24 * v
    rx = profile(
        y,
        [
            (24.70, 1.06),
            (25.57, 0.96),
            (25.89, 0.90),
            (26.04, 0.99),
            (26.60, 1.14),
            (27.15, 1.27),
            (27.72, 1.34),
            (28.52, 1.31),
            (28.92, 1.23),
            (29.27, 1.09),
            (29.60, 0.80),
            (29.83, 0.48),
            (29.94, 0.006),
        ],
    )
    rz = profile(
        y,
        [
            (24.7, 1.10),
            (25.62, 1.05),
            (25.80, 1.16),
            (25.98, 1.44),
            (26.37, 1.57),
            (27.49, 1.59),
            (28.55, 1.55),
            (29.09, 1.39),
            (29.55, 1.01),
            (29.84, 0.54),
            (29.94, 0.009),
        ],
    )
    x = rx * cos(a)
    X = abs(x)
    front = max(0, sin(a))
    z = rz * math.copysign(abs(sin(a)) ** 0.78, sin(a))
    if front > 0:
        # Carved malar planes, sockets, eyelid rims and the long stepped brow.
        arch = 28.53 - 0.19 * ((X - 0.57) / 0.55) ** 2
        brow = bell(y - arch, 0.124) * bell(X - 0.58, 0.55)
        orbit = bell(y - 28.17, 0.227) * bell(X - 0.615, 0.395)
        cheek = bell(y - 27.69 + 0.09 * X, 0.319) * bell(X - 0.78, 0.345)
        f = 0.14 * brow - 0.306 * orbit + 0.138 * cheek
        f -= 0.07 * bell(X - 1.05, 0.14) * bell(y - 28.23, 0.36)
        relative = (X - 0.635) / 0.355
        lid = 28.19 - 0.168 * relative**2 - 0.023 * relative
        mask = 1 - smooth((abs(relative) - 0.78) / 0.32)
        f += mask * (
            0.085 * bell(y - lid - 0.026, 0.051) - 0.055 * bell(y - lid + 0.027, 0.042)
        )
        f += 0.158 * bell(y - 28.125, 0.145) * bell(X - 0.635, 0.238)
        f -= 0.023 * bell(y - 27.971 - 0.025 * relative, 0.041) * bell(X - 0.624, 0.289)
        # Shallow triangular bridge becomes a sharply cut tip and two alae.
        bridge = (
            0.504 * smooth((28.89 - y) / 1.44) * smooth((y - 27.18 + 0.26 * X) / 0.37)
        )
        radius = 0.163 + 0.047 * bell(y - 27.56, 0.31)
        f += bridge * exp(-((X / radius) ** 2.16))
        f += 0.092 * bell(y - 27.53, 0.139) * bell(X, 0.14)
        f += 0.158 * bell(X - 0.187, 0.101) * bell(y - 27.395, 0.133)
        f -= 0.104 * bell(X - 0.126, 0.059) * bell(y - 27.324, 0.063)
        f -= 0.031 * bell(X - 0.31, 0.054) * bell(y - 27.344, 0.107)
        # Downturned lip line and the chiselled moustache, merging into the chin.
        mouth = 26.901 - 0.116 * (X / 0.52) ** 2 - 0.023 * bell(X, 0.082)
        lips = 1 - smooth((X - 0.39) / 0.19)
        f += 0.137 * bell(X, 0.52) * bell(y - 27.015, 0.207)
        f += lips * (
            0.102 * bell(y - mouth - 0.078, 0.061)
            + 0.085 * bell(y - mouth + 0.079, 0.098)
            - 0.088 * bell(y - mouth, 0.031)
        )
        f -= 0.022 * bell(y - mouth + 0.205, 0.10) * bell(X, 0.36)
        f -= (
            0.031
            * bell(X - (0.366 + 0.39 * (27.24 - y)), 0.045)
            * bell(y - 26.99, 0.25)
        )
        f += 0.02 * bell(X - 0.085, 0.043) * bell(y - 27.184, 0.107)
        f -= 0.028 * bell(X - 0.64, 0.074) * bell(y - 26.75, 0.22)
        bevel = abs(X - 0.34)
        f += 0.186 * bell(X, 0.47) * bell(y - 26.29, 0.34)
        f += 0.105 * bell(y - 26.12, 0.186) * (1 - smooth((X - 0.25) / 0.20))
        f -= 0.068 * bell(bevel, 0.062) * bell(y - 26.082, 0.10)
        f -= 0.12 * bell(y - 25.796 - 0.26 * X, 0.15)
        f -= 0.34 * smooth((X - 0.45) / 0.68) * bell(y - 26.38, 0.598)
        z += f * front**1.45
        y -= 0.185 * bell(y - 25.97, 0.21) * (1 - smooth((X - 0.206) / 0.494))
    return (x, 8 + y - 0.143 * z, z + 0.12 + 0.103 * (y - 25.54))


def hair_shell(u, v, sign):
    # A swept piece of stone per side with a central part and cut channels.
    t = v * pi / 2
    edge = 0.76 + 0.14 * bell(v - 0.72, 0.15) + 0.81 * smooth((v - 0.743) / 0.135)
    edge = min(edge, pi / 2)
    a = edge - (pi / 2 + edge) * u
    shoulder = (1 - v) ** 5
    cap = math.sqrt(max(0, 1 - max(0, (v - 0.654) / 0.346) ** 2))
    r = 1.48 * cap + 0.154 * shoulder
    flutes = u * 13 + 0.16 * sin(3 * t + 3 * u) + 0.11 * cos(4 * pi * u + v * 5)
    ridge = (0.032 * cos(2 * pi * flutes) - 0.017 * cos(4 * pi * flutes)) * (
        1 - 0.77 * u
    )
    rim = 0.049 * bell(u - 0.037, 0.026) - 0.029 * bell(u - 0.087, 0.016)
    r += cap * (ridge + rim)
    x = sign * r * cos(a)
    y = 33.21 + 4.75 * v - 0.13 * shoulder * cos(5 * a) + 0.042 * cap
    z = 0.16 + 0.377 * v + (r + 0.24 * cap) * sin(a)
    # The inner edge sweeps inwards toward the centre part above the temples.
    if u < 0.064:
        lip = smooth(1 - u / 0.064)
        x *= 1 - 0.085 * lip
        z -= 0.195 * lip * cap
    return (
        x,
        y
        - 0.143 * (z - 0.54)
        + 0.048 * bell(u, 0.062) * smooth((v - 0.808) / 0.079) * cap,
        z,
    )


def open_hand(sign):
    existing = set(scene.objects)

    # +Z is the palm. Blend the wrist, thenar pad and metacarpal arch.
    def palm(u, v):
        a = 2 * pi * u
        x = 10.75 + 1.54 * v
        width = profile(
            v,
            [
                (0, 0.431),
                (0.24, 0.436),
                (0.51, 0.575),
                (0.79, 0.612),
                (0.94, 0.556),
                (1, 0.515),
            ],
        )
        height = math.copysign(abs(sin(a)) ** 0.84, sin(a))
        thick = profile(
            v, [(0, 0.432), (0.20, 0.334), (0.53, 0.304), (0.81, 0.244), (1, 0.169)]
        )
        depth = thick * math.copysign(abs(cos(a)) ** 0.63, cos(a))
        if cos(a) > 0:
            depth += cos(a) * (
                0.106 * bell(height - 0.41, 0.39) * bell(v - 0.52, 0.25)
                - 0.11 * bell(height, 0.4) * bell(v - 0.77, 0.31)
                - 0.067 * bell(height + 0.07, 0.107) * bell(v - 0.656, 0.044)
            )
        else:
            depth -= 0.013 * (cos(height * 12.1) + 1) * bell(v - 0.74, 0.24)
        return (
            sign * x,
            30.81 + 0.023 * sin(v * pi) + width * height,
            0.301 + 0.154 * v + depth,
        )

    grid("Palm and carpus", 60, 42, palm, sign > 0, (2, 1))
    for k, length in enumerate([1.49, 1.76, 1.63, 1.26]):

        def finger(u, v):
            a = 2 * pi * u
            y = 31.218 - 0.266 * k
            x = 12.12 + length * v
            scale = (
                1
                - 0.128 * v
                + 0.083 * bell(v - 0.36, 0.087)
                + 0.061 * bell(v - 0.682, 0.069)
            )
            scale *= math.sqrt(max(0, 1 - max(0, (v - 0.913) / 0.087) ** 2))
            width = [0.146, 0.15, 0.139, 0.126][k] * scale
            flex = 0.095 * bell(v - 0.74, 0.48) - 0.028 * bell(v - 0.34, 0.22)
            groove = (
                0.02
                * (bell(v - 0.385, 0.028) + bell(v - 0.688, 0.021))
                * max(0, cos(a))
            )
            return (
                sign * x,
                y + width * sin(a) + (0.058 - 0.035 * k) * v - 0.061 * v * v,
                0.447 + flex + 0.143 * v + (width * 1.17 - groove) * cos(a),
            )

        grid("Phalanges", 20, 30, finger, sign > 0, (1, 1))
    line(
        "Thumb",
        [
            (sign * 11.26, 30.913, 0.384, 1.16),
            (sign * 11.76, 31.209, 0.659, 1.2),
            (sign * 12.14, 31.303, 0.77, 0.97),
            (sign * 12.49, 31.267, 0.879, 0.91),
            (sign * 12.73, 31.23, 0.924, 0.70),
            (sign * 12.811, 31.219, 0.932, 0.06),
        ],
        0.189,
    )
    # Join the palm pads, fingers and thumb as a single watertight carving.
    bpy.ops.object.select_all(action="DESELECT")
    pieces = [ob for ob in scene.objects if ob not in existing]
    for piece in pieces:
        piece.select_set(True)
    bpy.context.view_layer.objects.active = pieces[0]
    bpy.ops.object.convert(target="MESH")
    bpy.ops.object.join()
    hand = bpy.context.active_object
    bm = bmesh.new()
    bm.from_mesh(hand.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts[:], dist=0.0001)
    bmesh.ops.holes_fill(bm, edges=[e for e in bm.edges if e.is_boundary])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    bm.to_mesh(hand.data)
    bm.free()
    hand.data.remesh_voxel_size = 0.017
    hand.data.use_remesh_preserve_attributes = False
    bpy.ops.object.voxel_remesh()
    smooth_mesh = hand.modifiers.new("Blend knuckles", "SMOOTH")
    smooth_mesh.factor = 0.81
    smooth_mesh.iterations = 7
    simplify = hand.modifiers.new("Palm retopology", "DECIMATE")
    simplify.ratio = min(1, 7200 / len(hand.data.polygons))
    bpy.ops.object.convert(target="MESH")
    hand.data.polygons.foreach_set(
        "use_smooth", np.ones(len(hand.data.polygons), dtype=bool)
    )
    hand.data.materials.clear()
    hand.data.materials.append(stone)


def sculpture():
    grid("Pleated tunic and mantle", 240, 184, torso, True, (17, 26))
    grid("Portrait", 264, 202, head, True, (8, 6))
    oval("Nape", (0, 34.49, -0.136), (1.378, 1.664, 1.337))
    for sign in [-1, 1]:
        grid("Hanging sleeve", 68, 84, lambda u, v: arm(u, v, sign), sign > 0, (9, 9))
        open_hand(sign)
        grid(
            "Combed hair",
            112,
            68,
            lambda u, v: hair_shell(u, v, sign),
            sign < 0,
            (5, 5),
        )
        oval("Foot", (sign * 1.36, 8.21, 2.01), (0.81, 0.25, 0.87))
        for i in range(5):
            oval(
                "Toe",
                (sign * (0.75 + i * 0.29), 8.15, 2.67 - i * 0.054),
                (0.185, 0.15, 0.33),
            )
    # Shallow, bevelled Sacred Heart bas-relief.
    crest = [
        (
            0.033 * (16 * sin(t) ** 3),
            30.014
            + 0.032 * (13 * cos(t) - 5 * cos(2 * t) - 2 * cos(3 * t) - cos(4 * t)),
        )
        for t in np.linspace(0, 2 * pi, 56, endpoint=False)
    ]
    verts = [(x, y, z) for z in (2.149, 2.55) for x, y in crest]
    n = len(crest)
    faces = [(i, n + i, n + (i + 1) % n, (i + 1) % n) for i in range(n)] + [
        tuple(range(2 * n - 1, n - 1, -1))
    ]
    heart = obj("Sacred Heart", verts, faces, stone, False)
    bevel = heart.modifiers.new("Relief bevel", "BEVEL")
    bevel.width = 0.045
    bevel.segments = 3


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


def bake_recesses(mesh):
    """Bake soft occlusion into the exported colour attribute in object space."""
    from mathutils import Vector
    from mathutils.bvhtree import BVHTree

    tree = BVHTree.FromPolygons(
        [v.co for v in mesh.vertices], [p.vertices[:] for p in mesh.polygons]
    )
    rays = []
    for i in range(36):
        z = (i + 0.5) / 18 - 1
        r = math.sqrt(1 - z * z)
        rays.append(Vector((r * cos(i * 2.39996), r * sin(i * 2.39996), z)))
    shade = np.ones(len(mesh.vertices), dtype="f")
    for i, vert in enumerate(mesh.vertices):
        if vert.co.z < 8.08:
            continue
        normal = vert.normal
        point = vert.co + normal * 0.012
        total = 0.0
        for ray in rays:
            facing = normal.dot(ray)
            if facing <= 0.024:
                continue
            distance = tree.ray_cast(point, ray, 1.8)[3]
            if distance is not None:
                total += facing * (1 - distance / 1.8)
        shade[i] = max(0.24, 1 - total * 0.11)
    edges = np.empty(len(mesh.edges) * 2, dtype="i")
    mesh.edges.foreach_get("vertices", edges)
    a, b = edges[0::2], edges[1::2]
    deg = np.bincount(edges, minlength=len(shade))
    for i in range(2):
        shade = (
            2 * shade
            + np.bincount(a, shade[b], len(shade))
            + np.bincount(b, shade[a], len(shade))
        ) / (deg + 2)
    attr = mesh.color_attributes.new(
        name="Stone occlusion", type="BYTE_COLOR", domain="POINT"
    )
    colors = np.ones((len(shade), 4), dtype="f")
    colors[:, :3] = shade[:, None]
    attr.data.foreach_set("color", colors.ravel())
    mesh.color_attributes.active_color = attr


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
    bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 4])
    bm.to_mesh(mesh)
    bm.free()
    mesh.update()
    bake_recesses(mesh)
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
        export_vertex_color="ACTIVE",
    )


build()
