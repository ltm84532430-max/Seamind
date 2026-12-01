import { TopbarMiniPlayer } from '../media/TopbarMiniPlayer';
import {
  selectEffectiveSecondaryWorkspace,
  useWorkspaceStore,
} from '../stores/use-workspace-store';
import type { ActiveWorkspace } from './app-storage';
import { WORKSPACE_SPLIT_OPTIONS } from './workspace-registry';

export interface SlimUtilityBarProps {
  showMindmapSave: boolean;
  saveDisabled: boolean;
  onSaveMindmap: () => void;
  onJumpToMediaSource: (kind: 'video' | 'podcast') => void;
  hasActiveMedia: boolean;
}

export function SlimUtilityBar({
  showMindmapSave,
  saveDisabled,
  onSaveMindmap,
  onJumpToMediaSource,
  hasActiveMedia,
}: SlimUtilityBarProps) {
  const activeWorkspace = useWorkspaceStore((s) => s.activeWorkspace);
  const universalSplitOpen = useWorkspaceStore((s) => s.universalSplitOpen);
  const secondaryWorkspace = useWorkspaceStore((s) => s.secondaryWorkspace);
  const focusedSplitSlot = useWorkspaceStore((s) => s.focusedSplitSlot);
  const setActiveWorkspace = useWorkspaceStore((s) => s.setActiveWorkspace);
  const setSecondaryWorkspace = useWorkspaceStore(
    (s) => s.setSecondaryWorkspace,
  );
  const setUniversalSplitOpen = useWorkspaceStore(
    (s) => s.setUniversalSplitOpen,
  );
  const setFocusedSplitSlot = useWorkspaceStore((s) => s.setFocusedSplitSlot);
  const swapUniversalSplitPanes = useWorkspaceStore(
    (s) => s.swapUniversalSplitPanes,
  );

  const effectiveSecondary = selectEffectiveSecondaryWorkspace({
    universalSplitOpen,
    activeWorkspace,
    secondaryWorkspace,
  });
  const universalSplitActive = Boolean(effectiveSecondary);

  const shouldShow = universalSplitActive || hasActiveMedia || showMindmapSave;

  if (!shouldShow) return null;

  return (
    <header className="topbar slim-utility-bar" aria-label="上下文工具条">
      <div className="slim-utility-left">
        {universalSplitActive && effectiveSecondary && (
          <div
            className="topbar-split-bar"
            role="group"
            aria-label="左右双栏分屏控制"
          >
            <div
              className={`topbar-split-slot is-left${focusedSplitSlot === 'primary' ? ' is-focused' : ''}`}
            >
              <button
                type="button"
                className="topbar-split-slot-label"
                onClick={() => setFocusedSplitSlot('primary')}
                title="将左栏设为当前导航切换目标"
              >
                左
              </button>
              <select
                className="topbar-split-select"
                aria-label="左分屏页面"
                value={activeWorkspace}
                onChange={(event) => {
                  const nextWs = event.target.value as ActiveWorkspace;
                  setFocusedSplitSlot('primary');
                  if (nextWs === effectiveSecondary) {
                    swapUniversalSplitPanes();
                  } else {
                    setActiveWorkspace(nextWs);
                  }
                }}
              >
                {WORKSPACE_SPLIT_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              className="topbar-split-action-btn"
              onClick={swapUniversalSplitPanes}
              title="互换左右分屏页面"
              aria-label="互换左右分屏页面"
            >
              ⇄
            </button>

            <div
              className={`topbar-split-slot is-right${focusedSplitSlot === 'secondary' ? ' is-focused' : ''}`}
            >
              <button
                type="button"
                className="topbar-split-slot-label"
                onClick={() => setFocusedSplitSlot('secondary')}
                title="将右栏设为当前导航切换目标"
              >
                右
              </button>
              <select
                className="topbar-split-select"
                aria-label="右分屏页面"
                value={effectiveSecondary}
                onChange={(event) => {
                  const nextWs = event.target.value as ActiveWorkspace;
                  setFocusedSplitSlot('secondary');
                  if (nextWs === activeWorkspace) {
                    swapUniversalSplitPanes();
                  } else {
                    setSecondaryWorkspace(nextWs);
                  }
                }}
              >
                {WORKSPACE_SPLIT_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              className="topbar-split-action-btn"
              onClick={() => setUniversalSplitOpen(false)}
              title="退出分屏"
              aria-label="退出分屏"
            >
              ×
            </button>
          </div>
        )}
      </div>

      <div className="topbar-media-slot">
        <TopbarMiniPlayer onJumpToSource={onJumpToMediaSource} />
      </div>

      <div className="slim-utility-right">
        {showMindmapSave && (
          <button
            type="button"
            className="save-document-button"
            onClick={onSaveMindmap}
            disabled={saveDisabled}
          >
            保存
          </button>
        )}
      </div>
    </header>
  );
}
