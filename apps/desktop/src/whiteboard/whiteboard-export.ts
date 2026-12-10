import {
  computeContentBounds,
  computeEdgePath,
  formatVideoTimestamp,
  getNodeAnchorPoint,
  pointsToSmoothSvgPath,
} from './whiteboard-geometry';
import {
  ENTITY_KIND_LABEL_ZH,
  type WhiteboardColorTone,
  type WhiteboardDocument,
  type WhiteboardNode,
} from './whiteboard-types';
import { hiddenMindmapNodes } from './whiteboard-mindmap';
import { wrapWhiteboardText } from './whiteboard-text';
import { resolveNodeSizing } from './whiteboard-node-sizing';
import { shapeOutline, validWhiteboardImage } from './whiteboard-primitives';

const TONE_SVG_COLORS: Record<
  WhiteboardColorTone,
  { border: string; headerBg: string; accent: string }
> = {
  neutral: { border: '#cbd5e1', headerBg: '#f1f5f9', accent: '#475569' },
  sapphire: { border: '#93c5fd', headerBg: '#eff6ff', accent: '#2563eb' },
  emerald: { border: '#6ee7b7', headerBg: '#ecfdf5', accent: '#059669' },
  amber: { border: '#fcd34d', headerBg: '#fffbeb', accent: '#d97706' },
  violet: { border: '#c4b5fd', headerBg: '#f5f3ff', accent: '#7c3aed' },
  rose: { border: '#fda4af', headerBg: '#fff1f2', accent: '#e11d48' },
};

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Converts a Whiteboard into a clean hierarchical Markdown Mindmap by walking
 * directed connector trees from root nodes, preserving structured fields and backlinks.
 */
export function whiteboardToMindmapMarkdown(doc: WhiteboardDocument): string {
  const title = doc.title.trim() || '白板思维导图';
  const contentNodes = doc.nodes.filter((n) => n.type !== 'group');
  if (contentNodes.length === 0) {
    return `# ${title}\n\n- 空白白板\n`;
  }

  const nodeById = new Map<string, WhiteboardNode>(
    contentNodes.map((n) => [n.id, n]),
  );
  const childrenMap = new Map<
    string,
    Array<{ targetId: string; label: string }>
  >();
  const incomingCount = new Map<string, number>();

  for (const n of contentNodes) {
    childrenMap.set(n.id, []);
    incomingCount.set(n.id, 0);
  }

  for (const edge of doc.edges) {
    if (!nodeById.has(edge.fromNode) || !nodeById.has(edge.toNode)) continue;
    childrenMap.get(edge.fromNode)?.push({
      targetId: edge.toNode,
      label: edge.label.trim(),
    });
    incomingCount.set(edge.toNode, (incomingCount.get(edge.toNode) ?? 0) + 1);
  }

  const roots = contentNodes
    .filter((n) => (incomingCount.get(n.id) ?? 0) === 0)
    .sort((a, b) => a.y - b.y || a.x - b.x);
  const startOrder =
    roots.length > 0
      ? roots
      : [...contentNodes].sort((a, b) => a.y - b.y || a.x - b.x);

  const visited = new Set<string>();
  const lines: string[] = [`# ${title}`, ''];

  const renderNodeDetails = (node: WhiteboardNode, indent: string) => {
    if (node.type === 'web' && node.url) {
      lines.push(`${indent}- [网页] ${node.url}`);
    }
    if (node.entityRef) {
      const tag = ENTITY_KIND_LABEL_ZH[node.entityRef.kind] ?? '链接';
      const ts = formatVideoTimestamp(node.entityRef.startSeconds);
      lines.push(
        `${indent}- [${tag}] ${node.entityRef.label}${ts ? ` (${ts})` : ''}`,
      );
    }
    if (node.fields) {
      for (const f of node.fields) {
        const k = f.key.trim();
        const v = f.value.trim().replace(/\r?\n+/g, ' ');
        if (!k && !v) continue;
        lines.push(`${indent}- **${k || '字段'}**：${v || '—'}`);
      }
    }
    if (node.markdown && node.markdown.trim()) {
      for (const rawLine of node.markdown.trim().split(/\r?\n/)) {
        const cleaned = rawLine.replace(/^[-*]\s+/, '').trim();
        if (cleaned) lines.push(`${indent}- ${cleaned}`);
      }
    }
  };

  const walk = (node: WhiteboardNode, depth: number, edgeLabel?: string) => {
    const fallbackTitle = node.type === 'memo' ? '备注' : '未命名节点';
    const baseTitle = node.title.trim() || fallbackTitle;
    const labelText = edgeLabel ? `[${edgeLabel}] ${baseTitle}` : baseTitle;
    if (visited.has(node.id)) {
      const indent = '  '.repeat(Math.max(0, depth - 2));
      lines.push(`${indent}- ↗ 参见：${labelText}`);
      return;
    }
    visited.add(node.id);

    if (depth === 1) {
      lines.push(`## ${labelText}`);
      renderNodeDetails(node, '');
    } else if (depth === 2) {
      lines.push(`### ${labelText}`);
      renderNodeDetails(node, '');
    } else {
      const indent = '  '.repeat(depth - 3);
      lines.push(`${indent}- **${labelText}**`);
      renderNodeDetails(node, `${indent}  `);
    }

    const children = childrenMap.get(node.id) ?? [];
    for (const child of children) {
      const nextNode = nodeById.get(child.targetId);
      if (nextNode) walk(nextNode, depth + 1, child.label);
    }
    if (depth === 1) lines.push('');
  };

  for (const root of startOrder) {
    if (!visited.has(root.id)) {
      walk(root, 1);
    }
  }
  for (const node of contentNodes) {
    if (!visited.has(node.id)) {
      walk(node, 1);
    }
  }

  return lines.join('\n').trim() + '\n';
}

function nodeFrame(
  node: Pick<WhiteboardNode, 'x' | 'y' | 'width' | 'height'>,
  isRoot: boolean,
  accent: string,
): string {
  if (isRoot) {
    return `<rect x="${node.x}" y="${node.y}" width="${node.width}" height="${node.height}" rx="5" fill="#0f172a"/>`;
  }
  return `<rect x="${node.x + 0.5}" y="${node.y + 0.5}" width="${Math.max(1, node.width - 1)}" height="${Math.max(1, node.height - 1)}" rx="5" fill="#ffffff" stroke="${accent}" stroke-width="1"/>`;
}

/** Exports the entire whiteboard as a crisp standalone vector SVG file. */
export function whiteboardToSvg(doc: WhiteboardDocument): string {
  const hidden = hiddenMindmapNodes(doc.nodes, doc.edges);
  doc = {
    ...doc,
    nodes: doc.nodes.filter((n) => !hidden.has(n.id)),
    edges: doc.edges.filter(
      (e) => !hidden.has(e.fromNode) && !hidden.has(e.toNode),
    ),
  };
  const fontFamily =
    typeof document === 'undefined'
      ? 'system-ui, sans-serif'
      : getComputedStyle(
          document.querySelector('.wb-workspace') ?? document.body,
        ).fontFamily;
  const textContext =
    typeof document === 'undefined'
      ? null
      : document.createElement('canvas').getContext('2d');
  const measureText = (text: string, size: number, weight = 400) => {
    if (textContext) {
      textContext.font = `${weight} ${size}px ${fontFamily}`;
      return textContext.measureText(text).width;
    }
    return Array.from(text).reduce(
      (sum, char) => sum + (/[\u2e80-\uffff]/.test(char) ? size : size * 0.6),
      0,
    );
  };
  const naturalWidth = (text: string, size: number, weight = 400) =>
    Math.ceil(
      Math.max(
        0,
        ...text.split(/\r?\n/).map((line) => measureText(line, size, weight)),
      ),
    );
  const wrapText = (text: string, width: number, size: number, weight = 400) =>
    wrapWhiteboardText(text, Math.max(1, width), (value) =>
      measureText(value, size, weight),
    );
  type SvgTextBlock = {
    lines: string[];
    x: number;
    y: number;
    size: number;
    lineHeight: number;
    weight: number;
    color?: string;
    anchor?: 'start' | 'end';
  };
  type SvgCardLayout = {
    blocks: SvgTextBlock[];
    logicalHeight: number;
    divider?: number;
    reference?: {
      timestamp: string;
      timestampWidth: number;
      logicalWidth: number;
    };
  };
  const cardLayouts = new Map<string, SvgCardLayout>();
  // A legacy/offscreen node may not have had a DOM measurement yet. Resolve its
  // full text geometry before computing the SVG viewBox and connector anchors.
  doc = {
    ...doc,
    nodes: doc.nodes.map((node) => {
      if (node.type !== 'field' && node.type !== 'ref' && node.type !== 'memo')
        return node;
      const fields = (node.fields ?? []).filter((row) => row.key || row.value);
      const title =
        node.type === 'ref'
          ? node.title || node.entityRef?.label || ''
          : node.title;
      const timestamp =
        node.type === 'ref' && node.entityRef?.kind === 'video'
          ? formatVideoTimestamp(node.entityRef.startSeconds)
          : '';
      const timestampWidth = timestamp ? naturalWidth(timestamp, 11) + 8 : 0;
      const refExtra = 53 + (timestamp ? timestampWidth + 4 : 0);
      const sizing = resolveNodeSizing(node, {
        title:
          node.type === 'memo'
            ? title.trim()
              ? naturalWidth(title, 13, 600)
              : 0
            : naturalWidth(
                title || '主题',
                14,
                node.type === 'field' ? 600 : 500,
              ),
        keys: fields.map((row) => naturalWidth(row.key, 13, 500)),
        values: fields.map((row) => naturalWidth(row.value, 13)),
        body:
          node.type === 'memo'
            ? naturalWidth(node.markdown || '备注', 13)
            : undefined,
        refExtra,
      });
      const blocks: SvgTextBlock[] = [];
      let cursor: number;
      let divider: number | undefined;
      if (node.type === 'memo') {
        const contentWidth = Math.max(1, sizing.logicalWidth - 26);
        cursor = 8;
        if (title.trim()) {
          const titleLines = wrapText(title, contentWidth, 13, 600);
          blocks.push({
            lines: titleLines,
            x: 14,
            y: cursor,
            size: 13,
            lineHeight: 19,
            weight: 600,
            color: '#0f172a',
          });
          cursor += Math.max(1, titleLines.length) * 19;
          divider = cursor + 5;
          cursor += 11;
        }
        const bodyLines = wrapText(node.markdown ?? '', contentWidth, 13);
        blocks.push({
          lines: bodyLines.length ? bodyLines : [' '],
          x: 14,
          y: cursor,
          size: 13,
          lineHeight: 20,
          weight: 400,
          color: '#334155',
        });
        cursor += Math.max(1, bodyLines.length) * 20 + 8;
      } else if (node.type === 'field') {
        const titleLines = wrapText(title, sizing.logicalWidth - 24, 14, 600);
        blocks.push({
          lines: titleLines.length ? titleLines : [' '],
          x: 12,
          y: 8,
          size: 14,
          lineHeight: 20,
          weight: 600,
        });
        cursor = 8 + Math.max(1, titleLines.length) * 20;
        if (fields.length) {
          divider = cursor + 6;
          cursor += 13;
        }
        const valueX = 12 + sizing.keyWidth + 16;
        const valueWidth = Math.max(
          1,
          sizing.logicalWidth - sizing.keyWidth - 56,
        );
        for (let index = 0; index < fields.length; index++) {
          const row = fields[index];
          const keys = wrapText(row.key, sizing.keyWidth, 13, 500);
          const values = wrapText(row.value || '—', valueWidth, 13);
          blocks.push(
            {
              lines: keys.length ? keys : [' '],
              x: 12 + sizing.keyWidth,
              y: cursor,
              size: 13,
              lineHeight: 20,
              weight: 500,
              color: '#64748b',
              anchor: 'end',
            },
            {
              lines: [':'],
              x: 12 + sizing.keyWidth + 4,
              y: cursor,
              size: 13,
              lineHeight: 20,
              weight: 400,
              color: '#64748b',
            },
            {
              lines: values.length ? values : ['—'],
              x: valueX,
              y: cursor,
              size: 13,
              lineHeight: 20,
              weight: 400,
              color: row.value ? '#0f172a' : '#64748b',
            },
          );
          cursor += Math.max(keys.length, values.length, 1) * 20;
          if (index < fields.length - 1) cursor += 2;
        }
        if (node.markdown?.trim()) {
          cursor += 8;
          const memoLines = wrapText(
            node.markdown,
            sizing.logicalWidth - 24,
            13,
          );
          blocks.push({
            lines: memoLines,
            x: 12,
            y: cursor,
            size: 13,
            lineHeight: 20,
            weight: 400,
            color: '#334155',
          });
          cursor += memoLines.length * 20;
        }
        cursor += 8;
      } else {
        const titleLines = wrapText(
          title,
          sizing.logicalWidth - refExtra,
          14,
          500,
        );
        blocks.push({
          lines: titleLines.length ? titleLines : [' '],
          x: 28,
          y: 6,
          size: 14,
          lineHeight: 20,
          weight: 500,
        });
        cursor = Math.max(32, titleLines.length * 20 + 12);
        if (node.markdown?.trim()) {
          cursor += 4;
          const memoLines = wrapText(
            node.markdown,
            sizing.logicalWidth - 24,
            13,
          );
          blocks.push({
            lines: memoLines,
            x: 12,
            y: cursor,
            size: 13,
            lineHeight: 20,
            weight: 400,
            color: '#334155',
          });
          cursor += memoLines.length * 20 + 6;
        }
      }
      cardLayouts.set(node.id, {
        blocks,
        logicalHeight: cursor,
        divider,
        reference:
          node.type === 'ref'
            ? { timestamp, timestampWidth, logicalWidth: sizing.logicalWidth }
            : undefined,
      });
      return {
        ...node,
        width: sizing.width,
        height: Math.max(
          node.height,
          Math.ceil(cursor * sizing.scale) + sizing.borderY,
        ),
      };
    }),
  };
  const nodeById = new Map(doc.nodes.map((node) => [node.id, node]));
  const edgeLayouts = doc.edges.flatMap((edge) => {
    const fromNode = nodeById.get(edge.fromNode);
    const toNode = nodeById.get(edge.toNode);
    if (!fromNode || !toNode) return [];
    const fromPt = getNodeAnchorPoint(fromNode, edge.fromSide);
    const toPt = getNodeAnchorPoint(toNode, edge.toSide);
    const geometry = computeEdgePath(
      fromPt,
      edge.fromSide,
      toPt,
      edge.toSide,
      edge.style,
      edge.bends,
    );
    const label = edge.label.trim();
    const lines = label ? wrapText(label, 204, 11) : [];
    const width = Math.max(
      24,
      Math.ceil(Math.max(0, ...lines.map((line) => measureText(line, 11)))) +
        16,
    );
    const height = Math.max(22, lines.length * 15 + 8);
    const caption = label
      ? {
          lines,
          width,
          height,
          x: geometry.mid.x - width / 2,
          y: geometry.mid.y - height / 2,
        }
      : null;
    return [{ edge, fromPt, toPt, ...geometry, caption }];
  });
  const bendPoints = doc.edges.flatMap((edge) => edge.bends ?? []);
  const bounds = computeContentBounds(
    doc.nodes,
    bendPoints.length
      ? [
          ...doc.strokes,
          {
            id: '',
            tool: 'pen',
            width: 1,
            color: '',
            opacity: 0,
            points: bendPoints,
          },
        ]
      : doc.strokes,
  ) ?? {
    x: 0,
    y: 0,
    width: 800,
    height: 500,
  };
  // Labels may extend well beyond nearby nodes, especially on short connectors.
  // Include the entire measured caption instead of relying on fixed page padding.
  for (const { caption } of edgeLayouts) {
    if (!caption) continue;
    const right = Math.max(bounds.x + bounds.width, caption.x + caption.width);
    const bottom = Math.max(
      bounds.y + bounds.height,
      caption.y + caption.height,
    );
    bounds.x = Math.min(bounds.x, caption.x);
    bounds.y = Math.min(bounds.y, caption.y);
    bounds.width = right - bounds.x;
    bounds.height = bottom - bounds.y;
  }
  const pad = 48;
  const vx = bounds.x - pad;
  const vy = bounds.y - pad;
  const vw = bounds.width + pad * 2;
  const vh = bounds.height + pad * 2;

  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vx.toFixed(1)} ${vy.toFixed(1)} ${vw.toFixed(1)} ${vh.toFixed(1)}" width="${Math.round(vw)}" height="${Math.round(vh)}">`,
    `<defs><marker id="wb-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="#475569"/></marker></defs>`,
    `<rect x="${vx.toFixed(1)}" y="${vy.toFixed(1)}" width="${vw.toFixed(1)}" height="${vh.toFixed(1)}" fill="#f6f9fd"/>`,
  ];

  // Groups first
  for (const node of doc.nodes.filter((n) => n.type === 'group')) {
    const palette = TONE_SVG_COLORS[node.tone] ?? TONE_SVG_COLORS.neutral;
    parts.push(
      `<rect x="${node.x + 0.5}" y="${node.y + 0.5}" width="${Math.max(1, node.width - 1)}" height="${Math.max(1, node.height - 1)}" rx="5" fill="${palette.headerBg}" fill-opacity="0.55" stroke="${palette.border}" stroke-width="1" stroke-dasharray="6 4"/>`,
      `<text x="${node.x + 12}" y="${node.y + 22}" font-family="system-ui, sans-serif" font-size="13" font-weight="600" fill="${palette.accent}">${escapeXml(node.title || '分组')}</text>`,
    );
  }

  // Edges
  for (const { edge, toPt, d, mid, caption } of edgeLayouts) {
    const palette = TONE_SVG_COLORS[edge.tone] ?? TONE_SVG_COLORS.neutral;
    parts.push(
      `<path d="${d}" fill="none" stroke="${palette.accent}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"${edge.dashed ? ' stroke-dasharray="6 4"' : ''}${edge.arrow ? ' marker-end="url(#wb-arrow)"' : ''}/>`,
    );
    if (!edge.arrow) {
      parts.push(
        `<circle cx="${Math.round(toPt.x)}" cy="${Math.round(toPt.y)}" r="3" fill="${palette.accent}"/>`,
      );
    }
    if (caption) {
      parts.push(
        `<rect data-edge-caption="true" x="${caption.x.toFixed(1)}" y="${caption.y.toFixed(1)}" width="${caption.width}" height="${caption.height}" fill="#ffffff" stroke="${palette.border}" stroke-width="1"/>`,
        `<text text-anchor="middle" font-family="${escapeXml(fontFamily)}" font-size="11" fill="#334155" xml:space="preserve">${caption.lines.map((line, index) => `<tspan x="${mid.x.toFixed(1)}" y="${(caption.y + 14.8 + index * 15).toFixed(1)}">${escapeXml(line || ' ')}</tspan>`).join('')}</text>`,
      );
    }
  }

  // Content nodes
  for (const node of doc.nodes
    .filter((n) => n.type !== 'group')
    .sort((a, b) => a.zIndex - b.zIndex)) {
    const palette = TONE_SVG_COLORS[node.tone] ?? TONE_SVG_COLORS.neutral;
    const s = Math.max(0.45, Math.min(3, node.scale ?? 1));
    const visual = node.visual ?? (node.type === 'field' ? 'box' : 'branch');

    if (node.type === 'image') {
      if (validWhiteboardImage(node.imageData)) {
        parts.push(
          `<image x="${node.x}" y="${node.y}" width="${node.width}" height="${node.height}" href="${node.imageData}" preserveAspectRatio="xMidYMid meet"/>`,
        );
      }
      continue;
    }
    if (node.type === 'shape' || node.type === 'text') {
      if (node.type === 'shape' && node.shape) {
        parts.push(
          `<path transform="translate(${node.x} ${node.y})" d="${shapeOutline(node.shape, node.width, node.height, node.reverseLine)}" stroke="${palette.accent}" fill="${node.shape === 'line' ? 'none' : palette.headerBg}" stroke-width="1.5"/>`,
        );
      }
      const lines = node.title
        ? wrapText(node.title, Math.max(1, node.width - 8), 13 * s)
        : [];
      const startY =
        node.y +
        Math.max(
          13 * s,
          (node.height - (lines.length - 1) * 18 * s) / 2 + 4 * s,
        );
      for (const [index, line] of lines.entries()) {
        parts.push(
          `<text x="${node.x + node.width / 2}" y="${startY + index * 18 * s}" fill="#0f172a" text-anchor="middle" font-family="${escapeXml(fontFamily)}" font-size="${13 * s}" xml:space="preserve">${escapeXml(line)}</text>`,
        );
      }
      continue;
    }

    if (node.type === 'note') {
      const isRoot = visual === 'root';
      const fontSize = isRoot ? 16 : 14;
      const weight = isRoot ? 700 : 500;
      const paddingX = isRoot ? 16 : 14;
      const paddingY = isRoot ? 8 : 6;
      const lineHeight = isRoot ? 24 : 20;
      const border = isRoot ? 0 : 1;
      const logicalWidth = (node.width - border * 2) / s - paddingX * 2;
      const text = node.markdown?.trim()
        ? [node.title, node.markdown].filter(Boolean).join('\n')
        : node.title;
      if (textContext)
        textContext.font = `${weight} ${fontSize}px ${fontFamily}`;
      const measure = (value: string) =>
        textContext?.measureText(value).width ??
        Array.from(value).reduce(
          (sum, char) =>
            sum + (/[\u2e80-\uffff]/.test(char) ? fontSize : fontSize * 0.6),
          0,
        );
      const lines = wrapWhiteboardText(
        text,
        Math.max(1, logicalWidth),
        measure,
      );
      parts.push(nodeFrame(node, isRoot, palette.accent));
      const tx = isRoot
        ? node.x + node.width / 2
        : node.x + (border + paddingX) * s;
      const baseline =
        border + paddingY + (lineHeight - fontSize) / 2 + fontSize * 0.8;
      parts.push(
        `<text font-family="${escapeXml(fontFamily)}" font-size="${fontSize * s}" font-weight="${weight}" fill="${isRoot ? '#ffffff' : '#0f172a'}" text-anchor="${isRoot ? 'middle' : 'start'}" xml:space="preserve">${lines.map((line, i) => `<tspan x="${tx}" y="${node.y + (baseline + i * lineHeight) * s}">${escapeXml(line || ' ')}</tspan>`).join('')}</text>`,
      );
      continue;
    }

    const layout = cardLayouts.get(node.id);
    if (!layout) continue;
    const isRoot = visual === 'root';
    const border = isRoot ? 0 : 1;
    if (node.type === 'memo') {
      parts.push(
        `<rect x="${node.x + 0.5}" y="${node.y + 0.5}" width="${Math.max(1, node.width - 1)}" height="${Math.max(1, node.height - 1)}" rx="5" fill="${palette.headerBg}" stroke="${palette.border}" stroke-width="1"/>`,
        `<line x1="${(node.x + 1 + 1.5 * s).toFixed(1)}" y1="${(node.y + 3).toFixed(1)}" x2="${(node.x + 1 + 1.5 * s).toFixed(1)}" y2="${(node.y + Math.max(4, node.height - 3)).toFixed(1)}" stroke="${palette.accent}" stroke-width="${(3 * s).toFixed(1)}" stroke-linecap="round"/>`,
      );
    } else {
      parts.push(nodeFrame(node, isRoot, palette.accent));
    }
    if (layout.divider !== undefined) {
      const y = node.y + border + layout.divider * s;
      const leftPad = node.type === 'memo' ? 14 : 12;
      parts.push(
        `<line x1="${node.x + border + leftPad * s}" y1="${y}" x2="${node.x + node.width - border - 12 * s}" y2="${y}" stroke="${node.type === 'memo' ? palette.border : '#e2e8f0'}" stroke-width="1"${node.type === 'memo' ? ' stroke-dasharray="3 2"' : ''}/>`,
      );
    }
    for (const block of layout.blocks) {
      const x = node.x + border + block.x * s;
      const baseline = (block.lineHeight - block.size) / 2 + block.size * 0.8;
      parts.push(
        `<text font-family="${escapeXml(fontFamily)}" font-size="${block.size * s}" font-weight="${block.weight}" fill="${isRoot ? '#ffffff' : (block.color ?? '#0f172a')}" text-anchor="${block.anchor ?? 'start'}" xml:space="preserve">${block.lines.map((line, index) => `<tspan x="${x}" y="${node.y + border + (block.y + baseline + index * block.lineHeight) * s}">${escapeXml(line || ' ')}</tspan>`).join('')}</text>`,
      );
    }
    if (layout.reference) {
      const ref = layout.reference;
      const labelBlock = layout.blocks[0];
      const centerY =
        labelBlock.y + (labelBlock.lines.length * labelBlock.lineHeight) / 2;
      const iconY = node.y + border + (centerY - 6) * s;
      parts.push(
        `<rect x="${node.x + border + 6 * s}" y="${iconY}" width="${11 * s}" height="${12 * s}" fill="none" stroke="${palette.accent}" stroke-width="${s}"/>`,
      );
      const endX = node.x + border + (ref.logicalWidth - 18) * s;
      parts.push(
        `<text x="${endX}" y="${node.y + border + (centerY + 4) * s}" font-family="${escapeXml(fontFamily)}" font-size="${11 * s}" fill="${palette.accent}">↗</text>`,
      );
      if (ref.timestamp) {
        const tx =
          node.x + border + (ref.logicalWidth - 28 - ref.timestampWidth) * s;
        const ty = node.y + border + (centerY - 8) * s;
        parts.push(
          `<rect x="${tx}" y="${ty}" width="${ref.timestampWidth * s}" height="${16 * s}" fill="#f1f5f9"/>`,
          `<text x="${tx + 4 * s}" y="${ty + 12 * s}" font-family="${escapeXml(fontFamily)}" font-size="${11 * s}" fill="#64748b">${escapeXml(ref.timestamp)}</text>`,
        );
      }
    }
  }

  // Freehand strokes on top
  for (const stroke of doc.strokes) {
    const d = pointsToSmoothSvgPath(stroke.points);
    if (!d) continue;
    parts.push(
      `<path d="${d}" fill="none" stroke="${escapeXml(stroke.color)}" stroke-width="${stroke.width}" stroke-opacity="${stroke.opacity}" stroke-linecap="round" stroke-linejoin="round"/>`,
    );
  }

  parts.push('</svg>');
  return parts.join('\n');
}

export async function whiteboardToPng(
  scene: WhiteboardDocument,
): Promise<Blob> {
  const svg = whiteboardToSvg(scene);
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const scale = Math.min(
      2,
      8192 / Math.max(image.naturalWidth, image.naturalHeight),
    );
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(Math.round(image.naturalWidth * scale), 1);
    canvas.height = Math.max(Math.round(image.naturalHeight * scale), 1);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('当前窗口无法生成 PNG。');
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (blob) =>
          blob ? resolve(blob) : reject(new Error('无法编码白板图像。')),
        'image/png',
      ),
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}
