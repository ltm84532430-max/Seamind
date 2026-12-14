"""Pack independently streamable LODs, with one shared set of external tile maps."""

import hashlib
import json
import shutil
import subprocess
import struct

from sources import X, Y, NORTH, WEST, OUT, CACHE, SIZE


def pack():
    path = shutil.which("gltfpack") or (CACHE / "node_modules/.bin/gltfpack.cmd")
    models = []
    master = (CACHE / "master.glb").read_bytes()
    doc = json.loads(master[20 : 20 + struct.unpack_from("<I", master, 12)[0]])
    faces = sum(
        doc["accessors"][part["indices"]]["count"] // 3
        for mesh in doc["meshes"]
        for part in mesh["primitives"]
    )
    for lod, target_faces in [("far", 13300), ("mid", 54400), ("near", 187000)]:
        ratio = min(1.0, target_faces / faces)
        name = f"christ-{lod}.glb"
        subprocess.run(
            [
                str(path),
                "-i",
                str(CACHE / "master.glb"),
                "-o",
                str(CACHE / name),
                "-cc",
                "-ce",
                "ext",
                "-km",
                "-si",
                str(ratio),
                "-sp",
                "-sa",
                "-se",
                "0.04",
            ],
            check=True,
        )
        data = (CACHE / name).read_bytes()
        length = struct.unpack_from("<I", data, 12)[0]
        doc = json.loads(data[20 : 20 + length])
        binary = data[28 + length :]
        views = doc["bufferViews"]
        # gltfpack puts images before compressed streams. Keep image bufferViews valid
        # by redirecting them to the two external texture files.
        cut = 0
        for image in doc["images"]:
            view = views[image["bufferView"]]
            start = view.get("byteOffset", 0)
            end = start + view["byteLength"]
            cut = max(cut, (end + 3) & ~3)
            filename = image["name"] + ".png"
            target = OUT / filename
            target.write_bytes(binary[start:end])
            del image["bufferView"]
            image["uri"] = filename
            view["buffer"] = len(doc["buffers"])
            view["byteOffset"] = 0
            doc["buffers"].append(dict(uri=filename, byteLength=end - start))
        for view in views:
            ext = view.get("extensions", {}).get("EXT_meshopt_compression")
            if ext and ext["buffer"] == 0:
                ext["byteOffset"] -= cut
                assert ext["byteOffset"] >= 0
            assert view["buffer"] != 0
        binary = binary[cut:]
        doc["buffers"][0]["byteLength"] = len(binary)
        raw = json.dumps(doc, separators=(",", ":")).encode()
        raw += b" " * (-len(raw) % 4)
        header = struct.pack(
            "<4s4I", b"glTF", 2, 28 + len(raw) + len(binary), len(raw), 0x4E4F534A
        )
        (OUT / name).write_bytes(
            header + raw + struct.pack("<II", len(binary), 0x004E4942) + binary
        )
        tris = sum(
            doc["accessors"][p["indices"]]["count"] // 3
            for m in doc["meshes"]
            for p in m["primitives"]
        )
        models.append(dict(file=name, triangles=tris))
        print(name, tris)
    files = {
        p.name: dict(
            bytes=p.stat().st_size, sha256=hashlib.sha256(p.read_bytes()).hexdigest()
        )
        for p in sorted(OUT.iterdir())
        if p.suffix in [".hdr", ".gz", ".jpg", ".glb", ".json", ".png", ".webp", ".txt"]
        and p.name != "manifest.json"
    }
    manifest = dict(
        version=1,
        origin=[X, Y],
        crs=31983,
        west=WEST,
        north=NORTH,
        size=SIZE,
        step=5,
        monument=models,
        files=files,
    )
    (OUT / "manifest.json").write_text(
        json.dumps(manifest, indent=2) + "\n", newline="\n"
    )


if __name__ == "__main__":
    pack()
