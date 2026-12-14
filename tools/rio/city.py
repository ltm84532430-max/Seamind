"""Bake survey footprints into compact, frustum-cullable facade and roof buffers."""

from collections import defaultdict
import gzip
import json
import math

import mapbox_earcut
import numpy as np
from scipy.ndimage import minimum_filter
from shapely.geometry import Polygon

from sources import X, Y, WEST, NORTH, OUT, features
from terrain import N, SHAPE, STEP, write


def avenues():
    segments = []
    for item in features("roads"):
        kind = item["attributes"]["hierarquia"] or ""
        if kind in ("Local", ""):
            continue
        lanes = 3 if kind == "Estrutural" else 2 if kind.startswith("Arterial") else 1
        for path in (item.get("geometry") or {}).get("paths", []):
            for a, b in zip(path, path[1:]):
                x, z = a[0] - X, Y - a[1]
                u, v = b[0] - X, Y - b[1]
                if (
                    math.hypot(x - 3150, z + 320) > 2050
                    or math.hypot(u - x, v - z) > 380
                ):
                    continue
                segments.append(
                    [
                        round((x - 3100) * 10),
                        round(z * 10),
                        round((u - 3100) * 10),
                        round(v * 10),
                        lanes,
                    ]
                )
    write("avenues", np.array(segments, dtype="<i2"))


def build():
    heights = np.frombuffer(
        gzip.decompress((OUT / "ground.bin.gz").read_bytes()), "<i2"
    ).reshape(SHAPE)
    # At each LOD a sample lies inside a triangle of the corresponding coarser lattice.
    # The minimum of its vertices bounds all interpolated heights, even beside cliffs.
    floor_grid = minimum_filter(heights, size=5)
    for stride in (2, 4, 8):
        coarse = minimum_filter(heights[::stride, ::stride], size=3)
        cells = np.rint(np.arange(N) / stride).astype(int)
        floor_grid = np.minimum(floor_grid, coarse[np.ix_(cells, cells)])
    chunks = defaultdict(lambda: ([], []))
    seen = set()
    total = 0
    details = []
    for item in features("buildings"):
        a = item["attributes"]
        fid = a["FID"]
        if (
            fid in seen
            or a["Tipo"][:4] not in ("A101", "A102", "A121")
            or not item.get("geometry")
        ):
            continue
        seen.add(fid)
        rings = item["geometry"]["rings"]
        poly = Polygon(rings[0], rings[1:])
        if not poly.is_valid:
            poly = poly.buffer(0)
        if poly.geom_type != "Polygon" or poly.is_empty:
            continue
        cx, cy = poly.centroid.coords[0]
        x, z = cx - X, Y - cy
        dist = math.hypot(x - 3160, z + 276)
        tall = a["ALTURA"]
        if not (WEST < x < 7900 and NORTH < z < 4900) or math.hypot(x, z) < 65:
            continue
        # Retain the small houses along both slopes framing Botafogo and Urca.
        waterfront = 2650 < x < 6000 and -2000 < z < 1600
        if dist > 3600 and not waterfront and tall < 10 and poly.area < 150:
            continue
        if dist > 5150 and tall < 24:
            continue
        high = tall >= 18 or poly.area > 650
        poly = poly.simplify(1.05 if dist < 1300 else 2.45)
        ox, oz = int(x // 1000) * 1000, int(z // 1000) * 1000
        coords = []
        ends = []
        low, top, foundation = 99999, -99999, 99999
        # Sample the entire perimeter, including the middle of long walls.
        for ring in [poly.exterior, *poly.interiors]:
            ps = [
                (round((u - X - ox) * 10), round((Y - v - oz) * 10))
                for u, v in list(ring.coords)[:-1]
            ]
            for p, q in zip(ps, ps[1:] + ps[:1]):
                n = max(1, math.ceil(math.dist(p, q) / 32))
                for j in range(n):
                    c = round((ox + (p[0] + j / n * (q[0] - p[0])) * 0.1 - WEST) / STEP)
                    r = round(
                        (oz + (p[1] + j / n * (q[1] - p[1])) * 0.1 - NORTH) / STEP
                    )
                    r, c = min(N - 1, max(0, r)), min(N - 1, max(0, c))
                    h = int(heights[r, c])
                    foundation = min(foundation, int(floor_grid[r, c]))
                    low, top = min(low, h), max(top, h)
            coords.extend(ps)
            ends.append(len(coords))
        if (
            low < 0
            or top - low > max(130, tall * 9)
            or max(abs(x) for p in coords for x in p) > 32760
        ):
            continue
        roof = max(top + 24, round((low + top) / 2 + tall * 10))
        floor = foundation - 8
        style = 1 + fid % 256
        verts, idx = chunks[(ox, oz, high)]
        start = len(verts)
        idx.extend(
            start + int(i)
            for i in mapbox_earcut.triangulate_int32(
                np.array(coords, "i"), np.array(ends, "I")
            )
        )
        verts.extend((u, roof, v, 0, 0, -style) for u, v in coords)
        begin = 0
        for end in ends:
            for j in range(begin, end):
                u, v = coords[j]
                s, t = coords[begin if j + 1 == end else j + 1]
                w = round(math.hypot(u - s, v - t))
                if not w:
                    continue
                k = len(verts)
                verts.extend(
                    [
                        (u, floor, v, 0, floor - low, style),
                        (s, floor, t, w, floor - low, style),
                        (s, roof, t, w, roof - low, style),
                        (u, roof, v, 0, roof - low, style),
                    ]
                )
                idx.extend((k, k + 1, k + 2, k, k + 2, k + 3))
            begin = end
        if dist < 1050 and high and poly.area > 150:
            point = poly.representative_point()
            details.append(
                [
                    round(point.x - X, 1),
                    round(roof * 0.1, 1),
                    round(Y - point.y, 1),
                    style,
                ]
            )
        total += 1

    info = []
    for level in (False, True):
        data = bytearray()
        batches = []
        for (ox, oz, major), (verts, idx) in sorted(chunks.items()):
            if major != level:
                continue
            batches.append([ox, oz, len(verts), len(idx)])
            data.extend(np.asarray(verts, dtype="<i2").tobytes())
            data.extend(np.asarray(idx, dtype="<u4").tobytes())
        name = "skyline" if level else "district"
        write(name, np.frombuffer(data, dtype="u1"))
        info.append(dict(name=name, batches=batches))
    (OUT / "city.json").write_text(
        json.dumps(
            dict(count=total, parts=info, details=details), separators=(",", ":")
        )
    )
    print("footprints", total, "equipment", len(details))


if __name__ == "__main__":
    avenues()
    build()
