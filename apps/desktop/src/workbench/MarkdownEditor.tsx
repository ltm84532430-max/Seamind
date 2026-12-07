import {
  forwardRef,
  memo,
  useEffect,
  useImperativeHandle,
  useRef,
} from 'react';
import { undo, redo } from '@codemirror/commands';
import { markdown } from '@codemirror/lang-markdown';
import {
  Annotation,
  EditorState,
  Extension,
  Transaction,
} from '@codemirror/state';
import { basicSetup, EditorView } from 'codemirror';
import { createMarkdownMinimap } from './markdown-minimap';
import type { MarkdownMinimapController } from './markdown-minimap';
import { createPasteTransaction } from './markdown-editor-paste';
import { createMarkdownFootnoteEditorExtension } from './markdown-footnote-cm';
import { formatTextForFootnotePaste } from './markdown-footnotes';

export interface MarkdownSelection {
  from: number;
  to: number;
  lineIndex: number;
}

export interface MarkdownEditorHandle {
  applyDocument(
    markdown: string,
    options?: {
      lineIndex?: number;
      endLineIndex?: number;
      cursorOffset?: number;
      focus?: boolean;
    },
  ): void;
  selectLine(lineIndex: number, focus?: boolean): void;
  selectLines(lineIndex: number, endLineIndex: number, focus?: boolean): void;
  getSelection(): MarkdownSelection | null;
  getValue(): string;
  undo(): boolean;
  redo(): boolean;
  focus(): void;
  replaceRange(from: number, to: number, text: string): void;
}

const externalDocumentUpdate = Annotation.define<boolean>();

interface MarkdownEditorProps {
  id: string;
  value: string;
  onChange: (value: string) => void;
  onSelectionChange: (selection: MarkdownSelection) => void;
  onTopVisibleLineChange?: (lineIndex: number) => void;
  onUserScrollStart?: () => void;
  /** "plain" edits text that is not Markdown, such as a diagram's source, without highlighting. */
  language?: 'markdown' | 'plain';
  ariaLabel?: string;
  extraExtensions?: Extension[];
  hideMinimap?: boolean;
  readOnly?: boolean;
  onPaste?: (event: ClipboardEvent, view: EditorView) => boolean;
}

function findChange(
  previous: string,
  next: string,
): { from: number; to: number; insert: string } {
  let from = 0;
  const sharedLength = Math.min(previous.length, next.length);
  while (from < sharedLength && previous[from] === next[from]) from += 1;
  if (from > 0 && /[\uD800-\uDBFF]/.test(previous[from - 1])) from -= 1;

  let suffix = 0;
  while (
    suffix < previous.length - from &&
    suffix < next.length - from &&
    previous[previous.length - suffix - 1] === next[next.length - suffix - 1]
  ) {
    suffix += 1;
  }
  const previousEnd = previous.length - suffix;
  if (suffix > 0 && /[\uDC00-\uDFFF]/.test(previous[previousEnd])) suffix -= 1;

  return {
    from,
    to: previous.length - suffix,
    insert: next.slice(from, next.length - suffix),
  };
}

function normalizeLineEndings(value: string): string {
  return value.replace(/\r\n?/g, '\n');
}

function linePosition(value: string, lineIndex: number): number {
  const lines = value.split(/\r?\n/);
  const target = Math.max(0, Math.min(lineIndex, lines.length - 1));
  let position = 0;
  for (let index = 0; index < target; index += 1)
    position += lines[index].length + 1;
  return position;
}

const MarkdownEditor = forwardRef<MarkdownEditorHandle, MarkdownEditorProps>(
  function MarkdownEditor(
    {
      id,
      value,
      onChange,
      onSelectionChange,
      onTopVisibleLineChange,
      onUserScrollStart,
      language = 'markdown',
      ariaLabel = 'Markdown 源文本',
      extraExtensions,
      hideMinimap = false,
      readOnly = false,
      onPaste,
    },
    ref,
  ) {
    const hostRef = useRef<HTMLDivElement>(null);
    const viewRef = useRef<EditorView | null>(null);
    const valueRef = useRef(value);
    const onChangeRef = useRef(onChange);
    const onSelectionChangeRef = useRef(onSelectionChange);
    const onTopVisibleLineChangeRef = useRef(onTopVisibleLineChange);
    const onUserScrollStartRef = useRef(onUserScrollStart);
    const extraExtensionsRef = useRef(extraExtensions);
    const onPasteRef = useRef(onPaste);
    valueRef.current = value;
    onChangeRef.current = onChange;
    onSelectionChangeRef.current = onSelectionChange;
    onTopVisibleLineChangeRef.current = onTopVisibleLineChange;
    onUserScrollStartRef.current = onUserScrollStart;
    extraExtensionsRef.current = extraExtensions;
    onPasteRef.current = onPaste;

    useEffect(() => {
      if (!hostRef.current) return;
      let minimap: MarkdownMinimapController | null = null;
      const view = new EditorView({
        doc: normalizeLineEndings(valueRef.current),
        extensions: [
          basicSetup,
          EditorState.readOnly.of(readOnly),
          EditorView.editable.of(!readOnly),
          ...(language === 'markdown'
            ? [markdown(), createMarkdownFootnoteEditorExtension()]
            : []),
          ...(extraExtensionsRef.current ?? []),
          EditorView.lineWrapping,
          EditorView.domEventHandlers({
            paste: (event, editor) => {
              if (onPasteRef.current?.(event, editor)) {
                return true;
              }
              if (language !== 'markdown' || editor.state.readOnly) {
                return false;
              }
              const clipboardText = event.clipboardData?.getData('text/plain');
              if (!clipboardText) return false;
              const selection = editor.state.selection.main;
              const formatted = formatTextForFootnotePaste(
                editor.state.doc.toString(),
                selection.from,
                selection.to,
                clipboardText,
              );
              if (!formatted.insideFootnote) {
                return false;
              }
              event.preventDefault();
              editor.dispatch(
                createPasteTransaction(
                  editor.state,
                  selection.from,
                  selection.to,
                  formatted.text,
                ),
              );
              return true;
            },
          }),
          EditorView.editorAttributes.of({
            id,
            'aria-label': ariaLabel,
            spellcheck: 'false',
            class: 'markdown-editor-codemirror',
          }),
          EditorView.updateListener.of((update) => {
            minimap?.update();
            const isExternalDocumentUpdate = update.transactions.some(
              (transaction) => transaction.annotation(externalDocumentUpdate),
            );
            if (update.docChanged && !isExternalDocumentUpdate)
              onChangeRef.current(update.state.doc.toString());
            if (update.selectionSet || update.docChanged) {
              const selection = update.state.selection.main;
              const line = update.state.doc.lineAt(selection.from);
              onSelectionChangeRef.current({
                from: selection.from,
                to: selection.to,
                lineIndex: line.number - 1,
              });
            }
          }),
        ],
        parent: hostRef.current,
      });
      viewRef.current = view;
      if (!hideMinimap) {
        minimap = createMarkdownMinimap(view, hostRef.current);
      }
      let scrollRafId = 0;
      let lastTopLine = -1;
      const reportTopVisibleLine = () => {
        scrollRafId = 0;
        const cb = onTopVisibleLineChangeRef.current;
        if (!cb) return;
        const block = view.lineBlockAtHeight(view.scrollDOM.scrollTop + 40);
        const lineNum = view.state.doc.lineAt(block.from).number - 1;
        if (lineNum !== lastTopLine) {
          lastTopLine = lineNum;
          cb(lineNum);
        }
      };
      const handleEditorScroll = () => {
        if (scrollRafId) return;
        scrollRafId = window.requestAnimationFrame(reportTopVisibleLine);
      };
      const handleEditorUserInteract = () => {
        onUserScrollStartRef.current?.();
      };
      view.scrollDOM.addEventListener('scroll', handleEditorScroll, {
        passive: true,
      });
      view.scrollDOM.addEventListener('wheel', handleEditorUserInteract, {
        passive: true,
      });
      view.scrollDOM.addEventListener('pointerdown', handleEditorUserInteract, {
        passive: true,
      });
      return () => {
        if (scrollRafId) window.cancelAnimationFrame(scrollRafId);
        view.scrollDOM.removeEventListener('scroll', handleEditorScroll);
        view.scrollDOM.removeEventListener('wheel', handleEditorUserInteract);
        view.scrollDOM.removeEventListener(
          'pointerdown',
          handleEditorUserInteract,
        );
        minimap?.destroy();
        view.destroy();
        viewRef.current = null;
      };
    }, [id, language, ariaLabel, hideMinimap, readOnly]);

    useEffect(() => {
      const view = viewRef.current;
      const nextValue = normalizeLineEndings(value);
      if (!view || view.state.doc.toString() === nextValue) return;
      const change = findChange(view.state.doc.toString(), nextValue);
      view.dispatch({
        changes: change,
        annotations: [
          Transaction.addToHistory.of(false),
          externalDocumentUpdate.of(true),
        ],
      });
    }, [value]);

    useImperativeHandle(
      ref,
      () => ({
        replaceRange(from, to, text) {
          const view = viewRef.current;
          if (!view) return;
          view.dispatch(createPasteTransaction(view.state, from, to, text));
          view.focus();
        },
        applyDocument(markdownText, options = {}) {
          const view = viewRef.current;
          if (!view) return;
          markdownText = normalizeLineEndings(markdownText);
          const previous = view.state.doc.toString();
          const change = findChange(previous, markdownText);
          const selection =
            options.cursorOffset !== undefined
              ? (() => {
                  const pos = Math.max(
                    0,
                    Math.min(options.cursorOffset, markdownText.length),
                  );
                  return { anchor: pos, head: pos };
                })()
              : options.lineIndex === undefined
                ? undefined
                : (() => {
                    const lineCount = markdownText.split('\n').length;
                    const firstLineIndex = Math.max(
                      0,
                      Math.min(options.lineIndex!, lineCount - 1),
                    );
                    const lastLineIndex = Math.max(
                      firstLineIndex,
                      Math.min(
                        (options.endLineIndex ?? firstLineIndex + 1) - 1,
                        lineCount - 1,
                      ),
                    );
                    const from = linePosition(markdownText, firstLineIndex);
                    const lastLineStart = linePosition(
                      markdownText,
                      lastLineIndex,
                    );
                    const endOfLine = markdownText.indexOf('\n', lastLineStart);
                    const to = endOfLine < 0 ? markdownText.length : endOfLine;
                    return { anchor: from, head: to };
                  })();
          view.dispatch({
            changes: change,
            ...(selection ? { selection, scrollIntoView: true } : {}),
            annotations: Transaction.userEvent.of('input'),
          });
          if (options.focus) view.focus();
        },
        selectLine(lineIndex, focus = false) {
          const view = viewRef.current;
          if (!view) return;
          const line = view.state.doc.line(
            Math.max(1, Math.min(lineIndex + 1, view.state.doc.lines)),
          );
          view.dispatch({
            selection: { anchor: line.from, head: line.to },
            scrollIntoView: true,
          });
          if (focus) view.focus();
        },
        selectLines(lineIndex, endLineIndex, focus = false) {
          const view = viewRef.current;
          if (!view) return;
          const firstLineNumber = Math.max(
            1,
            Math.min(lineIndex + 1, view.state.doc.lines),
          );
          const lastLineNumber = Math.max(
            firstLineNumber,
            Math.min(endLineIndex, view.state.doc.lines),
          );
          const firstLine = view.state.doc.line(firstLineNumber);
          const lastLine = view.state.doc.line(lastLineNumber);
          view.dispatch({
            selection: { anchor: firstLine.from, head: lastLine.to },
            scrollIntoView: true,
          });
          if (focus) view.focus();
        },
        getSelection() {
          const view = viewRef.current;
          if (!view) return null;
          const selection = view.state.selection.main;
          return {
            from: selection.from,
            to: selection.to,
            lineIndex: view.state.doc.lineAt(selection.from).number - 1,
          };
        },
        getValue() {
          return viewRef.current?.state.doc.toString() ?? '';
        },
        undo() {
          const view = viewRef.current;
          return view ? undo(view) : false;
        },
        redo() {
          const view = viewRef.current;
          return view ? redo(view) : false;
        },
        focus() {
          viewRef.current?.focus();
        },
      }),
      [],
    );

    return (
      <div
        ref={hostRef}
        className={`markdown-editor${hideMinimap ? ' is-minimap-hidden' : ''}`}
      />
    );
  },
);

export default memo(MarkdownEditor);
