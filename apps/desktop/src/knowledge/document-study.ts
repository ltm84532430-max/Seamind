import type { MapDocument } from '../library/library';

export const DOCUMENT_STUDY_TAG = '学习路径';

function folderOf(path: string): string {
  const normalized = path.replace(/\\/g, '/');
  return normalized.slice(0, Math.max(0, normalized.lastIndexOf('/')));
}

export function documentStudyScope(
  documents: readonly MapDocument[],
  pathId: string,
) {
  const path = documents.find(
    (doc) =>
      doc.id === pathId &&
      doc.kind === 'doc' &&
      doc.tags.includes(DOCUMENT_STUDY_TAG),
  );
  if (!path) return null;
  const folder = folderOf(path.relativePath);
  const siblings = documents.filter(
    (doc) =>
      doc.kind === 'doc' &&
      doc.id !== path.id &&
      folderOf(doc.relativePath) === folder,
  );
  return { path, folder, materials: siblings.length ? siblings : [path] };
}
