import { memo, useEffect, useMemo, useState } from 'react';
import {
  CODELAB_FONT_OPTIONS,
  patchCodeLabAppearance,
  resetCodeLabAppearance,
  useCodeLabAppearance,
  VSCODE_PRESET_PALETTES,
  type CodeLabFontFamilyId,
  type CodeLabThemePresetId,
} from './codelab-appearance';

export interface CodeLabAppearancePanelProps {
  context?: 'codelab' | 'ide';
  onNotify?: (message: string) => void;
}

type ThemeToneFilter = 'all' | 'light' | 'dark';

interface ThemeSwatchCardItem {
  id: CodeLabThemePresetId;
  label: string;
  fullLabel: string;
  bg: string;
  border: string;
  dots: [string, string, string];
  tone: 'system' | 'light' | 'dark';
}

const THEME_SWATCH_CARDS: ReadonlyArray<ThemeSwatchCardItem> = [
  {
    id: 'system',
    label: '跟随系统',
    fullLabel: '跟随系统',
    bg: 'linear-gradient(135deg, #f8fafc 50%, #1e242b 50%)',
    border: 'var(--term-border-strong)',
    dots: ['#2c6e58', '#1f4f8a', '#7c4d25'],
    tone: 'system',
  },
  ...VSCODE_PRESET_PALETTES.map((p) => ({
    id: p.id,
    label: p.shortLabel,
    fullLabel: p.label,
    bg: p.bg,
    border: p.border,
    dots: [p.tokKw, p.tokStr, p.tokFn] as [string, string, string],
    tone: (p.isDark ? 'dark' : 'light') as 'dark' | 'light',
  })),
];

const LIGHT_THEME_COUNT = THEME_SWATCH_CARDS.filter(
  (c) => c.tone === 'light',
).length;
const DARK_THEME_COUNT = THEME_SWATCH_CARDS.filter(
  (c) => c.tone === 'dark',
).length;

export const CodeLabAppearancePanel = memo(function CodeLabAppearancePanel({
  context = 'codelab',
  onNotify,
}: CodeLabAppearancePanelProps) {
  const fontSelectId = `${context}-font-select`;
  const themeDrawerId = `${context}-theme-drawer`;
  const appearance = useCodeLabAppearance();
  const [themeOpen, setThemeOpen] = useState(false);
  const [themeFilter, setThemeFilter] = useState<ThemeToneFilter>('all');
  const [cssDraft, setCssDraft] = useState(appearance.customCss);
  const [cssOpen, setCssOpen] = useState(Boolean(appearance.customCss.trim()));

  const activeThemeCard = useMemo(
    () =>
      THEME_SWATCH_CARDS.find((card) => card.id === appearance.themePreset) ??
      THEME_SWATCH_CARDS[0],
    [appearance.themePreset],
  );

  const visibleThemeCards = useMemo(() => {
    if (themeFilter === 'all') return THEME_SWATCH_CARDS;
    return THEME_SWATCH_CARDS.filter(
      (card) => card.tone === 'system' || card.tone === themeFilter,
    );
  }, [themeFilter]);

  useEffect(() => {
    setCssDraft(appearance.customCss);
  }, [appearance.customCss]);

  const stepFontSize = (delta: number) => {
    patchCodeLabAppearance({ fontSize: appearance.fontSize + delta });
  };

  const handleApplyCustomCss = () => {
    patchCodeLabAppearance({ customCss: cssDraft });
    onNotify?.('已应用编辑器自定义 CSS');
  };

  const handleReset = () => {
    resetCodeLabAppearance();
    setCssDraft('');
    onNotify?.('已恢复编辑器默认样式');
  };

  return (
    <div className="editor-style-panel">
      {/* 1. Collapsible VS Code Theme Presets Trigger & Drawer */}
      <section className="editor-style-section">
        <div className="editor-style-section-head">
          <span>代码主题</span>
          <span className="editor-style-hint">
            {THEME_SWATCH_CARDS.length} 套预设
          </span>
        </div>

        <button
          type="button"
          className={`editor-theme-trigger${themeOpen ? ' is-open' : ''}`}
          aria-expanded={themeOpen}
          aria-controls={themeDrawerId}
          onClick={() => setThemeOpen((open) => !open)}
          title={
            themeOpen
              ? '收起代码主题预设列表'
              : `当前主题：${activeThemeCard.fullLabel}（点击展开切换）`
          }
        >
          <span
            className="editor-theme-mini-swatch"
            style={{
              background: activeThemeCard.bg,
              borderColor: activeThemeCard.border,
            }}
            aria-hidden="true"
          >
            <span
              className="editor-theme-mini-dot"
              style={{ background: activeThemeCard.dots[0] }}
            />
            <span
              className="editor-theme-mini-dot"
              style={{ background: activeThemeCard.dots[1] }}
            />
            <span
              className="editor-theme-mini-dot"
              style={{ background: activeThemeCard.dots[2] }}
            />
          </span>
          <span className="editor-theme-trigger-name">
            {activeThemeCard.fullLabel}
          </span>
          <span className="editor-theme-trigger-tone">
            {activeThemeCard.tone === 'system'
              ? '自动'
              : activeThemeCard.tone === 'dark'
                ? '深色'
                : '浅色'}
          </span>
          <svg
            className="editor-theme-trigger-chevron"
            width="12"
            height="12"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M4.25 6.25 8 10l3.75-3.75" />
          </svg>
        </button>

        {themeOpen && (
          <div
            id={themeDrawerId}
            className="editor-theme-drawer"
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation();
                setThemeOpen(false);
              }
            }}
          >
            <div
              className="editor-theme-filter-bar"
              role="tablist"
              aria-label="按明暗筛选代码主题"
            >
              {(
                [
                  ['all', `全部 ${THEME_SWATCH_CARDS.length}`],
                  ['light', `浅色 ${LIGHT_THEME_COUNT}`],
                  ['dark', `深色 ${DARK_THEME_COUNT}`],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={themeFilter === key}
                  className={`editor-theme-filter-btn${themeFilter === key ? ' is-active' : ''}`}
                  onClick={() => setThemeFilter(key)}
                >
                  {label}
                </button>
              ))}
            </div>

            <div
              className="editor-theme-grid"
              role="radiogroup"
              aria-label="选择代码编辑区主题"
            >
              {visibleThemeCards.map((card) => {
                const active = appearance.themePreset === card.id;
                return (
                  <button
                    key={card.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={`editor-theme-card${active ? ' is-active' : ''}`}
                    onClick={() =>
                      patchCodeLabAppearance({ themePreset: card.id })
                    }
                    title={`切换到 ${card.fullLabel} 主题`}
                  >
                    <span
                      className="editor-theme-swatch"
                      style={{
                        background: card.bg,
                        borderColor: card.border,
                      }}
                      aria-hidden="true"
                    >
                      <span
                        className="editor-theme-dot"
                        style={{ background: card.dots[0] }}
                      />
                      <span
                        className="editor-theme-dot"
                        style={{ background: card.dots[1] }}
                      />
                      <span
                        className="editor-theme-dot"
                        style={{ background: card.dots[2] }}
                      />
                    </span>
                    <span className="editor-theme-name">{card.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {/* 2. Typography Controls */}
      <section className="editor-style-section">
        <div className="editor-style-section-head">
          <span>字体与排版</span>
        </div>

        <div className="editor-style-row">
          <span className="editor-style-label">代码字号</span>
          <div className="editor-style-stepper">
            <button
              type="button"
              onClick={() => stepFontSize(-0.5)}
              disabled={appearance.fontSize <= 11}
              aria-label="减小代码字号"
            >
              −
            </button>
            <span className="editor-style-value">
              {appearance.fontSize.toFixed(1)}px
            </span>
            <button
              type="button"
              onClick={() => stepFontSize(0.5)}
              disabled={appearance.fontSize >= 20}
              aria-label="增大代码字号"
            >
              +
            </button>
          </div>
        </div>
        <input
          type="range"
          className="editor-style-slider"
          min={11}
          max={20}
          step={0.5}
          value={appearance.fontSize}
          aria-label="代码字号滑块"
          onChange={(e) =>
            patchCodeLabAppearance({ fontSize: Number(e.target.value) })
          }
        />

        <div className="editor-style-row">
          <span className="editor-style-label">代码行高</span>
          <span className="editor-style-value">
            {appearance.lineHeight.toFixed(2)}
          </span>
        </div>
        <input
          type="range"
          className="editor-style-slider"
          min={1.3}
          max={2.0}
          step={0.05}
          value={appearance.lineHeight}
          aria-label="代码行高滑块"
          onChange={(e) =>
            patchCodeLabAppearance({ lineHeight: Number(e.target.value) })
          }
        />

        <div className="editor-style-row">
          <label className="editor-style-label" htmlFor={fontSelectId}>
            等宽字体
          </label>
          <select
            id={fontSelectId}
            className="editor-style-select"
            value={appearance.fontFamily}
            onChange={(e) =>
              patchCodeLabAppearance({
                fontFamily: e.target.value as CodeLabFontFamilyId,
              })
            }
          >
            {CODELAB_FONT_OPTIONS.map((font) => (
              <option key={font.id} value={font.id}>
                {font.label}
              </option>
            ))}
          </select>
        </div>

        <div className="editor-style-row">
          <span className="editor-style-label">Tab 缩进</span>
          <div className="editor-style-seg">
            <button
              type="button"
              className={appearance.tabSize === 2 ? 'is-active' : ''}
              onClick={() => patchCodeLabAppearance({ tabSize: 2 })}
            >
              2 空格
            </button>
            <button
              type="button"
              className={appearance.tabSize === 4 ? 'is-active' : ''}
              onClick={() => patchCodeLabAppearance({ tabSize: 4 })}
            >
              4 空格
            </button>
          </div>
        </div>
      </section>

      {/* 3. Editor Behavior & Surface Toggles */}
      <section className="editor-style-section">
        <div className="editor-style-section-head">
          <span>编辑区显示</span>
        </div>

        <label className="editor-style-toggle-row">
          <span>显示代码行号</span>
          <input
            type="checkbox"
            checked={appearance.showLineNumbers}
            onChange={(e) =>
              patchCodeLabAppearance({ showLineNumbers: e.target.checked })
            }
          />
        </label>

        <label className="editor-style-toggle-row">
          <span>长行自动换行</span>
          <input
            type="checkbox"
            checked={appearance.wordWrap}
            onChange={(e) =>
              patchCodeLabAppearance({ wordWrap: e.target.checked })
            }
          />
        </label>

        <label className="editor-style-toggle-row">
          <span>圆角代码卡片</span>
          <input
            type="checkbox"
            checked={appearance.cellRadius === 'soft'}
            onChange={(e) =>
              patchCodeLabAppearance({
                cellRadius: e.target.checked ? 'soft' : 'sharp',
              })
            }
          />
        </label>
      </section>

      {/* 4. Optional Custom CSS Override */}
      <section className="editor-style-section">
        <button
          type="button"
          className="editor-style-collapse-btn"
          aria-expanded={cssOpen}
          onClick={() => setCssOpen((v) => !v)}
        >
          <span>自定义 CSS（高级）</span>
          <span className="editor-style-hint">{cssOpen ? '收起' : '展开'}</span>
        </button>

        {cssOpen && (
          <div className="editor-style-css-box">
            <textarea
              className="editor-style-css-input"
              rows={5}
              spellCheck={false}
              value={cssDraft}
              onChange={(e) => setCssDraft(e.target.value)}
              placeholder={
                context === 'ide'
                  ? '.ide-workspace .cm-editor {\n  /* 例如自定义字距或边距 */\n}'
                  : '.codelab-cell {\n  /* 例如自定义字距或边距 */\n}'
              }
              aria-label="编辑器自定义 CSS"
            />
            <div className="editor-style-css-actions">
              <button
                type="button"
                className="terminal-rail-mini-btn is-accent"
                onClick={handleApplyCustomCss}
              >
                应用 CSS
              </button>
              {cssDraft.trim() && (
                <button
                  type="button"
                  className="terminal-rail-mini-btn"
                  onClick={() => {
                    setCssDraft('');
                    patchCodeLabAppearance({ customCss: '' });
                  }}
                >
                  清空
                </button>
              )}
            </div>
          </div>
        )}
      </section>

      <div className="editor-style-footer">
        <button
          type="button"
          className="editor-style-reset-btn"
          onClick={handleReset}
        >
          恢复默认样式
        </button>
      </div>
    </div>
  );
});
