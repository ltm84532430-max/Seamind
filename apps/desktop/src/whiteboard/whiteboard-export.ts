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
    const labelText = edgeLabel
      ? `[${edgeLabel}] ${node.title.trim() || '未命名节点'}`
      : node.title.trim() || '未命名节点';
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

/** Exports the entire whiteboard as a crisp standalone vector SVG file. */
export function whiteboardToSvg(doc: WhiteboardDocument): string {
  const bounds = computeContentBounds(doc.nodes, doc.strokes) ?? {
    x: 0,
    y: 0,
    width: 800,
    height: 500,
  };
  const pad = 48;
  const vx = bounds.x - pad;
  const vy = bounds.y - pad;
  const vw = bounds.width + pad * 2;
  const vh = bounds.height + pad * 2;
  const nodeById = new Map(doc.nodes.map((n) => [n.id, n]));

  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vx.toFixed(1)} ${vy.toFixed(1)} ${vw.toFixed(1)} ${vh.toFixed(1)}" width="${Math.round(vw)}" height="${Math.round(vh)}">`,
    `<defs><marker id="wb-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="#475569"/></marker></defs>`,
    `<rect x="${vx.toFixed(1)}" y="${vy.toFixed(1)}" width="${vw.toFixed(1)}" height="${vh.toFixed(1)}" fill="#f6f9fd"/>`,
  ];

  // Groups first
  for (const node of doc.nodes.filter((n) => n.type === 'group')) {
    const palette = TONE_SVG_COLORS[node.tone] ?? TONE_SVG_COLORS.neutral;
    parts.push(
      `<rect x="${node.x}" y="${node.y}" width="${node.width}" height="${node.height}" rx="8" fill="${palette.headerBg}" fill-opacity="0.55" stroke="${palette.border}" stroke-width="1.5" stroke-dasharray="6 4"/>`,
      `<text x="${node.x + 12}" y="${node.y + 22}" font-family="system-ui, sans-serif" font-size="13" font-weight="600" fill="${palette.accent}">${escapeXml(node.title || '分组')}</text>`,
    );
  }

  // Edges
  for (const edge of doc.edges) {
    const fromNode = nodeById.get(edge.fromNode);
    const toNode = nodeById.get(edge.toNode);
    if (!fromNode || !toNode) continue;
    const fromPt = getNodeAnchorPoint(fromNode, edge.fromSide);
    const toPt = getNodeAnchorPoint(toNode, edge.toSide);
    const { d, mid } = computeEdgePath(
      fromPt,
      edge.fromSide,
      toPt,
      edge.toSide,
      edge.style,
    );
    const palette = TONE_SVG_COLORS[edge.tone] ?? TONE_SVG_COLORS.neutral;
    parts.push(
      `<path d="${d}" fill="none" stroke="${palette.accent}" stroke-width="1.8"${edge.dashed ? ' stroke-dasharray="6 4"' : ''}${edge.arrow ? ' marker-end="url(#wb-arrow)"' : ''}/>`,
    );
    if (!edge.arrow) {
      parts.push(
        `<circle cx="${toPt.x.toFixed(1)}" cy="${toPt.y.toFixed(1)}" r="2.6" fill="${palette.accent}"/>`,
      );
    }
    if (edge.label.trim()) {
      parts.push(
        `<rect x="${(mid.x - 36).toFixed(1)}" y="${(mid.y - 11).toFixed(1)}" width="72" height="20" rx="4" fill="#ffffff" stroke="${palette.border}" stroke-width="1"/>`,
        `<text x="${mid.x.toFixed(1)}" y="${(mid.y + 3).toFixed(1)}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="11" fill="#334155">${escapeXml(edge.label.trim())}</text>`,
      );
    }
  }

  // Content nodes
  for (const node of doc.nodes.filter((n) => n.type !== 'group')) {
    const palette = TONE_SVG_COLORS[node.tone] ?? TONE_SVG_COLORS.neutral;
    const s = Math.max(0.45, Math.min(3, node.scale ?? 1));
    const visual = node.visual ?? (node.type === 'field' ? 'box' : 'branch');
    const titleSize = Number((13 * s).toFixed(1));
    const bodySize = Number((11.5 * s).toFixed(1));
    const lineStep = Math.round(18 * s);
    const padX = Math.round(10 * s);

    if (visual === 'branch' && node.type !== 'field') {
      const label =
        node.type === 'ref' && node.entityRef
          ? `[${ENTITY_KIND_LABEL_ZH[node.entityRef.kind] ?? '链接'}] ${node.entityRef.label}`
          : node.title || '';
      parts.push(
        `<line x1="${node.x}" y1="${node.y + node.height}" x2="${node.x + node.width}" y2="${node.y + node.height}" stroke="${palette.accent}" stroke-width="${(1.8 * Math.min(1.5, s)).toFixed(1)}"/>`,
        `<text x="${node.x + padX}" y="${node.y + node.height - Math.round(9 * s)}" font-family="system-ui, sans-serif" font-size="${titleSize}" font-weight="500" fill="#0f172a">${escapeXml(label)}</text>`,
      );
      continue;
    }

    if (visual === 'root') {
      parts.push(
        `<rect x="${node.x}" y="${node.y}" width="${node.width}" height="${node.height}" rx="${Math.round(5 * s)}" fill="#0f172a"/>`,
        `<text x="${(node.x + node.width / 2).toFixed(1)}" y="${(node.y + node.height / 2 + 5 * s).toFixed(1)}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="${Number((15 * s).toFixed(1))}" font-weight="700" fill="#ffffff">${escapeXml(node.title || '')}</text>`,
      );
      continue;
    }

    const headH = Math.round(28 * s);
    parts.push(
      `<rect x="${node.x}" y="${node.y}" width="${node.width}" height="${node.height}" rx="${Math.round(5 * s)}" fill="#ffffff" stroke="${palette.accent}" stroke-width="${(1.4 * Math.min(1.5, s)).toFixed(1)}"/>`,
      `<text x="${node.x + padX}" y="${node.y + Math.round(19 * s)}" font-family="system-ui, sans-serif" font-size="${titleSize}" font-weight="600" fill="#0f172a">${escapeXml(node.title || '')}</text>`,
    );
    let cy = node.y + headH + Math.round(14 * s);
    if (node.fields) {
      for (const f of node.fields) {
        if (cy > node.y + node.height - Math.round(6 * s)) break;
        const line = f.key ? `${f.key}: ${f.value || ''}` : f.value || '';
        if (!line.trim()) continue;
        parts.push(
          `<text x="${node.x + padX}" y="${cy}" font-family="system-ui, sans-serif" font-size="${bodySize}" fill="#334155">${escapeXml(line.slice(0, 44))}</text>`,
        );
        cy += lineStep;
      }
    } else if (node.entityRef) {
      const badge = ENTITY_KIND_LABEL_ZH[node.entityRef.kind] ?? '链接';
      parts.push(
        `<text x="${node.x + padX}" y="${cy}" font-family="system-ui, sans-serif" font-size="${bodySize}" fill="${palette.accent}">[${badge}] ${escapeXml(node.entityRef.label.slice(0, 40))}</text>`,
      );
    } else if (node.markdown) {
      for (const line of node.markdown.split(/\r?\n/).slice(0, 8)) {
        if (cy > node.y + node.height - Math.round(6 * s)) break;
        parts.push(
          `<text x="${node.x + padX}" y="${cy}" font-family="system-ui, sans-serif" font-size="${bodySize}" fill="#334155">${escapeXml(line.slice(0, 44))}</text>`,
        );
        cy += lineStep;
      }
    }
  }

  // Freehand strokes on top
  for (const stroke of doc.strokes) {
    const d = pointsToSmoothSvgPath(stroke.points);
    if (!d) continue;
    parts.push(
      `<path d="${d}" fill="none" stroke="${stroke.color}" stroke-width="${stroke.width}" stroke-opacity="${stroke.opacity}" stroke-linecap="round" stroke-linejoin="round"/>`,
    );
  }

  parts.push('</svg>');
  return parts.join('\n');
}
