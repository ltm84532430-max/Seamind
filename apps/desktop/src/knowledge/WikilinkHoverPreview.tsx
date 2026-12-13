import { useEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { MapDocument } from '../library/library';
import { libraryApi } from '../library/library-api';
import { findWikilinkTarget, parseWikilinkTarget } from './knowledge-markdown';
import { normalizeGraphPath } from './knowledge-graph-index';
import { useVaultGraph } from './vault-graph-store';
import type { OpenKnowledgeNoteOptions } from './use-knowledge-split';

interface HoverCardState {
  target: string;
  heading: string | null;
  document: MapDocument;
  left: number;
  top: number;
  excerpt: string;
  loading: boolean;
}

function stripFrontmatterAndExtractExcerpt(
  markdown: string,
  heading: string | null,
): string {
  const normalized = markdown.replace(/^\uFEFF/, '');
  const lines = normalized.split(/\r?\n/);
  const fmEnd =
    lines[0]?.trim() === '---'
      ? lines.findIndex(
          (line, i) => i > 0 && /^(---|\.\.\.)$/.test(line.trim()),
        )
      : -1;
  const bodyLines = lines.slice(fmEnd + 1);
  let startIndex = 0;

  if (heading) {
    const cleanHeading = heading.replace(/^\^/, '').trim().toLowerCase();
    const isBlock = heading.startsWith('^');
    const found = bodyLines.findIndex((line) =>
      isBlock
        ? line.toLowerCase().includes(`^${cleanHeading}`)
        : /^#{1,6}\s+/.test(line) &&
          line
            .replace(/^#{1,6}\s+/, '')
            .trim()
            .toLowerCase()
            .includes(cleanHeading),
    );
    if (found >= 0) startIndex = found;
  }

  const excerptLines = bodyLines
    .slice(startIndex, startIndex + 22)
    .map((line) =>
      line
        .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
        .replace(
          /\[\[([^\]]+)\]\]/g,
          (_, inner: string) =>
            inner.split('/').pop()?.replace(/\.md$/i, '') ?? inner,
        )
        .replace(/\s+\^[a-zA-Z0-9_-]+\s*$/, ''),
    );
  const text = excerptLines.join('\n').trim();
  if (!text) return '（空白笔记）';
  return text.length > 720 ? `${text.slice(0, 720).trimEnd()}…` : text;
}

export function WikilinkHoverPreview({
  rootRef,
  documents = [],
  sourcePath,
  onOpenWikilink,
}: {
  rootRef: RefObject<HTMLElement | null>;
  documents?: readonly MapDocument[];
  sourcePath?: string;
  onOpenWikilink?: (target: string, options?: OpenKnowledgeNoteOptions) => void;
}) {
  const vault = useVaultGraph(true);
  const [card, setCard] = useState<HoverCardState | null>(null);
  const openTimerRef = useRef<number | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const hoveringCardRef = useRef(false);
  const activeAnchorRef = useRef<HTMLElement | null>(null);
  const requestSeqRef = useRef(0);

  const clearTimers = () => {
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    const scheduleClose = () => {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
      }
      closeTimerRef.current = window.setTimeout(() => {
        if (!hoveringCardRef.current) {
          activeAnchorRef.current = null;
          setCard(null);
        }
      }, 180);
    };

    const onMouseOver = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      const anchor = target?.closest<HTMLElement>('a.seamind-wikilink');
      if (!anchor || anchor.classList.contains('is-missing')) return;
      if (anchor === activeAnchorRef.current) {
        if (closeTimerRef.current !== null) {
          window.clearTimeout(closeTimerRef.current);
          closeTimerRef.current = null;
        }
        return;
      }
      const rawTarget = anchor.getAttribute('data-wikilink')?.trim();
      if (!rawTarget) return;
      const resolved = findWikilinkTarget(rawTarget, documents);
      if (!resolved) return;

      clearTimers();
      activeAnchorRef.current = anchor;
      const { headingTarget } = parseWikilinkTarget(rawTarget);
      const rect = anchor.getBoundingClientRect();

      openTimerRef.current = window.setTimeout(() => {
        const cardWidth = 340;
        const cardEstHeight = 220;
        const left = Math.max(
          12,
          Math.min(rect.left, window.innerWidth - cardWidth - 12),
        );
        const showBelow = rect.bottom + cardEstHeight + 16 < window.innerHeight;
        const top = showBelow
          ? rect.bottom + 8
          : Math.max(12, rect.top - cardEstHeight - 8);
        const normPath = normalizeGraphPath(resolved.relativePath);
        const cachedSource = normPath ? vault.sources.get(normPath) : undefined;
        const seq = ++requestSeqRef.current;

        if (cachedSource !== undefined) {
          setCard({
            target: rawTarget,
            heading: headingTarget,
            document: resolved,
            left,
            top,
            excerpt: stripFrontmatterAndExtractExcerpt(
              cachedSource,
              headingTarget,
            ),
            loading: false,
          });
          return;
        }

        setCard({
          target: rawTarget,
          heading: headingTarget,
          document: resolved,
          left,
          top,
          excerpt: '',
          loading: true,
        });
        void libraryApi
          .openDocument({ relativePath: resolved.relativePath })
          .then(({ markdown }) => {
            if (seq !== requestSeqRef.current) return;
            setCard((prev) =>
              prev && prev.document.relativePath === resolved.relativePath
                ? {
                    ...prev,
                    excerpt: stripFrontmatterAndExtractExcerpt(
                      markdown,
                      headingTarget,
                    ),
                    loading: false,
                  }
                : prev,
            );
          })
          .catch(() => {
            if (seq !== requestSeqRef.current) return;
            setCard((prev) =>
              prev
                ? { ...prev, excerpt: '无法读取预览内容', loading: false }
                : prev,
            );
          });
      }, 260);
    };

    const onMouseOut = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      const anchor = target?.closest<HTMLElement>('a.seamind-wikilink');
      if (!anchor) return;
      const related = event.relatedTarget as HTMLElement | null;
      if (related && anchor.contains(related)) return;
      if (openTimerRef.current !== null) {
        window.clearTimeout(openTimerRef.current);
        openTimerRef.current = null;
      }
      scheduleClose();
    };

    const onScrollOrClick = () => {
      clearTimers();
      activeAnchorRef.current = null;
      setCard(null);
    };

    root.addEventListener('mouseover', onMouseOver);
    root.addEventListener('mouseout', onMouseOut);
    root.addEventListener('click', onScrollOrClick);
    root.addEventListener('scroll', onScrollOrClick, true);
    return () => {
      clearTimers();
      root.removeEventListener('mouseover', onMouseOver);
      root.removeEventListener('mouseout', onMouseOut);
      root.removeEventListener('click', onScrollOrClick);
      root.removeEventListener('scroll', onScrollOrClick, true);
    };
  }, [documents, rootRef, vault.sources]);

  if (!card) return null;

  return createPortal(
    <div
      className="kb-page-preview-popover"
      role="dialog"
      aria-label={`预览 ${card.document.title}`}
      style={{ left: card.left, top: card.top }}
      onMouseEnter={() => {
        hoveringCardRef.current = true;
        if (closeTimerRef.current !== null) {
          window.clearTimeout(closeTimerRef.current);
          closeTimerRef.current = null;
        }
      }}
      onMouseLeave={() => {
        hoveringCardRef.current = false;
        activeAnchorRef.current = null;
        setCard(null);
      }}
    >
      <header className="kb-page-preview-head">
        <div className="kb-page-preview-titles">
          <strong>{card.document.title}</strong>
          <span>
            {card.document.relativePath}
            {card.heading ? ` › ${card.heading}` : ''}
          </span>
        </div>
        {onOpenWikilink && (
          <div className="kb-page-preview-actions">
            <button
              type="button"
              onClick={() => {
                setCard(null);
                onOpenWikilink(card.target, {
                  sourcePath,
                  split: false,
                  allowCreate: false,
                });
              }}
            >
              打开
            </button>
            <button
              type="button"
              title="在右侧分屏打开"
              onClick={() => {
                setCard(null);
                onOpenWikilink(card.target, {
                  sourcePath,
                  split: true,
                  allowCreate: false,
                });
              }}
            >
              分栏
            </button>
          </div>
        )}
      </header>
      <div className="kb-page-preview-body">
        {card.loading ? (
          <p className="kb-page-preview-loading">正在加载预览…</p>
        ) : (
          <pre className="kb-page-preview-excerpt">{card.excerpt}</pre>
        )}
      </div>
    </div>,
    document.body,
  );
}
