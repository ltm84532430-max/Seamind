import { useEffect, useRef, useState } from 'react';
import {
  ACCENT_PALETTES,
  READING_PAPER_OPTIONS,
  SURFACE_BASES,
  THEME_PRESETS,
  contrastRatio,
  getAccentPalette,
  getSurfaceBase,
  getThemePreset,
  resolveThemeTokens,
  type AccentPaletteId,
  type ReadingPaperId,
  type SurfaceBaseId,
  type ThemePaletteConfig,
  type ThemePresetId,
} from './theme-engine';
import './theme-palette-popover.css';

export interface ThemePalettePopoverProps {
  palette: ThemePaletteConfig;
  expanded: boolean;
  onSelectPreset: (presetId: ThemePresetId) => void;
  onSelectBase: (baseId: SurfaceBaseId) => void;
  onSelectAccent: (accentId: AccentPaletteId) => void;
  onSelectReadingPaper?: (paper: ReadingPaperId) => void;
  onSetCustomHex: (patch: {
    customAccentHex?: string;
    customBgHex?: string;
    customSurfaceHex?: string;
  }) => void;
  onResetCustom: () => void;
}

export function ThemePalettePopover({
  palette,
  expanded,
  onSelectPreset,
  onSelectBase,
  onSelectAccent,
  onSelectReadingPaper,
  onSetCustomHex,
  onResetCustom,
}: ThemePalettePopoverProps) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<'presets' | 'custom'>('presets');
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (hostRef.current && target && !hostRef.current.contains(target)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const resolved = resolveThemeTokens(palette);
  const activeBase = getSurfaceBase(palette.baseId);
  const activeAccent = getAccentPalette(palette.accentId);
  const activePreset =
    palette.presetId !== 'custom' ? getThemePreset(palette.presetId) : null;
  const activeLabel = activePreset
    ? activePreset.label
    : `${activeBase.shortLabel} · ${activeAccent.label}`;
  const activePaper: ReadingPaperId = palette.readingPaper ?? 'theme';
  const hasCustomHex = Boolean(
    palette.customAccentHex ||
    palette.customBgHex ||
    palette.customSurfaceHex ||
    activePaper !== 'theme',
  );

  const currentAccentHex =
    palette.customAccentHex ?? resolved.cssVars['--ui-accent-ink'];
  const currentBgHex =
    palette.customBgHex ?? resolved.cssVars['--ui-surface-app'];
  const currentSurfaceHex =
    palette.customSurfaceHex ?? resolved.cssVars['--ui-surface-canvas'];

  const inkContrast = contrastRatio(
    resolved.cssVars['--ui-prose-ink'],
    resolved.cssVars['--ui-prose-bg'],
  );
  const ctaContrast = contrastRatio(
    resolved.cssVars['--ui-accent-solid'],
    resolved.cssVars['--ui-accent-solid-on'],
  );
  const contrastLevel =
    inkContrast >= 7 && ctaContrast >= 4.5
      ? 'AAA'
      : inkContrast >= 4.5 && ctaContrast >= 4.5
        ? 'AA'
        : 'LOW';

  return (
    <div className="theme-palette-host" ref={hostRef}>
      <button
        type="button"
        className={`primary-nav-util-btn theme-palette-trigger${open ? ' is-open' : ''}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`主题配色（当前：${activeLabel}）`}
        data-tooltip="主题配色"
        title={`主题配色（当前：${activeLabel}）`}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="primary-nav-icon" aria-hidden="true">
          <svg
            width="16"
            height="16"
            viewBox="0 0 18 18"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M9 2.6a6.4 6.4 0 1 0 0 12.8h1.1a1.5 1.5 0 0 0 1.4-2.1 1.4 1.4 0 0 1 1.3-2h.9a1.7 1.7 0 0 0 1.7-1.7A6.4 6.4 0 0 0 9 2.6Z" />
            <circle
              cx="6.2"
              cy="7.5"
              r="0.8"
              fill="currentColor"
              stroke="none"
            />
            <circle cx="9" cy="5.8" r="0.8" fill="currentColor" stroke="none" />
            <circle
              cx="11.8"
              cy="7.5"
              r="0.8"
              fill="currentColor"
              stroke="none"
            />
          </svg>
        </span>
        {expanded && <span className="primary-nav-label">主题配色</span>}
      </button>

      {open && (
        <div
          className="theme-palette-popover"
          role="dialog"
          aria-label="Seamind 统一配色器"
        >
          <div className="theme-palette-head">
            <div className="theme-palette-title-group">
              <strong>统一配色器</strong>
              <span>全站 13 工作区与阅读画布同步</span>
            </div>
            <span className="theme-palette-active-badge">{activeLabel}</span>
          </div>

          <div
            className="theme-palette-mode-tabs"
            role="tablist"
            aria-label="配色模式"
          >
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'presets'}
              className={`theme-palette-mode-tab${tab === 'presets' ? ' is-active' : ''}`}
              onClick={() => setTab('presets')}
            >
              精选预设
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'custom'}
              className={`theme-palette-mode-tab${tab === 'custom' ? ' is-active' : ''}`}
              onClick={() => setTab('custom')}
            >
              自由混搭与微调
              {hasCustomHex && (
                <i className="theme-palette-mode-dot" aria-hidden="true" />
              )}
            </button>
          </div>

          {tab === 'presets' ? (
            <>
              <section className="theme-palette-section">
                <div className="theme-palette-section-head">
                  <span>精选方案（9 套）</span>
                  <em>日间 · 暗炭 · 氛围</em>
                </div>
                <div className="theme-palette-preset-grid">
                  {THEME_PRESETS.map((preset) => {
                    const base = getSurfaceBase(preset.baseId);
                    const accent = getAccentPalette(preset.accentId);
                    const accentInk =
                      base.colorScheme === 'dark'
                        ? accent.darkAccent
                        : accent.lightAccent;
                    const accentSolid =
                      base.colorScheme === 'dark'
                        ? accent.darkSolid
                        : accent.lightSolid;
                    const isSelected = palette.presetId === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        className={`theme-palette-preset-card${isSelected ? ' is-selected' : ''}`}
                        aria-pressed={isSelected}
                        onClick={() => onSelectPreset(preset.id)}
                      >
                        <span
                          className="theme-palette-preset-preview"
                          style={{
                            background: base.canvasBg,
                            borderColor: base.borderDefault,
                          }}
                          aria-hidden="true"
                        >
                          <i
                            className="theme-palette-preview-rail"
                            style={{ background: base.railBg }}
                          />
                          <i
                            className="theme-palette-preview-sidebar"
                            style={{
                              background: base.sidebarBg,
                              borderRightColor: base.borderSubtle,
                            }}
                          />
                          <span className="theme-palette-preview-main">
                            <i
                              className="theme-palette-preview-card"
                              style={{
                                background: base.cardBg,
                                borderColor: base.borderSubtle,
                              }}
                            />
                            <span className="theme-palette-preview-accents">
                              <i
                                className="theme-palette-preview-solid"
                                style={{ background: accentSolid }}
                              />
                              <i
                                className="theme-palette-preview-ink"
                                style={{ background: accentInk }}
                              />
                            </span>
                          </span>
                        </span>
                        <span className="theme-palette-preset-copy">
                          <b>{preset.label}</b>
                          <small>{preset.subtitle}</small>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>

              {onSelectReadingPaper && (
                <section className="theme-palette-section">
                  <div className="theme-palette-section-head">
                    <span>长文阅读纸面</span>
                    <em>
                      {READING_PAPER_OPTIONS.find((o) => o.id === activePaper)
                        ?.label ?? '随主题'}
                    </em>
                  </div>
                  <div className="theme-palette-paper-row">
                    {READING_PAPER_OPTIONS.map((opt) => {
                      const isSelected = activePaper === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          className={`theme-palette-chip${isSelected ? ' is-selected' : ''}`}
                          aria-pressed={isSelected}
                          onClick={() => onSelectReadingPaper(opt.id)}
                        >
                          {opt.id !== 'theme' && (
                            <span
                              className="theme-palette-dot"
                              style={{ background: opt.swatch }}
                            />
                          )}
                          <span>{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </section>
              )}
            </>
          ) : (
            <>
              <section className="theme-palette-section">
                <div className="theme-palette-section-head">
                  <span>底色基底</span>
                  <em>{activeBase.label}</em>
                </div>
                <div className="theme-palette-swatch-row">
                  {SURFACE_BASES.map((base) => {
                    const isSelected =
                      palette.baseId === base.id &&
                      !palette.customBgHex &&
                      !palette.customSurfaceHex;
                    return (
                      <button
                        key={base.id}
                        type="button"
                        className={`theme-palette-chip${isSelected ? ' is-selected' : ''}`}
                        aria-pressed={isSelected}
                        title={base.label}
                        onClick={() => onSelectBase(base.id)}
                      >
                        <span
                          className="theme-palette-dot is-split"
                          style={{
                            background: base.swatchBg,
                            borderColor: base.borderStrong,
                          }}
                        >
                          <i style={{ background: base.swatchSidebar }} />
                        </span>
                        <span>{base.shortLabel}</span>
                      </button>
                    );
                  })}
                </div>
              </section>

              <section className="theme-palette-section">
                <div className="theme-palette-section-head">
                  <span>主强调色</span>
                  <em>
                    {activeAccent.label} · {activeAccent.enName}
                  </em>
                </div>
                <div className="theme-palette-swatch-row">
                  {ACCENT_PALETTES.map((accent) => {
                    const isSelected =
                      palette.accentId === accent.id &&
                      !palette.customAccentHex;
                    return (
                      <button
                        key={accent.id}
                        type="button"
                        className={`theme-palette-chip${isSelected ? ' is-selected' : ''}`}
                        aria-pressed={isSelected}
                        title={`${accent.label} (${accent.enName})`}
                        onClick={() => onSelectAccent(accent.id)}
                      >
                        <span
                          className="theme-palette-dot"
                          style={{ background: accent.swatch }}
                        />
                        <span>{accent.label}</span>
                      </button>
                    );
                  })}
                </div>
              </section>

              <section className="theme-palette-section">
                <div className="theme-palette-section-head">
                  <span>自由色值微调</span>
                  {hasCustomHex && (
                    <button
                      type="button"
                      className="theme-palette-reset-btn"
                      onClick={onResetCustom}
                    >
                      恢复默认
                    </button>
                  )}
                </div>
                <div className="theme-palette-custom-grid">
                  <label className="theme-palette-color-input">
                    <span>强调色</span>
                    <input
                      type="color"
                      value={currentAccentHex}
                      aria-label="自定义主强调色"
                      onChange={(e) =>
                        onSetCustomHex({ customAccentHex: e.target.value })
                      }
                    />
                    <code>{currentAccentHex}</code>
                  </label>
                  <label className="theme-palette-color-input">
                    <span>主底色</span>
                    <input
                      type="color"
                      value={currentBgHex}
                      aria-label="自定义主底色"
                      onChange={(e) =>
                        onSetCustomHex({ customBgHex: e.target.value })
                      }
                    />
                    <code>{currentBgHex}</code>
                  </label>
                  <label className="theme-palette-color-input">
                    <span>画布面</span>
                    <input
                      type="color"
                      value={currentSurfaceHex}
                      aria-label="自定义面板表面色"
                      onChange={(e) =>
                        onSetCustomHex({ customSurfaceHex: e.target.value })
                      }
                    />
                    <code>{currentSurfaceHex}</code>
                  </label>
                </div>
              </section>
            </>
          )}

          <div className="theme-palette-contrast-bar">
            <span>可读性校验</span>
            <div className="theme-palette-contrast-metrics">
              <span>正文 {inkContrast.toFixed(1)}:1</span>
              <span>按钮 {ctaContrast.toFixed(1)}:1</span>
              <b
                className={`theme-palette-contrast-badge is-${contrastLevel.toLowerCase()}`}
              >
                {contrastLevel === 'LOW' ? '对比偏低' : `WCAG ${contrastLevel}`}
              </b>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
