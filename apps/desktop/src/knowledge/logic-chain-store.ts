import { useSyncExternalStore } from 'react';
import { normalizeGraphPath } from './knowledge-graph-index';
import {
  LOGIC_CHAIN_RELATION_LABEL,
  LOGIC_NODE_MAX_HEIGHT,
  LOGIC_NODE_MAX_WIDTH,
  LOGIC_NODE_MIN_HEIGHT,
  LOGIC_NODE_MIN_WIDTH,
  type LogicChainDensity,
  type LogicChainDirection,
  type LogicChainEdge,
  type LogicChainEdgeRelation,
  type LogicChainFolder,
  type LogicChainMap,
  type LogicChainNode,
  type LogicChainNodeTone,
  type LogicChainNodeViewMode,
  type LogicChainVault,
  type LogicChainViewport,
} from './logic-chain-types';

const STORAGE_PREFIX = 'seamind.knowledge.logic-chains.v1::';
const CHANGED_EVENT = 'seamind:knowledge-logic-chains-changed';
const SYNC_CHANNEL = 'seamind.knowledge.logic-chains-sync.v1';

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function normalizeLogicDocPath(rawPath: string): string {
  return normalizeGraphPath(rawPath) ?? rawPath.replaceAll('\\', '/').trim();
}

function vaultStorageKey(rootPath: string): string {
  const norm = rootPath.replaceAll('\\', '/').trim().toLowerCase();
  return `${STORAGE_PREFIX}${norm || 'default'}`;
}

export function clampLogicNodeWidth(w: number): number {
  return Math.round(
    Math.max(LOGIC_NODE_MIN_WIDTH, Math.min(LOGIC_NODE_MAX_WIDTH, w)),
  );
}

export function clampLogicNodeHeight(h: number): number {
  return Math.round(
    Math.max(LOGIC_NODE_MIN_HEIGHT, Math.min(LOGIC_NODE_MAX_HEIGHT, h)),
  );
}

/* ==========================================================================
   Pure DAG Validation, Lineage Tracing, Auto-Layout & Digest Extraction
   ========================================================================== */

export function wouldCreateLogicCycle(
  edges: readonly Pick<LogicChainEdge, 'fromId' | 'toId'>[],
  fromId: string,
  toId: string,
): boolean {
  if (fromId === toId) return true;
  const adj = new Map<string, string[]>();
  for (const edge of edges) {
    const list = adj.get(edge.fromId);
    if (list) list.push(edge.toId);
    else adj.set(edge.fromId, [edge.toId]);
  }
  const visited = new Set<string>([toId]);
  const queue: string[] = [toId];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (cur === fromId) return true;
    for (const next of adj.get(cur) ?? []) {
      if (next === fromId) return true;
      if (!visited.has(next)) {
        visited.add(next);
        queue.push(next);
      }
    }
  }
  return false;
}

export type LogicEdgeValidation = { ok: true } | { ok: false; reason: string };

export function validateLogicEdge(
  chain: Pick<LogicChainMap, 'nodes' | 'edges'>,
  fromId: string,
  toId: string,
): LogicEdgeValidation {
  if (fromId === toId) {
    return { ok: false, reason: '节点不能连接到自身。' };
  }
  if (
    !chain.nodes.some((n) => n.id === fromId) ||
    !chain.nodes.some((n) => n.id === toId)
  ) {
    return { ok: false, reason: '源节点或目标节点不存在。' };
  }
  if (chain.edges.some((e) => e.fromId === fromId && e.toId === toId)) {
    return { ok: false, reason: '这两个节点之间已存在同向传导连线。' };
  }
  if (wouldCreateLogicCycle(chain.edges, fromId, toId)) {
    return { ok: false, reason: '该连线会形成循环传导（逻辑链不允许成环）。' };
  }
  return { ok: true };
}

export interface LogicLineage {
  upstreamNodeIds: Set<string>;
  downstreamNodeIds: Set<string>;
  highlightedEdgeIds: Set<string>;
}

/**
 * Traces both the full upstream prerequisite chain and downstream derivation chain
 * passing through `nodeId`.
 */
export function collectLogicLineage(
  chain: Pick<LogicChainMap, 'nodes' | 'edges'>,
  nodeId: string,
): LogicLineage {
  const upstreamNodeIds = new Set<string>();
  const downstreamNodeIds = new Set<string>();
  const highlightedEdgeIds = new Set<string>();

  const incoming = new Map<string, LogicChainEdge[]>();
  const outgoing = new Map<string, LogicChainEdge[]>();
  for (const edge of chain.edges) {
    const inList = incoming.get(edge.toId);
    if (inList) inList.push(edge);
    else incoming.set(edge.toId, [edge]);

    const outList = outgoing.get(edge.fromId);
    if (outList) outList.push(edge);
    else outgoing.set(edge.fromId, [edge]);
  }

  // Walk upstream (prerequisites)
  const upQueue: string[] = [nodeId];
  const upVisited = new Set<string>([nodeId]);
  while (upQueue.length > 0) {
    const cur = upQueue.shift()!;
    for (const edge of incoming.get(cur) ?? []) {
      highlightedEdgeIds.add(edge.id);
      if (!upVisited.has(edge.fromId)) {
        upVisited.add(edge.fromId);
        upstreamNodeIds.add(edge.fromId);
        upQueue.push(edge.fromId);
      }
    }
  }

  // Walk downstream (derivations)
  const downQueue: string[] = [nodeId];
  const downVisited = new Set<string>([nodeId]);
  while (downQueue.length > 0) {
    const cur = downQueue.shift()!;
    for (const edge of outgoing.get(cur) ?? []) {
      highlightedEdgeIds.add(edge.id);
      if (!downVisited.has(edge.toId)) {
        downVisited.add(edge.toId);
        downstreamNodeIds.add(edge.toId);
        downQueue.push(edge.toId);
      }
    }
  }

  return { upstreamNodeIds, downstreamNodeIds, highlightedEdgeIds };
}

export function getLogicNodeCardDimensions(density: LogicChainDensity): {
  width: number;
  height: number;
} {
  if (density === 'compact') return { width: 216, height: 64 };
  if (density === 'preview') return { width: 308, height: 264 };
  return { width: 244, height: 118 };
}

export function resolveLogicNodeDensity(
  node: Pick<LogicChainNode, 'viewMode'>,
  chainDensity: LogicChainDensity,
): LogicChainDensity {
  if (node.viewMode && node.viewMode !== 'inherit') {
    return node.viewMode;
  }
  return chainDensity;
}

/**
 * Resolves effective width & height of an individual node, honoring custom resized
 * dimensions while adapting gracefully to per-node or chain density mode.
 */
export function getLogicNodeSize(
  node: Pick<LogicChainNode, 'width' | 'height' | 'viewMode' | 'kind'>,
  chainDensity: LogicChainDensity,
): { width: number; height: number } {
  const mode = resolveLogicNodeDensity(node, chainDensity);
  const base =
    mode === 'preview' && node.kind === 'concept'
      ? { width: 268, height: 152 }
      : getLogicNodeCardDimensions(mode);
  return {
    width:
      typeof node.width === 'number' && Number.isFinite(node.width)
        ? clampLogicNodeWidth(node.width)
        : base.width,
    height:
      typeof node.height === 'number' && Number.isFinite(node.height)
        ? clampLogicNodeHeight(node.height)
        : base.height,
  };
}

/**
 * Longest-path topological layered DAG layout with barycenter cross-reduction
 * and variable card-size spacing so resized document preview cards never collide.
 */
export function computeLogicChainDagLayout(
  chain: Pick<LogicChainMap, 'nodes' | 'edges' | 'direction' | 'density'>,
  overrideDirection?: LogicChainDirection,
): Map<string, { x: number; y: number }> {
  const direction = overrideDirection ?? chain.direction;
  const positions = new Map<string, { x: number; y: number }>();
  if (chain.nodes.length === 0) return positions;

  const nodeIds = new Set(chain.nodes.map((n) => n.id));
  const incoming = new Map<string, string[]>();
  const outgoing = new Map<string, string[]>();
  const inDegree = new Map<string, number>();

  for (const node of chain.nodes) {
    incoming.set(node.id, []);
    outgoing.set(node.id, []);
    inDegree.set(node.id, 0);
  }
  for (const edge of chain.edges) {
    if (!nodeIds.has(edge.fromId) || !nodeIds.has(edge.toId)) continue;
    outgoing.get(edge.fromId)!.push(edge.toId);
    incoming.get(edge.toId)!.push(edge.fromId);
    inDegree.set(edge.toId, (inDegree.get(edge.toId) ?? 0) + 1);
  }

  // Kahn topological order + longest-path layer assignment
  const layer = new Map<string, number>();
  const queue: string[] = [];
  for (const node of chain.nodes) {
    if ((inDegree.get(node.id) ?? 0) === 0) {
      queue.push(node.id);
      layer.set(node.id, 0);
    }
  }

  const topoOrder: string[] = [];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    topoOrder.push(cur);
    const curLayer = layer.get(cur) ?? 0;
    for (const next of outgoing.get(cur) ?? []) {
      layer.set(next, Math.max(layer.get(next) ?? 0, curLayer + 1));
      const rem = (inDegree.get(next) ?? 1) - 1;
      inDegree.set(next, rem);
      if (rem === 0) queue.push(next);
    }
  }

  for (const node of chain.nodes) {
    if (!layer.has(node.id)) {
      layer.set(node.id, 0);
      topoOrder.push(node.id);
    }
  }

  const layers = new Map<number, LogicChainNode[]>();
  const nodeById = new Map(chain.nodes.map((n) => [n.id, n]));
  let maxLayer = 0;
  for (const id of topoOrder) {
    const lv = layer.get(id) ?? 0;
    if (lv > maxLayer) maxLayer = lv;
    const node = nodeById.get(id);
    if (!node) continue;
    const bucket = layers.get(lv);
    if (bucket) bucket.push(node);
    else layers.set(lv, [node]);
  }

  // Order within each layer using parent barycenter to minimize crossings
  const orderIndex = new Map<string, number>();
  for (let lv = 0; lv <= maxLayer; lv += 1) {
    const bucket = layers.get(lv) ?? [];
    if (lv === 0) {
      bucket.sort((a, b) =>
        direction === 'LR'
          ? a.y - b.y || a.createdAt - b.createdAt
          : a.x - b.x || a.createdAt - b.createdAt,
      );
    } else {
      bucket.sort((a, b) => {
        const score = (n: LogicChainNode) => {
          const parents = incoming.get(n.id) ?? [];
          if (parents.length === 0) return Number.MAX_SAFE_INTEGER;
          let sum = 0;
          for (const pid of parents) sum += orderIndex.get(pid) ?? 0;
          return sum / parents.length;
        };
        return score(a) - score(b) || a.createdAt - b.createdAt;
      });
    }
    bucket.forEach((node, idx) => orderIndex.set(node.id, idx));
  }

  const gapMain = direction === 'LR' ? 96 : 78;
  const gapCross = direction === 'LR' ? 32 : 42;
  let mainCursor = 80;

  for (let lv = 0; lv <= maxLayer; lv += 1) {
    const bucket = layers.get(lv) ?? [];
    if (bucket.length === 0) continue;
    const sizes = bucket.map((node) => getLogicNodeSize(node, chain.density));
    const maxMainSpan = Math.max(
      ...sizes.map((s) => (direction === 'LR' ? s.width : s.height)),
    );
    const totalCrossSpan =
      sizes.reduce(
        (acc, s) => acc + (direction === 'LR' ? s.height : s.width),
        0,
      ) +
      Math.max(0, bucket.length - 1) * gapCross;

    let crossCursor = 240 - totalCrossSpan / 2;
    bucket.forEach((node, idx) => {
      const sz = sizes[idx];
      if (direction === 'LR') {
        positions.set(node.id, {
          x: Math.round(mainCursor),
          y: Math.round(crossCursor),
        });
        crossCursor += sz.height + gapCross;
      } else {
        positions.set(node.id, {
          x: Math.round(crossCursor),
          y: Math.round(mainCursor),
        });
        crossCursor += sz.width + gapCross;
      }
    });
    mainCursor += maxMainSpan + gapMain;
  }

  return positions;
}

export function computeLogicEdgeCurve(
  from: { x: number; y: number },
  to: { x: number; y: number },
  width: number,
  height: number,
  direction: LogicChainDirection,
  toWidth = width,
  toHeight = height,
): { d: string; midX: number; midY: number } {
  if (direction === 'LR') {
    const x1 = from.x + width;
    const y1 = from.y + height / 2;
    const x2 = to.x;
    const y2 = to.y + toHeight / 2;
    const dx = x2 - x1;
    const bend = Math.max(44, Math.min(180, Math.abs(dx) * 0.48 + 20));
    const c1x = x1 + bend;
    const c1y = y1;
    const c2x = x2 - bend;
    const c2y = y2;
    const d = `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
    const midX = 0.125 * x1 + 0.375 * c1x + 0.375 * c2x + 0.125 * x2;
    const midY = 0.125 * y1 + 0.375 * c1y + 0.375 * c2y + 0.125 * y2;
    return { d, midX, midY };
  }

  const x1 = from.x + width / 2;
  const y1 = from.y + height;
  const x2 = to.x + toWidth / 2;
  const y2 = to.y;
  const dy = y2 - y1;
  const bend = Math.max(40, Math.min(160, Math.abs(dy) * 0.48 + 18));
  const c1x = x1;
  const c1y = y1 + bend;
  const c2x = x2;
  const c2y = y2 - bend;
  const d = `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
  const midX = 0.125 * x1 + 0.375 * c1x + 0.375 * c2x + 0.125 * x2;
  const midY = 0.125 * y1 + 0.375 * c1y + 0.375 * c2y + 0.125 * y2;
  return { d, midX, midY };
}

export interface LogicDocDigest {
  lead: string;
  headings: string[];
}

function cleanInlineMarkdown(raw: string): string {
  return raw
    .replace(/^>\s*/g, '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\[\[([^|\]]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/\$\$([^$]+)\$\$/g, '$1')
    .replace(/\$([^$\n]+)\$/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Strips YAML frontmatter and slices a clean prefix of Markdown for fast,
 * accurate miniature document thumbnail rendering inside canvas cards.
 */
export function extractPreviewMarkdownSnippet(
  markdown: string,
  maxChars = 3200,
): string {
  if (!markdown.trim()) return '';
  let body = markdown.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (body.startsWith('---\n')) {
    const end = body.indexOf('\n---\n', 4);
    if (end !== -1) body = body.slice(end + 5);
  }
  body = body.trimStart();
  let snippet = body;
  if (body.length > maxChars) {
    const sliced = body.slice(0, maxChars);
    const lastBreak = sliced.lastIndexOf('\n');
    snippet = lastBreak > 200 ? sliced.slice(0, lastBreak) : sliced;
  }
  const fenceCount = (snippet.match(/^```/gm) ?? []).length;
  if (fenceCount % 2 === 1) {
    snippet += '\n```';
  }
  return snippet;
}

/**
 * Extracts a concise opening takeaway sentence + up to 3 top headings from Markdown
 * so Logic Chain cards convey note content at a glance.
 */
export function extractDocDigest(markdown: string): LogicDocDigest {
  if (!markdown.trim()) return { lead: '', headings: [] };
  let body = markdown.replace(/\r\n?/g, '\n');
  if (body.startsWith('---\n')) {
    const end = body.indexOf('\n---\n', 4);
    if (end !== -1) body = body.slice(end + 5);
  }

  const lines = body.split('\n');
  const headings: string[] = [];
  let lead = '';
  let inFence = false;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (trimmed.startsWith('```') || trimmed.startsWith('~~~')) {
      inFence = !inFence;
      continue;
    }
    if (inFence || !trimmed) continue;

    const headingMatch = /^(#{1,3})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const text = cleanInlineMarkdown(headingMatch[2]);
      if (text && level >= 2 && headings.length < 3) {
        headings.push(text);
      }
      continue;
    }

    if (!lead) {
      if (trimmed.startsWith('$$') || trimmed.startsWith('|')) continue;
      if (/^[-*_]{3,}$/.test(trimmed)) continue;
      const cleaned = cleanInlineMarkdown(trimmed);
      if (cleaned.length >= 6) {
        lead = cleaned.length > 76 ? `${cleaned.slice(0, 75)}…` : cleaned;
      }
    }
    if (lead && headings.length >= 3) break;
  }

  return { lead, headings };
}

/**
 * Exports a LogicChainMap into a clean Markdown outline following topological order.
 */
export function exportLogicChainMarkdown(
  chain: LogicChainMap,
  liveTitleByPath?: ReadonlyMap<string, string>,
): string {
  const titleOf = (node: LogicChainNode) =>
    (node.docPath && liveTitleByPath?.get(node.docPath)) || node.title;
  const byId = new Map(chain.nodes.map((n) => [n.id, n]));
  const lines: string[] = [`# ${chain.title}`, ''];
  if (chain.nodes.length === 0) {
    lines.push('（暂无节点）');
    return lines.join('\n');
  }

  lines.push('## 逻辑节点', '');
  chain.nodes.forEach((node, idx) => {
    const prefix = node.stageTag?.trim()
      ? `[${node.stageTag.trim()}] `
      : `${String(idx + 1).padStart(2, '0')}. `;
    const docRef = node.docPath ? ` (${node.docPath})` : ' [结论卡]';
    lines.push(`- ${prefix}**${titleOf(node)}**${docRef}`);
    if (node.takeaway?.trim()) {
      lines.push(`  - 结论：${node.takeaway.trim()}`);
    }
  });

  if (chain.edges.length > 0) {
    lines.push('', '## 传导关系', '');
    for (const edge of chain.edges) {
      const from = byId.get(edge.fromId);
      const to = byId.get(edge.toId);
      if (!from || !to) continue;
      const rel =
        edge.label?.trim() || LOGIC_CHAIN_RELATION_LABEL[edge.relation];
      lines.push(`- ${titleOf(from)} —${rel}→ ${titleOf(to)}`);
    }
  }
  return lines.join('\n');
}

/* ==========================================================================
   Reactive Multi-Chain Vault Store (per Knowledge Base rootPath)
   ========================================================================== */

function createDefaultChain(
  title = '默认逻辑传导链',
  folderId?: string,
): LogicChainMap {
  const now = Date.now();
  return {
    id: makeId('chain'),
    title,
    folderId,
    direction: 'LR',
    density: 'preview',
    nodes: [],
    edges: [],
    viewport: { x: 40, y: 20, zoom: 1 },
    createdAt: now,
    updatedAt: now,
  };
}

function createEmptyVault(): LogicChainVault {
  const initial = createDefaultChain();
  return {
    version: 1,
    defaultPreviewMigrated: true,
    activeChainId: initial.id,
    folders: [],
    chains: [initial],
  };
}

function sanitizeDensity(raw: unknown): LogicChainDensity {
  if (raw === 'compact' || raw === 'summary' || raw === 'preview') return raw;
  return 'preview';
}

function sanitizeViewMode(raw: unknown): LogicChainNodeViewMode | undefined {
  if (
    raw === 'inherit' ||
    raw === 'compact' ||
    raw === 'summary' ||
    raw === 'preview'
  ) {
    return raw;
  }
  return undefined;
}

function sanitizeVault(raw: unknown): LogicChainVault {
  if (!raw || typeof raw !== 'object') return createEmptyVault();
  const obj = raw as Partial<LogicChainVault>;
  if (!Array.isArray(obj.chains) || obj.chains.length === 0) {
    return createEmptyVault();
  }

  const now = Date.now();
  const alreadyMigrated = obj.defaultPreviewMigrated === true;
  const folders: LogicChainFolder[] = Array.isArray(obj.folders)
    ? obj.folders
        .filter((f): f is LogicChainFolder =>
          Boolean(f && typeof f === 'object'),
        )
        .map((f) => ({
          id: typeof f.id === 'string' && f.id ? f.id : makeId('lcf'),
          name:
            typeof f.name === 'string' && f.name.trim()
              ? f.name.trim()
              : '未命名分组',
          createdAt: Number.isFinite(f.createdAt) ? f.createdAt : now,
        }))
    : [];
  const validFolderIds = new Set(folders.map((f) => f.id));

  const chains: LogicChainMap[] = obj.chains
    .filter((c): c is LogicChainMap => Boolean(c && typeof c === 'object'))
    .map((c) => {
      return {
        id: typeof c.id === 'string' && c.id ? c.id : makeId('chain'),
        title:
          typeof c.title === 'string' && c.title.trim()
            ? c.title.trim()
            : '未命名传导链',
        description:
          typeof c.description === 'string' ? c.description : undefined,
        folderId:
          typeof c.folderId === 'string' && validFolderIds.has(c.folderId)
            ? c.folderId
            : undefined,
        pinned: Boolean(c.pinned),
        direction: c.direction === 'TB' ? 'TB' : 'LR',
        density: alreadyMigrated ? sanitizeDensity(c.density) : 'preview',
        nodes: Array.isArray(c.nodes)
          ? c.nodes
              .filter((n) => n && typeof n === 'object')
              .map((n) => ({
                id: typeof n.id === 'string' && n.id ? n.id : makeId('lcn'),
                kind: n.kind === 'concept' ? 'concept' : 'doc',
                docPath:
                  typeof n.docPath === 'string' && n.docPath.trim()
                    ? normalizeLogicDocPath(n.docPath)
                    : undefined,
                title:
                  typeof n.title === 'string' && n.title.trim()
                    ? n.title.trim()
                    : '未命名节点',
                takeaway:
                  typeof n.takeaway === 'string' ? n.takeaway : undefined,
                stageTag:
                  typeof n.stageTag === 'string' ? n.stageTag : undefined,
                tone:
                  n.tone === 'teal' ||
                  n.tone === 'blue' ||
                  n.tone === 'amber' ||
                  n.tone === 'violet' ||
                  n.tone === 'rose'
                    ? n.tone
                    : 'neutral',
                x: Number.isFinite(n.x) ? n.x : 120,
                y: Number.isFinite(n.y) ? n.y : 180,
                width:
                  typeof n.width === 'number' && Number.isFinite(n.width)
                    ? clampLogicNodeWidth(n.width)
                    : undefined,
                height:
                  typeof n.height === 'number' && Number.isFinite(n.height)
                    ? clampLogicNodeHeight(n.height)
                    : undefined,
                viewMode: sanitizeViewMode(n.viewMode),
                createdAt: Number.isFinite(n.createdAt) ? n.createdAt : now,
                updatedAt: Number.isFinite(n.updatedAt) ? n.updatedAt : now,
              }))
          : [],
        edges: Array.isArray(c.edges)
          ? c.edges
              .filter(
                (e) =>
                  e &&
                  typeof e === 'object' &&
                  typeof e.fromId === 'string' &&
                  typeof e.toId === 'string',
              )
              .map((e) => ({
                id: typeof e.id === 'string' && e.id ? e.id : makeId('lce'),
                fromId: e.fromId,
                toId: e.toId,
                relation:
                  e.relation === 'requires' ||
                  e.relation === 'generalizes' ||
                  e.relation === 'applies' ||
                  e.relation === 'contrast'
                    ? e.relation
                    : 'derives',
                label: typeof e.label === 'string' ? e.label : undefined,
                dashed: Boolean(e.dashed),
              }))
          : [],
        viewport:
          c.viewport &&
          Number.isFinite(c.viewport.x) &&
          Number.isFinite(c.viewport.y) &&
          Number.isFinite(c.viewport.zoom) &&
          c.viewport.zoom > 0
            ? {
                x: c.viewport.x,
                y: c.viewport.y,
                zoom: Math.max(0.25, Math.min(2.2, c.viewport.zoom)),
              }
            : { x: 40, y: 20, zoom: 1 },
        createdAt: Number.isFinite(c.createdAt) ? c.createdAt : now,
        updatedAt: Number.isFinite(c.updatedAt) ? c.updatedAt : now,
      };
    });

  if (chains.length === 0) return createEmptyVault();
  const activeChainId = chains.some((c) => c.id === obj.activeChainId)
    ? (obj.activeChainId as string)
    : chains[0].id;
  return {
    version: 1,
    defaultPreviewMigrated: true,
    activeChainId,
    folders,
    chains,
  };
}

const vaultCache = new Map<string, LogicChainVault>();
const listenersByKey = new Map<string, Set<() => void>>();
let globalSyncAttached = false;
let sharedBroadcastChannel: BroadcastChannel | null = null;

function getSharedBroadcastChannel(): BroadcastChannel | null {
  if (sharedBroadcastChannel) return sharedBroadcastChannel;
  if (typeof BroadcastChannel === 'undefined') return null;
  try {
    sharedBroadcastChannel = new BroadcastChannel(SYNC_CHANNEL);
    return sharedBroadcastChannel;
  } catch {
    return null;
  }
}

function readVault(rootPath: string): LogicChainVault {
  const key = vaultStorageKey(rootPath);
  const cached = vaultCache.get(key);
  if (cached) return cached;
  let parsed: unknown = null;
  let needsMigrationPersist = false;
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(key);
      if (raw) {
        parsed = JSON.parse(raw);
        if (
          parsed &&
          typeof parsed === 'object' &&
          (parsed as Partial<LogicChainVault>).defaultPreviewMigrated !== true
        ) {
          needsMigrationPersist = true;
        }
      }
    }
  } catch {
    // ignore storage errors
  }
  const vault = sanitizeVault(parsed);
  vaultCache.set(key, vault);
  if (needsMigrationPersist) {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(key, JSON.stringify(vault));
      }
    } catch {
      // ignore quota errors
    }
  }
  return vault;
}

function notifyKey(key: string): void {
  const set = listenersByKey.get(key);
  if (!set) return;
  for (const listener of set) listener();
}

function attachGlobalSync(): void {
  if (globalSyncAttached || typeof window === 'undefined') return;
  globalSyncAttached = true;

  window.addEventListener('storage', (event) => {
    if (!event.key || !event.key.startsWith(STORAGE_PREFIX)) return;
    vaultCache.delete(event.key);
    notifyKey(event.key);
  });

  const ch = getSharedBroadcastChannel();
  if (ch) {
    ch.addEventListener('message', (event) => {
      const key = typeof event.data?.key === 'string' ? event.data.key : '';
      if (!key) return;
      vaultCache.delete(key);
      notifyKey(key);
    });
  }
}

function commitVault(
  rootPath: string,
  updater: (prev: LogicChainVault) => LogicChainVault,
  options: { silent?: boolean } = {},
): LogicChainVault {
  const key = vaultStorageKey(rootPath);
  const next = updater(readVault(rootPath));
  vaultCache.set(key, next);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(key, JSON.stringify(next));
    }
  } catch {
    // ignore quota errors
  }
  if (!options.silent) {
    notifyKey(key);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(CHANGED_EVENT, { detail: { key } }));
    }
    try {
      getSharedBroadcastChannel()?.postMessage({ key });
    } catch {
      // ignore
    }
  }
  return next;
}

function mutateChain(
  rootPath: string,
  chainId: string,
  updater: (chain: LogicChainMap) => LogicChainMap,
): LogicChainVault {
  return commitVault(rootPath, (prev) => ({
    ...prev,
    chains: prev.chains.map((chain) =>
      chain.id === chainId
        ? { ...updater(chain), updatedAt: Date.now() }
        : chain,
    ),
  }));
}

export function useLogicChainVault(rootPath: string): LogicChainVault {
  attachGlobalSync();
  const key = vaultStorageKey(rootPath);
  return useSyncExternalStore(
    (onStoreChange) => {
      let set = listenersByKey.get(key);
      if (!set) {
        set = new Set();
        listenersByKey.set(key, set);
      }
      set.add(onStoreChange);
      return () => {
        set?.delete(onStoreChange);
      };
    },
    () => readVault(rootPath),
    () => readVault(rootPath),
  );
}

export function getLogicChainVaultSnapshot(rootPath: string): LogicChainVault {
  return readVault(rootPath);
}

/* ==========================================================================
   Folder & Chain Management (File-Explorer Sidebar Actions)
   ========================================================================== */

export function createLogicChainFolder(
  rootPath: string,
  name: string,
): LogicChainFolder {
  const folder: LogicChainFolder = {
    id: makeId('lcf'),
    name: name.trim() || '新建分组',
    createdAt: Date.now(),
  };
  commitVault(rootPath, (prev) => ({
    ...prev,
    folders: [...prev.folders, folder],
  }));
  return folder;
}

export function renameLogicChainFolder(
  rootPath: string,
  folderId: string,
  name: string,
): void {
  const clean = name.trim();
  if (!clean) return;
  commitVault(rootPath, (prev) => ({
    ...prev,
    folders: prev.folders.map((f) =>
      f.id === folderId ? { ...f, name: clean } : f,
    ),
  }));
}

export function deleteLogicChainFolder(
  rootPath: string,
  folderId: string,
): void {
  commitVault(rootPath, (prev) => ({
    ...prev,
    folders: prev.folders.filter((f) => f.id !== folderId),
    chains: prev.chains.map((c) =>
      c.folderId === folderId ? { ...c, folderId: undefined } : c,
    ),
  }));
}

export function moveLogicChainToFolder(
  rootPath: string,
  chainId: string,
  folderId?: string,
): void {
  commitVault(rootPath, (prev) => {
    const validFolder =
      folderId && prev.folders.some((f) => f.id === folderId)
        ? folderId
        : undefined;
    return {
      ...prev,
      chains: prev.chains.map((c) =>
        c.id === chainId
          ? { ...c, folderId: validFolder, updatedAt: Date.now() }
          : c,
      ),
    };
  });
}

export function createLogicChain(
  rootPath: string,
  title: string,
  direction: LogicChainDirection = 'LR',
  folderId?: string,
): LogicChainMap {
  const created = {
    ...createDefaultChain(title.trim() || '新建逻辑传导链', folderId),
    direction,
  };
  commitVault(rootPath, (prev) => ({
    ...prev,
    activeChainId: created.id,
    chains: [...prev.chains, created],
  }));
  return created;
}

export function duplicateLogicChain(
  rootPath: string,
  chainId: string,
): LogicChainMap | null {
  const source = readVault(rootPath).chains.find((c) => c.id === chainId);
  if (!source) return null;
  const now = Date.now();
  const idMap = new Map<string, string>();
  const nodes: LogicChainNode[] = source.nodes.map((n, idx) => {
    const nextId = makeId(`lcn${idx}`);
    idMap.set(n.id, nextId);
    return { ...n, id: nextId, createdAt: now + idx, updatedAt: now + idx };
  });
  const edges: LogicChainEdge[] = source.edges
    .filter((e) => idMap.has(e.fromId) && idMap.has(e.toId))
    .map((e, idx) => ({
      ...e,
      id: makeId(`lce${idx}`),
      fromId: idMap.get(e.fromId)!,
      toId: idMap.get(e.toId)!,
    }));
  const copy: LogicChainMap = {
    ...source,
    id: makeId('chain'),
    title: `${source.title} (副本)`,
    pinned: false,
    nodes,
    edges,
    createdAt: now,
    updatedAt: now,
  };
  commitVault(rootPath, (prev) => ({
    ...prev,
    activeChainId: copy.id,
    chains: [...prev.chains, copy],
  }));
  return copy;
}

export function togglePinLogicChain(rootPath: string, chainId: string): void {
  mutateChain(rootPath, chainId, (chain) => ({
    ...chain,
    pinned: !chain.pinned,
  }));
}

export function setActiveLogicChain(rootPath: string, chainId: string): void {
  commitVault(rootPath, (prev) =>
    prev.chains.some((c) => c.id === chainId)
      ? { ...prev, activeChainId: chainId }
      : prev,
  );
}

export function renameLogicChain(
  rootPath: string,
  chainId: string,
  title: string,
): void {
  const clean = title.trim();
  if (!clean) return;
  mutateChain(rootPath, chainId, (chain) => ({ ...chain, title: clean }));
}

export function deleteLogicChain(rootPath: string, chainId: string): void {
  commitVault(rootPath, (prev) => {
    const remaining = prev.chains.filter((c) => c.id !== chainId);
    if (remaining.length === 0) {
      return { ...createEmptyVault(), folders: prev.folders };
    }
    return {
      ...prev,
      activeChainId:
        prev.activeChainId === chainId ? remaining[0].id : prev.activeChainId,
      chains: remaining,
    };
  });
}

export function setLogicChainDirection(
  rootPath: string,
  chainId: string,
  direction: LogicChainDirection,
  relayout = true,
): void {
  mutateChain(rootPath, chainId, (chain) => {
    if (!relayout) return { ...chain, direction };
    const positions = computeLogicChainDagLayout(chain, direction);
    return {
      ...chain,
      direction,
      nodes: chain.nodes.map((node) => {
        const pos = positions.get(node.id);
        return pos ? { ...node, x: pos.x, y: pos.y } : node;
      }),
    };
  });
}

export function setLogicChainDensity(
  rootPath: string,
  chainId: string,
  density: LogicChainDensity,
): void {
  mutateChain(rootPath, chainId, (chain) => ({ ...chain, density }));
}

export function setLogicChainViewport(
  rootPath: string,
  chainId: string,
  viewport: LogicChainViewport,
): void {
  // Persist viewport silently without triggering a full React store re-render
  // in the active canvas that already tracks live camera state locally.
  commitVault(
    rootPath,
    (prev) => ({
      ...prev,
      chains: prev.chains.map((chain) =>
        chain.id === chainId ? { ...chain, viewport } : chain,
      ),
    }),
    { silent: true },
  );
}

function nextAutoNodePosition(chain: LogicChainMap): { x: number; y: number } {
  if (chain.nodes.length === 0) return { x: 100, y: 160 };
  if (chain.direction === 'LR') {
    let maxRight = -Infinity;
    let anchorY = 160;
    for (const n of chain.nodes) {
      const sz = getLogicNodeSize(n, chain.density);
      if (n.x + sz.width > maxRight) {
        maxRight = n.x + sz.width;
        anchorY = n.y;
      }
    }
    return { x: Math.round(maxRight + 96), y: anchorY };
  }
  let maxBottom = -Infinity;
  let anchorX = 220;
  for (const n of chain.nodes) {
    const sz = getLogicNodeSize(n, chain.density);
    if (n.y + sz.height > maxBottom) {
      maxBottom = n.y + sz.height;
      anchorX = n.x;
    }
  }
  return { x: anchorX, y: Math.round(maxBottom + 78) };
}

export function addDocNodeToChain(
  rootPath: string,
  chainId: string,
  input: {
    docPath: string;
    title: string;
    x?: number;
    y?: number;
    tone?: LogicChainNodeTone;
    connectFromId?: string;
  },
): { node: LogicChainNode; alreadyExisted: boolean } {
  const normPath = normalizeLogicDocPath(input.docPath);
  const currentChain = readVault(rootPath).chains.find((c) => c.id === chainId);
  const existing = currentChain?.nodes.find(
    (n) => n.kind === 'doc' && n.docPath === normPath,
  );
  if (existing) {
    return { node: existing, alreadyExisted: true };
  }

  const now = Date.now();
  const pos =
    input.x !== undefined && input.y !== undefined
      ? { x: Math.round(input.x), y: Math.round(input.y) }
      : currentChain
        ? nextAutoNodePosition(currentChain)
        : { x: 100, y: 160 };

  const node: LogicChainNode = {
    id: makeId('lcn'),
    kind: 'doc',
    docPath: normPath,
    title: input.title.trim() || '未命名笔记',
    tone: input.tone ?? 'teal',
    x: pos.x,
    y: pos.y,
    createdAt: now,
    updatedAt: now,
  };

  mutateChain(rootPath, chainId, (chain) => {
    const nextNodes = [...chain.nodes, node];
    let nextEdges = chain.edges;
    if (
      input.connectFromId &&
      chain.nodes.some((n) => n.id === input.connectFromId)
    ) {
      nextEdges = [
        ...chain.edges,
        {
          id: makeId('lce'),
          fromId: input.connectFromId,
          toId: node.id,
          relation: 'derives',
        },
      ];
    }
    return { ...chain, nodes: nextNodes, edges: nextEdges };
  });

  return { node, alreadyExisted: false };
}

export function addConceptNodeToChain(
  rootPath: string,
  chainId: string,
  input: {
    title?: string;
    takeaway?: string;
    x?: number;
    y?: number;
    tone?: LogicChainNodeTone;
  } = {},
): LogicChainNode {
  const currentChain = readVault(rootPath).chains.find((c) => c.id === chainId);
  const now = Date.now();
  const pos =
    input.x !== undefined && input.y !== undefined
      ? { x: Math.round(input.x), y: Math.round(input.y) }
      : currentChain
        ? nextAutoNodePosition(currentChain)
        : { x: 100, y: 160 };

  const node: LogicChainNode = {
    id: makeId('lcn'),
    kind: 'concept',
    title: input.title?.trim() || '逻辑中转结论',
    takeaway: input.takeaway,
    tone: input.tone ?? 'amber',
    x: pos.x,
    y: pos.y,
    createdAt: now,
    updatedAt: now,
  };

  mutateChain(rootPath, chainId, (chain) => ({
    ...chain,
    nodes: [...chain.nodes, node],
  }));

  return node;
}

/**
 * Batch-imports a sequence of documents (e.g. a folder) into the chain,
 * optionally auto-wiring sequential edges and running DAG layout.
 */
export function importDocsIntoChain(
  rootPath: string,
  chainId: string,
  docs: readonly { docPath: string; title: string }[],
  autoConnectSequence = true,
): number {
  if (docs.length === 0) return 0;
  let addedCount = 0;
  mutateChain(rootPath, chainId, (chain) => {
    const existingPaths = new Set(
      chain.nodes
        .filter((n) => n.kind === 'doc' && n.docPath)
        .map((n) => n.docPath!),
    );
    const now = Date.now();
    const newNodes: LogicChainNode[] = [];
    const newEdges: LogicChainEdge[] = [];

    docs.forEach((doc, idx) => {
      const normPath = normalizeLogicDocPath(doc.docPath);
      if (!normPath || existingPaths.has(normPath)) return;
      existingPaths.add(normPath);
      const node: LogicChainNode = {
        id: makeId(`lcn${idx}`),
        kind: 'doc',
        docPath: normPath,
        title: doc.title.trim() || '未命名笔记',
        stageTag: String(chain.nodes.length + newNodes.length + 1).padStart(
          2,
          '0',
        ),
        tone: 'teal',
        x: 100 + idx * 360,
        y: 180,
        createdAt: now + idx,
        updatedAt: now + idx,
      };
      if (autoConnectSequence && newNodes.length > 0) {
        newEdges.push({
          id: makeId(`lce${idx}`),
          fromId: newNodes[newNodes.length - 1].id,
          toId: node.id,
          relation: 'derives',
        });
      }
      newNodes.push(node);
    });

    addedCount = newNodes.length;
    if (addedCount === 0) return chain;

    const merged: LogicChainMap = {
      ...chain,
      nodes: [...chain.nodes, ...newNodes],
      edges: [...chain.edges, ...newEdges],
    };
    const layout = computeLogicChainDagLayout(merged);
    return {
      ...merged,
      nodes: merged.nodes.map((node) => {
        const pos = layout.get(node.id);
        return pos ? { ...node, x: pos.x, y: pos.y } : node;
      }),
    };
  });
  return addedCount;
}

export function updateLogicNode(
  rootPath: string,
  chainId: string,
  nodeId: string,
  patch: Partial<
    Pick<
      LogicChainNode,
      | 'title'
      | 'takeaway'
      | 'stageTag'
      | 'tone'
      | 'x'
      | 'y'
      | 'width'
      | 'height'
      | 'viewMode'
    >
  >,
): void {
  const cleanPatch = { ...patch };
  if (typeof cleanPatch.width === 'number') {
    cleanPatch.width = clampLogicNodeWidth(cleanPatch.width);
  }
  if (typeof cleanPatch.height === 'number') {
    cleanPatch.height = clampLogicNodeHeight(cleanPatch.height);
  }
  mutateChain(rootPath, chainId, (chain) => ({
    ...chain,
    nodes: chain.nodes.map((node) =>
      node.id === nodeId
        ? { ...node, ...cleanPatch, updatedAt: Date.now() }
        : node,
    ),
  }));
}

export function resetLogicNodeSize(
  rootPath: string,
  chainId: string,
  nodeId: string,
): void {
  mutateChain(rootPath, chainId, (chain) => ({
    ...chain,
    nodes: chain.nodes.map((node) =>
      node.id === nodeId
        ? {
            ...node,
            width: undefined,
            height: undefined,
            updatedAt: Date.now(),
          }
        : node,
    ),
  }));
}

export function removeLogicNode(
  rootPath: string,
  chainId: string,
  nodeId: string,
): void {
  mutateChain(rootPath, chainId, (chain) => ({
    ...chain,
    nodes: chain.nodes.filter((n) => n.id !== nodeId),
    edges: chain.edges.filter((e) => e.fromId !== nodeId && e.toId !== nodeId),
  }));
}

export function addLogicEdge(
  rootPath: string,
  chainId: string,
  fromId: string,
  toId: string,
  relation: LogicChainEdgeRelation = 'derives',
): LogicEdgeValidation & { edge?: LogicChainEdge } {
  const chain = readVault(rootPath).chains.find((c) => c.id === chainId);
  if (!chain) return { ok: false, reason: '当前传导链不存在。' };
  const validation = validateLogicEdge(chain, fromId, toId);
  if (!validation.ok) return validation;

  const edge: LogicChainEdge = {
    id: makeId('lce'),
    fromId,
    toId,
    relation,
    dashed: relation === 'contrast',
  };
  mutateChain(rootPath, chainId, (prev) => ({
    ...prev,
    edges: [...prev.edges, edge],
  }));
  return { ok: true, edge };
}

export function updateLogicEdge(
  rootPath: string,
  chainId: string,
  edgeId: string,
  patch: Partial<Pick<LogicChainEdge, 'relation' | 'label' | 'dashed'>>,
): void {
  mutateChain(rootPath, chainId, (chain) => ({
    ...chain,
    edges: chain.edges.map((edge) =>
      edge.id === edgeId ? { ...edge, ...patch } : edge,
    ),
  }));
}

export function removeLogicEdge(
  rootPath: string,
  chainId: string,
  edgeId: string,
): void {
  mutateChain(rootPath, chainId, (chain) => ({
    ...chain,
    edges: chain.edges.filter((e) => e.id !== edgeId),
  }));
}

export function autoLayoutLogicChain(rootPath: string, chainId: string): void {
  mutateChain(rootPath, chainId, (chain) => {
    const layout = computeLogicChainDagLayout(chain);
    return {
      ...chain,
      nodes: chain.nodes.map((node) => {
        const pos = layout.get(node.id);
        return pos ? { ...node, x: pos.x, y: pos.y } : node;
      }),
    };
  });
}

export function remapLogicChainDocPath(
  rootPath: string,
  oldPath: string,
  newPath: string,
  newTitle?: string,
): void {
  const normOld = normalizeLogicDocPath(oldPath);
  const normNew = normalizeLogicDocPath(newPath);
  if (!normOld || !normNew) return;
  commitVault(rootPath, (prev) => {
    let touched = false;
    const chains = prev.chains.map((chain) => {
      let chainTouched = false;
      const nodes = chain.nodes.map((node) => {
        if (node.kind === 'doc' && node.docPath === normOld) {
          chainTouched = true;
          touched = true;
          return {
            ...node,
            docPath: normNew,
            title: newTitle?.trim() || node.title,
            updatedAt: Date.now(),
          };
        }
        return node;
      });
      return chainTouched ? { ...chain, nodes, updatedAt: Date.now() } : chain;
    });
    return touched ? { ...prev, chains } : prev;
  });
}
