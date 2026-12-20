import { useState } from 'react';
import type { FormEvent } from 'react';
import {
  SidebarCollapseButton,
  WorkspaceSidebarRail,
  RailArchiveIcon,
  RailClockIcon,
  RailEyeIcon,
  RailFolderIcon,
  RailInboxIcon,
  RailListIcon,
  RailPlusIcon,
} from '../../components/WorkspaceSidebarRail';
import { countPlanActiveTasks } from '../task-list-model';
import { TASK_TAG_COLORS } from '../types';
import type { LearningPlan, LearningTask, TaskTag } from '../types';
import {
  IconBriefcase,
  IconClock,
  IconFocus,
  IconInbox,
  IconPlus,
} from './TaskIcons';

interface Props {
  showRail: boolean;
  showSidebar: boolean;
  overlay: boolean;
  planFilter: string;
  selectedTagId: string | null;
  pendingHabitCount: number;
  plans: readonly LearningPlan[];
  tags: readonly TaskTag[];
  tasks: readonly LearningTask[];
  todayDueCount: number;
  allCount: number;
  inboxCount: number;
  archivedCount: number;
  savingPlan: boolean;
  savingTag: boolean;
  importBusy: boolean;
  onExpand(): void;
  onToggle(): void;
  onCloseOverlay(): void;
  onSwitchToHabits(): void;
  onSelectScope(scope: string): void;
  onSelectTag(tagId: string | null): void;
  onCreatePlan(title: string): Promise<boolean>;
  onRenamePlan(plan: LearningPlan, title: string): Promise<boolean>;
  onDeletePlan(plan: LearningPlan): void;
  onCreateTag(title: string, color: string): Promise<boolean>;
  onDeleteTag(tag: TaskTag): void;
  onOpenQuickAdd(): void;
  onOpenFocus(): void;
  onOpenImport(): void;
}

export default function TaskSidebar({
  showRail,
  showSidebar,
  overlay,
  planFilter,
  selectedTagId,
  pendingHabitCount,
  plans,
  tags,
  tasks,
  todayDueCount,
  allCount,
  inboxCount,
  archivedCount,
  savingPlan,
  savingTag,
  importBusy,
  onExpand,
  onToggle,
  onCloseOverlay,
  onSwitchToHabits,
  onSelectScope,
  onSelectTag,
  onCreatePlan,
  onRenamePlan,
  onDeletePlan,
  onCreateTag,
  onDeleteTag,
  onOpenQuickAdd,
  onOpenFocus,
  onOpenImport,
}: Props) {
  const [planOpen, setPlanOpen] = useState(false);
  const [newPlan, setNewPlan] = useState('');
  const [renamingPlanId, setRenamingPlanId] = useState<string | null>(null);
  const [renameTitle, setRenameTitle] = useState('');
  const [tagOpen, setTagOpen] = useState(false);
  const [newTag, setNewTag] = useState('');
  const [newTagColor, setNewTagColor] = useState<string>('accent');

  const submitPlan = async (event: FormEvent) => {
    event.preventDefault();
    const t = newPlan.trim();
    if (!t || savingPlan) return;
    if (await onCreatePlan(t)) {
      setNewPlan('');
      setPlanOpen(false);
    }
  };

  const submitRename = async (event: FormEvent, plan: LearningPlan) => {
    event.preventDefault();
    const t = renameTitle.trim();
    if (!t || savingPlan) return;
    if (await onRenamePlan(plan, t)) {
      setRenamingPlanId(null);
      setRenameTitle('');
    }
  };

  const submitTag = async (event: FormEvent) => {
    event.preventDefault();
    const t = newTag.trim();
    if (!t || savingTag) return;
    if (await onCreateTag(t, newTagColor)) {
      setNewTag('');
      setTagOpen(false);
    }
  };

  return (
    <>
      {showRail && (
        <aside
          className="task-sidebar is-collapsed"
          id="task-sidebar-rail"
          aria-label="学习计划导航"
        >
          <WorkspaceSidebarRail
            ariaLabel="已收起的任务导航"
            expandTitle="展开任务侧栏 (Ctrl+B)"
            expandAriaLabel="展开任务侧栏"
            ariaControls="task-sidebar"
            headerHeight={52}
            onExpand={onExpand}
            sections={[
              {
                key: 'filters',
                items: [
                  {
                    key: 'today',
                    label: `今日 (${todayDueCount})`,
                    active: !selectedTagId && planFilter === 'today',
                    icon: <RailClockIcon filled={planFilter === 'today'} />,
                    dot: todayDueCount > 0,
                    onClick: () => onSelectScope('today'),
                  },
                  {
                    key: 'unplanned',
                    label: `收集箱 (${inboxCount})`,
                    active: !selectedTagId && planFilter === 'unplanned',
                    icon: <RailInboxIcon />,
                    onClick: () => onSelectScope('unplanned'),
                  },
                  {
                    key: 'all',
                    label: `全部 (${allCount})`,
                    active: !selectedTagId && planFilter === 'all',
                    icon: <RailListIcon />,
                    onClick: () => onSelectScope('all'),
                  },
                  {
                    key: 'archived',
                    label: `统计与归档 (${archivedCount})`,
                    active: !selectedTagId && planFilter === 'archived',
                    icon: <RailArchiveIcon />,
                    onClick: () => onSelectScope('archived'),
                  },
                  {
                    key: 'focus-mode',
                    label: '打开专注模式 (f)',
                    active: false,
                    icon: <IconFocus size={15} />,
                    onClick: onOpenFocus,
                  },
                ],
              },
              {
                key: 'plans',
                items: plans.map((plan) => ({
                  key: `plan:${plan.id}`,
                  label: `${plan.title} (${countPlanActiveTasks(tasks, plan.id)})`,
                  active: !selectedTagId && planFilter === plan.id,
                  thumb: { name: plan.title, shape: 'square', tone: 'index' },
                  onClick: () => onSelectScope(plan.id),
                })),
              },
            ]}
            footerItems={[
              {
                key: 'new-task',
                label: '快速添加',
                icon: <RailPlusIcon />,
                onClick: onOpenQuickAdd,
              },
              {
                key: 'add-plan',
                label: '新建计划',
                icon: <RailFolderIcon />,
                onClick: () => {
                  setPlanOpen(true);
                  onExpand();
                },
              },
              {
                key: 'import',
                label: '导入计划',
                icon: <RailEyeIcon />,
                disabled: importBusy,
                onClick: onOpenImport,
              },
            ]}
          />
        </aside>
      )}

      {overlay && (
        <button
          type="button"
          tabIndex={-1}
          className="task-sidebar-scrim"
          aria-label="关闭计划导航"
          onClick={onCloseOverlay}
        />
      )}

      {showSidebar && (
        <aside
          className={`t-sidebar${overlay ? ' is-overlay' : ''}`}
          id="task-sidebar"
          aria-label="任务导航"
        >
          <div className="t-sidebar-head">
            <span className="t-sidebar-brand">任务与计划</span>
            <SidebarCollapseButton
              collapsed={false}
              title="收起任务侧栏 (Ctrl+B)"
              ariaLabel="收起任务侧栏"
              ariaControls="task-sidebar"
              className="t-icon-btn"
              onClick={onToggle}
            />
          </div>

          <div
            className="t-sidebar-mode-seg"
            role="tablist"
            aria-label="工作模式"
          >
            <button
              type="button"
              role="tab"
              aria-selected="true"
              className="is-active"
            >
              任务
            </button>
            <button
              type="button"
              role="tab"
              aria-selected="false"
              onClick={onSwitchToHabits}
            >
              习惯{pendingHabitCount > 0 ? ` (${pendingHabitCount})` : ''}
            </button>
          </div>

          <button
            type="button"
            className={`t-nav-item${!selectedTagId && planFilter === 'today' ? ' is-active' : ''}`}
            onClick={() => onSelectScope('today')}
          >
            <span className="t-nav-item-label">
              <IconClock size={14} />
              <span>今日</span>
            </span>
            <span className="t-nav-item-count">{todayDueCount}</span>
          </button>

          <button
            type="button"
            className={`t-nav-item${!selectedTagId && planFilter === 'unplanned' ? ' is-active' : ''}`}
            onClick={() => onSelectScope('unplanned')}
          >
            <span className="t-nav-item-label">
              <IconInbox size={14} />
              <span>收集箱</span>
            </span>
            <span className="t-nav-item-count">{inboxCount}</span>
          </button>

          <button
            type="button"
            className={`t-nav-item${!selectedTagId && planFilter === 'all' ? ' is-active' : ''}`}
            onClick={() => onSelectScope('all')}
          >
            <span className="t-nav-item-label">
              <IconBriefcase size={14} />
              <span>全部任务</span>
            </span>
            <span className="t-nav-item-count">{allCount}</span>
          </button>

          <button
            type="button"
            className={`t-nav-item${!selectedTagId && planFilter === 'archived' ? ' is-active' : ''}`}
            title="专注热力图、电脑使用时长与归档任务"
            onClick={() => onSelectScope('archived')}
          >
            <span className="t-nav-item-label">
              <RailArchiveIcon />
              <span>统计 &amp; 归档</span>
            </span>
            <span className="t-nav-item-count">{archivedCount}</span>
          </button>

          <button
            type="button"
            className="t-nav-item t-nav-item-focus"
            title="开启沉浸或方案B强锁定专注，自动记入热力图"
            onClick={onOpenFocus}
          >
            <span className="t-nav-item-label">
              <IconFocus size={14} />
              <span>专注模式</span>
            </span>
            <span className="t-nav-item-count">f</span>
          </button>

          <div className="t-nav-section-head">
            <span className="t-nav-section-label">计划</span>
            <button
              type="button"
              className="t-section-add"
              aria-label="新建计划"
              onClick={() => setPlanOpen((v) => !v)}
            >
              <IconPlus size={13} />
            </button>
          </div>

          {planOpen && (
            <form
              className="t-sidebar-inline-form"
              onSubmit={(event) => void submitPlan(event)}
            >
              <div className="t-sidebar-inline-row">
                <input
                  className="t-field"
                  style={{ height: 28, flex: 1 }}
                  autoFocus
                  value={newPlan}
                  maxLength={120}
                  placeholder="新计划名称"
                  onChange={(event) => setNewPlan(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Escape') setPlanOpen(false);
                  }}
                />
                <button
                  type="submit"
                  className="t-btn"
                  style={{ height: 28, padding: '0 8px' }}
                  disabled={savingPlan || !newPlan.trim()}
                >
                  加
                </button>
              </div>
            </form>
          )}

          {plans.map((plan) =>
            renamingPlanId === plan.id ? (
              <form
                key={plan.id}
                className="t-sidebar-inline-form"
                onSubmit={(event) => void submitRename(event, plan)}
              >
                <div className="t-sidebar-inline-row">
                  <input
                    className="t-field"
                    style={{ height: 28, flex: 1 }}
                    autoFocus
                    value={renameTitle}
                    onChange={(event) => setRenameTitle(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Escape') setRenamingPlanId(null);
                    }}
                  />
                  <button
                    type="submit"
                    className="t-btn-primary"
                    style={{ height: 28, padding: '0 8px' }}
                  >
                    存
                  </button>
                </div>
              </form>
            ) : (
              <div key={plan.id} className="t-nav-row">
                <button
                  type="button"
                  className={`t-nav-item${!selectedTagId && planFilter === plan.id ? ' is-active' : ''}`}
                  onClick={() => onSelectScope(plan.id)}
                >
                  <span className="t-nav-item-label">
                    <i className="t-tag-dot is-slate" aria-hidden="true" />
                    <span>{plan.title}</span>
                  </span>
                  <span className="t-nav-item-count">
                    {countPlanActiveTasks(tasks, plan.id)}
                  </span>
                </button>
                <div className="t-nav-row-actions">
                  <button
                    type="button"
                    className="t-card-op-btn"
                    title="重命名计划"
                    onClick={() => {
                      setRenamingPlanId(plan.id);
                      setRenameTitle(plan.title);
                    }}
                  >
                    ✎
                  </button>
                  <button
                    type="button"
                    className="t-card-op-btn"
                    title="删除计划"
                    onClick={() => onDeletePlan(plan)}
                  >
                    ×
                  </button>
                </div>
              </div>
            ),
          )}

          <div className="t-nav-section-head">
            <span className="t-nav-section-label">标签</span>
            <button
              type="button"
              className="t-section-add"
              aria-label="新建标签"
              onClick={() => setTagOpen((v) => !v)}
            >
              <IconPlus size={13} />
            </button>
          </div>

          {tagOpen && (
            <form
              className="t-sidebar-inline-form"
              onSubmit={(event) => void submitTag(event)}
            >
              <div className="t-sidebar-inline-row">
                <input
                  className="t-field"
                  style={{ height: 28, flex: 1 }}
                  autoFocus
                  value={newTag}
                  maxLength={40}
                  placeholder="标签名"
                  onChange={(event) => setNewTag(event.target.value)}
                />
                <button
                  type="submit"
                  className="t-btn"
                  style={{ height: 28, padding: '0 8px' }}
                  disabled={savingTag || !newTag.trim()}
                >
                  加
                </button>
              </div>
              <div className="t-tag-colors">
                {TASK_TAG_COLORS.map((color) => (
                  <button
                    key={color.id}
                    type="button"
                    className={`t-tag-swatch${newTagColor === color.id ? ' is-selected' : ''}`}
                    title={color.label}
                    onClick={() => setNewTagColor(color.id)}
                  >
                    <i
                      className={
                        color.id === 'accent'
                          ? 't-tag-dot'
                          : `t-tag-dot is-${color.id}`
                      }
                    />
                  </button>
                ))}
              </div>
            </form>
          )}

          {tags.map((tag) => {
            const count = tasks.filter(
              (t) => !t.archivedAt && (t.tagIds ?? []).includes(tag.id),
            ).length;
            const active = selectedTagId === tag.id;
            return (
              <div key={tag.id} className="t-nav-row">
                <button
                  type="button"
                  className={`t-nav-item${active ? ' is-active' : ''}`}
                  onClick={() => onSelectTag(active ? null : tag.id)}
                >
                  <span className="t-nav-item-label">
                    <i
                      className={
                        tag.color && tag.color !== 'accent'
                          ? `t-tag-dot is-${tag.color}`
                          : 't-tag-dot'
                      }
                    />
                    <span>{tag.title}</span>
                  </span>
                  <span className="t-nav-item-count">{count}</span>
                </button>
                <div className="t-nav-row-actions">
                  <button
                    type="button"
                    className="t-card-op-btn"
                    title="删除标签"
                    onClick={() => onDeleteTag(tag)}
                  >
                    ×
                  </button>
                </div>
              </div>
            );
          })}

          <div className="t-sidebar-footer">
            <button
              type="button"
              className="t-nav-item"
              disabled={importBusy}
              onClick={onOpenImport}
            >
              <span className="t-nav-item-label">
                <RailEyeIcon />
                <span>导入已有计划</span>
              </span>
            </button>
          </div>
        </aside>
      )}
    </>
  );
}
