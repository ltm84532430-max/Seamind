import {
  collectKnowledgeBlockAnchors,
  hideKnowledgeBlockMarkers,
} from '../knowledge/knowledge-block-anchors';
import { inlineGraphFence } from '../knowledge/inline-graph-config';

interface PreviewToken {
  type: string;
  content: string;
  info: string;
  map: [number, number] | null;
  hidden: boolean;
  attrSet(name: string, value: string): void;
}

interface PreviewInlineState {
  src: string;
  pos: number;
  posMax: number;
  pending: string;
  env?: { seamindPreview?: boolean };
}

const blockRangeAttribute = 'data-seamind-source-lines';
export const previewSourceBlockSelector = '[' + blockRangeAttribute + ']';
const footnoteAwareRenderers = new WeakSet<object>();
const structuredBlockTypes = new Set([
  'blockquote_open',
  'bullet_list_open',
  'ordered_list_open',
  'table_open',
]);
const anchorBlockTypes = new Set([
  ...structuredBlockTypes,
  'paragraph_open',
  'heading_open',
  'list_item_open',
]);
const literalBlockTypes = new Set(['code_block', 'fence', 'html_block']);

function consumeFootnoteMarker(
  state: PreviewInlineState,
  silent: boolean,
): boolean {
  if (!state.env?.seamindPreview || !state.src.startsWith('[^', state.pos))
    return false;
  const marker = /^\[\^[^\s\]\\]+\](?!:)/.exec(
    state.src.slice(state.pos, state.posMax),
  )?.[0];
  if (!marker) return false;
  if (!silent) state.pending += marker;
  state.pos += marker.length;
  return true;
}

export function renderMappedMarkdown(
  renderer: unknown,
  source: string,
): string {
  const md = renderer as {
    parse(markdown: string, env: object): PreviewToken[];
    renderer: {
      render(tokens: PreviewToken[], options: object, env: object): string;
      rules?: Record<string, (tokens: PreviewToken[], index: number) => string>;
    };
    options: object;
    inline?: {
      ruler: {
        before(
          name: string,
          rule: string,
          consume: typeof consumeFootnoteMarker,
        ): void;
      };
    };
  };
  if (md.inline && !footnoteAwareRenderers.has(md)) {
    // Keep Markdown footnote markers intact until the preview links them to their definitions.
    md.inline.ruler.before(
      'link',
      'seamind_footnote_marker',
      consumeFootnoteMarker,
    );
    footnoteAwareRenderers.add(md);
  }
  const env = { seamindPreview: true };
  if (md.renderer.rules) {
    md.renderer.rules.knowledge_graph_block = (tokens, index) => {
      const token = tokens[index];
      const lines = token.map?.join(':') ?? '';
      return `<div class="seamind-inline-graph-host" data-graph-config="${encodeURIComponent(token.content)}" data-seamind-source-lines="${lines}"></div>\n`;
    };
  }
  const parsed = md.parse(source, env);
  const literals = parsed.filter(
    (token) => token.map && literalBlockTypes.has(token.type),
  );
  const anchors = collectKnowledgeBlockAnchors(source).filter(
    (anchor) =>
      !literals.some(
        ({ map }) =>
          map && map[0] <= anchor.markerLine && anchor.markerLine < map[1],
      ),
  );
  const tokens = anchors.length
    ? md.parse(hideKnowledgeBlockMarkers(source, anchors), env)
    : parsed;
  for (const token of tokens) {
    if (
      token.type === 'fence' &&
      token.info.trim().split(/\s+/, 1)[0]?.toLowerCase() ===
        inlineGraphFence &&
      md.renderer.rules
    ) {
      token.type = 'knowledge_graph_block';
    }
    if (
      token.map &&
      !token.hidden &&
      (token.type.endsWith('_open') || token.type === 'hr')
    ) {
      token.attrSet(blockRangeAttribute, token.map.join(':'));
    }
  }
  const anchorsByToken = new Map<PreviewToken, string[]>();
  const usedIds = new Set<string>();
  for (const anchor of anchors) {
    if (usedIds.has(anchor.id)) continue;
    const candidates = tokens.filter(
      (token) =>
        token.map &&
        anchorBlockTypes.has(token.type) &&
        token.map[0] <= anchor.lineIndex &&
        anchor.lineIndex < token.map[1],
    );
    const target = anchor.standalone
      ? (candidates.find((token) => structuredBlockTypes.has(token.type)) ??
        candidates.at(-1))
      : (candidates.filter((token) => !token.hidden).at(-1) ??
        candidates.at(-1));
    if (!target) continue;
    const ids = anchorsByToken.get(target) ?? [];
    ids.push(anchor.id);
    anchorsByToken.set(target, ids);
    usedIds.add(anchor.id);
  }
  for (const [token, ids] of anchorsByToken)
    token.attrSet('data-seamind-block-anchor', ids.join(' '));
  return md.renderer.render(tokens, md.options, env);
}

export function previewSourceBlockRange(
  element: Element,
): [number, number] | null {
  const value = element.getAttribute(blockRangeAttribute);
  if (!value || !/^\d+:\d+$/.test(value)) return null;
  const [start, end] = value.split(':').map(Number);
  return [start, end];
}
