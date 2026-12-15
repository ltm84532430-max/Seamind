import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { usePreferencesStore } from '../stores/use-preferences-store';
import {
  selectEffectiveSecondaryWorkspace,
  useWorkspaceStore,
} from '../stores/use-workspace-store';
import { formatBadgeCount } from '../tasks/habit-list-model';
import {
  focusDetachedWorkspaceWindow,
  openStandaloneWorkspaceWindow,
  resolveDetachableKey,
  type DetachableWorkspaceKey,
} from './workspace-window';
import {
  RailSettingsIcon,
  RailToggleIcon,
  WorkspaceNavIcon,
} from './PrimaryNavIcons';
import {
  WORKSPACE_NAV_ENTRIES,
  WORKSPACE_NAV_GROUPS,
  type WorkspaceNavEntry,
} from './workspace-registry';

export interface PrimaryNavRailProps {
  pendingHabitCount: number;
  onOpenSettings: () => void;
}

export function PrimaryNavRail({
  pendingHabitCount,
  onOpenSettings,
}: PrimaryNavRailProps) {
  const activeWorkspace = useWorkspaceStore((s) => s.activeWorkspace);
  const lastKnowledgePage = useWorkspaceStore((s) => s.lastKnowledgePage);
  const knowledgeGraphOpen = useWorkspaceStore((s) => s.knowledgeGraphOpen);
  const setKnowledgeGraphOpen = useWorkspaceStore(
    (s) => s.setKnowledgeGraphOpen,
  );
  const universalSplitOpen = useWorkspaceStore((s) => s.universalSplitOpen);
  const secondaryWorkspace = useWorkspaceStore((s) => s.secondaryWorkspace);
  const navRailExpanded = useWorkspaceStore((s) => s.navRailExpanded);
  const dueExamCount = useWorkspaceStore((s) => s.dueExamCount);
  const selectWorkspace = useWorkspaceStore((s) => s.selectWorkspace);
  const toggleNavRail = useWorkspaceStore((s) => s.toggleNavRail);
  const setExamBookFilter = useWorkspaceStore((s) => s.setExamBookFilter);
  const detachedWorkspaces = useWorkspaceStore((s) => s.detachedWorkspaces);
  const markWorkspaceDetached = useWorkspaceStore(
    (s) => s.markWorkspaceDetached,
  );
  const clearWorkspaceDetached = useWorkspaceStore(
    (s) => s.clearWorkspaceDetached,
  );

  const railRef = useRef<HTMLElement | null>(null);
  const suppressClickKeyRef = useRef<string | null>(null);
  const holdTimerRef = useRef<number | null>(null);
  const [tearOffDrag, setTearOffDrag] = useState<{
    entry: WorkspaceNavEntry;
    key: DetachableWorkspaceKey;
    clientX: number;
    clientY: number;
    screenX: number;
    screenY: number;
    readyToDetach: boolean;
    droppedOutsideWindow: boolean;
  } | null>(null);
  const tearOffRef = useRef(tearOffDrag);
  tearOffRef.current = tearOffDrag;

  useEffect(() => {
    if (tearOffDrag) {
      document.body.classList.add('seamind-nav-detaching');
      return () => {
        document.body.classList.remove('seamind-nav-detaching');
      };
    }
    return undefined;
  }, [tearOffDrag]);

  useEffect(() => {
    return () => {
      if (holdTimerRef.current !== null) {
        window.clearTimeout(holdTimerRef.current);
      }
      document.body.classList.remove('seamind-nav-detaching');
    };
  }, []);

  const theme = usePreferencesStore((s) => s.theme);
  const dogPetPrefs = usePreferencesStore((s) => s.dogPetPrefs);
  const hasDogAlert = usePreferencesStore((s) => s.hasDogAlert);

  const effectiveSecondary = selectEffectiveSecondaryWorkspace({
    universalSplitOpen,
    activeWorkspace,
    secondaryWorkspace,
  });
  const universalSplitActive = Boolean(effectiveSecondary);

  const resolveEntryTarget = (entry: WorkspaceNavEntry) =>
    entry.id === 'knowledge' && !entry.knowledgePage
      ? lastKnowledgePage
      : entry.id;

  const matches = (
    entry: WorkspaceNavEntry,
    workspace: typeof activeWorkspace,
  ) =>
    entry.matches.includes(workspace) &&
    (workspace !== 'knowledge' ||
      Boolean(entry.knowledgePage) === knowledgeGraphOpen);

  const activateEntry = (entry: WorkspaceNavEntry, split: boolean) => {
    if (entry.id === 'exams') setExamBookFilter('');
    if (entry.id === 'knowledge')
      setKnowledgeGraphOpen(Boolean(entry.knowledgePage));
    selectWorkspace(resolveEntryTarget(entry), split);
  };

  const detachEntryToWindow = async (
    entry: WorkspaceNavEntry,
    drop: { screenX?: number; screenY?: number; useDropPosition?: boolean },
  ) => {
    const key = resolveDetachableKey(entry);
    const workspace = resolveEntryTarget(entry);
    const knowledgeGraph = Boolean(entry.knowledgePage);
    const res = await openStandaloneWorkspaceWindow({
      workspace,
      key,
      knowledgeGraph,
      label: entry.label,
      theme,
      screenX: drop.screenX,
      screenY: drop.screenY,
      useDropPosition: drop.useDropPosition,
      onDestroyed: (destroyedKey) => {
        clearWorkspaceDetached(destroyedKey, { restoreActive: true });
      },
    });
    if (res.ok && res.windowLabel) {
      markWorkspaceDetached({
        key,
        workspace,
        knowledgeGraph,
        label: entry.label,
        windowLabel: res.windowLabel,
        detachedAt: Date.now(),
      });
    }
  };

  const handleNavPointerDown = (
    event: React.PointerEvent<HTMLButtonElement>,
    entry: WorkspaceNavEntry,
  ) => {
    if (
      event.button !== 0 ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.shiftKey
    ) {
      return;
    }
    const key = resolveDetachableKey(entry);
    const buttonEl = event.currentTarget;
    const pointerId = event.pointerId;
    const startX = event.clientX;
    const startY = event.clientY;
    let lastClientX = event.clientX;
    let lastClientY = event.clientY;
    let lastScreenX = event.screenX;
    let lastScreenY = event.screenY;
    let armed = false;

    const clearHoldTimer = () => {
      if (holdTimerRef.current !== null) {
        window.clearTimeout(holdTimerRef.current);
        holdTimerRef.current = null;
      }
    };

    const computeZones = (cx: number, cy: number) => {
      const railRect = railRef.current?.getBoundingClientRect();
      const railRight = railRect ? railRect.right : 200;
      const outsideWin =
        cx < 0 || cx > window.innerWidth || cy < 0 || cy > window.innerHeight;
      const outsideRail = cx > railRight + 36;
      return {
        readyToDetach: outsideWin || outsideRail,
        droppedOutsideWindow: outsideWin,
      };
    };

    const cleanupListeners = () => {
      clearHoldTimer();
      window.removeEventListener('pointermove', onWindowMove);
      window.removeEventListener('pointerup', onWindowUp);
      window.removeEventListener('pointercancel', onWindowUp);
      try {
        if (buttonEl.hasPointerCapture(pointerId)) {
          buttonEl.releasePointerCapture(pointerId);
        }
      } catch {
        // ignore pointer capture release errors
      }
    };

    const onWindowMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) return;
      lastClientX = moveEvent.clientX;
      lastClientY = moveEvent.clientY;
      lastScreenX = moveEvent.screenX;
      lastScreenY = moveEvent.screenY;
      if (!armed) {
        if (Math.hypot(lastClientX - startX, lastClientY - startY) > 8) {
          cleanupListeners();
        }
        return;
      }
      const { readyToDetach, droppedOutsideWindow } = computeZones(
        lastClientX,
        lastClientY,
      );
      setTearOffDrag({
        entry,
        key,
        clientX: lastClientX,
        clientY: lastClientY,
        screenX: lastScreenX,
        screenY: lastScreenY,
        readyToDetach,
        droppedOutsideWindow,
      });
    };

    const onWindowUp = (upEvent: PointerEvent) => {
      if (upEvent.pointerId !== pointerId) return;
      const finalState = tearOffRef.current;
      const wasArmed = armed;
      cleanupListeners();
      setTearOffDrag(null);
      if (!wasArmed) return;

      suppressClickKeyRef.current = key;
      window.setTimeout(() => {
        if (suppressClickKeyRef.current === key) {
          suppressClickKeyRef.current = null;
        }
      }, 120);

      if (finalState?.readyToDetach) {
        void detachEntryToWindow(entry, {
          screenX: upEvent.screenX || lastScreenX,
          screenY: upEvent.screenY || lastScreenY,
          useDropPosition: finalState.droppedOutsideWindow,
        });
      }
    };

    window.addEventListener('pointermove', onWindowMove);
    window.addEventListener('pointerup', onWindowUp);
    window.addEventListener('pointercancel', onWindowUp);

    clearHoldTimer();
    holdTimerRef.current = window.setTimeout(() => {
      holdTimerRef.current = null;
      armed = true;
      try {
        buttonEl.setPointerCapture(pointerId);
      } catch {
        // ignore pointer capture failures
      }
      const { readyToDetach, droppedOutsideWindow } = computeZones(
        lastClientX,
        lastClientY,
      );
      setTearOffDrag({
        entry,
        key,
        clientX: lastClientX,
        clientY: lastClientY,
        screenX: lastScreenX,
        screenY: lastScreenY,
        readyToDetach,
        droppedOutsideWindow,
      });
    }, 240);
  };

  const getBadge = (
    entry: WorkspaceNavEntry,
  ): {
    text: string;
    ariaLabel: string;
  } | null => {
    if (entry.id === 'exams' && dueExamCount > 0) {
      return {
        text: String(dueExamCount),
        ariaLabel: `${dueExamCount} 份试卷待复习`,
      };
    }
    if (entry.id === 'tasks' && pendingHabitCount > 0) {
      return {
        text: formatBadgeCount(pendingHabitCount),
        ariaLabel: `今日还有 ${pendingHabitCount} 个习惯未打卡`,
      };
    }
    return null;
  };

  return (
    <aside
      ref={railRef}
      className={`primary-nav-rail${navRailExpanded ? ' is-expanded' : ''}`}
      aria-label="主导航栏"
    >
      <div className="primary-nav-head">
        {navRailExpanded && (
          <span className="primary-nav-head-title" aria-hidden="true">
            导航
          </span>
        )}
        <button
          type="button"
          className="primary-nav-collapse-btn"
          aria-expanded={navRailExpanded}
          aria-label={navRailExpanded ? '收起导航栏' : '展开导航栏'}
          data-tooltip={navRailExpanded ? '收起导航栏' : '展开导航栏'}
          title={navRailExpanded ? '收起为极简图标栏' : '展开显示图标与文字'}
          onClick={toggleNavRail}
        >
          <RailToggleIcon expanded={navRailExpanded} size={14} />
        </button>
      </div>

      <nav className="primary-nav-groups" aria-label="工作区">
        {WORKSPACE_NAV_GROUPS.map((group, groupIndex) => {
          const items = WORKSPACE_NAV_ENTRIES.filter(
            (item) => item.group === group.id,
          );
          return (
            <div
              key={group.id}
              className={`primary-nav-group${groupIndex > 0 ? ' has-divider' : ''}`}
              role="group"
              aria-label={group.label}
            >
              {navRailExpanded && (
                <div className="primary-nav-group-label">{group.label}</div>
              )}
              {items.map((entry) => {
                const isPrimary = matches(entry, activeWorkspace);
                const isSecondary = Boolean(
                  effectiveSecondary && matches(entry, effectiveSecondary),
                );
                const detachKey = resolveDetachableKey(entry);
                const isDetached = Boolean(detachedWorkspaces[detachKey]);
                const isTearArmed = tearOffDrag?.key === detachKey;
                const badge = getBadge(entry);
                const tooltipText = isDetached
                  ? `${entry.label} · 已拆分为独立窗口（点击聚焦窗口 · 关闭独立窗口自动归位）`
                  : badge
                    ? `${entry.label} · ${badge.ariaLabel}（长按拖出独立窗口 · 右键/Ctrl+点击右侧分屏）`
                    : `${entry.label}（长按拖出独立窗口 · 右键/Ctrl+点击右侧分屏）`;

                return (
                  <button
                    key={entry.knowledgePage ?? entry.id}
                    type="button"
                    className={`primary-nav-item${isPrimary ? ' is-active' : ''}${isSecondary ? ' is-split-secondary' : ''}${isDetached ? ' is-detached' : ''}${isTearArmed ? ' is-detach-armed' : ''}`}
                    aria-pressed={isPrimary || isSecondary}
                    aria-label={entry.label}
                    data-tooltip={entry.label}
                    title={tooltipText}
                    onPointerDown={(event) =>
                      handleNavPointerDown(event, entry)
                    }
                    onClick={(event) => {
                      if (suppressClickKeyRef.current === detachKey) {
                        suppressClickKeyRef.current = null;
                        event.preventDefault();
                        return;
                      }
                      const forceSplit =
                        event.ctrlKey ||
                        event.metaKey ||
                        event.altKey ||
                        event.shiftKey;
                      if (isDetached && !forceSplit) {
                        void focusDetachedWorkspaceWindow(detachKey).then(
                          (focused) => {
                            if (!focused) {
                              clearWorkspaceDetached(detachKey, {
                                restoreActive: true,
                              });
                            }
                          },
                        );
                        return;
                      }
                      activateEntry(entry, forceSplit);
                    }}
                    onContextMenu={(event) => {
                      event.preventDefault();
                      activateEntry(entry, true);
                    }}
                  >
                    <span className="primary-nav-icon">
                      <WorkspaceNavIcon name={entry.icon} />
                    </span>
                    {navRailExpanded && (
                      <span className="primary-nav-label">{entry.label}</span>
                    )}
                    {isDetached && (
                      <span
                        className="primary-nav-detach-tag"
                        title="已在独立窗口运行"
                      >
                        {navRailExpanded ? '外窗' : '↗'}
                      </span>
                    )}
                    {badge && (
                      <span
                        className="primary-nav-badge"
                        aria-label={badge.ariaLabel}
                      >
                        {badge.text}
                      </span>
                    )}
                    {universalSplitActive && isPrimary && (
                      <span className="primary-nav-split-tag is-left">左</span>
                    )}
                    {universalSplitActive && isSecondary && (
                      <span className="primary-nav-split-tag is-right">右</span>
                    )}
                  </button>
                );
              })}
            </div>
          );
        })}
      </nav>

      <div className="primary-nav-footer" aria-label="设置">
        <button
          type="button"
          className="primary-nav-util-btn primary-nav-settings-entry"
          aria-label="设置"
          data-tooltip="设置"
          title="打开设置中心（左右分屏 · 终端抽屉 · 双宠 · 主题配色 · 模型与更新）"
          onClick={onOpenSettings}
        >
          <span className="primary-nav-icon">
            <RailSettingsIcon />
          </span>
          {navRailExpanded && <span className="primary-nav-label">设置</span>}
          {hasDogAlert && dogPetPrefs.enabled && (
            <span
              className="primary-nav-settings-dot"
              aria-hidden="true"
              title="应用内双宠有待办提醒"
            />
          )}
        </button>
      </div>
      {tearOffDrag &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className={`primary-nav-tear-ghost${tearOffDrag.readyToDetach ? ' is-ready' : ''}`}
            style={{
              left: `${Math.max(12, Math.min(window.innerWidth - 236, tearOffDrag.clientX + 16))}px`,
              top: `${Math.max(12, Math.min(window.innerHeight - 44, tearOffDrag.clientY - 16))}px`,
            }}
            aria-hidden="true"
          >
            <WorkspaceNavIcon name={tearOffDrag.entry.icon} />
            <span className="primary-nav-tear-label">
              {tearOffDrag.entry.label}
            </span>
            <span className="primary-nav-tear-hint">
              {tearOffDrag.readyToDetach
                ? '松手弹出独立窗口'
                : '向右拖出导航栏'}
            </span>
          </div>,
          document.body,
        )}
    </aside>
  );
}
