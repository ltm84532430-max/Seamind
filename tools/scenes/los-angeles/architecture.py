"""Five authored silhouettes. Curtain walls are shaded at runtime in metre space."""

from mesh import Parts
from random import Random


def landmark(plot):
    m = Parts()
    b, r = m.box, m.rod
    name, w, h, d = [plot[k] for k in ("asset", "w", "h", "d")]
    rng = Random(name)

    def body(y, high, width, depth, mat, corner, spacing, accent):
        b("Glazing", mat, 0, (y + high) / 2, 0, width, high - y, depth, bevel=corner)
        for side in [-1, 1]:
            for i in range(2):
                length, far = ((width, depth), (depth, width))[i]
                n = int((length - corner * 2) / spacing)
                for j in range(n + 1):
                    a = (length - 2 * corner) * (j / n - 0.5)
                    z = side * (far / 2 + 0.16)
                    b(
                        "Vertical fins",
                        accent,
                        z if i else a,
                        (y + high) / 2,
                        a if i else z,
                        0.55 if i else 0.37,
                        high - y,
                        0.37 if i else 0.55,
                        1,
                    )
        b("Roof slab", "Roof", 0, high, 0, width + 0.8, 1.5, depth + 0.8, bevel=corner)
        for floor in range(y + 4, high, 4):
            b(
                "Spandrels",
                "Roof",
                0,
                floor,
                0,
                width + 0.12,
                0.34,
                depth + 0.12,
                2,
                corner,
            )
        for side in [-1, 1]:
            b(
                "Parapet",
                "Concrete",
                0,
                high + 0.86,
                side * (depth / 2 - 0.4),
                width - 2 * corner,
                1.5,
                0.68,
                2,
            )
            b(
                "Obstruction light",
                "Red",
                side * (width / 2 - corner),
                high + 1.6,
                depth / 2 - 0.4,
                0.52,
                0.62,
                0.52,
                1,
            )

    b("Lobby", "Pale", 0, 5, 0, w + 7, 10, d + 8, bevel=3)
    b("Porte cochere", "Amber", 0, 6, d / 2 + 5, w * 0.52, 0.45, 5)
    if name == "wilshire":
        cap = h - 56
        body(8, cap, w, d, "Glass", 12, 3, "Steel")
        for i in range(24):
            x = (i - 11.5) * w / 24
            rise = 4 + 32 * ((i + 1) / 24) ** 0.66
            b("Sail", "Pale", x, cap + rise / 2, 0, w / 24 + 0.02, rise, 29, bevel=0.35)
            b("Lit crown", "Pearl", x, cap + rise, 0, w / 24 + 0.05, 1.5, 30)
        r("Spire", "Alloy", (w * 0.47, cap, 0), (w * 0.47, h, 0), 1.4, 0, 10, 0.26)
        b("Spire beacon", "Red", w * 0.47, h, 0, 0.95, 0.95, 0.95)
    elif name == "library":
        cap = h - 24
        for low, high, k in [(8, 104, 1), (104, 174, 0.87), (174, cap, 0.72)]:
            body(low, high, w * k, d * k, "Pale", 10, 4, "Alloy")
        for dy, ht, rad, mat in [
            (0, 12, 26, "Glass"),
            (12, 8, 23, "Alloy"),
            (20, 3, 23, "Amber"),
        ]:
            r("Lantern", mat, (0, cap + dy, 0), (0, cap + dy + ht, 0), rad, 0, 40)
        for i in range(-2, 3):
            b("Buttress", "Alloy", i * 7, 64, 37, 1.6, 112, 3, 1)
    else:
        cap = h - 5
        mat, fin, spacing = {
            "pacific": ("Smoke", "Steel", 5),
            "bank": ("Pale", "Alloy", 2.25),
            "meridian": ("Glass", "Roof", 3.5),
        }[name]
        body(8, cap, w, d, mat, 2, spacing, fin)
        b("Plant floor", "Roof", 0, h - 3, 0, w * 0.62, 6, d * 0.57, bevel=2)
        for x in [-0.4, 0.4]:
            r(
                "Antenna",
                "Alloy",
                (x * w, cap, -d * 0.32),
                (x * w, h + 9, -d * 0.32),
                0.18,
                1,
            )
            b("Beacon", "Red", x * w, h + 9, -d * 0.32, 0.58, 0.66, 0.58)
        for i in range(14):
            x, z = rng.uniform(-0.36, 0.36) * w, rng.uniform(-0.36, 0.36) * d
            b("HVAC", "Concrete", x, h + 0.8, z, 4, 2, 3, 1)
            for j in range(3):
                b(
                    "Louvre",
                    "Wire",
                    x,
                    h + 0.34 + j * 0.42,
                    z + 1.54,
                    3.9,
                    0.17,
                    0.17,
                    2,
                )
    return m
