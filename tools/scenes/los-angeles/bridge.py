"""Separate editable linked span components. All heights are relative to sea level."""

from mesh import Parts


def bridge(part, layout):
    m = Parts()
    b, r = m.box, m.rod
    span, end, deck, top = (layout[k] for k in ("span", "end", "deck", "tower"))
    half = span / 2
    for s in [-1, 1]:
        x = s * half
        if part == "foundation":
            b("Fender", "Concrete", x, 3, 0, 48, 10, 82, bevel=6)
            b("Footing", "Roof", x, 10, 0, 35, 5, 68, bevel=3)
            for k in range(1, 6):
                bx = x + s * (end - half) * k / 6
                b("Approach piers", "Concrete", bx, 27, 0, 11, 56, 32, bevel=2)
                b("Approach cap", "Roof", bx, 52, 0, 17, 4, 44)
        for side in [-1, 1]:
            z = side * 21
            if part == "tower":
                b("Shaft", "Steel", x, (top + 12) / 2, z, 14, top - 12, 10, bevel=1)
                b("Plinth", "Concrete", x, 17, z, 19, 10, 15, bevel=1)
                b("Cable saddle", "Roof", x, top + 1, z, 17, 4, 11, bevel=2)
                for edge in (-1, 1):
                    for corner in (-1, 1):
                        b(
                            "Flange",
                            "Alloy",
                            x + edge * 6.6,
                            (top + 22) / 2,
                            z + corner * 4.9,
                            0.55,
                            top - 22,
                            0.62,
                            1,
                        )
                for y in range(24, top - 3, 6):
                    b("Panel seams", "Wire", x, y, z, 14.15, 0.16, 10.18, 2)
                for y in (64, 115, 164, 210, 249):
                    b("Maintenance walk", "Roof", x, y, z, 16, 0.95, 12, 1)
                    for edge in (-1, 1):
                        b(
                            "Walk rail",
                            "Alloy",
                            x,
                            y + 1,
                            z + edge * 5.95,
                            16,
                            0.11,
                            0.12,
                            2,
                        )
                        for k in range(-7, 8, 2):
                            b(
                                "Baluster",
                                "Wire",
                                x + k,
                                y + 0.56,
                                z + edge * 5.95,
                                0.1,
                                1,
                                0.1,
                                2,
                            )
            if part == "lighting":
                b("Beacon", "Red", x, top + 3.5, z, 1.9, 2, 1.9)
                b("Tower flood", "Amber", x, 22, z + side * 5, 8, 0.4, 1, 1)
        if part == "tower":
            for h in [53, 113, 162, 209, 249]:
                b("Crossbeam", "Steel", x, h, 0, 11, 8, 34, bevel=0.6)
                for side in [-1, 1]:
                    r(
                        "Knee",
                        "Steel",
                        (x, h - 3, side * 10),
                        (x, h - 13, side * 17),
                        1.9,
                        0,
                        5,
                    )
                    b(
                        "Crossbeam flange",
                        "Alloy",
                        x,
                        h + side * 3.8,
                        0,
                        11.25,
                        0.4,
                        34,
                        1,
                    )
            for z in [-17, 17]:
                r("Base X", "Steel", (x, 15, z), (x, 52, -z), 2.6, 0, 5)
    if part == "deck":
        b("Road bed", "Roof", 0, deck - 1, 0, 2 * end, 2.5, 37)
        for z in [-17, 17]:
            b("Lower chord", "Steel", 0, deck - 11, z, 2 * end, 1.65, 1.7)
            b("Parapet", "Concrete", 0, deck + 0.8, z, 2 * end, 1.25, 0.7)
            b("Handrail", "Alloy", 0, deck + 1.9, z, 2 * end, 0.13, 0.14, 2)
            for x in range(-end, end, 12):
                r(
                    "Warren web",
                    "Steel",
                    (x, deck - 2, z),
                    (x + 6, deck - 11, z),
                    0.65,
                    1,
                    4,
                )
                r(
                    "Warren web",
                    "Steel",
                    (x + 6, deck - 11, z),
                    (x + 12, deck - 2, z),
                    0.65,
                    1,
                    4,
                )
                b("Railing", "Steel", x, deck + 1, z, 0.14, 2, 0.14, 2)
                if z > 0:
                    b("Floor beam", "Steel", x, deck - 10, 0, 1, 1, 35, 1)
        for x in range(-end, end, 12):
            for z in [-10, -5, 5, 10]:
                b("Lane marker", "Pale", x, deck + 0.29, z, 4, 0.04, 0.22, 2)

    def cable(x):
        d = abs(x)
        if d <= half:
            return deck + 21 + (top - deck - 21) * (d / half) ** 2
        return deck + 10 + (top - deck - 10) * max(0, 1 - (d - half) / 700) ** 1.7

    for side in [-1, 1]:
        z = 21 * side
        if part == "cables":
            for x in range(-1176, 1176, 12):
                r(
                    "Main cable",
                    "Wire",
                    (x, cable(x), z),
                    (x + 12, cable(x + 12), z),
                    1.18,
                    0,
                    8,
                )
                if x % 24 == 0 or abs(x) < half:
                    r(
                        "Suspenders",
                        "Steel",
                        (x, deck, side * 17),
                        (x, cable(x), z),
                        0.39,
                        0,
                        5,
                    )
                    b("Cable bands", "Alloy", x, cable(x), z, 1.2, 2.8, 2.7, 2)
        if part == "lighting":
            for x in range(-end, end, 36):
                b("Luminaire", "Amber", x, deck + 8, side * 16, 1.4, 0.7, 1.3)
                b("Pole", "Steel", x, deck + 4, side * 16, 0.36, 8, 0.36, 1)
            for x in range(-1080, 1081, 120):
                b("Cable marker", "Red", x, cable(x) + 1, z, 1, 1, 1)
    fittings(part, layout, m)
    return m


def fittings(part, layout, mesh):
    half, deck, end = layout["span"] / 2, layout["deck"], layout["end"]
    for side in [-1, 1]:
        x = half * side
        if part == "foundation":
            for z in [-1, 1]:
                mesh.box("Waterline coping", "Roof", x, 6, 32 * z, 39, 1.1, 6, 1, 2)
                mesh.box(
                    "Mooring bollard", "Alloy", x, 9, 35 * z, 1.5, 1.6, 1.5, 2, 0.5
                )
                for step in range(11):
                    mesh.box(
                        "Access ladder",
                        "Steel",
                        x + side * 11,
                        0.7 * step + 1,
                        41 * z,
                        1.75,
                        0.12,
                        0.32,
                        2,
                    )
            for k in range(-2, 3):
                mesh.box(
                    "Rubber fender", "Wire", x + side * 24, 4, k * 10, 1.7, 7, 1.6, 1
                )
        if part == "cables":
            for x in range(-1152, 1153, 24):
                mesh.rod(
                    "Sockets",
                    "Alloy",
                    (x, deck, side * 17),
                    (x, deck + 3, side * 17),
                    0.64,
                    1,
                    6,
                    0.46,
                )
        if part == "lighting":
            for x in range(-end, end, 36):
                mesh.box(
                    "Lamp head",
                    "Alloy",
                    x,
                    deck + 8.42,
                    16 * side,
                    1.62,
                    0.18,
                    1.5,
                    2,
                    0.18,
                )
                mesh.box(
                    "Electrical cabinet",
                    "Roof",
                    x,
                    deck + 0.87,
                    side * 16,
                    0.75,
                    1.18,
                    0.75,
                    2,
                )
