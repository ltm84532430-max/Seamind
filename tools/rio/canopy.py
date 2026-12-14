"""Render a transparent atlas of eight original Atlantic forest crown variants."""

from pathlib import Path
from math import pi, cos, sin
import random
import bpy
from mathutils import Vector
import numpy as np

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = "CYCLES"
scene.cycles.samples = 5
scene.cycles.use_denoising = False
scene.render.resolution_x = 1536
scene.render.resolution_y = 768
scene.render.resolution_percentage = 100
scene.render.film_transparent = True
scene.render.image_settings.color_mode = "RGBA"
scene.view_settings.view_transform = "Standard"
scene.render.filepath = str(
    Path(__file__).resolve().parents[2] / "apps/desktop/public/rio/canopy.png"
)
bpy.ops.object.camera_add(location=(0, 0, 100))
scene.camera = bpy.context.object
scene.camera.data.type = "ORTHO"
scene.camera.data.ortho_scale = 40
scene.camera.data.clip_end = 250
bpy.ops.object.light_add(type="SUN", location=(0, 0, 30), rotation=(0.7, -0.62, 0))
sun = bpy.context.object
sun.data.energy = 3.0
sun.data.angle = 0.19
scene.world = bpy.data.worlds.new("Skylight")
scene.world.color = (0.44, 0.53, 0.68)
rng = random.Random(459076)
r = rng.random
vertices = []
faces = []
colors = []


def leaf(p, L, W, col):
    v = len(vertices)
    vertices.extend([p - L, p + W, p + L, p - W, p + Vector((0, 0, 0.025))])
    for i in range(4):
        faces.append((v + i, v + (i + 1) % 4, v + 4))
    colors.extend([(*col, 1)] * 5)


for n in range(8):
    origin = Vector(((n % 4 - 1.5) * 10, (n // 4 - 0.5) * 10, 0))
    for branch in range(76):
        a = branch * 2.399
        t = r() ** 0.5
        radius = 2.44 + t * 0.22 + 0.39 * r()
        center = origin + Vector(
            (
                cos(a) * t * radius,
                sin(a) * t * radius * (0.78 + 0.03 * n),
                2 * (1 - t * t) + r() * 0.84,
            )
        )
        width = 0.66 + r() * 0.63
        shade = 0.52 + r() * 0.48
        for j in range(144):
            b = pi * 2 * r()
            u = r() ** 0.45
            p = (
                center
                + Vector((u * cos(b), u * sin(b), 0.78 * (1 - u * u) + r() * 0.51))
                * width
            )
            ang = b + r() * 2
            L = Vector((cos(ang), sin(ang), r() - 0.69)) * (0.11 + r() * 0.19)
            W = Vector((-sin(ang), cos(ang), r() - 0.5)) * (0.056 + r() * 0.098)
            tint = shade * (0.5 + 0.55 * r()) * (1 - 0.43 * u)
            leaf(
                p,
                L,
                W,
                (tint * (0.13 + 0.018 * n), tint * (0.28 + 0.018 * n), tint * 0.085),
            )
mesh = bpy.data.meshes.new("Branches")
mesh.from_pydata(vertices, [], faces)
attribute = mesh.color_attributes.new(
    name="Chlorophyll", type="FLOAT_COLOR", domain="POINT"
)
attribute.data.foreach_set("color", np.array(colors, dtype="f").ravel())
material = bpy.data.materials.new("Forest")
material.use_nodes = True
graph = material.node_tree
color = graph.nodes.new("ShaderNodeVertexColor")
color.layer_name = "Chlorophyll"
bsdf = graph.nodes.get("Principled BSDF")
graph.links.new(color.outputs["Color"], bsdf.inputs["Base Color"])
bsdf.inputs["Roughness"].default_value = 0.92
mesh.materials.append(material)
scene.collection.objects.link(bpy.data.objects.new("Atlas", mesh))
bpy.ops.render.render(write_still=True)
