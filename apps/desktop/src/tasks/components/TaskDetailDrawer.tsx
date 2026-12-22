import { useMemo, useState } from 'react';
import type { FormEvent, RefObject } from 'react';
import { epubBookIdentity, epubProgressKey } from '../../ebook/ebook-storage';
import type { LibrarySnapshot } from '../../library/library';
import { isBilibiliVideoId } from '../../player/bilibili';
import { playerApi } from '../../player/player-api';
import type { WatchState } from '../../player/types';
import { parseYouTubeTarget } from '../../player/video-links';
import { formatCalendarDay } from '../calendar-model';
import {
  resourceProgress,
  TASK_PRIORITY_LABELS,
  taskTargetsReached,
} from '../task-list-model';
import { formatMinuteOfDay, formatMinutesCompact } from '../task-short-syntax';
import {
  computeDateSpanDays,
  formatIntradayRange,
  parseTimeInputToMinute,
} from '../timeline-sync';
import {
  computeCompositeTaskProgress,
  isResourceStepComplete,
} from '../views/TaskTimelineView';
import { TASK_STATUS_NAMES } from '../WorkspaceControls';
import WorkspaceDatePicker from '../WorkspaceDatePicker';
import { IconCheck, IconClose, IconFocus, IconPlay } from './TaskIcons';
import { TASK_RESOURCE_LABELS } from '../types';
import type {
  LearningPlan,
  LearningTask,
  TaskResource,
  TaskResourceKind,
  TaskStatus,
} from '../types';

type ComposerTab = 'subtask' | 'link' | 'doc' | 'ebook' | 'video' | 'other';

interface Props {
  task: LearningTask;
  headingRef: RefObject<HTMLHeadingElement | null>;
  today: string;
  plans: readonly LearningPlan[];
  byId: ReadonlyMap<string, LearningTask>;
  subtasks: readonly LearningTask[];
  library: LibrarySnapshot | null;
  watch: Record<string, WatchState | null | 'error'>;
  busy: boolean;
  onClose(): void;
  onSelectTask(id: string): void;
  onToggleCompletion(task: LearningTask): void;
  onCompleteAndArchive(task: LearningTask): Promise<void>;
  onRestoreTask(task: LearningTask): Promise<void>;
  onChangeStatus(task: LearningTask, status: TaskStatus): void;
  onMoveStartDate(task: LearningTask, date: string | null): void;
  onMoveDate(task: LearningTask, date: string | null): void;
  onUpdateIntradayTime(
    task: LearningTask,
    startMinute: number | null,
    estimateMinutes: number | null,
  ): void;
  onLinkTasks(fromTaskId: string, toTaskId: string): Promise<void>;
  onUnlinkTasks(fromTaskId: string, toTaskId: string): Promise<void>;
  onUpdateResources(
    task: LearningTask,
    resources: TaskResource[],
  ): Promise<void>;
  onCreateSubtask(parent: LearningTask, title: string): Promise<void>;
  onToggleTimer(task: LearningTask): void;
  onEnterFocus(task: LearningTask): void;
  onEdit(task: LearningTask): void;
  onDelete(task: LearningTask): void;
  onOpenResource(task: LearningTask, resource: TaskResource): void;
  onRetryVideoProgress(resourceId: string): void;
  ebookLinkNeedsRepair(resource: TaskResource): boolean;
}

export default function TaskDetailDrawer({
  task,
  headingRef,
  today,
  plans,
  byId,
  subtasks,
  library,
  watch,
  busy,
  onClose,
  onSelectTask,
  onToggleCompletion,
  onCompleteAndArchive,
  onRestoreTask,
  onChangeStatus,
  onMoveStartDate,
  onMoveDate,
  onUpdateIntradayTime,
  onLinkTasks,
  onUnlinkTasks,
  onUpdateResources,
  onCreateSubtask,
  onToggleTimer,
  onEnterFocus,
  onEdit,
  onDelete,
  onOpenResource,
  onRetryVideoProgress,
  ebookLinkNeedsRepair,
}: Props) {
  const planTitle = plans.find((p) => p.id === task.planId)?.title || '收集箱';

  const [composerOpen, setComposerOpen] = useState(false);
  const [composerTab, setComposerTab] = useState<ComposerTab>('subtask');
  const [subtaskInput, setSubtaskInput] = useState('');
  const [pickQuery, setPickQuery] = useState('');
  const [videoInput, setVideoInput] = useState('');
  const [videoTitle, setVideoTitle] = useState('');
  const [otherKind, setOtherKind] = useState<'codelab' | 'literature' | 'math'>(
    'codelab',
  );
  const [otherTitle, setOtherTitle] = useState('');
  const [otherPath, setOtherPath] = useState('');
  const [composerBusy, setComposerBusy] = useState(false);
  const [composerError, setComposerError] = useState('');

  const progress = useMemo(
    () => computeCompositeTaskProgress(task, subtasks, library, watch),
    [task, subtasks, library, watch],
  );

  const filteredDocs = useMemo(() => {
    const docs = library?.documents ?? [];
    const q = pickQuery.trim().toLowerCase();
    const list = q
      ? docs.filter(
          (d) =>
            d.title.toLowerCase().includes(q) ||
            d.relativePath.toLowerCase().includes(q),
        )
      : docs;
    return list.slice(0, 20);
  }, [library?.documents, pickQuery]);

  const filteredBooks = useMemo(() => {
    const books = library?.books ?? [];
    const q = pickQuery.trim().toLowerCase();
    const list = q
      ? books.filter(
          (b) =>
            b.title.toLowerCase().includes(q) ||
            b.relativePath.toLowerCase().includes(q),
        )
      : books;
    return list.slice(0, 20);
  }, [library?.books, pickQuery]);

  const linkableTasks = useMemo(() => {
    const q = pickQuery.trim().toLowerCase();
    const list = Array.from(byId.values()).filter(
      (candidate) =>
        candidate.id !== task.id &&
        !candidate.archivedAt &&
        candidate.status !== 'cancelled' &&
        !task.prerequisiteIds.includes(candidate.id) &&
        (!q || candidate.title.toLowerCase().includes(q)),
    );
    return list.slice(0, 20);
  }, [byId, pickQuery, task.id, task.prerequisiteIds]);

  const spanDays = computeDateSpanDays(task.scheduledDate, task.dueDate);
  const startTimeValue =
    task.scheduledStartMinute != null
      ? formatMinuteOfDay(task.scheduledStartMinute)
      : '';
  const parentTask = task.parentId ? (byId.get(task.parentId) ?? null) : null;

  const handleToggleResourceDone = (index: number) => {
    const target = task.resources[index];
    if (!target) return;
    const currentlyDone = isResourceStepComplete(target, library, watch);
    const nextResources = task.resources.map((r, i) => {
      if (i !== index) return r;
      if (r.targetUnit && r.targetValue) {
        return { ...r, manualValue: currentlyDone ? 0 : r.targetValue };
      }
      return { ...r, manualValue: currentlyDone ? 0 : 1 };
    });
    void onUpdateResources(task, nextResources);
  };

  const handleRemoveResource = (index: number) => {
    const nextResources = task.resources.filter((_, i) => i !== index);
    void onUpdateResources(task, nextResources);
  };

  const attachResource = async (resource: TaskResource) => {
    setComposerError('');
    const duplicate = task.resources.some(
      (r) => r.kind === resource.kind && r.resourceId === resource.resourceId,
    );
    if (duplicate) {
      setComposerError('该反链资源已在组合线图中。');
      return;
    }
    setComposerBusy(true);
    try {
      await onUpdateResources(task, [...task.resources, resource]);
      setPickQuery('');
      setVideoInput('');
      setVideoTitle('');
      setOtherTitle('');
      setOtherPath('');
    } finally {
      setComposerBusy(false);
    }
  };

  const handleAddSubtask = async (event: FormEvent) => {
    event.preventDefault();
    const clean = subtaskInput.trim();
    if (!clean || composerBusy) return;
    setComposerBusy(true);
    setComposerError('');
    try {
      await onCreateSubtask(task, clean);
      setSubtaskInput('');
    } finally {
      setComposerBusy(false);
    }
  };

  const handleAddVideo = async (event: FormEvent) => {
    event.preventDefault();
    const raw = videoInput.trim();
    if (!raw || composerBusy) return;
    setComposerError('');
    const target = parseYouTubeTarget(raw);
    if (!target) {
      setComposerError('请输入有效的 B站 / YouTube 视频链接或 BV 号。');
      return;
    }
    setComposerBusy(true);
    try {
      let videoId = '';
      let startSeconds = 0;
      let resolvedTitle = videoTitle.trim();

      if (target.kind === 'bili-short-url') {
        const res = await playerApi.bilibiliResolveUrl(target.url);
        if (res.target.kind !== 'video') {
          setComposerError('该 B 站短链不是视频链接。');
          return;
        }
        videoId = res.target.videoId;
        startSeconds = res.target.startSeconds;
      } else if (target.kind === 'video') {
        videoId = target.videoId;
        startSeconds = target.startSeconds;
      } else {
        setComposerError('请粘贴具体的视频链接（而非频道或列表）。');
        return;
      }

      if (!resolvedTitle) {
        const shareMatch = /^\s*【([^】]{1,100})】/.exec(raw);
        if (shareMatch) {
          resolvedTitle = shareMatch[1].trim();
        } else if (isBilibiliVideoId(videoId)) {
          resolvedTitle = `B站视频 ${videoId.replace(/^bili:/, '')}`;
        } else {
          resolvedTitle = `视频 ${videoId}`;
        }
      }

      await attachResource({
        kind: 'youtube',
        resourceId: videoId,
        title: resolvedTitle,
        startSeconds: startSeconds > 0 ? startSeconds : null,
      });
    } finally {
      setComposerBusy(false);
    }
  };

  const handleAddOtherResource = async (event: FormEvent) => {
    event.preventDefault();
    const title = otherTitle.trim();
    const path = otherPath.trim() || title;
    if (!title || composerBusy) return;
    await attachResource({
      kind: otherKind,
      resourceId: path,
      title,
      relativePath: otherPath.trim() || null,
      rootPath: library?.rootPath ?? null,
    });
  };

  const resourceKindBadge = (kind: TaskResourceKind, resourceId: string) => {
    if (kind === 'youtube' && isBilibiliVideoId(resourceId)) return 'B站视频';
    return TASK_RESOURCE_LABELS[kind] ?? kind;
  };

  const hasFlowNodes =
    task.prerequisiteIds.length > 0 ||
    task.resources.length > 0 ||
    subtasks.length > 0;

  return (
    <aside className="t-drawer" aria-label="任务详情与组合线图">
      <div className="t-drawer-head">
        <strong className="t-drawer-head-title">
          {task.archivedAt ? '已归档任务' : '任务组合详情'}
        </strong>
        <button
          type="button"
          className="t-icon-btn t-drawer-close-btn"
          aria-label="关闭任务详情"
          title="关闭"
          onClick={onClose}
        >
          <IconClose size={14} />
        </button>
      </div>
      <div className="t-drawer-body">
        {parentTask && (
          <button
            type="button"
            className="t-drawer-parent-pill"
            onClick={() => onSelectTask(parentTask.id)}
          >
            <span>↖ 主任务</span>
            <strong>{parentTask.title}</strong>
          </button>
        )}

        <h2 ref={headingRef} tabIndex={-1} className="t-drawer-title">
          {task.title}
        </h2>

        <div className="t-drawer-actions">
          {task.archivedAt ? (
            <button
              type="button"
              className="t-btn-primary t-drawer-action-btn"
              disabled={busy}
              onClick={() => void onRestoreTask(task)}
            >
              恢复到时间线
            </button>
          ) : (
            <>
              <button
                type="button"
                className="t-btn-primary t-drawer-action-btn"
                disabled={busy}
                onClick={() => void onCompleteAndArchive(task)}
                title="标记完成并自动归档收拢到底部归档区"
              >
                <IconCheck size={12} />
                <span>完成并归档</span>
              </button>
              <button
                type="button"
                className="t-btn t-drawer-action-btn"
                onClick={() => onToggleTimer(task)}
              >
                <IconPlay size={11} />
                <span>计时</span>
              </button>
              <button
                type="button"
                className="t-btn t-drawer-action-btn"
                onClick={() => onEnterFocus(task)}
              >
                <IconFocus size={13} />
                <span>专注</span>
              </button>
            </>
          )}
        </div>

        {/* ---- Vertical Composite Flow Graph (竖向组合线图) ---- */}
        <section className="t-flow-section" aria-label="任务组合线图">
          <div className="t-flow-header">
            <strong>组合线图 · 跨版面反链</strong>
            <div
              style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}
            >
              {progress.total > 0 && (
                <span className="t-flow-progress-label">
                  {progress.done}/{progress.total}
                </span>
              )}
              {!task.archivedAt && (
                <button
                  type="button"
                  className="t-btn"
                  style={{ height: 22, padding: '0 7px', fontSize: 11 }}
                  onClick={() => {
                    setComposerOpen((v) => !v);
                    setComposerError('');
                  }}
                >
                  {composerOpen ? '收起' : '+ 添加节点'}
                </button>
              )}
            </div>
          </div>

          {progress.total > 0 && (
            <div className="t-flow-progress-bar" aria-hidden="true">
              <span style={{ width: `${Math.round(progress.ratio * 100)}%` }} />
            </div>
          )}

          {hasFlowNodes ? (
            <div className="t-flow-spine">
              {/* 1. Prerequisite Nodes */}
              {task.prerequisiteIds.map((preId) => {
                const dep = byId.get(preId);
                const depDone = dep?.status === 'done';
                return (
                  <div
                    key={`dep:${preId}`}
                    className={`t-flow-node${depDone ? ' is-done' : ''}`}
                  >
                    <div className="t-flow-rail">
                      <span
                        className={`t-flow-dot is-dep${depDone ? ' is-done' : ''}`}
                        aria-hidden="true"
                      >
                        {depDone ? '✓' : '↑'}
                      </span>
                      <span className="t-flow-line" aria-hidden="true" />
                    </div>
                    <div className="t-flow-card">
                      <div className="t-flow-card-top">
                        <span className="t-flow-kind-tag">连线</span>
                        {dep ? (
                          <button
                            type="button"
                            className="t-flow-card-title"
                            onClick={() => onSelectTask(preId)}
                            title={dep.title}
                          >
                            {dep.title}
                          </button>
                        ) : (
                          <span className="t-flow-card-meta">
                            前置任务已移除
                          </span>
                        )}
                        {!task.archivedAt && (
                          <button
                            type="button"
                            className="t-flow-card-remove"
                            title="断开连线"
                            aria-label={`断开与 ${dep?.title ?? preId} 的连线`}
                            onClick={() => void onUnlinkTasks(preId, task.id)}
                          >
                            ×
                          </button>
                        )}
                      </div>
                      {dep && (
                        <div className="t-flow-card-foot">
                          <span className="t-flow-card-meta">
                            {dep.parentId ? '子任务' : '主任务'}
                            {dep.scheduledStartMinute != null
                              ? ` · ${formatIntradayRange(dep.scheduledStartMinute, dep.estimateMinutes)}`
                              : ''}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}

              {/* 2. Multi-Workspace Backlink Resource Nodes */}
              {task.resources.map((resource, index) => {
                const done = isResourceStepComplete(resource, library, watch);
                const progText = resourceProgress(
                  resource,
                  library,
                  watch,
                  true,
                );
                return (
                  <div
                    key={`res:${resource.kind}:${resource.resourceId}:${index}`}
                    className={`t-flow-node${done ? ' is-done' : ''}`}
                  >
                    <div className="t-flow-rail">
                      <button
                        type="button"
                        className={`t-flow-dot${done ? ' is-done' : ''}`}
                        disabled={busy || Boolean(task.archivedAt)}
                        title={done ? '取消完成标记' : '勾选完成此反链环节'}
                        aria-pressed={done}
                        onClick={() => handleToggleResourceDone(index)}
                      >
                        {done ? '✓' : index + 1}
                      </button>
                      <span className="t-flow-line" aria-hidden="true" />
                    </div>
                    <div className="t-flow-card">
                      <div className="t-flow-card-top">
                        <span className="t-flow-kind-tag">
                          {resourceKindBadge(
                            resource.kind,
                            resource.resourceId,
                          )}
                        </span>
                        <button
                          type="button"
                          className="t-flow-card-title"
                          title={`打开：${resource.title}`}
                          onClick={() => onOpenResource(task, resource)}
                        >
                          {resource.title}
                        </button>
                        {!task.archivedAt && (
                          <button
                            type="button"
                            className="t-flow-card-remove"
                            title="移除此反链"
                            aria-label={`移除反链 ${resource.title}`}
                            onClick={() => handleRemoveResource(index)}
                          >
                            ×
                          </button>
                        )}
                      </div>
                      <div className="t-flow-card-foot">
                        <span className="t-flow-card-meta">{progText}</span>
                        <div style={{ display: 'inline-flex', gap: 4 }}>
                          {ebookLinkNeedsRepair(resource) && (
                            <button
                              type="button"
                              className="t-flow-open-btn"
                              onClick={() => onEdit(task)}
                            >
                              重绑
                            </button>
                          )}
                          {resource.kind === 'youtube' &&
                            watch[resource.resourceId] === 'error' && (
                              <button
                                type="button"
                                className="t-flow-open-btn"
                                onClick={() =>
                                  onRetryVideoProgress(resource.resourceId)
                                }
                              >
                                重试
                              </button>
                            )}
                          <button
                            type="button"
                            className="t-flow-open-btn"
                            onClick={() => onOpenResource(task, resource)}
                          >
                            打开
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}

              {/* 3. Subtask Nodes */}
              {subtasks.map((sub, idx) => {
                const done = sub.status === 'done';
                return (
                  <div
                    key={`sub:${sub.id}`}
                    className={`t-flow-node${done ? ' is-done' : ''}`}
                  >
                    <div className="t-flow-rail">
                      <button
                        type="button"
                        className={`t-flow-dot${done ? ' is-done' : ''}`}
                        disabled={busy || Boolean(task.archivedAt)}
                        title={done ? '恢复未完成' : '勾选完成此子步骤'}
                        aria-pressed={done}
                        onClick={() => onToggleCompletion(sub)}
                      >
                        {done ? '✓' : task.resources.length + idx + 1}
                      </button>
                      <span className="t-flow-line" aria-hidden="true" />
                    </div>
                    <div className="t-flow-card">
                      <div className="t-flow-card-top">
                        <span className="t-flow-kind-tag">子任务</span>
                        <button
                          type="button"
                          className="t-flow-card-title"
                          onClick={() => onSelectTask(sub.id)}
                          title={`点击编辑「${sub.title}」的时段、反链与连线`}
                        >
                          {sub.title}
                        </button>
                      </div>
                      <div className="t-flow-card-foot">
                        <span className="t-flow-card-meta">
                          {TASK_STATUS_NAMES[sub.status]}
                          {sub.scheduledDate
                            ? ` · ${formatCalendarDay(sub.scheduledDate, false)}`
                            : ''}
                          {sub.scheduledStartMinute != null
                            ? ` ${formatIntradayRange(sub.scheduledStartMinute, sub.estimateMinutes)}`
                            : ''}
                          {sub.resources.length > 0
                            ? ` · ${sub.resources.length}反链`
                            : ''}
                        </span>
                        <button
                          type="button"
                          className="t-flow-open-btn"
                          onClick={() => onSelectTask(sub.id)}
                        >
                          配置
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="t-flow-card-meta" style={{ margin: 0 }}>
              还没有串联的反链或子步骤，点击「+
              添加节点」绑定阅读、视频、编程或知识库文档。
            </p>
          )}

          {/* Inline Backlink & Subtask Composer */}
          {composerOpen && !task.archivedAt && (
            <div className="t-flow-composer">
              <div className="t-flow-composer-tabs" role="tablist">
                {(
                  [
                    ['subtask', '子任务'],
                    ['link', '连线任务'],
                    ['doc', '文档/导图'],
                    ['ebook', '电子书'],
                    ['video', '视频(B站/YT)'],
                    ['other', '编程/论文/数学'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={composerTab === key}
                    className={`t-flow-composer-tab${composerTab === key ? ' is-active' : ''}`}
                    onClick={() => {
                      setComposerTab(key);
                      setComposerError('');
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {composerTab === 'subtask' && (
                <form
                  className="t-flow-composer-row"
                  onSubmit={(e) => void handleAddSubtask(e)}
                >
                  <input
                    type="text"
                    className="t-field"
                    style={{ height: 28, flex: 1 }}
                    placeholder="输入子步骤标题，回车添加…"
                    value={subtaskInput}
                    onChange={(e) => setSubtaskInput(e.target.value)}
                  />
                  <button
                    type="submit"
                    className="t-btn-primary"
                    style={{ height: 28 }}
                    disabled={composerBusy || !subtaskInput.trim()}
                  >
                    添加
                  </button>
                </form>
              )}

              {composerTab === 'link' && (
                <>
                  <input
                    type="text"
                    className="t-field"
                    style={{ height: 28 }}
                    placeholder="搜索要连线的主任务或子任务…"
                    value={pickQuery}
                    onChange={(e) => setPickQuery(e.target.value)}
                  />
                  <div className="t-flow-composer-list">
                    {linkableTasks.length === 0 ? (
                      <span className="t-flow-card-meta">无可连线任务</span>
                    ) : (
                      linkableTasks.map((candidate) => (
                        <button
                          key={candidate.id}
                          type="button"
                          className="t-flow-composer-pick"
                          disabled={composerBusy}
                          onClick={() => {
                            setComposerBusy(true);
                            void onLinkTasks(candidate.id, task.id).finally(
                              () => {
                                setComposerBusy(false);
                                setPickQuery('');
                              },
                            );
                          }}
                        >
                          <span>{candidate.title}</span>
                          <small>
                            {candidate.parentId ? '子任务' : '主任务'}
                          </small>
                        </button>
                      ))
                    )}
                  </div>
                </>
              )}

              {composerTab === 'doc' && (
                <>
                  <input
                    type="text"
                    className="t-field"
                    style={{ height: 28 }}
                    placeholder="搜索知识库文档或导图…"
                    value={pickQuery}
                    onChange={(e) => setPickQuery(e.target.value)}
                  />
                  <div className="t-flow-composer-list">
                    {filteredDocs.length === 0 ? (
                      <span className="t-flow-card-meta">未找到匹配文档</span>
                    ) : (
                      filteredDocs.map((doc) => (
                        <button
                          key={doc.relativePath}
                          type="button"
                          className="t-flow-composer-pick"
                          disabled={composerBusy}
                          onClick={() =>
                            void attachResource({
                              kind: doc.kind === 'mindmap' ? 'mindmap' : 'doc',
                              resourceId: doc.relativePath,
                              title: doc.title,
                              relativePath: doc.relativePath,
                              rootPath: library?.rootPath ?? null,
                            })
                          }
                        >
                          <span>{doc.title}</span>
                          <small>
                            {doc.kind === 'mindmap' ? '导图' : '文档'}
                          </small>
                        </button>
                      ))
                    )}
                  </div>
                </>
              )}

              {composerTab === 'ebook' && (
                <>
                  <input
                    type="text"
                    className="t-field"
                    style={{ height: 28 }}
                    placeholder="搜索本地书库电子书…"
                    value={pickQuery}
                    onChange={(e) => setPickQuery(e.target.value)}
                  />
                  <div className="t-flow-composer-list">
                    {filteredBooks.length === 0 ? (
                      <span className="t-flow-card-meta">未找到匹配电子书</span>
                    ) : (
                      filteredBooks.map((book) => (
                        <button
                          key={book.relativePath}
                          type="button"
                          className="t-flow-composer-pick"
                          disabled={composerBusy}
                          onClick={() =>
                            void attachResource({
                              kind: 'ebook',
                              resourceId: book.relativePath,
                              title: book.title,
                              relativePath: book.relativePath,
                              rootPath: library?.rootPath ?? null,
                              progressKey: epubProgressKey(book),
                              bookId: epubBookIdentity(book.relativePath),
                            })
                          }
                        >
                          <span>{book.title}</span>
                          <small>EPUB</small>
                        </button>
                      ))
                    )}
                  </div>
                </>
              )}

              {composerTab === 'video' && (
                <form
                  style={{ display: 'flex', flexDirection: 'column', gap: 6 }}
                  onSubmit={(e) => void handleAddVideo(e)}
                >
                  <input
                    type="text"
                    className="t-field"
                    style={{ height: 28 }}
                    placeholder="粘贴 B站/YouTube 链接、分享文案或 BV 号"
                    value={videoInput}
                    onChange={(e) => setVideoInput(e.target.value)}
                  />
                  <div className="t-flow-composer-row">
                    <input
                      type="text"
                      className="t-field"
                      style={{ height: 28, flex: 1 }}
                      placeholder="节点显示标题（可选）"
                      value={videoTitle}
                      onChange={(e) => setVideoTitle(e.target.value)}
                    />
                    <button
                      type="submit"
                      className="t-btn-primary"
                      style={{ height: 28 }}
                      disabled={composerBusy || !videoInput.trim()}
                    >
                      绑定
                    </button>
                  </div>
                </form>
              )}

              {composerTab === 'other' && (
                <form
                  style={{ display: 'flex', flexDirection: 'column', gap: 6 }}
                  onSubmit={(e) => void handleAddOtherResource(e)}
                >
                  <div className="t-flow-composer-row">
                    <select
                      className="t-field"
                      style={{ height: 28, width: 108 }}
                      value={otherKind}
                      onChange={(e) =>
                        setOtherKind(
                          e.target.value as 'codelab' | 'literature' | 'math',
                        )
                      }
                    >
                      <option value="codelab">CodeLab 编程</option>
                      <option value="literature">论文阅读</option>
                      <option value="math">数学工坊</option>
                    </select>
                    <input
                      type="text"
                      className="t-field"
                      style={{ height: 28, flex: 1 }}
                      placeholder="节点标题（如：实现矩阵分解）"
                      value={otherTitle}
                      onChange={(e) => setOtherTitle(e.target.value)}
                    />
                  </div>
                  <div className="t-flow-composer-row">
                    <input
                      type="text"
                      className="t-field"
                      style={{ height: 28, flex: 1 }}
                      placeholder="路径或标识（可选）"
                      value={otherPath}
                      onChange={(e) => setOtherPath(e.target.value)}
                    />
                    <button
                      type="submit"
                      className="t-btn-primary"
                      style={{ height: 28 }}
                      disabled={composerBusy || !otherTitle.trim()}
                    >
                      绑定
                    </button>
                  </div>
                </form>
              )}

              {composerError && (
                <p className="t-flow-composer-error" role="alert">
                  {composerError}
                </p>
              )}
            </div>
          )}

          {!task.archivedAt && hasFlowNodes && (
            <button
              type="button"
              className="t-flow-terminal-btn"
              disabled={busy}
              onClick={() => void onCompleteAndArchive(task)}
            >
              <IconCheck size={12} />
              <span>全部完成并归档</span>
            </button>
          )}
        </section>

        {/* ---- Task Metadata ---- */}
        <div className="t-drawer-kv">
          <span className="t-drawer-label">状态</span>
          <select
            className="t-field"
            style={{ height: 28 }}
            value={task.status}
            disabled={busy}
            onChange={(event) =>
              onChangeStatus(task, event.target.value as TaskStatus)
            }
          >
            {Object.entries(TASK_STATUS_NAMES).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
        </div>

        <div className="t-drawer-kv">
          <span className="t-drawer-label">开始日期</span>
          {task.archivedAt ? (
            <span>
              {task.scheduledDate
                ? formatCalendarDay(task.scheduledDate, true)
                : '未设定'}
            </span>
          ) : (
            <WorkspaceDatePicker
              key={`${task.id}:start`}
              label="修改开始日期"
              value={task.scheduledDate ?? null}
              today={today}
              clearable
              disabled={busy}
              onChange={(date) => onMoveStartDate(task, date)}
            />
          )}
        </div>

        <div className="t-drawer-kv">
          <span className="t-drawer-label">截止日期</span>
          {task.archivedAt ? (
            <span>
              {task.dueDate ? formatCalendarDay(task.dueDate, true) : '无'}
            </span>
          ) : (
            <WorkspaceDatePicker
              key={`${task.id}:due`}
              label="修改截止日期"
              value={task.dueDate}
              today={today}
              clearable
              disabled={busy}
              onChange={(date) => onMoveDate(task, date)}
            />
          )}
        </div>

        <div className="t-drawer-kv">
          <span className="t-drawer-label">时间跨度</span>
          <span>
            {spanDays != null ? `共 ${spanDays} 天` : '未限定'}
            {subtasks.length > 0 ? ` · ${subtasks.length} 个关联子任务` : ''}
          </span>
        </div>

        <div className="t-drawer-kv">
          <span className="t-drawer-label">日内时段</span>
          {task.archivedAt ? (
            <span>
              {formatIntradayRange(
                task.scheduledStartMinute,
                task.estimateMinutes,
              ) ?? '未排定'}
            </span>
          ) : (
            <div className="t-drawer-time-row">
              <input
                type="time"
                className="t-field t-drawer-time-input"
                aria-label="日内开始时间 (00:00–24:00)"
                value={startTimeValue}
                disabled={busy}
                onChange={(event) => {
                  const nextMin = parseTimeInputToMinute(event.target.value);
                  onUpdateIntradayTime(
                    task,
                    nextMin,
                    task.estimateMinutes ?? (task.parentId ? 45 : 60),
                  );
                }}
              />
              <div className="t-drawer-duration-wrap">
                <input
                  type="number"
                  className="t-drawer-duration-input"
                  min={15}
                  max={720}
                  step={15}
                  aria-label="时长（分钟）"
                  placeholder="60"
                  value={task.estimateMinutes ?? ''}
                  disabled={busy}
                  onChange={(event) => {
                    const raw = event.target.value.trim();
                    const mins = raw
                      ? Math.max(15, Math.min(720, Number(raw)))
                      : null;
                    if (raw && !Number.isFinite(mins)) return;
                    onUpdateIntradayTime(
                      task,
                      task.scheduledStartMinute ?? null,
                      mins,
                    );
                  }}
                />
                <span className="t-drawer-duration-unit">min</span>
              </div>
            </div>
          )}
        </div>

        <div className="t-drawer-kv">
          <span className="t-drawer-label">所属计划</span>
          <span>{planTitle}</span>
        </div>

        <div className="t-drawer-kv">
          <span className="t-drawer-label">优先级</span>
          <span>
            {TASK_PRIORITY_LABELS[task.priority] ?? `P${task.priority}`}
          </span>
        </div>

        <div className="t-drawer-kv">
          <span className="t-drawer-label">预估 / 实耗</span>
          <span>
            {formatMinutesCompact(task.estimateMinutes) || '未设定'} /{' '}
            {formatMinutesCompact(
              Math.round((task.timeSpentSeconds ?? 0) / 60),
            ) || '0m'}
          </span>
        </div>

        {task.parentId && (
          <div className="t-drawer-kv">
            <span className="t-drawer-label">父任务</span>
            <button
              type="button"
              className="t-link-btn"
              onClick={() => onSelectTask(task.parentId!)}
            >
              {byId.get(task.parentId)?.title ?? '父任务不存在'}
            </button>
          </div>
        )}

        {task.note && (
          <section className="t-drawer-section" aria-label="备注">
            <strong>备注</strong>
            <p
              style={{
                margin: 0,
                whiteSpace: 'pre-wrap',
                color: 'var(--ui-ink-secondary)',
                lineHeight: 1.5,
              }}
            >
              {task.note}
            </p>
          </section>
        )}

        {taskTargetsReached(task, library, watch) &&
          task.status !== 'done' &&
          !task.archivedAt && (
            <div className="t-drawer-resource">
              <span>已达成全部关联资源目标</span>
              <button
                type="button"
                className="t-btn-primary"
                style={{ height: 26, alignSelf: 'flex-start' }}
                onClick={() => void onCompleteAndArchive(task)}
              >
                完成并归档
              </button>
            </div>
          )}

        <div
          className="t-drawer-section"
          style={{ flexDirection: 'row', gap: 8 }}
        >
          <button type="button" className="t-btn" onClick={() => onEdit(task)}>
            完整编辑
          </button>
          <button
            type="button"
            className="t-btn-ghost"
            style={{ color: 'var(--ui-danger)' }}
            onClick={() => onDelete(task)}
          >
            删除任务
          </button>
        </div>
      </div>
    </aside>
  );
}
