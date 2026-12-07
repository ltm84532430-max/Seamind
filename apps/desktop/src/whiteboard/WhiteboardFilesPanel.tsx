import { useState } from 'react';
import {
  RailPlusIcon,
  SidebarCollapseButton,
  WorkspaceSidebarRail,
} from '../components/WorkspaceSidebarRail';
import {
  IconDoc,
  IconMindmap,
  IconPlus,
  IconSearch,
  IconTrash,
} from './WhiteboardIcons';
import type { WhiteboardHierarchyEntry } from './whiteboard-hierarchy';
import type { WhiteboardSummary } from './whiteboard-types';

interface FileRowProps {
  title: string;
  current: boolean;
  kind: 'board' | 'canvas' | 'step';
  onOpen: () => void;
  expanded?: boolean;
  onToggle?: () => void;
  onDelete?: () => void;
}

function CanvasFileRow({
  title,
  current,
  kind,
  onOpen,
  expanded,
  onToggle,
  onDelete,
}: FileRowProps) {
  const FileIcon = kind === 'canvas' ? IconMindmap : IconDoc;
  const action = {
    board: '打开主画布',
    canvas: '打开子画布',
    step: '定位步骤',
  }[kind];
  return (
    <div className={`wb-file-row${current ? ' is-current' : ''}`}>
      {onToggle ? (
        <button
          type="button"
          className="wb-file-disclosure"
          aria-label={`${expanded ? '收起' : '展开'} ${title} 的下级`}
          aria-expanded={expanded}
          onClick={onToggle}
        >
          <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
            <path
              d="m6 4 4 4-4 4"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
      ) : (
        <span className="wb-file-disclosure" aria-hidden="true" />
      )}
      <button
        type="button"
        className="wb-file-open"
        aria-current={current ? 'location' : undefined}
        title={`${action} · ${title}`}
        onClick={onOpen}
      >
        <FileIcon size={14} className="wb-file-icon" />
        <span className="wb-file-name">{title}</span>
      </button>
      {onDelete && (
        <button
          type="button"
          className="wb-file-delete"
          aria-label={`删除 ${title}`}
          title="删除白板"
          onClick={onDelete}
        >
          <IconTrash size={13} />
        </button>
      )}
    </div>
  );
}

interface CanvasFilesProps {
  activeCanvasId?: string;
  selectedNodeIds: string[];
  onOpenCanvas: (path: string[], nodeId?: string) => void;
}

interface CanvasChildrenProps extends CanvasFilesProps {
  entries: WhiteboardHierarchyEntry[];
  folded: ReadonlySet<string>;
  onToggle: (nodeId: string) => void;
  onExpand: (nodeId: string) => void;
}

function CanvasChildren(props: CanvasChildrenProps) {
  const {
    entries,
    activeCanvasId,
    selectedNodeIds,
    folded,
    onToggle,
    onExpand,
  } = props;
  return (
    <ul className="wb-file-children">
      {entries.map(({ node, path, isCanvas, children }) => {
        const expanded = !folded.has(node.id);
        const title = node.title.trim() || '未命名节点';
        const current = isCanvas
          ? node.id === activeCanvasId
          : path.at(-1) === activeCanvasId && selectedNodeIds.includes(node.id);
        return (
          <li key={node.id}>
            <CanvasFileRow
              title={title}
              current={current}
              kind={isCanvas ? 'canvas' : 'step'}
              expanded={expanded}
              onToggle={children.length ? () => onToggle(node.id) : undefined}
              onOpen={() => {
                if (isCanvas) onExpand(node.id);
                props.onOpenCanvas(path, isCanvas ? undefined : node.id);
              }}
            />
            {expanded && children.length > 0 && (
              <CanvasChildren {...props} entries={children} />
            )}
          </li>
        );
      })}
    </ul>
  );
}

interface FilesPanelProps extends CanvasFilesProps {
  collapsed: boolean;
  boards: WhiteboardSummary[];
  activeBoard?: { id: string; title: string };
  entries: WhiteboardHierarchyEntry[];
  loading: boolean;
  onToggleCollapse: () => void;
  onCreate: () => void;
  onOpenBoard: (id: string) => void;
  onDeleteBoard: (board: WhiteboardSummary) => void;
}

export function WhiteboardFilesPanel({
  collapsed,
  boards,
  activeBoard,
  entries,
  loading,
  onToggleCollapse,
  onCreate,
  onOpenBoard,
  onDeleteBoard,
  ...canvasFiles
}: FilesPanelProps) {
  const [query, setQuery] = useState('');
  const [rootCollapsed, setRootCollapsed] = useState(false);
  const [folded, setFolded] = useState<ReadonlySet<string>>(() => new Set());
  const term = query.trim().toLowerCase();
  const files = boards.filter((board) => {
    const title =
      activeBoard?.id === board.id ? activeBoard.title : board.title;
    return `${title} ${board.category}`.toLowerCase().includes(term);
  });

  function toggleBranch(nodeId: string) {
    setFolded((previous) => {
      const next = new Set(previous);
      if (!next.delete(nodeId)) next.add(nodeId);
      return next;
    });
  }

  if (collapsed) {
    return (
      <aside
        className="wb-boards-rail is-collapsed"
        aria-label="已收起的画布文件"
      >
        <WorkspaceSidebarRail
          ariaLabel="已收起的画布文件"
          expandTitle="展开画布文件 (快捷键 Ctrl+B)"
          expandAriaLabel="展开画布文件"
          headerHeight={36}
          onExpand={onToggleCollapse}
          sections={[
            {
              key: 'actions',
              items: [
                {
                  key: 'new-board',
                  label: '新建白板',
                  icon: <RailPlusIcon />,
                  onClick: onCreate,
                },
              ],
            },
            {
              key: 'boards',
              items: boards.map((board) => {
                const isOpen = activeBoard?.id === board.id;
                const title =
                  (isOpen ? activeBoard.title.trim() : board.title.trim()) ||
                  '未命名白板';
                return {
                  key: board.id,
                  label: title,
                  active: isOpen,
                  thumb: {
                    name: title,
                    shape: 'square' as const,
                    tone: 'index' as const,
                  },
                  onClick: () => onOpenBoard(board.id),
                };
              }),
            },
          ]}
        />
      </aside>
    );
  }

  return (
    <aside className="wb-boards-rail" aria-label="画布文件">
      <div className="wb-rail-header">
        <span className="wb-rail-title">画布文件</span>
        <div className="wb-rail-header-actions">
          <button
            type="button"
            className="wb-file-create"
            aria-label="新建白板"
            title="新建白板"
            onClick={onCreate}
          >
            <IconPlus size={14} />
          </button>
          <SidebarCollapseButton
            collapsed={false}
            title="收起画布文件 (快捷键 Ctrl+B)"
            ariaLabel="收起画布文件"
            className="wb-rail-collapse-btn"
            onClick={onToggleCollapse}
          />
        </div>
      </div>
      <div className="wb-file-search">
        <IconSearch size={13} />
        <input
          type="search"
          className="wb-board-search"
          aria-label="搜索画布文件"
          placeholder="搜索画布文件…"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      <ul className="wb-boards-list">
        {files.map((board) => {
          const isOpen = activeBoard?.id === board.id;
          const hasChildren = isOpen && entries.length > 0;
          const title =
            (isOpen ? activeBoard.title.trim() : board.title.trim()) ||
            '未命名白板';
          return (
            <li key={board.id}>
              <CanvasFileRow
                title={title}
                current={isOpen && !canvasFiles.activeCanvasId}
                kind="board"
                expanded={!rootCollapsed}
                onToggle={
                  hasChildren
                    ? () => setRootCollapsed((value) => !value)
                    : undefined
                }
                onOpen={() => {
                  setRootCollapsed(false);
                  setFolded(new Set());
                  onOpenBoard(board.id);
                }}
                onDelete={() => onDeleteBoard(board)}
              />
              {hasChildren && !rootCollapsed && (
                <CanvasChildren
                  {...canvasFiles}
                  entries={entries}
                  folded={folded}
                  onToggle={toggleBranch}
                  onExpand={(nodeId) => {
                    if (folded.has(nodeId)) toggleBranch(nodeId);
                  }}
                />
              )}
            </li>
          );
        })}
        {!files.length && !loading && (
          <li className="wb-files-empty">
            {term ? '没有匹配的画布' : '暂无画布'}
          </li>
        )}
      </ul>
    </aside>
  );
}
