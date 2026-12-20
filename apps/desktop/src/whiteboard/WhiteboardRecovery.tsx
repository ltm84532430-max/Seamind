import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { WhiteboardDraft } from './whiteboard-drafts';
import type { WhiteboardDocument } from './whiteboard-types';
import { boardChanges } from './whiteboard-recovery';
import './whiteboard-recovery.css';

interface Props {
  drafts: WhiteboardDraft[];
  current: WhiteboardDocument;
  savedAt?: number;
  clean: boolean;
  busy: boolean;
  onDefer: (draft: WhiteboardDraft) => Promise<void>;
  onRestore: (draft: WhiteboardDraft, copy: boolean) => Promise<void>;
}

function Changes({
  current,
  draft,
}: {
  current: WhiteboardDocument;
  draft: WhiteboardDocument;
}) {
  const changes = useMemo(() => boardChanges(current, draft), [current, draft]);
  const [limit, setLimit] = useState(30);
  return (
    <div className="wb-history-changes">
      <strong>
        {changes.length
          ? '当前白板 → 草稿 · ' + changes.length + ' 处差异'
          : '内容一致，仅视角或保存信息不同'}
      </strong>
      {changes.slice(0, limit).map(({ path, kind, text }, i) => (
        <div key={i}>
          <span>{kind}</span>
          <div>
            <small>{path}</small>
            {text}
          </div>
        </div>
      ))}
      {changes.length > limit && (
        <button
          type="button"
          className="wb-tool-btn"
          onClick={() => setLimit(limit + 30)}
        >
          查看更多差异
        </button>
      )}
    </div>
  );
}

export function WhiteboardRecovery({
  drafts,
  current,
  savedAt,
  clean,
  busy,
  onDefer,
  onRestore,
}: Props) {
  const [open, setOpen] = useState(false);
  const [token, setToken] = useState('');
  const [showDiff, setShowDiff] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();
  const pending = drafts.filter((item) => !item.deferred);
  const draft =
    drafts.find((item) => item.token === token) ?? pending[0] ?? drafts[0];
  const replace =
    clean && savedAt !== undefined && savedAt === draft.baseUpdatedAt;

  useLayoutEffect(() => {
    const menu = panel.current!;
    const button = trigger.current!;
    const position = () => {
      const rect = button.getBoundingClientRect();
      menu.style.left =
        Math.max(
          8,
          Math.min(rect.left, window.innerWidth - menu.offsetWidth - 8),
        ) + 'px';
      menu.style.top =
        Math.max(
          8,
          Math.min(rect.bottom + 6, window.innerHeight - menu.offsetHeight - 8),
        ) + 'px';
    };
    const observer = new ResizeObserver(position);
    const toggle = () => {
      const visible = menu.matches(':popover-open');
      setOpen(visible);
      if (visible) {
        position();
        observer.observe(menu);
        window.addEventListener('resize', position);
        menu.focus({ preventScroll: true });
      } else {
        observer.disconnect();
        window.removeEventListener('resize', position);
        setConfirm(false);
        setShowDiff(false);
        setToken('');
      }
    };
    menu.addEventListener('toggle', toggle);
    return () => {
      menu.removeEventListener('toggle', toggle);
      observer.disconnect();
      window.removeEventListener('resize', position);
    };
  }, []);

  return (
    <>
      <button
        type="button"
        ref={trigger}
        className="wb-tool-btn wb-history-trigger"
        aria-label={'历史与恢复，' + pending.length + ' 个待恢复版本'}
        aria-expanded={open}
        aria-controls={id}
        title="历史与恢复"
        disabled={busy}
        popoverTarget={id}
      >
        <svg
          aria-hidden="true"
          width="15"
          height="15"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M3 4v6h6M3 10a9 9 0 1 1 2 8M12 7v5l3 2" />
        </svg>
        {pending.length > 0 && <span>待恢复 {pending.length}</span>}
      </button>
      <div
        popover="auto"
        ref={panel}
        id={id}
        tabIndex={-1}
        className="wb-history-panel"
        role="dialog"
        aria-label="历史与恢复"
      >
        <header>
          <strong>历史与恢复</strong>
          <button
            type="button"
            className="wb-tool-btn"
            aria-label="关闭恢复面板"
            onClick={() => panel.current?.hidePopover()}
          >
            ×
          </button>
        </header>
        {drafts.length > 1 && (
          <select
            aria-label="选择草稿版本"
            value={draft.token}
            onChange={(e) => {
              setToken(e.target.value);
              setShowDiff(false);
              setConfirm(false);
            }}
          >
            {drafts.map((item) => (
              <option key={item.token} value={item.token}>
                {new Date(
                  item.savedAt ?? item.scene.updatedAt,
                ).toLocaleString()}{' '}
                {item.deferred ? '· 已忽略' : ''}
              </option>
            ))}
          </select>
        )}
        <div className="wb-history-info">
          <strong>{draft.scene.title}</strong>
          <small>
            {draft.deferred ? '已忽略的草稿' : '本地草稿'} ·{' '}
            {new Date(draft.savedAt ?? draft.scene.updatedAt).toLocaleString()}
          </small>
          <span>
            主画布 · {draft.scene.nodes.length} 个对象 ·{' '}
            {draft.scene.edges.length} 条连线 · {draft.scene.strokes.length} 笔
          </span>
          {!replace && (
            <small>
              {clean
                ? '原白板已更新，建议恢复为副本后对照。'
                : '有未保存的修改，保存完成前无法替换原白板。'}
            </small>
          )}
        </div>
        {open && showDiff && (
          <Changes key={draft.token} current={current} draft={draft.scene} />
        )}
        {confirm && replace ? (
          <>
            <p>
              将用这份草稿替换当前白板的全部内容，包括子画布。要保留两个版本，请改用恢复为副本。
            </p>
            <footer>
              <button
                type="button"
                className="wb-tool-btn"
                onClick={() => setConfirm(false)}
              >
                取消
              </button>
              <button
                type="button"
                className="wb-tool-btn is-active"
                disabled={busy}
                onClick={() => {
                  panel.current?.hidePopover();
                  void onRestore(draft, false);
                }}
              >
                确认替换
              </button>
            </footer>
          </>
        ) : (
          <footer>
            <button
              type="button"
              className="wb-tool-btn"
              aria-expanded={showDiff}
              onClick={() => setShowDiff(!showDiff)}
            >
              {showDiff ? '收起差异' : '查看差异'}
            </button>
            {!draft.deferred && (
              <button
                type="button"
                className="wb-tool-btn"
                title="保留在历史与恢复中，不再提醒"
                disabled={busy}
                onClick={() => {
                  panel.current?.hidePopover();
                  void onDefer(draft);
                }}
              >
                忽略此版本
              </button>
            )}
            {replace && (
              <button
                type="button"
                className="wb-tool-btn"
                disabled={busy}
                onClick={() => setConfirm(true)}
              >
                恢复到当前白板
              </button>
            )}
            <button
              type="button"
              className="wb-tool-btn is-active"
              disabled={busy}
              onClick={() => {
                panel.current?.hidePopover();
                void onRestore(draft, true);
              }}
            >
              恢复为副本
            </button>
          </footer>
        )}
      </div>
    </>
  );
}
