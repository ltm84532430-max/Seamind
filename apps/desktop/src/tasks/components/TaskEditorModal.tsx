import type { FormEvent } from 'react';
import type { LibrarySnapshot } from '../../library/library';
import { collectTaskDescendantIds } from '../task-list-model';
import type { ResourceTargetUnit, TaskResourceDraft } from '../task-list-model';
import { TASK_STATUS_NAMES } from '../WorkspaceControls';
import WorkspaceDatePicker from '../WorkspaceDatePicker';
import { TASK_RESOURCE_LABELS } from '../types';
import type {
  LearningPlan,
  LearningTask,
  TaskInput,
  TaskResource,
  TaskStatus,
} from '../types';

interface Props {
  draft: TaskInput;
  resourceDrafts: readonly TaskResourceDraft[];
  draftError: string;
  saving: boolean;
  today: string;
  plans: readonly LearningPlan[];
  tasks: readonly LearningTask[];
  library: LibrarySnapshot | null;
  onChangeDraft(next: TaskInput): void;
  onAddResource(kind: TaskResource['kind']): void;
  onUpdateResource(key: string, patch: Partial<TaskResourceDraft>): void;
  onRemoveResource(key: string): void;
  onSubmit(event: FormEvent): void;
  onClose(): void;
}

export default function TaskEditorModal({
  draft,
  resourceDrafts,
  draftError,
  saving,
  today,
  plans,
  tasks,
  library,
  onChangeDraft,
  onAddResource,
  onUpdateResource,
  onRemoveResource,
  onSubmit,
  onClose,
}: Props) {
  const excluded = draft.id
    ? collectTaskDescendantIds(tasks, draft.id)
    : new Set<string>();
  const parentCandidates = tasks.filter(
    (item) =>
      !item.archivedAt && item.id !== draft.id && !excluded.has(item.id),
  );
  const prereqCandidates = tasks.filter(
    (item) =>
      item.id !== draft.id && (!draft.planId || item.planId === draft.planId),
  );

  return (
    <div
      className="t-modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !saving) onClose();
      }}
    >
      <form
        className="t-modal"
        onSubmit={onSubmit}
        role="dialog"
        aria-modal="true"
        aria-label={draft.id ? '编辑任务' : '新建任务'}
      >
        <div className="t-modal-head">
          <strong>{draft.id ? '编辑任务' : '新建任务'}</strong>
          <button
            type="button"
            className="t-btn-ghost"
            disabled={saving}
            onClick={onClose}
          >
            关闭
          </button>
        </div>

        <div className="t-modal-body">
          <label className="t-form-label">
            标题
            <input
              className="t-field"
              value={draft.title}
              autoFocus
              required
              maxLength={240}
              onChange={(event) =>
                onChangeDraft({ ...draft, title: event.target.value })
              }
            />
          </label>

          <div className="t-form-grid">
            <label className="t-form-label">
              计划
              <select
                className="t-field"
                value={draft.planId ?? ''}
                onChange={(event) =>
                  onChangeDraft({
                    ...draft,
                    planId: event.target.value || null,
                  })
                }
              >
                <option value="">收集箱</option>
                {plans.map((plan) => (
                  <option key={plan.id} value={plan.id}>
                    {plan.title}
                  </option>
                ))}
              </select>
            </label>
            <div className="t-form-label">
              <span>截止日期</span>
              <WorkspaceDatePicker
                label="截止日期"
                value={draft.dueDate ?? null}
                today={today}
                clearable
                onChange={(date) => onChangeDraft({ ...draft, dueDate: date })}
              />
            </div>
          </div>

          <div className="t-form-grid-3">
            <label className="t-form-label">
              状态
              <select
                className="t-field"
                value={draft.status}
                onChange={(event) =>
                  onChangeDraft({
                    ...draft,
                    status: event.target.value as TaskStatus,
                  })
                }
              >
                {Object.entries(TASK_STATUS_NAMES).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="t-form-label">
              优先级
              <select
                className="t-field"
                value={draft.priority}
                onChange={(event) =>
                  onChangeDraft({
                    ...draft,
                    priority: Number(event.target.value),
                  })
                }
              >
                <option value={0}>普通</option>
                <option value={1}>低</option>
                <option value={2}>中</option>
                <option value={3}>高</option>
              </select>
            </label>
            <label className="t-form-label">
              预估时长 (分钟)
              <input
                type="number"
                min={1}
                max={10080}
                className="t-field"
                value={draft.estimateMinutes ?? ''}
                placeholder="例如 45"
                onChange={(event) =>
                  onChangeDraft({
                    ...draft,
                    estimateMinutes: event.target.value
                      ? Number(event.target.value)
                      : null,
                  })
                }
              />
            </label>
          </div>

          <label className="t-form-label">
            父任务
            <select
              className="t-field"
              value={draft.parentId ?? ''}
              onChange={(event) =>
                onChangeDraft({
                  ...draft,
                  parentId: event.target.value || null,
                })
              }
            >
              <option value="">无（顶级任务）</option>
              {parentCandidates.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.title}
                </option>
              ))}
            </select>
          </label>

          <div className="t-form-label">
            <span>关联资源</span>
            <div className="t-res-add-bar">
              {(
                [
                  'ebook',
                  'youtube',
                  'doc',
                  'mindmap',
                  'math',
                  'literature',
                  'codelab',
                ] as const
              ).map((kind) => (
                <button
                  key={kind}
                  type="button"
                  className="t-btn"
                  style={{ height: 26, padding: '0 9px', fontSize: 11 }}
                  onClick={() => onAddResource(kind)}
                >
                  + {TASK_RESOURCE_LABELS[kind]}
                </button>
              ))}
            </div>
          </div>

          {resourceDrafts.map((item) => (
            <div key={item.key} className="t-res-card">
              <div className="t-res-card-head">
                <strong style={{ fontSize: 12 }}>
                  {TASK_RESOURCE_LABELS[item.kind]}
                </strong>
                <button
                  type="button"
                  className="t-btn-ghost"
                  onClick={() => onRemoveResource(item.key)}
                >
                  移除
                </button>
              </div>
              {item.kind === 'ebook' ? (
                <div className="t-form-grid">
                  <select
                    className="t-field"
                    value={item.bookPath}
                    onChange={(event) =>
                      onUpdateResource(item.key, {
                        bookPath: event.target.value,
                      })
                    }
                  >
                    <option value="">选择书籍</option>
                    {library?.books.map((book) => (
                      <option key={book.relativePath} value={book.relativePath}>
                        {book.title}
                      </option>
                    ))}
                  </select>
                  <input
                    className="t-field"
                    value={item.chapterHref}
                    placeholder="章节链接（可选）"
                    onChange={(event) =>
                      onUpdateResource(item.key, {
                        chapterHref: event.target.value,
                      })
                    }
                  />
                </div>
              ) : item.kind === 'youtube' ? (
                <div className="t-form-grid">
                  <input
                    className="t-field"
                    value={item.videoInput}
                    placeholder="YouTube 链接或 ID"
                    onChange={(event) =>
                      onUpdateResource(item.key, {
                        videoInput: event.target.value,
                      })
                    }
                  />
                  <input
                    type="number"
                    min={0}
                    className="t-field"
                    value={item.startSeconds}
                    placeholder="起始秒数"
                    onChange={(event) =>
                      onUpdateResource(item.key, {
                        startSeconds: event.target.value,
                      })
                    }
                  />
                </div>
              ) : (
                <div className="t-form-grid">
                  <input
                    className="t-field"
                    value={item.refPath}
                    placeholder={`${TASK_RESOURCE_LABELS[item.kind]}相对路径或 ID`}
                    onChange={(event) =>
                      onUpdateResource(item.key, {
                        refPath: event.target.value,
                      })
                    }
                  />
                  <input
                    className="t-field"
                    value={item.refTitle}
                    placeholder="显示标题（可选）"
                    onChange={(event) =>
                      onUpdateResource(item.key, {
                        refTitle: event.target.value,
                      })
                    }
                  />
                </div>
              )}
              {(item.kind === 'ebook' || item.kind === 'youtube') && (
                <div className="t-form-grid">
                  <select
                    className="t-field"
                    value={item.targetUnit}
                    onChange={(event) =>
                      onUpdateResource(item.key, {
                        targetUnit: event.target.value as ResourceTargetUnit,
                      })
                    }
                  >
                    <option value="">无定量目标</option>
                    {item.kind === 'ebook' ? (
                      <>
                        <option value="chapters">章节</option>
                        <option value="words">字数</option>
                      </>
                    ) : (
                      <option value="seconds">秒</option>
                    )}
                  </select>
                  <input
                    type="number"
                    min={1}
                    className="t-field"
                    disabled={!item.targetUnit}
                    value={item.targetValue}
                    placeholder="目标数值"
                    onChange={(event) =>
                      onUpdateResource(item.key, {
                        targetValue: event.target.value,
                      })
                    }
                  />
                </div>
              )}
            </div>
          ))}

          <label className="t-form-label">
            备注
            <textarea
              className="t-textarea"
              value={draft.note ?? ''}
              onChange={(event) =>
                onChangeDraft({ ...draft, note: event.target.value })
              }
            />
          </label>

          {prereqCandidates.length > 0 && (
            <div className="t-form-label">
              <span>前置依赖任务</span>
              <div className="t-prereq-box">
                {prereqCandidates.map((item) => (
                  <label key={item.id} className="t-prereq-item">
                    <input
                      type="checkbox"
                      checked={draft.prerequisiteIds.includes(item.id)}
                      onChange={(event) =>
                        onChangeDraft({
                          ...draft,
                          prerequisiteIds: event.target.checked
                            ? [...draft.prerequisiteIds, item.id]
                            : draft.prerequisiteIds.filter(
                                (id) => id !== item.id,
                              ),
                        })
                      }
                    />
                    <span>{item.title}</span>
                  </label>
                ))}
              </div>
            </div>
          )}

          {draftError && (
            <div
              className="t-notice is-error"
              role="alert"
              style={{ margin: 0 }}
            >
              {draftError}
            </div>
          )}
        </div>

        <div className="t-modal-foot">
          <button
            type="button"
            className="t-btn"
            disabled={saving}
            onClick={onClose}
          >
            取消
          </button>
          <button
            type="submit"
            className="t-btn-primary"
            disabled={saving || !draft.title.trim()}
          >
            {saving ? '保存中…' : '保存任务'}
          </button>
        </div>
      </form>
    </div>
  );
}
