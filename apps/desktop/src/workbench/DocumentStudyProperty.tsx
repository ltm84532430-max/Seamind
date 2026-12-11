import { useEffect, useState } from 'react';
import {
  readDocumentStudyProgress,
  STUDY_PROGRESS_CHANGED,
  type DocumentStudyProgress,
} from '../agent/agent-local-store';
import type { MapDocument } from '../library/library';
import {
  DOCUMENT_STUDY_TAG,
  documentStudyScope,
} from '../knowledge/document-study';
import './document-study.css';

const statusLabel = {
  studying: '学习中',
  review: '待复习',
  completed: '已掌握',
} as const;

export default function DocumentStudyProperty({
  workspace,
  documentId,
  title,
  tags,
  documents,
  onChangeTags,
  onOpenStudy,
}: {
  workspace: string;
  documentId: string;
  title: string;
  tags: string[];
  documents: readonly MapDocument[];
  onChangeTags(tags: string[]): Promise<boolean>;
  onOpenStudy(pathId: string, title: string): void;
}) {
  const isPath = tags.includes(DOCUMENT_STUDY_TAG);
  const [data, setData] = useState<{
    id: string;
    rows: DocumentStudyProgress[];
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [readFailed, setReadFailed] = useState(false);
  useEffect(() => {
    if (!isPath) return;
    let live = true;
    const reload = () => {
      void readDocumentStudyProgress(workspace, documentId)
        .then((rows) => {
          if (live) {
            setData({ id: documentId, rows });
            setReadFailed(false);
          }
        })
        .catch(() => {
          if (live) setReadFailed(true);
        });
    };
    const onChanged = (event: Event) => {
      if ((event as CustomEvent<string>).detail === documentId) reload();
    };
    reload();
    window.addEventListener(STUDY_PROGRESS_CHANGED, onChanged);
    window.addEventListener('focus', reload);
    return () => {
      live = false;
      window.removeEventListener(STUDY_PROGRESS_CHANGED, onChanged);
      window.removeEventListener('focus', reload);
    };
  }, [documentId, isPath, workspace]);

  const scope = documentStudyScope(documents, documentId);
  const materials = scope?.materials ?? [];
  const progress = new Map(
    (data?.id === documentId ? data.rows : []).map((row) => [
      row.documentId,
      row,
    ]),
  );
  const completed = materials.filter(
    (item) => progress.get(item.id)?.status === 'completed',
  ).length;
  const latest = materials
    .map((material) => ({ material, progress: progress.get(material.id) }))
    .sort(
      (a, b) => (b.progress?.updatedAt ?? 0) - (a.progress?.updatedAt ?? 0),
    )[0];
  const toggle = async () => {
    setSaving(true);
    setError('');
    try {
      const next = isPath
        ? tags.filter((tag) => tag !== DOCUMENT_STUDY_TAG)
        : [...tags, DOCUMENT_STUDY_TAG];
      if (!(await onChangeTags(next))) setError('学习路径属性保存失败。');
    } catch {
      setError('学习路径属性保存失败。');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="workbench-study-property" aria-label="系统性学习">
      <div className="workbench-study-property-head">
        <span className="workbench-property-label">
          {saving ? '正在保存学习路径…' : '设为学习路径'}
        </span>
        <button
          type="button"
          className="workbench-study-switch"
          role="switch"
          aria-checked={isPath}
          aria-label="设为学习路径"
          disabled={saving}
          onClick={() => void toggle()}
        />
      </div>
      {isPath && data?.id === documentId && materials.length > 0 && (
        <div className="workbench-study-progress">
          <div className="workbench-study-progress-summary">
            <span>已掌握</span>
            <span>
              <strong>
                {completed} / {materials.length}
              </strong>{' '}
              份资料
            </span>
          </div>
          <progress
            value={completed}
            max={materials.length}
            aria-label="同级资料学习进度"
          />
          {latest?.progress && (
            <p className="workbench-study-note" title={latest.progress.note}>
              最近进度 · {latest.material.title} ·{' '}
              {statusLabel[latest.progress.status]} · {latest.progress.note}
            </p>
          )}
          <details>
            <summary>查看同级资料进度</summary>
            <ul>
              {materials.map((material) => {
                const row = progress.get(material.id);
                return (
                  <li key={material.id}>
                    <span title={material.title}>{material.title}</span>
                    <span title={row?.note}>
                      {row ? statusLabel[row.status] : '未开始'}
                    </span>
                  </li>
                );
              })}
            </ul>
          </details>
        </div>
      )}
      {isPath && readFailed && (
        <span className="workbench-study-feedback" role="status">
          暂时无法读取学习进度。
        </span>
      )}
      {isPath && !readFailed && !data && (
        <span className="workbench-study-feedback" role="status">
          正在读取学习进度…
        </span>
      )}
      {isPath && (
        <button
          type="button"
          className="workbench-study-continue"
          onClick={(event) => {
            event.currentTarget
              .closest<HTMLElement>(':popover-open')
              ?.hidePopover();
            onOpenStudy(documentId, title);
          }}
        >
          在 Agent 中继续 <span aria-hidden="true">↗</span>
        </button>
      )}
      {error && (
        <span className="workbench-study-feedback is-error" role="status">
          {error}
        </span>
      )}
    </section>
  );
}
