import {
  buildPrebakedBookOverlay,
  buildSceneFrameContext,
  getBoatGridOrigin,
  sampleAsciiWorldCell,
  SCENE_LAYER_ISLAND,
  SCENE_LAYER_LIGHTHOUSE,
  SCENE_LAYER_NONE,
  mixRgb,
  type AsciiScenePreset,
  type AsciiWorldPalette,
  type RgbColor,
} from './seamind-ascii-scene';
import { FISHERMAN_FIGURE_BOX, paintFisherman } from './seamind-fisherman-art';
import {
  paintStaticLighthouse,
  positionLighthouseArt,
} from './seamind-lighthouse-art';

function rgba(c: RgbColor, alpha: number): string {
  return `rgba(${c.r},${c.g},${c.b},${alpha.toFixed(3)})`;
}

export function drawStaticAsciiWorld(
  canvas: HTMLCanvasElement,
  preset: AsciiScenePreset,
  palette: AsciiWorldPalette,
  cssW: number,
  cssH: number,
  dpr: number,
) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const t = 1.4;
  const pitch = Math.max(0.76, Math.min(1, cssW / 680));
  const scale =
    pitch *
    Math.max(
      1,
      Math.sqrt((cssW * cssH) / (6.1 * 7.9 * pitch * pitch * 22_000)),
    );
  const cellW = 6.1 * scale;
  const cellH = 7.9 * scale;
  const fontSize = Math.max(5.6, 7.1 * scale);
  const cols = Math.max(1, Math.floor(cssW / cellW));
  const rows = Math.max(1, Math.floor(cssH / cellH));
  const aspect = (cols * cellW) / (rows * cellH);
  canvas.width = Math.max(1, Math.round(cssW * dpr));
  canvas.height = Math.max(1, Math.round(cssH * dpr));
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const frameCtx = {
    ...buildSceneFrameContext(t, aspect, preset, palette),
    cols,
    rows,
    prebakedBook: buildPrebakedBookOverlay(cols, rows, aspect, preset),
  };

  const gridOffsetX = (cssW - cols * cellW) * 0.5;
  const gridOffsetY = (cssH - rows * cellH) * 0.5;
  const gridPixelW = cols * cellW;
  const gridPixelH = rows * cellH;
  const sunPx = gridOffsetX + (frameCtx.sunX / aspect) * gridPixelW;
  const sunPy = gridOffsetY + frameCtx.sunY * gridPixelH;
  const horizonPy = gridOffsetY + frameCtx.horizonY * gridPixelH;
  const lh = frameCtx.lighthouse;
  const etchedLighthouse = paintStaticLighthouse(palette);
  const lighthouseLight = mixRgb(palette.beamGlow, palette.sunCore, 0.7);
  const lanternPx = gridOffsetX + (lh.lanternX / aspect) * gridPixelW;
  const lanternPy = gridOffsetY + lh.lanternY * gridPixelH;

  // 1. Atmospheric Sunset Sky Wash & Horizon Twilight Glow
  ctx.save();
  const skyGrad = ctx.createLinearGradient(0, 0, 0, cssH);
  if (palette.isDark) {
    skyGrad.addColorStop(0, rgba(palette.duskViolet, 0.075));
    skyGrad.addColorStop(0.38, rgba(palette.duskRose, 0.095));
    skyGrad.addColorStop(0.66, rgba(palette.sunCoral, 0.13));
    skyGrad.addColorStop(0.7, rgba(palette.oceanDeep, 0.12));
    skyGrad.addColorStop(1, rgba(palette.oceanDeep, 0.04));
  } else {
    skyGrad.addColorStop(0, rgba(palette.duskViolet, 0.035));
    skyGrad.addColorStop(0.36, rgba(palette.duskRose, 0.055));
    skyGrad.addColorStop(0.66, rgba(palette.sunCore, 0.095));
    skyGrad.addColorStop(0.7, rgba(palette.oceanDeep, 0.06));
    skyGrad.addColorStop(1, rgba(palette.oceanFoam, 0.03));
  }
  ctx.fillStyle = skyGrad;
  ctx.fillRect(0, 0, cssW, cssH);

  // Radiant Sunset Sun Aura (scales proportionally in narrow split panes)
  const sunAuraR = Math.min(cssW * 0.78, Math.max(cssW, cssH) * 0.42);
  const sunAura = ctx.createRadialGradient(
    sunPx,
    sunPy,
    6,
    sunPx,
    sunPy,
    sunAuraR,
  );
  const sunPulse = 0.88 + 0.12 * Math.sin(t * 1.15);
  sunAura.addColorStop(
    0,
    rgba(palette.sunCore, (palette.isDark ? 0.24 : 0.2) * sunPulse),
  );
  sunAura.addColorStop(
    0.28,
    rgba(palette.sunCoral, (palette.isDark ? 0.15 : 0.115) * sunPulse),
  );
  sunAura.addColorStop(
    0.58,
    rgba(palette.duskRose, (palette.isDark ? 0.07 : 0.045) * sunPulse),
  );
  sunAura.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = sunAura;
  ctx.fillRect(0, 0, cssW, cssH);

  // Subtle Sunset Reflection Band Glowing Down the Water Surface
  const reflectGrad = ctx.createRadialGradient(
    sunPx,
    horizonPy + cssH * 0.08,
    4,
    sunPx,
    horizonPy + cssH * 0.16,
    cssW * 0.3,
  );
  reflectGrad.addColorStop(
    0,
    rgba(palette.sunCore, palette.isDark ? 0.14 : 0.1),
  );
  reflectGrad.addColorStop(
    0.5,
    rgba(palette.sunCoral, palette.isDark ? 0.06 : 0.045),
  );
  reflectGrad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = reflectGrad;
  ctx.fillRect(0, horizonPy - 12, cssW, cssH - horizonPy + 12);

  // Feathered Multi-Layer Optical Lighthouse Pencil Beam (no hard geometric triangle edges)
  const beamLenPx = Math.min(cssW * 0.56, Math.max(cssW, cssH) * 0.52);
  const beamLayers: ReadonlyArray<{
    readonly spread: number;
    readonly lenScale: number;
    readonly darkA: number;
    readonly lightA: number;
  }> = [
    { spread: 0.095, lenScale: 0.86, darkA: 0.032, lightA: 0.022 },
    { spread: 0.056, lenScale: 0.96, darkA: 0.055, lightA: 0.038 },
    { spread: 0.026, lenScale: 1.0, darkA: 0.085, lightA: 0.055 },
  ];
  for (const layer of beamLayers) {
    const len = beamLenPx * layer.lenScale;
    const grad = ctx.createLinearGradient(
      lanternPx,
      lanternPy,
      lanternPx + Math.cos(lh.beamAngle) * len,
      lanternPy + Math.sin(lh.beamAngle) * len,
    );
    const peakA = (palette.isDark ? layer.darkA : layer.lightA) * lh.pulse;
    grad.addColorStop(0, rgba(lighthouseLight, peakA));
    grad.addColorStop(0.42, rgba(lighthouseLight, peakA * 0.48));
    grad.addColorStop(0.78, rgba(lighthouseLight, peakA * 0.12));
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(lanternPx, lanternPy);
    ctx.lineTo(
      lanternPx + Math.cos(lh.beamAngle - layer.spread) * len,
      lanternPy + Math.sin(lh.beamAngle - layer.spread) * len,
    );
    ctx.lineTo(
      lanternPx + Math.cos(lh.beamAngle + layer.spread) * len,
      lanternPy + Math.sin(lh.beamAngle + layer.spread) * len,
    );
    ctx.closePath();
    ctx.fill();
  }

  // Soft opposite Fresnel lens whisper
  const counterAngle = lh.beamAngle + Math.PI;
  const counterLenPx = beamLenPx * 0.24;
  const counterGrad = ctx.createLinearGradient(
    lanternPx,
    lanternPy,
    lanternPx + Math.cos(counterAngle) * counterLenPx,
    lanternPy + Math.sin(counterAngle) * counterLenPx,
  );
  counterGrad.addColorStop(
    0,
    rgba(palette.beamGlow, (palette.isDark ? 0.075 : 0.045) * lh.pulse),
  );
  counterGrad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = counterGrad;
  ctx.beginPath();
  ctx.moveTo(lanternPx, lanternPy);
  ctx.lineTo(
    lanternPx + Math.cos(counterAngle - 0.048) * counterLenPx,
    lanternPy + Math.sin(counterAngle - 0.048) * counterLenPx,
  );
  ctx.lineTo(
    lanternPx + Math.cos(counterAngle + 0.048) * counterLenPx,
    lanternPy + Math.sin(counterAngle + 0.048) * counterLenPx,
  );
  ctx.closePath();
  ctx.fill();

  // Focused radial lantern bloom anchored right at the glass lantern room
  const lanternAuraR = Math.max(24, Math.min(cssW, cssH) * 0.085);
  const lanternAura = ctx.createRadialGradient(
    lanternPx,
    lanternPy,
    1.5,
    lanternPx,
    lanternPy,
    lanternAuraR,
  );
  lanternAura.addColorStop(
    0,
    rgba(palette.beamGlow, (palette.isDark ? 0.36 : 0.24) * lh.pulse),
  );
  lanternAura.addColorStop(
    0.38,
    rgba(palette.beamGlow, (palette.isDark ? 0.12 : 0.08) * lh.pulse),
  );
  lanternAura.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = lanternAura;
  ctx.fillRect(
    lanternPx - lanternAuraR,
    lanternPy - lanternAuraR,
    lanternAuraR * 2,
    lanternAuraR * 2,
  );

  // Ultra-fine Haj-inspired architectural coordinate grid
  const gridStep = 24;
  ctx.strokeStyle = rgba(palette.ink, palette.isDark ? 0.015 : 0.013);
  ctx.lineWidth = 0.75;
  ctx.beginPath();
  for (let x = (cssW * 0.5) % gridStep; x < cssW; x += gridStep) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, cssH);
  }
  for (let y = (cssH * 0.5) % gridStep; y < cssH; y += gridStep) {
    ctx.moveTo(0, y);
    ctx.lineTo(cssW, y);
  }
  ctx.stroke();
  ctx.restore();

  // 2. Unified Full-Viewport Monospace ASCII + Halftone Micro-Tile Pass
  ctx.font = `600 ${fontSize}px ui-monospace, "Cascadia Mono", "SFMono-Regular", Consolas, monospace`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const tileInset = 0.45;
  for (let r = 0; r < rows; r += 1) {
    const ay = (r + 0.5) / rows;
    const cellY = gridOffsetY + r * cellH + cellH * 0.5;
    for (let c = 0; c < cols; c += 1) {
      const ax = ((c + 0.5) / cols) * aspect;
      const cellX = gridOffsetX + c * cellW + cellW * 0.5;

      const sample = sampleAsciiWorldCell(ax, ay, c, r, frameCtx);
      if (
        sample.layer === SCENE_LAYER_NONE ||
        sample.glyph === ' ' ||
        (etchedLighthouse &&
          (sample.layer === SCENE_LAYER_ISLAND ||
            sample.layer === SCENE_LAYER_LIGHTHOUSE))
      ) {
        continue;
      }

      if (sample.glow && sample.glow > 0.52) {
        ctx.fillStyle = rgba(
          sample.color,
          sample.glow * (palette.isDark ? 0.13 : 0.075),
        );
        ctx.beginPath();
        ctx.arc(cellX, cellY, cellW * 0.76, 0, Math.PI * 2);
        ctx.fill();
      }

      if (sample.tileAlpha > 0.015) {
        ctx.fillStyle = rgba(sample.color, sample.tileAlpha);
        ctx.fillRect(
          cellX - cellW * 0.5 + tileInset,
          cellY - cellH * 0.5 + tileInset,
          cellW - tileInset * 2,
          cellH - tileInset * 2,
        );
      }

      ctx.fillStyle = rgba(sample.color, sample.alpha);
      ctx.fillText(sample.glyph, cellX, cellY);
    }
  }
  if (etchedLighthouse) {
    const tower = positionLighthouseArt(lh, aspect);
    ctx.drawImage(
      etchedLighthouse,
      gridOffsetX + (tower.x / aspect) * gridPixelW,
      gridOffsetY + tower.y * gridPixelH,
      (tower.width / aspect) * gridPixelW,
      tower.height * gridPixelH,
    );
  }
  const passenger = document.createElement('canvas');
  paintFisherman(passenger, palette);
  const origin = getBoatGridOrigin(frameCtx.boat, frameCtx.aspect, cols, rows);
  const figure = FISHERMAN_FIGURE_BOX;
  ctx.drawImage(
    passenger,
    gridOffsetX + (origin.col + figure.col) * cellW,
    gridOffsetY + (origin.row + figure.row) * cellH,
    figure.cols * cellW,
    figure.rows * cellH,
  );
}
