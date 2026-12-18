"""Mesh authoring helpers. Public coordinates match glTF: east, up, south."""

from collections import defaultdict
from math import cos, sin, tau
from mathutils import Vector
import bpy


class Parts:
    def __init__(self):
        self.batches = defaultdict(lambda: ([], []))

    def solid(self, name, mat, rings, level=0):
        v, f = self.batches[level, name, mat]
        n = len(rings[0])
        i = len(v)
        v.extend((x, -z, y) for ring in rings for x, y, z in ring)
        f.append(tuple(range(i + n - 1, i - 1, -1)))
        for r in range(len(rings) - 1):
            for j in range(n):
                k, l = i + j, i + (j + 1) % n
                f.append((k, l, l + n, k + n))
            i += n
        f.append(tuple(range(i, i + n)))

    def box(self, name, mat, x, y, z, w, h, d, level=0, bevel=0):
        u, v = w / 2, d / 2
        b = min(bevel, u * 0.8, v * 0.8)
        outline = [(-u, v), (u, v), (u, -v), (-u, -v)]
        if b:
            outline = [
                (-u + b, v),
                (u - b, v),
                (u, v - b),
                (u, -v + b),
                (u - b, -v),
                (-u + b, -v),
                (-u, -v + b),
                (-u, v - b),
            ]
        self.solid(
            name,
            mat,
            [[(x + a, y + e, z + c) for a, c in outline] for e in [-h / 2, h / 2]],
            level,
        )

    def rod(self, name, mat, a, b, radius, level=0, sides=6, tip=None):
        axis = (Vector(b) - Vector(a)).normalized()
        u = axis.orthogonal().normalized()
        v = axis.cross(u)
        self.solid(
            name,
            mat,
            [
                [
                    Vector(p)
                    + r * (u * cos(tau * i / sides) + v * sin(tau * i / sides))
                    for i in range(sides)
                ]
                for p, r in [(a, radius), (b, radius if tip is None else tip)]
            ],
            level,
        )

    def emit(self, root, palette):
        for (lod, name, mat), (verts, faces) in self.batches.items():
            mesh = bpy.data.meshes.new(name)
            mesh.from_pydata(verts, [], faces)
            mesh.update()
            obj = bpy.data.objects.new(name, mesh)
            obj["detail"] = lod
            root.objects.link(obj)
            material = bpy.data.materials.get(mat)
            if not material:
                material = bpy.data.materials.new(mat)
                material.diffuse_color = (*palette[mat], 1)
                material.metallic = 0.65 if mat in ("Alloy", "Steel", "Glass") else 0.1
                material.roughness = 0.2 if mat == "Glass" else 0.65
            mesh.materials.append(material)
