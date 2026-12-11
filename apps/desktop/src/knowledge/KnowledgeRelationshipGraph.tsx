import { useMemo, useState } from 'react';
import { libraryApi } from '../library/library-api';
import type { KnowledgeDocumentLocation } from './knowledge-document-location';
import {
  normalizeGraphPath,
  queryGraph,
  type DocumentNode,
  type GraphFilters,
} from './knowledge-graph-index';
import {
  relationshipFileId,
  type RelationshipTarget,
} from './knowledge-relationship-model';
import { VaultGraphCanvas, type VisualGraphEdge } from './VaultGraphCanvas';
import { useVaultGraph } from './vault-graph-store';
import type { InlineGraphConfig } from './inline-graph-config';
import './knowledge-relationship-graph.css';

interface GraphProps {
  active?: boolean;
  focusedPath?: string;
  onOpen(target: RelationshipTarget): void;
  inline?: InlineGraphConfig;
  inlineInstance?: string;
}

export function KnowledgeRelationshipGraph({
  active = true,
  focusedPath,
  onOpen,
  inline,
  inlineInstance,
}: GraphProps) {
  const {
    index,
    loading,
    failedPaths,
    exclusions,
    plans,
    showAttachments,
    store,
  } = useVaultGraph();
  const [scope, setScope] = useState<'global' | 'local'>(
    inline?.scope ?? 'global',
  );
  const [depth, setDepth] = useState(inline?.depth ?? 1);
  const [direction, setDirection] = useState<GraphFilters['direction']>(
    inline && inline.showIncoming !== inline.showOutgoing
      ? inline.showIncoming
        ? 'incoming'
        : 'outgoing'
      : 'all',
  );
  const [search, setSearch] = useState('');
  const [folder, setFolder] = useState<string>();
  const [tag, setTag] = useState('');
  const [nodeType, setNodeType] = useState<GraphFilters['type']>();
  const [orphans, setOrphans] = useState<GraphFilters['orphans']>(
    inline?.showOrphans === false ? 'hide' : 'include',
  );
  const [showPlans, setShowPlans] = useState(false);
  const [planning, setPlanning] = useState(false);
  const [showEdges, setShowEdges] = useState(true);
  const [showArrows, setShowArrows] = useState(true);
  const [nodeSize, setNodeSize] = useState(1);
  const [groupBy, setGroupBy] = useState<'folder' | 'tag' | 'type'>('folder');
  const [paused, setPaused] = useState(false);
  const [relayout, setRelayout] = useState(0);
  const [recenter, setRecenter] = useState(0);
  const [centerPath, setCenterPath] = useState<string>();
  const [selectedId, setSelectedId] = useState<string>();
  const [edgeId, setEdgeId] = useState<string>();
  const [detail, setDetail] = useState<'file' | 'edge' | 'unresolved'>();
  const [notice, setNotice] = useState('');
  const [settings, setSettings] = useState(false);

  const activePath = focusedPath ? normalizeGraphPath(focusedPath) : undefined;
  const activeId = activePath ? index.byPath.get(activePath)?.id : undefined;
  const configuredPath =
    inline && inline.center !== 'current'
      ? normalizeGraphPath(inline.center)
      : undefined;
  const center = index.byPath.get(
    centerPath ?? configuredPath ?? activePath ?? '',
  );
  const nodes = useMemo(() => [...index.nodes.values()], [index.nodes]);
  const groups = useMemo(
    () => ({
      folders: [...new Set(nodes.map((node) => node.folder))].sort((a, b) =>
        a.localeCompare(b),
      ),
      tags: [...new Set(nodes.flatMap((node) => node.tags))].sort((a, b) =>
        a.localeCompare(b),
      ),
    }),
    [nodes],
  );
  const view = useMemo(() => {
    if (scope === 'local' && !center) return { nodes: [], edges: [] };
    if (inline && !inline.showIncoming && !inline.showOutgoing) {
      return { nodes: center ? [center] : [], edges: [] };
    }
    return queryGraph(
      index,
      {
        direction,
        search,
        folder,
        tag,
        type: nodeType,
        orphans,
        attachments: showAttachments,
      },
      scope === 'local' ? center?.id : activeId,
      scope === 'local' ? depth : undefined,
    );
  }, [
    index,
    scope,
    center,
    activeId,
    depth,
    direction,
    search,
    folder,
    tag,
    nodeType,
    orphans,
    showAttachments,
    inline,
  ]);
  const cache = useMemo(
    () =>
      store?.layout(inline ? 'inline:' + inlineInstance : scope) ?? {
        points: new Map(),
      },
    [store, inline, inlineInstance, scope],
  );
  const selected = selectedId ? index.nodes.get(selectedId) : undefined;
  const visibleIds = useMemo(
    () => new Set(view.nodes.map(({ id }) => id)),
    [view.nodes],
  );
  const visualView = useMemo(() => {
    if (!showPlans) return view;
    const byOwner = new Map(
      nodes.map((node) => [relationshipFileId(node.path), node.id]),
    );
    const planById = new Map(plans.map((plan) => [plan.id, plan]));
    const edges: VisualGraphEdge[] = plans.flatMap((plan) => {
      const ancestor = planById.get(plan.parentId);
      const sourceId = byOwner.get(
        ancestor
          ? relationshipFileId(ancestor.target.path)
          : plan.parentId.split('/heading:', 1)[0],
      );
      const targetId = index.byPath.get(plan.target.path)?.id;
      if (
        !sourceId ||
        !targetId ||
        !visibleIds.has(sourceId) ||
        !visibleIds.has(targetId)
      )
        return [];
      return [
        {
          id: plan.id,
          sourceId,
          targetId,
          type: 'wikilink',
          weight: 1,
          occurrences: [],
          planTitle: plan.title,
        },
      ];
    });
    return { nodes: view.nodes, edges: [...view.edges, ...edges] };
  }, [index, nodes, plans, showPlans, view, visibleIds]);
  const edge: VisualGraphEdge | undefined = edgeId
    ? (visualView.edges.find((item) => item.id === edgeId) ??
      index.edges.find((item) => item.id === edgeId))
    : undefined;
  const unresolved = index.unresolvedLinks.filter((item) =>
    visibleIds.has(item.sourceId),
  );

  async function openSystemFile(node: DocumentNode, reveal: boolean) {
    try {
      await libraryApi.openGraphFile({ relativePath: node.path, reveal });
      setNotice('');
    } catch (error) {
      setNotice(String(error));
    }
  }

  function openFile(node: DocumentNode, location?: KnowledgeDocumentLocation) {
    setSelectedId(node.id);
    if (node.type === 'attachment') void openSystemFile(node, false);
    else onOpen({ path: node.path, location });
  }

  function openNode(node: DocumentNode) {
    if (scope === 'local' && center && node.id !== center.id) {
      const outgoing = index.outgoingIndex
        .get(center.id)
        ?.find((item) => item.targetId === node.id);
      const anchor = outgoing?.occurrences.find(
        (item) => item.heading || item.blockId,
      );
      if (anchor) {
        openFile(node, {
          kind: 'anchor',
          anchor: anchor.blockId ? '^' + anchor.blockId : anchor.heading!,
        });
        return;
      }
      const citation = index.incomingIndex
        .get(center.id)
        ?.find((item) => item.sourceId === node.id)?.occurrences[0];
      if (citation) {
        openFile(node, {
          kind: 'line',
          lineIndex: citation.line,
          context: citation.context,
        });
        return;
      }
    }
    openFile(node);
  }

  function inspectFile(node: DocumentNode) {
    setSelectedId(node.id);
    setNotice('');
    setDetail('file');
  }

  function inspectEdge(item: VisualGraphEdge) {
    setEdgeId(item.id);
    setDetail('edge');
  }

  const readScope = inline
    ? '正文关系图'
    : scope === 'global'
      ? '全局图谱'
      : '局部图谱';
  return (
    <section
      className={'vault-graph' + (inline ? ' is-inline' : '')}
      aria-label={readScope}
    >
      <header className="vault-graph-toolbar">
        {inline ? (
          <strong>关系图谱</strong>
        ) : (
          <div className="vault-graph-tabs" role="group" aria-label="图谱范围">
            <button
              type="button"
              aria-pressed={scope === 'global'}
              onClick={() => {
                setScope('global');
                setDetail(undefined);
              }}
            >
              全局
            </button>
            <button
              type="button"
              aria-pressed={scope === 'local'}
              onClick={() => {
                setScope('local');
                setDetail(undefined);
              }}
            >
              局部
            </button>
          </div>
        )}
        {scope === 'local' && (
          <label>
            深度{' '}
            <select
              aria-label="关联深度"
              value={depth}
              onChange={(e) => setDepth(Number(e.target.value))}
            >
              {[1, 2, 3, 4, 5].map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </label>
        )}
        <select
          aria-label="链接方向"
          value={direction}
          disabled={scope === 'global' && !activeId}
          onChange={(e) =>
            setDirection(e.target.value as GraphFilters['direction'])
          }
        >
          <option value="all">全部链接</option>
          <option value="incoming">入链</option>
          <option value="outgoing">出链</option>
        </select>
        {!inline && (
          <input
            type="search"
            aria-label="搜索图谱文件"
            placeholder="搜索文件、路径或标签"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        )}
        {!inline && (
          <button
            type="button"
            aria-expanded={settings}
            onClick={() => setSettings(!settings)}
          >
            筛选与设置
          </button>
        )}
        <button
          type="button"
          disabled={!activeId}
          onClick={() => {
            setCenterPath(undefined);
            setSelectedId(activeId);
            setRecenter((n) => n + 1);
          }}
        >
          定位当前文件
        </button>
        <button
          type="button"
          aria-pressed={paused}
          onClick={() => setPaused(!paused)}
        >
          {paused ? '继续布局' : '暂停布局'}
        </button>
        {!inline && (
          <button
            type="button"
            onClick={() => {
              setPaused(false);
              setRelayout((n) => n + 1);
            }}
          >
            重新布局
          </button>
        )}
      </header>
      {settings && !inline && (
        <div className="vault-graph-filters" aria-label="图谱设置">
          <label>
            文件夹{' '}
            <select
              aria-label="文件夹筛选"
              value={folder ?? '*'}
              onChange={(e) =>
                setFolder(e.target.value === '*' ? undefined : e.target.value)
              }
            >
              <option value="*">全部</option>
              {groups.folders.map((name) => (
                <option key={name} value={name}>
                  {name || '根目录'}
                </option>
              ))}
            </select>
          </label>
          <label>
            标签{' '}
            <select
              aria-label="标签筛选"
              value={tag}
              onChange={(e) => setTag(e.target.value)}
            >
              <option value="">全部</option>
              {groups.tags.map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
          </label>
          <label>
            文件类型{' '}
            <select
              aria-label="文件类型"
              value={nodeType ?? ''}
              onChange={(e) =>
                setNodeType(
                  (e.target.value as GraphFilters['type']) || undefined,
                )
              }
            >
              <option value="">全部</option>
              <option value="doc">文档</option>
              <option value="mindmap">导图</option>
              <option value="attachment">附件</option>
            </select>
          </label>
          <label>
            孤立文件{' '}
            <select
              aria-label="孤立文件"
              value={orphans}
              onChange={(e) =>
                setOrphans(e.target.value as GraphFilters['orphans'])
              }
            >
              <option value="include">显示</option>
              <option value="only">只显示孤立文件</option>
              <option value="hide">隐藏</option>
            </select>
          </label>
          <label>
            <input
              type="checkbox"
              checked={showAttachments}
              onChange={(e) => store?.setAttachments(e.target.checked)}
            />
            附件
          </label>
          {plans.length > 0 && (
            <label>
              <input
                type="checkbox"
                checked={showPlans}
                onChange={(e) => setShowPlans(e.target.checked)}
              />
              规划关系
            </label>
          )}
          <button
            type="button"
            disabled={!activeId || nodes.length < 2}
            aria-expanded={planning}
            onClick={() => setPlanning(!planning)}
          >
            添加规划关系
          </button>
          <label>
            <input
              type="checkbox"
              checked={showEdges}
              onChange={(e) => setShowEdges(e.target.checked)}
            />
            关系线
          </label>
          <label>
            <input
              type="checkbox"
              checked={showArrows}
              onChange={(e) => setShowArrows(e.target.checked)}
            />
            方向箭头
          </label>
          <label>
            节点大小{' '}
            <input
              type="range"
              aria-label="节点大小"
              min="0.6"
              max="2"
              step="0.1"
              value={nodeSize}
              onChange={(e) => setNodeSize(e.target.valueAsNumber)}
            />
          </label>
          <label>
            节点着色{' '}
            <select
              aria-label="节点着色"
              value={groupBy}
              onChange={(e) => setGroupBy(e.target.value as typeof groupBy)}
            >
              <option value="folder">文件夹</option>
              <option value="tag">标签</option>
              <option value="type">类型</option>
            </select>
          </label>
          <form
            key={JSON.stringify(exclusions)}
            className="vault-graph-exclusions"
            onSubmit={(event) => {
              event.preventDefault();
              const data = new FormData(event.currentTarget);
              const paths = (field: string) =>
                String(data.get(field) ?? '')
                  .split(/\r?\n/)
                  .map((part) => part.trim())
                  .filter(Boolean);
              store?.setExclusions({
                folders: paths('folders'),
                files: paths('files'),
              });
            }}
          >
            <label>
              排除目录{' '}
              <textarea
                name="folders"
                aria-label="排除目录"
                defaultValue={exclusions.folders.join('\n')}
                rows={2}
                placeholder="相对路径，每行一项"
              />
            </label>
            <label>
              排除文件{' '}
              <textarea
                name="files"
                aria-label="排除文件"
                defaultValue={exclusions.files.join('\n')}
                rows={2}
                placeholder="相对路径，每行一项"
              />
            </label>
            <button type="submit">应用排除</button>
          </form>
        </div>
      )}
      {settings && planning && activePath && (
        <form
          className="vault-graph-filters"
          onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            const title = String(data.get('title') ?? '').trim();
            const path = String(data.get('path') ?? '');
            if (!title || path === activePath || !index.byPath.has(path))
              return;
            store?.addPlan({
              id: 'plan:' + crypto.randomUUID(),
              title,
              parentId: relationshipFileId(activePath),
              target: { path },
            });
            setPlanning(false);
            setShowPlans(true);
          }}
        >
          <label>
            规划名称 <input name="title" required />
          </label>
          <label>
            目标文件{' '}
            <select name="path" required>
              {nodes
                .filter(
                  (node) =>
                    node.path !== activePath && node.type !== 'attachment',
                )
                .map((node) => (
                  <option key={node.id} value={node.path}>
                    {node.title} · {node.path}
                  </option>
                ))}
            </select>
          </label>
          <button type="submit">保存规划</button>
        </form>
      )}
      <div className="vault-graph-workspace">
        <VaultGraphCanvas
          key={inline ? 'inline' : scope}
          view={visualView}
          cache={cache}
          current={activeId}
          selected={selectedId}
          active={active}
          paused={paused}
          recenter={recenter}
          relayout={relayout}
          showEdges={showEdges}
          showArrows={showArrows}
          nodeSize={nodeSize}
          groupBy={groupBy}
          onOpen={openNode}
          onNodeMenu={inspectFile}
          onEdge={inspectEdge}
        />
        {!view.nodes.length && (
          <p className="vault-graph-empty" role="status">
            {loading
              ? '正在建立文件索引…'
              : scope === 'local' && !center
                ? '请打开中心文件。'
                : '没有符合筛选条件的文件。'}
          </p>
        )}
        {detail && (
          <aside className="vault-graph-details" aria-label="图谱详情">
            <header>
              <strong>
                {detail === 'unresolved'
                  ? '未解析链接'
                  : detail === 'edge'
                    ? '引用位置'
                    : '文件关系'}
              </strong>
              <button
                type="button"
                aria-label="关闭图谱详情"
                onClick={() => setDetail(undefined)}
              >
                ×
              </button>
            </header>
            {detail === 'file' && selected && (
              <>
                <h3>{selected.title}</h3>
                <p>{selected.path}</p>
                <div className="vault-graph-actions">
                  <button type="button" onClick={() => openFile(selected)}>
                    打开文件
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard.writeText(selected.path).then(
                        () => setNotice('已复制文件路径'),
                        (error) => setNotice(String(error)),
                      );
                    }}
                  >
                    复制文件路径
                  </button>
                  <button
                    type="button"
                    onClick={() => void openSystemFile(selected, true)}
                  >
                    打开所在目录
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCenterPath(selected.path);
                      setScope('local');
                      setDetail(undefined);
                    }}
                  >
                    以此文件为中心
                  </button>
                </div>
                {(
                  [
                    ['入链', index.incomingIndex.get(selected.id), 'sourceId'],
                    ['出链', index.outgoingIndex.get(selected.id), 'targetId'],
                  ] as const
                ).map(([label, edges, endpoint]) => (
                  <details key={label} open>
                    <summary>
                      {label} {edges?.length ?? 0}
                    </summary>
                    {edges?.map((item) => (
                      <button
                        type="button"
                        key={item.id}
                        onClick={() => inspectEdge(item)}
                      >
                        {index.nodes.get(item[endpoint])?.title} · {item.weight}{' '}
                        处
                      </button>
                    ))}
                  </details>
                ))}
              </>
            )}
            {detail === 'edge' &&
              edge &&
              (() => {
                const source = index.nodes.get(edge.sourceId);
                const target = index.nodes.get(edge.targetId);
                if (!source || !target) return null;
                return (
                  <>
                    <h3>
                      {source.title} → {target.title}
                    </h3>
                    {edge.planTitle ? (
                      <p>规划关系 · {edge.planTitle}</p>
                    ) : (
                      <p>{edge.weight} 处引用</p>
                    )}
                    {edge.occurrences.map((item, ordinal) => (
                      <div className="vault-graph-occurrence" key={ordinal}>
                        <small>
                          {item.type} · 第 {item.line + 1} 行
                        </small>
                        <p>{item.context}</p>
                        <button
                          type="button"
                          onClick={() =>
                            openFile(source, {
                              kind: 'line',
                              lineIndex: item.line,
                              context: item.context,
                            })
                          }
                        >
                          打开引用位置
                        </button>
                        {(item.heading || item.blockId) && (
                          <button
                            type="button"
                            onClick={() =>
                              openFile(target, {
                                kind: 'anchor',
                                anchor: item.blockId
                                  ? '^' + item.blockId
                                  : item.heading!,
                              })
                            }
                          >
                            打开目标锚点
                          </button>
                        )}
                      </div>
                    ))}
                  </>
                );
              })()}
            {detail === 'unresolved' &&
              unresolved.map((item, ordinal) => (
                <div className="vault-graph-occurrence" key={ordinal}>
                  <strong>{item.targetPath || item.target}</strong>
                  <p>
                    {item.reason === 'ambiguous'
                      ? '有多个同名目标'
                      : item.reason === 'outside-root'
                        ? '目标超出知识库'
                        : '目标尚不存在'}
                  </p>
                  <button
                    type="button"
                    title={item.raw}
                    onClick={() =>
                      onOpen({
                        path: item.sourcePath,
                        location: {
                          kind: 'line',
                          lineIndex: item.line,
                          context: item.context,
                        },
                      })
                    }
                  >
                    {item.sourcePath} · 第 {item.line + 1} 行
                  </button>
                </div>
              ))}
            {notice && <p role="status">{notice}</p>}
          </aside>
        )}
      </div>
      <footer className="vault-graph-footer">
        <span>
          {view.nodes.length} 个文件 · {view.edges.length} 条关系
        </span>
        {scope === 'local' && center && (
          <span title={center.path}>{center.title}</span>
        )}
        {!inline && (
          <label>
            查看文件{' '}
            <select
              aria-label="查看图谱文件"
              value={visibleIds.has(selectedId ?? '') ? selectedId : ''}
              onChange={(event) => {
                const node = index.nodes.get(event.target.value);
                if (node) inspectFile(node);
              }}
            >
              <option value="">选择文件</option>
              {view.nodes.map((node) => (
                <option key={node.id} value={node.id}>
                  {node.title} · {node.path}
                </option>
              ))}
            </select>
          </label>
        )}
        {unresolved.length > 0 && (
          <button
            type="button"
            onClick={() =>
              setDetail(detail === 'unresolved' ? undefined : 'unresolved')
            }
          >
            未解析 {unresolved.length}
          </button>
        )}
        {failedPaths.length > 0 && (
          <button
            type="button"
            title={failedPaths.join('\n')}
            onClick={() => store?.retry()}
          >
            {failedPaths.length} 个文件读取失败 · 重试
          </button>
        )}
      </footer>
    </section>
  );
}
