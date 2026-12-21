import {
  preparePaginatedDomBlocks,
  buildBookPageIndex,
  type BookPageIndex,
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

interface TablePart {
  end: number;
  pageStart: boolean;
  clippedHeight?: number;
}

interface TablePlan {
  compact: boolean;
  small: boolean;
  wide: boolean;
  width: number;
  columns: number[];
  parts: TablePart[];
}

interface TableProbe {
  wrapper: HTMLElement;
  table: HTMLTableElement;
}

interface TableMeasurement {
  plan: TablePlan;
  groups: TableRowGroup[];
  frameHeight: number;
  headHeight: number;
  captionHeight: number;
  footHeight: number;
}

// All tables share the same probe passes. Only placement depends on how much
// space the preceding fragment left in its column.
function measureTables(
  probes: TableProbe[],
  root: HTMLElement,
  metrics: BookPaginationMetrics,
) {
  for (const { table, wrapper } of probes) {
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
    wrapper.style.setProperty('--kb-probe-width', metrics.columnWidth + 'px');
    root.append(wrapper);
  }
  for (const mode of ['is-kb-compact-table', 'is-kb-small-table']) {
    const oversized = probes.filter(
      ({ table, wrapper }) =>
        table.scrollWidth > wrapper.clientWidth + 2 ||
        table.offsetHeight > metrics.viewportHeight,
    );
    for (const { wrapper } of oversized) wrapper.classList.add(mode);
  }

  const measured = probes.map(({ table, wrapper }) => {
    const { groups, columnCount } = tableRowGroups(table);
    const headHeight = table.tHead?.getBoundingClientRect().height ?? 0;
    const captionHeight = table.caption?.getBoundingClientRect().height ?? 0;
    const footHeight = table.tFoot?.getBoundingClientRect().height ?? 0;
    const frameHeight = Math.max(
      2,
      table.offsetHeight -
        headHeight -
        captionHeight -
        footHeight -
        groups.reduce((sum, group) => sum + group.height, 0),
    );
    const plan: TablePlan = {
      compact: wrapper.classList.contains('is-kb-compact-table'),
      small: wrapper.classList.contains('is-kb-small-table'),
      wide: table.scrollWidth > wrapper.clientWidth + 2,
      width: table.getBoundingClientRect().width,
      columns: [],
      parts: [],
    };
    return {
      table,
      columnCount,
      measurement: {
        groups,
        headHeight,
        footHeight,
        captionHeight,
        frameHeight,
        plan,
      },
    };
  });
  const rows = measured.map(({ table, columnCount }) => {
    const row = table.createTBody().insertRow();
    for (let i = 0; i < columnCount; i++) row.insertCell();
    return row;
  });
  const results = new Map<HTMLTableElement, TableMeasurement>();
  measured.forEach(({ table, measurement }, i) => {
    measurement.plan.columns = Array.from(
      rows[i].cells,
      (cell) => cell.getBoundingClientRect().width,
    );
    results.set(table, measurement);
  });
  for (const row of rows) row.parentElement?.remove();
  for (const { wrapper } of probes) {
    wrapper.remove();
    wrapper.classList.remove('is-kb-rich-probe');
    wrapper.style.removeProperty('--kb-probe-width');
  }
  return results;
}

export function countFittingBookTableGroups(
  groupHeights: readonly number[],
  space: number,
  trailingHeight: number,
  start = 0,
): number {
  let used = 0;
  for (let index = start; index < groupHeights.length; index++) {
    used += groupHeights[index];
    if (used + (index === groupHeights.length - 1 ? trailingHeight : 0) > space)
      return index - start;
  }
  return groupHeights.length - start;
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
  plan: TablePlan,
  measurement?: TableMeasurement,
): TableProjection {
  const sections = Array.from(table.children);
  const head = table.tHead;
  const caption = table.caption;
  const foot = table.tFoot;
  const { wide } = plan;
  wrapper.classList.toggle('is-kb-compact-table', plan.compact);
  wrapper.classList.toggle('is-kb-small-table', plan.small);
  const colgroup = document.createElement('colgroup');
  for (const width of plan.columns) {
    const col = document.createElement('col');
    col.style.width = width + 'px';
    colgroup.append(col);
  }
  const toolbarHeight = wide ? tableToolbarHeight + scrollbarAllowance : 0;
  const fragments: HTMLElement[] = [];
  const rowHeights = measurement?.groups.map((group) => group.height) ?? [];
  const rows = Array.from(table.tBodies).flatMap((section) =>
    Array.from(section.rows, (element) => ({ element, section })),
  );
  let groupStart = 0;
  let rowStart = 0;
  let snapshot: HTMLTableElement | undefined;
  do {
    const first = fragments.length === 0;
    if (measurement) {
      const { groups, headHeight, footHeight, captionHeight, frameHeight } =
        measurement;
      const heading = first ? headingBefore(marker) : null;
      const overhead =
        frameHeight +
        headHeight +
        (first
          ? captionHeight + toolbarHeight
          : tableToolbarHeight + (wide ? scrollbarAllowance : 0));

      const fresh = freshBlockHeight(marker, heading, metrics.viewportHeight);
      const room = () => remainingHeight(marker, root, metrics.viewportHeight);
      let fit = countFittingBookTableGroups(
        rowHeights,
        room() - overhead,
        footHeight,
        groupStart,
      );
      if (first) {
        const fitsFresh = countFittingBookTableGroups(
          rowHeights,
          fresh - overhead,
          footHeight,
          groupStart,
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
            rowHeights,
            room() - overhead,
            footHeight,
            groupStart,
          );
        }
      }
      const groupEnd = Math.min(groups.length, groupStart + Math.max(fit, 1));

      const clipped =
        (!fit && groups.length > 0) ||
        (groups.length === 0 && overhead + footHeight > room());

      const end = groups
        .slice(groupStart, groupEnd)
        .reduce((sum, group) => sum + group.rows.length, rowStart);
      plan.parts.push({
        end,
        pageStart: marker.classList.contains(pageStartClass),
        clippedHeight: clipped
          ? Math.max(24, room() - tableToolbarHeight)
          : undefined,
      });
      groupStart = groupEnd;
    }
    const part = plan.parts[fragments.length];
    const last = part.end === rows.length;
    const clipped = part.clippedHeight !== undefined;
    const toolbar = !first || wide || clipped;
    if (first && (!last || toolbar))
      snapshot = table.cloneNode(true) as HTMLTableElement;
    const fragmentRows = rows.slice(rowStart, part.end);
    const fragment = wrapper.cloneNode(false) as HTMLElement;
    fragment.classList.add('kb-table-fragment');
    fragment.classList.toggle(pageStartClass, part.pageStart);
    fragment.dataset.kbRowStart = String(rowStart);
    rowStart += fragmentRows.length;
    fragment.dataset.kbRowEnd = String(rowStart);
    const visibleTable = copyWithoutIds(table, false);
    if (first && table.id) visibleTable.id = table.id;
    visibleTable.style.setProperty('--kb-table-width', plan.width + 'px');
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
    if (clipped) scroll.style.maxHeight = part.clippedHeight + 'px';
    scroll.append(visibleTable);
    fragment.append(scroll);
    if (last) marker.replaceWith(fragment);
    else {
      marker.before(fragment);
      marker.classList.add(pageStartClass);
    }
    fragments.push(fragment);
  } while (fragments.length < plan.parts.length || rowStart < rows.length);
  return { wrapper, table, sections, rows, fragments };
}

interface DiagramPlan {
  width: string;
  height: string;
  overview: boolean;
}

interface BookPlan {
  modes: string[];
  starts: Set<number>;
  tables: Map<number, TablePlan>;
  diagrams: Map<number, DiagramPlan>;
  index: BookPageIndex;
}

export type BookLayoutCache = Map<string, BookPlan>;

// The cache belongs to one preview/content revision. It only stores numbers,
// strings and break decisions, never cloned documents, event handlers or nodes.
export function layoutBookRichBlocks(
  root: HTMLElement,
  metrics: BookPaginationMetrics,
  cache: BookLayoutCache = new Map(),
  typography = '',
): BookPageIndex {
  const key = [
    metrics.effectiveLayout,
    metrics.columnWidth,
    metrics.columnGap,
    metrics.viewportHeight,
    typography,
  ].join(':');
  const projections = restoreBookTables(root);
  const blocks = Array.from(root.children);
  let cached = cache.get(key);
  cache.delete(key);
  if (
    cached &&
    (cached.modes.length !== blocks.length ||
      [...cached.tables].some(([idx, plan]) => {
        const table =
          blocks[idx]?.querySelector<HTMLTableElement>(':scope > table');
        return (
          !table ||
          plan.parts.at(-1)?.end !==
            Array.from(table.tBodies).reduce(
              (sum, body) => sum + body.rows.length,
              0,
            )
        );
      }))
  )
    cached = undefined;

  for (const [idx, block] of blocks.entries()) {
    block.classList.toggle(pageStartClass, cached?.starts.has(idx) ?? false);
  }
  const modes = preparePaginatedDomBlocks(
    root,
    metrics.viewportHeight,
    cached?.modes,
  );
  const tables = new Map<number, TablePlan>();
  const diagrams = new Map<number, DiagramPlan>();
  const probes: TableProbe[] = [];
  const pending = Array.from(root.children).flatMap((block, idx) => {
    if (!(block instanceof HTMLElement)) return [];
    const table = block.classList.contains('kb-table-scroll')
      ? block.querySelector<HTMLTableElement>(':scope > table')
      : null;
    if (!table && !block.classList.contains('seamind-mermaid-panel')) return [];
    const marker = document.createElement('div');
    marker.className = table
      ? 'kb-table-scroll kb-layout-marker'
      : 'seamind-mermaid-panel kb-layout-marker';
    block.replaceWith(marker);
    if (table && !cached?.tables.has(idx))
      probes.push({ wrapper: block, table });
    return [{ block, marker, table, idx }];
  });
  const measured = measureTables(probes, root, metrics);
  for (const { block, marker, table, idx } of pending) {
    if (table) {
      const measurement = measured.get(table);
      const plan = measurement?.plan ?? cached!.tables.get(idx)!;
      projections.push(
        projectTable(block, table, marker, root, metrics, plan, measurement),
      );
      tables.set(idx, plan);
      continue;
    }
    const output = block.querySelector<HTMLElement>('.seamind-viz-output');
    const saved = cached?.diagrams.get(idx);
    if (saved && output) {
      output.style.setProperty('--kb-diagram-width', saved.width);
      output.style.setProperty('--kb-diagram-height', saved.height);
      block.classList.toggle('is-kb-diagram-overview', saved.overview);
      marker.replaceWith(block);
      diagrams.set(idx, saved);
    } else {
      layoutDiagram(block, marker, root, metrics);
      if (output)
        diagrams.set(idx, {
          width: output.style.getPropertyValue('--kb-diagram-width'),
          height: output.style.getPropertyValue('--kb-diagram-height'),
          overview: block.classList.contains('is-kb-diagram-overview'),
        });
    }
  }

  if (cached) {
    cache.set(key, cached);
    return cached.index;
  }
  const starts = new Set<number>();
  for (const block of root.children) {
    if (
      block instanceof HTMLElement &&
      block.classList.contains(pageStartClass) &&
      !block.classList.contains('kb-table-fragment')
    )
      starts.add(Number(block.dataset.kbBlockIdx));
  }
  const index = buildBookPageIndex(root, metrics);
  cache.set(key, { modes, starts, tables, diagrams, index });
  if (cache.size > 4) cache.delete(cache.keys().next().value!);
  return index;
}
