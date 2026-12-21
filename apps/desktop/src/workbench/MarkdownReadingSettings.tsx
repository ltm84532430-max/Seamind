import {
  DEFAULT_DOC_READING_PREFS,
  DOC_FONT_PRESETS,
  MAX_BOOK_FONT_SIZE,
  MIN_BOOK_FONT_SIZE,
  type DocReadingPrefs,
} from './markdown-book-pagination';

const SELECTABLE_FONT_PRESETS = DOC_FONT_PRESETS.filter(
  (preset) => preset.id !== 'theme',
);

function ReadingChoices<Value extends string>({
  label,
  value,
  choices,
  onChange,
}: {
  label: string;
  value: Value;
  choices: ReadonlyArray<readonly [Value, string]>;
  onChange(value: Value): void;
}) {
  return (
    <div className="workbench-reading-row">
      <span className="workbench-reading-label">{label}</span>
      <div className="workbench-reading-pills" role="group" aria-label={label}>
        {choices.map(([id, text]) => (
          <button
            key={id}
            type="button"
            className={id === value ? 'is-active' : ''}
            aria-pressed={id === value}
            onClick={() => onChange(id)}
          >
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}

export function MarkdownReadingSettings({
  settings,
  onChange,
}: {
  settings: DocReadingPrefs;
  onChange(patch: Partial<DocReadingPrefs>): void;
}) {
  const paginated = settings.flow === 'paginated';
  const themeFontPreset = DOC_FONT_PRESETS[0];
  return (
    <div className="workbench-reading-settings">
      <ReadingChoices
        label="阅读方式"
        value={settings.flow}
        choices={[
          ['scroll', '滚动'],
          ['paginated', '翻页'],
        ]}
        onChange={(flow) => onChange({ flow })}
      />
      {paginated && (
        <ReadingChoices
          label="页式"
          value={settings.pageLayout}
          choices={[
            ['single', '单页'],
            ['spread', '双页'],
          ]}
          onChange={(pageLayout) => onChange({ pageLayout })}
        />
      )}
      <div className="workbench-reading-row">
        <span className="workbench-reading-label">字号</span>
        <div
          className="workbench-reading-stepper"
          title={`字号范围 ${MIN_BOOK_FONT_SIZE}px – ${MAX_BOOK_FONT_SIZE}px`}
        >
          <button
            type="button"
            aria-label="减小阅读字号"
            disabled={settings.fontSize <= MIN_BOOK_FONT_SIZE}
            onClick={() => onChange({ fontSize: settings.fontSize - 1 })}
          >
            −
          </button>
          <span>{settings.fontSize}px</span>
          <button
            type="button"
            aria-label="增大阅读字号"
            disabled={settings.fontSize >= MAX_BOOK_FONT_SIZE}
            onClick={() => onChange({ fontSize: settings.fontSize + 1 })}
          >
            +
          </button>
        </div>
      </div>
      <div className="workbench-reading-font-block">
        <div className="workbench-reading-row">
          <span className="workbench-reading-label">字体</span>
          <button
            type="button"
            className={`workbench-reading-font-reset${settings.fontFamily === 'theme' ? ' is-active' : ''}`}
            aria-pressed={settings.fontFamily === 'theme'}
            title={themeFontPreset.title}
            onClick={() => onChange({ fontFamily: 'theme' })}
          >
            {themeFontPreset.label}
          </button>
        </div>
        <div
          className="workbench-reading-font-grid"
          role="group"
          aria-label="阅读字体"
        >
          {SELECTABLE_FONT_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              className={settings.fontFamily === preset.id ? 'is-active' : ''}
              aria-pressed={settings.fontFamily === preset.id}
              title={preset.title}
              style={preset.stack ? { fontFamily: preset.stack } : undefined}
              onClick={() => onChange({ fontFamily: preset.id })}
            >
              {preset.label}
            </button>
          ))}
        </div>
      </div>
      <ReadingChoices
        label="行距"
        value={settings.lineHeight}
        choices={[
          ['compact', '紧凑'],
          ['standard', '标准'],
          ['relaxed', '宽松'],
        ]}
        onChange={(lineHeight) => onChange({ lineHeight })}
      />
      <ReadingChoices
        label="纸色"
        value={settings.paper}
        choices={[
          ['theme', '跟随主题'],
          ['cream', '米纸'],
          ['sepia', '羊皮纸'],
        ]}
        onChange={(paper) => onChange({ paper })}
      />
      {paginated && (
        <div className="workbench-reading-row">
          <span className="workbench-reading-label">滚轮翻页</span>
          <button
            type="button"
            aria-label="滚轮翻页"
            aria-pressed={settings.wheelTurn}
            className={`workbench-reading-toggle${settings.wheelTurn ? ' is-active' : ''}`}
            onClick={() => onChange({ wheelTurn: !settings.wheelTurn })}
          >
            {settings.wheelTurn ? '已开启' : '已关闭'}
          </button>
        </div>
      )}
      <div className="workbench-reading-foot">
        <button
          type="button"
          className="workbench-reading-reset"
          onClick={() =>
            onChange({ ...DEFAULT_DOC_READING_PREFS, flow: settings.flow })
          }
        >
          恢复默认排版
        </button>
      </div>
    </div>
  );
}
