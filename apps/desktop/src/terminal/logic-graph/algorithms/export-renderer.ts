import type { Theme } from '../../../app/app-storage';
import {
  CODE_LOGIC_EDGE_META,
  CODE_LOGIC_NODE_META,
  type CodeLogicGraphDocument,
} from '../domain/types';
import { routeAllLogicEdges } from './orthogonal-router';
import { computeLogicGraphWorldBounds } from './sugiyama-layout';

/* ==========================================================================
   Code Logic Graph — Standalone Vector SVG & High-DPI PNG Exporter
   Zero external dependencies; produces institutional print-ready output.
   ========================================================================== */

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function truncateText(raw: string, maxChars: number): string {
  return raw.length > maxChars ? `${raw.slice(0, maxChars - 1)}…` : raw;
}

export function serializeLogicGraphToSvg(
  doc: CodeLogicGraphDocument,
  theme: Theme = 'light',
): { svg: string; width: number; height: number } {
  const isDark = theme !== 'light';
  const bg =
    theme === 'navy'
      ? '#0d182b'
      : theme === 'purple'
        ? '#160f26'
        : isDark
          ? '#181e23'
          : '#f8fafb';
  const cardBg = isDark ? '#202830' : '#ffffff';
  const cardBorder = isDark ? '#34414c' : '#d2dce2';
  const ink = isDark ? '#e6edf2' : '#1b242b';
  const muted = isDark ? '#95a5b1' : '#5b6a75';
  const dotColor = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(20,36,48,0.09)';

  const bounds = computeLogicGraphWorldBounds(doc);
  const headerH = 44;
  const width = Math.max(480, bounds.width);
  const height = Math.max(320, bounds.height + headerH);
  const viewX = bounds.minX;
  const viewY = bounds.minY - headerH;

  const routed = routeAllLogicEdges(doc.nodes, doc.edges, doc.direction);
  const parts: string[] = [];

  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${viewX} ${viewY} ${width} ${height}">`,
  );
  parts.push(
    `<defs>
      <pattern id="lg-dots" width="20" height="20" patternUnits="userSpaceOnUse">
        <circle cx="1.5" cy="1.5" r="1.1" fill="${dotColor}" />
      </pattern>
      <marker id="lg-arrow" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
        <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="${muted}" />
      </marker>
    </defs>`,
  );

  // Canvas backdrop + dot grid
  parts.push(
    `<rect x="${viewX}" y="${viewY}" width="${width}" height="${height}" fill="${bg}" />`,
  );
  parts.push(
    `<rect x="${viewX}" y="${viewY}" width="${width}" height="${height}" fill="url(#lg-dots)" />`,
  );

  // Header strip
  const titleLine = `${doc.title} · 代码逻辑图谱 (${doc.nodes.length} 节点 / ${doc.edges.length} 关系 · ${doc.generator === 'agent-semantic' ? 'AI 语义图' : '静态 AST 图'})`;
  parts.push(
    `<text x="${viewX + 20}" y="${viewY + 28}" fill="${ink}" font-family="Inter, Segoe UI, Microsoft YaHei, sans-serif" font-size="14" font-weight="700">${escapeXml(titleLine)}</text>`,
  );

  // Swimlane group boxes
  for (const g of doc.groups) {
    if (!g.bounds) continue;
    const b = g.bounds;
    parts.push(
      `<rect x="${b.x}" y="${b.y}" width="${b.width}" height="${b.height}" rx="10" fill="${g.color}" fill-opacity="0.06" stroke="${g.color}" stroke-opacity="0.45" stroke-width="1.2" stroke-dasharray="5 4" />`,
    );
    parts.push(
      `<circle cx="${b.x + 14}" cy="${b.y + 18}" r="4" fill="${g.color}" />`,
    );
    parts.push(
      `<text x="${b.x + 24}" y="${b.y + 22}" fill="${ink}" font-family="Inter, Segoe UI, Microsoft YaHei, sans-serif" font-size="11.5" font-weight="700">${escapeXml(truncateText(g.title, 44))}</text>`,
    );
  }

  // Orthogonal edges + pills
  for (const r of routed) {
    const meta = CODE_LOGIC_EDGE_META[r.edge.kind];
    const dash = meta.dashed ? ' stroke-dasharray="5 4"' : '';
    parts.push(
      `<path d="${r.pathD}" fill="none" stroke="${meta.color}" stroke-opacity="0.82" stroke-width="1.7"${dash} marker-end="url(#lg-arrow)" />`,
    );
    if (r.edge.label) {
      const text = truncateText(r.edge.label, 22);
      const pillW = Math.max(38, text.length * 6.8 + 14);
      parts.push(
        `<rect x="${r.labelPoint.x - pillW / 2}" y="${r.labelPoint.y - 9}" width="${pillW}" height="18" rx="9" fill="${cardBg}" stroke="${cardBorder}" stroke-width="1" />`,
      );
      parts.push(
        `<text x="${r.labelPoint.x}" y="${r.labelPoint.y + 3.5}" text-anchor="middle" fill="${muted}" font-family="JetBrains Mono, Consolas, monospace" font-size="9.5">${escapeXml(text)}</text>`,
      );
    }
  }

  // Semantic node cards
  for (const node of doc.nodes) {
    const meta = CODE_LOGIC_NODE_META[node.kind];
    const linePill =
      node.anchor.startLine === node.anchor.endLine
        ? `C${node.anchor.cellIndex}·L${node.anchor.startLine}`
        : `C${node.anchor.cellIndex}·L${node.anchor.startLine}-${node.anchor.endLine}`;
    parts.push(
      `<rect x="${node.x}" y="${node.y}" width="${node.width}" height="${node.height}" rx="9" fill="${cardBg}" stroke="${cardBorder}" stroke-width="1.25" />`,
    );
    parts.push(
      `<rect x="${node.x}" y="${node.y}" width="${node.width}" height="4" rx="2" fill="${meta.color}" />`,
    );
    parts.push(
      `<text x="${node.x + 12}" y="${node.y + 24}" fill="${meta.color}" font-family="JetBrains Mono, Consolas, monospace" font-size="9.5" font-weight="700">${escapeXml(meta.shortBadge)}</text>`,
    );
    parts.push(
      `<text x="${node.x + node.width - 10}" y="${node.y + 24}" text-anchor="end" fill="${muted}" font-family="JetBrains Mono, Consolas, monospace" font-size="9.5">${escapeXml(linePill)}</text>`,
    );
    parts.push(
      `<text x="${node.x + 12}" y="${node.y + 46}" fill="${ink}" font-family="Inter, Segoe UI, Microsoft YaHei, sans-serif" font-size="12.5" font-weight="700">${escapeXml(truncateText(node.title, 26))}</text>`,
    );
    parts.push(
      `<text x="${node.x + 12}" y="${node.y + 67}" fill="${muted}" font-family="Inter, Segoe UI, Microsoft YaHei, sans-serif" font-size="10.8">${escapeXml(truncateText(node.summary, 34))}</text>`,
    );
  }

  parts.push('</svg>');
  return { svg: parts.join('\n'), width, height };
}

export async function exportLogicGraphImage(
  doc: CodeLogicGraphDocument,
  format: 'svg' | 'png',
  theme: Theme = 'light',
): Promise<void> {
  const { svg, width, height } = serializeLogicGraphToSvg(doc, theme);
  const safeBase =
    doc.title.replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]+/g, '_').slice(0, 42) ||
    'code_logic_graph';

  if (format === 'svg') {
    const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${safeBase}_logic_graph.svg`;
    a.click();
    URL.revokeObjectURL(url);
    return;
  }

  // High-DPI 2.5x PNG rasterization
  const scale = Math.min(2.5, Math.max(1.5, 4096 / Math.max(width, height)));
  const svgBlob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  const svgUrl = URL.createObjectURL(svgBlob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('SVG 渲染失败'));
      image.src = svgUrl;
    });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 初始化失败');
    ctx.scale(scale, scale);
    ctx.drawImage(img, 0, 0, width, height);
    const pngDataUrl = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = pngDataUrl;
    a.download = `${safeBase}_logic_graph.png`;
    a.click();
  } finally {
    URL.revokeObjectURL(svgUrl);
  }
}
