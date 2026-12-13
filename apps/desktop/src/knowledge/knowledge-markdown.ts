import type { MapDocument } from '../library/library';
import { readCodeBlockMeta } from './code-block-meta';
import { enhanceDocumentVideos } from './document-video';

export interface KnowledgeNoteTemplate {
  id: string;
  label: string;
  description: string;
  titlePrefix: string;
  tags: string[];
  source: string;
}

export const KNOWLEDGE_NOTE_TEMPLATES: readonly KnowledgeNoteTemplate[] = [
  {
    id: 'blank',
    label: '空白笔记',
    description: '干净标题起笔，适合随手记录',
    titlePrefix: '未命名笔记',
    tags: [],
    source: '# 未命名笔记\n\n',
  },
  {
    id: 'concept',
    label: '概念与公式推导',
    description: '含核心定义、KaTeX 推导与关联双链',
    titlePrefix: '概念笔记',
    tags: ['笔记'],
    source: [
      '# 概念名称',
      '',
      '> [!NOTE]',
      '> 一句话概括核心直觉与适用边界。',
      '',
      '## 核心定义',
      '',
      '设输入空间为 $X$，映射关系满足：',
      '',
      '$$',
      'f(x) = \\sum_{i=1}^{n} w_i \\phi_i(x)',
      '$$',
      '',
      '## 关键性质与推导',
      '',
      '1. **性质一**：说明推导前提与结论',
      '2. **性质二**：边界条件与复杂度分析',
      '',
      '## 关联笔记',
      '',
      '- 前置概念：[[在这里输入关联笔记]]',
      '',
    ].join('\n'),
  },
  {
    id: 'reading',
    label: '文献与读书札记',
    description: '核心论点、原文摘录与个人批注结构',
    titlePrefix: '阅读札记',
    tags: ['阅读'],
    source: [
      '# 阅读札记',
      '',
      '## 核心问题与结论',
      '',
      '- **作者试图解决什么问题**：',
      '- **最关键的三个论点**：',
      '',
      '## 关键摘录',
      '',
      '> 记录关键段落或核心数据结论。',
      '',
      '## 思考与启发',
      '',
      '- 可迁移到当前项目的思路：',
      '- 待进一步求证的问题：',
      '',
    ].join('\n'),
  },
  {
    id: 'review',
    label: '项目复盘与待办',
    description: '背景目标、方案对比与行动清单',
    titlePrefix: '项目记录',
    tags: ['复盘'],
    source: [
      '# 项目记录',
      '',
      '## 背景与目标',
      '',
      '简述当前阶段要达成的明确结果。',
      '',
      '## 方案决策',
      '',
      '| 维度 | 方案 A | 方案 B |',
      '| :--- | :--- | :--- |',
      '| 优势 | 实现简洁 | 扩展性强 |',
      '| 代价 | 需后续演进 | 前期投入较高 |',
      '',
      '## 行动项',
      '',
      '- [ ] 完成核心模块验证',
      '- [ ] 补充边界用例与文档归档',
      '',
    ].join('\n'),
  },
];

const CALLOUT_LABELS: Record<string, { label: string; kind: string }> = {
  NOTE: { label: '说明', kind: 'note' },
  TIP: { label: '技巧', kind: 'tip' },
  IMPORTANT: { label: '重要', kind: 'important' },
  WARNING: { label: '注意', kind: 'warning' },
  CAUTION: { label: '警示', kind: 'caution' },
};

function normalizeLookupKey(raw: string): string {
  return raw
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/\.md$/i, '')
    .toLowerCase();
}

export function parseWikilinkTarget(raw: string): {
  noteTarget: string;
  headingTarget: string | null;
} {
  const trimmed = raw.trim();
  const hashIdx = trimmed.indexOf('#');
  if (hashIdx < 0) {
    return { noteTarget: trimmed, headingTarget: null };
  }
  const noteTarget = trimmed.slice(0, hashIdx).trim();
  const headingTarget = trimmed.slice(hashIdx + 1).trim() || null;
  return { noteTarget, headingTarget };
}

/**
 * Resolves a `[[target]]` or `[[target#heading]]` reference against library documents by title or relative path stem.
 */
export function findWikilinkTarget(
  target: string,
  documents: readonly MapDocument[],
): MapDocument | undefined {
  const { noteTarget } = parseWikilinkTarget(target);
  const clean = normalizeLookupKey(noteTarget);
  if (!clean) return undefined;

  if (/[/\\]/.test(noteTarget) || /\.md$/i.test(noteTarget)) {
    const exactPath = documents.find(
      (doc) => normalizeLookupKey(doc.relativePath) === clean,
    );
    if (exactPath || /[/\\]/.test(noteTarget)) return exactPath;
  }

  const titles = documents.filter(
    (doc) => doc.title.trim().toLowerCase() === clean,
  );
  const noteTitles = titles.filter((doc) => doc.kind === 'doc');
  if (noteTitles.length > 0)
    return noteTitles.length === 1 ? noteTitles[0] : undefined;
  if (titles.length > 0) return titles.length === 1 ? titles[0] : undefined;
  const stems = documents.filter((doc) => {
    const normalizedPath = normalizeLookupKey(doc.relativePath);
    const stem = normalizedPath.split('/').pop() ?? '';
    return normalizedPath === clean || stem === clean;
  });
  return stems.length === 1 ? stems[0] : undefined;
}

export interface OutgoingKnowledgeLink {
  rawTarget: string;
  noteTarget: string;
  headingTarget: string | null;
  displayLabel: string;
  isEmbed: boolean;
  lineIndex: number;
  context?: string;
  occurrence?: number;
  resolved: MapDocument | null;
}

export interface UnlinkedKnowledgeMention {
  document: MapDocument;
  lineIndex: number;
  lineText: string;
}

export interface RelatedKnowledgeNote {
  document: MapDocument;
  reason: string;
  sharedTags: string[];
}

export function collectKnowledgeWikilinks(
  source: string,
): Omit<OutgoingKnowledgeLink, 'resolved'>[] {
  const links: Omit<OutgoingKnowledgeLink, 'resolved'>[] = [];
  const lines = source.split(/\r?\n/);
  const frontmatterEnd =
    lines[0]?.trim() === '---'
      ? lines.findIndex(
          (line, index) => index > 0 && /^(---|\.\.\.)$/.test(line.trim()),
        )
      : -1;
  let fence: string | null = null;
  let inComment = false;
  const wikiRegex = /(!?)\[\[([^\]\n|\uffff]+?)(?:\|([^\]\n\uffff]+?))?\]\]/g;

  for (let lineIdx = frontmatterEnd + 1; lineIdx < lines.length; lineIdx += 1) {
    const line = lines[lineIdx];
    const context = line.trim();
    const occurrences = new Map<string, number>();
    const nextOccurrence = (target: string) => {
      const index = occurrences.get(target) ?? 0;
      occurrences.set(target, index + 1);
      return index;
    };
    const codeFence = inComment ? null : /^\s*(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (codeFence && codeFence[1].startsWith(fence) && !codeFence[2].trim())
        fence = null;
      continue;
    }
    if (codeFence) {
      for (const rawTarget of readCodeBlockMeta(codeFence[2]).links) {
        const { noteTarget, headingTarget } = parseWikilinkTarget(rawTarget);
        if (!noteTarget) continue;
        links.push({
          rawTarget,
          noteTarget,
          headingTarget,
          displayLabel: headingTarget
            ? `${noteTarget} § ${headingTarget}`
            : noteTarget,
          isEmbed: false,
          lineIndex: lineIdx,
          context,
          occurrence: nextOccurrence(rawTarget),
        });
      }
      fence = codeFence[1];
      continue;
    }
    let visible = line;
    if (inComment) {
      const end = visible.indexOf('-->');
      if (end < 0) continue;
      visible = visible.slice(end + 3);
      inComment = false;
    }
    wikiRegex.lastIndex = 0;
    const inline = visible
      .replace(/(\x60+).*?\1/g, '\uffff')
      .replace(/<!--.*?(?:-->|$)/g, (comment) => {
        inComment = !comment.endsWith('-->');
        return '\uffff';
      });
    let match = wikiRegex.exec(inline);
    while (match) {
      const isEmbed = match[1] === '!';
      const rawTarget = match[2].trim();
      const alias = match[3]?.trim();
      const { noteTarget, headingTarget } = parseWikilinkTarget(rawTarget);
      if (noteTarget) {
        links.push({
          rawTarget,
          noteTarget,
          headingTarget,
          displayLabel:
            alias ||
            (headingTarget ? `${noteTarget} § ${headingTarget}` : noteTarget),
          isEmbed,
          lineIndex: lineIdx,
          context,
          occurrence: nextOccurrence(rawTarget),
        });
      }
      match = wikiRegex.exec(inline);
    }
  }
  return links;
}

export function computeDocumentKnowledgeLinks(args: {
  currentPath: string;
  currentTitle: string;
  source: string;
  tags: readonly string[];
  category: string;
  documents: readonly MapDocument[];
}): {
  outgoingLinks: OutgoingKnowledgeLink[];
  unlinkedMentions: UnlinkedKnowledgeMention[];
  relatedNotes: RelatedKnowledgeNote[];
} {
  const { currentPath, currentTitle, source, tags, category, documents } = args;
  const linkedDocPaths = new Set<string>([currentPath]);
  const outgoingLinks = collectKnowledgeWikilinks(source).map((link) => {
    const resolved = findWikilinkTarget(link.rawTarget, documents) ?? null;
    if (resolved) linkedDocPaths.add(resolved.relativePath);
    return { ...link, resolved };
  });
  const lines = source.split(/\r?\n/);

  const candidateDocs = documents.filter(
    (doc) =>
      doc.kind === 'doc' &&
      doc.relativePath !== currentPath &&
      doc.title.trim().toLowerCase() !== currentTitle.trim().toLowerCase(),
  );

  const unlinkedMentions: UnlinkedKnowledgeMention[] = [];
  const mentionedPaths = new Set<string>();
  const eligibleCandidates = candidateDocs.filter(
    (doc) =>
      !linkedDocPaths.has(doc.relativePath) && doc.title.trim().length >= 3,
  );

  if (eligibleCandidates.length > 0 && lines.length <= 2500) {
    let fence = false;
    for (let lineIdx = 0; lineIdx < lines.length; lineIdx += 1) {
      const line = lines[lineIdx];
      if (/^\s*(`{3,}|~{3,})/.test(line)) {
        fence = !fence;
        continue;
      }
      if (fence || !line.trim() || /^\s*#/.test(line)) continue;
      const strippedLine = line.replace(/!?\[\[[^\]]*\]\]/g, ' ');
      const lowerLine = strippedLine.toLowerCase();
      for (const candidate of eligibleCandidates) {
        if (mentionedPaths.has(candidate.relativePath)) continue;
        const needle = candidate.title.trim().toLowerCase();
        if (needle.length >= 3 && lowerLine.includes(needle)) {
          mentionedPaths.add(candidate.relativePath);
          unlinkedMentions.push({
            document: candidate,
            lineIndex: lineIdx,
            lineText: line.trim().slice(0, 80),
          });
          if (unlinkedMentions.length >= 8) break;
        }
      }
      if (unlinkedMentions.length >= 8) break;
    }
  }

  const currentTagSet = new Set(tags.map((t) => t.trim().toLowerCase()));
  const relatedNotes: RelatedKnowledgeNote[] = [];
  for (const doc of candidateDocs) {
    const sharedTags = (doc.tags ?? []).filter((t) =>
      currentTagSet.has(t.trim().toLowerCase()),
    );
    const sameCategory =
      Boolean(category.trim()) && doc.category.trim() === category.trim();
    if (sharedTags.length === 0 && !sameCategory) continue;
    const reason =
      sharedTags.length > 0
        ? `共同标签 #${sharedTags.slice(0, 2).join(' #')}`
        : `同分类 · ${category}`;
    relatedNotes.push({ document: doc, reason, sharedTags });
  }
  relatedNotes.sort(
    (a, b) =>
      b.sharedTags.length - a.sharedTags.length ||
      b.document.updatedAt - a.document.updatedAt,
  );

  return {
    outgoingLinks,
    unlinkedMentions,
    relatedNotes: relatedNotes.slice(0, 12),
  };
}

function upgradeCallouts(root: HTMLElement, doc: Document): void {
  const blockquotes = Array.from(root.querySelectorAll('blockquote'));
  for (const blockquote of blockquotes) {
    if (blockquote.parentElement?.closest('pre, code')) continue;
    const firstParagraph = blockquote.firstElementChild;
    if (!firstParagraph || firstParagraph.tagName.toLowerCase() !== 'p') {
      continue;
    }
    const rawHtml = firstParagraph.innerHTML;
    const match = rawHtml.match(
      /^\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:[ \t]*([^\n<]*))?(?:\r?\n|<br\s*\/?>)?/i,
    );
    if (!match) continue;

    const rawType = match[1].toUpperCase();
    const meta = CALLOUT_LABELS[rawType] ?? CALLOUT_LABELS.NOTE;
    const customTitle = (match[2] ?? '').trim();
    const remainderHtml = rawHtml.slice(match[0].length).trim();

    const wrapper = doc.createElement('div');
    wrapper.className = `seamind-callout is-${meta.kind}`;
    wrapper.setAttribute('data-callout', meta.kind);

    const header = doc.createElement('div');
    header.className = 'seamind-callout-header';
    const badge = doc.createElement('span');
    badge.className = 'seamind-callout-badge';
    badge.textContent = rawType;
    const title = doc.createElement('strong');
    title.className = 'seamind-callout-title';
    title.textContent = customTitle || meta.label;
    header.append(badge, title);
    wrapper.appendChild(header);

    const body = doc.createElement('div');
    body.className = 'seamind-callout-body';
    if (remainderHtml) {
      firstParagraph.innerHTML = remainderHtml;
    } else {
      firstParagraph.remove();
    }
    while (blockquote.firstChild) {
      body.appendChild(blockquote.firstChild);
    }
    if (body.childNodes.length > 0) {
      wrapper.appendChild(body);
    }
    blockquote.replaceWith(wrapper);
  }
}

const TOKEN_PATTERN =
  /(!?)\[\[([^\]\n|]+?)(?:\|([^\]\n]+?))?\]\]|(^|[\s(（])#([\w\u4e00-\u9fa5][\w\u4e00-\u9fa5\-_/]{0,38})/g;

function enhanceTextNodes(
  root: HTMLElement,
  doc: Document,
  documents: readonly MapDocument[],
): void {
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const textNodes: Text[] = [];
  let current = walker.nextNode();
  while (current) {
    const parent = current.parentElement;
    if (
      parent &&
      !parent.closest(
        'pre, code, a, button, script, style, svg, .katex, .seamind-callout-header, .seamind-footnotes',
      )
    ) {
      textNodes.push(current as Text);
    }
    current = walker.nextNode();
  }

  for (const textNode of textNodes) {
    const value = textNode.nodeValue ?? '';
    if (!value.includes('[[') && !value.includes('#')) continue;

    const insideHeading = Boolean(
      textNode.parentElement?.closest('h1, h2, h3, h4, h5, h6'),
    );
    TOKEN_PATTERN.lastIndex = 0;
    let lastIndex = 0;
    let changed = false;
    const fragment = doc.createDocumentFragment();
    let match = TOKEN_PATTERN.exec(value);

    while (match) {
      const [fullMatch, embedBang, wikiTarget, wikiAlias, tagLead, tagName] =
        match;
      const matchStart = match.index;

      if (wikiTarget !== undefined) {
        if (matchStart > lastIndex) {
          fragment.appendChild(
            doc.createTextNode(value.slice(lastIndex, matchStart)),
          );
        }
        const cleanTarget = wikiTarget.trim();
        const { noteTarget, headingTarget } = parseWikilinkTarget(cleanTarget);
        const resolved = findWikilinkTarget(cleanTarget, documents);
        const readableNoteLabel =
          resolved?.title ||
          noteTarget
            .replaceAll('\\', '/')
            .split('/')
            .pop()
            ?.replace(/\.md$/i, '') ||
          cleanTarget;
        const defaultLabel = headingTarget
          ? `${readableNoteLabel} › ${headingTarget}`
          : readableNoteLabel;
        const displayLabel = (wikiAlias ?? defaultLabel).trim();
        const isEmbed = embedBang === '!';

        if (isEmbed) {
          const card = doc.createElement('span');
          card.className = `seamind-transclusion-card${resolved ? '' : ' is-missing'}`;
          const badge = doc.createElement('span');
          badge.className = 'seamind-transclusion-badge';
          badge.textContent = 'EMBED';
          const link = doc.createElement('a');
          link.href = '#seamind-wikilink';
          link.className = `seamind-wikilink is-embed${resolved ? '' : ' is-missing'}`;
          link.setAttribute('data-wikilink', cleanTarget);
          if (headingTarget) {
            link.setAttribute('data-wikilink-heading', headingTarget);
          }
          link.title = resolved
            ? `嵌入笔记：${resolved.title}${headingTarget ? ` › ${headingTarget}` : ''} (${resolved.relativePath})`
            : `未创建「${readableNoteLabel}」· 点击直接创建并打开`;
          link.textContent = displayLabel;
          card.append(badge, link);
          if (resolved?.category) {
            const meta = doc.createElement('span');
            meta.className = 'seamind-transclusion-meta';
            meta.textContent = resolved.category;
            card.appendChild(meta);
          }
          fragment.appendChild(card);
        } else {
          const link = doc.createElement('a');
          link.href = '#seamind-wikilink';
          link.className = `seamind-wikilink${resolved ? '' : ' is-missing'}`;
          link.setAttribute('data-wikilink', cleanTarget);
          if (headingTarget) {
            link.setAttribute('data-wikilink-heading', headingTarget);
          }
          link.title = resolved
            ? `${resolved.title}${headingTarget ? ` › ${headingTarget}` : ''} · ${resolved.relativePath}`
            : `未创建「${readableNoteLabel}」· 点击直接创建并打开`;
          link.textContent = displayLabel;
          fragment.appendChild(link);
        }

        lastIndex = matchStart + fullMatch.length;
        changed = true;
      } else if (tagName !== undefined && !insideHeading) {
        const prefixLen = (tagLead ?? '').length;
        const hashStart = matchStart + prefixLen;
        if (hashStart > lastIndex) {
          fragment.appendChild(
            doc.createTextNode(value.slice(lastIndex, hashStart)),
          );
        }
        const pill = doc.createElement('span');
        pill.className = 'seamind-inline-tag';
        pill.textContent = `#${tagName}`;
        fragment.appendChild(pill);

        lastIndex = matchStart + fullMatch.length;
        changed = true;
      }

      match = TOKEN_PATTERN.exec(value);
    }

    if (changed) {
      if (lastIndex < value.length) {
        fragment.appendChild(doc.createTextNode(value.slice(lastIndex)));
      }
      textNode.replaceWith(fragment);
    }
  }
}

const YOUTUBE_HREF_PATTERN =
  /^https?:\/\/(?:www\.|m\.)?(?:youtube\.com|youtu\.be|youtube-nocookie\.com)\//i;
const TIMESTAMP_LABEL_PATTERN = /^(?:▶\s*)?(\d{1,2}):(\d{2})(?::(\d{2}))?$/;

function formatNormalizedTimestampLabel(
  first: string,
  second: string,
  third?: string,
): string {
  if (third !== undefined) {
    return `${first.padStart(2, '0')}:${second.padStart(2, '0')}:${third.padStart(2, '0')}`;
  }
  return `${first.padStart(2, '0')}:${second.padStart(2, '0')}`;
}

function isLeadingTimestampAnchor(
  container: HTMLElement,
  anchor: HTMLAnchorElement,
): boolean {
  const childNodes = Array.from(container.childNodes);
  const anchorIndex = childNodes.indexOf(anchor);
  if (anchorIndex < 0) return false;
  const onlyWhitespaceBefore = childNodes
    .slice(0, anchorIndex)
    .every(
      (node) =>
        node.nodeType === Node.TEXT_NODE && !(node.textContent ?? '').trim(),
    );
  if (!onlyWhitespaceBefore) return false;

  const trailingNodes = childNodes.slice(anchorIndex + 1);
  return trailingNodes.some(
    (node) =>
      node.nodeType !== Node.TEXT_NODE ||
      Boolean((node.textContent ?? '').trim()),
  );
}

function wrapLeadingTimestampRow(
  container: HTMLElement,
  anchor: HTMLAnchorElement,
  doc: Document,
): void {
  const childNodes = Array.from(container.childNodes);
  const anchorIndex = childNodes.indexOf(anchor);
  if (anchorIndex < 0) return;

  for (let i = 0; i < anchorIndex; i += 1) {
    childNodes[i].remove();
  }

  const trailingNodes = childNodes.slice(anchorIndex + 1);
  if (trailingNodes.length === 0) return;

  const firstTrailing = trailingNodes[0];
  if (firstTrailing.nodeType === Node.TEXT_NODE) {
    firstTrailing.nodeValue = (firstTrailing.nodeValue ?? '').replace(
      /^\s+/,
      '',
    );
  }

  const bodySpan = doc.createElement('span');
  bodySpan.className = 'seamind-transcript-body';

  const brIndex = trailingNodes.findIndex(
    (node) =>
      node.nodeType === Node.ELEMENT_NODE &&
      (node as Element).tagName.toLowerCase() === 'br',
  );

  if (brIndex >= 0) {
    const primarySpan = doc.createElement('span');
    primarySpan.className = 'seamind-transcript-primary';
    for (const node of trailingNodes.slice(0, brIndex)) {
      primarySpan.appendChild(node);
    }
    trailingNodes[brIndex].remove();

    const restNodes = trailingNodes.slice(brIndex + 1);
    if (restNodes[0]?.nodeType === Node.TEXT_NODE) {
      restNodes[0].nodeValue = (restNodes[0].nodeValue ?? '').replace(
        /^\s+/,
        '',
      );
    }
    bodySpan.appendChild(primarySpan);
    if (
      restNodes.some(
        (node) =>
          node.nodeType !== Node.TEXT_NODE ||
          Boolean((node.textContent ?? '').trim()),
      )
    ) {
      const translationSpan = doc.createElement('span');
      translationSpan.className = 'seamind-transcript-translation';
      for (const node of restNodes) {
        translationSpan.appendChild(node);
      }
      bodySpan.appendChild(translationSpan);
    }
  } else {
    for (const node of trailingNodes) {
      bodySpan.appendChild(node);
    }
  }

  container.appendChild(bodySpan);
  container.classList.add('seamind-transcript-paragraph');
}

function upgradeTimestampLinks(root: HTMLElement, doc: Document): void {
  const anchors = Array.from(
    root.querySelectorAll<HTMLAnchorElement>('a[href]'),
  );
  const candidateLists = new Set<HTMLUListElement>();

  for (const anchor of anchors) {
    if (anchor.closest('pre, code')) continue;
    const href = anchor.getAttribute('href')?.trim() ?? '';
    if (!YOUTUBE_HREF_PATTERN.test(href)) continue;

    const rawText = (anchor.textContent ?? '').trim();
    const match = rawText.match(TIMESTAMP_LABEL_PATTERN);
    if (!match) continue;

    const normalized = formatNormalizedTimestampLabel(
      match[1],
      match[2],
      match[3],
    );
    anchor.textContent = normalized;
    anchor.classList.add('seamind-timestamp-chip');
    anchor.setAttribute('data-seamind-timestamp', normalized);
    if (!anchor.getAttribute('title')) {
      anchor.setAttribute('title', `跳转至视频 ${normalized} 处播放`);
    }

    const strongParent = anchor.parentElement;
    if (
      strongParent &&
      strongParent.tagName.toLowerCase() === 'strong' &&
      Array.from(strongParent.childNodes).every(
        (node) =>
          node === anchor ||
          (node.nodeType === Node.TEXT_NODE &&
            !(node.textContent ?? '').trim()),
      )
    ) {
      strongParent.replaceWith(anchor);
    }

    const blockParent = anchor.parentElement;
    if (!blockParent) continue;
    const blockTag = blockParent.tagName.toLowerCase();
    if (blockTag === 'p' && isLeadingTimestampAnchor(blockParent, anchor)) {
      wrapLeadingTimestampRow(blockParent, anchor, doc);
    } else if (
      blockTag === 'li' &&
      blockParent.parentElement?.tagName.toLowerCase() === 'ul'
    ) {
      candidateLists.add(blockParent.parentElement as HTMLUListElement);
    }
  }

  for (const list of candidateLists) {
    const items = Array.from(list.children).filter(
      (child): child is HTMLLIElement => child.tagName.toLowerCase() === 'li',
    );
    if (items.length === 0) continue;
    const pairs = items.map((item) => {
      const chip = item.querySelector<HTMLAnchorElement>(
        ':scope > a.seamind-timestamp-chip',
      );
      return chip && isLeadingTimestampAnchor(item, chip)
        ? { item, chip }
        : null;
    });
    if (pairs.every((pair) => pair !== null)) {
      list.classList.add('seamind-transcript-list');
      for (const pair of pairs) {
        if (pair) wrapLeadingTimestampRow(pair.item, pair.chip, doc);
      }
    }
  }
}

/**
 * Post-processes sanitized Markdown preview HTML to render GitHub-style callouts (`> [!NOTE]`),
 * clickable `[[wikilinks]]`, subtle inline `#tags`, and enterprise YouTube timestamp chips.
 */
export function enhanceKnowledgePreviewHtml(
  sanitizedHtml: string,
  documents: readonly MapDocument[],
): string {
  if (!sanitizedHtml || typeof DOMParser === 'undefined') return sanitizedHtml;
  const hasCallout = sanitizedHtml.includes('[!');
  const hasWikilink = sanitizedHtml.includes('[[');
  const hasHash = sanitizedHtml.includes('#');
  const hasImages = sanitizedHtml.includes('<img');
  const hasYouTube =
    sanitizedHtml.includes('youtube.com/') ||
    sanitizedHtml.includes('youtu.be/') ||
    sanitizedHtml.includes('youtube-nocookie.com/');
  if (!hasCallout && !hasWikilink && !hasHash && !hasYouTube && !hasImages) {
    return sanitizedHtml;
  }

  const parsed = new DOMParser().parseFromString(sanitizedHtml, 'text/html');
  if (hasImages) enhanceDocumentVideos(parsed.body, parsed);
  if (hasCallout) upgradeCallouts(parsed.body, parsed);
  if (hasYouTube) upgradeTimestampLinks(parsed.body, parsed);
  if (hasWikilink || hasHash) {
    enhanceTextNodes(parsed.body, parsed, documents);
  }
  return parsed.body.innerHTML;
}
