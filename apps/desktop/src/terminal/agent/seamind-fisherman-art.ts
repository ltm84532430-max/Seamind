import type { AsciiWorldPalette } from './seamind-ascii-scene';

// In boat-sprite cells. The left edge reaches the existing fishing rod,
// and the bottom sits just behind the gunwale.
export const FISHERMAN_FIGURE_BOX = { col: 17, row: -0.8, cols: 17, rows: 9.6 };

export function paintFisherman(
  canvas: HTMLCanvasElement,
  palette: AsciiWorldPalette,
) {
  canvas.width = 320;
  canvas.height = 224;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.scale(2, 2);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const fill = (shape: Path2D, color: string | CanvasGradient) => {
    ctx.fillStyle = color;
    ctx.fill(shape);
  };
  const line = (outline: string | Path2D, color: string, width = 1) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke(typeof outline === 'string' ? new Path2D(outline) : outline);
  };

  const dark = palette.isDark;
  const coat = ctx.createLinearGradient(55, 68, 134, 99);
  coat.addColorStop(0, dark ? '#7c9296' : '#94a8a6');
  coat.addColorStop(0.41, dark ? '#405760' : '#657e83');
  coat.addColorStop(1, dark ? '#26343e' : '#3d535f');
  const hatTone = ctx.createLinearGradient(49, 9, 128, 39);
  hatTone.addColorStop(0, dark ? '#c5a980' : '#c8a47b');
  hatTone.addColorStop(0.49, dark ? '#9d7956' : '#ad865c');
  hatTone.addColorStop(1, '#614f43');
  const copper = dark ? '#d6af86' : '#9e7153';
  const fabricEdge = dark ? '#c0ccc1' : '#405d65';
  const fabricFold = dark ? '#829b9c' : '#536e75';
  const shadow = '#293640';
  const skin = dark ? '#c09a79' : '#b2896b';
  const skinLight = dark ? '#e2bd99' : '#d4a17d';

  const lap = new Path2D(
    'M133 84 Q141 91 137 101 L51 101 Q43 99 43 94 Q42 85 52 82 Q66 79 77 88 L104 90 Z',
  );
  fill(lap, coat);
  line(
    'M45 91 Q54 86 70 87 M51 96 Q61 92 79 95 M99 95 Q114 92 132 94',
    fabricFold,
    1.1,
  );

  const jacket = new Path2D(
    'M79 62 L101 57 Q115 58 122 65 Q130 73 136 91 L128 100 L85 98 L72 89 L67 74 Q69 66 79 62 Z',
  );
  fill(jacket, coat);
  line(jacket, shadow, 1.6);
  line(
    'M101 60 Q116 61 122 70 L132 88 M119 73 Q122 83 129 92 M116 86 L125 94',
    fabricFold,
    1.15,
  );
  line('M85 75 Q94 81 106 80 L122 83 M86 88 Q98 86 112 90', shadow, 1.25);
  line('M82 95 Q103 92 125 97', fabricFold);

  const throat = new Path2D('M85 51 L104 48 L105 61 Q99 68 88 65 L82 59 Z');
  fill(throat, '#8c6d59');
  const face = new Path2D(
    'M77 35 Q90 27 106 35 L108 45 Q105 49 101 51 L98 59 Q91 64 84 59 L81 54 Q76 53 77 50 L72 49 Q71 47 75 43 L77 38 Z',
  );
  fill(face, skin);
  line('M77 38 L75 44 L72 48 L78 50 L79 54 L83 56 L85 59', skinLight, 1.05);
  fill(
    new Path2D(
      'M81 33 Q97 26 107 34 L110 43 Q108 50 101 54 L99 46 Q99 42 95 42 L92 46 L91 39 L79 39 Z',
    ),
    '#443d39',
  );
  line('M95 44 Q101 40 101 46 Q100 49 97 49 M79 51 L83 52', '#765c4e');
  line('M77 43 Q80 41 83 42', '#4e423d', 1.25);
  line('M82 56 Q87 61 94 59', '#765c4e', 1.2);
  line('M86 54 l2 2 m1 -2 l2 2 m1 -2 l1 1', '#9b795e', 0.8);

  const collar = new Path2D(
    'M79 60 Q88 63 93 68 L105 59 L111 61 L100 73 L90 73 L76 65 Z',
  );
  fill(collar, '#40575c');
  line('M78 62 Q87 65 93 71 L106 61', fabricEdge, 1.4);
  line('M96 74 L105 70 M102 78 L111 76', copper, 1.1);

  const sleeve = new Path2D(
    'M82 65 Q76 63 69 70 L59 79 L33 87 L35 94 L61 91 Q72 88 83 77 Q88 69 82 65 Z',
  );
  fill(sleeve, coat);
  line('M80 66 Q74 65 68 72 L59 80 L36 87', fabricEdge, 1.2);
  line('M36 93 L58 89 Q70 87 80 77 M51 85 L57 87 M62 80 L67 82', shadow, 1.3);
  line('M35 87 L38 94 M38 86 L40 92', copper, 1.4);
  line('M16 99 L42 85', '#594a3c', 2.5);
  line('M17 98.5 L42 85', copper, 0.85);
  const grip = new Path2D(
    'M35 87 Q32 86 29 88 L24 91 Q22 94 24 96 L28 96 L30 93 L35 93 Z',
  );
  fill(grip, skin);
  line('M24 92 L28 89 L32 89 M25 95 L28 93', skinLight, 1.15);

  const brim = new Path2D(
    'M42 35 Q60 27 74 13 Q83 4 92 6 Q102 9 111 19 Q124 29 142 34 Q143 39 132 40 Q95 46 51 42 Q39 41 42 35 Z',
  );
  fill(brim, hatTone);
  ctx.save();
  ctx.clip(brim);
  for (let x = 44; x <= 139; x += 6.1) {
    line(
      'M87 8 Q' + ((x + 87) * 0.5).toFixed(1) + ' 23 ' + x + ' 39',
      'rgba(245,217,162,0.45)',
      0.9,
    );
  }
  line(
    'M58 27 Q91 15 125 26 M49 32 Q91 24 136 32 M44 36 Q93 30 140 35',
    'rgba(67,49,40,0.61)',
    0.9,
  );
  ctx.restore();
  line(brim, shadow, 1.25);
  line('M43 36 Q91 41 142 34', '#e5c795', 1.45);
  line('M48 41 Q91 45 134 39 M77 11 Q85 6 94 7', copper, 1.1);
  line('M84 43 Q83 52 87 58 M97 43 Q96 51 87 58', '#b68a65', 0.85);
}
