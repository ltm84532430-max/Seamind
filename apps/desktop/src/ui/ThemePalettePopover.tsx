import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ACCENT_PALETTES,
  BORDER_CONTRAST_OPTIONS,
  READING_PAPER_OPTIONS,
  SURFACE_BASES,
  SURFACE_PAIRING_OPTIONS,
  THEME_PRESETS,
  clampTintStrength,
  configFromPreset,
  contrastRatio,
  deleteUserThemePreset,
  getAccentPalette,
  getSurfaceBase,
  getSurfacePairing,
  getThemePreset,
  loadSavedThemePresets,
  parseThemePaletteConfigJson,
  resolveThemeTokens,
  saveUserThemePreset,
  serializeThemePaletteConfig,
  type AccentPaletteId,
  type BorderContrastId,
  type ReadingPaperId,
  type SavedThemePreset,
  type SurfaceBaseId,
  type SurfacePairingId,
  type ThemePaletteConfig,
  type ThemePresetGroup,
  type ThemePresetId,
} from './theme-engine';
import './theme-palette-popover.css';

export interface ThemePalettePopoverProps {
  palette: ThemePaletteConfig;
  expanded: boolean;
  /** Render studio panel directly inline (e.g. inside Unified Settings Center) instead of a floating trigger + popover */
  embedded?: boolean;
  onSelectPreset: (presetId: ThemePresetId) => void;
  onSelectBase: (baseId: SurfaceBaseId) => void;
  onSelectAccent: (accentId: AccentPaletteId) => void;
  onSelectSurfacePairing?: (pairing: SurfacePairingId) => void;
  onSelectBorderContrast?: (borderContrast: BorderContrastId) => void;
  onSetTintStrength?: (strength: number) => void;
  onSelectReadingPaper?: (paper: ReadingPaperId) => void;
  onSetCustomHex: (patch: {
    customAccentHex?: string;
    customBgHex?: string;
    customSurfaceHex?: string;
    customCardHex?: string;
  }) => void;
  onApplyConfig?: (config: ThemePaletteConfig) => void;
  onAutoFixContrast?: () => void;
  onResetCustom: () => void;
}

type PresetFilter = 'all' | ThemePresetGroup;

const PRESET_FILTER_TABS: ReadonlyArray<{ id: PresetFilter; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'noir-gray', label: '纯黑与高级灰' },
  { id: 'cool-mix', label: '蓝灰与暖炭' },
  { id: 'immersive', label: '氛围' },
  { id: 'light', label: '日间' },
];

const PAIRING_SHORT_BADGE: Record<SurfacePairingId, string> = {
  balanced: '',
  elevated: '浮雕',
  'ice-glaze': '浅蓝釉',
  'accent-tint': '微染',
  'noir-frame': '深框',
};

const PRESET_PREVIEW_CACHE = new Map<
  ThemePresetId,
  ReturnType<typeof resolveThemeTokens>
>();

function getPresetResolvedPreview(presetId: ThemePresetId) {
  const existing = PRESET_PREVIEW_CACHE.get(presetId);
  if (existing) return existing;
  const resolved = resolveThemeTokens(configFromPreset(presetId));
  PRESET_PREVIEW_CACHE.set(presetId, resolved);
  return resolved;
}

export function ThemePalettePopover({
  palette,
  expanded,
  embedded = false,
  onSelectPreset,
  onSelectBase,
  onSelectAccent,
  onSelectSurfacePairing,
  onSelectBorderContrast,
  onSetTintStrength,
  onSelectReadingPaper,
  onSetCustomHex,
  onApplyConfig,
  onAutoFixContrast,
  onResetCustom,
}: ThemePalettePopoverProps) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<'presets' | 'custom'>('presets');
  const [presetFilter, setPresetFilter] = useState<PresetFilter>('all');
  const [savedPresets, setSavedPresets] = useState<SavedThemePreset[]>(() =>
    loadSavedThemePresets(),
  );
  const [savingNameOpen, setSavingNameOpen] = useState(false);
  const [saveNameDraft, setSaveNameDraft] = useState('');
  const [importOpen, setImportOpen] = useState(false);
  const [importDraft, setImportDraft] = useState('');
  const [statusFeedback, setStatusFeedback] = useState<string | null>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const feedbackTimerRef = useRef<number | null>(null);

  const flashStatus = (msg: string) => {
    setStatusFeedback(msg);
    if (feedbackTimerRef.current !== null) {
      window.clearTimeout(feedbackTimerRef.current);
    }
    feedbackTimerRef.current = window.setTimeout(() => {
      setStatusFeedback(null);
      feedbackTimerRef.current = null;
    }, 2400);
  };

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current !== null) {
        window.clearTimeout(feedbackTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!embedded) return;
    setSavedPresets(loadSavedThemePresets());
  }, [embedded]);

  useEffect(() => {
    if (embedded || !open) return;
    setSavedPresets(loadSavedThemePresets());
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
  }, [embedded, open]);

  const resolved = useMemo(() => resolveThemeTokens(palette), [palette]);
  const v = resolved.cssVars;
  const activeBase = getSurfaceBase(palette.baseId);
  const activeAccent = getAccentPalette(palette.accentId);
  const activePairing = getSurfacePairing(palette.surfacePairing);
  const activeBorder: BorderContrastId = palette.borderContrast ?? 'standard';
  const activeTintStrength = clampTintStrength(palette.componentTintStrength);
  const activePreset =
    palette.presetId !== 'custom' ? getThemePreset(palette.presetId) : null;
  const activeLabel = activePreset
    ? activePreset.label
    : `${activeBase.shortLabel} · ${activeAccent.label}`;
  const activePaper: ReadingPaperId = palette.readingPaper ?? 'theme';
  const hasCustomOverrides = Boolean(
    palette.customAccentHex ||
    palette.customBgHex ||
    palette.customSurfaceHex ||
    palette.customCardHex ||
    activePaper !== 'theme',
  );

  const currentAccentHex = palette.customAccentHex ?? v['--ui-accent-ink'];
  const currentBgHex = palette.customBgHex ?? v['--ui-surface-app'];
  const currentSurfaceHex =
    palette.customSurfaceHex ?? v['--ui-surface-canvas'];
  const currentCardHex = palette.customCardHex ?? v['--ui-surface-card'];

  const inkContrast = contrastRatio(v['--ui-prose-ink'], v['--ui-prose-bg']);
  const cardContrast = contrastRatio(
    v['--ui-ink-primary'],
    v['--ui-surface-card'],
  );
  const ctaContrast = contrastRatio(
    v['--ui-accent-solid'],
    v['--ui-accent-solid-on'],
  );
  const contrastLevel =
    inkContrast >= 7 && cardContrast >= 7 && ctaContrast >= 4.5
      ? 'AAA'
      : inkContrast >= 4.5 && cardContrast >= 4.5 && ctaContrast >= 4.5
        ? 'AA'
        : 'LOW';

  const filteredPresets = useMemo(
    () =>
      presetFilter === 'all'
        ? THEME_PRESETS
        : THEME_PRESETS.filter((p) => p.group === presetFilter),
    [presetFilter],
  );

  const handleSaveCurrentPreset = () => {
    const label =
      saveNameDraft.trim() ||
      `${activeBase.shortLabel} × ${activeAccent.label}`;
    const nextList = saveUserThemePreset(label, palette);
    setSavedPresets(nextList);
    setSaveNameDraft('');
    setSavingNameOpen(false);
    flashStatus(`已收藏「${label}」`);
  };

  const handleCopyJson = () => {
    const payload = serializeThemePaletteConfig(palette);
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard
        .writeText(payload)
        .then(() => flashStatus('已复制配色 JSON'))
        .catch(() => flashStatus('复制失败，请手动导出'));
    } else {
      flashStatus('当前环境不支持剪贴板');
    }
  };

  const handleApplyImportJson = () => {
    const parsed = parseThemePaletteConfigJson(importDraft);
    if (!parsed) {
      flashStatus('JSON 格式无效，请检查字段');
      return;
    }
    onApplyConfig?.(parsed);
    setImportDraft('');
    setImportOpen(false);
    flashStatus('已导入并应用配色');
  };

  const showStudio = embedded || open;

  return (
    <div
      className={
        embedded ? 'theme-palette-embedded-host' : 'theme-palette-host'
      }
      ref={hostRef}
    >
      {!embedded && (
        <button
          type="button"
          className={`primary-nav-util-btn theme-palette-trigger${open ? ' is-open' : ''}`}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-label={`主题配色（当前：${activeLabel}）`}
          data-tooltip="主题配色"
          title={`主题配色（当前：${activeLabel}）`}
          onClick={() => setOpen((val) => !val)}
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
              <circle
                cx="9"
                cy="5.8"
                r="0.8"
                fill="currentColor"
                stroke="none"
              />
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
      )}

      {showStudio && (
        <div
          className={`theme-palette-popover${embedded ? ' is-embedded' : ''}`}
          role={embedded ? 'region' : 'dialog'}
          aria-label="Seamind 统一配色工坊"
        >
          <div className="theme-palette-head">
            <div className="theme-palette-title-group">
              <strong>统一配色工坊</strong>
              <span>全站 13 工作区 · 页面与组件联动</span>
            </div>
            <div className="theme-palette-head-badges">
              <span className="theme-palette-pairing-tag">
                {activePairing.label}
              </span>
              <span className="theme-palette-active-badge">{activeLabel}</span>
            </div>
          </div>

          {/* Live Miniature Workbench Stage: Rail + Sidebar + Page Canvas + Component Card + CTA */}
          <div
            className="theme-palette-live-stage"
            style={{
              background: v['--ui-surface-app'],
              borderColor: v['--ui-border-default'],
            }}
            aria-hidden="true"
          >
            <div
              className="theme-palette-stage-rail"
              style={{
                background: v['--ui-surface-rail'],
                borderRightColor: v['--ui-border-subtle'],
              }}
            >
              <i style={{ background: v['--ui-accent-ink'] }} />
              <i style={{ background: v['--ui-ink-muted'], opacity: 0.45 }} />
              <i style={{ background: v['--ui-ink-muted'], opacity: 0.3 }} />
            </div>
            <div
              className="theme-palette-stage-sidebar"
              style={{
                background: v['--ui-surface-sidebar'],
                borderRightColor: v['--ui-border-subtle'],
              }}
            >
              <span
                className="theme-palette-stage-nav-active"
                style={{
                  background: v['--ui-accent-soft'],
                  borderColor: v['--badge-border'],
                }}
              >
                <i style={{ background: v['--ui-accent-ink'] }} />
              </span>
              <i
                className="theme-palette-stage-line"
                style={{ background: v['--ui-ink-muted'], opacity: 0.45 }}
              />
              <i
                className="theme-palette-stage-line is-short"
                style={{ background: v['--ui-ink-muted'], opacity: 0.3 }}
              />
            </div>
            <div
              className="theme-palette-stage-canvas"
              style={{ background: v['--ui-surface-canvas'] }}
            >
              <div
                className="theme-palette-stage-card"
                style={{
                  background: v['--ui-surface-card'],
                  borderColor: v['--ui-border-default'],
                  boxShadow: v['--ui-card-rim'],
                }}
              >
                <div className="theme-palette-stage-card-top">
                  <i
                    className="theme-palette-stage-title-bar"
                    style={{ background: v['--ui-ink-primary'] }}
                  />
                  <span
                    className="theme-palette-stage-pill"
                    style={{
                      background: v['--badge-bg'],
                      borderColor: v['--badge-border'],
                      color: v['--ui-accent-ink'],
                    }}
                  >
                    组件层
                  </span>
                </div>
                <div className="theme-palette-stage-card-bottom">
                  <span
                    className="theme-palette-stage-code"
                    style={{
                      background: v['--ui-prose-code-bg'],
                      borderColor: v['--ui-prose-code-border'],
                      color: v['--ui-prose-code-ink'],
                    }}
                  >
                    Surface × Card
                  </span>
                  <span className="theme-palette-stage-actions">
                    <span
                      className="theme-palette-stage-btn-ghost"
                      style={{
                        background: v['--ui-surface-subtle'],
                        borderColor: v['--ui-border-default'],
                        color: v['--ui-ink-secondary'],
                      }}
                    >
                      次按钮
                    </span>
                    <span
                      className="theme-palette-stage-btn-solid"
                      style={{
                        background: v['--ui-accent-solid'],
                        color: v['--ui-accent-solid-on'],
                      }}
                    >
                      主操作
                    </span>
                  </span>
                </div>
              </div>
              <div className="theme-palette-stage-swatches">
                <i
                  title={`外框 ${v['--ui-surface-rail']}`}
                  style={{ background: v['--ui-surface-rail'] }}
                />
                <i
                  title={`页面 ${v['--ui-surface-canvas']}`}
                  style={{ background: v['--ui-surface-canvas'] }}
                />
                <i
                  title={`组件 ${v['--ui-surface-card']}`}
                  style={{ background: v['--ui-surface-card'] }}
                />
                <i
                  title={`边框 ${v['--ui-border-strong']}`}
                  style={{ background: v['--ui-border-strong'] }}
                />
                <i
                  title={`强调 ${v['--ui-accent-ink']}`}
                  style={{ background: v['--ui-accent-ink'] }}
                />
              </div>
            </div>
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
              <span>精选方案</span>
              <em className="theme-palette-tab-count">
                {THEME_PRESETS.length}
              </em>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'custom'}
              className={`theme-palette-mode-tab${tab === 'custom' ? ' is-active' : ''}`}
              onClick={() => setTab('custom')}
            >
              <span>自由工坊</span>
              {hasCustomOverrides && (
                <i className="theme-palette-mode-dot" aria-hidden="true" />
              )}
            </button>
          </div>

          <div className="theme-palette-scroll-body">
            {tab === 'presets' ? (
              <>
                <div
                  className="theme-palette-filter-row"
                  role="tablist"
                  aria-label="精选分类"
                >
                  {PRESET_FILTER_TABS.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      role="tab"
                      aria-selected={presetFilter === item.id}
                      className={`theme-palette-filter-pill${presetFilter === item.id ? ' is-active' : ''}`}
                      onClick={() => setPresetFilter(item.id)}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>

                <section className="theme-palette-section">
                  <div className="theme-palette-preset-grid">
                    {filteredPresets.map((preset) => {
                      const preview = getPresetResolvedPreview(preset.id);
                      const pv = preview.cssVars;
                      const isSelected = palette.presetId === preset.id;
                      const pairingTag =
                        PAIRING_SHORT_BADGE[
                          preset.surfacePairing ?? 'balanced'
                        ];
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
                              background: pv['--ui-surface-canvas'],
                              borderColor: pv['--ui-border-default'],
                            }}
                            aria-hidden="true"
                          >
                            <i
                              className="theme-palette-preview-rail"
                              style={{ background: pv['--ui-surface-rail'] }}
                            />
                            <i
                              className="theme-palette-preview-sidebar"
                              style={{
                                background: pv['--ui-surface-sidebar'],
                                borderRightColor: pv['--ui-border-subtle'],
                              }}
                            />
                            <span className="theme-palette-preview-main">
                              <i
                                className="theme-palette-preview-card"
                                style={{
                                  background: pv['--ui-surface-card'],
                                  borderColor: pv['--ui-border-default'],
                                }}
                              />
                              <span className="theme-palette-preview-accents">
                                <i
                                  className="theme-palette-preview-solid"
                                  style={{
                                    background: pv['--ui-accent-solid'],
                                  }}
                                />
                                <i
                                  className="theme-palette-preview-ink"
                                  style={{ background: pv['--ui-accent-ink'] }}
                                />
                              </span>
                            </span>
                          </span>
                          <span className="theme-palette-preset-meta">
                            <span className="theme-palette-preset-copy">
                              <b>{preset.label}</b>
                              <small>{preset.subtitle}</small>
                            </span>
                            {pairingTag && (
                              <span className="theme-palette-preset-tag">
                                {pairingTag}
                              </span>
                            )}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </section>

                {savedPresets.length > 0 && onApplyConfig && (
                  <section className="theme-palette-section">
                    <div className="theme-palette-section-head">
                      <span>我的收藏（{savedPresets.length}）</span>
                      <em>点击一键切换</em>
                    </div>
                    <div className="theme-palette-saved-list">
                      {savedPresets.map((item) => {
                        const sv = resolveThemeTokens(item.config).cssVars;
                        return (
                          <div
                            key={item.id}
                            className="theme-palette-saved-item"
                          >
                            <button
                              type="button"
                              className="theme-palette-saved-apply"
                              onClick={() => {
                                onApplyConfig(item.config);
                                flashStatus(`已切换到「${item.name}」`);
                              }}
                            >
                              <span
                                className="theme-palette-saved-swatches"
                                aria-hidden="true"
                              >
                                <i
                                  style={{
                                    background: sv['--ui-surface-canvas'],
                                  }}
                                />
                                <i
                                  style={{
                                    background: sv['--ui-surface-card'],
                                  }}
                                />
                                <i
                                  style={{ background: sv['--ui-accent-ink'] }}
                                />
                              </span>
                              <span>{item.name}</span>
                            </button>
                            <button
                              type="button"
                              className="theme-palette-saved-del"
                              aria-label={`删除收藏 ${item.name}`}
                              title="删除此收藏"
                              onClick={() => {
                                setSavedPresets(deleteUserThemePreset(item.id));
                                flashStatus(`已删除「${item.name}」`);
                              }}
                            >
                              ×
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                )}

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
                    <span>① 页面基底（11 套灰黑与色相）</span>
                    <em>{activeBase.label}</em>
                  </div>
                  <div className="theme-palette-base-grid">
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

                {onSelectSurfacePairing && (
                  <section className="theme-palette-section">
                    <div className="theme-palette-section-head">
                      <span>② 页面 × 组件组合关系</span>
                      <em>{activePairing.description}</em>
                    </div>
                    <div className="theme-palette-pairing-row">
                      {SURFACE_PAIRING_OPTIONS.map((opt) => {
                        const isSelected = activePairing.id === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            className={`theme-palette-chip${isSelected ? ' is-selected' : ''}`}
                            aria-pressed={isSelected}
                            title={opt.description}
                            onClick={() => onSelectSurfacePairing(opt.id)}
                          >
                            <span>{opt.label}</span>
                          </button>
                        );
                      })}
                    </div>
                    {activePairing.supportsTintStrength &&
                      onSetTintStrength && (
                        <label className="theme-palette-slider-row">
                          <span>组件染色浓度</span>
                          <input
                            type="range"
                            min={0}
                            max={24}
                            step={2}
                            value={activeTintStrength}
                            aria-label="组件染色浓度"
                            onChange={(e) =>
                              onSetTintStrength(Number(e.target.value))
                            }
                          />
                          <code>{activeTintStrength}%</code>
                        </label>
                      )}
                  </section>
                )}

                {onSelectBorderContrast && (
                  <section className="theme-palette-section">
                    <div className="theme-palette-section-head">
                      <span>③ 组件边框清晰度</span>
                      <em>
                        {BORDER_CONTRAST_OPTIONS.find(
                          (b) => b.id === activeBorder,
                        )?.label ?? '标准细线'}
                      </em>
                    </div>
                    <div className="theme-palette-border-row">
                      {BORDER_CONTRAST_OPTIONS.map((opt) => {
                        const isSelected = activeBorder === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            className={`theme-palette-chip${isSelected ? ' is-selected' : ''}`}
                            aria-pressed={isSelected}
                            onClick={() => onSelectBorderContrast(opt.id)}
                          >
                            <span>{opt.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                )}

                <section className="theme-palette-section">
                  <div className="theme-palette-section-head">
                    <span>④ 主强调色（10 色）</span>
                    <em>
                      {activeAccent.label} · {activeAccent.enName}
                    </em>
                  </div>
                  <div className="theme-palette-accent-grid">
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
                    <span>⑤ 自由四层色值微调</span>
                    <div className="theme-palette-inline-actions">
                      <button
                        type="button"
                        className="theme-palette-link-btn"
                        onClick={() => {
                          setSavingNameOpen((vOpen) => !vOpen);
                          setImportOpen(false);
                        }}
                      >
                        收藏方案
                      </button>
                      <button
                        type="button"
                        className="theme-palette-link-btn"
                        onClick={handleCopyJson}
                      >
                        复制 JSON
                      </button>
                      {onApplyConfig && (
                        <button
                          type="button"
                          className="theme-palette-link-btn"
                          onClick={() => {
                            setImportOpen((vOpen) => !vOpen);
                            setSavingNameOpen(false);
                          }}
                        >
                          导入
                        </button>
                      )}
                      {hasCustomOverrides && (
                        <button
                          type="button"
                          className="theme-palette-reset-btn"
                          onClick={onResetCustom}
                        >
                          重置
                        </button>
                      )}
                    </div>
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
                      <span>外框底</span>
                      <input
                        type="color"
                        value={currentBgHex}
                        aria-label="自定义外框底色"
                        onChange={(e) =>
                          onSetCustomHex({ customBgHex: e.target.value })
                        }
                      />
                      <code>{currentBgHex}</code>
                    </label>
                    <label className="theme-palette-color-input">
                      <span>主页面</span>
                      <input
                        type="color"
                        value={currentSurfaceHex}
                        aria-label="自定义主页面画布色"
                        onChange={(e) =>
                          onSetCustomHex({ customSurfaceHex: e.target.value })
                        }
                      />
                      <code>{currentSurfaceHex}</code>
                    </label>
                    <label className="theme-palette-color-input">
                      <span>组件卡片</span>
                      <input
                        type="color"
                        value={currentCardHex}
                        aria-label="自定义组件卡片色"
                        onChange={(e) =>
                          onSetCustomHex({ customCardHex: e.target.value })
                        }
                      />
                      <code>{currentCardHex}</code>
                    </label>
                  </div>

                  {savingNameOpen && (
                    <div className="theme-palette-inline-form">
                      <input
                        type="text"
                        maxLength={24}
                        value={saveNameDraft}
                        placeholder={`${activeBase.shortLabel} × ${activeAccent.label}`}
                        onChange={(e) => setSaveNameDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') handleSaveCurrentPreset();
                        }}
                      />
                      <button
                        type="button"
                        className="theme-palette-form-submit"
                        onClick={handleSaveCurrentPreset}
                      >
                        保存
                      </button>
                    </div>
                  )}

                  {importOpen && onApplyConfig && (
                    <div className="theme-palette-import-box">
                      <textarea
                        rows={3}
                        value={importDraft}
                        placeholder='粘贴配色 JSON，例如 {"baseId":"obsidian","accentId":"ice","surfacePairing":"ice-glaze"}'
                        onChange={(e) => setImportDraft(e.target.value)}
                      />
                      <button
                        type="button"
                        className="theme-palette-form-submit"
                        onClick={handleApplyImportJson}
                      >
                        应用导入
                      </button>
                    </div>
                  )}
                </section>
              </>
            )}
          </div>

          <div className="theme-palette-contrast-bar">
            <span className="theme-palette-contrast-label">
              {statusFeedback ?? '可读性校验'}
            </span>
            <div className="theme-palette-contrast-metrics">
              <span>正文 {inkContrast.toFixed(1)}:1</span>
              <span>卡片 {cardContrast.toFixed(1)}:1</span>
              <span>按钮 {ctaContrast.toFixed(1)}:1</span>
              <b
                className={`theme-palette-contrast-badge is-${contrastLevel.toLowerCase()}`}
              >
                {contrastLevel === 'LOW' ? '对比偏低' : `WCAG ${contrastLevel}`}
              </b>
              {contrastLevel === 'LOW' && onAutoFixContrast && (
                <button
                  type="button"
                  className="theme-palette-autofix-btn"
                  onClick={() => {
                    onAutoFixContrast();
                    flashStatus('已智能修正对比度');
                  }}
                >
                  修正
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
