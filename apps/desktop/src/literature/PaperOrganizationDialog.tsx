import { useEffect, useId, useRef, useState } from 'react';
import { literatureApi } from './literature-api';
import type {
  LocalPaperPdfPreview,
  PaperCollection,
  PaperFolderImportResult,
  PaperItem,
} from './types';

export type PaperOrganizationRequest =
  { kind: 'import' } | { kind: 'group'; papers: PaperItem[] };

interface PaperOrganizationDialogProps {
  request: PaperOrganizationRequest;
  collections: PaperCollection[];
  initialCollectionId: string | null;
  onClose: () => void;
  onImported: (
    result: PaperFolderImportResult,
    collectionId: string | null,
  ) => void;
  onGrouped: (
    collection: PaperCollection,
    add: boolean,
    changed: number,
  ) => void;
}

export function PaperOrganizationDialog({
  request,
  collections,
  initialCollectionId,
  onClose,
  onImported,
  onGrouped,
}: PaperOrganizationDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const activePreview = useRef<string | null>(null);
  const mounted = useRef(false);
  const titleId = useId();
  const collectionInputId = useId();
  const [collectionId, setCollectionId] = useState(initialCollectionId ?? '');
  const [recursive, setRecursive] = useState(true);
  const [operation, setOperation] = useState<
    'files' | 'folder' | 'import' | 'group' | null
  >(null);
  const [error, setError] = useState('');
  const [result, setResult] = useState<PaperFolderImportResult | null>(null);
  const [preview, setPreview] = useState<LocalPaperPdfPreview | null>(null);
  const [checked, setChecked] = useState<Set<number>>(new Set());
  const [query, setQuery] = useState('');
  const busy = operation !== null;
  const visibleFiles =
    preview?.files.filter((file) =>
      file.name.toLowerCase().includes(query.trim().toLowerCase()),
    ) ?? [];
  const visibleChecked =
    visibleFiles.length > 0 &&
    visibleFiles.every((file) => checked.has(file.index));
  const collection = collections.find((item) => item.id === collectionId);
  const importing = request.kind === 'import';
  const total = request.kind === 'group' ? request.papers.length : 0;
  const members =
    request.kind === 'group' && collection
      ? request.papers.filter((paper) =>
          paper.collectionIds.includes(collection.id),
        ).length
      : 0;

  useEffect(() => {
    const element = dialog.current;
    mounted.current = true;
    element?.showModal();
    return () => {
      mounted.current = false;
      element?.close();
      if (activePreview.current) {
        void literatureApi
          .discardPdfSelection(activePreview.current)
          .catch(() => {});
        activePreview.current = null;
      }
    };
  }, []);

  async function selectPdfs(fromFolder: boolean) {
    setOperation(fromFolder ? 'folder' : 'files');
    setError('');
    try {
      const response = await literatureApi.selectLocalPdfs(
        fromFolder,
        recursive,
      );
      if (!response) return;
      if (!mounted.current) {
        await literatureApi.discardPdfSelection(response.id);
        return;
      }
      activePreview.current = response.id;
      setPreview(response);
      setQuery('');
      setChecked(
        new Set(fromFolder ? [] : response.files.map((file) => file.index)),
      );
    } catch (cause) {
      setError(String(cause));
    } finally {
      setOperation(null);
    }
  }

  function toggleFiles(indices: number[], selected: boolean) {
    setChecked((current) => {
      const next = new Set(current);
      for (const index of indices) {
        if (selected) next.add(index);
        else next.delete(index);
      }
      return next;
    });
  }

  async function runImport() {
    if (!preview || checked.size === 0) return;
    setOperation('import');
    setError('');
    try {
      const response = await literatureApi.importLocalPdfs(
        preview.id,
        [...checked],
        collection?.id ?? null,
      );
      activePreview.current = null;
      setResult(response);
      onImported(response, collection?.id ?? null);
    } catch (cause) {
      setError(String(cause));
    } finally {
      setOperation(null);
    }
  }

  async function changeGroup(add: boolean) {
    if (request.kind !== 'group' || !collection) return;
    setOperation('group');
    setError('');
    try {
      const changed = await literatureApi.changeCollectionMembership(
        request.papers.map((paper) => paper.id),
        collection.id,
        add,
      );
      onGrouped(collection, add, changed);
    } catch (cause) {
      setError(String(cause));
    } finally {
      setOperation(null);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="lit-dialog-box lit-organize-dialog"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      <div className="lit-dialog-head">
        <span className="lit-dialog-title" id={titleId}>
          {importing ? '导入本地 PDF' : '管理文献集'}
        </span>
      </div>
      <div className="lit-dialog-body">
        {result ? (
          <div role="status" className="lit-organize-result">
            <strong>
              {result.imported + result.alreadyPresent + result.failed === 0
                ? '没有导入 PDF'
                : `已导入 ${result.imported} 份 · 已在库 ${result.alreadyPresent} 份 · 失败 ${result.failed} 份`}
            </strong>
            {result.failures.length > 0 && (
              <ul className="lit-import-failures">
                {result.failures.map(({ file, message }, index) => (
                  <li key={index}>
                    <strong>{file}</strong>
                    <span>{message}</span>
                  </li>
                ))}
              </ul>
            )}
            {result.failed > result.failures.length && (
              <span>另有 {result.failed - result.failures.length} 项失败</span>
            )}
          </div>
        ) : (
          <>
            <div className="lit-field-group">
              <label className="lit-field-label" htmlFor={collectionInputId}>
                文献集
              </label>
              <select
                id={collectionInputId}
                className="lit-dialog-select"
                value={collection?.id ?? ''}
                onChange={(event) => setCollectionId(event.target.value)}
                disabled={busy}
                autoFocus={!importing}
              >
                <option value="">
                  {importing ? '暂不分组' : '选择文献集'}
                </option>
                {collections.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </div>
            {importing ? (
              <>
                <div className="lit-pdf-pick-actions">
                  <button
                    type="button"
                    className={`lit-btn${preview ? '' : ' lit-btn-primary'}`}
                    disabled={busy}
                    onClick={() => void selectPdfs(false)}
                    autoFocus
                  >
                    选择 PDF 文件
                  </button>
                  <button
                    type="button"
                    className="lit-btn"
                    disabled={busy}
                    onClick={() => void selectPdfs(true)}
                  >
                    扫描文件夹
                  </button>
                  <label className="lit-organize-option">
                    <input
                      type="checkbox"
                      checked={recursive}
                      disabled={busy}
                      onChange={(event) => setRecursive(event.target.checked)}
                    />
                    包含子文件夹
                  </label>
                </div>
                {(operation === 'files' || operation === 'folder') && (
                  <div role="status" className="lit-organize-hint">
                    {operation === 'folder'
                      ? '等待选择文件夹并扫描 PDF…'
                      : '等待选择 PDF 文件…'}
                  </div>
                )}
                {preview && (
                  <section
                    className="lit-pdf-pick-preview"
                    aria-label="待导入的 PDF"
                  >
                    <div role="status" className="lit-organize-hint">
                      {preview.folder ? `${preview.folder} · ` : ''}
                      {preview.files.length === 0
                        ? '未找到 PDF'
                        : `找到 ${preview.files.length} 份 PDF，已勾选 ${checked.size} 份`}
                    </div>
                    {preview.files.length > 0 && (
                      <>
                        <div className="lit-pdf-pick-actions">
                          <input
                            type="search"
                            className="lit-text-input lit-pdf-pick-search"
                            placeholder="筛选 PDF 文件名"
                            aria-label="筛选 PDF 文件名"
                            value={query}
                            disabled={busy}
                            onChange={(event) => setQuery(event.target.value)}
                          />
                          <button
                            type="button"
                            className="lit-btn"
                            disabled={busy || visibleFiles.length === 0}
                            onClick={() =>
                              toggleFiles(
                                visibleFiles.map((file) => file.index),
                                !visibleChecked,
                              )
                            }
                          >
                            {visibleChecked
                              ? '取消全选当前列表'
                              : '全选当前列表'}
                          </button>
                        </div>
                        {visibleFiles.length > 0 ? (
                          <ul className="lit-pdf-pick-files">
                            {visibleFiles.map(({ index, name, sizeBytes }) => (
                              <li key={index}>
                                <label title={name}>
                                  <input
                                    type="checkbox"
                                    checked={checked.has(index)}
                                    disabled={busy}
                                    onChange={(event) =>
                                      toggleFiles([index], event.target.checked)
                                    }
                                  />
                                  <span className="lit-pdf-pick-name">
                                    {name}
                                  </span>
                                  <span className="lit-pdf-pick-size">
                                    {formatPdfSize(sizeBytes)}
                                  </span>
                                </label>
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <p className="lit-organize-hint">没有匹配的 PDF</p>
                        )}
                      </>
                    )}
                    {preview.failed > 0 && (
                      <details className="lit-organize-hint">
                        <summary>{preview.failed} 个项目读取失败</summary>
                        <ul className="lit-import-failures">
                          {preview.failures.map(({ file, message }, index) => (
                            <li key={index}>
                              <strong>{file}</strong>
                              <span>{message}</span>
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </section>
                )}
              </>
            ) : (
              <p className="lit-organize-hint">
                {collections.length === 0
                  ? '可在左侧「文献集」旁先创建一个分组。'
                  : collection
                    ? `已选 ${total} 篇，其中 ${members} 篇已在「${collection.name}」。`
                    : `已选 ${total} 篇论文。`}
              </p>
            )}
          </>
        )}
        {error && (
          <p className="lit-organize-error" role="alert">
            {error}
          </p>
        )}
      </div>
      <div className="lit-dialog-foot">
        <button
          type="button"
          className="lit-btn"
          disabled={busy}
          onClick={onClose}
        >
          {result ? '完成' : '取消'}
        </button>
        {importing && !result && (
          <button
            type="button"
            className="lit-btn lit-btn-primary"
            disabled={busy || checked.size === 0}
            onClick={runImport}
          >
            {operation === 'import'
              ? '正在导入…'
              : `导入选中的 PDF（${checked.size}）`}
          </button>
        )}
        {!importing && (
          <>
            <button
              type="button"
              className="lit-btn"
              disabled={busy || members === 0}
              onClick={() => void changeGroup(false)}
            >
              移出文献集
            </button>
            <button
              type="button"
              className="lit-btn lit-btn-primary"
              disabled={busy || !collection || members === total}
              onClick={() => void changeGroup(true)}
            >
              加入文献集
            </button>
          </>
        )}
      </div>
    </dialog>
  );
}

function formatPdfSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
