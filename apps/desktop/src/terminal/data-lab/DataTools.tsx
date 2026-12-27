import { lazy, Suspense } from 'react';
import type {
  DataLabDbConnection,
  DataLabMountedFile,
} from '../terminal-codelab-model';

const Explorer = lazy(() => import('./Explorer'));
export interface ExplorerProps {
  visible?: boolean;
  afterInsert?: () => void;
  provider?: import('../../app/app-storage').ProviderSettings;
  origin?: string;
  ensureKernel: () => Promise<string | null>;
  kernelId?: string | null;
  sessionId?: string;
  files?: DataLabMountedFile[];
  connections?: DataLabDbConnection[];
  insertPython?: (code: string) => void;
  insertSql?: (code: string, id: string, resultName: string) => void;
  unavailable?: string;
  locked?: boolean;
  saveNote?: (title: string, source: string) => Promise<boolean> | boolean;
}

export function DataPanel(props: ExplorerProps & { close: () => void }) {
  return (
    <Suspense fallback={<span role="status">正在加载数据探索器…</span>}>
      <Explorer {...props} />
    </Suspense>
  );
}

export function DataTools({
  className,
  disabled,
  active,
  toggle,
}: {
  className: string;
  disabled?: boolean;
  active: boolean;
  toggle: () => void;
}) {
  return (
    <button
      className={className + (active ? ' is-active' : '')}
      disabled={disabled && !active}
      aria-pressed={active}
      type="button"
      title="数据探索器 · 清洗、制图、模型实验与时序分析"
      aria-label="数据探索器"
      onClick={toggle}
    >
      <svg
        width="15"
        height="15"
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        aria-hidden="true"
      >
        <rect x="2" y="3" width="16" height="14" rx="2" />
        <path d="M2 8h16M2 12.5h16M8 8v9" />
      </svg>
      {!className.includes('ide-activity-btn') && <span>数据</span>}
    </button>
  );
}
