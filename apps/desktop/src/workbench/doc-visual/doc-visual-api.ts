import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import type { DocVisualRecord } from './doc-visual-types';

export const docVisualApi = {
  load: (args: { docPath: string }) =>
    invoke<DocVisualRecord | null>('doc_visual_load', args),
  save: (args: { record: DocVisualRecord }) =>
    invoke<DocVisualRecord>('doc_visual_save', args),
  remove: (args: { docPath: string }) =>
    invoke<boolean>('doc_visual_delete', args),
  rename: (args: { oldPath: string; newPath: string }) =>
    invoke<boolean>('doc_visual_rename', args),
  prepareRuntimeFile: (args: {
    docPath: string;
    versionId: string;
    html: string;
  }) => invoke<string>('doc_visual_prepare_runtime_file', args),
};

export async function loadDocVisualSafe(
  docPath: string,
): Promise<DocVisualRecord | null> {
  if (!docPath.trim()) return null;
  try {
    const record = await docVisualApi.load({ docPath });
    if (
      record &&
      Array.isArray(record.versions) &&
      record.versions.length > 0
    ) {
      return record;
    }
    return null;
  } catch {
    return null;
  }
}

export async function saveDocVisualSafe(
  record: DocVisualRecord,
): Promise<DocVisualRecord> {
  try {
    const saved = await docVisualApi.save({ record });
    return saved ?? record;
  } catch {
    return record;
  }
}

export async function deleteDocVisualSafe(docPath: string): Promise<boolean> {
  if (!docPath.trim()) return false;
  try {
    return Boolean(await docVisualApi.remove({ docPath }));
  } catch {
    return false;
  }
}

export async function renameDocVisualSafe(
  oldPath: string,
  newPath: string,
): Promise<boolean> {
  if (!oldPath.trim() || !newPath.trim() || oldPath === newPath) return false;
  try {
    return Boolean(await docVisualApi.rename({ oldPath, newPath }));
  } catch {
    return false;
  }
}

/**
 * Writes the composed sandbox HTML to a Tauri asset-scoped runtime file and returns
 * its `asset://` / `http://asset.localhost/...` URL so inline `<script>` runs freely
 * without inheriting the parent Tauri CSP, while staying strictly isolated by
 * `<iframe sandbox="allow-scripts">`. Falls back to a Blob URL outside Tauri.
 */
export async function prepareDocVisualRuntimeUrl(args: {
  docPath: string;
  versionId: string;
  composedHtml: string;
  cacheBust: number;
}): Promise<{ url: string; mode: 'asset' | 'blob'; revoke?: () => void }> {
  if (args.docPath.trim()) {
    try {
      const filePath = await docVisualApi.prepareRuntimeFile({
        docPath: args.docPath,
        versionId: args.versionId,
        html: args.composedHtml,
      });
      if (filePath && typeof filePath === 'string') {
        const assetUrl = convertFileSrc(filePath);
        const sep = assetUrl.includes('?') ? '&' : '?';
        return {
          url: `${assetUrl}${sep}v=${encodeURIComponent(args.versionId)}&r=${args.cacheBust}`,
          mode: 'asset',
        };
      }
    } catch {
      // Fall back to Blob URL in non-Tauri environments
    }
  }
  const blob = new Blob([args.composedHtml], {
    type: 'text/html;charset=utf-8',
  });
  const blobUrl = URL.createObjectURL(blob);
  return {
    url: blobUrl,
    mode: 'blob',
    revoke: () => URL.revokeObjectURL(blobUrl),
  };
}
