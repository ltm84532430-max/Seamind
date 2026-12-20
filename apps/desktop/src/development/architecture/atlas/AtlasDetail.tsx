import { ArchMenu } from '../ArchitectureChrome';
import { ArchitectureGitHistory } from '../ArchitectureGitHistory';
import { useMemo, useState } from 'react';
import { SourceView } from '../ArchitectureInspector';
import {
  affectedTopics,
  topicLabels,
  relationNames,
  type Atlas,
  type Topic,
  type Connection,
} from './atlas-model';
import { AtlasIcon } from '../ArchitectureIcon';
import { TechnologyDetails, TopicIcon } from './TopicIcon';

const tabs = {
  about: '职责',
  edges: '关系',
  impact: '影响',
};
type Tab = keyof typeof tabs | 'git';
export interface AtlasFocus {
  id: string;
  edge?: Connection;
  source?: { path: string; line: number };
}
function MoreRows<T>({
  rows,
  render,
}: {
  rows: T[];
  render: (value: T, index: number) => React.ReactNode;
}) {
  const [limit, setLimit] = useState(20);
  return (
    <>
      {rows.slice(0, limit).map(render)}
      {limit < rows.length && (
        <button className="atlas-more" onClick={() => setLimit(limit + 30)}>
          再看 {Math.min(30, rows.length - limit)} 项 · 共 {rows.length} 项
        </button>
      )}
    </>
  );
}

export function AtlasDetail({
  onOpenAnalysis,
  root,
  atlas,
  topic,
  select,
  enter,
  location,
  onFile,
  active,
  indexed,
}: {
  root: string;
  atlas: Atlas;
  topic: Topic;
  select: (id: string) => void;
  enter: (t: Topic) => void;
  location: AtlasFocus;
  onFile: (path: string) => void;
  onOpenAnalysis: () => void;
  active: boolean;
  indexed: (path: string) => boolean;
}) {
  const [tab, setTab] = useState<Tab>(location.edge ? 'edges' : 'about');
  const [evidence, setEvidence] = useState(location.edge);
  const reverse = evidence
    ? atlas.outbound.get(evidence.to)?.find((e) => e.to === evidence.from)
    : undefined;
  const [source, setSource] = useState<{ path: string; line: number } | null>(
    location.source ?? null,
  );
  const incoming = atlas.inbound.get(topic.key) ?? [],
    outgoing = atlas.outbound.get(topic.key) ?? [];
  const impacts = useMemo(
    () =>
      tab === 'impact'
        ? affectedTopics(atlas, topic.key)
        : new Map<string, string>(),
    [atlas, topic, tab],
  );
  const item = (id: string) => atlas.topics.get(id)!;
  const node = topic.concept;
  const path = node?.filePath;
  const meta = node?.domainMeta;
  const entries = topic.members
    .slice(0, 4)
    .map((k) => item('n:' + k))
    .filter((t) => t.concept?.filePath);
  const [first] = entries;
  function viewSource(file: string, line = 1) {
    setSource({ path: file, line });
  }
  function direct(edge: Connection, from: boolean) {
    const id = from ? edge.from : edge.to;
    return (
      <div key={id} className="atlas-relation">
        <button onClick={() => select(id)} title={item(id).name}>
          <TopicIcon topic={item(id)} />
          {item(id).name}
        </button>
        <button title="查看关系证据" onClick={() => setEvidence(edge)}>
          {edge.count} 处 ›
        </button>
      </div>
    );
  }
  function child(t: Topic) {
    return (
      <button
        className="atlas-child"
        key={t.key}
        onClick={() => select(t.key)}
        title={t.concept?.filePath ?? t.name}
      >
        <TopicIcon topic={t} />
        <span>
          <b>{t.name}</b>
          <small>{t.concept?.filePath ?? t.summary}</small>
        </span>
        {!t.concept && <small>{t.files || t.members.length}</small>}
        <span aria-hidden="true">›</span>
      </button>
    );
  }
  return (
    <div className="atlas-detail" aria-label="架构解读">
      <div className="atlas-selected">
        <div className="atlas-eyebrow">
          {topic.parent ? item(topic.parent).name : atlas.graph.project.name} /{' '}
          {topicLabels.get(topic.kind) ?? topic.kind}
        </div>
        <h3>
          <TopicIcon topic={topic} />
          <span>{topic.name}</span>
        </h3>
        <p>{topic.summary || '图谱没有提供该节点的职责说明。'}</p>
        <div className="atlas-measures">
          <span>
            {topic.files
              ? topic.files + ' 个文件'
              : topic.members.length + ' 个节点'}
          </span>
          <span>{incoming.length} 上游</span>
          <span>{outgoing.length} 下游</span>
        </div>
      </div>
      <div className="atlas-tabs">
        {(Object.keys(tabs) as (keyof typeof tabs)[]).map((k) => (
          <button
            key={k}
            aria-pressed={k === tab && !source}
            onClick={() => {
              setTab(k);
              setSource(null);
              setEvidence(undefined);
            }}
          >
            {tabs[k]}
          </button>
        ))}
        <ArchMenu
          label="侧栏工具"
          active={tab === 'git'}
          trigger={
            <>
              {tab === 'git' ? 'Git' : ''}
              <AtlasIcon name="more" />
            </>
          }
        >
          <button
            aria-pressed={tab === 'git'}
            onClick={() => {
              setTab('git');
              setSource(null);
              setEvidence(undefined);
            }}
          >
            Git 记录
          </button>
          <button onClick={onOpenAnalysis}>本地 AI</button>
        </ArchMenu>
      </div>
      {tab === 'git' && !source ? (
        <div className="architecture-side-history">
          <ArchitectureGitHistory
            active={active}
            path={path ?? null}
            root={root}
            onOpenPath={async (file) => {
              if (!indexed(file)) throw new Error('当前项目未索引此路径。');
              onFile(file);
            }}
          />
        </div>
      ) : (
        <div
          className="atlas-scroll"
          key={
            source?.path ?? (evidence ? evidence.from + ':' + evidence.to : tab)
          }
        >
          {source ? (
            <>
              <button onClick={() => setSource(null)}>← 返回解读</button>
              <SourceView
                key={source.path + ':' + source.line}
                root={root}
                location={source}
              />
              {indexed(source.path) && (
                <button onClick={() => onFile(source.path)}>
                  在星系图中定位
                </button>
              )}
            </>
          ) : tab === 'about' ? (
            <>
              {path && (
                <div className="atlas-actions">
                  <button
                    onClick={() => viewSource(path, node?.lineRange?.[0])}
                    className="dev-accent"
                  >
                    查看源码
                  </button>
                  {indexed(path) && (
                    <button onClick={() => onFile(path)}>查看符号</button>
                  )}
                </div>
              )}
              {path && !indexed(path) && (
                <p className="atlas-caption">
                  当前项目未索引此路径，源码预览按本地相对路径打开。
                </p>
              )}
              {node?.tags.length ? (
                <div className="atlas-tags">{node.tags.join(' · ')}</div>
              ) : null}
              {meta?.entryPoint && (
                <p>
                  入口 · {meta.entryPoint}
                  {meta.entryType ? ' · ' + meta.entryType.toUpperCase() : ''}
                </p>
              )}
              {node?.languageNotes && (
                <p className="atlas-rule">{node.languageNotes}</p>
              )}
              {node?.knowledgeMeta?.category && (
                <p>{node.knowledgeMeta.category}</p>
              )}
              {node?.knowledgeMeta?.content && (
                <p className="atlas-rule">{node.knowledgeMeta.content}</p>
              )}
              {meta?.entities?.length ? (
                <p>业务对象 · {meta.entities.join('、')}</p>
              ) : null}
              {meta?.businessRules?.map((rule, i) => (
                <p className="atlas-rule" key={i}>
                  {rule}
                </p>
              ))}
              {meta?.crossDomainInteractions?.map((rule, i) => (
                <p className="atlas-rule" key={i}>
                  {rule}
                </p>
              ))}
              {path && node?.symbols?.length ? (
                <>
                  <h4>入口符号</h4>
                  {node.symbols.map(([name, line], i) => (
                    <button
                      key={i}
                      className="atlas-row"
                      onClick={() => viewSource(path, line)}
                    >
                      <b>{name}</b>
                      <small>L{line}</small>
                    </button>
                  ))}
                </>
              ) : null}
              <TechnologyDetails topic={topic} viewSource={viewSource} />
              {topic.children.length > 0 && (
                <details open>
                  <summary>
                    <AtlasIcon name="down" />
                    {topic.kind === '领域'
                      ? '业务流程'
                      : topic.kind === '流程'
                        ? '流程步骤'
                        : topic.parent
                          ? '关联节点'
                          : '内部组成'}{' '}
                    · {topic.children.length}
                  </summary>
                  <button className="atlas-expand" onClick={() => enter(topic)}>
                    展开图谱 <AtlasIcon name="arrow" />
                  </button>
                  <MoreRows
                    rows={topic.children}
                    render={(id) => child(item(id))}
                  />
                </details>
              )}
              {first && !path && (
                <details open>
                  <summary>
                    <AtlasIcon name="down" />
                    建议阅读 · {Math.min(3, entries.length)}
                  </summary>
                  {entries.slice(0, 3).map((t) => (
                    <button
                      key={t.key}
                      title={t.concept!.filePath}
                      className="atlas-child"
                      onClick={() =>
                        viewSource(
                          t.concept!.filePath!,
                          t.concept?.lineRange?.[0],
                        )
                      }
                    >
                      <TopicIcon topic={t} />
                      <span>
                        <b>{t.name}</b>
                        <small>{t.concept!.filePath}</small>
                      </span>
                      <span>↗</span>
                    </button>
                  ))}
                </details>
              )}
              {!path && outgoing.length > 0 && (
                <details open>
                  <summary>
                    <AtlasIcon name="down" />
                    主要依赖 · {Math.min(3, outgoing.length)}
                  </summary>
                  {outgoing.slice(0, 3).map((edge) => (
                    <button
                      className="atlas-row"
                      key={edge.to}
                      onClick={() => {
                        setTab('edges');
                        setEvidence(edge);
                      }}
                    >
                      <TopicIcon topic={item(edge.to)} />
                      <b>{item(edge.to).name}</b>
                      <small>{edge.count} 处 ›</small>
                    </button>
                  ))}
                </details>
              )}
              {!topic.children.length && !path && (
                <p>
                  此节点未关联可打开的源码。可在依赖中查看它连接的其他节点。
                </p>
              )}
            </>
          ) : tab === 'edges' ? (
            evidence ? (
              <>
                <button onClick={() => setEvidence(undefined)}>
                  ← 所有关系
                </button>
                <h4>
                  {item(evidence.from).name} → {item(evidence.to).name}
                </h4>
                <p>
                  共 {evidence.count} 处 · {evidence.inferred} 处推断
                </p>
                {reverse && (
                  <button onClick={() => setEvidence(reverse)}>
                    反向证据 · {reverse.count} 处
                  </button>
                )}
                <p className="atlas-caption">代表性证据</p>
                {evidence.examples.map((e, i) => {
                  const src = item('n:' + e.source).concept!,
                    dst = item('n:' + e.target).concept!;
                  const line = e.line ?? src.lineRange?.[0];
                  return (
                    <div className="atlas-proof" key={i}>
                      <small>
                        {e.type === 'triggers' &&
                        (atlas.source === 'index' || atlas.source === 'model')
                          ? '跨端命令'
                          : Object.hasOwn(relationNames, e.type)
                            ? relationNames[e.type]
                            : e.type}{' '}
                        ·{' '}
                        {atlas.source === 'index' || atlas.source === 'model'
                          ? e.inferred
                            ? '推断'
                            : '静态定位'
                          : '外部图谱'}
                      </small>
                      <p>
                        {src.name}
                        {e.direction === 'backward'
                          ? ' ← '
                          : e.direction === 'bidirectional'
                            ? ' ↔ '
                            : ' → '}
                        {dst.name}
                      </p>
                      {e.description && <p>{e.description}</p>}
                      {src.filePath && (
                        <button onClick={() => viewSource(src.filePath!, line)}>
                          {src.filePath}
                          {line ? ' : ' + line : ''}
                        </button>
                      )}
                      {dst.filePath && (
                        <button
                          onClick={() =>
                            viewSource(dst.filePath!, dst.lineRange?.[0])
                          }
                        >
                          目标 · {dst.filePath}
                        </button>
                      )}
                    </div>
                  );
                })}
              </>
            ) : (
              <>
                <h4>依赖的板块 · {outgoing.length}</h4>
                <MoreRows rows={outgoing} render={(e) => direct(e, false)} />
                <h4>依赖这里的板块 · {incoming.length}</h4>
                <MoreRows rows={incoming} render={(e) => direct(e, true)} />
                {!incoming.length && !outgoing.length && (
                  <p>当前粒度未定位到跨节点关系。</p>
                )}
              </>
            )
          ) : (
            <>
              <h4>上游影响范围 · {impacts.size}</h4>
              <p>
                沿有向关系反向查找使用方。路径表示潜在影响，实际行为还需运行记录核实。
              </p>
              <MoreRows
                rows={[...impacts.keys()]}
                render={(id) => {
                  const chain = [id];
                  while (impacts.has(chain.at(-1)!) && chain.length < 9)
                    chain.push(impacts.get(chain.at(-1)!)!);
                  return (
                    <button
                      key={id}
                      className="atlas-path"
                      onClick={() => select(id)}
                    >
                      <TopicIcon topic={item(id)} />
                      {chain.map((k) => item(k).name).join(' → ')}
                      {chain.at(-1) !== topic.key ? ' …' : ''}
                    </button>
                  );
                }}
              />
            </>
          )}
        </div>
      )}
    </div>
  );
}
