import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  COLOR_FIELDS,
  THEME_PRESETS,
  autoFixPaletteContrast,
  configFromPreset,
  deleteUserThemePreset,
  getAccentPalette,
  getSurfaceBase,
  getThemePreset,
  loadSavedThemePresets,
  parseThemePaletteConfigJson,
  resolveThemeTokens,
  sanitizeThemePaletteConfig,
  saveUserThemePreset,
  serializeThemePaletteConfig,
  type SavedThemePreset,
  type ThemePaletteConfig,
  type ThemePresetGroup,
  type ThemePresetId,
} from './theme-engine';
import {
  ComponentControls,
  VisualControls,
  type FontSite,
} from './PaletteControls';
import {
  PalettePreview,
  PaletteReadout,
  StudioIcon,
  type Scene,
} from './PalettePreview';
import './theme-palette-popover.css';

export interface ThemePalettePopoverProps {
  palette: ThemePaletteConfig;
  expanded?: boolean;
  /** Render studio panel directly inline (e.g. inside Unified Settings Center) instead of a floating trigger + popover */
  embedded?: boolean;
  onApplyConfig: (config: ThemePaletteConfig) => void;
  onSaveFontBookmarks?: (sites: readonly FontSite[]) => Promise<number>;
  onOpenExternalUrl?: (url: string) => Promise<void>;
}

type StudioTab = 'presets' | 'components' | 'visual';
type PresetFilter = 'all' | ThemePresetGroup;

const PRESET_FILTER_TABS: ReadonlyArray<{ id: PresetFilter; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'noir-gray', label: '暗黑' },
  { id: 'cool-mix', label: '灰调' },
  { id: 'immersive', label: '氛围' },
  { id: 'light', label: '日间' },
];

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

function samePalette(a: ThemePaletteConfig, b: ThemePaletteConfig): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function ThemePalettePopover({
  palette,
  expanded = false,
  embedded = false,
  onApplyConfig,
  onSaveFontBookmarks,
  onOpenExternalUrl,
}: ThemePalettePopoverProps) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<StudioTab>('presets');
  const [scene, setScene] = useState<Scene>('界面');
  const [presetFilter, setPresetFilter] = useState<PresetFilter>('all');

  // Preview-only draft (isolated to PalettePreview & PaletteReadout — never mutates global theme during hover/drag)
  const [previewConfig, setPreviewConfig] = useState<ThemePaletteConfig | null>(
    null,
  );

  // Undo / Redo / Restore-initial history within this studio session
  const initialPaletteRef = useRef<ThemePaletteConfig>(palette);
  const [history, setHistory] = useState<ThemePaletteConfig[]>([palette]);
  const [historyIndex, setHistoryIndex] = useState(0);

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

  const notify = useCallback((message: string) => {
    setStatusFeedback(message);
    if (feedbackTimerRef.current !== null) {
      window.clearTimeout(feedbackTimerRef.current);
    }
    feedbackTimerRef.current = window.setTimeout(() => {
      setStatusFeedback(null);
      feedbackTimerRef.current = null;
    }, 2400);
  }, []);

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current !== null) {
        window.clearTimeout(feedbackTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!embedded && !open) return;
    setSavedPresets(loadSavedThemePresets());
    initialPaletteRef.current = palette;
    setHistory([palette]);
    setHistoryIndex(0);
    setPreviewConfig(null);
  }, [embedded, open]);

  useEffect(() => {
    if (embedded || !open) return;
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

  const commitConfig = useCallback(
    (rawNext: ThemePaletteConfig) => {
      const next = sanitizeThemePaletteConfig(rawNext) ?? rawNext;
      setPreviewConfig(null);
      if (samePalette(next, palette)) return;
      setHistory((prev) => {
        const sliced = prev.slice(0, historyIndex + 1);
        const appended = [...sliced, next].slice(-30);
        setHistoryIndex(appended.length - 1);
        return appended;
      });
      onApplyConfig(next);
    },
    [historyIndex, onApplyConfig, palette],
  );

  const handlePatchCommit = useCallback(
    (patch: Partial<ThemePaletteConfig>) => {
      commitConfig({ ...palette, ...patch });
    },
    [commitConfig, palette],
  );

  const handlePatchPreview = useCallback(
    (patch: Partial<ThemePaletteConfig> | null) => {
      if (!patch) {
        setPreviewConfig(null);
        return;
      }
      const next = sanitizeThemePaletteConfig({ ...palette, ...patch }) ?? {
        ...palette,
        ...patch,
      };
      setPreviewConfig(next);
    },
    [palette],
  );

  const canUndo = historyIndex > 0;
  const canRedo = historyIndex < history.length - 1;
  const canRestoreInitial = !samePalette(palette, initialPaletteRef.current);

  const handleUndo = () => {
    if (!canUndo) return;
    const nextIdx = historyIndex - 1;
    const target = history[nextIdx];
    if (!target) return;
    setPreviewConfig(null);
    setHistoryIndex(nextIdx);
    onApplyConfig(target);
  };

  const handleRedo = () => {
    if (!canRedo) return;
    const nextIdx = historyIndex + 1;
    const target = history[nextIdx];
    if (!target) return;
    setPreviewConfig(null);
    setHistoryIndex(nextIdx);
    onApplyConfig(target);
  };

  const handleRestoreInitial = () => {
    if (!canRestoreInitial) return;
    commitConfig(initialPaletteRef.current);
    notify('已还原打开前的配色');
  };

  const committedTokens = useMemo(() => resolveThemeTokens(palette), [palette]);
  const displayTokens = useMemo(
    () => (previewConfig ? resolveThemeTokens(previewConfig) : committedTokens),
    [committedTokens, previewConfig],
  );

  const activeBase = getSurfaceBase(palette.baseId);
  const activeAccent = getAccentPalette(palette.accentId);
  const activePreset =
    palette.presetId !== 'custom' ? getThemePreset(palette.presetId) : null;
  const activeLabel = activePreset
    ? activePreset.label
    : `${activeBase.shortLabel} · ${activeAccent.label}`;

  const previewPreset =
    previewConfig && previewConfig.presetId !== 'custom'
      ? getThemePreset(previewConfig.presetId)
      : null;
  const displayLabel = previewConfig
    ? previewPreset
      ? previewPreset.label
      : `${getSurfaceBase(previewConfig.baseId).shortLabel} · ${getAccentPalette(previewConfig.accentId).label}`
    : activeLabel;

  const hasCustomOverrides = Boolean(
    COLOR_FIELDS.some(([key]) => Boolean(palette[key])) ||
    (palette.readingPaper && palette.readingPaper !== 'theme') ||
    (palette.visualStyle && palette.visualStyle !== 'standard'),
  );

  const filteredPresets = useMemo(
    () =>
      presetFilter === 'all'
        ? THEME_PRESETS
        : THEME_PRESETS.filter((p) => p.group === presetFilter),
    [presetFilter],
  );

  const handleAutoFix = () => {
    const fixed = autoFixPaletteContrast(palette);
    commitConfig(fixed);
    notify('已修正对比度');
  };

  const handleSaveCurrentPreset = () => {
    const label =
      saveNameDraft.trim() ||
      `${activeBase.shortLabel} × ${activeAccent.label}`;
    const nextList = saveUserThemePreset(label, palette);
    setSavedPresets(nextList);
    setSaveNameDraft('');
    setSavingNameOpen(false);
    notify(`已收藏「${label}」`);
  };

  const handleCopyJson = () => {
    const payload = serializeThemePaletteConfig(palette);
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard
        .writeText(payload)
        .then(() => notify('已复制 JSON'))
        .catch(() => notify('复制失败'));
    } else {
      notify('不支持剪贴板');
    }
  };

  const handleApplyImportJson = () => {
    const parsed = parseThemePaletteConfigJson(importDraft);
    if (!parsed) {
      notify('JSON 格式无效');
      return;
    }
    commitConfig(parsed);
    setImportDraft('');
    setImportOpen(false);
    notify('已导入配色');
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
          className={`theme-palette-popover tp-studio${embedded ? ' is-embedded' : ''}`}
          role={embedded ? 'region' : 'dialog'}
          aria-label="Seamind 主题配色工坊"
        >
          {/* Unified Preview Stage with integrated Scene Tabs + Active Label + Undo/Redo/Restore */}
          <PalettePreview
            tokens={displayTokens}
            scene={scene}
            onScene={setScene}
            rightSlot={
              <>
                <span
                  className={`tp-stage-badge${previewConfig ? ' is-preview' : ''}`}
                >
                  {previewConfig ? `预览 · ${displayLabel}` : displayLabel}
                </span>
                <div className="tp-history-group">
                  <button
                    type="button"
                    className="tp-stage-icon-btn"
                    title="撤销"
                    aria-label="撤销"
                    disabled={!canUndo}
                    onClick={handleUndo}
                  >
                    <StudioIcon name="undo" />
                  </button>
                  <button
                    type="button"
                    className="tp-stage-icon-btn"
                    title="重做"
                    aria-label="重做"
                    disabled={!canRedo}
                    onClick={handleRedo}
                  >
                    <StudioIcon name="redo" />
                  </button>
                  <button
                    type="button"
                    className="tp-stage-icon-btn"
                    title="还原打开前的配色"
                    aria-label="还原"
                    disabled={!canRestoreInitial}
                    onClick={handleRestoreInitial}
                  >
                    <StudioIcon name="reset" />
                  </button>
                </div>
              </>
            }
          />

          {/* Single Unified Navigation Row: Primary Tabs (left) + Quiet Category Filters (right) */}
          <div className="tp-nav-row">
            <div className="tp-nav-tabs" role="tablist" aria-label="配色分区">
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'presets'}
                className={`tp-nav-tab${tab === 'presets' ? ' is-active' : ''}`}
                onClick={() => setTab('presets')}
              >
                精选
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'components'}
                className={`tp-nav-tab${tab === 'components' ? ' is-active' : ''}`}
                onClick={() => setTab('components')}
              >
                组件
                {hasCustomOverrides && (
                  <span className="tp-mode-dot" aria-hidden="true" />
                )}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'visual'}
                className={`tp-nav-tab${tab === 'visual' ? ' is-active' : ''}`}
                onClick={() => setTab('visual')}
              >
                视觉与字体
              </button>
            </div>

            {tab === 'presets' && (
              <div className="tp-filter-row" role="group" aria-label="方案分类">
                {PRESET_FILTER_TABS.map((filter) => (
                  <button
                    key={filter.id}
                    type="button"
                    className={`tp-filter-text${presetFilter === filter.id ? ' is-active' : ''}`}
                    aria-pressed={presetFilter === filter.id}
                    onClick={() => setPresetFilter(filter.id)}
                  >
                    {filter.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Scrollable Main Area */}
          <div className="tp-scroll-body">
            {tab === 'presets' && (
              <>
                <div className="tp-preset-grid">
                  {filteredPresets.map((preset) => {
                    const isSelected = palette.presetId === preset.id;
                    const pv = getPresetResolvedPreview(preset.id).cssVars;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        className={`tp-preset-card${isSelected ? ' is-selected' : ''}`}
                        title={`${preset.label} · ${preset.subtitle}`}
                        aria-pressed={isSelected}
                        onMouseEnter={() =>
                          setPreviewConfig(configFromPreset(preset.id))
                        }
                        onMouseLeave={() => setPreviewConfig(null)}
                        onFocus={() =>
                          setPreviewConfig(configFromPreset(preset.id))
                        }
                        onBlur={() => setPreviewConfig(null)}
                        onClick={() =>
                          commitConfig(configFromPreset(preset.id))
                        }
                      >
                        <div
                          className="tp-preset-thumb"
                          style={{
                            background: pv['--ui-surface-app'],
                            borderColor: pv['--ui-border-default'],
                          }}
                          aria-hidden="true"
                        >
                          <span
                            className="tp-thumb-rail"
                            style={{ background: pv['--ui-surface-rail'] }}
                          />
                          <span
                            className="tp-thumb-canvas"
                            style={{ background: pv['--ui-surface-canvas'] }}
                          >
                            <span
                              className="tp-thumb-card"
                              style={{
                                background: pv['--ui-surface-card'],
                                borderColor: pv['--ui-border-default'],
                              }}
                            >
                              <i
                                style={{ background: pv['--ui-ink-primary'] }}
                              />
                              <span className="tp-thumb-chips">
                                <em
                                  style={{
                                    background: pv['--ui-accent-solid'],
                                  }}
                                />
                                <em
                                  style={{ background: pv['--ui-accent-ink'] }}
                                />
                              </span>
                            </span>
                          </span>
                          {isSelected && (
                            <span className="tp-thumb-check">
                              <StudioIcon name="check" />
                            </span>
                          )}
                        </div>
                        <span className="tp-preset-label">{preset.label}</span>
                      </button>
                    );
                  })}
                </div>

                {/* Quiet Footer Tools for Saved Presets & JSON */}
                <section className="tp-saved-section">
                  <div className="tp-saved-head">
                    <h4>
                      我的收藏
                      {savedPresets.length > 0
                        ? ` (${savedPresets.length})`
                        : ''}
                    </h4>
                    <div className="tp-inline-actions">
                      <button
                        type="button"
                        className="tp-link-btn"
                        onClick={() => {
                          setSavingNameOpen((v) => !v);
                          setImportOpen(false);
                        }}
                      >
                        + 收藏当前
                      </button>
                      <button
                        type="button"
                        className="tp-link-btn"
                        onClick={handleCopyJson}
                      >
                        导出 JSON
                      </button>
                      <button
                        type="button"
                        className="tp-link-btn"
                        onClick={() => {
                          setImportOpen((v) => !v);
                          setSavingNameOpen(false);
                        }}
                      >
                        导入
                      </button>
                    </div>
                  </div>

                  {savingNameOpen && (
                    <div className="tp-inline-form">
                      <input
                        type="text"
                        maxLength={24}
                        placeholder={`${activeBase.shortLabel} × ${activeAccent.label}`}
                        value={saveNameDraft}
                        onChange={(e) => setSaveNameDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') handleSaveCurrentPreset();
                          if (e.key === 'Escape') setSavingNameOpen(false);
                        }}
                      />
                      <button
                        type="button"
                        className="tp-form-submit"
                        onClick={handleSaveCurrentPreset}
                      >
                        保存
                      </button>
                    </div>
                  )}

                  {importOpen && (
                    <div className="tp-import-box">
                      <textarea
                        rows={3}
                        placeholder='粘贴配色 JSON（如 {"baseId":"obsidian",...}）'
                        value={importDraft}
                        onChange={(e) => setImportDraft(e.target.value)}
                      />
                      <button
                        type="button"
                        className="tp-form-submit"
                        onClick={handleApplyImportJson}
                      >
                        解析并应用
                      </button>
                    </div>
                  )}

                  {savedPresets.length > 0 && (
                    <div className="tp-saved-list">
                      {savedPresets.map((item) => {
                        const sv = resolveThemeTokens(item.config).cssVars;
                        const active = samePalette(item.config, palette);
                        return (
                          <div
                            key={item.id}
                            className={`tp-saved-chip${active ? ' is-selected' : ''}`}
                          >
                            <button
                              type="button"
                              className="tp-saved-apply"
                              onMouseEnter={() => setPreviewConfig(item.config)}
                              onMouseLeave={() => setPreviewConfig(null)}
                              onClick={() => commitConfig(item.config)}
                            >
                              <i
                                style={{
                                  background: sv['--ui-surface-canvas'],
                                  borderColor: sv['--ui-accent-ink'],
                                }}
                              />
                              <span>{item.name}</span>
                            </button>
                            <button
                              type="button"
                              className="tp-saved-del"
                              title={`删除「${item.name}」`}
                              aria-label={`删除 ${item.name}`}
                              onClick={() => {
                                setSavedPresets(deleteUserThemePreset(item.id));
                                notify(`已删除「${item.name}」`);
                              }}
                            >
                              <StudioIcon name="trash" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              </>
            )}

            {tab === 'components' && (
              <div className="tp-controls-stack">
                <ComponentControls
                  current={committedTokens}
                  onChange={handlePatchCommit}
                  onPreview={handlePatchPreview}
                  onScene={setScene}
                  notify={notify}
                />
              </div>
            )}

            {tab === 'visual' && (
              <div className="tp-controls-stack">
                <VisualControls
                  current={committedTokens}
                  onChange={handlePatchCommit}
                  onPreview={handlePatchPreview}
                  onScene={setScene}
                  notify={notify}
                  onSaveFontBookmarks={onSaveFontBookmarks}
                  onOpenExternalUrl={onOpenExternalUrl}
                />
              </div>
            )}
          </div>

          {/* Calm Single-Line Contrast Readout */}
          <PaletteReadout
            tokens={displayTokens}
            preview={Boolean(previewConfig)}
            statusMessage={statusFeedback}
            onFix={handleAutoFix}
          />
        </div>
      )}
    </div>
  );
}
