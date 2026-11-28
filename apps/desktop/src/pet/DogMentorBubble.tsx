import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';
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
} from '../terminal/workspace-cross-bus';
import type { TaskResource } from '../tasks/types';
import {
  DOG_MOOD_OPTIONS,
  DOG_PERSONA_OPTIONS,
  DOG_PROACTIVE_OPTIONS,
  DOG_SKIN_OPTIONS,
  type DogBehaviorState,
  type DogMentorTurn,
  type DogPetPrefs,
  type DogProactiveAlert,
  type DogSensorSnapshot,
} from './dog-pet-types';
import { getDogMentorQuickActions } from './dog-mentor-prompts';
import { formatDwellDurationZh } from './dog-sensors';

type DogBubbleTab = 'mentor' | 'tasks' | 'focus';

export interface DogMentorBubbleProps {
  bubbleRef: RefObject<HTMLElement | null>;
  anchor: { left: number; top: number };
  onAnchorChange: (next: { left: number; top: number }) => void;
  prefs: DogPetPrefs;
  onUpdatePrefs: (updater: (prev: DogPetPrefs) => DogPetPrefs) => void;
  catEnabled: boolean;
  behavior: DogBehaviorState;
  behaviorLabel: string;
  workspaceContext: AgentWorkspaceContextSnapshot;
  bridge?: TerminalWorkspaceBridge;
  sensorSnapshot: DogSensorSnapshot;
  activeAlert: DogProactiveAlert | null;
  turns: DogMentorTurn[];
  isBusy: boolean;
  onSubmitPrompt: (text: string) => void;
  onCancelActive: () => void;
  onClearHistory: () => void;
  onRefreshTasks: () => void;
  onOpenTask: (taskId: string, resource?: TaskResource | null) => void;
  onNavigateTasksWorkspace: () => void;
  onSnoozeAlert: (alert: DogProactiveAlert) => void;
  onDismissAlert: () => void;
  onCallCatHelper: (prompt?: string) => void;
  onPetDog: () => void;
  onChaseCat: () => void;
  onPlayfulHop: () => void;
  onClose: () => void;
}

const DWELL_PRESETS: ReadonlyArray<{
  label: string;
  quizMin: number;
  breakMin: number;
}> = [
  { label: '高频 15m/30m', quizMin: 15, breakMin: 30 },
  { label: '标准 25m/45m', quizMin: 25, breakMin: 45 },
  { label: '深度 40m/60m', quizMin: 40, breakMin: 60 },
];

export function DogMentorBubble({
  bubbleRef,
  anchor,
  onAnchorChange,
  prefs,
  onUpdatePrefs,
  catEnabled,
  behaviorLabel,
  workspaceContext,
  bridge,
  sensorSnapshot,
  activeAlert,
  turns,
  isBusy,
  onSubmitPrompt,
  onCancelActive,
  onClearHistory,
  onRefreshTasks,
  onOpenTask,
  onNavigateTasksWorkspace,
  onSnoozeAlert,
  onDismissAlert,
  onCallCatHelper,
  onPetDog,
  onChaseCat,
  onPlayfulHop,
  onClose,
}: DogMentorBubbleProps) {
  const [activeTab, setActiveTab] = useState<DogBubbleTab>('mentor');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [expandedStepTurns, setExpandedStepTurns] = useState<
    Record<string, boolean>
  >({});
  const [copiedTurnId, setCopiedTurnId] = useState<string | null>(null);
  const [savedTurnId, setSavedTurnId] = useState<string | null>(null);

  const feedRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const composingRef = useRef(false);
  const headerDragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    origLeft: number;
    origTop: number;
  } | null>(null);

  const quickActions = useMemo(
    () => getDogMentorQuickActions(workspaceContext, sensorSnapshot),
    [sensorSnapshot, workspaceContext],
  );

  const codeBlockActions = useMemo<CodeBlockActionCallbacks>(
    () => ({
      onRunInCodeLab: (language, code) => {
        const mapped: TerminalCodeLabLanguage =
          language === 'sql'
            ? 'sql'
            : language === 'r'
              ? 'r'
              : language === 'c'
                ? 'c'
                : language === 'cpp' || language === 'c++'
                  ? 'cpp'
                  : 'python';
        dispatchCrossPushToLab(mapped, code, true);
      },
      onSendToTerminal: (command, execute) => {
        dispatchCrossSendToShell(command, execute ?? false);
      },
    }),
    [],
  );

  useEffect(() => {
    const el = feedRef.current;
    if (!el || activeTab !== 'mentor') return;
    el.scrollTop = el.scrollHeight;
  }, [activeTab, turns]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (activeTab === 'mentor') inputRef.current?.focus();
    }, 40);
    return () => window.clearTimeout(timer);
  }, [activeTab]);

  const handleHeaderPointerDown = (
    event: ReactPointerEvent<HTMLDivElement>,
  ) => {
    if (event.button !== 0) return;
    if ((event.target as HTMLElement).closest('button')) return;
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

  const handleHeaderPointerMove = (
    event: ReactPointerEvent<HTMLDivElement>,
  ) => {
    const drag = headerDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const popW = bubbleRef.current?.offsetWidth ?? 414;
    const popH = bubbleRef.current?.offsetHeight ?? 480;
    const nextLeft = Math.max(
      10,
      Math.min(
        window.innerWidth - popW - 10,
        drag.origLeft + (event.clientX - drag.startX),
      ),
    );
    const nextTop = Math.max(
      46,
      Math.min(
        window.innerHeight - popH - 10,
        drag.origTop + (event.clientY - drag.startY),
      ),
    );
    onAnchorChange({ left: Math.round(nextLeft), top: Math.round(nextTop) });
  };

  const handleHeaderPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = headerDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    headerDragRef.current = null;
  };

  const submitCurrentDraft = () => {
    const text = draft.trim();
    if (!text || isBusy) return;
    setDraft('');
    setActiveTab('mentor');
    onSubmitPrompt(text);
  };

  const handleCopyReply = async (turnId: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedTurnId(turnId);
      window.setTimeout(
        () => setCopiedTurnId((cur) => (cur === turnId ? null : cur)),
        1500,
      );
    } catch {
      // ignore clipboard errors
    }
  };

  const handleSaveReplyToKb = async (turn: DogMentorTurn) => {
    if (!bridge?.onSaveMarkdownNote || !turn.reply.trim()) return;
    const title = `哈吉汪课堂 · ${
      turn.userText
        .replace(/[#*\n\r]/g, ' ')
        .trim()
        .slice(0, 26) || '代码批改记录'
    }`;
    const source = `# ${title}\n\n> 问题：${turn.userText}\n\n${turn.reply}\n`;
    const ok = await bridge.onSaveMarkdownNote({
      title,
      category: '代码课堂',
      source,
    });
    if (ok) {
      setSavedTurnId(turn.id);
      window.setTimeout(
        () => setSavedTurnId((cur) => (cur === turn.id ? null : cur)),
        1800,
      );
    }
  };

  const handleTriggerAlertAction = (alert: DogProactiveAlert) => {
    onDismissAlert();
    if (alert.quizPrompt) {
      setActiveTab('mentor');
      onSubmitPrompt(alert.quizPrompt);
      return;
    }
    if (alert.taskId) {
      onOpenTask(alert.taskId, alert.taskResource);
      onClose();
      return;
    }
    onNavigateTasksWorkspace();
    onClose();
  };

  const unfinishedBadgeCount =
    sensorSnapshot.unfinishedTasks.length + sensorSnapshot.pendingHabits.length;

  return (
    <section
      ref={bubbleRef}
      className="dog-mentor-bubble"
      role="dialog"
      aria-label="哈吉汪代码老师与学习督导面板"
      style={{ left: `${anchor.left}px`, top: `${anchor.top}px` }}
    >
      {/* Draggable header */}
      <div
        className="dog-bubble-header"
        onPointerDown={handleHeaderPointerDown}
        onPointerMove={handleHeaderPointerMove}
        onPointerUp={handleHeaderPointerUp}
        onPointerCancel={handleHeaderPointerUp}
      >
        <div className="dog-bubble-title-wrap">
          <span className="dog-bubble-dot" aria-hidden="true" />
          <div className="dog-bubble-title-col">
            <div className="dog-bubble-title-line">
              <strong className="dog-bubble-title">哈吉汪 · 代码老师</strong>
              <span className="dog-bubble-state">{behaviorLabel}</span>
            </div>
            <div className="dog-bubble-subline">
              <span>{sensorSnapshot.currentPageLabel}</span>
              <span>·</span>
              <span>
                本页已沉浸{' '}
                {formatDwellDurationZh(sensorSnapshot.currentPageDwellSeconds)}
              </span>
            </div>
          </div>
        </div>

        <div className="dog-bubble-head-actions">
          <button
            type="button"
            className="dog-bubble-icon-btn"
            title="叫哈吉米一起查（转交随身工具 Agent）"
            onClick={() => {
              const lastTurn = turns[turns.length - 1];
              onCallCatHelper(
                lastTurn?.userText
                  ? `哈吉汪刚在和我讨论「${lastTurn.userText.slice(0, 120)}」，请帮我调用当前页面工具深入查证。`
                  : undefined,
              );
            }}
          >
            叫猫 🐱
          </button>
          <button
            type="button"
            className={`dog-bubble-icon-btn${settingsOpen ? ' is-active' : ''}`}
            title="哈吉汪外观、主动强度与老师风格设置"
            aria-expanded={settingsOpen}
            onClick={() => setSettingsOpen((v) => !v)}
          >
            设置
          </button>
          <button
            type="button"
            className="dog-bubble-icon-btn"
            title="收起面板"
            aria-label="收起哈吉汪面板"
            onClick={onClose}
          >
            ×
          </button>
        </div>
      </div>

      {/* Mode tabs */}
      <div className="dog-bubble-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'mentor'}
          className={`dog-tab-btn${activeTab === 'mentor' ? ' is-active' : ''}`}
          onClick={() => setActiveTab('mentor')}
        >
          代码课堂
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'tasks'}
          className={`dog-tab-btn${activeTab === 'tasks' ? ' is-active' : ''}`}
          onClick={() => {
            setActiveTab('tasks');
            onRefreshTasks();
          }}
        >
          任务督导
          {unfinishedBadgeCount > 0 && (
            <span
              className={`dog-tab-badge${sensorSnapshot.overdueCount > 0 ? ' is-urgent' : ''}`}
            >
              {unfinishedBadgeCount}
            </span>
          )}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'focus'}
          className={`dog-tab-btn${activeTab === 'focus' ? ' is-active' : ''}`}
          onClick={() => setActiveTab('focus')}
        >
          专注沉浸
          <span className="dog-tab-meta">
            {formatDwellDurationZh(sensorSnapshot.todayTotalDwellSeconds)}
          </span>
        </button>
      </div>

      {/* Collapsible settings drawer */}
      {settingsOpen && (
        <div className="dog-settings-drawer">
          <div className="dog-setting-row">
            <span className="dog-setting-label">犬种皮肤</span>
            <div className="dog-pill-group">
              {DOG_SKIN_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`dog-pill-btn${prefs.skin === opt.id ? ' is-active' : ''}`}
                  onClick={() =>
                    onUpdatePrefs((prev) => ({ ...prev, skin: opt.id }))
                  }
                >
                  <span
                    className="dog-swatch"
                    style={{ background: opt.swatch }}
                    aria-hidden="true"
                  />
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="dog-setting-row">
            <span className="dog-setting-label">动静性格</span>
            <div className="dog-pill-group">
              {DOG_MOOD_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  title={opt.desc}
                  className={`dog-pill-btn${prefs.mood === opt.id ? ' is-active' : ''}`}
                  onClick={() =>
                    onUpdatePrefs((prev) => ({ ...prev, mood: opt.id }))
                  }
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="dog-setting-row">
            <span className="dog-setting-label">主动强度</span>
            <div className="dog-pill-group">
              {DOG_PROACTIVE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  title={opt.desc}
                  className={`dog-pill-btn${prefs.proactiveLevel === opt.id ? ' is-active' : ''}`}
                  onClick={() =>
                    onUpdatePrefs((prev) => ({
                      ...prev,
                      proactiveLevel: opt.id,
                    }))
                  }
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="dog-setting-row">
            <span className="dog-setting-label">老师风格</span>
            <div className="dog-pill-group">
              {DOG_PERSONA_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  title={opt.desc}
                  className={`dog-pill-btn${prefs.persona === opt.id ? ' is-active' : ''}`}
                  onClick={() =>
                    onUpdatePrefs((prev) => ({ ...prev, persona: opt.id }))
                  }
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="dog-setting-row">
            <span className="dog-setting-label">沉浸提醒</span>
            <div className="dog-pill-group">
              {DWELL_PRESETS.map((preset) => {
                const active =
                  prefs.dwellQuizMinutes === preset.quizMin &&
                  prefs.dwellBreakMinutes === preset.breakMin;
                return (
                  <button
                    key={preset.label}
                    type="button"
                    className={`dog-pill-btn${active ? ' is-active' : ''}`}
                    onClick={() =>
                      onUpdatePrefs((prev) => ({
                        ...prev,
                        dwellQuizMinutes: preset.quizMin,
                        dwellBreakMinutes: preset.breakMin,
                      }))
                    }
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="dog-setting-toggles">
            <label className="dog-toggle-check">
              <input
                type="checkbox"
                checked={prefs.allowChaseCat}
                onChange={(e) =>
                  onUpdatePrefs((prev) => ({
                    ...prev,
                    allowChaseCat: e.target.checked,
                  }))
                }
              />
              <span>允许追哈吉米</span>
            </label>
            <label className="dog-toggle-check">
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
              <span>跨低矮边界</span>
            </label>
            <label className="dog-toggle-check">
              <input
                type="checkbox"
                checked={prefs.showWhispers}
                onChange={(e) =>
                  onUpdatePrefs((prev) => ({
                    ...prev,
                    showWhispers: e.target.checked,
                  }))
                }
              />
              <span>低语气泡</span>
            </label>
          </div>

          <div className="dog-setting-actions">
            <button type="button" className="dog-mini-btn" onClick={onPetDog}>
              摸摸头
            </button>
            <button
              type="button"
              className="dog-mini-btn"
              onClick={onPlayfulHop}
            >
              蹦跶一下
            </button>
            {catEnabled && (
              <button
                type="button"
                className="dog-mini-btn is-accent"
                onClick={onChaseCat}
              >
                去追哈吉米！
              </button>
            )}
          </div>
        </div>
      )}

      {/* Active Proactive Reminder Banner */}
      {activeAlert && (
        <div
          className={`dog-alert-banner is-${activeAlert.kind}`}
          role="status"
        >
          <div className="dog-alert-banner-head">
            <strong>{activeAlert.title}</strong>
            <button
              type="button"
              className="dog-alert-dismiss"
              title="忽略本条提醒"
              onClick={onDismissAlert}
            >
              ×
            </button>
          </div>
          <p className="dog-alert-banner-body">{activeAlert.body}</p>
          <div className="dog-alert-banner-actions">
            <button
              type="button"
              className="dog-alert-primary-btn"
              onClick={() => handleTriggerAlertAction(activeAlert)}
            >
              {activeAlert.primaryActionLabel}
            </button>
            <button
              type="button"
              className="dog-alert-ghost-btn"
              onClick={() => onSnoozeAlert(activeAlert)}
            >
              1 小时后再提醒
            </button>
          </div>
        </div>
      )}

      {/* TAB 1: Code Teacher Mentor Chat */}
      {activeTab === 'mentor' && (
        <>
          <div ref={feedRef} className="dog-bubble-feed">
            {turns.length === 0 ? (
              <div className="dog-bubble-empty">
                <div className="dog-empty-lead">
                  汪！我是你的代码老师「哈吉汪」。我会默默盯着你的未完成任务和页面沉浸时间，随时可以抽查这一页内容或批改你的思路。
                </div>
                <div className="dog-quick-grid">
                  {quickActions.map((act) => (
                    <button
                      key={act.id}
                      type="button"
                      className="dog-quick-card"
                      disabled={isBusy}
                      onClick={() => onSubmitPrompt(act.prompt)}
                    >
                      <span className="dog-quick-label">{act.label}</span>
                      <span className="dog-quick-desc">{act.description}</span>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="dog-turns-list">
                {turns.map((turn) => {
                  const stepsOpen =
                    expandedStepTurns[turn.id] ?? turn.status === 'running';
                  return (
                    <article key={turn.id} className="dog-turn-card">
                      <div className="dog-turn-user">{turn.userText}</div>

                      {turn.steps.length > 0 && (
                        <div className="dog-turn-steps">
                          <button
                            type="button"
                            className="dog-steps-toggle"
                            onClick={() =>
                              setExpandedStepTurns((prev) => ({
                                ...prev,
                                [turn.id]: !stepsOpen,
                              }))
                            }
                          >
                            <span>
                              {turn.status === 'running'
                                ? '备课查证中…'
                                : `已查阅 ${turn.steps.length} 步`}
                            </span>
                            <span>{stepsOpen ? '收起' : '展开'}</span>
                          </button>
                          {stepsOpen && (
                            <div className="dog-steps-list">
                              {turn.steps.map((step) => (
                                <div
                                  key={step.id}
                                  className={`dog-step-row is-${step.status}`}
                                >
                                  <span className="dog-step-dot" />
                                  <span className="dog-step-label">
                                    {step.label}
                                  </span>
                                  {step.summary && (
                                    <span className="dog-step-summary">
                                      {step.summary}
                                    </span>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}

                      {turn.reply && (
                        <div className="dog-turn-reply">
                          <AssistantMessageBlock
                            content={turn.reply}
                            isStreaming={turn.status === 'running'}
                            actions={codeBlockActions}
                          />
                        </div>
                      )}

                      {turn.error && (
                        <div className="dog-turn-error">{turn.error}</div>
                      )}

                      {turn.status !== 'running' && turn.reply && (
                        <div className="dog-turn-footer">
                          <button
                            type="button"
                            className="dog-turn-action"
                            onClick={() =>
                              void handleCopyReply(turn.id, turn.reply)
                            }
                          >
                            {copiedTurnId === turn.id ? '已复制' : '复制'}
                          </button>
                          {bridge?.onSaveMarkdownNote && (
                            <button
                              type="button"
                              className="dog-turn-action"
                              onClick={() => void handleSaveReplyToKb(turn)}
                            >
                              {savedTurnId === turn.id
                                ? '已存代码课堂'
                                : '存知识库'}
                            </button>
                          )}
                          {turn.durationMs !== undefined && (
                            <span className="dog-turn-duration">
                              {(turn.durationMs / 1000).toFixed(1)}s
                            </span>
                          )}
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </div>

          {/* Composer */}
          <div className="dog-composer">
            {turns.length > 0 && (
              <div className="dog-composer-bar">
                <button
                  type="button"
                  className="dog-chip-btn"
                  disabled={isBusy}
                  onClick={() => onSubmitPrompt(quickActions[0].prompt)}
                >
                  再考一题
                </button>
                <button
                  type="button"
                  className="dog-chip-btn"
                  disabled={isBusy}
                  onClick={() =>
                    onSubmitPrompt(
                      '请先不要直接给我最终答案，给我一个最小方向提示让我再想想。',
                    )
                  }
                >
                  给点提示
                </button>
                <button
                  type="button"
                  className="dog-chip-btn is-muted"
                  disabled={isBusy}
                  onClick={onClearHistory}
                >
                  清空课堂
                </button>
              </div>
            )}

            <div className="dog-composer-row">
              <textarea
                ref={inputRef}
                className="dog-composer-input"
                rows={2}
                value={draft}
                placeholder="回答哈吉汪的提问，或贴一段代码让我挑刺 / 考考你…"
                onChange={(e) => setDraft(e.target.value)}
                onCompositionStart={() => {
                  composingRef.current = true;
                }}
                onCompositionEnd={() => {
                  composingRef.current = false;
                }}
                onKeyDown={(e) => {
                  if (
                    e.key === 'Enter' &&
                    !e.shiftKey &&
                    !composingRef.current
                  ) {
                    e.preventDefault();
                    submitCurrentDraft();
                  }
                }}
              />
              {isBusy ? (
                <button
                  type="button"
                  className="dog-send-btn is-stop"
                  onClick={onCancelActive}
                >
                  停止
                </button>
              ) : (
                <button
                  type="button"
                  className="dog-send-btn"
                  disabled={!draft.trim()}
                  onClick={submitCurrentDraft}
                >
                  发送
                </button>
              )}
            </div>
          </div>
        </>
      )}

      {/* TAB 2: Unfinished Tasks & Habits Watchdog */}
      {activeTab === 'tasks' && (
        <div className="dog-panel-scroll">
          <div className="dog-panel-summary-bar">
            <span>
              未完成 <strong>{sensorSnapshot.unfinishedTasks.length}</strong> ·
              超期{' '}
              <strong
                className={
                  sensorSnapshot.overdueCount > 0 ? 'dog-text-danger' : ''
                }
              >
                {sensorSnapshot.overdueCount}
              </strong>{' '}
              · 停滞 <strong>{sensorSnapshot.stalledCount}</strong>
            </span>
            <button
              type="button"
              className="dog-link-btn"
              onClick={() => {
                onNavigateTasksWorkspace();
                onClose();
              }}
            >
              打开任务中心 ↗
            </button>
          </div>

          {sensorSnapshot.unfinishedTasks.length === 0 ? (
            <div className="dog-empty-box">
              太棒了汪！当前没有积压的未完成任务，保持这个好状态！
            </div>
          ) : (
            <div className="dog-task-list">
              {sensorSnapshot.unfinishedTasks.slice(0, 10).map((task) => (
                <div
                  key={task.id}
                  className={`dog-task-item is-${task.urgency}`}
                >
                  <div className="dog-task-main">
                    <span className={`dog-task-tag is-${task.urgency}`}>
                      {task.urgencyLabel}
                    </span>
                    <span className="dog-task-title" title={task.title}>
                      {task.title}
                    </span>
                  </div>
                  <div className="dog-task-meta-row">
                    <span className="dog-task-sub">
                      {task.dueDate ? `截止 ${task.dueDate}` : '未设截止日'}
                      {task.primaryResource
                        ? ` · 关联「${task.primaryResource.title.slice(0, 14)}」`
                        : ''}
                    </span>
                    <button
                      type="button"
                      className="dog-task-go-btn"
                      onClick={() => {
                        onOpenTask(task.id, task.primaryResource);
                        onClose();
                      }}
                    >
                      去处理
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {sensorSnapshot.pendingHabits.length > 0 && (
            <div className="dog-habits-box">
              <div className="dog-section-heading">
                今日待打卡习惯 ({sensorSnapshot.pendingHabits.length})
              </div>
              <div className="dog-habit-chips">
                {sensorSnapshot.pendingHabits.slice(0, 6).map((h) => (
                  <button
                    key={h.id}
                    type="button"
                    className="dog-habit-pill"
                    onClick={() => {
                      onNavigateTasksWorkspace();
                      onClose();
                    }}
                  >
                    ○ {h.title}
                  </button>
                ))}
              </div>
            </div>
          )}

          {sensorSnapshot.unfinishedTasks.length > 0 && (
            <div className="dog-panel-cta-row">
              <button
                type="button"
                className="dog-alert-primary-btn"
                disabled={isBusy}
                onClick={() => {
                  setActiveTab('mentor');
                  onSubmitPrompt(quickActions[3].prompt);
                }}
              >
                让哈吉汪帮我排优先级并拆步骤
              </button>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: Dwell & Focus Breakdown */}
      {activeTab === 'focus' && (
        <div className="dog-panel-scroll">
          <div className="dog-focus-hero">
            <div className="dog-focus-hero-label">当前停留页面</div>
            <div className="dog-focus-hero-page">
              {sensorSnapshot.currentPageLabel}
            </div>
            <div className="dog-focus-hero-metrics">
              <div>
                <span className="dog-metric-num">
                  {formatDwellDurationZh(
                    sensorSnapshot.currentPageDwellSeconds,
                  )}
                </span>
                <span className="dog-metric-cap">本页有效沉浸</span>
              </div>
              <div>
                <span className="dog-metric-num">
                  {formatDwellDurationZh(sensorSnapshot.todayTotalDwellSeconds)}
                </span>
                <span className="dog-metric-cap">今日总专注</span>
              </div>
              <div>
                <span className="dog-metric-num">
                  {prefs.dwellQuizMinutes}m
                </span>
                <span className="dog-metric-cap">抽查阈值</span>
              </div>
            </div>
            <button
              type="button"
              className="dog-alert-primary-btn"
              disabled={isBusy}
              onClick={() => {
                setActiveTab('mentor');
                onSubmitPrompt(quickActions[0].prompt);
              }}
            >
              趁热就这页考考我
            </button>
          </div>

          <div className="dog-section-heading">今日各工作区专注分布</div>
          {sensorSnapshot.workspaceBreakdown.length === 0 ? (
            <div className="dog-empty-box">
              刚刚开始记录今日有效专注时长，切后台或挂机不会虚增计时。
            </div>
          ) : (
            <div className="dog-dwell-bars">
              {sensorSnapshot.workspaceBreakdown.slice(0, 7).map((item) => (
                <div key={item.workspace} className="dog-dwell-row">
                  <div className="dog-dwell-row-head">
                    <span>{item.label}</span>
                    <span>
                      {formatDwellDurationZh(item.activeSeconds)} (
                      {Math.round(item.share * 100)}%)
                    </span>
                  </div>
                  <div className="dog-dwell-track">
                    <div
                      className="dog-dwell-fill"
                      style={{
                        width: `${Math.max(4, Math.round(item.share * 100))}%`,
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
