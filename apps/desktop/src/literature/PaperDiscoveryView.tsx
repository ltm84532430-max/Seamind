import { useId, useRef } from 'react';
import type { FormEvent } from 'react';
import type { LiteratureSearchResult } from './types';
import './paper-discovery.css';

export type PaperDiscoverySearch =
  | { status: 'idle' }
  | { status: 'searching' | 'complete'; query: string }
  | { status: 'error'; query: string; message: string };

export type PaperDiscoveryOperation = 'search' | 'batch' | number;

const examples = [
  {
    label: '长上下文模型',
    query: '长上下文语言模型的外推方法、位置编码与评估基准，有哪些代表性论文？',
  },
  {
    label: '多模态扩散',
    query: '跨模态条件控制在图像与视频扩散模型中的代表性论文',
  },
  {
    label: '代码 Agent',
    query:
      '代码 Agent 在仓库级问题修复中的方法与基准，优先检索 SWE-bench 相关论文',
  },
  {
    label: '时序 Transformer',
    query: 'Transformer 用于长序列时间序列预测的代表性方法与对比评估',
  },
];

export function isPaperDiscoveryQueryTooLong(query: string): boolean {
  // The Tauri command measures the trimmed UTF-8 string.
  return new TextEncoder().encode(query.trim()).length > 1000;
}

function ResultRow({
  result,
  selected,
  disabled,
  busy,
  onSelect,
  onOpen,
  onAdd,
}: {
  result: LiteratureSearchResult;
  selected: boolean;
  disabled: boolean;
  busy: boolean;
  onSelect(): void;
  onOpen(): void;
  onAdd(read: boolean): void;
}) {
  const { paper } = result;
  const inLibrary = Boolean(result.existingPaperId);
  const authors = paper.authors.slice(0, 3).join(', ');
  const metadata = [
    authors ? authors + (paper.authors.length > 3 ? ' 等' : '') : null,
    paper.year,
    paper.venue,
    result.source,
    result.pdfUrl ? '有 PDF' : null,
    inLibrary ? '已入库' : null,
  ].filter(Boolean);

  return (
    <li className={`lit-discovery-result${selected ? ' is-selected' : ''}`}>
      {inLibrary ? (
        <span className="lit-discovery-select-slot" />
      ) : (
        <input
          type="checkbox"
          className="lit-discovery-select-slot"
          checked={selected}
          disabled={disabled}
          onChange={onSelect}
          aria-label={`选择论文 ${paper.title}`}
        />
      )}
      <div className="lit-discovery-result-content">
        <h3>{paper.title}</h3>
        <p className="lit-discovery-meta">{metadata.join(' · ')}</p>
        {(result.aiRecommendation || paper.abstractText) && (
          <details className="lit-discovery-result-details">
            <summary>
              {paper.abstractText && result.aiRecommendation
                ? '摘要与推荐理由'
                : paper.abstractText
                  ? '查看摘要'
                  : '查看推荐理由'}
            </summary>
            {result.aiRecommendation && (
              <div>
                <h4>AI 推荐理由</h4>
                <p>{result.aiRecommendation}</p>
              </div>
            )}
            {paper.abstractText && (
              <div>
                <h4>摘要</h4>
                <p>{paper.abstractText}</p>
              </div>
            )}
          </details>
        )}
        <div className="lit-discovery-result-actions">
          {inLibrary ? (
            <button
              type="button"
              className="lit-discovery-text-action"
              disabled={disabled}
              onClick={onOpen}
            >
              {busy ? '正在打开…' : '在文献库查看'}
            </button>
          ) : (
            <>
              <button
                type="button"
                className="lit-discovery-text-action"
                disabled={disabled}
                onClick={() => onAdd(false)}
              >
                {busy ? '正在添加…' : '加入文献库'}
              </button>
              {(result.pdfUrl || result.source === 'arXiv') && (
                <button
                  type="button"
                  className="lit-discovery-text-action"
                  disabled={disabled}
                  onClick={() => onAdd(true)}
                >
                  加入后阅读
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </li>
  );
}

export default function PaperDiscoveryView({
  draft,
  search,
  results,
  selected,
  operation,
  importError,
  onDraftChange,
  onSearch,
  onClear,
  onBack,
  onToggle,
  onToggleAll,
  onImportSelected,
  onOpen,
  onAdd,
}: {
  draft: string;
  search: PaperDiscoverySearch;
  results: LiteratureSearchResult[];
  selected: ReadonlySet<number>;
  operation: PaperDiscoveryOperation | null;
  importError: string | null;
  onDraftChange(value: string): void;
  onSearch(value: string): void;
  onClear(): void;
  onBack(): void;
  onToggle(index: number): void;
  onToggleAll(): void;
  onImportSelected(): void;
  onOpen(index: number): void;
  onAdd(index: number, read: boolean): void;
}) {
  const id = useId();
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const busy = operation !== null;
  const tooLong = isPaperDiscoveryQueryTooLong(draft);
  const searching = search.status === 'searching';
  const ready = search.status === 'complete' && results.length > 0;
  const availableCount = results.filter(
    (result) => !result.existingPaperId,
  ).length;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSearch(draft);
  };

  return (
    <main className="lit-main lit-discovery" aria-labelledby={id + '-title'}>
      <header className="lit-discovery-head">
        <h1 id={id + '-title'}>AI 论文探索</h1>
        <button type="button" className="lit-btn" onClick={onBack}>
          返回文献库
        </button>
      </header>

      <div className="lit-discovery-scroll">
        <div className="lit-discovery-content">
          <form className="lit-discovery-form" onSubmit={submit}>
            <label htmlFor={id + '-query'}>研究主题或关键词</label>
            <textarea
              id={id + '-query'}
              ref={inputRef}
              value={draft}
              placeholder="例如：长上下文语言模型的外推方法与评估基准"
              rows={3}
              autoFocus
              onChange={(event) => onDraftChange(event.target.value)}
              aria-invalid={tooLong || undefined}
              aria-describedby={tooLong ? id + '-length' : id + '-shortcut'}
              onKeyDown={(event) => {
                if (
                  event.key === 'Enter' &&
                  !event.shiftKey &&
                  !event.nativeEvent.isComposing
                ) {
                  event.preventDefault();
                  if (!tooLong && !busy) onSearch(draft);
                }
              }}
            />
            {tooLong && (
              <p id={id + '-length'} className="lit-discovery-error">
                描述过长，请缩短后再检索。
              </p>
            )}
            <div className="lit-discovery-form-actions">
              <span id={id + '-shortcut'}>Enter 检索 · Shift+Enter 换行</span>
              <button
                type="submit"
                className="lit-btn lit-discovery-primary"
                disabled={!draft.trim() || tooLong || busy}
              >
                {searching ? '检索中…' : '检索论文'}
              </button>
            </div>
            <div
              className="lit-discovery-examples"
              role="group"
              aria-label="示例课题"
            >
              <span>示例课题</span>
              {examples.map((example) => (
                <button
                  type="button"
                  className="lit-discovery-text-action"
                  key={example.label}
                  onClick={() => {
                    onDraftChange(example.query);
                    inputRef.current?.focus();
                  }}
                >
                  {example.label}
                </button>
              ))}
            </div>
          </form>

          {search.status === 'searching' && (
            <p className="lit-discovery-feedback" role="status">
              正在检索「{search.query}」…
            </p>
          )}
          {search.status === 'error' && (
            <section
              className="lit-discovery-feedback lit-discovery-error"
              aria-label="检索失败"
            >
              <p role="alert">检索失败。可重试上次查询，或修改主题重新检索。</p>
              <details>
                <summary>错误详情</summary>
                <p>{search.message}</p>
              </details>
              <button
                type="button"
                className="lit-btn"
                disabled={busy}
                onClick={() => onSearch(search.query)}
              >
                重试上次检索
              </button>
            </section>
          )}
          {search.status === 'complete' && results.length === 0 && (
            <div className="lit-discovery-feedback" role="status">
              <p>「{search.query}」这次没有返回论文。</p>
              <button
                type="button"
                className="lit-discovery-text-action"
                onClick={() => inputRef.current?.focus()}
              >
                修改检索词
              </button>
            </div>
          )}

          {ready && (
            <section className="lit-discovery-results" aria-label="检索结果">
              <header className="lit-discovery-results-head">
                <div>
                  <h2 aria-live="polite">{results.length} 篇论文</h2>
                  <p className="lit-discovery-submitted">{search.query}</p>
                </div>
                <button
                  type="button"
                  className="lit-discovery-text-action"
                  disabled={busy}
                  onClick={() => {
                    onClear();
                    inputRef.current?.focus();
                  }}
                >
                  清空结果
                </button>
              </header>
              {availableCount > 0 && (
                <div className="lit-discovery-batch">
                  <button
                    type="button"
                    className="lit-discovery-text-action"
                    disabled={busy}
                    onClick={onToggleAll}
                  >
                    {selected.size === availableCount
                      ? '取消全选'
                      : '全选未入库'}
                  </button>
                  <span className="lit-discovery-selected" aria-live="polite">
                    已选 {selected.size} 篇
                  </span>
                  <button
                    type="button"
                    className="lit-btn"
                    disabled={busy || selected.size === 0}
                    onClick={onImportSelected}
                  >
                    {operation === 'batch' ? '正在加入…' : '加入选中'}
                  </button>
                </div>
              )}
              {importError && (
                <p
                  className="lit-discovery-feedback lit-discovery-error"
                  role="alert"
                >
                  {importError}
                </p>
              )}
              <ul className="lit-discovery-list">
                {results.map((result, index) => (
                  <ResultRow
                    key={`${result.paper.doi ?? result.paper.arxivId ?? result.paper.title}-${index}`}
                    result={result}
                    selected={selected.has(index)}
                    busy={operation === index}
                    disabled={busy}
                    onSelect={() => onToggle(index)}
                    onOpen={() => onOpen(index)}
                    onAdd={(read) => onAdd(index, read)}
                  />
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>
    </main>
  );
}
