import type { TerminalCommandRequest } from '../../stores/use-terminal-dock-store';

export interface TerminalCommandConfirmModalProps {
  command: TerminalCommandRequest | null;
  cwdLabel: string;
  onCancel: () => void;
  onConfirm: () => void;
}

export function TerminalCommandConfirmModal({
  command,
  cwdLabel,
  onCancel,
  onConfirm,
}: TerminalCommandConfirmModalProps) {
  if (!command) return null;

  return (
    <div
      className="settings-backdrop terminal-command-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onCancel();
      }}
    >
      <section
        className="settings-dialog terminal-command-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="terminal-command-title"
      >
        <div className="settings-heading">
          <div>
            <span className="pane-kicker">LOCAL TERMINAL</span>
            <h2 id="terminal-command-title">运行本机命令？</h2>
          </div>
          <button
            type="button"
            className="dialog-close"
            aria-label="取消运行"
            onClick={onCancel}
          >
            ×
          </button>
        </div>
        <p className="terminal-command-warning">
          这段 {command.language} 代码将在 {cwdLabel || '当前工作目录'}{' '}
          中，以当前 Windows 用户权限执行。请先检查完整命令。
        </p>
        <pre className="terminal-command-preview">
          <code>{command.source}</code>
        </pre>
        <div className="settings-footer">
          <button type="button" className="done-button" onClick={onCancel}>
            取消
          </button>
          <button type="button" className="save-key-button" onClick={onConfirm}>
            确认并运行
          </button>
        </div>
      </section>
    </div>
  );
}
