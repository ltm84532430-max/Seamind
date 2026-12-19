import { tokenizeUniversalCodeLine } from './code-syntax-utils';
import { continuationIndent, type CodeNote } from './article-code-model';

const batchSize = 80;

function highlight(cell: HTMLElement, language: string) {
  const text = cell.textContent ?? '';
  if (!text || text.length > 16000 || !language || language === 'text') return;
  const fragment = document.createDocumentFragment();
  for (const token of tokenizeUniversalCodeLine(text, language)) {
    if (token.kind === 'plain') fragment.append(token.text);
    else {
      const span = document.createElement('span');
      span.dataset.token = token.kind;
      span.textContent = token.text;
      fragment.append(span);
    }
  }
  cell.replaceChildren(fragment);
}

export function createArticleLines(
  lines: string[],
  language: string,
  notes: CodeNote[],
  paginated: boolean,
  onLine?: (line: number, note?: CodeNote) => void,
) {
  const viewport = document.createElement('div');
  viewport.className = 'kb-code-viewport';
  const body = document.createElement('div');
  body.className = 'kb-code-lines';
  body.setAttribute('role', 'code');
  body.style.setProperty('--digits', String(String(lines.length).length));
  viewport.append(body);

  const firstNote = new Map<number, CodeNote>();
  for (const note of notes)
    if (!firstNote.has(note.line)) firstNote.set(note.line, note);
  let active = 1;
  const batches: HTMLElement[] = [];
  const pending = new Set<HTMLElement>();

  function createRow(i: number) {
    const line = i + 1;
    const row = document.createElement('div');
    row.className = 'kb-code-row';
    const number = document.createElement('button');
    number.type = 'button';
    number.className = 'kb-code-number';
    number.dataset.line = String(line);
    number.tabIndex = line === active ? 0 : -1;
    const note = firstNote.get(line);
    number.disabled = !onLine;
    const hint = !onLine
      ? '第 ' + line + ' 行'
      : '第 ' +
        line +
        ' 行' +
        (note ? '，编辑脚注，Alt + 点击新增' : '，添加脚注');
    number.title = note ? hint + '\n' + note.plainText : hint;
    number.setAttribute('aria-label', hint);
    if (note) row.classList.add('has-note');
    const cell = document.createElement('div');
    cell.className = 'kb-code-cell';
    const text = lines[i];
    if (text) cell.textContent = text;
    else cell.append(document.createElement('br'));
    if (/^[ \t]/.test(text))
      cell.style.setProperty('--continuation', continuationIndent(text) + 'ch');
    if (text) highlight(cell, language);
    row.append(number, cell);
    return row;
  }

  // Offscreen batches retain the real text and intrinsic width for find, selection
  // and horizontal scrolling. Pages need individual rows for column breaking.
  function expand(batch: HTMLElement) {
    if (batch.firstElementChild) return;
    const start = Number(batch.dataset.start);
    const end = Math.min(start + batchSize, lines.length);
    const rows = document.createDocumentFragment();
    for (let i = start; i < end; i++) rows.append(createRow(i));
    batch.replaceChildren(rows);
    batch.classList.remove('is-plain');
    observer?.unobserve(batch);
  }
  const observer =
    !paginated &&
    lines.length > batchSize * 2 &&
    typeof IntersectionObserver !== 'undefined'
      ? new IntersectionObserver(
          (entries) => {
            for (const entry of entries) {
              const batch = entry.target as HTMLElement;
              if (!entry.isIntersecting) {
                pending.delete(batch);
                continue;
              }
              const selection = window.getSelection();
              if (
                selection &&
                !selection.isCollapsed &&
                selection.containsNode(batch, true)
              ) {
                pending.add(batch);
                document.addEventListener('selectionchange', onSelection);
              } else expand(batch);
            }
          },
          { rootMargin: '600px' },
        )
      : null;
  function onSelection() {
    if (!window.getSelection()?.isCollapsed) return;
    pending.forEach(expand);
    pending.clear();
    document.removeEventListener('selectionchange', onSelection);
  }
  for (let start = 0; start < lines.length; start += batchSize) {
    const batch = document.createElement('div');
    batch.className = 'kb-code-batch';
    batch.dataset.start = String(start);
    batches.push(batch);
    body.append(batch);
    if (!observer || start === 0) {
      expand(batch);
      continue;
    }
    const slice = lines.slice(start, start + batchSize);
    batch.textContent = slice.join('\n');
    batch.style.setProperty('--batch-lines', String(slice.length));
    batch.classList.add('is-plain');
    observer.observe(batch);
  }
  function rowAt(line: number) {
    const batch = batches[Math.floor((line - 1) / batchSize)];
    if (!batch) return null;
    expand(batch);
    return batch.children.item((line - 1) % batchSize) as HTMLElement | null;
  }
  const numberAt = (line: number) =>
    rowAt(line)?.querySelector<HTMLButtonElement>('.kb-code-number');
  function numberAtTarget(e: Event) {
    return e.target instanceof HTMLButtonElement
      ? Number(e.target.dataset.line)
      : 0;
  }
  body.addEventListener('focusin', (e) => {
    const line = numberAtTarget(e);
    if (!line) return;
    const previous = numberAt(active);
    if (previous) previous.tabIndex = -1;
    active = line;
    (e.target as HTMLButtonElement).tabIndex = 0;
  });
  body.addEventListener('keydown', (e) => {
    const line = numberAtTarget(e);
    if (!line) return;
    if (e.altKey && e.key === 'Enter') {
      e.preventDefault();
      onLine?.(line);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      numberAt(active + (e.key === 'ArrowDown' ? 1 : -1))?.focus();
    }
  });
  body.addEventListener('click', (e) => {
    const line = numberAtTarget(e);
    if (line) onLine?.(line, e.altKey ? undefined : firstNote.get(line));
  });
  function visibleLine(top: number) {
    const index = batches.findIndex(
      (batch) => batch.getBoundingClientRect().bottom > top,
    );
    if (index < 0) return lines.length;
    const batch = batches[index];
    expand(batch);
    const offset = Array.from(batch.children).findIndex(
      (row) => row.getBoundingClientRect().bottom > top,
    );
    return index * batchSize + Math.max(offset, 0) + 1;
  }
  function dispose() {
    observer?.disconnect();
    document.removeEventListener('selectionchange', onSelection);
  }
  return { viewport, rowAt, visibleLine, dispose };
}
