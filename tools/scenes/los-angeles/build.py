"""Run with Blender -b --factory-startup -P .../build.py -- [--seed] [--asset ID]."""

import argparse
import hashlib
import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

import bpy

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
ART = ROOT / "art/scenes/los-angeles"
OUT = ROOT / "apps/desktop/public/scenes/los-angeles"
sys.path[:0] = [str(HERE), str(HERE.parent / "common/blender_export")]
from architecture import landmark
from bridge import bridge
from marine import FLEET, PAINT, sculpt
from generate_districts import districts, sample_route

world = json.loads((ART / "01_layout/world.json").read_text())
palette = json.loads((ART / "06_materials/palette.json").read_text())
folder = ART / "04_infrastructure/suspension_bridge"
spec = json.loads((folder / "asset.json").read_text())
plots = {p["asset"]: p for p in world["plots"]}
parts = spec["parts"]
palette.update(PAINT)
sources = {name: folder / name / (name + ".blend") for name in parts}
sources.update(
    {
        name: ART / "03_architecture/landmarks" / name / (name + ".blend")
        for name in plots
    }
)


sources.update(
    {
        name: ART
        / "05_props"
        / (
            "traffic"
            if name in ("signal", "sedan", "truck", "taxi", "suv")
            else "marine"
        )
        / name
        / (name + ".blend")
        for name in FLEET
    }
)


def empty(name):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    coll = bpy.data.collections.new(name)
    scene.collection.children.link(coll)
    return coll


def save(path):
    path.parent.mkdir(parents=True, exist_ok=True)
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(path), compress=True, relative_remap=True)


def link(parent, name, path, position=(0, 0, 0), yaw=0):
    with bpy.data.libraries.load(str(path), link=True) as (_, target):
        target.collections = [name]
    instance = bpy.data.objects.new(name, None)
    instance.instance_type = "COLLECTION"
    instance.instance_collection = target.collections[0]
    instance.location = position
    instance.rotation_euler.z = yaw
    parent.objects.link(instance)


def assembly():
    path = folder / spec["assembly"]
    if not path.exists():
        root = empty("Suspension")
        for name in parts:
            link(root, name, sources[name])
        save(path)
    path2 = ART / "01_layout/world.blend"
    if not path2.exists():
        root = empty("Harbor")
        x, y, z = world["bridge"]["origin"]
        link(root, "Suspension", path, (x, -z, y), world["bridge"]["yaw"])
        for name, p in plots.items():
            link(root, name, sources[name], (p["x"], -p["z"], world["ground"]))
        save(path2)


def export(name, path, packer):
    bpy.ops.wm.open_mainfile(filepath=str(path))
    dest = OUT / (
        path.parent.parent.name
        if name in FLEET
        else "bridge"
        if name in parts
        else "landmarks"
    )
    dest.mkdir(exist_ok=True)
    files = []
    with tempfile.TemporaryDirectory() as tmp:
        raw = Path(tmp) / "raw.glb"
        for level, tier in enumerate(spec["lod"]):
            for obj in bpy.context.scene.objects:
                obj.select_set(obj.get("detail", 0) <= level)
            bpy.ops.export_scene.gltf(
                filepath=str(raw),
                export_format="GLB",
                use_selection=True,
                export_animations=False,
                export_cameras=False,
            )
            file = dest / f"{name}-{tier}.glb"
            cmd = [
                packer,
                "-i",
                str(raw),
                "-o",
                str(file),
                "-cc",
                "-ce",
                "ext",
                "-km",
                "-vp",
                "20",
            ]
            result = subprocess.run(cmd, capture_output=True)
            if result.returncode:
                raise RuntimeError(result.stderr.decode(errors="replace"))
            files.append(file.relative_to(OUT).as_posix())
    return files


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--seed",
        action="store_true",
        help="Create missing editable sources, never replace them.",
    )
    parser.add_argument("--asset", choices=list(sources))
    parser.add_argument("--layout-only", action="store_true")
    args = parser.parse_args(
        sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    )
    OUT.mkdir(exist_ok=True, parents=True)
    manifest = OUT / "manifest.json"
    data = (
        json.loads(manifest.read_text())
        if manifest.exists()
        else {"version": 1, "assets": {}}
    )
    if not args.asset:
        for key, file in {
            "plan": "11_districts/city.json",
            "terrain": "02_environment/terrain.json",
            "traffic": "05_props/traffic.json",
            "marine": "05_props/marine.json",
            "lighting": "07_lighting/harbor.json",
            "film": "08_vfx/film.json",
        }.items():
            world[key] = json.loads((ART / file).read_text())
        for road in world["plan"]["routes"]:
            road["points"] = sample_route(road)
        data["version"] = 2
        data["world"] = world
        data["districts"] = districts(world, OUT)
    if not args.layout_only:
        packer = shutil.which("gltfpack")
        if not packer:
            raise RuntimeError("Add gltfpack 1.3.0 to PATH")
        for name, path in sources.items():
            if args.asset and args.asset != name:
                continue
            if args.seed and not path.exists():
                root = empty(name)
                mesh = (
                    sculpt(name)
                    if name in FLEET
                    else bridge(name, world["bridge"])
                    if name in parts
                    else landmark(plots[name])
                )
                mesh.emit(root, palette)
                save(path)
            if not path.is_file():
                raise FileNotFoundError(path)
            data.setdefault("props" if name in FLEET else "assets", {})[name] = export(
                name, path, packer
            )
        if args.seed and not args.asset:
            assembly()
    files = {}
    for path in sorted(OUT.rglob("*")):
        if path.is_file() and path != manifest and not path.name.startswith("."):
            block = path.read_bytes()
            files[path.relative_to(OUT).as_posix()] = dict(
                bytes=len(block), sha256=hashlib.sha256(block).hexdigest()
            )
    data["files"] = files
    manifest.write_text(
        json.dumps(data, indent=2, sort_keys=True) + "\n", encoding="utf8", newline="\n"
    )
    print("LA offline pack:", len(files), "files")


if __name__ == "__main__":
    main()
