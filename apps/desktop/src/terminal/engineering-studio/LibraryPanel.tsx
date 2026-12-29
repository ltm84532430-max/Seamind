import { useMemo, useState } from 'react';
import { categories, languageMatrix, topics, type Topic } from './knowledge';
import { isCodeLanguage, languages, type CodeLanguage } from './model';
import {
  crossLanguageIdioms,
  names,
  shortNames,
  templatesFor,
  type CodeTemplate,
} from './templates';
import { Handle, type Item, type StartDrag } from './drag';
import {
  CategoryIcon,
  IconChevron,
  IconPlus,
  IconSearch,
  IconSpark,
  IconStar,
  IconTable,
  SectionIcon,
} from './icons';
import { resolveStudioNodeIcon, StudioNodeIcon } from './node-icons';

export function LibraryPanel({
  current,
  start,
  add,
  ask,
  configure,
  favorites,
  favorite,
}: {
  current: string;
  start: StartDrag;
  add: (item: Item) => void;
  ask: (item: Item) => void;
  configure: (t: CodeTemplate) => void;
  favorites: string[];
  favorite: (key: string) => void;
}) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState(false);
  const [pick, setPick] = useState<CodeLanguage | ''>('');
  const [showMatrix, setShowMatrix] = useState(false);
  const [deepOnly, setDeepOnly] = useState(false);

  const detected: CodeLanguage = isCodeLanguage(current) ? current : 'python';
  const language: CodeLanguage = pick || detected;
  const q = search.trim().toLowerCase();

  const list = useMemo(() => templatesFor(language), [language]);
  const allTemplatesById = useMemo(() => {
    const map = new Map<string, CodeTemplate>();
    for (const l of languages) {
      for (const t of templatesFor(l)) {
        map.set(t.id, t);
      }
    }
    return map;
  }, []);

  const matches = (id: string, text: string) =>
    (!filter || favorites.includes(id)) && text.toLowerCase().includes(q);

  function star(id: string) {
    const on = favorites.includes(id);
    return (
      <button
        type="button"
        onClick={() => favorite(id)}
        title={on ? '取消收藏' : '收藏'}
        aria-pressed={on}
        className={'es-icon-btn es-row-action' + (on ? ' is-pinned' : '')}
      >
        <IconStar size={13} filled={on} />
      </button>
    );
  }

  function row(
    title: string,
    id: string,
    item: { template: CodeTemplate } | { topic: Topic },
  ) {
    const subtitle = 'template' in item ? item.template.hint : undefined;
    return (
      <div className="es-line es-row" key={id}>
        <Handle item={item} title={title} start={start} />
        <button
          type="button"
          className="es-grow es-item-btn"
          title={subtitle ? `${title} — ${subtitle}` : title}
          onClick={() =>
            'template' in item ? configure(item.template) : add(item)
          }
        >
          {'template' in item ? (
            <StudioNodeIcon
              iconId={
                resolveStudioNodeIcon({
                  title: item.template.title,
                  group: item.template.section,
                  templates: [item.template.id],
                }).id
              }
              size={13}
            />
          ) : (
            <StudioNodeIcon
              iconId={
                resolveStudioNodeIcon({
                  title: item.topic.title,
                  group: item.topic.group,
                  note: item.topic.use,
                }).id
              }
              size={13}
            />
          )}
          <span className="es-grow">{title}</span>
          {'template' in item && item.template.classBuilder && (
            <span className="es-mono-badge">构造器</span>
          )}
        </button>
        {star(id)}
        <button
          type="button"
          className="es-icon-btn es-row-action"
          onClick={() => ask(item)}
          title="发送到 Agent 讨论上下文"
        >
          <IconSpark size={13} />
        </button>
        <button
          type="button"
          className="es-icon-btn es-row-action"
          title="添加到工程方案"
          onClick={() => add(item)}
        >
          <IconPlus size={13} />
        </button>
      </div>
    );
  }

  const visible = list.filter((t) =>
    matches(t.id, [t.title, t.hint, t.section, names[t.language]].join(' ')),
  );
  const info = topics.filter((t) =>
    matches(
      'topic/' + t.title,
      [
        t.title,
        t.group,
        t.use,
        t.cost,
        t.principle ?? '',
        ...(t.pros ?? []),
        ...(t.deps ?? []),
      ].join(' '),
    ),
  );

  const matrixRows = languageMatrix.filter((rowItem) => {
    if (deepOnly && rowItem.tier !== 'deep') return false;
    if (!q) return true;
    return [
      rowItem.name,
      rowItem.typing,
      rowItem.runtime,
      rowItem.concurrency,
      rowItem.ecosystem,
      rowItem.deploy,
    ]
      .join(' ')
      .toLowerCase()
      .includes(q);
  });

  return (
    <div className="es-stack">
      <div className="es-line es-search-bar">
        <div className="es-search-wrap es-grow">
          <IconSearch size={13} className="es-search-icon" />
          <input
            type="search"
            aria-label="查找组件"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="查找写法、设计模式、技术或语言…"
          />
        </div>
        <button
          type="button"
          aria-pressed={filter}
          onClick={() => setFilter(!filter)}
          className={'es-chip-btn' + (filter ? ' is-on' : '')}
        >
          <IconStar size={12} filled={filter} />
          收藏
        </button>
      </div>

      <div className="es-line es-sec-head">
        <strong className="es-grow">源码模板 · {names[language]}</strong>
        <button
          type="button"
          className={'es-chip-btn' + (showMatrix ? ' is-on' : '')}
          onClick={() => setShowMatrix((v) => !v)}
        >
          <IconTable size={12} />
          23 语言对比
        </button>
      </div>

      <div
        className="es-pill-group es-lang-pills"
        role="group"
        aria-label="模板语言"
      >
        <button
          type="button"
          className={'es-pill' + (pick === '' ? ' is-on' : '')}
          title={`随当前编辑器语言自动切换（当前：${names[detected]}）`}
          onClick={() => setPick('')}
        >
          <StudioNodeIcon iconId={detected} size={12} />
          自动·{shortNames[detected]}
        </button>
        {languages.map((l) => (
          <button
            key={l}
            type="button"
            className={'es-pill' + (pick === l ? ' is-on' : '')}
            title={names[l]}
            onClick={() => setPick(l)}
          >
            <StudioNodeIcon iconId={l} size={12} />
            {shortNames[l]}
          </button>
        ))}
      </div>

      <div className="es-idiom-strip" aria-label="当前语言对应工程写法">
        {crossLanguageIdioms.map((idiom) => {
          const text = idiom.byLang[language];
          if (!text) return null;
          return (
            <div key={idiom.concept} className="es-idiom-chip">
              <span>{idiom.concept}</span>
              <code>{text}</code>
            </div>
          );
        })}
      </div>

      {showMatrix && (
        <section className="es-matrix-box" aria-label="23 语言选型对比矩阵">
          <div className="es-line">
            <strong className="es-grow">
              语言选型矩阵（{matrixRows.length} / {languageMatrix.length}）
            </strong>
            <button
              type="button"
              className={'es-pill' + (deepOnly ? ' is-on' : '')}
              onClick={() => setDeepOnly((v) => !v)}
            >
              仅深度支持 (
              {languageMatrix.filter((l) => l.tier === 'deep').length})
            </button>
          </div>
          <div className="es-matrix-list">
            {matrixRows.map((lang) => (
              <div
                key={lang.name}
                className={
                  'es-matrix-card' +
                  (lang.codeLang === language ? ' is-active' : '')
                }
              >
                <div className="es-line">
                  <StudioNodeIcon
                    iconId={
                      lang.codeLang ??
                      resolveStudioNodeIcon({ title: lang.name }).id
                    }
                    size={13}
                  />
                  <strong>{lang.name}</strong>
                  <span
                    className={
                      'es-tag' + (lang.tier === 'deep' ? ' is-accent' : '')
                    }
                  >
                    {lang.tier === 'deep' ? '深度模板' : '选型参考'}
                  </span>
                  <span className="es-grow" />
                  {lang.codeLang && (
                    <button
                      type="button"
                      className="es-link-btn"
                      onClick={() => {
                        setPick(lang.codeLang!);
                        setShowMatrix(false);
                      }}
                    >
                      切到模板
                    </button>
                  )}
                </div>
                <div className="es-matrix-meta">
                  <span>类型：{lang.typing}</span>
                  <span>运行：{lang.runtime}</span>
                  <span>并发：{lang.concurrency}</span>
                  <span>性能：{lang.performance}</span>
                  <span>生态：{lang.ecosystem}</span>
                  <span>部署：{lang.deploy}</span>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      <small className="es-footnote">
        拖左侧手柄至源码定位插入，点击配置参数，点 ＋ 加入工程方案。
      </small>

      <div className="es-tree">
        {[...new Set(visible.map((t) => t.section))].map((section, idx) => {
          const sectionItems = visible.filter((t) => t.section === section);
          return (
            <details
              key={section + language + q + filter}
              open={idx < 3 || !!q || filter}
              className="es-section"
            >
              <summary>
                <span className="es-line">
                  <IconChevron size={13} className="es-caret" />
                  <SectionIcon name={section} size={13} />
                  <span className="es-grow">{section}</span>
                  <span className="es-count-pill">{sectionItems.length}</span>
                </span>
              </summary>
              <div className="es-section-body">
                {sectionItems.map((t) => row(t.title, t.id, { template: t }))}
              </div>
            </details>
          );
        })}
      </div>

      <div className="es-line es-label">
        <strong className="es-grow">软件工程知识体系</strong>
        <span className="es-count-pill">
          {categories.length} 类 · {info.length} 项
        </span>
      </div>

      <div className="es-tree">
        {categories.map((groupName, idx) => {
          const items = info.filter((t) => t.group === groupName);
          if (!items.length) return null;
          return (
            <details
              className="es-section"
              key={groupName + q + filter}
              open={!!q || filter}
            >
              <summary>
                <span className="es-line">
                  <IconChevron size={13} className="es-caret" />
                  <CategoryIcon name={groupName} size={13} />
                  <span className="es-cat-num">
                    {String(idx + 1).padStart(2, '0')}
                  </span>
                  <span className="es-grow">{groupName}</span>
                  <span className="es-count-pill">{items.length}</span>
                </span>
              </summary>
              <div className="es-section-body">
                {items.map((topic) => {
                  const linked = (topic.templateIds ?? [])
                    .map((tid) => allTemplatesById.get(tid))
                    .filter((t): t is CodeTemplate => Boolean(t));
                  return (
                    <details key={topic.title} className="es-topic">
                      <summary>
                        <span className="es-line">
                          <StudioNodeIcon
                            iconId={
                              resolveStudioNodeIcon({
                                title: topic.title,
                                group: topic.group,
                                note: topic.use,
                              }).id
                            }
                            size={13}
                          />
                          <span className="es-grow">{topic.title}</span>
                          {linked.length > 0 && (
                            <span className="es-mono-badge">模板</span>
                          )}
                        </span>
                      </summary>
                      <div className="es-stack es-topic-card">
                        {topic.principle && (
                          <div className="es-topic-block">
                            <span className="es-topic-label">核心原理</span>
                            <p>{topic.principle}</p>
                          </div>
                        )}
                        <div className="es-topic-block">
                          <span className="es-topic-label">适用条件</span>
                          <p>{topic.use}</p>
                        </div>
                        {(topic.pros?.length || topic.cons?.length) && (
                          <div className="es-procon">
                            {topic.pros?.map((p) => (
                              <span key={p} className="es-tag is-good">
                                + {p}
                              </span>
                            ))}
                            {topic.cons?.map((c) => (
                              <span key={c} className="es-tag is-warn">
                                − {c}
                              </span>
                            ))}
                          </div>
                        )}
                        {!!topic.deps?.length && (
                          <div className="es-line es-deps-row">
                            <span className="es-topic-label">常见生态</span>
                            {topic.deps.map((d) => (
                              <code key={d} className="es-inline-code">
                                {d}
                              </code>
                            ))}
                          </div>
                        )}
                        <small>取舍成本 · {topic.cost}</small>
                        <pre>{topic.example}</pre>
                        {linked.length > 0 && (
                          <div className="es-pill-group">
                            {linked.map((tpl) => (
                              <button
                                key={tpl.id}
                                type="button"
                                className="es-chip-btn"
                                onClick={() => configure(tpl)}
                              >
                                插入模板 · {names[tpl.language]} {tpl.title}
                              </button>
                            ))}
                          </div>
                        )}
                        {row(topic.title, 'topic/' + topic.title, { topic })}
                      </div>
                    </details>
                  );
                })}
              </div>
            </details>
          );
        })}
      </div>

      {!visible.length && !info.length && (
        <div className="es-empty-box">
          <p>没有匹配的模板或知识点，可清空搜索词或切换模板语言。</p>
        </div>
      )}
    </div>
  );
}
