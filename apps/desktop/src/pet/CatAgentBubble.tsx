import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';
import { formatWorkspaceFocusBadge } from '../agent/tools/terminal-bridge';
import { AssistantMessageBlock } from '../terminal/agent/blocks/AssistantMessageBlock';
import type { CodeBlockActionCallbacks } from '../terminal/TerminalRichContent';
import type {
  AgentWorkspaceContextSnapshot,
  TerminalCodeLabLanguage,
  TerminalWorkspaceBridge,
} from '../terminal/terminal-types';
import {
  dispatchCrossPushToLab,
  dispatchCrossSendToShell,
  shellProposalMatches,
} from '../terminal/workspace-cross-bus';
import {
  CAT_MOOD_OPTIONS,
  CAT_SKIN_OPTIONS,
  type CatAgentTurn,
  type CatBehaviorState,
  type CatPetPrefs,
  type CatTemperament,
} from './cat-pet-types';
import {
  getCatQuickActionsForWorkspace,
  selectCatAgentToolDefinitions,
} from './cat-quick-actions';

export interface CatAgentBubbleProps {
  bubbleRef: RefObject<HTMLElement | null>;
  anchor: { left: number; top: number };
  onAnchorChange: (next: { left: number; top: number }) => void;
  prefs: CatPetPrefs;
  onUpdatePrefs: (updater: (prev: CatPetPrefs) => CatPetPrefs) => void;
  behavior: CatBehaviorState;
  behaviorLabel: string;
  temperament: CatTemperament;
  wallCount: number;
  ledgeCount: number;
  workspaceContext: AgentWorkspaceContextSnapshot;
  bridge?: TerminalWorkspaceBridge;
  turns: CatAgentTurn[];
  isBusy: boolean;
  onSubmitPrompt: (text: string) => void;
  onCancelActive: () => void;
  onClearHistory: () => void;
  onResolveKnowledgeProposal: (
    turnId: string,
    action: 'approve' | 'dismiss',
  ) => Promise<void>;
  onResolveTerminalProposal: (
    turnId: string,
    resolution: 'approved' | 'filled' | 'dismissed',
  ) => void;
  onHandOffToSplitAgent: () => void;
  onPetCat: () => void;
  onPlayfulLeap: () => void;
  onRescanScene: () => void;
  onClose: () => void;
}

export function CatAgentBubble({
  bubbleRef,
  anchor,
  onAnchorChange,
  prefs,
  onUpdatePrefs,
  behaviorLabel,
  temperament,
  wallCount,
  ledgeCount,
  workspaceContext,
  bridge,
  turns,
  isBusy,
  onSubmitPrompt,
  onCancelActive,
  onClearHistory,
  onResolveKnowledgeProposal,
  onResolveTerminalProposal,
  onHandOffToSplitAgent,
  onPetCat,
  onPlayfulLeap,
  onRescanScene,
  onClose,
}: CatAgentBubbleProps) {
  const [staleTerminalTurn, setStaleTerminalTurn] = useState<string | null>(
    null,
  );
  function confirmTerminal(turn: CatAgentTurn, execute: boolean) {
    const proposal = turn.terminalProposal;
    if (!proposal || proposal.resolved) return;
    if (
      !shellProposalMatches(proposal) ||
      !dispatchCrossSendToShell(proposal.command, execute, proposal.paneIndex)
    ) {
      setStaleTerminalTurn(turn.id);
      return;
    }
    onResolveTerminalProposal(turn.id, execute ? 'approved' : 'filled');
  }
  const [inputText, setInputText] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [expandedStepsByTurn, setExpandedStepsByTurn] = useState<
    Record<string, boolean>
  >({});
  const [docPreviewByTurn, setDocPreviewByTurn] = useState<
    Record<string, boolean>
  >({});
  const [applyingDocTurnId, setApplyingDocTurnId] = useState<string | null>(
    null,
  );
  const [copiedTurnId, setCopiedTurnId] = useState<string | null>(null);
  const [savedNoteTurnId, setSavedNoteTurnId] = useState<string | null>(null);

  const composingRef = useRef(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const headerDragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    origLeft: number;
    origTop: number;
  } | null>(null);

  const focusBadge = useMemo(
    () => formatWorkspaceFocusBadge(workspaceContext, prefs.toolScopeMode),
    [prefs.toolScopeMode, workspaceContext],
  );

  const activeToolsCount = useMemo(
    () =>
      selectCatAgentToolDefinitions(null, '', {
        workspaceContext,
        scopeMode: prefs.toolScopeMode,
      }).length,
    [prefs.toolScopeMode, workspaceContext],
  );

  const quickPack = useMemo(
    () => getCatQuickActionsForWorkspace(workspaceContext),
    [workspaceContext],
  );

  // Auto-scroll stream when new content arrives
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [turns]);

  // Focus composer on open
  useEffect(() => {
    const timer = window.setTimeout(() => inputRef.current?.focus(), 40);
    return () => window.clearTimeout(timer);
  }, []);

  const codeActions = useMemo<CodeBlockActionCallbacks>(
    () => ({
      onRunInCodeLab: (lang, code) => {
        const mapped: TerminalCodeLabLanguage =
          lang === 'c'
            ? 'c'
            : lang === 'cpp' || lang === 'c++' || lang === 'cxx'
              ? 'cpp'
              : lang === 'sql'
                ? 'sql'
                : lang === 'r'
                  ? 'r'
                  : 'python';
        dispatchCrossPushToLab(mapped, code, true);
      },
      onSendToTerminal: (cmd, execute) => {
        dispatchCrossSendToShell(cmd, execute ?? false);
      },
    }),
    [],
  );

  const handleHeaderPointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    if (
      event.button !== 0 ||
      (event.target as HTMLElement).closest('button, input, select')
    ) {
      return;
    }
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    headerDragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      origLeft: anchor.left,
      origTop: anchor.top,
    };
  };

  const handleHeaderPointerMove = (event: ReactPointerEvent<HTMLElement>) => {
    const drag = headerDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const width = bubbleRef.current?.offsetWidth ?? 396;
    const height = bubbleRef.current?.offsetHeight ?? 440;
    const left = Math.max(
      12,
      Math.min(
        window.innerWidth - width - 12,
        drag.origLeft + (event.clientX - drag.startX),
      ),
    );
    const top = Math.max(
      46,
      Math.min(
        window.innerHeight - Math.min(height, 260) - 12,
        drag.origTop + (event.clientY - drag.startY),
      ),
    );
    onAnchorChange({ left: Math.round(left), top: Math.round(top) });
  };

  const handleHeaderPointerUp = (event: ReactPointerEvent<HTMLElement>) => {
    if (headerDragRef.current?.pointerId === event.pointerId) {
      headerDragRef.current = null;
    }
  };

  const handleSend = () => {
    const trimmed = inputText.trim();
    if (!trimmed || isBusy) return;
    setInputText('');
    onSubmitPrompt(trimmed);
  };

  const attachChipToken = (token: string) => {
    setInputText((prev) => {
      if (prev.includes(token)) return prev;
      const prefix = prev.trim() ? `${prev.trim()} ` : '';
      return `${prefix}${token} `;
    });
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  const modelName = bridge?.provider?.model || '未配置模型';

  return (
    <section
      ref={bubbleRef}
      className="cat-pet-popover cat-agent-bubble"
      role="dialog"
      aria-label="Seamind 灵猫 Agent 伴读对话"
      style={{
        left: `${anchor.left}px`,
        top: `${anchor.top}px`,
      }}
    >
      {/* Draggable Header */}
      <header
        className="cat-popover-head cat-bubble-drag-head"
        onPointerDown={handleHeaderPointerDown}
        onPointerMove={handleHeaderPointerMove}
        onPointerUp={handleHeaderPointerUp}
        onPointerCancel={handleHeaderPointerUp}
        title="按住顶部可拖动气泡位置"
      >
        <div className="cat-popover-title-group">
          <span
            className={`cat-popover-dot${isBusy ? ' is-busy' : ''}`}
            aria-hidden="true"
          />
          <strong>Seamind 灵猫</strong>
          <span
            className="cat-popover-state-pill"
            title={`当前模型：${modelName}`}
          >
            {isBusy ? '思考执行中' : modelName.slice(0, 18)}
          </span>
        </div>

        <div className="cat-bubble-head-actions">
          <button
            type="button"
            className={`cat-bubble-icon-btn${settingsOpen ? ' is-active' : ''}`}
            title="灵猫物理手感、皮肤与边界调试设置"
            aria-label="灵猫设置"
            aria-pressed={settingsOpen}
            onClick={() => setSettingsOpen((v) => !v)}
          >
            <svg
              viewBox="0 0 16 16"
              width="13"
              height="13"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.4"
              aria-hidden="true"
            >
              <circle cx="8" cy="8" r="2.3" />
              <path d="M8 2.2v1.4M8 12.4v1.4M2.2 8h1.4M12.4 8h1.4M3.9 3.9l1 1M11.1 11.1l1 1M12.1 3.9l-1 1M4.9 11.1l-1 1" />
            </svg>
          </button>
          <button
            type="button"
            className="cat-bubble-text-btn"
            title="将对话移交到右侧完整分屏 Agent 工作台继续深度研究"
            onClick={onHandOffToSplitAgent}
          >
            分屏 ↗
          </button>
          {turns.length > 0 && (
            <button
              type="button"
              className="cat-bubble-text-btn"
              disabled={isBusy}
              title="清空灵猫当前对话历史"
              onClick={onClearHistory}
            >
              清空
            </button>
          )}
          <button
            type="button"
            className="cat-popover-close"
            aria-label="收起灵猫气泡"
            onClick={onClose}
          >
            ×
          </button>
        </div>
      </header>

      {/* Live Primary-Page-First Scope Bar */}
      <div className="cat-popover-context-row">
        <button
          type="button"
          className={`cat-bubble-scope-btn${focusBadge.isFocusedMode ? ' is-focused' : ''}`}
          title={focusBadge.detailTitle}
          onClick={() =>
            onUpdatePrefs((prev) => ({
              ...prev,
              toolScopeMode:
                prev.toolScopeMode === 'focused' ? 'all' : 'focused',
            }))
          }
        >
          <span className="cat-bubble-scope-dot" aria-hidden="true" />
          <span>{focusBadge.shortLabel}</span>
        </button>
        <span
          className="cat-popover-collider-meta"
          title={`当前模式开放 ${activeToolsCount} 个精准工具；界面识别 ${wallCount} 道边界 / ${ledgeCount} 处台面`}
        >
          {activeToolsCount} 工具 · {behaviorLabel}
        </span>
      </div>

      {/* Collapsible Phase 1 Physical Feel & Skin Drawer */}
      {settingsOpen && (
        <div className="cat-bubble-settings-drawer">
          <div className="cat-popover-quick-bar">
            <button
              type="button"
              className="cat-popover-action-btn"
              onClick={onPetCat}
            >
              摸摸头
            </button>
            <button
              type="button"
              className="cat-popover-action-btn is-accent"
              onClick={onPlayfulLeap}
            >
              试跳 / 翻墙
            </button>
            <button
              type="button"
              className="cat-popover-action-btn"
              onClick={onRescanScene}
            >
              重扫边界
            </button>
          </div>

          <div className="cat-popover-section">
            <div className="cat-popover-section-head">
              <span>性格节奏</span>
              <small>
                {prefs.mood === 'adaptive'
                  ? `当前：${temperament === 'lively' ? '活泼期' : '安静期'}`
                  : CAT_MOOD_OPTIONS.find((m) => m.id === prefs.mood)?.label}
              </small>
            </div>
            <div className="cat-popover-seg-grid">
              {CAT_MOOD_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`cat-popover-chip${prefs.mood === opt.id ? ' is-active' : ''}`}
                  title={opt.desc}
                  onClick={() =>
                    onUpdatePrefs((prev) => ({ ...prev, mood: opt.id }))
                  }
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="cat-popover-section">
            <div className="cat-popover-section-head">
              <span>毛色皮肤</span>
            </div>
            <div className="cat-popover-seg-grid">
              {CAT_SKIN_OPTIONS.map((skinOpt) => (
                <button
                  key={skinOpt.id}
                  type="button"
                  className={`cat-popover-chip${prefs.skin === skinOpt.id ? ' is-active' : ''}`}
                  onClick={() =>
                    onUpdatePrefs((prev) => ({ ...prev, skin: skinOpt.id }))
                  }
                >
                  <span
                    className="cat-skin-swatch"
                    style={{ background: skinOpt.swatch }}
                    aria-hidden="true"
                  />
                  <span>{skinOpt.label}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="cat-popover-toggles">
            <label className="cat-popover-toggle">
              <input
                type="checkbox"
                checked={prefs.allowWallJump}
                onChange={(e) =>
                  onUpdatePrefs((prev) => ({
                    ...prev,
                    allowWallJump: e.target.checked,
                  }))
                }
              />
              <span>允许翻越 CSS 边界（关闭则严格格挡）</span>
            </label>
            <label className="cat-popover-toggle">
              <input
                type="checkbox"
                checked={prefs.showColliderDebug}
                onChange={(e) =>
                  onUpdatePrefs((prev) => ({
                    ...prev,
                    showColliderDebug: e.target.checked,
                  }))
                }
              />
              <span>
                显示 CSS 边界调试参考线（{wallCount} 墙 / {ledgeCount} 台）
              </span>
            </label>
          </div>
        </div>
      )}

      {/* Conversation Stream or Contextual Empty Launchpad */}
      <div className="cat-bubble-stream" ref={scrollRef} role="log">
        {turns.length === 0 ? (
          <div className="cat-bubble-empty">
            <p className="cat-bubble-empty-lead">
              喵~
              我已经自动锁定当前主页面的专属能力，直接点下面快捷分析，或者告诉我你想做什么：
            </p>
            <div className="cat-bubble-quick-grid">
              {quickPack.actions.map((action) => (
                <button
                  key={action.id}
                  type="button"
                  className="cat-bubble-quick-card"
                  disabled={isBusy}
                  title={action.description}
                  onClick={() => onSubmitPrompt(action.prompt)}
                >
                  <strong>{action.label}</strong>
                  <span>{action.description}</span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="cat-bubble-turns">
            {turns.map((turn) => {
              const stepsOpen =
                expandedStepsByTurn[turn.id] ?? turn.status === 'running';
              const failedSteps = turn.steps.filter(
                (s) => s.status === 'failed',
              ).length;
              const docProp = turn.knowledgeDocumentProposal;
              const termProp = turn.terminalProposal;
              const wsProp = turn.workspaceProposal;

              return (
                <article key={turn.id} className={`cat-turn is-${turn.status}`}>
                  <div className="cat-turn-user">
                    <span className="cat-turn-user-glyph" aria-hidden="true">
                      &gt;
                    </span>
                    <span className="cat-turn-user-text">{turn.userText}</span>
                  </div>

                  {turn.steps.length > 0 && (
                    <div className="cat-turn-steps">
                      <button
                        type="button"
                        className="cat-turn-steps-toggle"
                        aria-expanded={stepsOpen}
                        onClick={() =>
                          setExpandedStepsByTurn((prev) => ({
                            ...prev,
                            [turn.id]: !stepsOpen,
                          }))
                        }
                      >
                        <span>
                          {turn.status === 'running'
                            ? `执行中（${turn.steps.length} 步）`
                            : `调用轨迹（${turn.steps.length} 步${failedSteps > 0 ? ` · ${failedSteps} 异常` : ''}）`}
                        </span>
                        <span>{stepsOpen ? '收起' : '展开'}</span>
                      </button>
                      {stepsOpen && (
                        <ul className="cat-turn-steps-list">
                          {turn.steps.map((step) => (
                            <li
                              key={step.id}
                              className={`cat-turn-step is-${step.status}`}
                            >
                              <span className="cat-turn-step-dot" />
                              <strong className="cat-turn-step-label">
                                {step.label}
                              </strong>
                              {step.summary && (
                                <span className="cat-turn-step-summary">
                                  {step.summary}
                                </span>
                              )}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}

                  {turn.status === 'running' && !turn.reply && (
                    <div className="cat-turn-thinking">
                      <span className="cat-thinking-pulse" aria-hidden="true" />
                      <span>灵猫正在读取上下文并推理…</span>
                    </div>
                  )}

                  {turn.reply && (
                    <div className="cat-turn-reply">
                      <AssistantMessageBlock
                        content={turn.reply}
                        isStreaming={turn.status === 'running'}
                        actions={codeActions}
                      />
                    </div>
                  )}

                  {turn.error && (
                    <div className="cat-turn-error" role="alert">
                      <span>{turn.error}</span>
                      <button
                        type="button"
                        className="cat-bubble-text-btn"
                        disabled={isBusy}
                        onClick={() => onSubmitPrompt(turn.userText)}
                      >
                        重试
                      </button>
                    </div>
                  )}

                  {/* Inline Knowledge Document Edit Proposal Card */}
                  {docProp && !docProp.resolved && (
                    <div className="cat-turn-approval">
                      <div className="cat-turn-approval-head">
                        <span className="cat-approval-badge">
                          {docProp.mode === 'create_copy'
                            ? '新建副本'
                            : docProp.mode === 'append'
                              ? '文末追加'
                              : '替换正文'}
                        </span>
                        <strong>
                          《{docProp.newTitle || docProp.targetTitle}》
                        </strong>
                      </div>
                      <p className="cat-turn-approval-reason">
                        {docProp.rationale}（
                        {docProp.content.length.toLocaleString()} 字
                        {docProp.mediaCount
                          ? ` · 将复制 ${docProp.mediaCount} 个原始图片附件`
                          : ''}
                        ）
                      </p>
                      {docPreviewByTurn[turn.id] && (
                        <pre className="cat-turn-approval-pre">
                          <code>{docProp.content.slice(0, 2200)}</code>
                        </pre>
                      )}
                      {docProp.resultMessage && (
                        <p className="cat-turn-approval-err">
                          {docProp.resultMessage}
                        </p>
                      )}
                      <div className="cat-turn-approval-actions">
                        <button
                          type="button"
                          className="cat-popover-action-btn is-accent"
                          disabled={applyingDocTurnId === turn.id}
                          onClick={() => {
                            setApplyingDocTurnId(turn.id);
                            void onResolveKnowledgeProposal(
                              turn.id,
                              'approve',
                            ).finally(() => setApplyingDocTurnId(null));
                          }}
                        >
                          {applyingDocTurnId === turn.id
                            ? '写入中…'
                            : '确认写入知识库'}
                        </button>
                        <button
                          type="button"
                          className="cat-popover-action-btn"
                          onClick={() =>
                            setDocPreviewByTurn((prev) => ({
                              ...prev,
                              [turn.id]: !prev[turn.id],
                            }))
                          }
                        >
                          {docPreviewByTurn[turn.id] ? '收起预览' : '预览'}
                        </button>
                        <button
                          type="button"
                          className="cat-bubble-text-btn"
                          disabled={applyingDocTurnId === turn.id}
                          onClick={() =>
                            void onResolveKnowledgeProposal(turn.id, 'dismiss')
                          }
                        >
                          放弃
                        </button>
                      </div>
                    </div>
                  )}

                  {docProp?.resolved && (
                    <div className="cat-turn-resolved">
                      {docProp.resultMessage ||
                        (docProp.resolved === 'approved'
                          ? '已写入知识库'
                          : '已放弃写入提案')}
                    </div>
                  )}

                  {/* Inline Terminal Command Proposal Card */}
                  {termProp && !termProp.resolved && (
                    <div className="cat-turn-approval">
                      <div className="cat-turn-approval-head">
                        <span className="cat-approval-badge">终端命令</span>
                        <strong>窗格 #{termProp.paneIndex}</strong>
                      </div>
                      <pre className="cat-turn-approval-pre">
                        <code>{termProp.command}</code>
                      </pre>
                      {staleTerminalTurn === turn.id && (
                        <p role="alert">
                          终端标签已切换或关闭。请恢复原窗格后重试，或重新发起提案。
                        </p>
                      )}
                      <div className="cat-turn-approval-actions">
                        <button
                          type="button"
                          className="cat-popover-action-btn is-accent"
                          onClick={() => confirmTerminal(turn, true)}
                        >
                          确认执行
                        </button>
                        <button
                          type="button"
                          className="cat-popover-action-btn"
                          onClick={() => confirmTerminal(turn, false)}
                        >
                          仅填入
                        </button>
                        <button
                          type="button"
                          className="cat-bubble-text-btn"
                          onClick={() =>
                            onResolveTerminalProposal(turn.id, 'dismissed')
                          }
                        >
                          放弃
                        </button>
                      </div>
                    </div>
                  )}

                  {termProp?.resolved && (
                    <div className="cat-turn-resolved">
                      {termProp.resolved === 'approved'
                        ? '已发送命令到终端执行'
                        : termProp.resolved === 'filled'
                          ? '已填入终端输入框'
                          : '已放弃该命令'}
                    </div>
                  )}

                  {/* Cross-workspace proposal jump hint */}
                  {wsProp && (
                    <div className="cat-turn-approval">
                      <div className="cat-turn-approval-head">
                        <span className="cat-approval-badge">待工作区确认</span>
                        <strong>{wsProp.title}</strong>
                      </div>
                      <p className="cat-turn-approval-reason">
                        {wsProp.description}
                      </p>
                      {wsProp.targetWorkspace &&
                        bridge?.onNavigateWorkspace && (
                          <div className="cat-turn-approval-actions">
                            <button
                              type="button"
                              className="cat-popover-action-btn is-accent"
                              onClick={() =>
                                bridge.onNavigateWorkspace?.(
                                  wsProp.targetWorkspace!,
                                )
                              }
                            >
                              前往 {wsProp.targetLabel ?? '目标页'} 确认 →
                            </button>
                          </div>
                        )}
                    </div>
                  )}

                  {turn.status !== 'running' && turn.reply && (
                    <div className="cat-turn-foot">
                      <span>
                        {turn.durationMs
                          ? `${(turn.durationMs / 1000).toFixed(1)}s`
                          : ''}
                      </span>
                      <div className="cat-turn-foot-btns">
                        <button
                          type="button"
                          className="cat-bubble-text-btn"
                          onClick={() => {
                            void navigator.clipboard
                              ?.writeText(turn.reply)
                              .then(() => {
                                setCopiedTurnId(turn.id);
                                window.setTimeout(
                                  () => setCopiedTurnId(null),
                                  1400,
                                );
                              });
                          }}
                        >
                          {copiedTurnId === turn.id ? '已复制' : '复制'}
                        </button>
                        {bridge?.onSaveMarkdownNote && (
                          <button
                            type="button"
                            className="cat-bubble-text-btn"
                            onClick={() => {
                              void bridge
                                .onSaveMarkdownNote?.({
                                  title: `灵猫分析 · ${turn.userText.slice(0, 20).replace(/[/#]/g, '') || '笔记'}`,
                                  category: '灵猫笔记',
                                  source: `# ${turn.userText.slice(0, 48)}\n\n${turn.reply}\n`,
                                })
                                .then((ok) => {
                                  if (ok) {
                                    setSavedNoteTurnId(turn.id);
                                    window.setTimeout(
                                      () => setSavedNoteTurnId(null),
                                      1800,
                                    );
                                  }
                                });
                            }}
                          >
                            {savedNoteTurnId === turn.id
                              ? '已存笔记'
                              : '存知识库'}
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </div>

      {/* Quick Context Chips + Compact Composer */}
      <footer className="cat-bubble-composer">
        {quickPack.contextChips.length > 0 && (
          <div
            className="cat-bubble-chip-strip"
            aria-label="快捷附带当前页上下文"
          >
            {quickPack.contextChips.map((chip) => (
              <button
                key={chip.token}
                type="button"
                className="cat-bubble-ctx-pill"
                title={chip.hint}
                onClick={() => attachChipToken(chip.token)}
              >
                <span>{chip.token}</span>
                <small>{chip.label}</small>
              </button>
            ))}
            {turns.length > 0 &&
              quickPack.actions.slice(0, 2).map((act) => (
                <button
                  key={act.id}
                  type="button"
                  className="cat-bubble-ctx-pill is-prompt"
                  disabled={isBusy}
                  title={act.description}
                  onClick={() => onSubmitPrompt(act.prompt)}
                >
                  {act.label}
                </button>
              ))}
          </div>
        )}

        <div className="cat-bubble-input-box">
          <textarea
            ref={inputRef}
            className="cat-bubble-textarea"
            rows={Math.min(4, Math.max(1, inputText.split('\n').length))}
            value={inputText}
            placeholder={quickPack.placeholder}
            aria-label="向灵猫输入指令"
            onCompositionStart={() => {
              composingRef.current = true;
            }}
            onCompositionEnd={() => {
              composingRef.current = false;
            }}
            onChange={(e) => setInputText(e.target.value)}
            onKeyDown={(e) => {
              if (
                composingRef.current ||
                e.nativeEvent.isComposing ||
                e.keyCode === 229
              ) {
                return;
              }
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleSend();
              }
            }}
          />
          {isBusy ? (
            <button
              type="button"
              className="cat-bubble-send-btn is-stop"
              onClick={onCancelActive}
              title="停止当前任务"
            >
              停止
            </button>
          ) : (
            <button
              type="button"
              className="cat-bubble-send-btn"
              disabled={!inputText.trim()}
              onClick={handleSend}
              title="发送指令 (Enter)"
            >
              发送
            </button>
          )}
        </div>
      </footer>
    </section>
  );
}
