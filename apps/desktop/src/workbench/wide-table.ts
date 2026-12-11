const tableElements = new Set([
  'table',
  'caption',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'th',
  'td',
  'br',
  'sup',
  'sub',
  'b',
  'strong',
  'i',
  'em',
  'u',
  'code',
]);
const mathElements = new Set([
  'math',
  'semantics',
  'mrow',
  'mi',
  'mn',
  'mo',
  'mtext',
  'ms',
  'msup',
  'msub',
  'msubsup',
  'mfrac',
  'msqrt',
  'mroot',
  'mover',
  'munder',
  'munderover',
  'mtable',
  'mtr',
  'mtd',
  'mpadded',
  'mphantom',
  'mspace',
  'mstyle',
  'menclose',
]);
const mathAttributes = new Set([
  'display',
  'displaystyle',
  'scriptlevel',
  'mathvariant',
  'stretchy',
  'symmetric',
  'fence',
  'separator',
  'movablelimits',
  'form',
  'accent',
  'accentunder',
  'columnalign',
  'rowalign',
  'columnspan',
  'rowspan',
  'lspace',
  'rspace',
  'width',
  'height',
  'depth',
  'voffset',
  'linethickness',
  'notation',
]);
const mathNamespace = 'http://www.w3.org/1998/Math/MathML';

function copyCellContent(node: Node, parent: Node, doc: Document) {
  if (node.nodeType === Node.TEXT_NODE) {
    parent.appendChild(doc.createTextNode(node.textContent ?? ''));
    return;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return;
  const element = node as Element;
  const tag = element.localName.toLowerCase();
  if (
    element.matches(
      '.katex-html, annotation, annotation-xml, script, style, iframe, object, svg',
    )
  )
    return;
  const math = element.namespaceURI === mathNamespace;
  const allowed = math ? mathElements.has(tag) : tableElements.has(tag);
  const copy = allowed
    ? math
      ? doc.createElementNS(mathNamespace, tag)
      : doc.createElement(tag)
    : null;
  if (copy) {
    for (const { name, value } of element.attributes) {
      if (
        math
          ? mathAttributes.has(name)
          : /^(?:(?:row|col)span|scope)$/.test(name)
      )
        copy.setAttribute(name, value);
    }
    parent.appendChild(copy);
  }
  element.childNodes.forEach((child) =>
    copyCellContent(child, copy ?? parent, doc),
  );
}

export function addWideTableControl(
  container: HTMLElement,
  table: HTMLTableElement,
  fullTable?: HTMLTableElement,
) {
  if (
    container.querySelector(':scope > [data-wide-table-control]') ||
    (!fullTable &&
      table.scrollWidth <= container.clientWidth &&
      !Array.from(table.rows).some((row) => row.cells.length >= 7))
  )
    return;

  const trigger = container.ownerDocument.createElement('button');
  trigger.type = 'button';
  trigger.dataset.wideTableControl = '';
  trigger.textContent = '展开表格';
  trigger.addEventListener('click', () => {
    const dialog = document.createElement('dialog');
    dialog.className = 'wide-table-dialog';
    dialog.setAttribute(
      'aria-label',
      (fullTable ?? table).caption?.textContent?.trim() || '表格',
    );
    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = '关闭';
    close.addEventListener('click', () => dialog.close());
    dialog.addEventListener(
      'close',
      () => {
        dialog.remove();
        if (trigger.isConnected) trigger.focus();
      },
      { once: true },
    );
    const scroll = document.createElement('div');
    scroll.className = 'wide-table-dialog-scroll';
    scroll.tabIndex = 0;
    copyCellContent(fullTable ?? table, scroll, document);
    dialog.append(close, scroll);
    document.body.append(dialog);
    dialog.showModal();
  });
  container.insertBefore(
    trigger,
    table.parentElement === container ? table : null,
  );
}
