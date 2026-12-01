import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import {
  terminalApi,
  type DataBusEntry,
  type DataFileInspection,
} from '../terminal-api';
import type { CodeLabTableOutput } from '../terminal-codelab-model';
import { LabCheckIcon, LabCopyIcon } from '../CodeLabIcons';
import { QuantDataGrid } from './QuantDataGrid';

export interface BusDatasetInspectorModalProps {
  initialVarName: string;
  pythonPath?: string | null;
  onClose: () => void;
}

function formatBytesCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const BusDatasetInspectorModal = memo(function BusDatasetInspectorModal({
  initialVarName,
  pythonPath,
  onClose,
}: BusDatasetInspectorModalProps) {
  const [busTables, setBusTables] = useState<DataBusEntry[]>([]);
  const [selectedName, setSelectedName] = useState(initialVarName);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [inspection, setInspection] = useState<DataFileInspection | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copiedKind, setCopiedKind] = useState<'py' | 'sql' | null>(null);

  const loadBusList = useCallback(async () => {
    setLoadingList(true);
    setError(null);
    try {
      const info = await terminalApi.getDataBusInfo({ sessionId: 'default' });
      setBusTables(info.tables);
      setSelectedName((prev) => {
        if (info.tables.some((t) => t.name === prev)) return prev;
        if (info.tables.some((t) => t.name === initialVarName)) {
          return initialVarName;
        }
        return info.tables[0]?.name ?? prev;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingList(false);
    }
  }, [initialVarName]);

  useEffect(() => {
    void loadBusList();
  }, [loadBusList]);

  const activeEntry = useMemo(
    () => busTables.find((t) => t.name === selectedName) ?? null,
    [busTables, selectedName],
  );

  useEffect(() => {
    if (!activeEntry) {
      setInspection(null);
      return;
    }
    let cancelled = false;
    setLoadingPreview(true);
    setError(null);
    void terminalApi
      .inspectDataFile({
        path: activeEntry.path,
        pythonPath: pythonPath ?? null,
        maxRows: 120,
      })
      .then((res) => {
        if (!cancelled) {
          setInspection(res);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setInspection(null);
          setError(err instanceof Error ? err.message : String(err));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingPreview(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeEntry, pythonPath]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const previewTable: CodeLabTableOutput | null = useMemo(() => {
    if (!inspection || !activeEntry) return null;
    return {
      kind: 'table',
      columns: inspection.columns,
      rows: inspection.previewRows,
      totalRows: inspection.rowCount ?? inspection.previewRows.length,
      truncated:
        inspection.rowCount != null
          ? inspection.rowCount > inspection.previewRows.length
          : false,
      engine: inspection.engine || activeEntry.format.toUpperCase(),
      boundVar: activeEntry.name,
    };
  }, [inspection, activeEntry]);

  const handleCopySnippet = (kind: 'py' | 'sql') => {
    const target = activeEntry?.name || selectedName;
    if (!target) return;
    const text =
      kind === 'py'
        ? `df = sm_load("${target}")`
        : `SELECT * FROM "${target}" LIMIT 100;`;
    void navigator.clipboard?.writeText(text).then(() => {
      setCopiedKind(kind);
      window.setTimeout(() => setCopiedKind(null), 1400);
    });
  };

  return (
    <div
      className="cl-bus-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="共享数据总线变量检查器"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="cl-bus-modal">
        <div className="cl-bus-modal-head">
          <div className="cl-bus-modal-title-group">
            <span className="cl-param-badge">BUS</span>
            <h3 className="cl-bus-modal-title">
              {activeEntry ? activeEntry.name : selectedName || '共享数据总线'}
            </h3>
            {activeEntry && (
              <span className="cl-bus-modal-sub">
                {activeEntry.format.toUpperCase()} ·{' '}
                {formatBytesCompact(activeEntry.sizeBytes)}
                {inspection?.rowCount != null
                  ? ` · ${inspection.rowCount.toLocaleString('en-US')} 行 × ${inspection.columns.length} 列`
                  : ''}
              </span>
            )}
          </div>
          <div className="cl-bus-modal-actions">
            {activeEntry && (
              <>
                <button
                  type="button"
                  className="cl-iplot-btn"
                  onClick={() => handleCopySnippet('py')}
                  title={`复制 Python 读取代码 sm_load("${activeEntry.name}")`}
                >
                  {copiedKind === 'py' ? (
                    <LabCheckIcon size={10} />
                  ) : (
                    <LabCopyIcon size={10} />
                  )}
                  <span>Python sm_load</span>
                </button>
                <button
                  type="button"
                  className="cl-iplot-btn"
                  onClick={() => handleCopySnippet('sql')}
                  title={`复制 DuckDB SQL 查询 SELECT * FROM "${activeEntry.name}"`}
                >
                  {copiedKind === 'sql' ? (
                    <LabCheckIcon size={10} />
                  ) : (
                    <LabCopyIcon size={10} />
                  )}
                  <span>SQL SELECT</span>
                </button>
              </>
            )}
            <button
              type="button"
              className="cl-iplot-btn"
              onClick={() => void loadBusList()}
              disabled={loadingList}
            >
              刷新
            </button>
            <button
              type="button"
              className="cl-iplot-btn"
              onClick={onClose}
              aria-label="关闭总线检查器"
            >
              关闭
            </button>
          </div>
        </div>

        {busTables.length > 0 && (
          <div className="cl-bus-modal-tabs" role="tablist">
            {busTables.map((entry) => (
              <button
                key={entry.name}
                type="button"
                role="tab"
                aria-selected={entry.name === selectedName}
                className={`cl-bus-tab-chip${entry.name === selectedName ? ' is-active' : ''}`}
                onClick={() => setSelectedName(entry.name)}
              >
                <span>{entry.name}</span>
                <span className="cl-bus-col-type">
                  {entry.format} · {formatBytesCompact(entry.sizeBytes)}
                </span>
              </button>
            ))}
          </div>
        )}

        <div className="cl-bus-modal-body">
          {loadingList ? (
            <div className="cl-bus-empty">正在扫描共享数据总线表…</div>
          ) : busTables.length === 0 ? (
            <div className="cl-bus-empty">
              当前会话总线暂无已物化数据表。可在 SQL 格填入「→ 总线变量」或在
              Python 中执行 <code>sm_save("表名", df)</code> 自动写入。
            </div>
          ) : error ? (
            <div className="cl-bus-empty">{error}</div>
          ) : loadingPreview ? (
            <div className="cl-bus-empty">
              正在读取 {selectedName} 的列结构与样本数据…
            </div>
          ) : previewTable ? (
            <>
              <div className="cl-bus-schema-strip">
                {previewTable.columns.map((col) => (
                  <span key={col.name} className="cl-bus-col-chip">
                    <span>{col.name}</span>
                    <span className="cl-bus-col-type">{col.dataType}</span>
                  </span>
                ))}
              </div>
              <QuantDataGrid table={previewTable} />
            </>
          ) : (
            <div className="cl-bus-empty">
              未找到总线表 <code>{selectedName}</code>，请先运行对应上游单元格。
            </div>
          )}
        </div>
      </div>
    </div>
  );
});
