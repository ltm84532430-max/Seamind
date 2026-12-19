const paths = {
  copy: 'M8 8h12v13H8z M16 5V3H4v13h1',
  check: 'm4 12 5 5L20 6',
  wrap: 'M3 5h18M3 11h13a4 4 0 0 1 0 8h-4m3-3-3 3 3 3M3 17h4',
  edit: 'm15 5 4 4M4 20l5-1L21 7l-4-4L5 15z',
  expand: 'M9 4H4v5m16 0V4h-5M4 15v5h5m6 0h5v-5',
  rail: 'M3 4h18v16H3zM14 4v16',
  close: 'M6 6l12 12M6 18 18 6',
  more: 'M5 12h.5m6.3 0h.5m6.2 0h.5',
};

export function element(className: string, text?: string) {
  const div = document.createElement('div');
  div.className = className;
  if (text) div.textContent = text;
  return div;
}

export function action(
  label: string,
  run: () => void,
  icon?: keyof typeof paths,
) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'kb-code-action';
  button.title = label;
  button.setAttribute('aria-label', label);
  if (icon) {
    button.classList.add('kb-code-icon');
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(svg.namespaceURI, 'path');
    path.setAttribute('d', paths[icon]);
    svg.append(path);
    button.append(svg);
  } else button.textContent = label;
  button.addEventListener('click', run);
  return button;
}

async function copyText(text: string, host: HTMLElement) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const input = document.createElement('textarea');
    input.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
    input.value = text;
    host.append(input);
    const focus = document.activeElement;
    try {
      input.select();
      return document.execCommand('copy');
    } catch {
      return false;
    } finally {
      input.remove();
      if (focus instanceof HTMLElement) focus.focus({ preventScroll: true });
    }
  }
}

export function copyAction(text: string, label: string) {
  let timer: number | undefined;
  const button = action(
    label,
    async () => {
      const copied = await copyText(
        text,
        button.closest('dialog') ?? document.body,
      );
      if (!button.isConnected) return;
      const message = copied ? '已复制' : '复制失败';
      button.title = message;
      button.setAttribute('aria-label', message);
      button
        .querySelector('path')
        ?.setAttribute('d', copied ? paths.check : paths.close);
      button.classList.toggle('is-error', !copied);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        button.title = label;
        button.setAttribute('aria-label', label);
        button.querySelector('path')?.setAttribute('d', paths.copy);
        button.classList.remove('is-error');
      }, 1500);
    },
    'copy',
  );
  return button;
}

interface ToolbarOptions {
  language: string;
  fileName: string;
  source: string;
  wrapped: boolean;
  onWrap: (wrap: boolean) => void;
  edit?: () => void;
  expand?: () => void;
  rail?: HTMLElement;
  toggleRail?: () => void;
  close?: () => void;
}

export function createCodeToolbar(options: ToolbarOptions) {
  const toolbar = element('kb-code-toolbar');
  const tools = element('kb-code-tools');
  const label = element('kb-code-language', options.language);
  toolbar.append(label);
  if (options.close && options.fileName)
    toolbar.append(element('kb-code-file', options.fileName));
  toolbar.append(tools);
  const secondary = element('kb-code-secondary');
  const more = action(
    '更多操作',
    () => setOpen(!tools.classList.contains('is-open')),
    'more',
  );
  more.classList.add('kb-code-more');
  function setOpen(open: boolean) {
    more.setAttribute('aria-expanded', String(open));
    tools.classList.toggle('is-open', open);
  }
  setOpen(false);
  tools.addEventListener('focusout', (e) => {
    if (!tools.contains(e.relatedTarget as Node | null)) setOpen(false);
  });
  tools.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && tools.classList.contains('is-open')) {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      more.focus({ preventScroll: true });
    }
  });
  secondary.addEventListener('click', () => {
    if (tools.classList.contains('is-open')) {
      setOpen(false);
      if (secondary.contains(document.activeElement))
        more.focus({ preventScroll: true });
    }
  });
  const wrap = action(
    '自动换行',
    () => {
      const next = wrap.getAttribute('aria-pressed') !== 'true';
      wrap.setAttribute('aria-pressed', String(next));
      options.onWrap(next);
    },
    'wrap',
  );
  wrap.setAttribute('aria-pressed', String(options.wrapped));
  secondary.append(wrap);
  if (options.edit)
    secondary.append(action('编辑代码块', options.edit, 'edit'));
  const copy = copyAction(options.source, '复制代码块');
  copy.classList.add('kb-code-copy');
  tools.append(more, secondary);
  if (options.expand)
    tools.append(action('全屏查看代码', options.expand, 'expand'));
  tools.append(copy);
  if (options.rail && options.toggleRail) {
    const rail = options.rail;
    const toggle = action(
      '笔记与关联',
      () => {
        options.toggleRail?.();
        toggle.setAttribute('aria-expanded', String(!rail.hidden));
      },
      'rail',
    );
    toggle.setAttribute('aria-expanded', String(!rail.hidden));
    tools.append(toggle);
  }
  if (options.close) tools.append(action('退出全屏', options.close, 'close'));
  return toolbar;
}
