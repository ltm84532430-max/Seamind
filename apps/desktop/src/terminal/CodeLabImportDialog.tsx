import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { DevelopmentFileIcon } from '../development/DevelopmentFileIcon';
import { LabCloseIcon, LabCodeIcon, LabFolderIcon } from './CodeLabIcons';
import {
  collectImportFiles,
  importCodeLabFiles,
  IMPORT_ACCEPT,
  MAX_IMPORT_BYTES,
  MAX_IMPORT_COUNT,
  type ImportCandidate,
} from './codelab-import';
import {
  flushCodeLabStorage,
  isCodeLabIdbActive,
} from './codelab-storage-engine';
import {
  UNCATEGORIZED_CODELAB_FOLDER,
  type CodeLabSavedFile,
} from './terminal-codelab-model';
import './codelab-ui/codelab-import.css';

interface ImportProps {
  folders: string[];
  initialFolder: string;
  onClose: () => void;
  onImported: (files: CodeLabSavedFile[], renamed: number) => void;
}

export function CodeLabImportDialog({
  folders,
  initialFolder,
  onClose,
  onImported,
}: ImportProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const [folder, setFolder] = useState(initialFolder);
  const [items, setItems] = useState<ImportCandidate[]>([]);
  const [selected, setSelected] = useState(new Set<ImportCandidate>());
  const [skipped, setSkipped] = useState(0);
  const [filter, setFilter] = useState('');
  const [page, setPage] = useState(0);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [partial, setPartial] = useState<Awaited<
    ReturnType<typeof importCodeLabFiles>
  > | null>(null);
  useEffect(() => {
    const modal = dialog.current!;
    folderInput.current?.setAttribute('webkitdirectory', '');
    modal.showModal();
    return () => modal.close();
  }, []);

  const choose = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = '';
    if (!files.length) return;
    const choices = collectImportFiles(files);
    setItems(choices);
    setSkipped(files.length - choices.length);
    setSelected(new Set(choices.length <= MAX_IMPORT_COUNT ? choices : []));
    setFilter('');
    setPage(0);
    setErrors(choices.length ? [] : ['没有找到支持的源码或 Jupyter 笔记本。']);
  };
  const query = filter.trim().toLowerCase();
  const visible = query
    ? items.filter((item) => item.path.toLowerCase().includes(query))
    : items;
  const start = page * MAX_IMPORT_COUNT;
  const rows = visible.slice(start, start + MAX_IMPORT_COUNT);
  const allChecked =
    rows.length > 0 && rows.every((item) => selected.has(item));
  const toggle = (rows: ImportCandidate[], checked: boolean) => {
    const next = new Set(selected);
    for (const item of rows) {
      if (checked) next.add(item);
      else next.delete(item);
    }
    setSelected(next);
    setErrors([]);
  };
  const bytes = Array.from(selected).reduce(
    (sum, item) => sum + item.file.size,
    0,
  );
  const overLimit =
    selected.size > MAX_IMPORT_COUNT || bytes > MAX_IMPORT_BYTES;
  const isFolder = Boolean(items[0]?.directory);
  const close = () => {
    if (busy) return;
    if (partial) onImported(partial.added, partial.renamed);
    else onClose();
  };

  const confirm = async () => {
    if (busy || overLimit || !selected.size) return;
    setBusy(true);
    setErrors([]);
    try {
      const result = await importCodeLabFiles(
        items.filter((item) => selected.has(item)),
        folder,
      );
      if (result.added.length && isCodeLabIdbActive()) {
        const written = await flushCodeLabStorage();
        if (!written.ok)
          result.errors.unshift(
            '已载入编辑器，磁盘写入失败，请及时备份。' + (written.error ?? ''),
          );
      }
      if (!result.errors.length) {
        onImported(result.added, result.renamed);
        return;
      }
      setErrors(result.errors);
      if (result.added.length) setPartial(result);
    } catch (error) {
      setErrors([
        error instanceof Error ? error.message : '导入失败，请重新选择文件。',
      ]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <dialog
      className="lab-import"
      ref={dialog}
      aria-label="导入外部文件"
      onKeyDown={(event) => event.stopPropagation()}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <header>
        <strong>导入外部文件</strong>
        <button
          type="button"
          className="obsidian-icon-btn"
          aria-label="关闭导入"
          disabled={busy}
          onClick={close}
        >
          <LabCloseIcon size={15} />
        </button>
      </header>
      <div className="lab-import-body">
        {partial ? (
          <strong>已导入 {partial.added.length} 个文件</strong>
        ) : (
          <>
            <div className="lab-import-actions">
              <button
                type="button"
                disabled={busy}
                onClick={() => fileInput.current?.click()}
              >
                <LabCodeIcon size={16} />
                选择文件
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => folderInput.current?.click()}
              >
                <LabFolderIcon size={16} />
                选择文件夹
              </button>
              <input
                type="file"
                hidden
                multiple
                accept={IMPORT_ACCEPT}
                ref={fileInput}
                onChange={choose}
              />
              <input
                type="file"
                hidden
                multiple
                ref={folderInput}
                onChange={choose}
              />
            </div>
            <p>
              支持 Python、C、C++、SQL、R 和 .ipynb。导入 GitHub
              项目时，请先解压 ZIP，再选择项目文件夹。
            </p>
            <label className="lab-import-destination">
              导入到
              <select
                disabled={busy}
                value={folder}
                onChange={(event) => setFolder(event.target.value)}
              >
                {Array.from(new Set([...folders, folder])).map((path) => (
                  <option key={path} value={path}>
                    {isFolder && path === UNCATEGORIZED_CODELAB_FOLDER
                      ? '编辑器根目录'
                      : path}
                  </option>
                ))}
              </select>
            </label>
            {items.length > 0 && (
              <div className="lab-import-preview">
                <div className="lab-import-filter">
                  <label>
                    <input
                      type="checkbox"
                      disabled={busy || !rows.length}
                      checked={allChecked}
                      onChange={(event) => toggle(rows, event.target.checked)}
                    />
                    {visible.length > MAX_IMPORT_COUNT
                      ? '全选本页'
                      : query
                        ? '全选匹配项'
                        : '全选'}
                  </label>
                  <input
                    type="search"
                    aria-label="筛选文件路径"
                    placeholder="筛选路径或文件名"
                    disabled={busy}
                    value={filter}
                    onChange={(event) => {
                      setFilter(event.target.value);
                      setPage(0);
                    }}
                  />
                  <span>{visible.length} 个</span>
                </div>
                <div className="lab-import-rows" key={query + ':' + page}>
                  {rows.map((item, index) => (
                    <label key={index} title={item.path}>
                      <input
                        type="checkbox"
                        checked={selected.has(item)}
                        disabled={busy}
                        onChange={(event) =>
                          toggle([item], event.target.checked)
                        }
                      />
                      <DevelopmentFileIcon name={item.file.name} size={15} />
                      <span dir="auto">{item.path}</span>
                      <small>{Math.ceil(item.file.size / 1024)} KB</small>
                    </label>
                  ))}
                  {!visible.length && <p>没有匹配的文件</p>}
                </div>
                {visible.length > MAX_IMPORT_COUNT && (
                  <div className="lab-import-filter">
                    <button
                      type="button"
                      disabled={busy || !page}
                      onClick={() => setPage(page - 1)}
                    >
                      上一页
                    </button>
                    <span>
                      {start + 1} – {start + rows.length} / {visible.length}
                    </span>
                    <button
                      type="button"
                      disabled={busy || start + rows.length >= visible.length}
                      onClick={() => setPage(page + 1)}
                    >
                      下一页
                    </button>
                  </div>
                )}
                <p>
                  已选 {selected.size} / {items.length} 个 ·{' '}
                  {(bytes / 1048576).toFixed(2)} MB
                  {skipped > 0 && ' · 已忽略 ' + skipped + ' 个无关文件'}
                </p>
              </div>
            )}
            {overLimit && (
              <p role="alert">每次最多 200 个文件，合计不超过 32 MB。</p>
            )}
            <p>
              保留文件夹层级，同名副本自动编号。只导入源码和笔记，不执行代码，也不会改动原文件。
            </p>
          </>
        )}
        {!!errors.length && (
          <div role="alert" className="lab-import-errors">
            {errors.map((error, i) => (
              <div key={i}>{error}</div>
            ))}
          </div>
        )}
      </div>
      <footer>
        {!partial && (
          <button type="button" disabled={busy} onClick={close}>
            取消
          </button>
        )}
        <button
          type="button"
          className="is-primary"
          disabled={busy || (!partial && (!selected.size || overLimit))}
          onClick={partial ? close : confirm}
        >
          {partial
            ? '完成'
            : busy
              ? '正在导入…'
              : selected.size
                ? '导入 ' + selected.size + ' 个文件'
                : '导入'}
        </button>
      </footer>
    </dialog>
  );
}
