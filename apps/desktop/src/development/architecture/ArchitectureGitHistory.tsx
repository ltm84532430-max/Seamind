import { useEffect, useMemo, useState } from 'react';
import { DevelopmentFileIcon } from '../DevelopmentFileIcon';
import { formatRunDate } from '../TraceRunPanel';
import {
  gitHistoryApi,
  layoutGitHistory,
  type GitCommitDetails,
  type GitHistoryPage,
  type GitLaneRow,
} from './git-history';
import './git-history.css';

const LANE_COLORS = [
  'var(--accent)',
  '#29796b',
  '#8665b5',
  '#a36a24',
  '#427ab4',
  '#a35675',
];
const laneColor = (index: number) => LANE_COLORS[index % LANE_COLORS.length];
const ROW_HEIGHT = 43;
const x = (index: number) => 8 + index * 11;
const shortDate = new Intl.DateTimeFormat('zh-CN', {
  month: 'numeric',
  day: 'numeric',
});
const STATUS_LABEL: Readonly<Record<string, string>> = {
  A: '新增',
  M: '修改',
  D: '删除',
  R: '重命名',
  C: '复制',
  T: '类型变化',
};

function GitLanes({
  row,
  columns,
  head,
  merge,
}: {
  row: GitLaneRow;
  columns: number;
  head: boolean;
  merge: boolean;
}) {
  const cx = x(row.lane);
  const center = ROW_HEIGHT / 2;
  const width = x(columns - 1) + 8;
  return (
    <svg
      className="git-history-lanes"
      aria-hidden="true"
      width={Math.min(96, width)}
      height={ROW_HEIGHT}
      viewBox={`0 0 ${width} ${ROW_HEIGHT}`}
      preserveAspectRatio="none"
    >
      {row.through.map((lane) => (
        <path
          key={lane}
          d={`M${x(lane)},0 V${ROW_HEIGHT}`}
          stroke={laneColor(lane)}
        />
      ))}
      {row.incoming && (
        <path d={`M${cx},0 V${center}`} stroke={laneColor(row.lane)} />
      )}
      {row.parents.map((lane) => (
        <path
          key={lane}
          d={`M${cx},${center} C${cx},${center + 9} ${x(lane)},${ROW_HEIGHT - 10} ${x(lane)},${ROW_HEIGHT}`}
          stroke={laneColor(lane)}
        />
      ))}
      <circle
        cx={cx}
        cy={center}
        r={head ? 4.2 : 3.3}
        fill={merge ? 'var(--panel)' : laneColor(row.lane)}
        stroke={laneColor(row.lane)}
      />
    </svg>
  );
}

export function ArchitectureGitHistory({
  root,
  path,
  active,
  onOpenPath,
}: {
  root: string;
  path: string | null;
  active: boolean;
  onOpenPath: (path: string) => Promise<void>;
}) {
  const [scope, setScope] = useState<'repository' | 'selection'>('repository');
  const selectedPath = scope === 'selection' ? path : null;
  const [reload, setReload] = useState(0);
  const [loaded, setLoaded] = useState<{
    key: string;
    page: GitHistoryPage | null;
    error?: string;
  }>();
  const [loadingMore, setLoadingMore] = useState<string>();
  const [selected, setSelected] = useState<string>();
  const [details, setDetails] = useState<{
    key: string;
    data?: GitCommitDetails;
    error?: string;
  }>();
  const [notice, setNotice] = useState('');
  const [opening, setOpening] = useState(false);
  const key = JSON.stringify([root, selectedPath, reload]);
  const state = loaded?.key === key ? loaded : null;
  const page = state?.page;
  const commit = page?.commits.find((item) => item.id === selected);
  const commitId = commit?.id;
  const commitKey = `${key}:${commitId}`;
  const detail = details?.key === commitKey ? details : null;
  const layout = useMemo(
    () => layoutGitHistory(page?.commits ?? []),
    [page?.commits],
  );

  useEffect(() => {
    if (!active || state) return;
    let current = true;
    void gitHistoryApi.list(root, selectedPath).then(
      (page) => {
        if (current) setLoaded({ key, page });
      },
      (error: unknown) => {
        if (current) setLoaded({ key, page: null, error: String(error) });
      },
    );
    return () => {
      current = false;
    };
  }, [active, key, root, selectedPath, state]);

  useEffect(() => {
    if (!commitId) return;
    let current = true;
    void gitHistoryApi.details(root, commitId).then(
      (data) => {
        if (current) setDetails({ key: commitKey, data });
      },
      (error: unknown) => {
        if (current) setDetails({ key: commitKey, error: String(error) });
      },
    );
    return () => {
      current = false;
    };
  }, [root, commitId, commitKey]);

  async function loadMore() {
    if (!page || loadingMore === key) return;
    setLoadingMore(key);
    setNotice('');
    try {
      const next = await gitHistoryApi.list(
        root,
        selectedPath,
        page.commits.length,
        page.revision,
      );
      setLoaded((current) => {
        if (current?.key !== key) return current;
        if (!next || next.revision !== page.revision || !next.offset)
          return { key, page: next };
        return {
          key,
          page: { ...next, commits: [...page.commits, ...next.commits] },
        };
      });
    } catch (error) {
      setNotice(String(error));
    } finally {
      setLoadingMore((current) => (current === key ? undefined : current));
    }
  }

  async function openFile(path: string) {
    setOpening(true);
    setNotice('');
    try {
      await onOpenPath(path);
    } catch (error) {
      setNotice(String(error));
    } finally {
      setOpening(false);
    }
  }

  return (
    <div className="git-history">
      <div className="git-history-header">
        {page?.head && (
          <strong title={page.repository}>{page.branch ?? '游离 HEAD'}</strong>
        )}
        {path && (
          <button
            type="button"
            aria-pressed={Boolean(selectedPath)}
            onClick={() => {
              setScope((value) =>
                value === 'repository' ? 'selection' : 'repository',
              );
              setSelected(undefined);
              setNotice('');
            }}
          >
            仅当前路径
          </button>
        )}
        <button
          type="button"
          className="git-history-refresh"
          disabled={!state}
          onClick={() => {
            setReload((value) => value + 1);
            setNotice('');
          }}
        >
          刷新
        </button>
      </div>
      {selectedPath && (
        <div className="git-history-scope" title={selectedPath}>
          {selectedPath}
        </div>
      )}
      {notice && (
        <div className="git-history-notice" role="status">
          {notice}
        </div>
      )}
      <div className="git-history-list" aria-label="提交列表">
        {!state ? (
          <div className="dev-empty">正在读取 Git 提交…</div>
        ) : state.error ? (
          <div className="dev-empty dev-negative" role="alert">
            {state.error}
          </div>
        ) : !page ? (
          <div className="dev-empty">此目录不在 Git 仓库中。</div>
        ) : !page.commits.length ? (
          <div className="dev-empty">
            {selectedPath ? '当前路径没有提交记录。' : '此仓库还没有提交。'}
          </div>
        ) : (
          page.commits.map((item, index) => {
            const date = Date.parse(item.committedAt);
            const isHead = item.id === page.head;
            return (
              <button
                type="button"
                key={item.id}
                className={`git-history-row${commitId === item.id ? ' is-current' : ''}`}
                aria-pressed={commitId === item.id}
                onClick={() => {
                  setSelected(commitId === item.id ? undefined : item.id);
                  setNotice('');
                }}
              >
                <GitLanes
                  row={layout.rows[index]}
                  columns={layout.columns}
                  head={isHead}
                  merge={item.parents.length > 1}
                />
                <span className="git-history-row-content">
                  <strong title={item.subject}>
                    {item.subject || '无提交说明'}
                  </strong>
                  <span className="git-history-row-meta">
                    {isHead && (
                      <span className="git-history-ref head">HEAD</span>
                    )}
                    {item.refs.map((ref) => (
                      <span
                        key={`${ref.kind}:${ref.name}`}
                        className={`git-history-ref ${ref.kind}`}
                        title={ref.name}
                      >
                        {ref.name}
                      </span>
                    ))}
                    <span className="git-history-author" title={item.author}>
                      {item.author}
                    </span>
                    {Number.isFinite(date) && (
                      <time
                        dateTime={item.committedAt}
                        title={formatRunDate(date)}
                      >
                        {shortDate.format(date)}
                      </time>
                    )}
                    <code title={item.id}>{item.id.slice(0, 8)}</code>
                  </span>
                </span>
              </button>
            );
          })
        )}
        {page?.hasMore && (
          <button
            className="git-history-more"
            type="button"
            onClick={() => void loadMore()}
            disabled={loadingMore === key}
          >
            {loadingMore === key ? '正在读取…' : '加载更早的提交'}
          </button>
        )}
      </div>
      {commit && (
        <section className="git-history-details" aria-label="提交详情">
          <div className="git-history-detail-heading">
            <strong>{commit.subject || '无提交说明'}</strong>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard.writeText(commit.id).then(
                  () => setNotice('已复制提交哈希。'),
                  (error: unknown) => setNotice(String(error)),
                );
              }}
            >
              复制哈希
            </button>
            <button
              type="button"
              aria-label="关闭提交详情"
              onClick={() => setSelected(undefined)}
            >
              ×
            </button>
          </div>
          <div className="git-history-detail-meta" title={commit.id}>
            {commit.author} · <code>{commit.id.slice(0, 12)}</code>
          </div>
          {detail?.error ? (
            <p className="dev-negative">{detail.error}</p>
          ) : !detail?.data ? (
            <p className="dev-muted">正在读取提交详情…</p>
          ) : (
            <>
              {detail.data.message.trim() !== commit.subject && (
                <pre className="git-history-message">{detail.data.message}</pre>
              )}
              <p className="git-history-files-title">
                {detail.data.files.length} 个变更文件
                {detail.data.parents.length > 1 && ' · 相对第一父提交'}
              </p>
              {detail.data.files.map((file) => {
                const label = STATUS_LABEL[file.status[0]] ?? file.status;
                const title = file.previousPath
                  ? `${file.previousPath} → ${file.path}`
                  : file.path;
                const content = (
                  <>
                    <span
                      className={`git-history-file-status ${file.status[0]}`}
                      title={label}
                    >
                      {file.status[0]}
                    </span>
                    <DevelopmentFileIcon
                      name={file.path.split('/').at(-1) ?? file.path}
                    />
                    <span className="git-history-file-name">{title}</span>
                  </>
                );
                return file.projectPath ? (
                  <button
                    type="button"
                    className="git-history-file"
                    key={file.path}
                    title={`在星图定位 ${title}`}
                    onClick={() => void openFile(file.projectPath!)}
                    disabled={opening}
                  >
                    {content}
                  </button>
                ) : (
                  <div
                    className="git-history-file"
                    key={file.path}
                    title={title}
                  >
                    {content}
                  </div>
                );
              })}
            </>
          )}
        </section>
      )}
    </div>
  );
}
