import { GlobalTimerBar } from '../tasks/GlobalTimerBar';
import type { RecoverableDraft } from './app-storage';

export interface AppStatusBarProps {
  recoverableDraft: RecoverableDraft | null;
  libraryRootPath: string | null | undefined;
  onRestoreRecoverableDraft: () => void;
}

export function AppStatusBar({
  recoverableDraft,
  libraryRootPath,
  onRestoreRecoverableDraft,
}: AppStatusBarProps) {
  return (
    <footer className="statusbar">
      <span>
        <i className="status-indicator" />
        本地文件库
      </span>
      {recoverableDraft && (
        <button
          type="button"
          className="status-recover-draft"
          title={recoverableDraft.draft.title}
          onClick={onRestoreRecoverableDraft}
        >
          恢复草稿：{recoverableDraft.draft.title}
        </button>
      )}
      <span className="status-library-path" title={libraryRootPath ?? ''}>
        {libraryRootPath ?? '文件库目录尚未设置'}
      </span>
      <GlobalTimerBar />
    </footer>
  );
}
