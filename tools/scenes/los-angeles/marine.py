"""Local boat coordinates in metres: -Z bow, Y waterline, +X starboard."""

from math import sin, cos, tau
from mesh import Parts

PAINT = {
    "Ivory": (0.79, 0.82, 0.85),
    "Teal": (0.036, 0.228, 0.25),
    "Fender": (0.021, 0.028, 0.038),
    "Canopy": (0.065, 0.14, 0.21),
    "Timber": (0.39, 0.193, 0.082),
    "Hull": (0.048, 0.084, 0.12),
    "Safety": (0.98, 0.28, 0.047),
    "Port": (1, 0.045, 0.019),
    "Starboard": (0.03, 1, 0.56),
    "Chrome": (0.49, 0.58, 0.64),
    "Cabin": (1, 0.76, 0.44),
    "Silver": (0.82, 0.92, 1),
}
FLEET = {
    "launch": (8.6, 2.85),
    "yacht": (23, 6.4),
    "tug": (17, 6.2),
    "cargo": (88, 16),
    "buoy": (1.4, 1.4),
    "pontoon": (12, 2.5),
    "signal": (1, 1),
    "sedan": (4.6, 1.94),
    "suv": (4.8, 2.1),
    "taxi": (4.6, 1.94),
    "truck": (6.4, 2.28),
}


def accessory(kind):
    m = Parts()
    b, r = m.box, m.rod
    length, width = FLEET[kind]
    if kind == "buoy":
        for y, radius, hue in [
            (-0.48, 0.35, "Fender"),
            (-0.21, 0.69, "Safety"),
            (0.14, 0.61, "Ivory"),
            (0.28, 0.59, "Safety"),
        ]:
            r("Float", hue, (0, y, 0), (0, y + 0.31, 0), radius, 0, 20, radius * 0.87)
        r("Mast", "Chrome", (0, 0.54, 0), (0, 1.73, 0), 0.083, 1)
        r("Flasher", "Port", (0, 1.58, 0), (0, 1.87, 0), 0.18, 1)
        for x in [-0.4, 0.4]:
            r("Brace", "Safety", (x, 0.41, 0), (0, 1.31, 0), 0.047, 2)
    elif kind == "pontoon":
        b("Floating platform", "Fender", 0, 0.06, 0, width, 0.85, length, bevel=0.16)
        for i in range(46):
            b("Decking", "Timber", 0, 0.5, (i - 22.5) * 0.26, 2.45, 0.105, 0.247, 1)
        for z in [-5, -2, 2, 5]:
            r("Bollard", "Chrome", (0.95, 0.55, z), (0.95, 0.9, z), 0.099, 1)
            b("Cleat", "Chrome", 0.95, 0.91, z, 0.12, 0.1, 0.45, 2)
            b("Bumper", "Fender", 1.27, 0.19, z, 0.16, 0.54, 0.58, 1, 0.05)
            b("Marker", "Cabin", 1.08, 0.57, z, 0.086, 0.038, 0.54, 1)
    elif kind == "signal":
        r("Pole", "Chrome", (0, 0, 0), (0, 5.85, 0), 0.078)
        b("Casing", "Fender", 0, 5.36, 0, 0.63, 1.58, 0.4, 1, 0.08)
        for y in [4.87, 5.35, 5.83]:
            r("Visor", "Fender", (0, y, 0.15), (0, y, 0.35), 0.234, 2, 14)
    else:
        paint = {"sedan": "Teal", "suv": "Hull", "taxi": "Safety", "truck": "Ivory"}[
            kind
        ]
        b("Shell", paint, 0, 0.69, 0, width, 0.84, length, bevel=0.29)
        b(
            "Glazing",
            "Canopy",
            0,
            1.32,
            -1.94 if kind == "truck" else 0.13,
            width - 0.15,
            0.7,
            1.78 if kind == "truck" else length * 0.59,
            bevel=0.34,
        )
        b(
            "Roof",
            paint,
            0,
            1.65,
            -1.94 if kind == "truck" else 0.13,
            width - 0.19,
            0.12,
            1.8 if kind == "truck" else length * 0.56,
            1,
            0.3,
        )
        if kind == "truck":
            b("Box", "Ivory", 0, 1.64, 1, width, 2.19, 4.19, bevel=0.05)
        if kind == "taxi":
            b("Sign", "Cabin", 0, 1.83, 0, 0.65, 0.23, 0.34, 1)
        for side in [-1, 1]:
            for z in [-length * 0.33, length * 0.33]:
                r(
                    "Wheel",
                    "Fender",
                    (side * (width * 0.5 - 0.21), 0.36, z),
                    (side * (width * 0.5 + 0.04), 0.36, z),
                    0.36,
                    1,
                    12,
                )
                r(
                    "Hubcap",
                    "Chrome",
                    (side * width * 0.5, 0.36, z),
                    (side * (width * 0.5 + 0.05), 0.36, z),
                    0.2,
                    2,
                    12,
                )
            b(
                "Headlamp",
                "Silver",
                side * width * 0.27,
                0.78,
                -length * 0.5,
                0.39,
                0.18,
                0.07,
                1,
            )
            b(
                "Brake lamp",
                "Port",
                side * width * 0.27,
                0.78,
                length * 0.5,
                0.4,
                0.2,
                0.08,
                1,
            )
    return m


def sculpt(kind):
    if kind not in ("launch", "yacht", "tug", "cargo"):
        return accessory(kind)
    m = Parts()
    b, r = m.box, m.rod
    length, width = FLEET[kind]
    scale = length / 8.6
    deck = {"launch": 0.82, "yacht": 1.78, "tug": 1.56, "cargo": 4.2}[kind]
    color = {"launch": "Teal", "yacht": "Ivory", "tug": "Safety", "cargo": "Hull"}[kind]
    # Cross sections follow the keel. Flare the gunwales and narrow the bow.
    sections = [
        (-0.5, 0.021, 0.49),
        (-0.46, 0.41, 0.34),
        (-0.38, 0.74, 0.17),
        (-0.22, 0.966, 0.05),
        (0, 1, 0),
        (0.28, 0.98, 0),
        (0.47, 0.91, 0),
    ]

    def ring(y, k):
        star = [
            (width * 0.5 * w * k, deck * (y + lift * max(0.01, y)), length * z)
            for z, w, lift in sections
        ]
        return star[::-1] + [(-x, a, z) for x, a, z in star]

    for material, y0, w0, y1, w1 in [
        ("Hull", -0.95, 0.24, -0.05, 0.82),
        (color, -0.05, 0.82, 0.73, 0.99),
        ("Ivory", 0.73, 0.99, 0.86, 1),
        ("Fender", 0.86, 1.01, 0.94, 1.01),
        ("Ivory", 0.94, 1, 1, 1),
    ]:
        m.solid("Chines", material, [ring(y0, w0), ring(y1, w1)])
    b(
        "Deck",
        "Timber",
        0,
        deck + 0.02,
        length * 0.08,
        width * 0.84,
        0.056,
        length * 0.69,
        bevel=width * 0.1,
    )
    for side in [-1, 1]:
        for i in range(len(sections) - 1):
            rails = []
            for z, w, lift in sections[i : i + 2]:
                p = (side * width * 0.476 * w, deck * (1 + lift), length * z)
                q = (p[0], p[1] + min(0.93, 0.38 * scale), p[2])
                r("Stanchions", "Chrome", p, q, 0.022 * min(3, scale), 1)
                rails.append(q)
            r("Rail", "Chrome", *rails, 0.026 * min(3, scale), 1)
        b(
            "Navigation",
            "Starboard" if side == 1 else "Port",
            side * width * 0.47,
            deck + 0.14,
            0,
            0.09 * scale,
            0.13 * scale,
            0.25 * scale,
            1,
        )
    if kind == "launch":
        for i in range(16):
            b(
                "Deck seams",
                "Fender",
                (i - 7.5) * 0.14,
                deck + 0.051,
                0.68,
                0.009,
                0.008,
                4.95,
                2,
            )
        for side in [-1, 1]:
            b("Coaming", "Ivory", side * 1.16, 1.02, 1.03, 0.17, 0.41, 4.83, 1, 0.05)
            for z in [0.45, 2.37]:
                x = side * 0.51
                b("Seat", "Ivory", x, 1.14, z, 0.84, 0.34, 0.65, 1, 0.145)
                b("Backrest", "Ivory", x, 1.44, z + 0.26, 0.84, 0.61, 0.16, 1, 0.076)
                b("Cushion", "Timber", x, 1.51, z + 0.165, 0.63, 0.29, 0.04, 2)
            for z in [-0.86, 1.34]:
                r(
                    "Supports",
                    "Chrome",
                    (side * 0.92, 0.86, z),
                    (side * 0.85, 2.59, z + 0.32),
                    0.041,
                    1,
                    10,
                )
            x = side * 0.52
            b("Outboard", "Fender", x, 0.83, 4, 0.79, 1.27, 0.89, 0, 0.25)
            b("Engine top", "Chrome", x, 1.47, 4, 0.71, 0.14, 0.79, 1, 0.24)
            b("Engine accent", "Teal", x, 0.98, 4.445, 0.5, 0.09, 0.02, 1)
            b("Engine leg", "Fender", x, -0.03, 4, 0.28, 0.78, 0.33, 1)
            for i in range(3):
                a = tau * i / 3
                r(
                    "Propeller",
                    "Chrome",
                    (x, -0.32, 4.21),
                    (x + 0.24 * cos(a), -0.32 + 0.24 * sin(a), 4.29),
                    0.065,
                    2,
                )
            b("Stern lamp", "Cabin", side * 1.06, 0.97, 3.94, 0.24, 0.07, 0.08, 1)
        b("Helm", "Ivory", 0, 1.18, -0.42, 1.61, 0.81, 0.78, bevel=0.1)
        b("Console", "Starboard", 0.4, 1.41, -0.015, 0.42, 0.24, 0.04, 2)
        for i in range(18):
            a = tau * i / 18
            r(
                "Wheel",
                "Fender",
                (0.42 + 0.18 * cos(a), 1.43 + 0.18 * sin(a), 0.093),
                (
                    0.42 + 0.18 * cos(a + tau / 18),
                    1.43 + 0.18 * sin(a + tau / 18),
                    0.093,
                ),
                0.018,
                2,
            )
        b("Windscreen", "Canopy", 0, 1.94, -0.71, 1.75, 0.77, 0.075, 1)
        b("Hardtop", "Ivory", 0, 2.61, 0.41, 2.21, 0.15, 2.63, bevel=0.31)
        b("Sun panel", "Canopy", 0, 2.7, 0.31, 1.85, 0.037, 1.55, 1, 0.11)
        r("Radar mast", "Chrome", (0, 2.69, 0.5), (0, 3.14, 0.5), 0.05, 1)
        r("Radar", "Ivory", (0, 3.08, 0.5), (0, 3.29, 0.5), 0.29, 1, 20)
        b("Running light", "Silver", 0, 3.31, 0.51, 0.13, 0.06, 0.1, 2)
    else:
        h = {"cargo": 8, "yacht": 2.37, "tug": 2.91}[kind]
        z = length * (0.31 if kind == "cargo" else -0.06)
        for i in range(2):
            w = width * (0.79 - i * 0.16)
            d = length * (0.16 if kind == "cargo" else 0.54 - i * 0.22)
            y = deck + i * h
            b("Cabin", "Ivory", 0, y + h * 0.31, z, w, h * 0.62, d, bevel=w * 0.13)
            b(
                "Windows",
                "Canopy",
                0,
                y + h * 0.79,
                z,
                w * 0.96,
                h * 0.35,
                d * 0.98,
                bevel=w * 0.12,
            )
            b(
                "Roof",
                "Ivory",
                0,
                y + h,
                z,
                w * 1.03,
                h * 0.09,
                d * 1.04,
                bevel=w * 0.11,
            )
            for side in [-1, 1]:
                for j in range(-3, 4):
                    b(
                        "Portholes",
                        "Cabin",
                        side * w * 0.48,
                        y + h * 0.8,
                        z + j * d * 0.102,
                        0.06,
                        h * 0.15,
                        d * 0.052,
                        1,
                    )
        r("Aerial", "Chrome", (0, deck + 2 * h, z), (0, deck + 3 * h, z), 0.109, 1)
        b("Beacon", "Port", 0, deck + 3 * h, z, 0.31, 0.31, 0.31, 1)
        if kind == "cargo":
            for i in range(-2, 3):
                for j in range(7):
                    b(
                        "Containers",
                        ["Safety", "Teal", "Hull", "Ivory"][(i + j * 5) % 4],
                        i * 2.48,
                        deck + 2.5,
                        -28 + j * 7,
                        2.38,
                        5,
                        6.8,
                        1,
                    )
        if kind == "tug":
            for side in [-1, 1]:
                for i in range(-2, 3):
                    r(
                        "Tyres",
                        "Fender",
                        (side * 2.71, 0.8, i * 2),
                        (side * 3.28, 0.8, i * 2),
                        0.68,
                        1,
                        14,
                    )
    return m
