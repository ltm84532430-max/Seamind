const glyphs = {
  plus: 'M5 12h14M12 5v14',
  import: 'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  sparkles:
    'M10 4c1 6 2 7 8 8-6 1-7 2-8 8-1-6-2-7-8-8 6-1 7-2 8-8ZM19 2v6m-3-3h6',
  panel: 'M3 4h18v16H3zM14 4v16',
  folder: 'M3 5h7l2 2h9v12H3zM3 10h18',
  down: 'M6 9l6 6 6-6',
  more: 'M3 12h2m6 0h2m6 0h2',
  filter: 'M3 6h18m-15 6h12m-9 6h6',
  refresh: 'M20 10a8 8 0 1 0-1 7M20 4v6h-6',
  alert: 'M12 3L2 20h20zM12 9v4M12 16v.5',
  star: 'M9 12a3 3 0 1 0 6 0a3 3 0 1 0-6 0M2 6a2 2 0 1 0 4 0a2 2 0 1 0-4 0M18 5a2 2 0 1 0 4 0a2 2 0 1 0-4 0M16 19a2 2 0 1 0 4 0a2 2 0 1 0-4 0M5 7l4 3m5 0 5-4m-5 8 3 4M4 18l5-4',

  layers: 'M3 7l9-5 9 5-9 5zM3 12l9 5 9-5M3 17l9 5 9-5',
  box: 'M3 6l9-4 9 4v12l-9 4-9-4zM3 6l9 5 9-5M12 11v11',
  screen: 'M3 4h18v13H3zM12 17v4M7 21h10M3 8h18',
  book: 'M12 6C9 4 5 4 2 5v14c3-1 7-1 10 1 3-2 7-2 10-1V5c-3-1-7-1-10 1v14',
  code: 'M8 6l-6 6 6 6M16 6l6 6-6 6M14 3l-4 18',
  graph: 'M9 3h6v5H9zM3 16h6v5H3zM15 16h6v5h-6zM12 8v4m-6 4v-4h12v4',
  entry: 'M10 5V3h11v18H10v-2M2 12h13m-5-5 5 5-5 5',
  layout: 'M3 4h18v16H3zM3 9h18M9 9v11',
  terminal: 'M3 4h18v16H3zM7 9l3 3-3 3m6 0h4',
  cpu: 'M5 5h14v14H5zM9 9h6v6H9zM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3',
  plug: 'M8 3v5m8-5v5M5 8h14m-13 0v3a6 6 0 0 0 12 0V8m-6 9v5',
  server: 'M3 4h18v6H3zM3 14h18v6H3zM7 7h1m-1 10h1',
  shield:
    'M12 2c3 2 6 3 9 3v6c0 5-4 9-9 11-5-2-9-6-9-11V5c3 0 6-1 9-3zM8 12l3 3 5-6',
  settings: 'M3 7h4m4 0h10M3 17h10m4 0h4M7 4h4v6H7zM13 14h4v6h-4z',
  braces:
    'M9 3H7q-2 0-2 3v3q0 3-3 3 3 0 3 3v3q0 3 2 3h2M15 3h2q2 0 2 3v3q0 3 3 3-3 0-3 3v3q0 3-2 3h-2',
  fn: 'M15 4c-3-2-5 0-6 5l-1 6c-1 5-3 7-6 5M4 11h10m0 2 7 7m0-7-7 7',
  table: 'M3 4h18v16H3zM3 9h18M3 14h18M10 9v11',
  feed: 'M4 5a15 15 0 0 1 15 15M4 11a9 9 0 0 1 9 9M4 18a1 1 0 1 0 2 0 1 1 0 1 0-2 0',
  media: 'M2 5h20v14H2zM10 9l5 3-5 3z',
  globe:
    'M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0M3 12h18M12 3c-5 5-5 13 0 18 5-5 5-13 0-18',
  sqlite:
    'M15 4C10 1 3 3 3 6s6 4 10 3M3 6v12c0 2 3 3 6 3M3 12c0 2 4 3 7 3M12 21l5-10m-4 7c-1-6 2-12 9-14-1 8-4 12-9 14Z',
  leaf: 'M12 2C7 7 5 10 6 14c1 4 4 5 6 6 2-1 5-2 6-6 1-4-1-7-6-12Zm0 9v11',
  tauri: 'M4 10a7 7 0 1 1 11 5M20 14a7 7 0 1 1-11-5M11 9h.1M13 15h.1',
  db: 'M3 6c0-5 18-5 18 0s-18 5-18 0v12c0 5 18 5 18 0V6M3 12c0 5 18 5 18 0',
  check: 'M4 3h16v18H4zM8 12l3 3 5-6',
  flow: 'M3 4h6v6H3zM15 14h6v6h-6zM10 7h6q3 0 2 3l-1 1M14 17H8q-3 0-2-3l1-1',
  file: 'M5 2h9l5 5v15H5zM14 2v6h5M9 12h6M9 16h4',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6',
  tour: 'M6 4l14 8-14 8z',
  fit: 'M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
};
export type AtlasGlyph = keyof typeof glyphs;

export function AtlasIcon({ name }: { name: AtlasGlyph }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinejoin="round"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d={glyphs[name]} />
    </svg>
  );
}
