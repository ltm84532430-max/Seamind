import type { MapDocument } from '../library/library';
import { readCodeBlockMeta } from '../knowledge/code-block-meta';
import type { CodeBlockHandlers, CodeBlockSourceRange } from './code-blocks';
import { codeLanguageDisplayName } from './code-syntax-utils';
import { loadCodeBacklinks } from './readable-code-workspace';
import type { CodeNote } from './article-code-model';
import { createArticleLines } from './article-code-lines';
import {
  action,
  copyAction,
  createCodeToolbar,
  element,
} from './article-code-toolbar';
import './article-code.css';

export interface ArticleCodeLayout {
  paginated: boolean;
  onLayout: () => void;
  revealLine: (row: HTMLElement) => void;
}

interface ArticleOptions {
  pre: HTMLElement;
  source: string;
  language: string;
  info: string;
  range?: CodeBlockSourceRange;
  handlers: CodeBlockHandlers;
  layout: ArticleCodeLayout;
  notes?: Map<string, CodeNote[]>;
  documents?: readonly MapDocument[];
  documentRelativePath?: string;
}

export function mountArticleCode({
  pre,
  source,
  language,
  info,
  range,
  handlers,
  layout,
  notes,
  documents = [],
  documentRelativePath,
}: ArticleOptions) {
  const meta = readCodeBlockMeta(info);
  const fileName = meta.sourceFile.split(/[\\/]/).pop() || meta.sourceFile;
  const footnotes = notes?.get(meta.id.toLowerCase()) ?? [];
  const lines = source.split(/\r\n?|\n/);
  const panel = element('kb-article-code');
  const label =
    language && language !== 'text'
      ? codeLanguageDisplayName(language)
      : '纯文本';
  panel.dataset.language = language || 'text';
  panel.dataset.sourceLength = String(source.length);
  for (const attr of pre.attributes) {
    if (attr.name.startsWith('data-'))
      panel.setAttribute(attr.name, attr.value);
  }
  if (meta.id) panel.id = 'code-' + meta.id;
  else if (pre.id) panel.id = pre.id;
  let closeDialog: (() => void) | undefined;
  const edit =
    range && handlers.onOpenCodeBlockEditor
      ? () => {
          closeDialog?.();
          handlers.onOpenCodeBlockEditor?.(language, source, range);
        }
      : undefined;
  function openDocument(target: string) {
    closeDialog?.();
    handlers.onOpenWikilink?.(target, { split: true });
  }
  function annotate(line: number, note?: CodeNote) {
    closeDialog?.();
    if (note && handlers.onEditFootnote) handlers.onEditFootnote(note.id);
    else if (range) handlers.onAddCodeFootnote?.(range, line);
  }
  function renderDetails(host: HTMLElement, reveal: (line: number) => void) {
    if (meta.sourceFile) {
      const file = element('kb-code-item');
      file.append(
        element('kb-code-path', meta.sourceFile),
        copyAction(meta.sourceFile, '复制文件路径'),
      );
      host.append(file);
    }
    if (meta.links.length) host.append(element('kb-code-caption', '关联文档'));
    for (const link of meta.links) {
      host.append(action(link, () => openDocument(link)));
    }
    if (footnotes.length) host.append(element('kb-code-caption', '代码脚注'));
    for (const note of footnotes) {
      const item = element('kb-code-item');
      const jump = action('第 ' + note.line + ' 行　' + note.plainText, () =>
        reveal(note.line),
      );
      jump.disabled = note.line > lines.length;
      item.append(jump);
      if (handlers.onEditFootnote)
        item.append(
          action(
            '编辑第 ' + note.line + ' 行脚注',
            () => annotate(note.line, note),
            'edit',
          ),
        );
      host.append(item);
    }
  }

  const onLine = range && handlers.onAddCodeFootnote ? annotate : undefined;
  const inline = createArticleLines(
    lines,
    language,
    footnotes,
    layout.paginated,
    onLine,
  );
  const toolbarOptions = { language: label, fileName, source, edit };
  const inlineToolbar = createCodeToolbar({
    ...toolbarOptions,
    wrapped: false,
    onWrap: (enabled) => {
      panel.classList.toggle('is-wrapped', enabled);
      layout.onLayout();
    },
    expand: openDialog,
  });
  panel.append(inlineToolbar, inline.viewport);

  const summaryText = [
    fileName,
    meta.links.length ? '关联文档 ' + meta.links.length : '',
    footnotes.length ? '脚注 ' + footnotes.length : '',
  ]
    .filter(Boolean)
    .join('  ·  ');
  if (summaryText) {
    const details = document.createElement('details');
    details.className = 'kb-code-details';
    const summary = document.createElement('summary');
    summary.textContent = summaryText;
    summary.title = summaryText;
    const list = element('kb-code-list');
    renderDetails(list, (line) => {
      const row = inline.rowAt(line);
      if (row) layout.revealLine(row);
    });
    details.append(summary, list);
    details.addEventListener('toggle', layout.onLayout);
    panel.append(details);
  }
  pre.replaceWith(panel);

  function openDialog() {
    if (closeDialog) return;
    const scroller = panel.closest<HTMLElement>('.markdown-rendered-preview');
    const returnFocus = document.activeElement;
    const originalTop = scroller?.scrollTop;
    const line = layout.paginated
      ? 1
      : inline.visibleLine(inlineToolbar.getBoundingClientRect().bottom);
    const dialog = document.createElement('dialog');
    dialog.className = 'kb-code-full';
    dialog.setAttribute('aria-label', label + ' 代码');
    const fontSize = getComputedStyle(panel).getPropertyValue(
      '--kb-read-font-size',
    );
    if (fontSize) dialog.style.setProperty('--kb-read-font-size', fontSize);
    const wrapped = panel.classList.contains('is-wrapped');
    dialog.classList.toggle('is-wrapped', wrapped);
    const full = createArticleLines(lines, language, footnotes, false, onLine);
    full.viewport.tabIndex = 0;
    full.viewport.setAttribute('aria-label', '代码正文');
    const rail = document.createElement('aside');
    rail.className = 'kb-code-list kb-code-rail';
    rail.setAttribute('aria-label', '笔记与关联');
    rail.hidden = window.innerWidth < 860;
    let loaded = false;
    let highlighted: HTMLElement | undefined;
    function showNotes() {
      if (loaded || rail.hidden) return;
      loaded = true;
      renderDetails(rail, (line) => {
        const row = full.rowAt(line);
        if (!row) return;
        highlighted?.classList.remove('is-footnote-flash');
        highlighted = row;
        row.classList.add('is-footnote-flash');
        row.scrollIntoView({ block: 'center', inline: 'nearest' });
      });
      if (!rail.childElementCount)
        rail.append(element('kb-code-caption', '点击行号添加脚注'));
      void loadCodeBacklinks(
        rail,
        documents,
        documentRelativePath,
        meta.id,
        openDocument,
        () => dialog.open,
      );
    }
    function close() {
      if (closeDialog !== close) return;
      closeDialog = undefined;
      full.dispose();
      dialog.close();
      dialog.remove();
      if (returnFocus instanceof HTMLElement && returnFocus.isConnected)
        returnFocus.focus({ preventScroll: true });
      if (scroller?.isConnected && originalTop !== undefined)
        scroller.scrollTop = originalTop;
    }
    closeDialog = close;
    const toolbar = createCodeToolbar({
      ...toolbarOptions,
      wrapped,
      onWrap: (enabled) => dialog.classList.toggle('is-wrapped', enabled),
      rail,
      toggleRail: () => {
        rail.hidden = !rail.hidden;
        showNotes();
      },
      close,
    });
    const content = element('kb-code-content');
    content.append(full.viewport, rail);
    dialog.append(toolbar, content);
    dialog.addEventListener('cancel', (e) => {
      e.preventDefault();
      close();
    });
    dialog.addEventListener('close', close, { once: true });
    dialog.addEventListener('keydown', (e) => e.stopPropagation());
    (panel.closest('.app-shell') ?? document.body).append(dialog);
    dialog.showModal();
    showNotes();
    full.viewport.focus({ preventScroll: true });
    if (line > 1) full.rowAt(line)?.scrollIntoView({ block: 'start' });
    full.viewport.scrollLeft = inline.viewport.scrollLeft;
  }

  return () => {
    closeDialog?.();
    inline.dispose();
    panel.replaceWith(pre);
  };
}
