import { useEffect, useRef, useState } from 'react';
import {
  ACCENT_PALETTES,
  BORDER_CONTRAST_OPTIONS,
  COLOR_FIELDS,
  READING_PAPER_OPTIONS,
  SURFACE_BASES,
  SURFACE_PAIRING_OPTIONS,
  VISUAL_STYLES,
  getSurfacePairing,
  normalizeHex,
  type ResolvedThemeTokens,
  type ThemePaletteConfig,
  type VisualStyle,
} from './theme-engine';
import { StudioIcon, type Scene } from './PalettePreview';

export interface FontSite {
  title: string;
  url: string;
}

type Change = Partial<ThemePaletteConfig>;
interface ControlsProps {
  current: ResolvedThemeTokens;
  onChange: (change: Change) => void;
  onPreview: (change: Change | null) => void;
  onScene: (scene: Scene) => void;
  notify: (message: string) => void;
  onSaveFontBookmarks?: (sites: readonly FontSite[]) => Promise<number>;
  onOpenExternalUrl?: (url: string) => Promise<void>;
}

function ColorInput({
  label,
  value,
  overridden,
  onCommit,
  onPreview,
  notify,
}: {
  label: string;
  value: string;
  overridden: boolean;
  onCommit: (color?: string) => void;
  onPreview: (color: string | null) => void;
  notify: ControlsProps['notify'];
}) {
  const picker = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const parse = (s: string) => normalizeHex('#' + s.trim().replace(/^#/, ''));
  // React maps onChange to each input event. The native change event ends a picker gesture.
  useEffect(() => {
    const input = picker.current;
    if (!input) return;
    const commit = () => onCommit(input.value);
    input.addEventListener('change', commit);
    return () => input.removeEventListener('change', commit);
  }, [onCommit]);

  return (
    <div className="tp-color-field">
      <span>{label}</span>
      <input
        type="color"
        aria-label={label + '选色器'}
        value={value}
        ref={picker}
        onInput={(event) => onPreview(event.currentTarget.value)}
        onBlur={() => onPreview(null)}
      />
      <input
        type="text"
        aria-label={label + ' HEX'}
        spellCheck={false}
        value={draft ?? value}
        maxLength={7}
        aria-invalid={draft !== null && !parse(draft)}
        onChange={(event) => {
          const text = event.target.value;
          setDraft(text);
          onPreview(parse(text) ?? null);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.stopPropagation();
            event.preventDefault();
            setDraft(null);
            onPreview(null);
          }
          if (event.key === 'Enter') event.currentTarget.blur();
        }}
        onBlur={() => {
          if (draft === null) return;
          const hex = parse(draft);
          if (hex) onCommit(hex);
          else {
            onPreview(null);
            notify('请输入 3 位或 6 位十六进制色值');
          }
          setDraft(null);
        }}
      />
      <button
        type="button"
        title={'恢复' + label + '默认颜色'}
        aria-label={'恢复' + label + '默认颜色'}
        disabled={!overridden}
        onClick={() => onCommit(undefined)}
      >
        <StudioIcon name="reset" />
      </button>
    </div>
  );
}

export function ComponentControls({
  current,
  onChange,
  onPreview,
  notify,
}: ControlsProps) {
  const { config: c, cssVars: vars } = current;
  const pairing = getSurfacePairing(c.surfacePairing);
  const [tint, setTint] = useState<number | null>(null);
  const strength = tint ?? c.componentTintStrength;
  return (
    <>
      <section>
        <h4>页面基底</h4>
        <div className="tp-options">
          {SURFACE_BASES.map((base) => (
            <button
              type="button"
              key={base.id}
              aria-pressed={
                c.baseId === base.id && !c.customBgHex && !c.customSurfaceHex
              }
              onClick={() =>
                onChange({
                  baseId: base.id,
                  customBgHex: undefined,
                  customSurfaceHex: undefined,
                })
              }
            >
              <i
                style={{
                  background: base.swatchBg,
                  borderRight: '6px solid ' + base.swatchSidebar,
                }}
              />
              {base.shortLabel}
            </button>
          ))}
        </div>
      </section>
      <section>
        <h4>强调色</h4>
        <div className="tp-options">
          {ACCENT_PALETTES.map((a) => (
            <button
              type="button"
              key={a.id}
              aria-pressed={c.accentId === a.id && !c.customAccentHex}
              onClick={() =>
                onChange({ accentId: a.id, customAccentHex: undefined })
              }
            >
              <i
                style={{
                  background:
                    current.colorScheme === 'dark'
                      ? a.darkAccent
                      : a.lightAccent,
                }}
              />
              {a.label}
            </button>
          ))}
        </div>
      </section>
      <section>
        <h4>
          组件层次 <small>{pairing.description}</small>
        </h4>
        <div className="tp-options">
          {SURFACE_PAIRING_OPTIONS.map((opt) => (
            <button
              type="button"
              key={opt.id}
              title={opt.description}
              aria-pressed={pairing.id === opt.id}
              onClick={() => onChange({ surfacePairing: opt.id })}
            >
              {opt.label}
            </button>
          ))}
        </div>
        {pairing.supportsTintStrength && (
          <label className="tp-strength">
            染色浓度
            <input
              type="range"
              min={0}
              max={24}
              step={1}
              value={strength}
              aria-label="组件染色浓度"
              onChange={(e) => {
                setTint(e.target.valueAsNumber);
                onPreview({ componentTintStrength: e.target.valueAsNumber });
              }}
              onPointerUp={(e) => {
                setTint(null);
                onChange({
                  componentTintStrength: e.currentTarget.valueAsNumber,
                });
              }}
              onPointerCancel={() => {
                setTint(null);
                onPreview(null);
              }}
              onKeyUp={() => {
                if (tint !== null) {
                  setTint(null);
                  onChange({ componentTintStrength: tint });
                }
              }}
              onBlur={() => {
                if (tint !== null) {
                  setTint(null);
                  onChange({ componentTintStrength: tint });
                }
              }}
            />
            <output>{strength}%</output>
          </label>
        )}
      </section>
      <section>
        <h4>边框清晰度</h4>
        <div className="tp-options">
          {BORDER_CONTRAST_OPTIONS.map((opt) => (
            <button
              type="button"
              key={opt.id}
              aria-pressed={c.borderContrast === opt.id}
              onClick={() => onChange({ borderContrast: opt.id })}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </section>
      <section>
        <h4>
          独立色值 <small>回车确认，Esc 取消</small>
          <button
            type="button"
            disabled={!COLOR_FIELDS.some(([key]) => c[key])}
            onClick={() =>
              onChange(
                Object.fromEntries(
                  COLOR_FIELDS.map(([key]) => [key, undefined]),
                ),
              )
            }
          >
            清除覆盖
          </button>
        </h4>
        <div className="tp-fields">
          {COLOR_FIELDS.map(([key, label, token]) => (
            <ColorInput
              key={key}
              label={label}
              value={c[key] ?? vars[token]}
              overridden={!!c[key]}
              notify={notify}
              onCommit={(color) => onChange({ [key]: color })}
              onPreview={(color) => onPreview(color ? { [key]: color } : null)}
            />
          ))}
        </div>
      </section>
    </>
  );
}

const FONT_SITES: readonly FontSite[] = [
  { title: 'Open Foundry', url: 'https://open-foundry.com/' },
  { title: 'Fontshare', url: 'https://www.fontshare.com/' },
  { title: 'Free Faces', url: 'https://www.freefaces.gallery/' },
  { title: 'Uncut', url: 'https://uncut.wtf/' },
];

function FontSites({
  notify,
  onSaveFontBookmarks,
  onOpenExternalUrl,
}: Pick<
  ControlsProps,
  'notify' | 'onSaveFontBookmarks' | 'onOpenExternalUrl'
>) {
  const [saving, setSaving] = useState(false);
  const save = async () => {
    if (!onSaveFontBookmarks) return;
    setSaving(true);
    try {
      const count = await onSaveFontBookmarks(FONT_SITES);
      notify(count ? '已添加 ' + count + ' 个字体书签' : '四个字体站均已收藏');
    } catch {
      notify('书签保存失败，请重试');
    } finally {
      setSaving(false);
    }
  };
  return (
    <section>
      <h4>
        字体库 <small>在浏览器中查看</small>
        {onSaveFontBookmarks && (
          <button type="button" onClick={() => void save()} disabled={saving}>
            <StudioIcon name="star" />
            加入书签
          </button>
        )}
      </h4>
      <div className="tp-fonts">
        {FONT_SITES.map((site) => (
          <a
            key={site.url}
            href={site.url}
            target="_blank"
            rel="noreferrer"
            onClick={(event) => {
              if (!onOpenExternalUrl) return;
              event.preventDefault();
              void onOpenExternalUrl(site.url).catch(() =>
                notify('无法打开 ' + site.title),
              );
            }}
          >
            {site.title} <StudioIcon name="link" />
          </a>
        ))}
      </div>
    </section>
  );
}

export function VisualControls({
  current,
  onChange,
  onScene,
  notify,
  onSaveFontBookmarks,
  onOpenExternalUrl,
}: ControlsProps) {
  const { config: c, colorScheme } = current;
  return (
    <>
      <section>
        <h4>
          图表与代码 <small>联动图表序列色与语法高亮</small>
        </h4>
        <div className="tp-styles">
          {(Object.keys(VISUAL_STYLES) as VisualStyle[]).map((id) => (
            <button
              type="button"
              key={id}
              aria-pressed={(c.visualStyle ?? 'standard') === id}
              onClick={() => {
                onChange({ visualStyle: id });
                onScene('图表');
              }}
            >
              {VISUAL_STYLES[id].label}
              <span>
                {VISUAL_STYLES[id][colorScheme].map((tone) => (
                  <i key={tone} style={{ background: tone }} />
                ))}
              </span>
            </button>
          ))}
        </div>
      </section>
      <section>
        <h4>
          阅读纸张 <small>独立于工作区背景</small>
        </h4>
        <div className="tp-options">
          {READING_PAPER_OPTIONS.map((opt) => (
            <button
              type="button"
              key={opt.id}
              aria-pressed={c.readingPaper === opt.id}
              onClick={() => {
                onChange({ readingPaper: opt.id });
                onScene('阅读');
              }}
            >
              <i
                style={{
                  background:
                    opt.id === 'theme'
                      ? current.cssVars['--ui-surface-reading']
                      : opt.swatch,
                }}
              />
              {opt.label}
            </button>
          ))}
        </div>
      </section>
      <FontSites
        notify={notify}
        onSaveFontBookmarks={onSaveFontBookmarks}
        onOpenExternalUrl={onOpenExternalUrl}
      />
    </>
  );
}
