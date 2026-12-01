import { MAX_MARKDOWN_NODE_NOTE_CHARS } from '../commands';

export interface NodeNoteDialogState {
  nodeId: string | null;
  nodePath: string;
  label: string;
  markdown: string;
  error: string;
}

export interface NodeNoteDialogProps {
  dialog: NodeNoteDialogState | null;
  previewHtml: string;
  onChange: (
    updater: (prev: NodeNoteDialogState | null) => NodeNoteDialogState | null,
  ) => void;
  onSave: () => void;
}

export function NodeNoteDialog({
  dialog,
  previewHtml,
  onChange,
  onSave,
}: NodeNoteDialogProps) {
  if (!dialog) return null;

  return (
    <div className="settings-backdrop node-note-backdrop">
      <section
        className="settings-dialog node-note-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="node-note-title"
      >
        <div className="settings-heading">
          <div>
            <span className="pane-kicker">NODE NOTE · MARKDOWN</span>
            <h2 id="node-note-title">{dialog.label} · 备注</h2>
          </div>
          <button
            type="button"
            className="dialog-close"
            aria-label="关闭节点备注"
            onClick={() => onChange(() => null)}
          >
            ×
          </button>
        </div>
        <label className="node-note-editor-label" htmlFor="node-note-editor">
          支持 Markdown、代码块和数学公式；备注会保存在导图的 YAML frontmatter
          中。
        </label>
        <textarea
          id="node-note-editor"
          className="node-note-editor"
          value={dialog.markdown}
          maxLength={MAX_MARKDOWN_NODE_NOTE_CHARS}
          onChange={(event) =>
            onChange((prev) =>
              prev
                ? { ...prev, markdown: event.target.value, error: '' }
                : prev,
            )
          }
          placeholder={'补充节点说明…\n\n例如：$E = mc^2$'}
          autoFocus
        />
        <div className="node-note-preview-wrap">
          <div className="node-note-preview-heading">预览</div>
          {previewHtml ? (
            <div
              className="node-note-preview markdown-body"
              dangerouslySetInnerHTML={{ __html: previewHtml }}
            />
          ) : (
            <div className="node-note-preview-empty">备注为空</div>
          )}
        </div>
        {dialog.error && (
          <p className="node-note-error" role="alert">
            {dialog.error}
          </p>
        )}
        <div className="node-note-actions">
          <span>
            {dialog.markdown.length} /{' '}
            {MAX_MARKDOWN_NODE_NOTE_CHARS.toLocaleString()}
          </span>
          <button
            type="button"
            className="agent-reject-button"
            onClick={() => onChange(() => null)}
          >
            取消
          </button>
          <button type="button" className="agent-apply-button" onClick={onSave}>
            保存备注
          </button>
        </div>
      </section>
    </div>
  );
}
