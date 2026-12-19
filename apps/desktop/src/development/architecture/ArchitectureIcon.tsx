const glyphs = {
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
  db: 'M3 6c0-5 18-5 18 0s-18 5-18 0v12c0 5 18 5 18 0V6M3 12c0 5 18 5 18 0',
  check: 'M4 3h16v18H4zM8 12l3 3 5-6',
  flow: 'M3 4h6v6H3zM15 14h6v6h-6zM10 7h6q3 0 2 3l-1 1M14 17H8q-3 0-2-3l1-1',
  file: 'M5 2h9l5 5v15H5zM14 2v6h5M9 12h6M9 16h4',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6',
  tour: 'M6 4l14 8-14 8z',
  fit: 'M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
};
export function AtlasIcon({ name }: { name: keyof typeof glyphs }) {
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
