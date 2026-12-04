import { save } from '@tauri-apps/plugin-dialog';
import {
  isTauriDesktopRuntime,
  resolveExternalImageUrl,
} from '../browser/browser-api';
import { resolveDocumentMedia } from '../knowledge/document-media';
import { mediaIdFromSource } from '../knowledge/knowledge-paste';
import { libraryApi } from '../library/library-api';
import './markdown-pdf.css';

let exportInProgress = false;

function withPrintTimeout<T>(work: Promise<T>, message: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timeout = window.setTimeout(() => reject(new Error(message)), 20_000);
    work.then(resolve, reject).finally(() => window.clearTimeout(timeout));
  });
}

async function preparePrintImage(
  image: HTMLImageElement,
  documentPath: string | null,
): Promise<void> {
  const source = image.getAttribute('src')?.trim() ?? '';
  const mediaId = mediaIdFromSource(source);
  image.loading = 'eager';
  image.referrerPolicy = 'no-referrer';
  if (mediaId) {
    if (!documentPath) throw new Error('请先保存文档以定位本地图片');
    image.src = await resolveDocumentMedia(documentPath, mediaId);
  }
  try {
    await image.decode();
  } catch (error) {
    if (!/^https?:\/\//i.test(source) || !isTauriDesktopRuntime()) throw error;
    image.src = await resolveExternalImageUrl(source);
    await image.decode();
  }
}

export async function exportMarkdownPdf(options: {
  title: string;
  documentPath: string | null;
  renderHtml: () => string;
}): Promise<'saved' | 'print-dialog' | 'cancelled'> {
  if (exportInProgress) throw new Error('另一份文档正在导出 PDF');
  exportInProgress = true;
  let stage: HTMLElement | undefined;
  let previousTitle: string | undefined;
  try {
    const desktop = isTauriDesktopRuntime();
    const filename =
      options.title
        .replace(/[<>:"/\\|?*]/g, '_')
        .trim()
        .replace(/\.+$/, '') || 'Markdown 文档';
    const destination = desktop
      ? await save({
          title: '导出 Markdown 为 PDF',
          defaultPath: `${filename}.pdf`,
          filters: [{ name: 'PDF', extensions: ['pdf'] }],
        })
      : null;
    if (desktop && !destination) return 'cancelled';

    const parsed = new DOMParser().parseFromString(
      options.renderHtml(),
      'text/html',
    );
    // Keep fragment links scoped to this print copy, including footnote backlinks.
    const anchors = new Map<string, string>();
    for (const node of parsed.body.querySelectorAll('[id]')) {
      anchors.set(node.id, `seamind-pdf-${node.id}`);
      node.id = `seamind-pdf-${node.id}`;
    }
    for (const anchor of parsed.body.querySelectorAll('a[href^="#"]')) {
      const target = anchors.get((anchor.getAttribute('href') ?? '').slice(1));
      if (target) anchor.setAttribute('href', `#${target}`);
    }
    const landscape = [...parsed.body.querySelectorAll('table tr')].some(
      (row) =>
        [...(row as HTMLTableRowElement).cells].reduce(
          (columns, cell) => columns + cell.colSpan,
          0,
        ) >= 12,
    );
    stage = document.createElement('main');
    stage.className = 'seamind-document-pdf markdown-rendered-preview';
    stage.dataset.orientation = landscape ? 'landscape' : 'portrait';
    stage.setAttribute('aria-hidden', 'true');
    stage.inert = true;
    stage.append(...parsed.body.childNodes);
    if (!stage.querySelector('h1, h2, h3, h4, h5, h6')) {
      const title = document.createElement('h1');
      title.textContent = options.title;
      stage.prepend(title);
    }
    document.body.append(stage);
    await Promise.all(
      [...stage.querySelectorAll('img')].map((image, index) =>
        withPrintTimeout(
          preparePrintImage(image, options.documentPath),
          '加载超时',
        ).catch((error: unknown) => {
          const label = image.alt || `第 ${index + 1} 张图片`;
          const reason = error instanceof Error ? error.message : String(error);
          throw new Error(`无法导出图片「${label}」：${reason}`);
        }),
      ),
    );
    stage.getBoundingClientRect();
    await withPrintTimeout(document.fonts.ready, '文档字体加载超时');
    for (const equation of stage.querySelectorAll<HTMLElement>(
      '.katex-display > .katex',
    )) {
      const content = equation.querySelector('.katex-html');
      const width = content?.getBoundingClientRect().width ?? 0;
      if (equation.clientWidth > 0 && width > equation.clientWidth) {
        const fontSize = Number.parseFloat(getComputedStyle(equation).fontSize);
        equation.style.fontSize = `${(fontSize * equation.clientWidth) / width}px`;
      }
    }

    previousTitle = document.title;
    document.title = options.title;
    document.documentElement.dataset.printDocument = 'true';
    if (!destination) {
      window.print();
      return 'print-dialog';
    }
    await libraryApi.printMarkdownPdf({ path: destination, landscape });
    return 'saved';
  } finally {
    delete document.documentElement.dataset.printDocument;
    if (previousTitle !== undefined && document.title === options.title) {
      document.title = previousTitle;
    }
    stage?.remove();
    exportInProgress = false;
  }
}
