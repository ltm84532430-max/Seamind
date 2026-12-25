import { invoke } from '@tauri-apps/api/core';
import type { MapDocument } from '../library/library';
import { findWikilinkTarget } from '../knowledge/knowledge-markdown';
import {
  isWhiteboardShape,
  validWhiteboardImage,
} from './whiteboard-primitives';
import { walkWhiteboardNodes } from './whiteboard-hierarchy';
import type {
  WhiteboardBacklink,
  WhiteboardCanvas,
  WhiteboardDocument,
  WhiteboardLinkInput,
  WhiteboardRecord,
  WhiteboardSummary,
} from './whiteboard-types';

export const whiteboardApi = {
  list(): Promise<WhiteboardSummary[]> {
    return invoke<WhiteboardSummary[]>('whiteboard_list');
  },

  create(title: string, category?: string): Promise<WhiteboardRecord> {
    return invoke<WhiteboardRecord>('whiteboard_create', { title, category });
  },

  load(id: string): Promise<WhiteboardRecord> {
    return invoke<WhiteboardRecord>('whiteboard_load', { id });
  },

  save(
    id: string,
    title: string,
    category: string,
    contentJson: string,
    links: WhiteboardLinkInput[],
    expectedUpdatedAt?: number,
  ): Promise<WhiteboardSummary> {
    return invoke<WhiteboardSummary>('whiteboard_save', {
      id,
      title,
      category,
      contentJson,
      links,
      expectedUpdatedAt,
    });
  },

  rename(
    id: string,
    title: string,
    category?: string,
  ): Promise<WhiteboardSummary> {
    return invoke<WhiteboardSummary>('whiteboard_rename', {
      id,
      title,
      category,
    });
  },

  delete(id: string): Promise<void> {
    return invoke<void>('whiteboard_delete', { id });
  },

  queryBacklinks(
    targetKind: string | null,
    targetRefs: string[],
  ): Promise<WhiteboardBacklink[]> {
    return invoke<WhiteboardBacklink[]>('whiteboard_query_backlinks', {
      targetKind,
      targetRefs,
    });
  },
};

function parseWhiteboardCanvas(
  parsed: Partial<WhiteboardCanvas>,
  hierarchical: boolean,
  allIds: Set<string>,
): WhiteboardCanvas {
  if (
    !parsed ||
    !Array.isArray(parsed.nodes) ||
    !Array.isArray(parsed.edges) ||
    (parsed.strokes !== undefined && !Array.isArray(parsed.strokes))
  ) {
    throw new Error('Invalid whiteboard structure');
  }
  const ids = new Set<string>();
  const validRef = (ref: unknown) => {
    if (!ref || typeof ref !== 'object') return false;
    const value = ref as Record<string, unknown>;
    return (
      ['doc', 'mindmap', 'ebook', 'paper', 'video'].includes(
        String(value.kind),
      ) &&
      typeof value.targetRef === 'string' &&
      typeof value.label === 'string'
    );
  };
  for (const node of parsed.nodes) {
    if (
      !node ||
      typeof node.id !== 'string' ||
      !node.id ||
      allIds.has(node.id) ||
      ![
        'note',
        'field',
        'memo',
        'ref',
        'group',
        'shape',
        'text',
        'image',
        'web',
      ].includes(node.type) ||
      ![node.x, node.y, node.width, node.height].every(Number.isFinite) ||
      node.width <= 0 ||
      node.height <= 0 ||
      typeof node.title !== 'string'
    ) {
      throw new Error('Invalid whiteboard node');
    }
    ids.add(node.id);
    allIds.add(node.id);
    if (
      (node.markdown !== undefined && typeof node.markdown !== 'string') ||
      (node.autoSize !== undefined && typeof node.autoSize !== 'boolean') ||
      (node.collapsed !== undefined && typeof node.collapsed !== 'boolean') ||
      (node.locked !== undefined && typeof node.locked !== 'boolean') ||
      (node.reverseLine !== undefined &&
        typeof node.reverseLine !== 'boolean') ||
      (node.type === 'shape' && !isWhiteboardShape(node.shape)) ||
      (node.type === 'image' && !validWhiteboardImage(node.imageData)) ||
      (node.url !== undefined && typeof node.url !== 'string') ||
      (node.scale !== undefined &&
        (!Number.isFinite(node.scale) || node.scale <= 0)) ||
      (node.fields !== undefined &&
        (!Array.isArray(node.fields) ||
          !node.fields.every(
            (field) =>
              field &&
              typeof field.id === 'string' &&
              typeof field.key === 'string' &&
              typeof field.value === 'string',
          ))) ||
      (node.links !== undefined &&
        (!Array.isArray(node.links) || !node.links.every(validRef))) ||
      (node.entityRef !== undefined && !validRef(node.entityRef))
    ) {
      throw new Error('Invalid whiteboard node content');
    }
  }
  const frameIds = new Set(
    parsed.nodes.filter((node) => node.type === 'group').map((node) => node.id),
  );
  for (const node of parsed.nodes) {
    if (
      node.memberIds !== undefined &&
      (node.type !== 'group' ||
        !Array.isArray(node.memberIds) ||
        !node.memberIds.every((id) => ids.has(id) && !frameIds.has(id)))
    ) {
      throw new Error('Invalid whiteboard frame membership');
    }
  }
  const edgeIds = new Set<string>();
  for (const edge of parsed.edges) {
    if (
      !edge ||
      typeof edge.id !== 'string' ||
      !ids.has(edge.fromNode) ||
      !ids.has(edge.toNode) ||
      edgeIds.has(edge.id) ||
      typeof edge.label !== 'string' ||
      (edge.mindmap !== undefined && typeof edge.mindmap !== 'boolean') ||
      (edge.bends !== undefined &&
        (!Array.isArray(edge.bends) ||
          !edge.bends.every(
            (point) =>
              point && Number.isFinite(point.x) && Number.isFinite(point.y),
          ))) ||
      !['top', 'right', 'bottom', 'left'].includes(edge.fromSide) ||
      !['top', 'right', 'bottom', 'left'].includes(edge.toSide) ||
      !['curved', 'orthogonal', 'straight'].includes(edge.style)
    ) {
      throw new Error('Invalid whiteboard edge');
    }
    edgeIds.add(edge.id);
  }
  for (const stroke of parsed.strokes ?? []) {
    if (
      !stroke ||
      !Array.isArray(stroke.points) ||
      !Number.isFinite(stroke.width) ||
      stroke.width <= 0 ||
      typeof stroke.id !== 'string' ||
      typeof stroke.color !== 'string' ||
      !Number.isFinite(stroke.opacity) ||
      !stroke.points.every(
        (point) =>
          point && Number.isFinite(point.x) && Number.isFinite(point.y),
      )
    ) {
      throw new Error('Invalid whiteboard stroke');
    }
  }
  const nodes = parsed.nodes.map((node) => {
    const child = node.childCanvas;
    if (child === undefined) return node;
    if (!hierarchical || !child || typeof child !== 'object') {
      throw new Error('Invalid whiteboard child canvas');
    }
    const scene = parseWhiteboardCanvas(child, hierarchical, allIds);
    if (
      child.entryNodeId !== undefined &&
      !scene.nodes.some(
        (entry) => entry.id === child.entryNodeId && !entry.childCanvas,
      )
    ) {
      throw new Error('Invalid whiteboard canvas entry');
    }
    return {
      ...node,
      childCanvas: { ...scene, entryNodeId: child.entryNodeId },
    };
  });
  const validPattern =
    parsed.paperPattern === 'dots' ||
    parsed.paperPattern === 'ruled' ||
    parsed.paperPattern === 'grid' ||
    parsed.paperPattern === 'blank'
      ? parsed.paperPattern
      : undefined;
  return {
    viewport:
      parsed.viewport &&
      Number.isFinite(parsed.viewport.x) &&
      Number.isFinite(parsed.viewport.y) &&
      Number.isFinite(parsed.viewport.zoom) &&
      parsed.viewport.zoom > 0
        ? {
            ...parsed.viewport,
            zoom: Math.min(2.5, Math.max(0.25, parsed.viewport.zoom)),
          }
        : { x: 0, y: 0, zoom: 1 },
    ...(validPattern ? { paperPattern: validPattern } : {}),
    nodes,
    edges: parsed.edges,
    strokes: parsed.strokes ?? [],
  };
}

export function parseWhiteboardDocument(
  record: WhiteboardRecord,
): WhiteboardDocument {
  try {
    const parsed = JSON.parse(
      record.contentJson,
    ) as Partial<WhiteboardDocument>;
    if (!parsed || ![undefined, 1, 2].includes(parsed.version))
      throw new Error('Unsupported whiteboard version');
    return {
      ...parseWhiteboardCanvas(parsed, parsed.version === 2, new Set()),
      version: parsed.version ?? 1,
      id: record.summary.id,
      title: record.summary.title || parsed.title || '未命名白板',
      category: record.summary.category || parsed.category || '默认白板',
      updatedAt: record.summary.updatedAt || Date.now(),
    };
  } catch {
    throw new Error('白板文件格式异常，已保留原文件，请检查文件或从备份恢复。');
  }
}

export function parseWhiteboardBackup(contentJson: string): WhiteboardDocument {
  const scene = JSON.parse(contentJson) as Partial<WhiteboardDocument> | null;
  if (
    !scene ||
    (scene.version !== 1 && scene.version !== 2) ||
    typeof scene.id !== 'string' ||
    !scene.id ||
    typeof scene.title !== 'string' ||
    typeof scene.category !== 'string' ||
    typeof scene.updatedAt !== 'number' ||
    !Number.isFinite(scene.updatedAt)
  ) {
    throw new Error('白板备份的版本或基本信息无效。');
  }
  return parseWhiteboardDocument({
    contentJson,
    summary: {
      id: scene.id,
      title: scene.title,
      category: scene.category,
      filePath: '',
      nodeCount: 0,
      edgeCount: 0,
      strokeCount: 0,
      createdAt: scene.updatedAt,
      updatedAt: scene.updatedAt,
    },
  });
}

const WIKILINK_RE = /\[\[([^\]\n|]+?)(?:\|([^\]\n]+?))?\]\]/g;

/**
 * Extracts all outgoing entity links (`ref-card`, attached card links, and inline `[[...]]`
 * wikilinks inside structured field values & markdown notes) for SQLite reverse backlink indexing.
 */
export function extractWhiteboardLinks(
  doc: WhiteboardDocument,
  documents: readonly MapDocument[] = [],
): WhiteboardLinkInput[] {
  const out: WhiteboardLinkInput[] = [];
  const seen = new Set<string>();

  const pushLink = (item: WhiteboardLinkInput) => {
    const targetRef = item.targetRef.trim();
    if (!targetRef) return;
    const dedupe = `${item.nodeId}|${item.fieldKey}|${item.targetKind}|${targetRef.toLowerCase()}`;
    if (seen.has(dedupe)) return;
    seen.add(dedupe);
    out.push({
      ...item,
      targetRef,
      snippet: item.snippet.slice(0, 140),
    });
  };

  const scanTextForWikilinks = (
    text: string,
    nodeId: string,
    nodeTitle: string,
    fieldKey: string,
  ) => {
    if (!text.includes('[[')) return;
    WIKILINK_RE.lastIndex = 0;
    let match = WIKILINK_RE.exec(text);
    while (match) {
      const rawTarget = match[1].trim();
      if (rawTarget.startsWith('video:')) {
        const videoPart = rawTarget.slice('video:'.length).split('#')[0].trim();
        if (videoPart) {
          pushLink({
            nodeId,
            nodeTitle,
            fieldKey,
            targetKind: 'video',
            targetRef: videoPart,
            snippet: text.trim(),
          });
        }
      } else if (rawTarget.startsWith('ebook:')) {
        const bookPart = rawTarget.slice('ebook:'.length).trim();
        if (bookPart) {
          pushLink({
            nodeId,
            nodeTitle,
            fieldKey,
            targetKind: 'ebook',
            targetRef: bookPart,
            snippet: text.trim(),
          });
        }
      } else if (rawTarget.startsWith('paper:')) {
        const paperPart = rawTarget.slice('paper:'.length).trim();
        if (paperPart) {
          pushLink({
            nodeId,
            nodeTitle,
            fieldKey,
            targetKind: 'paper',
            targetRef: paperPart,
            snippet: text.trim(),
          });
        }
      } else {
        const resolved = findWikilinkTarget(rawTarget, documents);
        const kind = resolved?.kind === 'mindmap' ? 'mindmap' : 'doc';
        const ref = resolved?.relativePath ?? rawTarget.split('#')[0].trim();
        pushLink({
          nodeId,
          nodeTitle,
          fieldKey,
          targetKind: kind,
          targetRef: ref,
          snippet: text.trim(),
        });
        // Also index by title when resolved so backlink lookup matches both path and title
        if (resolved && resolved.title.trim()) {
          pushLink({
            nodeId,
            nodeTitle,
            fieldKey,
            targetKind: kind,
            targetRef: resolved.title.trim(),
            snippet: text.trim(),
          });
        }
      }
      match = WIKILINK_RE.exec(text);
    }
  };

  for (const { node } of walkWhiteboardNodes(doc)) {
    const nodeTitle =
      node.title.trim() || (node.type === 'memo' ? '备注卡片' : '未命名节点');
    if (node.entityRef) {
      pushLink({
        nodeId: node.id,
        nodeTitle,
        fieldKey: '引用卡片',
        targetKind: node.entityRef.kind,
        targetRef: node.entityRef.targetRef,
        snippet: node.entityRef.label,
      });
      if (node.entityRef.label && node.entityRef.kind === 'doc') {
        pushLink({
          nodeId: node.id,
          nodeTitle,
          fieldKey: '引用卡片',
          targetKind: 'doc',
          targetRef: node.entityRef.label,
          snippet: node.entityRef.label,
        });
      }
    }
    if (node.links) {
      for (const link of node.links) {
        pushLink({
          nodeId: node.id,
          nodeTitle,
          fieldKey: '关联反链',
          targetKind: link.kind,
          targetRef: link.targetRef,
          snippet: link.label,
        });
      }
    }
    if (node.title) {
      scanTextForWikilinks(node.title, node.id, nodeTitle, '节点');
    }
    if (node.fields) {
      for (const field of node.fields) {
        scanTextForWikilinks(
          field.value,
          node.id,
          nodeTitle,
          field.key.trim() || '字段',
        );
      }
    }
    if (node.markdown) {
      scanTextForWikilinks(
        node.markdown,
        node.id,
        nodeTitle,
        node.type === 'memo' ? '备注' : '正文',
      );
    }
  }

  return out;
}
