import { useMemo, useState } from 'react';
import type { CodeLabSourceNotebook } from '../terminal/codelab-live-bridge';
import { buildStaticCodeLogicGraph } from '../terminal/logic-graph/algorithms/static-analyzer';
import type { CodeLogicNode } from '../terminal/logic-graph/domain/types';
import { CodeLogicGraphCanvas } from '../terminal/logic-graph/presentation/CodeLogicGraphCanvas';
import { buildNotebookRenderItems } from '../terminal/terminal-codelab-model';
import { CodePreview } from './CodePreview';
import { DevelopmentFileIcon } from './DevelopmentFileIcon';
import '../terminal/logic-graph/presentation/code-logic-graph.css';

const LANGUAGE_LABEL = {
  python: 'Python',
  sql: 'SQL',
  r: 'R',
  c: 'C',
  cpp: 'C++',
} as const;

const LANGUAGE_FILE = {
  python: 'source.py',
  sql: 'source.sql',
  r: 'source.r',
  c: 'source.c',
  cpp: 'source.cpp',
} as const;

function NotebookLogicGraph({
  notebook,
  scope,
}: {
  notebook: CodeLabSourceNotebook;
  scope: { groupId?: string; title: string };
}) {
  const base = useMemo(
    () =>
      buildStaticCodeLogicGraph({
        ownerKind: notebook.fileId ? 'file' : 'draft',
        ownerId: notebook.fileId ?? notebook.tabId ?? notebook.title,
        title: scope.title,
        cells: notebook.cells,
        scope: scope.groupId ? 'group' : 'file',
        scopeGroupId: scope.groupId,
        direction: 'LR',
      }),
    [notebook, scope],
  );
  const [positions, setPositions] = useState<
    Record<string, { x: number; y: number }>
  >({});
  const [selected, setSelected] = useState<string | null>(null);
  const node = base.nodes.find((item) => item.id === selected);
  const cell = notebook.cells.find((item) => item.id === node?.anchor.cellId);
  const doc = useMemo(
    () => ({
      ...base,
      nodes: base.nodes.map((item) => ({ ...item, ...positions[item.id] })),
    }),
    [base, positions],
  );
  const locate = (item: CodeLogicNode) => setSelected(item.id);

  if (!doc.nodes.length) {
    return <p className="dev-empty">此范围内没有可分析的代码。</p>;
  }

  return (
    <>
      <div className="lg-dock-panel dev-notebook-graph">
        <CodeLogicGraphCanvas
          doc={doc}
          nodeDriftById={{}}
          selectedNodeId={selected}
          cursorCellId={null}
          cursorLine={null}
          cursorFollow={false}
          searchQuery=""
          kindFilter="all"
          onSelectNode={setSelected}
          onLocateNode={locate}
          onCommitNodePosition={(id, x, y) =>
            setPositions((current) => ({ ...current, [id]: { x, y } }))
          }
          onAutoLayout={() => setPositions({})}
        />
      </div>
      {node && cell && (
        <section className="dev-notebook-cell" aria-label="逻辑图源码位置">
          <div className="dev-notebook-cell-heading">
            <strong>{node.title}</strong>
            <span>
              单元格 {node.anchor.cellIndex} · 第 {node.anchor.startLine} 行
            </span>
          </div>
          <CodePreview text={cell.source} line={node.anchor.startLine} />
        </section>
      )}
    </>
  );
}

export function NotebookReference({
  notebook,
  recording,
  onRecord,
}: {
  notebook: CodeLabSourceNotebook;
  recording: boolean;
  onRecord: (groupId?: string) => void;
}) {
  const [scope, setScope] = useState<{
    groupId?: string;
    title: string;
  } | null>(null);
  const items = useMemo(
    () => buildNotebookRenderItems(notebook.cells),
    [notebook.cells],
  );
  const hasCode = notebook.cells.some(
    (cell) => cell.kind === 'code' && cell.source.trim(),
  );

  function renderCell(
    cell: CodeLabSourceNotebook['cells'][number],
    index: number,
  ) {
    return (
      <section className="dev-notebook-cell" key={cell.id}>
        <div className="dev-notebook-cell-heading">
          <DevelopmentFileIcon
            name={
              cell.kind === 'markdown'
                ? 'source.md'
                : LANGUAGE_FILE[cell.language]
            }
          />
          <strong>单元格 {index + 1}</strong>
          <span>
            {cell.kind === 'markdown' ? '文本' : LANGUAGE_LABEL[cell.language]}
          </span>
          {cell.kind === 'code' &&
            cell.language === 'sql' &&
            cell.sqlConnectionId && (
              <span title={cell.sqlConnectionId}>
                {notebook.executionContext?.connections.find(
                  (item) => item.id === cell.sqlConnectionId,
                )?.name ?? cell.sqlConnectionId}
              </span>
            )}
          {cell.kind === 'code' &&
            cell.language === 'sql' &&
            cell.sqlResultVar && (
              <span>
                结果 → <code>{cell.sqlResultVar}</code>
              </span>
            )}
        </div>
        {cell.source && <CodePreview text={cell.source} />}
      </section>
    );
  }

  return (
    <div className="dev-notebook">
      <details className="dev-run-log" open>
        <summary>运行环境与数据绑定</summary>
        <div className="dev-profile-context">
          {notebook.executionContext ? (
            <>
              <div>Python · {notebook.executionContext.python}</div>
              {notebook.executionContext.r && (
                <div>R · {notebook.executionContext.r}</div>
              )}
              {notebook.executionContext.cwd && (
                <div>工作目录 · {notebook.executionContext.cwd}</div>
              )}
              {notebook.executionContext.mountedFiles.length > 0 && (
                <div>
                  挂载 ·{' '}
                  {notebook.executionContext.mountedFiles
                    .map((file) => file.alias)
                    .join('、')}
                </div>
              )}
            </>
          ) : (
            <div>此实验本将使用编辑器当前运行环境。</div>
          )}
          <div>SQL 单元格沿用绑定的连接和结果变量，录制遇到失败时会停止。</div>
        </div>
      </details>
      <div className="dev-toolbar dev-notebook-toolbar">
        {scope ? (
          <>
            <button type="button" onClick={() => setScope(null)}>
              返回源码
            </button>
            <strong>{scope.title}</strong>
            {scope.groupId && (
              <button
                type="button"
                onClick={() => setScope({ title: notebook.title })}
              >
                分析整本
              </button>
            )}
          </>
        ) : (
          <>
            <span>{notebook.cells.length} 个单元格</span>
            <button
              type="button"
              disabled={!hasCode || recording}
              onClick={() => onRecord()}
            >
              运行并录制
            </button>
            <button
              type="button"
              className="dev-accent"
              disabled={!hasCode}
              onClick={() => setScope({ title: notebook.title })}
            >
              分析整本
            </button>
          </>
        )}
      </div>
      {scope ? (
        <NotebookLogicGraph
          key={scope.groupId ?? 'notebook'}
          notebook={notebook}
          scope={scope}
        />
      ) : (
        <div className="dev-notebook-source">
          {notebook.prologueSource && (
            <section className="dev-notebook-cell">
              <div className="dev-notebook-cell-heading">
                <strong>共享前置代码</strong>
              </div>
              <CodePreview text={notebook.prologueSource} />
            </section>
          )}
          {items.map((item) => {
            if (item.kind === 'single')
              return renderCell(item.cell, item.index);
            return (
              <section
                className="dev-notebook-block"
                key={item.cells[0].cell.id}
              >
                <div className="dev-notebook-block-heading">
                  <h3>{item.title}</h3>
                  <span>{item.cells.length} 格</span>
                  <button
                    type="button"
                    title="按顺序执行至区块末尾，包含前置单元格"
                    disabled={
                      recording ||
                      !item.cells.some(
                        ({ cell }) =>
                          cell.kind === 'code' && cell.source.trim(),
                      )
                    }
                    onClick={() => onRecord(item.groupId)}
                  >
                    录制至此区块
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setScope({ groupId: item.groupId, title: item.title })
                    }
                  >
                    分析区块
                  </button>
                </div>
                {item.cells.map(({ cell, index }) => renderCell(cell, index))}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
