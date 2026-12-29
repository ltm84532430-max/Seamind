import { useEffect, useRef, useState, type RefObject } from 'react';
import type { LabScene } from './doc-lab-model';

const candidates = 'h1,h2,h3,h4,h5,h6,code,.seamind-mermaid-panel svg g.node';
const normalize = (s: string) =>
  s
    .trim()
    .toLowerCase()
    .replace(/^#+\s*|[\x60*]|\(\)$/g, '')
    .replace(/\s+/g, ' ');

export function matchingAnchor(text: string, keys: string[]) {
  const value = normalize(text);
  if (!value) return undefined;
  return (
    keys.find((k) => normalize(k) === value) ??
    keys.find((k) => {
      const key = normalize(k);
      if (!key || !value.includes(key)) return false;
      if (!/^[a-z0-9_]+$/.test(key)) return true;
      return value.split(/[^a-z0-9_]+/).includes(key);
    })
  );
}

// Scope listeners to this workbench. Re-index only when the article is rehydrated,
// not on every playback tick. Highlighting never changes the reader's scroll.
export function useLabLinks(
  ref: RefObject<HTMLElement | null>,
  scene: LabScene,
  anchor: string,
  enabled: boolean,
  onJump: (key: string) => void,
  loop: boolean,
) {
  const jump = useRef(onJump);
  jump.current = onJump;
  const [matches, setMatches] = useState<Map<string, Element[]>>(
    () => new Map(),
  );
  useEffect(() => {
    const preview = ref.current
      ?.closest('.workbench-split')
      ?.querySelector('.workbench-preview-pane');
    if (!enabled || !preview) {
      setMatches(new Map());
      return;
    }
    const anchors = new Set(scene.steps.map((s) => s.anchor));
    if (loop) for (const key of ['break', 'else', 'continue']) anchors.add(key);
    const keys = [...anchors].sort((a, b) => b.length - a.length);
    const nodes = new Map<Element, string>();
    const clear = () => {
      for (const el of nodes.keys()) el.removeAttribute('data-lab-link');
      nodes.clear();
    };
    const scan = () => {
      clear();
      const next = new Map<string, Element[]>();
      const root = preview.querySelector(
        '.markdown-rendered-prose, .markdown-rendered-preview.is-paginated',
      );
      root?.querySelectorAll(candidates).forEach((el) => {
        if (
          el.closest('a,button,pre,textarea,[contenteditable="true"]') ||
          (el.tagName === 'CODE' && el.closest('.seamind-code-panel'))
        )
          return;
        const key = matchingAnchor(el.textContent ?? '', keys);
        if (!key) return;
        nodes.set(el, key);
        el.setAttribute('data-lab-link', '');
        const group = next.get(key) ?? [];
        group.push(el);
        next.set(key, group);
      });
      setMatches(next);
    };
    const select = (e: Event) => {
      if (
        !(e.target instanceof Element) ||
        e.defaultPrevented ||
        window.getSelection()?.toString()
      )
        return;
      const el = e.target.closest('[data-lab-link]');
      if (!el || e.target.closest('a,button,input,textarea')) return;
      const key = nodes.get(el);
      if (key) jump.current(key);
    };
    let frame = 0;
    const observer = new MutationObserver(() => {
      if (!frame)
        frame = requestAnimationFrame(() => {
          frame = 0;
          scan();
        });
    });
    scan();
    observer.observe(preview, { childList: true, subtree: true });
    preview.addEventListener('click', select);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      preview.removeEventListener('click', select);
      clear();
    };
  }, [enabled, ref, scene, loop]);
  useEffect(() => {
    if (!enabled) return;
    const targets = matches.get(anchor);
    targets?.forEach((el) => el.setAttribute('data-lab-current', ''));
    return () =>
      targets?.forEach((el) => el.removeAttribute('data-lab-current'));
  }, [matches, anchor, enabled]);
  return enabled ? matches.get(anchor)?.[0] : undefined;
}
