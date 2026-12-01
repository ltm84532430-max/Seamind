import { memo, useState } from 'react';
import {
  LabCheckIcon,
  LabChevronDownIcon,
  LabCopyIcon,
  LabLockIcon,
  LabStopIcon,
} from '../CodeLabIcons';
import type { DataLabDbConnection } from '../terminal-codelab-model';
import { CodeLabDropdown, CodeLabMenuItem } from './CodeLabDropdown';

/* ==========================================================================
   Seamind CodeLab — Institutional SQL Command Ribbon
   Replaces native HTML <select> / <input> form strips with flat command chips,
   engine color dots, read-only lock badge, and 1-click sm_load() bus token.
   ========================================================================== */

export interface SqlCommandRibbonProps {
  cellId: string;
  sqlConnectionId?: string;
  sqlResultVar?: string;
  sqlPageSize?: number;
  sqlAttachDbIds?: string[];
  dbConnections: readonly DataLabDbConnection[];
  isRunning: boolean;
  onChangeSqlConfig: (
    cellId: string,
    patch: {
      sqlConnectionId?: string;
      sqlResultVar?: string;
      sqlPageSize?: number;
      sqlAttachDbIds?: string[];
    },
  ) => void;
  onCancelSqlCell?: (cellId: string) => void;
  onInspectBusVar?: (varName: string) => void;
}

const PAGE_SIZE_OPTIONS = [100, 200, 500, 1000] as const;

function engineTone(dbType?: string): { code: string; color: string } {
  const t = (dbType ?? '').toLowerCase();
  if (t === 'postgres' || t === 'postgresql') {
    return { code: 'PG', color: '#2563eb' };
  }
  if (t === 'duckdb') return { code: 'DUCK', color: '#d97706' };
  if (t === 'mysql') return { code: 'MY', color: '#0891b2' };
  if (t === 'sqlite') return { code: 'SQL3', color: '#64748b' };
  return { code: 'LOCAL', color: '#64748b' };
}

export const SqlCommandRibbon = memo(function SqlCommandRibbon({
  cellId,
  sqlConnectionId,
  sqlResultVar,
  sqlPageSize,
  sqlAttachDbIds,
  dbConnections,
  isRunning,
  onChangeSqlConfig,
  onCancelSqlCell,
  onInspectBusVar,
}: SqlCommandRibbonProps) {
  const [copiedLoad, setCopiedLoad] = useState(false);

  const activeConn = sqlConnectionId
    ? (dbConnections.find((c) => c.id === sqlConnectionId) ?? null)
    : null;
  const tone = engineTone(activeConn?.dbType);
  const pageSize = sqlPageSize ?? 200;
  const trimmedVar = (sqlResultVar ?? '').trim();

  const handleCopySmLoad = () => {
    if (!trimmedVar) return;
    void navigator.clipboard?.writeText(`sm_load("${trimmedVar}")`).then(() => {
      setCopiedLoad(true);
      window.setTimeout(() => setCopiedLoad(false), 1400);
    });
  };

  const attachableConns = !sqlConnectionId
    ? dbConnections.filter(
        (c) =>
          c.dbType === 'postgres' ||
          c.dbType === 'sqlite' ||
          c.dbType === 'duckdb',
      )
    : [];

  return (
    <div
      className="cl-sql-ribbon"
      role="region"
      aria-label="SQL 数据源与总线配置"
    >
      {/* Custom Connection Picker Chip */}
      <CodeLabDropdown
        align="left"
        menuMinWidth={248}
        triggerClassName="cl-ribbon-chip is-conn"
        triggerTitle="切换 SQL 执行连接源"
        trigger={
          <>
            <span
              className="cl-engine-dot"
              style={{ backgroundColor: tone.color }}
              aria-hidden="true"
            />
            <span className="cl-engine-code">{tone.code}</span>
            <span className="cl-ribbon-conn-name">
              {activeConn ? activeConn.name : '本地 DuckDB / SQLite'}
            </span>
            {activeConn && (activeConn.readOnly ?? true) && (
              <span className="cl-ro-tag" title="会话级只读保护">
                <LabLockIcon size={9.5} />
                <span>只读</span>
              </span>
            )}
            <LabChevronDownIcon size={10} />
          </>
        }
      >
        {(close) => (
          <>
            <div className="cl-menu-section-label">数据源连接</div>
            <CodeLabMenuItem
              label="本地文件 (DuckDB 联邦 / SQLite)"
              hint="LOCAL"
              dotColor="#64748b"
              active={!sqlConnectionId}
              onSelect={() => {
                onChangeSqlConfig(cellId, { sqlConnectionId: '' });
                close();
              }}
            />
            {dbConnections.length > 0 && <div className="cl-menu-sep" />}
            {dbConnections.map((conn) => {
              const ct = engineTone(conn.dbType);
              return (
                <CodeLabMenuItem
                  key={conn.id}
                  label={conn.name}
                  hint={`${ct.code}${conn.readOnly === false ? '·读写' : '·只读'}`}
                  dotColor={ct.color}
                  active={sqlConnectionId === conn.id}
                  onSelect={() => {
                    onChangeSqlConfig(cellId, { sqlConnectionId: conn.id });
                    close();
                  }}
                />
              );
            })}
          </>
        )}
      </CodeLabDropdown>

      <span className="cl-ribbon-sep" aria-hidden="true" />

      {/* Inline Shared Data-Bus Variable Token */}
      <div
        className={`cl-bus-token${trimmedVar ? ' is-bound' : ''}`}
        title="执行成功后自动将结果写成 Parquet 注入 Python / R 共享总线（sm_load 可读）"
      >
        <span className="cl-bus-arrow" aria-hidden="true">
          →
        </span>
        <input
          type="text"
          className="cl-bus-input"
          value={sqlResultVar ?? ''}
          onChange={(e) =>
            onChangeSqlConfig(cellId, { sqlResultVar: e.target.value })
          }
          placeholder="写入总线变量…"
          aria-label="共享总线变量名"
        />
        {trimmedVar && onInspectBusVar && (
          <button
            type="button"
            className="cl-bus-inspect-btn"
            onClick={() => onInspectBusVar(trimmedVar)}
            title={`检查总线表 ${trimmedVar} 的列结构与数据样本`}
          >
            预览
          </button>
        )}
        {trimmedVar && (
          <button
            type="button"
            className="cl-bus-copy-btn"
            onClick={handleCopySmLoad}
            title={`复制 sm_load("${trimmedVar}")`}
            aria-label={`复制 sm_load("${trimmedVar}")`}
          >
            {copiedLoad ? (
              <LabCheckIcon size={10} />
            ) : (
              <LabCopyIcon size={10} />
            )}
          </button>
        )}
      </div>

      <span className="cl-ribbon-sep" aria-hidden="true" />

      {/* Custom Page-Size Chip */}
      <CodeLabDropdown
        align="left"
        menuMinWidth={122}
        triggerClassName="cl-ribbon-chip is-compact"
        triggerTitle="服务端分页单页行数"
        trigger={
          <>
            <span className="cl-ribbon-num">{pageSize} 行</span>
            <LabChevronDownIcon size={10} />
          </>
        }
      >
        {(close) => (
          <>
            <div className="cl-menu-section-label">分页上限</div>
            {PAGE_SIZE_OPTIONS.map((size) => (
              <CodeLabMenuItem
                key={size}
                label={`${size} 行 / 页`}
                active={pageSize === size}
                onSelect={() => {
                  onChangeSqlConfig(cellId, { sqlPageSize: size });
                  close();
                }}
              />
            ))}
          </>
        )}
      </CodeLabDropdown>

      {/* DuckDB Federated Attach Chips */}
      {attachableConns.length > 0 && (
        <>
          <span className="cl-ribbon-sep" aria-hidden="true" />
          <div
            className="cl-federate-group"
            title="勾选后以 DuckDB 只读 ATTACH 挂载，支持跨源联邦 JOIN"
          >
            <span className="cl-federate-kicker">ATTACH</span>
            {attachableConns.map((conn) => {
              const attached = (sqlAttachDbIds ?? []).includes(conn.id);
              return (
                <button
                  key={conn.id}
                  type="button"
                  className={`cl-federate-chip${attached ? ' is-active' : ''}`}
                  onClick={() => {
                    const prev = sqlAttachDbIds ?? [];
                    const next = attached
                      ? prev.filter((id) => id !== conn.id)
                      : [...prev, conn.id];
                    onChangeSqlConfig(cellId, { sqlAttachDbIds: next });
                  }}
                >
                  {attached ? '✓ ' : '+ '}
                  {conn.database || conn.name}
                </button>
              );
            })}
          </div>
        </>
      )}

      {/* Active Query Stop Pill */}
      {isRunning && onCancelSqlCell && (
        <button
          type="button"
          className="cl-ribbon-stop-btn"
          onClick={() => onCancelSqlCell(cellId)}
          title="取消正在执行的 SQL 查询"
        >
          <LabStopIcon size={9.5} />
          <span>停止查询</span>
        </button>
      )}
    </div>
  );
});
