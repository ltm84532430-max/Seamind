"""Reproject IPP elevation and land use to a common, north-up grid."""

import gzip
from collections import Counter

import lerc
import numpy as np
import rasterio
from rasterio.features import rasterize
from rasterio.transform import from_origin
from scipy.ndimage import (
    distance_transform_edt,
    gaussian_filter,
    map_coordinates,
    shift,
)
from shapely.geometry import LineString
from pyproj import Transformer

from sources import (
    WEST,
    NORTH,
    SIZE,
    HALF,
    SPAN,
    X,
    Y,
    OUT,
    WEB,
    tile,
    tiles,
    features,
    far_dem,
)

STEP = 5
N = SIZE // STEP + 1
SHAPE = (N, N)
AFFINE = from_origin(X + WEST - STEP / 2, Y - NORTH + STEP / 2, STEP, STEP)


def write(name, array):
    data = gzip.compress(array.tobytes(), compresslevel=6, mtime=0)
    (OUT / (name + ".bin.gz")).write_bytes(data)
    print(name, len(data), flush=True)


def lidar():
    indices = list(tiles())
    xs, ys = zip(*indices)
    x0, y0 = min(xs), min(ys)
    grid = np.full(
        ((max(ys) - y0 + 1) * 256 + 1, (max(xs) - x0 + 1) * 256 + 1), np.nan, "f"
    )
    for i, j in indices:
        status, a, mask = lerc.decode(tile((i, j)).read_bytes())
        if status or a.shape != (257, 257):
            raise ValueError((i, j, status))
        if mask is not None:
            a[~mask.astype(bool)] = np.nan
        u, v = (i - x0) * 256, (j - y0) * 256
        grid[v : v + 257, u : u + 257] = a
    rows, cols = np.indices(SHAPE)
    x, y = WEB.transform(X + WEST + cols * STEP, Y - NORTH - rows * STEP)
    return map_coordinates(
        grid, [((HALF - y) / SPAN - y0) * 256, ((x + HALF) / SPAN - x0) * 256], order=1
    )


def polygons(layer):
    for item in features(layer):
        attr = item["attributes"]
        if item.get("geometry"):
            yield (
                dict(type="Polygon", coordinates=item["geometry"]["rings"]),
                attr.get("sigla", "land"),
            )


def burn(shapes):
    return rasterize(shapes, out_shape=SHAPE, transform=AFFINE, dtype="uint8")


def masks():
    land = burn((g, 1) for g, _ in polygons("coast"))
    classes = {
        "Au": 2,
        "Afc": 3,
        "Afs": 3,
        "Cos": 4,
        "Con": 4,
        "P": 5,
        "Va": 6,
        "Vg": 7,
        "Se": 7,
    }
    cover = burn((g, classes.get(cl, 1)) for g, cl in polygons("forest"))
    land[cover == 4] = 0
    roads = []
    for item in features("roads"):
        kind = item["attributes"]["hierarquia"]
        radius = (
            7
            if kind == "Estrutural"
            else 5
            if (kind or "").startswith("Arterial")
            else 3
        )
        for path in (item.get("geometry") or {}).get("paths", []):
            if len(path) > 1:
                roads.append((LineString(path).buffer(radius, quad_segs=2), 1))
    road = burn(roads)
    cover[(road > 0) & (cover == 2)] = 8
    cover[land == 0] = 0
    print(Counter(cover.ravel().tolist()))
    return cover


def distant():
    # Simplified outer rim, outside the IPP square only.
    xx, zz = np.meshgrid(np.arange(-20480, 20481, 80), np.arange(-25600, 15361, 80))
    lon, lat = Transformer.from_crs(31983, 4326, always_xy=True).transform(
        X + xx, Y - zz
    )
    with rasterio.open(far_dem()) as dataset:
        rows, cols = rasterio.transform.rowcol(
            dataset.transform, lon.ravel(), lat.ravel()
        )
        field = dataset.read(1)
    h = map_coordinates(field, [rows, cols], order=1, cval=0.0).reshape(xx.shape)
    h[h < 1] = -12
    write("horizon", np.round(h * 10).astype("<i2"))


def generate():
    cover = masks()
    h = lidar()
    water = cover == 0
    # Fill only missing mainland DEM cells. Do not bridge across the water mask.
    missing = ~np.isfinite(h)
    h[missing] = h[
        tuple(
            v[missing]
            for v in distance_transform_edt(
                missing, return_distances=False, return_indices=True
            )
        )
    ]
    h[~water] = np.maximum(h[~water], 0.8)
    depth = distance_transform_edt(water)
    h[water] = -np.minimum(18, depth[water] * 1.3)
    shore = (depth < 3) & (distance_transform_edt(~water) < 3) & (h < 6)
    h[shore] = gaussian_filter(h, 1.16)[shore]
    # Local cut and fill with a graded shoulder. The terrace has its own retaining wall.
    zz, xx = np.indices(SHAPE) * STEP
    xx += WEST
    zz += NORTH
    dist = np.hypot(xx, zz)
    blend = np.clip((dist - 19) / 14, 0, 1)
    blend = blend * blend * (3 - 2 * blend)
    h = h * blend + 701.2 * (1 - blend)
    cover[dist <= 21] = 3
    cover[(dist > 21) & (dist < 68) & (xx < 15)] = 1
    # Bake terrain occlusion from multiple scales, preserving shoreline and cliff contrast.
    ao = np.zeros_like(h)
    for s in [2, 8, 26]:
        ao += np.maximum(0, gaussian_filter(h, s) - h) / (s * 5)
    # Aerial contact shadows include surrounding buildings even beyond the live shadow frustum.
    roofs = (
        (
            dict(type="Polygon", coordinates=f["geometry"]["rings"]),
            min(f["attributes"]["ALTURA"], 120),
        )
        for f in features("buildings")
        if f.get("geometry") and f["attributes"]["Tipo"][:4] in ("A101", "A102", "A121")
    )
    obstacles = rasterize(roofs, out_shape=SHAPE, transform=AFFINE, dtype="float32")
    # Within the coarse urban class, estimate planted verges in open spaces
    # between surveyed footprints and roadbeds. Keep asphalt around entrances.
    clearance = distance_transform_edt((obstacles == 0) & (cover != 8)) * STEP
    open_space = (cover == 2) & (clearance > 11) & (dist > 70)
    cover[open_space] = 7
    cover[open_space & (clearance > 17) & (h > 20)] = 6
    obstacles[cover == 1] = 9
    occlusion = np.zeros_like(h)
    for d in [1, 2, 4, 8, 14, 24, 40, 72, 110]:
        projected = (
            shift(h + obstacles, (d * 0.79, -d * 0.38), order=1, mode="nearest")
            - d * STEP * 0.46
        )
        occlusion = np.maximum(occlusion, np.clip((projected - h) / 8, 0, 1))
    ao += gaussian_filter(occlusion, 0.72) * 0.96
    fields = np.empty((*SHAPE, 2), np.uint8)
    fields[:, :, 0] = cover
    fields[:, :, 1] = np.where(
        water,
        np.minimum(255, gaussian_filter(depth, 1.3) * 4),
        np.clip(255 - ao * 116, 68, 255),
    )
    write("ground", np.round(h * 10).astype("<i2"))
    write("surface", fields)
    for name, (cx, cz) in {"urca": (4610, 15), "sugar": (5530, -300)}.items():
        near = np.hypot(xx - cx, zz - cz) < 440
        idx = np.unravel_index(np.argmax(np.where(near, h, -100)), SHAPE)
        print(name, xx[idx], h[idx], zz[idx])
    distant()


if __name__ == "__main__":
    generate()
