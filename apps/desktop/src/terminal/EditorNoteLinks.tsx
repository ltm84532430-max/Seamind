import { useMemo } from 'react';
import { WorkspaceMenu } from '../components/WorkspaceMenu';
import { normalizeGraphPath } from '../knowledge/knowledge-graph-index';
import { useVaultGraph } from '../knowledge/vault-graph-store';
import type { MapDocument } from '../library/library';
import '../knowledge/editor-file-links.css';

export function EditorNoteLinks({
  fileId,
  documents,
  onOpen,
}: {
  fileId: string;
  documents: readonly MapDocument[];
  onOpen: (note: MapDocument) => void;
}) {
  const { editorNotePaths } = useVaultGraph();
  const paths = editorNotePaths.get(fileId);
  const notes = useMemo(() => {
    if (!paths?.length) return [];
    const linked = new Set(paths);
    return documents.filter(
      (doc) =>
        doc.kind === 'doc' &&
        linked.has(normalizeGraphPath(doc.relativePath) ?? ''),
    );
  }, [documents, paths]);
  if (!notes.length) return null;
  if (notes.length === 1) {
    return (
      <button
        type="button"
        className="codelab-save-dot-btn cl-note-link"
        title={'打开引用笔记 · ' + notes[0].relativePath}
        onClick={() => onOpen(notes[0])}
      >
        引用笔记 1
      </button>
    );
  }
  return (
    <WorkspaceMenu
      label="打开引用此文件的笔记"
      align="start"
      trigger={'引用笔记 ' + notes.length}
      triggerClassName="codelab-save-dot-btn cl-note-link"
      panelClassName="cl-note-link-menu"
    >
      {notes.map((doc) => (
        <button
          key={doc.relativePath}
          type="button"
          role="menuitem"
          title={doc.relativePath}
          onClick={() => onOpen(doc)}
        >
          <strong>{doc.title}</strong>
          <small>{doc.relativePath}</small>
        </button>
      ))}
    </WorkspaceMenu>
  );
}
