// Use an internal Markdown fragment so notes remain portable and never contain
// an absolute path, source code, or an executable command.
export const editorLinkPrefix = '#seamind-code/';

export interface EditorFileLink {
  fileId: string;
  label: string;
}

export function editorFileId(href: string): string | null {
  if (!href.startsWith(editorLinkPrefix)) return null;
  try {
    const id = decodeURIComponent(href.slice(editorLinkPrefix.length));
    return id && [...id].every((char) => char >= ' ' && char !== '\u007f')
      ? id
      : null;
  } catch {
    return null;
  }
}

export function editorFileMarkdown(fileId: string, title: string) {
  const label = (title.trim() || '代码文件')
    .replace(/[\r\n]+/g, ' ')
    .replace(/[\\[\]*_~<>|\x60]/g, '\\$&');
  const id = encodeURIComponent(fileId)
    .replaceAll('(', '%28')
    .replaceAll(')', '%29');
  return '[' + label + '](' + editorLinkPrefix + id + ')';
}
