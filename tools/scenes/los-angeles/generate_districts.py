"""Stable block-local generation. Reserved plots stay empty even after rebuilding."""

import json
import random


def districts(world, out):
    step, grid = world["districtSize"], world["blockSize"]
    reserved = {(p["x"], p["z"]) for p in world["plots"]}
    files = []
    folder = out / "districts"
    folder.mkdir(exist_ok=True)
    for ix in range(-4, 4):
        for iz in range(5):
            blocks = []
            for cx in range(ix * step + grid // 2, (ix + 1) * step, grid):
                for cz in range(iz * step + grid // 2, (iz + 1) * step, grid):
                    if (cx, cz) in reserved:
                        continue
                    rng = random.Random(f"{world['seed']}:{cx}:{cz}")
                    core = abs(cx) < 680 and 128 < cz < 1110
                    tower = core and rng.random() < 0.58
                    count = 1 if tower else (2 if core or rng.random() < 0.28 else 3)
                    for i in range(count):
                        for j in range(count):
                            cell = 94 / count
                            x, z = (
                                cx + round((i - (count - 1) / 2) * cell),
                                cz + round((j - (count - 1) / 2) * cell),
                            )
                            w, d = (
                                int(cell * rng.uniform(0.65, 0.94)) for _ in range(2)
                            )
                            height = (
                                rng.randrange(6, 16) if core else rng.randrange(2, 9)
                            )
                            if tower:
                                height = rng.randrange(19, 48)
                                if abs(cx) < 140:
                                    height = min(height, 26)
                            blocks.append(
                                [
                                    x,
                                    z,
                                    w,
                                    d,
                                    height * 4,
                                    rng.randrange(6),
                                    rng.randrange(65535),
                                ]
                            )
            file = folder / f"{ix}_{iz}.json"
            file.write_text(
                json.dumps(blocks, separators=(",", ":")) + "\n",
                encoding="utf8",
                newline="\n",
            )
            files.append(
                dict(
                    x=ix * step,
                    z=iz * step,
                    file=file.relative_to(out).as_posix(),
                    count=len(blocks),
                )
            )
    return files
