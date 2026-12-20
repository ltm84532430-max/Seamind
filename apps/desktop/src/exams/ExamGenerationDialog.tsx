import { useEffect, useMemo, useRef, useState } from 'react';
import { epubApi, type ExamCodeRuntimeInfo } from '../ebook/epub-api';
import { getCodeLabLiveBridge } from '../terminal/codelab-live-bridge';
import type { ExamBook } from './exam-library';
import {
  openBookSource,
  representativePages,
  type BookSource,
  type Chapter,
} from './book-exam-source';
import {
  defaultExamMix,
  examMixTotal,
  makeExamBatches,
  type ExamMix,
} from './epub-exam-generation';
import {
  cloneReusableQuestion,
  collectReusableBookCodeQuestions,
  generateExam,
  type ExamDraft,
  type ReusableCodeQuestionEntry,
} from './exam-generator';
import {
  examCodeLanguageLabel,
  inferRecommendedCodeLanguage,
  type EpubExam,
  type EpubExamDifficulty,
  type ExamCodeLanguage,
} from './epub-exams';

interface Props {
  book: ExamBook;
  bookKey: string;
  provider: { baseUrl: string; model: string };
  onSaved: (exam: EpubExam) => void;
  close: () => void;
}

const mixLabels: Record<keyof ExamMix, string> = {
  objective: '客观题',
  comprehensive: '综合题',
  engineering: '工程应用题',
  cProgramming: '编程题',
};

const COUNT_OPTIONS = [5, 10, 15, 20, 30, 50] as const;

const DIFFICULTY_OPTIONS: ReadonlyArray<{
  value: EpubExamDifficulty;
  label: string;
}> = [
  { value: 'easy', label: '基础' },
  { value: 'medium', label: '中等' },
  { value: 'hard', label: '困难' },
];

function ChevronIcon({ open }: { open: boolean }) {
  return (
    <svg
      className={`exam-gen-chevron${open ? ' is-open' : ''}`}
      viewBox="0 0 16 16"
      width="13"
      height="13"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M6 3.5 10.5 8 6 12.5" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg
      viewBox="0 0 16 16"
      width="14"
      height="14"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M4 4l8 8M12 4l-8 8" />
    </svg>
  );
}

export function ExamGenerationDialog({
  book,
  bookKey,
  provider,
  onSaved,
  close,
}: Props) {
  const modal = useRef<HTMLDialogElement>(null);
  const operation = useRef<AbortController | null>(null);
  const [source, setSource] = useState<BookSource>();
  const [attempt, setAttempt] = useState(0);
  const [mode, setMode] = useState<'overview' | 'chapter' | 'pages'>(
    'overview',
  );
  const [chapter, setChapter] = useState(0);
  const [pages, setPages] = useState('');
  const [count, setCount] = useState(10);
  const [difficulty, setDifficulty] = useState<EpubExamDifficulty>('medium');
  const cBook = /\bC\b|C语言|C Primer/iu.test(book.title);
  const [mix, setMix] = useState(() => defaultExamMix(10, cBook));
  const [mixOpen, setMixOpen] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');
  const [draft, setDraft] = useState<ExamDraft | null>(null);
  const [unsaved, setUnsaved] = useState<EpubExam>();
  const [saving, setSaving] = useState(false);
  const [manual, setManual] = useState('');
  const [evidence, setEvidence] = useState('');
  const [runtimes, setRuntimes] = useState<ExamCodeRuntimeInfo[]>([]);
  const [codeLanguage, setCodeLanguage] = useState<ExamCodeLanguage>(() =>
    inferRecommendedCodeLanguage(book.title, ['python', 'c', 'cpp', 'r']),
  );
  const [reusablePool, setReusablePool] = useState<ReusableCodeQuestionEntry[]>(
    [],
  );
  const [reuseCodeEnabled, setReuseCodeEnabled] = useState(true);
  const busy = !!progress;
  const locked = busy || !!draft || !!unsaved;

  useEffect(() => {
    let active = true;
    const labEnv = getCodeLabLiveBridge()?.readNotebookEnvironment?.();
    void epubApi
      .detectExamCodeRuntimes({
        preferredPythonPath: labEnv?.python || null,
        preferredRPath: labEnv?.r || null,
      })
      .then((list) => {
        if (!active || !Array.isArray(list)) return;
        setRuntimes(list);
        const available = list
          .filter((item) => item.available)
          .map((item) => item.language);
        if (available.length > 0) {
          setCodeLanguage(inferRecommendedCodeLanguage(book.title, available));
        }
      })
      .catch(() => {
        // Ignore runtime probe error; fallback check runs on submit.
      });
    void collectReusableBookCodeQuestions(bookKey).then((entries) => {
      if (active) setReusablePool(entries);
    });
    return () => {
      active = false;
    };
  }, [book.title, bookKey]);

  useEffect(() => {
    const el = modal.current!;
    el.showModal();
    return () => {
      operation.current?.abort();
      el.close();
    };
  }, []);

  useEffect(() => {
    const load = new AbortController();
    setError('');
    void openBookSource(book, load.signal)
      .then((doc) => {
        if (!load.signal.aborted) setSource(doc);
      })
      .catch((e) => {
        if (!load.signal.aborted) setError(String(e));
      });
    return () => load.abort();
  }, [attempt, book]);

  const parseRange = (): Chapter | null => {
    if (!source || mode === 'overview') return null;
    if (mode === 'chapter') return source.chapters[chapter] ?? null;
    const match = pages.trim().match(/^(\d+)(?:\s*[-–—至]\s*(\d+))?$/);
    if (!match) return null;
    const start = Number(match[1]),
      end = Number(match[2] ?? match[1]);
    if (start < 1 || end < start || end > source.length) return null;
    return {
      start,
      end,
      href: '#page=' + start,
      label: '第 ' + start + (end === start ? '' : '–' + end) + ' 页',
    };
  };

  const range = parseRange();
  const invalid = mode !== 'overview' && !range;
  const planned =
    source && !invalid && book.kind === 'pdf'
      ? representativePages(
          range?.start ?? 1,
          range?.end ?? source.length,
          count,
          source.chapters,
        )
      : [];
  const totalMix = examMixTotal(mix);
  const mixMismatch = totalMix !== count;

  const selectedRuntime = useMemo(
    () => runtimes.find((item) => item.language === codeLanguage),
    [runtimes, codeLanguage],
  );

  const reusableMatches = useMemo(() => {
    if (!reusablePool.length) return [];
    const targetHref = range?.href ?? null;
    const sameLang = reusablePool.filter((e) => e.language === codeLanguage);
    const pool = sameLang.length ? sameLang : reusablePool;
    return [...pool].sort((a, b) => {
      const aHit = targetHref && a.sectionHref === targetHref ? 1 : 0;
      const bHit = targetHref && b.sectionHref === targetHref ? 1 : 0;
      return bHit - aHit;
    });
  }, [reusablePool, codeLanguage, range?.href]);

  const plannedReuseCount =
    mix.cProgramming > 0 && reuseCodeEnabled
      ? Math.min(mix.cProgramming, reusableMatches.length)
      : 0;

  const updateMixValue = (key: keyof ExamMix, nextValue: number) => {
    const clamped = Math.max(0, Math.min(count, Math.floor(nextValue || 0)));
    setMix((cur) => ({ ...cur, [key]: clamped }));
  };

  const cancel = () => {
    if (saving) return;
    operation.current?.abort();
    operation.current = null;
    setProgress('');
    setError('已停止生成，可继续或修改设置。');
  };

  const dismiss = () => {
    if (saving) return;
    if (unsaved && !window.confirm('生成的试卷尚未保存，确定放弃吗？')) return;
    operation.current?.abort();
    close();
  };

  const submit = async () => {
    if (!source || operation.current || invalid) return;
    const controller = new AbortController();
    operation.current = controller;
    const { signal } = controller;
    const report = (msg: string) => {
      if (!signal.aborted) setProgress(msg);
    };
    setError('');
    if (!draft) setEvidence('');
    try {
      let exam = unsaved;
      if (!exam) {
        let work = draft;
        if (!work) {
          report('正在准备出题材料…');
          const needNewCode = mix.cProgramming - plannedReuseCount;
          let resolvedRuntimePath: string | null = null;
          if (needNewCode > 0) {
            const labEnv = getCodeLabLiveBridge()?.readNotebookEnvironment?.();
            let runtimeInfo = selectedRuntime;
            if (!runtimeInfo) {
              const detected = await epubApi
                .detectExamCodeRuntimes({
                  preferredPythonPath: labEnv?.python || null,
                  preferredRPath: labEnv?.r || null,
                })
                .catch(() => [] as ExamCodeRuntimeInfo[]);
              if (detected.length) setRuntimes(detected);
              runtimeInfo = detected.find(
                (item) => item.language === codeLanguage,
              );
            }
            if (runtimeInfo && !runtimeInfo.available) {
              throw new Error(
                `未检测到可用的 ${examCodeLanguageLabel(codeLanguage)} 编辑器环境（${runtimeInfo.detail}），请切换其他已就绪语言或调整编程题数量。`,
              );
            }
            resolvedRuntimePath =
              codeLanguage === 'python'
                ? labEnv?.python || runtimeInfo?.executable || null
                : codeLanguage === 'r'
                  ? labEnv?.r || runtimeInfo?.executable || null
                  : null;
          }
          signal.throwIfAborted();
          const segments = manual.trim()
            ? [
                {
                  label: '手动补充正文',
                  text: manual.trim(),
                  sectionIndex: (range?.start ?? 1) - 1,
                  href: range?.href || 'manual',
                },
              ]
            : await source.sample(range, count, signal, report);
          signal.throwIfAborted();
          if (
            !segments.length ||
            segments.reduce((n, s) => n + s.text.length, 0) < 100
          )
            throw new Error('可用正文不足，请换一个范围或粘贴正文。');
          const names = segments.map((s) => s.label).join('、');
          setEvidence(names);
          const label =
            (range?.label ?? '全书要点').slice(0, 300) +
            (manual.trim()
              ? ' · 补充正文'
              : book.kind === 'pdf'
                ? ' · 抽样 ' +
                  segments.map((s) => s.sectionIndex + 1).join('、') +
                  ' 页'
                : '');
          const reusedQuestions =
            plannedReuseCount > 0
              ? reusableMatches
                  .slice(0, plannedReuseCount)
                  .map((entry, idx) =>
                    cloneReusableQuestion(
                      entry,
                      segments[idx % segments.length],
                    ),
                  )
              : [];
          const aiMix: ExamMix = {
            ...mix,
            cProgramming: mix.cProgramming - reusedQuestions.length,
          };
          const batches =
            examMixTotal(aiMix) > 0 ? makeExamBatches(segments, aiMix) : [];
          // If 100% of questions were reused from bank (no AI batches), ensure segment refs exist
          if (!batches.length && reusedQuestions.length) {
            segments.forEach((seg, idx) => {
              const target = reusedQuestions[idx % reusedQuestions.length];
              if (!target.sourceRefs?.some((ref) => ref.href === seg.href)) {
                target.sourceRefs = [
                  ...(target.sourceRefs ?? []),
                  { href: seg.href, label: seg.label },
                ];
              }
            });
          }
          work = {
            scope: mode,
            href: segments[0].href,
            label,
            mix,
            segments,
            batches,
            questions: reusedQuestions,
            nextIndex: 0,
            codeLanguage,
            runtimePath: resolvedRuntimePath,
          };
          setDraft(work);
        }
        exam = await generateExam(
          work,
          {
            bookKey,
            bookTitle: book.title,
            sourceFileFingerprint: source.fingerprint,
            sourceSectionIndex: work.segments[0].sectionIndex,
          },
          difficulty,
          provider,
          report,
          setDraft,
          signal,
        );
      }
      signal.throwIfAborted();
      setUnsaved(exam);
      setSaving(true);
      report('正在保存试卷…');
      await epubApi.saveExam({ exam });
      if (!signal.aborted) onSaved(exam);
    } catch (e) {
      if (!signal.aborted) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (operation.current === controller) {
        operation.current = null;
        setProgress('');
        setSaving(false);
      }
    }
  };

  return (
    <dialog
      className="exam-lib-dialog exam-gen-dialog"
      ref={modal}
      onCancel={(e) => {
        e.preventDefault();
        dismiss();
      }}
      aria-label="生成试卷"
    >
      <header className="exam-gen-head">
        <div className="exam-gen-head-title">
          <strong>生成试卷</strong>
          <span className="exam-gen-kind-badge">{book.kind.toUpperCase()}</span>
        </div>
        <button
          type="button"
          className="exam-gen-close"
          aria-label="关闭"
          onClick={dismiss}
          disabled={saving}
        >
          <CloseIcon />
        </button>
      </header>

      <div className="exam-lib-dialog-body exam-gen-body">
        <div className="exam-gen-book-banner" title={book.title}>
          <div className="exam-gen-book-title">{book.title}</div>
          <div className="exam-gen-book-meta">
            {source
              ? book.kind === 'pdf'
                ? `共 ${source.length} 页${source.chapters.length ? ` · ${source.chapters.length} 个目录章节` : ''}`
                : `共 ${source.chapters.length} 个章节`
              : error
                ? '读取目录失败'
                : '正在读取书籍目录…'}
          </div>
        </div>

        {source && (
          <fieldset className="exam-gen-fieldset" disabled={locked}>
            {/* 出题范围 */}
            <div className="exam-gen-field">
              <span className="exam-gen-label">出题范围</span>
              <div
                className="exam-gen-seg"
                role="radiogroup"
                aria-label="出题范围"
              >
                <button
                  type="button"
                  role="radio"
                  aria-checked={mode === 'overview'}
                  className={mode === 'overview' ? 'is-active' : undefined}
                  onClick={() => {
                    setMode('overview');
                    setManual('');
                    setError('');
                  }}
                >
                  全书要点
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={mode === 'chapter'}
                  disabled={!source.chapters.length}
                  title={
                    source.chapters.length ? undefined : '本书暂无可用目录'
                  }
                  className={mode === 'chapter' ? 'is-active' : undefined}
                  onClick={() => {
                    setMode('chapter');
                    setManual('');
                    setError('');
                  }}
                >
                  指定章节
                </button>
                {book.kind === 'pdf' && (
                  <button
                    type="button"
                    role="radio"
                    aria-checked={mode === 'pages'}
                    className={mode === 'pages' ? 'is-active' : undefined}
                    onClick={() => {
                      setMode('pages');
                      setManual('');
                      setError('');
                    }}
                  >
                    指定页码
                  </button>
                )}
              </div>

              {mode === 'chapter' && (
                <div className="exam-gen-select-wrap">
                  <select
                    className="exam-gen-select"
                    aria-label="选择章节"
                    value={chapter}
                    onChange={(e) => setChapter(Number(e.target.value))}
                  >
                    {source.chapters.map((ch, i) => (
                      <option key={i} value={i}>
                        {ch.label}
                      </option>
                    ))}
                  </select>
                  <svg
                    className="exam-gen-select-arrow"
                    viewBox="0 0 16 16"
                    width="13"
                    height="13"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M4 6l4 4 4-4" />
                  </svg>
                </div>
              )}

              {mode === 'pages' && (
                <div className="exam-gen-pages-row">
                  <input
                    className="exam-gen-input"
                    aria-label="页码范围"
                    value={pages}
                    placeholder="例如 20-45 或单页 18"
                    onChange={(e) => setPages(e.target.value)}
                  />
                  <span className="exam-gen-pages-hint">
                    1–{source.length} 页
                  </span>
                </div>
              )}

              {invalid && (
                <p className="exam-gen-field-error" role="alert">
                  请填写 1 至 {source.length} 之间的有效页码范围（例如 12-35）。
                </p>
              )}
            </div>

            {/* 题量 */}
            <div className="exam-gen-field">
              <span className="exam-gen-label">题量</span>
              <div
                className="exam-gen-pills"
                role="radiogroup"
                aria-label="题量"
              >
                {COUNT_OPTIONS.map((n) => (
                  <button
                    key={n}
                    type="button"
                    role="radio"
                    aria-checked={count === n}
                    className={count === n ? 'is-active' : undefined}
                    onClick={() => {
                      setCount(n);
                      setMix(defaultExamMix(n, cBook));
                    }}
                  >
                    {n} 题
                  </button>
                ))}
              </div>
            </div>

            {/* 难度 */}
            <div className="exam-gen-field">
              <span className="exam-gen-label">难度</span>
              <div className="exam-gen-seg" role="radiogroup" aria-label="难度">
                {DIFFICULTY_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-checked={difficulty === opt.value}
                    className={
                      difficulty === opt.value ? 'is-active' : undefined
                    }
                    onClick={() => setDifficulty(opt.value)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* 题型分配（自定义折叠面板 + 2x2 步进器） */}
            <div className="exam-gen-section">
              <button
                type="button"
                className="exam-gen-disclosure"
                aria-expanded={mixOpen}
                onClick={() => setMixOpen((v) => !v)}
              >
                <ChevronIcon open={mixOpen} />
                <span className="exam-gen-disclosure-title">题型分配</span>
                <span
                  className={`exam-gen-disclosure-badge${mixMismatch ? ' is-error' : ''}`}
                >
                  {totalMix} / {count}
                </span>
              </button>

              {mixOpen && (
                <div className="exam-gen-section-body">
                  <div className="exam-gen-mix-grid">
                    {(Object.keys(mixLabels) as (keyof ExamMix)[]).map((k) => (
                      <div key={k} className="exam-gen-mix-card">
                        <span className="exam-gen-mix-name">
                          {mixLabels[k]}
                        </span>
                        <div className="exam-gen-stepper">
                          <button
                            type="button"
                            className="exam-gen-step-btn"
                            aria-label={`减少${mixLabels[k]}`}
                            disabled={locked || mix[k] <= 0}
                            onClick={() => updateMixValue(k, mix[k] - 1)}
                          >
                            −
                          </button>
                          <input
                            type="number"
                            className="exam-gen-step-val"
                            aria-label={mixLabels[k]}
                            min={0}
                            max={count}
                            value={mix[k]}
                            onChange={(e) =>
                              updateMixValue(k, Number(e.target.value))
                            }
                          />
                          <button
                            type="button"
                            className="exam-gen-step-btn"
                            aria-label={`增加${mixLabels[k]}`}
                            disabled={locked || mix[k] >= count}
                            onClick={() => updateMixValue(k, mix[k] + 1)}
                          >
                            +
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                  {mixMismatch && (
                    <div className="exam-gen-mix-alert" role="alert">
                      <span>
                        当前已分配 {totalMix} 题，需与总题量 {count} 题一致。
                      </span>
                      <button
                        type="button"
                        className="exam-gen-reset-link"
                        onClick={() => setMix(defaultExamMix(count, cBook))}
                      >
                        恢复默认配比
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* 编程环境与题库复用（有编程题时显示） */}
            {mix.cProgramming > 0 && (
              <div className="exam-gen-runtime-card">
                <div className="exam-gen-runtime-head">
                  <span className="exam-gen-label">编程环境（复用编辑器）</span>
                  {selectedRuntime && (
                    <span
                      className={`exam-gen-runtime-status${selectedRuntime.available ? ' is-ready' : ' is-missing'}`}
                      title={
                        selectedRuntime.executable || selectedRuntime.detail
                      }
                    >
                      {selectedRuntime.available ? '已就绪 · ' : '未检测到 · '}
                      {selectedRuntime.detail}
                    </span>
                  )}
                </div>
                <div
                  className="exam-gen-runtime-pills"
                  role="radiogroup"
                  aria-label="编程题运行语言"
                >
                  {(
                    [
                      ['python', 'Python 3'],
                      ['c', 'C11'],
                      ['cpp', 'C++17'],
                      ['r', 'R'],
                    ] as const
                  ).map(([lang, label]) => {
                    const info = runtimes.find((r) => r.language === lang);
                    const missing = info ? !info.available : false;
                    return (
                      <button
                        key={lang}
                        type="button"
                        role="radio"
                        aria-checked={codeLanguage === lang}
                        className={`exam-gen-runtime-pill${codeLanguage === lang ? ' is-active' : ''}${missing ? ' is-unavailable' : ''}`}
                        title={info?.detail}
                        onClick={() => {
                          setCodeLanguage(lang);
                          setError('');
                        }}
                      >
                        <i
                          className={`exam-gen-runtime-dot${info?.available ? ' is-ok' : ''}`}
                          aria-hidden="true"
                        />
                        <span>{label}</span>
                      </button>
                    );
                  })}
                </div>
                {reusableMatches.length > 0 && (
                  <label className="exam-gen-reuse-toggle">
                    <input
                      type="checkbox"
                      checked={reuseCodeEnabled}
                      onChange={(e) => setReuseCodeEnabled(e.target.checked)}
                    />
                    <span>
                      优先复用本书已验证编程题（可用 {reusableMatches.length} 题
                      {plannedReuseCount > 0
                        ? `，本次复用 ${plannedReuseCount} 题`
                        : ''}
                      ）
                    </span>
                  </label>
                )}
              </div>
            )}

            {/* 手动提供正文 */}
            <div className="exam-gen-section">
              <button
                type="button"
                className="exam-gen-disclosure"
                aria-expanded={manualOpen}
                onClick={() => setManualOpen((v) => !v)}
              >
                <ChevronIcon open={manualOpen} />
                <span className="exam-gen-disclosure-title">手动提供正文</span>
                <span className="exam-gen-disclosure-meta">
                  {manual.trim() ? `已填 ${manual.trim().length} 字` : '可选'}
                </span>
              </button>

              {manualOpen && (
                <div className="exam-gen-section-body">
                  <textarea
                    className="exam-gen-textarea"
                    aria-label="手动提供正文"
                    value={manual}
                    maxLength={15000}
                    onChange={(e) => setManual(e.target.value)}
                    rows={4}
                    placeholder="PDF 扫描件或目录识别不完整时可在此粘贴正文，填写后将仅基于粘贴文本出题。"
                  />
                </div>
              )}
            </div>
          </fieldset>
        )}

        {source && (
          <div className="exam-gen-info-box">
            {evidence ? (
              <div>本次抽取来源：{evidence}</div>
            ) : !manual.trim() && planned.length > 0 ? (
              <div>
                计划抽样第 {planned.join('、')} 页（文字不足时最多补扫 4 页）
              </div>
            ) : null}
            <div>
              使用模型 <code>{provider.model || '未配置'}</code>
              ，仅发送选取的片段正文，不会上传整本文件。
            </div>
          </div>
        )}

        {progress && (
          <div className="exam-gen-status" role="status">
            <span className="exam-gen-status-dot" aria-hidden="true" />
            <span>{progress}</span>
          </div>
        )}

        {error && (
          <div className="exam-gen-error" role="alert">
            {unsaved ? '保存失败，生成的试卷仍保留在当前窗口中：' : ''}
            {error}
          </div>
        )}
      </div>

      <footer className="exam-gen-foot">
        {!busy && draft && !unsaved && (
          <button
            type="button"
            className="exam-gen-btn"
            onClick={() => {
              setDraft(null);
              setError('');
              setEvidence('');
            }}
          >
            修改设置
          </button>
        )}
        <button
          type="button"
          className="exam-gen-btn"
          disabled={saving}
          onClick={busy ? cancel : dismiss}
        >
          {busy ? '停止生成' : '取消'}
        </button>
        {!source && error ? (
          <button
            type="button"
            className="exam-gen-btn-primary"
            onClick={() => setAttempt((v) => v + 1)}
          >
            重试读取
          </button>
        ) : (
          <button
            type="button"
            className="exam-gen-btn-primary"
            disabled={invalid || !source || busy || mixMismatch}
            onClick={() => void submit()}
          >
            {unsaved ? '重试保存' : draft ? '继续生成' : '开始生成'}
          </button>
        )}
      </footer>
    </dialog>
  );
}
