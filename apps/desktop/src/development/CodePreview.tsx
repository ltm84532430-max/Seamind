import { useEffect, useMemo, useRef } from 'react';

const PREVIEW_LINES = 350;

export function CodePreview({
  text,
  line,
}: {
  text: string;
  line?: number | null;
}) {
  const lines = useMemo(() => text.split(/\r?\n/), [text]);
  const start = Math.max(
    0,
    Math.min(lines.length - PREVIEW_LINES, (line ?? 1) - 40),
  );
  const focused = useRef<HTMLDivElement>(null);
  useEffect(() => {
    focused.current?.scrollIntoView({ block: 'center' });
  }, [line, text]);

  return (
    <div className="dev-code">
      {start > 0 && <div className="dev-code-window">前 {start} 行</div>}
      {lines.slice(start, start + PREVIEW_LINES).map((value, index) => {
        const row = start + index + 1;
        const active = row === line;
        return (
          <div
            key={row}
            className={`dev-code-line${active ? ' is-current' : ''}`}
            ref={active ? focused : undefined}
          >
            <span aria-hidden="true">{row}</span>
            <code>{value || ' '}</code>
          </div>
        );
      })}
      {start + PREVIEW_LINES < lines.length && (
        <div className="dev-code-window">
          共 {lines.length} 行 · 预览 {start + 1}–{start + PREVIEW_LINES}
        </div>
      )}
    </div>
  );
}
