import { invoke } from '@tauri-apps/api/core';
import type { MapDocument } from '../library/library';
import { findWikilinkTarget } from '../knowledge/knowledge-markdown';
import type {
  WhiteboardBacklink,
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
  ): Promise<WhiteboardSummary> {
    return invoke<WhiteboardSummary>('whiteboard_save', {
      id,
      title,
      category,
      contentJson,
      links,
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

export function parseWhiteboardDocument(
  record: WhiteboardRecord,
): WhiteboardDocument {
  try {
    const parsed = JSON.parse(
      record.contentJson,
    ) as Partial<WhiteboardDocument>;
    return {
      version: 1,
      id: record.summary.id,
      title: record.summary.title || parsed.title || '未命名白板',
      category: record.summary.category || parsed.category || '默认白板',
      viewport:
        parsed.viewport &&
        typeof parsed.viewport.x === 'number' &&
        typeof parsed.viewport.y === 'number' &&
        typeof parsed.viewport.zoom === 'number'
          ? parsed.viewport
          : { x: 0, y: 0, zoom: 1 },
      nodes: Array.isArray(parsed.nodes) ? parsed.nodes : [],
      edges: Array.isArray(parsed.edges) ? parsed.edges : [],
      strokes: Array.isArray(parsed.strokes) ? parsed.strokes : [],
      updatedAt: record.summary.updatedAt || Date.now(),
    };
  } catch {
    return {
      version: 1,
      id: record.summary.id,
      title: record.summary.title || '未命名白板',
      category: record.summary.category || '默认白板',
      viewport: { x: 0, y: 0, zoom: 1 },
      nodes: [],
      edges: [],
      strokes: [],
      updatedAt: record.summary.updatedAt || Date.now(),
    };
  }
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

  for (const node of doc.nodes) {
    const nodeTitle = node.title.trim() || '未命名节点';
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
      scanTextForWikilinks(node.markdown, node.id, nodeTitle, '正文');
    }
  }

  return out;
}
