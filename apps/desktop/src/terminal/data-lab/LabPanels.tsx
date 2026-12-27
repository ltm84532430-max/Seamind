import { useState } from 'react';
import { LabChevronRightIcon, LabCellsIcon } from '../CodeLabIcons';
import type { DataLabDbConnection } from '../terminal-codelab-model';

export function PanelToggle({
  side,
  label,
  shown,
  toggle,
}: {
  side: 'left' | 'right';
  label: string;
  shown: boolean;
  toggle: () => void;
}) {
  const title = (shown ? '收起' : '展开') + label;
  return (
    <button
      type="button"
      className="dl-icon dl-panel-toggle"
      aria-label={title}
      title={title}
      aria-expanded={shown}
      onClick={toggle}
    >
      <svg
        width="16"
        height="16"
        viewBox="0 0 16 16"
        stroke="currentColor"
        fill="none"
        aria-hidden="true"
      >
        <rect
          x="1.5"
          y="2.5"
          width="13"
          height="11"
          rx="1.5"
          strokeWidth="1.35"
        />
        <path d={side === 'left' ? 'M6 3v10' : 'M10 3v10'} strokeWidth="1.25" />
        {shown && (
          <rect
            x={side === 'left' ? 2 : 10.5}
            y="3"
            width="3.5"
            height="10"
            stroke="none"
            fill="currentColor"
            opacity=".22"
          />
        )}
      </svg>
    </button>
  );
}

type Connection = DataLabDbConnection;
type ConnectionProps = {
  connections: Connection[];
  term: string;
  insert: boolean;
  query: (sql: string, id: string) => void;
};

function endpoint(db: Connection) {
  return (
    db.filePath ||
    [db.host && [db.host, db.port].filter(Boolean).join(':'), db.database]
      .filter(Boolean)
      .join('/')
  );
}
function DatabaseRow({
  db,
  index,
  term,
  insert,
  query,
}: Omit<ConnectionProps, 'connections'> & { db: Connection; index: number }) {
  const [expanded, setExpanded] = useState(false);
  const [dismissed, setDismissed] = useState('');
  const target = endpoint(db);
  const caption = [db.name, db.dbType, target].join(' ');
  const filterTables = term && !caption.toLowerCase().includes(term);
  const tables = db.tables ?? [];
  const shown = filterTables
    ? tables.filter((t) =>
        [t.schema, t.name]
          .filter(Boolean)
          .join('.')
          .toLowerCase()
          .includes(term),
      )
    : tables;
  if (filterTables && !shown.length) return null;
  const open = term ? dismissed !== term : expanded;
  const name = db.name + (index ? ' #' + index : '');
  return (
    <div className="dl-db">
      <button
        className="dl-tree-row"
        type="button"
        aria-expanded={open}
        title={[name, db.dbType, target].filter(Boolean).join(' · ')}
        onClick={() =>
          term ? setDismissed(open ? term : '') : setExpanded(!open)
        }
      >
        <LabChevronRightIcon size={11} />
        <svg
          width="14"
          height="14"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.25"
          aria-hidden="true"
        >
          <ellipse cx="8" cy="3.5" rx="5.5" ry="2.1" />
          <path d="M2.5 3.5v9c0 2.8 11 2.8 11 0v-9M2.5 8c0 2.8 11 2.8 11 0" />
        </svg>
        <span>{db.name}</span>
        {!!index && <sup>#{index}</sup>}
        <small title={shown.length ? shown.length + ' 张表' : '未获取表结构'}>
          {shown.length || '—'}
        </small>
      </button>
      {open && (
        <div className="dl-db-tables">
          {target && <small title={target}>{target}</small>}
          {!shown.length && <small>请在数据设置中获取表结构</small>}
          {shown.map((t) => {
            const parts = [t.schema, t.name].filter((x): x is string => !!x);
            const label = parts.join('.');
            const hint =
              (insert ? '插入查询' : '复制查询') +
              ' · ' +
              label +
              ' · 前 500 行';
            return (
              <button
                key={label}
                className="dl-tree-row"
                title={hint}
                aria-label={hint}
                onClick={() => {
                  const q = db.dbType === 'mysql' ? '\u0060' : '"';
                  const table = parts
                    .map((n) => q + n.replaceAll(q, q + q) + q)
                    .join('.');
                  query('SELECT * FROM ' + table + ' LIMIT 500', db.id);
                }}
              >
                <LabCellsIcon size={12} />
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function DatabaseTree({
  connections,
  term,
  insert,
  query,
}: ConnectionProps) {
  const totals = new Map<string, number>();
  const seen = new Map<string, number>();
  for (const db of connections)
    totals.set(db.name, (totals.get(db.name) ?? 0) + 1);
  return (
    <details
      className="dl-group dl-databases"
      key={term ? 'search' : 'all'}
      open
    >
      <summary
        title={
          insert
            ? '插入只读 SQL，运行后在共享表查看结果'
            : '点击表名复制只读 SQL'
        }
      >
        <LabChevronRightIcon size={11} />
        数据库<small>{insert ? '插入' : '复制'} SQL · 500 行</small>
      </summary>
      {connections.map((db) => {
        const nth = (seen.get(db.name) ?? 0) + 1;
        seen.set(db.name, nth);
        return (
          <DatabaseRow
            key={db.id}
            db={db}
            index={totals.get(db.name)! > 1 ? nth : 0}
            term={term}
            insert={insert}
            query={query}
          />
        );
      })}
    </details>
  );
}
