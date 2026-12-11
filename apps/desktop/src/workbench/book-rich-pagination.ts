import {
  preparePaginatedDomBlocks,
  type BookPaginationMetrics,
} from './markdown-book-pagination';
import { addWideTableControl } from './wide-table';

const pageTolerance = 4;
const tableToolbarHeight = 30;
const scrollbarAllowance = 8;
const pageStartClass = 'is-kb-page-start';

export function chooseBookDiagramFit(input: {
  diagramWidth: number;
  diagramHeight: number;
  smallestLabel: number;
  availableWidth: number;
  remainingHeight: number;
  freshHeight: number;
  pageHeight: number;
}): { scale: number; move: boolean; overview: boolean } {
  const widthFit = Math.min(1, input.availableWidth / input.diagramWidth);
  const current = Math.min(
    widthFit,
    input.remainingHeight / input.diagramHeight,
  );
  const fresh = Math.min(widthFit, input.freshHeight / input.diagramHeight);
  if (current >= widthFit * 0.8 && current * input.smallestLabel >= 12) {
    return { scale: current, move: false, overview: false };
  }
  if (fresh * input.smallestLabel >= 12) {
    return { scale: fresh, move: fresh > current, overview: false };
  }
  const scale = Math.min(
    fresh,
    280 / input.diagramHeight,
    (input.pageHeight * 0.45) / input.diagramHeight,
  );
  return { scale, move: scale > current, overview: true };
}

interface TableRow {
  element: HTMLTableRowElement;
  section: HTMLTableSectionElement;
}

interface TableRowGroup {
  rows: TableRow[];
  height: number;
}

interface TableProjection {
  wrapper: HTMLElement;
  table: HTMLTableElement;
  sections: Element[];
  rows: TableRow[];
  fragments: HTMLElement[];
}

const tableProjections = new WeakMap<HTMLElement, TableProjection[]>();

function restoreBookTables(root: HTMLElement): TableProjection[] {
  for (const projection of tableProjections.get(root) ?? []) {
    const { fragments, wrapper, table, sections, rows } = projection;
    if (fragments[0]?.parentElement !== root) continue;
    for (const row of rows) row.section.append(row.element);
    table.replaceChildren(...sections);
    fragments[0].replaceWith(wrapper);
    for (const fragment of fragments.slice(1)) fragment.remove();
  }
  const projections: TableProjection[] = [];
  tableProjections.set(root, projections);
  return projections;
}

const pixels = (value: string) => Number.parseFloat(value) || 0;

function verticalMargins(element: Element): number {
  const style = getComputedStyle(element);
  return pixels(style.marginTop) + pixels(style.marginBottom);
}

function remainingHeight(
  marker: HTMLElement,
  root: HTMLElement,
  height: number,
) {
  return Math.max(
    0,
    height -
      (marker.getBoundingClientRect().top - root.getBoundingClientRect().top) -
      pixels(getComputedStyle(marker).marginBottom) -
      pageTolerance,
  );
}

function startNextColumn(
  marker: HTMLElement,
  heading: HTMLElement | null,
  root: HTMLElement,
) {
  const start = heading ?? marker;
  if (start.getBoundingClientRect().top - root.getBoundingClientRect().top <= 2)
    return;
  start.classList.add(pageStartClass);
}

function headingBefore(marker: HTMLElement): HTMLElement | null {
  const heading = marker.previousElementSibling;
  return heading instanceof HTMLElement && /^H[1-6]$/.test(heading.tagName)
    ? heading
    : null;
}

function freshBlockHeight(
  marker: HTMLElement,
  heading: HTMLElement | null,
  pageHeight: number,
) {
  const headingHeight = heading
    ? heading.getBoundingClientRect().height + verticalMargins(heading)
    : 0;
  return Math.max(
    0,
    pageHeight - headingHeight - verticalMargins(marker) - pageTolerance,
  );
}

function smallestDiagramLabel(svg: SVGSVGElement, nominal: number): number {
  const userSpace = svg.getScreenCTM()?.inverse();
  let smallest = Infinity;
  for (const label of svg.querySelectorAll<SVGElement | HTMLElement>(
    'text, foreignObject p, foreignObject span',
  )) {
    if (
      !label.textContent?.trim() ||
      getComputedStyle(label).display === 'none'
    )
      continue;
    const fontSize = pixels(getComputedStyle(label).fontSize);
    if (!fontSize) continue;
    const matrix = (
      label instanceof SVGGraphicsElement
        ? label
        : label.closest('foreignObject')
    )?.getScreenCTM();
    const relative = userSpace && matrix ? userSpace.multiply(matrix) : null;
    const scale = relative ? Math.hypot(relative.c, relative.d) : 1;
    if (scale > 0 && Number.isFinite(scale))
      smallest = Math.min(smallest, fontSize * scale);
  }
  return Number.isFinite(smallest) ? smallest : nominal || 16;
}

function layoutDiagram(
  card: HTMLElement,
  marker: HTMLElement,
  root: HTMLElement,
  metrics: BookPaginationMetrics,
) {
  const heading = headingBefore(marker);
  const output = card.querySelector<HTMLElement>('.seamind-viz-output');
  const svg = output?.querySelector<SVGSVGElement>(
    ':scope > svg.seamind-diagram-svg',
  );
  const box = svg?.viewBox.baseVal;
  if (output && svg && box && box.width > 0 && box.height > 0) {
    card.classList.add('is-kb-rich-probe');
    card.style.setProperty('--kb-probe-width', `${metrics.columnWidth}px`);
    root.append(card);
    const chrome =
      card.getBoundingClientRect().height -
      output.getBoundingClientRect().height;
    const outputStyle = getComputedStyle(output);
    const availableWidth = Math.max(
      1,
      output.clientWidth -
        pixels(outputStyle.paddingLeft) -
        pixels(outputStyle.paddingRight),
    );
    const outputPadding =
      pixels(outputStyle.paddingTop) + pixels(outputStyle.paddingBottom);
    const labelSize = smallestDiagramLabel(
      svg,
      pixels(getComputedStyle(svg).fontSize),
    );
    card.remove();
    card.classList.remove('is-kb-rich-probe');
    card.style.removeProperty('--kb-probe-width');
    const reserved = chrome + outputPadding;
    const getRemaining = () =>
      remainingHeight(marker, root, metrics.viewportHeight) - reserved;
    const fit = chooseBookDiagramFit({
      diagramWidth: box.width,
      diagramHeight: box.height,
      smallestLabel: labelSize,
      availableWidth,
      remainingHeight: getRemaining(),
      freshHeight:
        freshBlockHeight(marker, heading, metrics.viewportHeight) - reserved,
      pageHeight: metrics.viewportHeight,
    });
    if (fit.move) startNextColumn(marker, heading, root);
    const scale = Math.max(
      1 / Math.max(box.width, box.height),
      Math.min(fit.scale, getRemaining() / box.height),
    );
    output.style.setProperty(
      '--kb-diagram-width',
      `${Math.max(1, Math.floor(box.width * scale))}px`,
    );
    output.style.setProperty(
      '--kb-diagram-height',
      `${Math.max(1, Math.floor(box.height * scale))}px`,
    );
    card.classList.toggle(
      'is-kb-diagram-overview',
      fit.overview || scale * labelSize < 12,
    );
  }
  card.classList.toggle(
    pageStartClass,
    marker.classList.contains(pageStartClass),
  );
  marker.replaceWith(card);
}

function tableRowGroups(table: HTMLTableElement): {
  groups: TableRowGroup[];
  columnCount: number;
} {
  const groups: TableRowGroup[] = [];
  let columnCount = 0;
  for (const section of [table.tHead, ...table.tBodies, table.tFoot]) {
    if (!section) continue;
    const activeSpans: number[] = [];
    let group: TableRowGroup = { rows: [], height: 0 };
    const rows = Array.from(section.rows);
    for (const [index, element] of rows.entries()) {
      let column = 0;
      for (const cell of element.cells) {
        while ((activeSpans[column] ?? 0) > index) column += 1;
        const end =
          cell.rowSpan === 0
            ? rows.length
            : Math.min(index + cell.rowSpan, rows.length);
        for (let span = 0; span < cell.colSpan; span += 1)
          activeSpans[column++] = end;
      }
      columnCount = Math.max(columnCount, activeSpans.length);
      if (section.tagName !== 'TBODY') continue;
      const height = element.getBoundingClientRect().height;
      group.rows.push({ element, section });
      group.height += height;
      if (!activeSpans.some((end) => end > index + 1)) {
        groups.push(group);
        group = { rows: [], height: 0 };
      }
    }
  }
  return { groups, columnCount };
}

function measureTableColumns(
  table: HTMLTableElement,
  count: number,
): HTMLTableColElement {
  const colgroup = document.createElement('colgroup');
  const measuringBody = table.createTBody();
  const row = measuringBody.insertRow();
  for (let column = 0; column < count; column += 1) row.insertCell();
  for (const cell of row.cells) {
    const col = document.createElement('col');
    col.style.width = `${cell.getBoundingClientRect().width}px`;
    colgroup.append(col);
  }
  measuringBody.remove();
  return colgroup;
}

export function countFittingBookTableGroups(
  groupHeights: readonly number[],
  space: number,
  trailingHeight: number,
): number {
  let used = 0;
  for (const [index, height] of groupHeights.entries()) {
    used += height;
    if (used + (index === groupHeights.length - 1 ? trailingHeight : 0) > space)
      return index;
  }
  return groupHeights.length;
}

function copyWithoutIds<E extends Element>(element: E, deep: boolean): E {
  const copy = element.cloneNode(deep) as E;
  copy.removeAttribute('id');
  for (const child of copy.querySelectorAll('[id]'))
    child.removeAttribute('id');
  return copy;
}

function projectTable(
  wrapper: HTMLElement,
  table: HTMLTableElement,
  marker: HTMLElement,
  root: HTMLElement,
  metrics: BookPaginationMetrics,
): TableProjection {
  const snapshot = table.cloneNode(true) as HTMLTableElement;
  const sections = Array.from(table.children);
  const head = table.tHead;
  const caption = table.caption;
  const foot = table.tFoot;
  for (const row of table.rows) {
    for (const cell of row.cells) {
      const content = cell.textContent?.trim() ?? '';
      cell.classList.toggle(
        'is-kb-short-cell',
        /^\d+(?:[.:/-]\d+)*(?:\s?(?:h|min|m|s|小时|分钟|天))?\+?$/i.test(
          content,
        ) ||
          (cell.tagName === 'TH' && /^\p{Script=Han}{1,3}$/u.test(content)),
      );
    }
  }
  wrapper.classList.add('is-kb-rich-probe');
  wrapper.classList.remove('is-kb-compact-table', 'is-kb-small-table');
  wrapper.style.setProperty('--kb-probe-width', `${metrics.columnWidth}px`);
  root.append(wrapper);
  const overflowsWidth = () => table.scrollWidth > wrapper.clientWidth + 2;
  const preferCompact =
    overflowsWidth() || table.offsetHeight > metrics.viewportHeight;
  wrapper.classList.toggle('is-kb-compact-table', preferCompact);
  wrapper.classList.toggle(
    'is-kb-small-table',
    overflowsWidth() || table.offsetHeight > metrics.viewportHeight,
  );
  const wide = overflowsWidth();
  const { groups, columnCount } = tableRowGroups(table);
  const colgroup = measureTableColumns(table, columnCount);
  const tableWidth = table.getBoundingClientRect().width;
  const headHeight = head?.getBoundingClientRect().height ?? 0;
  const captionHeight = caption?.getBoundingClientRect().height ?? 0;
  const footHeight = foot?.getBoundingClientRect().height ?? 0;
  const toolbarHeight = wide ? tableToolbarHeight + scrollbarAllowance : 0;
  const frameHeight = Math.max(
    2,
    table.offsetHeight -
      headHeight -
      captionHeight -
      footHeight -
      groups.reduce((sum, group) => sum + group.height, 0),
  );
  wrapper.remove();
  wrapper.classList.remove('is-kb-rich-probe');
  wrapper.style.removeProperty('--kb-probe-width');

  const fragments: HTMLElement[] = [];
  const rowHeights = groups.map((group) => group.height);
  const rows = groups.flatMap((group) => group.rows);
  let groupStart = 0;
  let rowStart = 0;
  do {
    const first = groupStart === 0;
    const heading = first ? headingBefore(marker) : null;
    const overhead =
      frameHeight +
      headHeight +
      (first
        ? captionHeight + toolbarHeight
        : tableToolbarHeight + (wide ? scrollbarAllowance : 0));
    const heights = rowHeights.slice(groupStart);
    const fresh = freshBlockHeight(marker, heading, metrics.viewportHeight);
    const room = () => remainingHeight(marker, root, metrics.viewportHeight);
    let fit = countFittingBookTableGroups(
      heights,
      room() - overhead,
      footHeight,
    );
    if (first) {
      const fitsFresh = countFittingBookTableGroups(
        heights,
        fresh - overhead,
        footHeight,
      );
      const rowsThatFit = (count: number) =>
        groups
          .slice(0, count)
          .reduce((sum, group) => sum + group.rows.length, 0);
      const shortTableFitsFresh =
        rows.length <= 3 && fitsFresh === groups.length;
      const minimum = shortTableFitsFresh
        ? rows.length
        : Math.min(2, rowsThatFit(fitsFresh));
      if (
        rowsThatFit(fit) < minimum ||
        (!fit && room() < fresh - pageTolerance)
      ) {
        startNextColumn(marker, heading, root);
        fit = countFittingBookTableGroups(
          heights,
          room() - overhead,
          footHeight,
        );
      }
    }
    const groupEnd = Math.min(groups.length, groupStart + Math.max(fit, 1));
    const last = groupEnd === groups.length;
    const fragmentRows = groups
      .slice(groupStart, groupEnd)
      .flatMap((group) => group.rows);
    const clipped =
      (!fit && groups.length > 0) ||
      (groups.length === 0 && overhead + footHeight > room());
    const toolbar = !first || wide || clipped;
    const fragment = wrapper.cloneNode(false) as HTMLElement;
    fragment.classList.add('kb-table-fragment');
    fragment.classList.toggle(
      pageStartClass,
      marker.classList.contains(pageStartClass),
    );
    fragment.dataset.kbRowStart = String(rowStart);
    rowStart += fragmentRows.length;
    fragment.dataset.kbRowEnd = String(rowStart);
    const visibleTable = copyWithoutIds(table, false);
    if (first && table.id) visibleTable.id = table.id;
    visibleTable.style.setProperty('--kb-table-width', `${tableWidth}px`);
    if (first && caption) visibleTable.append(caption);
    visibleTable.append(colgroup.cloneNode(true));
    if (head) visibleTable.append(first ? head : copyWithoutIds(head, true));
    let section: HTMLTableSectionElement | undefined;
    let originalSection: HTMLTableSectionElement | undefined;
    for (const row of fragmentRows) {
      if (originalSection !== row.section) {
        originalSection = row.section;
        section = copyWithoutIds(originalSection, false);
        visibleTable.append(section);
      }
      section?.append(row.element);
    }
    if (last && foot) visibleTable.append(foot);
    if (toolbar) {
      const bar = document.createElement('div');
      bar.className = 'kb-table-fragment-toolbar';
      if (!first) {
        const label = document.createElement('span');
        label.textContent = `续表 · 第 ${Number(fragment.dataset.kbRowStart) + 1}–${rowStart} 行`;
        bar.append(label);
      }
      fragment.append(bar);
      addWideTableControl(bar, visibleTable, snapshot);
    }
    const scroll = document.createElement('div');
    scroll.className = 'kb-table-fragment-scroll';
    if (clipped || wide) {
      scroll.tabIndex = 0;
      scroll.setAttribute('aria-label', '表格滚动区域');
    }
    if (clipped)
      scroll.style.maxHeight = `${Math.max(24, room() - tableToolbarHeight)}px`;
    scroll.append(visibleTable);
    fragment.append(scroll);
    if (last) marker.replaceWith(fragment);
    else {
      marker.before(fragment);
      marker.classList.add(pageStartClass);
    }
    fragments.push(fragment);
    groupStart = groupEnd;
  } while (groupStart < groups.length);
  return { wrapper, table, sections, rows, fragments };
}

export function layoutBookRichBlocks(
  root: HTMLElement,
  metrics: BookPaginationMetrics,
): void {
  const projections = restoreBookTables(root);
  for (const block of root.children) block.classList.remove(pageStartClass);
  preparePaginatedDomBlocks(root, metrics.viewportHeight);
  const pending = Array.from(root.children).flatMap((block) => {
    if (!(block instanceof HTMLElement)) return [];
    const table = block.classList.contains('kb-table-scroll')
      ? block.querySelector<HTMLTableElement>(':scope > table')
      : null;
    const mermaid = block.classList.contains('seamind-mermaid-panel');
    if (!table && !mermaid) return [];
    const marker = document.createElement('div');
    marker.className = table
      ? 'kb-table-scroll kb-layout-marker'
      : 'seamind-mermaid-panel kb-layout-marker';
    block.replaceWith(marker);
    return [{ block, marker, table }];
  });
  for (const { block, marker, table } of pending) {
    if (!table) {
      layoutDiagram(block, marker, root, metrics);
      continue;
    }
    projections.push(projectTable(block, table, marker, root, metrics));
  }
}
