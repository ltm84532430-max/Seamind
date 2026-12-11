import {
  mixRgb,
  type AsciiWorldPalette,
  type LighthousePose,
} from './seamind-ascii-scene';

// The atlas encodes stone, brass/glass, and rock in separate color channels.
// Lighting and the theme are applied when the backdrop samples these masks.
export const LIGHTHOUSE_ART = {
  width: 192,
  height: 224,
  lanternX: 110,
  lanternY: 58,
  waterline: 189,
} as const;

type Point = readonly [number, number];

let lighthouseMasks: Uint8Array | undefined;

export function positionLighthouseArt(light: LighthousePose, aspect: number) {
  const height =
    ((light.islandBaseY - light.lanternY) * LIGHTHOUSE_ART.height) /
    (LIGHTHOUSE_ART.waterline - LIGHTHOUSE_ART.lanternY);
  const anchor = LIGHTHOUSE_ART.lanternX / LIGHTHOUSE_ART.width;
  const width = Math.min(
    (height * LIGHTHOUSE_ART.width) / LIGHTHOUSE_ART.height,
    light.lanternX / anchor,
    (aspect - light.lanternX) / (1 - anchor),
  );
  return {
    x: light.lanternX - anchor * width,
    y:
      light.lanternY -
      (LIGHTHOUSE_ART.lanternY / LIGHTHOUSE_ART.height) * height,
    width,
    height,
  };
}

export function paintLighthouseMasks() {
  if (lighthouseMasks) return lighthouseMasks;
  const { width, height } = LIGHTHOUSE_ART;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('The lighthouse atlas requires Canvas 2D');
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  const stone = '#ff0000';
  const lamp = '#00ff00';
  const rock = '#0000ff';
  const path = (points: readonly Point[], close = false) => {
    ctx.beginPath();
    ctx.moveTo(...points[0]);
    for (const point of points.slice(1)) ctx.lineTo(...point);
    if (close) ctx.closePath();
  };
  const stroke = (
    points: readonly Point[],
    tint: string,
    opacity: number,
    weight = 1,
  ) => {
    path(points);
    ctx.strokeStyle = tint;
    ctx.globalAlpha = opacity;
    ctx.lineWidth = weight;
    ctx.stroke();
  };
  const plate = (points: readonly Point[], tint: string, opacity: number) => {
    path(points, true);
    ctx.globalAlpha = opacity;
    ctx.fillStyle = tint;
    ctx.fill();
  };
  const ellipse = (
    x: number,
    y: number,
    rx: number,
    ry: number,
    tint: string,
    opacity: number,
    fill = false,
  ) => {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    ctx.globalAlpha = opacity;
    if (fill) {
      ctx.fillStyle = tint;
      ctx.fill();
    } else {
      ctx.strokeStyle = tint;
      ctx.lineWidth = 1.1;
      ctx.stroke();
    }
  };

  // Stepped ledges create a silhouette under the tower and a tide-cut edge.
  const island: Point[] = [
    [8, 192],
    [26, 182],
    [43, 180],
    [57, 170],
    [69, 172],
    [83, 163],
    [119, 161],
    [132, 167],
    [145, 166],
    [160, 176],
    [175, 178],
    [188, 188],
    [173, 193],
    [140, 193],
    [124, 197],
    [75, 194],
    [46, 197],
  ];
  plate(island, rock, 0.23);
  stroke(island.slice(0, 13), rock, 0.79, 1.65);
  stroke(
    [
      [18, 190],
      [46, 188],
      [56, 181],
      [72, 182],
      [92, 173],
      [138, 174],
      [163, 181],
      [181, 185],
    ],
    rock,
    0.54,
    1.4,
  );
  stroke(
    [
      [37, 193],
      [68, 189],
      [93, 191],
      [113, 185],
      [146, 184],
      [159, 190],
    ],
    rock,
    0.54,
  );
  ctx.save();
  path(island, true);
  ctx.clip();
  for (let i = 0; i < 36; i += 1) {
    const x = 14 + ((i * 47) % 166);
    const y = 164 + ((i * 19) % 35);
    stroke(
      [
        [x, y],
        [x + 3 + (i % 5), y - (i % 3) * 1.2],
      ],
      rock,
      0.22 + (i % 5) * 0.11,
    );
  }
  ctx.restore();

  // A tapering masonry shaft with a lit facet and alternating mortar joints.
  const shaft: Point[] = [
    [92, 84],
    [125, 84],
    [135, 163],
    [126, 172],
    [82, 169],
    [85, 151],
  ];
  plate(shaft, stone, 0.1);
  plate(
    [
      [108, 85],
      [125, 84],
      [135, 163],
      [127, 172],
      [112, 165],
    ],
    stone,
    0.15,
  );
  stroke([...shaft, shaft[0]], stone, 0.78, 1.65);
  stroke(
    [
      [101, 85],
      [96, 135],
      [94, 164],
    ],
    stone,
    0.24,
    1.2,
  );
  stroke(
    [
      [115, 86],
      [119, 143],
      [122, 167],
    ],
    stone,
    0.24,
    1.1,
  );
  ctx.save();
  path(shaft, true);
  ctx.clip();
  for (let row = 0; row < 13; row += 1) {
    const y = 90 + row * 6.1;
    stroke(
      [
        [83, y],
        [105, y + 1],
        [132, y - 1],
      ],
      stone,
      row % 3 === 0 ? 0.5 : 0.25,
    );
    const x = row % 2 ? 97 : 114;
    stroke(
      [
        [x, y],
        [x, y + 4],
      ],
      stone,
      0.33,
    );
    stroke(
      [
        [122, y + 4],
        [128, y + 3],
      ],
      lamp,
      0.14,
    );
  }
  ctx.restore();

  for (const y of [107, 130]) {
    const x = y === 107 ? 108 : 110;
    plate(
      [
        [x - 3, y + 6],
        [x - 3, y],
        [x, y - 3],
        [x + 3, y],
        [x + 3, y + 6],
      ],
      lamp,
      0.41,
    );
    stroke(
      [
        [x - 4, y + 6],
        [x - 4, y],
        [x, y - 4],
        [x + 4, y],
        [x + 4, y + 6],
        [x - 4, y + 6],
      ],
      stone,
      0.82,
      1.2,
    );
    stroke(
      [
        [x, y - 2],
        [x, y + 5],
      ],
      stone,
      0.7,
    );
  }
  stroke(
    [
      [103, 169],
      [103, 155],
      [106, 151],
      [110, 149],
      [114, 151],
      [117, 155],
      [117, 168],
    ],
    stone,
    0.91,
    1.6,
  );
  stroke(
    [
      [111, 154],
      [111, 168],
    ],
    stone,
    0.55,
  );
  stroke(
    [
      [96, 172],
      [123, 174],
    ],
    stone,
    0.75,
    1.4,
  );
  stroke(
    [
      [94, 176],
      [123, 177],
    ],
    rock,
    0.68,
    1.4,
  );

  // The gallery is layered in front of the lit Fresnel glazing.
  plate(
    [
      [84, 78],
      [132, 78],
      [127, 86],
      [90, 87],
    ],
    stone,
    0.19,
  );
  stroke(
    [
      [83, 77],
      [91, 84],
      [128, 84],
      [136, 77],
      [83, 77],
    ],
    stone,
    0.93,
    1.9,
  );
  stroke(
    [
      [82, 69],
      [136, 69],
    ],
    stone,
    0.91,
    1.6,
  );
  stroke(
    [
      [83, 74],
      [136, 74],
    ],
    stone,
    0.54,
    1.1,
  );
  for (let x = 83; x < 137; x += 5.8) {
    stroke(
      [
        [x, 69],
        [x, 76],
      ],
      stone,
      0.72,
    );
  }
  const chamber: Point[] = [
    [90, 45],
    [98, 41],
    [120, 41],
    [129, 46],
    [129, 69],
    [90, 69],
  ];
  plate(chamber, lamp, 0.23);
  stroke([...chamber, chamber[0]], stone, 0.9, 1.6);
  for (const x of [96, 104, 116, 124]) {
    stroke(
      [
        [x, 44],
        [x, 68],
      ],
      stone,
      0.69,
      1.2,
    );
  }
  ellipse(110, 58, 13, 8, lamp, 0.29, true);
  ellipse(110, 58, 9, 5.5, lamp, 0.71);
  ellipse(110, 58, 5.8, 4, lamp, 0.94);
  ellipse(110, 58, 2.7, 2.3, lamp, 1, true);
  stroke(
    [
      [99, 58],
      [121, 58],
    ],
    lamp,
    0.59,
  );
  stroke(
    [
      [102, 64],
      [117, 64],
    ],
    lamp,
    0.5,
  );

  const roof: Point[] = [
    [85, 46],
    [94, 40],
    [99, 34],
    [110, 27],
    [121, 34],
    [126, 40],
    [135, 46],
  ];
  plate(roof, stone, 0.25);
  stroke(roof, stone, 0.94, 1.8);
  stroke(
    [
      [88, 46],
      [133, 46],
    ],
    lamp,
    0.64,
    1.4,
  );
  stroke(
    [
      [96, 39],
      [123, 39],
    ],
    stone,
    0.4,
  );
  stroke(
    [
      [104, 34],
      [117, 34],
    ],
    lamp,
    0.49,
  );
  stroke(
    [
      [110, 27],
      [110, 17],
    ],
    stone,
    0.86,
    1.25,
  );
  stroke(
    [
      [104, 21],
      [116, 20],
      [119, 22],
    ],
    lamp,
    0.56,
  );

  const rgba = ctx.getImageData(0, 0, width, height).data;
  // Store coverage in RGB. Interpolation between atlas texels then preserves
  // both the material and the antialiased edges.
  for (let i = 0; i < rgba.length; i += 4) {
    const alpha = rgba[i + 3] / 255;
    rgba[i] *= alpha;
    rgba[i + 1] *= alpha;
    rgba[i + 2] *= alpha;
  }
  lighthouseMasks = new Uint8Array(rgba.buffer);
  return lighthouseMasks;
}

export function paintStaticLighthouse(palette: AsciiWorldPalette) {
  const canvas = document.createElement('canvas');
  canvas.width = LIGHTHOUSE_ART.width;
  canvas.height = LIGHTHOUSE_ART.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const image = ctx.createImageData(canvas.width, canvas.height);
  const masks = paintLighthouseMasks();
  const stone = mixRgb(palette.ink, palette.sunCore, 0.32);
  const brass = mixRgb(palette.sunCore, palette.ink, 0.16);
  const rock = mixRgb(palette.oceanDeep, palette.ink, 0.42);
  for (let i = 0; i < masks.length; i += 4) {
    const lampAlpha = (masks[i + 1] / 255) * 0.94;
    const stoneAlpha = (masks[i] / 255) * 0.87 * (1 - lampAlpha);
    const rockAlpha =
      (masks[i + 2] / 255) * 0.73 * (1 - lampAlpha - stoneAlpha);
    const total = lampAlpha + stoneAlpha + rockAlpha;
    if (!total) continue;
    image.data[i] =
      (brass.r * lampAlpha + stone.r * stoneAlpha + rock.r * rockAlpha) / total;
    image.data[i + 1] =
      (brass.g * lampAlpha + stone.g * stoneAlpha + rock.g * rockAlpha) / total;
    image.data[i + 2] =
      (brass.b * lampAlpha + stone.b * stoneAlpha + rock.b * rockAlpha) / total;
    image.data[i + 3] = total * 255;
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}
