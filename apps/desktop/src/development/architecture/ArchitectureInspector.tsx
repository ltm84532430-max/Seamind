import { useEffect, useState } from 'react';
import { CodePreview } from '../CodePreview';
import { developmentApi } from '../development-api';
import {
  architectureApi,
  type ArchitectureDetails,
  type ArchitectureLink,
  type ArchitectureNode,
  type ArchitectureRelation,
  type SourceEvidence,
} from './architecture-api';

const NODE_KIND = {
  project: '项目',
  module: '模块',
  file: '文件',
  symbol: '符号',
} as const;
const SYMBOL_KIND: Record<string, string> = {
  function: '函数',
  method: '方法',
  class: '类',
  interface: '接口',
  type: '类型',
  enum: '枚举',
  implementation: '实现',
  struct: '结构体',
};

interface SourceLocation {
  path: string;
  line: number | null;
  hash?: string | null;
}

export function SourceView({
  root,
  location,
}: {
  root: string;
  location: SourceLocation;
}) {
  const [result, setResult] = useState<{
    text: string | null;
    error: string;
    changed?: boolean;
  }>();
  useEffect(() => {
    let active = true;
    void developmentApi.readFile(root, location.path).then(
      async (text) => {
        let changed = false;
        if (location.hash && globalThis.crypto?.subtle) {
          try {
            const digest = await crypto.subtle.digest(
              'SHA-256',
              new TextEncoder().encode(text),
            );
            changed =
              Array.from(new Uint8Array(digest), (byte) =>
                byte.toString(16).padStart(2, '0'),
              ).join('') !== location.hash;
          } catch {
            /* The preview can open without a hash comparison. */
          }
        }
        if (active) setResult({ text, error: '', changed });
      },
      (error: unknown) => {
        if (active) setResult({ text: null, error: String(error) });
      },
    );
    return () => {
      active = false;
    };
  }, [root, location.path, location.hash]);
  return (
    <div className="architecture-source">
      <div className="architecture-pane-label">源码位置</div>
      <div className="architecture-location">
        {location.path}
        {location.line ? `:${location.line}` : ''}
      </div>
      {!result && <p className="dev-muted">正在读取源码…</p>}
      {result?.error && <p className="dev-negative">{result.error}</p>}
      {result?.changed && (
        <p className="dev-muted">文件自索引后有改动。更新索引可校准行号。</p>
      )}
      {result?.text != null && (
        <CodePreview text={result.text} line={location.line} />
      )}
    </div>
  );
}

function Relations({
  title,
  rows,
  incoming = false,
  onEvidence,
  onNavigate,
}: {
  title: string;
  rows: ArchitectureRelation[];
  incoming?: boolean;
  onEvidence: (evidence: SourceEvidence) => void;
  onNavigate: (node: ArchitectureNode) => void;
}) {
  if (!rows.length) return null;
  return (
    <section className="architecture-relations">
      <div className="architecture-pane-label">
        {title}
        <span>{rows.length >= 60 ? '前 60 条' : rows.length}</span>
      </div>
      {rows.map((row, index) => {
        const related = incoming ? row.source : row.target;
        return (
          <div
            className="architecture-relation"
            key={`${row.evidence.path}:${row.evidence.line}:${row.evidence.label}:${index}`}
          >
            <button
              type="button"
              onClick={() => onEvidence(row.evidence)}
              title={`${row.evidence.path}:${row.evidence.line}`}
            >
              <strong>{row.evidence.label}</strong>
              <small>
                {row.kind === 'import' ? '导入' : '调用'} ·{' '}
                {row.quality === 'inferred'
                  ? '静态推断'
                  : row.quality === 'unresolved'
                    ? '未定位'
                    : '直接匹配'}{' '}
                · {row.evidence.path}:{row.evidence.line}
              </small>
            </button>
            {related && (
              <button
                type="button"
                className="architecture-visit"
                onClick={() => onNavigate(related)}
                title={`进入 ${related.name}`}
                aria-label={`进入 ${related.name}`}
              >
                ↗
              </button>
            )}
          </div>
        );
      })}
    </section>
  );
}

export function ArchitectureInspector({
  root,
  node,
  version,
  link,
  onEnter,
  onCloseLink,
}: {
  root: string;
  node: ArchitectureNode;
  version: number;
  link: ArchitectureLink | null;
  onEnter: (node: ArchitectureNode) => void;
  onCloseLink: () => void;
}) {
  const [details, setDetails] = useState<ArchitectureDetails>();
  const [evidence, setEvidence] = useState<ArchitectureRelation[]>();
  const [location, setLocation] = useState<SourceLocation | null>(null);
  const [error, setError] = useState('');
  const [relationship, setRelationship] = useState<
    'outbound' | 'inbound' | 'unresolved'
  >('outbound');

  useEffect(() => {
    let current = true;
    if (link) {
      void architectureApi.evidence(root, link).then(
        (rows) => {
          if (current) setEvidence(rows);
        },
        (error: unknown) => {
          if (current) setError(String(error));
        },
      );
    } else if (node.kind !== 'project') {
      void architectureApi.details(root, node.id).then(
        (value) => {
          if (current) setDetails(value);
        },
        (error: unknown) => {
          if (current) setError(String(error));
        },
      );
    }
    return () => {
      current = false;
    };
  }, [root, node.id, node.kind, link, version]);

  const defaultLocation =
    node.kind === 'symbol' || node.kind === 'file'
      ? { path: node.path, line: node.line, hash: node.sourceHash }
      : null;
  const shown = location ?? (link ? null : defaultLocation);
  const selectEvidence = (item: SourceEvidence) =>
    setLocation({
      path: item.path,
      line: item.line,
      hash: item.path === node.path ? node.sourceHash : null,
    });

  return (
    <aside className="architecture-inspector" aria-label="节点与源码详情">
      <div className="architecture-inspector-heading">
        <span className="architecture-pane-label">
          {link ? '连线证据' : NODE_KIND[node.kind]}
        </span>
        {link ? (
          <button type="button" onClick={onCloseLink}>
            返回节点
          </button>
        ) : (
          (node.children > 0 || node.kind === 'symbol') && (
            <button type="button" onClick={() => onEnter(node)}>
              {node.kind === 'symbol' ? '查看调用邻域' : '展开'}
            </button>
          )
        )}
      </div>
      <h3>
        {link
          ? `${link.kind === 'import' ? '导入' : '调用'} · ${link.count.toLocaleString()} 条`
          : node.name}
      </h3>
      {!link && (
        <p className="architecture-location">
          {node.qualifiedName ?? node.path}
        </p>
      )}
      {!link && (
        <p className="dev-muted">
          {[
            node.symbolKind && SYMBOL_KIND[node.symbolKind],
            node.language,
            `${node.lines.toLocaleString()} 行`,
            node.children ? `${node.children} 个直接子项` : null,
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
      )}
      {error && (
        <p className="dev-negative" role="alert">
          {error}
        </p>
      )}
      {link && (
        <>
          <p className="dev-muted">
            {link.quality === 'inferred' ? '静态推断' : '直接匹配'}
          </p>
          {evidence ? (
            <Relations
              title="源码证据"
              rows={evidence}
              onEvidence={selectEvidence}
              onNavigate={onEnter}
            />
          ) : (
            !error && <p className="dev-muted">正在读取引用位置…</p>
          )}
        </>
      )}
      {details && !link && (
        <>
          <div className="architecture-relation-tabs" aria-label="节点关系">
            {(
              [
                { id: 'outbound', label: '依赖与调用' },
                { id: 'inbound', label: '被引用' },
                { id: 'unresolved', label: '未定位' },
              ] as const
            ).map((item) => (
              <button
                type="button"
                key={item.id}
                aria-pressed={relationship === item.id}
                onClick={() => setRelationship(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
          {details[relationship].length ? (
            <Relations
              title={relationship === 'inbound' ? '上游源码位置' : '引用位置'}
              rows={details[relationship]}
              incoming={relationship === 'inbound'}
              onEvidence={selectEvidence}
              onNavigate={onEnter}
            />
          ) : (
            <p className="dev-muted">当前索引未找到该类关系。</p>
          )}
        </>
      )}
      {shown && (
        <SourceView
          key={`${root}\0${shown.path}\0${shown.line ?? ''}`}
          root={root}
          location={shown}
        />
      )}
    </aside>
  );
}
