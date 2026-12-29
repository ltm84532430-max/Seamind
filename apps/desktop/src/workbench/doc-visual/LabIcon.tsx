const icons = {
  trace:
    'M5 4h5v5H5z M14 15h5v5h-5z M10 6.5h5a2 2 0 0 1 2 2V12m-3-2 3 3 3-3M5 13v4h5',
  columns: 'M3 4h18v16H3z M12 4v16',
  question:
    'M9 9a3 3 0 1 1 4.3 2.7c-1 .5-1.3 1.1-1.3 2.3M12 17h.01M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0',
  blocks: 'M3 4h7v7H3zM14 4h7v7h-7zM3 15h7v5H3zM14 15h7v5h-7z',
  edit: 'm15 5 4 4M4 20l1-5L16 4a2.8 2.8 0 0 1 4 4L9 19z',
  idea: 'M9 17c0-3-4-3-4-8a7 7 0 0 1 14 0c0 5-4 5-4 8zM10 21h4M12 17v-6m-2-2 2 2 2-2',
  prev: 'M7 5v14M18 6l-8 6 8 6Z',
  next: 'M17 5v14M6 6l8 6-8 6Z',
  pause: 'M7 5h3v14H7zM14 5h3v14h-3z',
  play: 'M7 4v16l12-8Z',
  reset: 'M3 5v6h6M3 11a9 9 0 1 1 2 7',
  swap: 'M4 8h16l-4-4m4 12H4l4 4',
  success: 'm5 12 5 5 9-10',
  exit: 'M11 5H5v14h6M9 12h12m-4-4 4 4-4 4',
  repeat: 'M4 10h13a4 4 0 1 1 0 8h-3M8 6l-4 4 4 4',
  end: 'M3 12h13l-4 4m4-4-4-4M20 6v12',
  code: 'm8 6-6 6 6 6m8-12 6 6-6 6M14 3l-4 18',
  state: 'M4 5h16v14H4zM4 10h16M11 10v9',
  console: 'm5 6 6 6-6 6m8 0h6',
  link: 'M10 13a5 5 0 0 0 7 .1l3-3a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7-.1l-3 3a5 5 0 0 0 7 7l2-2',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
};
export function LabIcon({ name }: { name: keyof typeof icons }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="15"
      height="15"
      aria-hidden="true"
      fill={name === 'play' || name === 'pause' ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinejoin="round"
      strokeLinecap="round"
    >
      <path d={icons[name]} />
    </svg>
  );
}
