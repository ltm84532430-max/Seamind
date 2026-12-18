"""Stable block-local generation. Reserved plots stay empty even after rebuilding."""

import json
import random
from math import ceil, dist, sqrt


def sample_route(road):
    """Bake centripetal Catmull-Rom spans once for lots, road meshes and chart."""
    points = road["points"]
    step = 12 if road["kind"] == "hills" else 20
    out = [points[0]]
    for i, (b, c) in enumerate(zip(points, points[1:])):
        a = points[i - 1] if i else [2 * u - v for u, v in zip(b, c)]
        d = points[i + 2] if i + 2 < len(points) else [2 * v - u for u, v in zip(b, c)]
        t0, t1, t2 = (sqrt(dist(u, v)) for u, v in ((a, b), (b, c), (c, d)))
        if min(t0, t1, t2) < 0.01:
            raise ValueError(f"Repeated road point at {b} or {c}")
        tangents = []
        for p, q, r, s in zip(a, b, c, d):
            start = (q - p) * t1 / t0 - (r - p) * t1 / (t0 + t1) + (r - q)
            end = (r - q) - (s - q) * t1 / (t1 + t2) + (s - r) * t1 / t2
            tangents.append((q, r, start, end))
        count = ceil(dist(b, c) / step)
        for j in range(1, count):
            u = j / count
            f = u * u * (3 - 2 * u)
            out.append(
                [
                    round(
                        q + (r - q) * f + u * (1 - u) * ((1 - u) * start - u * end), 3
                    )
                    for q, r, start, end in tangents
                ]
            )
        out.append(c)
    return out


def road_reservations(world):
    edges = []
    for road in world["plan"]["routes"]:
        if road["kind"] == "hills":
            continue
        for (ax, _, az), (bx, _, bz) in zip(road["points"], road["points"][1:]):
            radius = {"boulevard": 14, "avenue": 12, "ramp": 9, "motorway": 17}[
                road["kind"]
            ]
            edges.append(
                (
                    (ax + bx) * 0.5,
                    (az + bz) * 0.5,
                    abs(bx - ax) * 0.5 + radius,
                    abs(bz - az) * 0.5 + radius,
                )
            )

    def occupied(x, z, w, d):
        for cx, cz, ex, ez in edges:
            if abs(x - cx) < w / 2 + ex and abs(z - cz) < d / 2 + ez:
                return True
        return False

    return occupied


def districts(world, out):
    occupied = road_reservations(world)
    step, grid = world["districtSize"], world["blockSize"]
    reserved = {(p["x"], p["z"]) for p in world["plots"]}
    files = []
    folder = out / "districts"
    folder.mkdir(exist_ok=True)
    for ix in range(-6, 6):
        for iz in range(6):
            blocks = []
            for cx in range(ix * step + grid // 2, (ix + 1) * step, grid):
                for cz in range(iz * step + grid // 2, (iz + 1) * step, grid):
                    if (cx, cz) in reserved:
                        continue
                    rng = random.Random(f"{world['seed']}:{cx}:{cz}")
                    if cz == 64 and abs(cx) < 740:
                        continue
                    core = abs(cx) < 680 and 128 < cz < 1110
                    tower = core and rng.random() < 0.58
                    count = 1 if tower else (2 if core or rng.random() < 0.28 else 3)
                    if abs(cx) > 2048 or cz > 2048:
                        count = 2 if rng.random() < 0.55 else 1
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
                            if not tower:
                                x += rng.randint(-1, 1)
                                z += rng.randint(-1, 1)
                            if occupied(x, z, w, d):
                                continue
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
