import { memo } from 'react';
import { DevelopmentFileIcon } from '../../development/DevelopmentFileIcon';

export function IdeChevronIcon({ open }: { open: boolean }) {
  return (
    <svg
      className={`ide-svg-chevron${open ? ' is-open' : ''}`}
      viewBox="0 0 16 16"
      width="11"
      height="11"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M6 4.2 9.8 8 6 11.8" />
    </svg>
  );
}

/**
 * Reuses the calm slate rounded folder icon from the Jupyter / Obsidian sidebar.
 */
export const IdeFolderIcon = memo(function IdeFolderIcon({
  size = 15,
}: {
  name?: string;
  open?: boolean;
  size?: number;
}) {
  return (
    <DevelopmentFileIcon
      name="folder"
      kind="folder"
      size={size}
      className="ide-svg-file-icon"
    />
  );
});

function resolveDevelopmentIconFileName(path: string): string {
  const raw = path.split('/').pop() ?? '';
  if (!raw) return 'file.txt';
  const lower = raw.toLowerCase();
  const ext = lower.includes('.') ? (lower.split('.').pop() ?? '') : '';
  if (ext === 'pyw') return 'file.py';
  if (ext === 'cu' || ext === 'cuh') return 'file.cpp';
  if (ext === 'mdx') return 'note.md';
  if (ext === 'bat' || ext === 'cmd') return 'script.sh';
  if (
    ext === 'csv' ||
    ext === 'tsv' ||
    ext === 'parquet' ||
    ext === 'db' ||
    ext === 'sqlite' ||
    ext === 'sqlite3'
  ) {
    return 'file.sql';
  }
  return raw;
}

/**
 * Reuses Seamind's crisp DevelopmentFileIcon asset library (Python, C, C++, SQL, TS, Rust, etc.)
 * so Explorer, Editor Tabs, Quick Open, and Git views share the exact icon language of Jupyter.
 */
export const IdeFileIcon = memo(function IdeFileIcon({
  path,
  size = 15,
}: {
  path: string;
  size?: number;
}) {
  return (
    <DevelopmentFileIcon
      name={resolveDevelopmentIconFileName(path)}
      kind="file"
      size={size}
      className="ide-svg-file-icon"
    />
  );
});

export function IdeSymbolGlyph({ kind }: { kind: string }) {
  const letter =
    kind === 'class'
      ? 'C'
      : kind === 'interface' || kind === 'trait'
        ? 'I'
        : kind === 'struct'
          ? 'S'
          : kind === 'enum'
            ? 'E'
            : kind === 'method'
              ? 'M'
              : 'f';
  return <span className={`ide-outline-glyph is-${kind}`}>{letter}</span>;
}

/* ─── Crisp VS Code Activity Bar & Explorer Header Icons ──────────────────── */

export function IdeExplorerNavIcon() {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.45"
      strokeLinejoin="round"
    >
      <path d="M5.5 3.2h5.8L15 6.9v8.9a1 1 0 0 1-1 1H6.5a1 1 0 0 1-1-1V3.2Z" />
      <path d="M11.3 3.2v3.7H15" />
      <path d="M3.2 6.2v10a1.2 1.2 0 0 0 1.2 1.2H12" opacity="0.65" />
    </svg>
  );
}

export function IdeSearchNavIcon() {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
    >
      <circle cx="8.8" cy="8.8" r="5.3" />
      <path d="m13 13 4 4" />
    </svg>
  );
}

export function IdeGitNavIcon() {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
    >
      <circle cx="6" cy="4.8" r="1.9" />
      <circle cx="6" cy="15.2" r="1.9" />
      <circle cx="14.2" cy="9.6" r="1.9" />
      <path d="M6 6.8v6.5M6 6.8c0 2.4 2.5 2.8 6.3 2.8" />
    </svg>
  );
}

export function IdeFlaskNavIcon() {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.45"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M7.6 3h4.8" />
      <path d="M8.5 3v4.4L4.4 14.8a1.4 1.4 0 0 0 1.2 2.1h8.8a1.4 1.4 0 0 0 1.2-2.1l-4.1-7.4V3" />
      <path d="M6.4 12.2h7.2" opacity="0.65" />
    </svg>
  );
}

export function IdeTestNavIcon() {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.45"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle cx="9.2" cy="10" r="6.2" />
      <path d="m6.6 10.1 1.8 1.9 3.6-3.9" />
      <path d="m14.8 14.8 2.2 2.2" opacity="0.7" />
    </svg>
  );
}

export function IdeGpuNavIcon() {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.45"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="5" y="5" width="10" height="10" rx="1.6" />
      <rect x="7.8" y="7.8" width="4.4" height="4.4" rx="0.6" />
      <path d="M7.5 2.5V5M12.5 2.5V5M7.5 15v2.5M12.5 15v2.5" />
      <path d="M2.5 7.5H5M2.5 12.5H5M15 7.5h2.5M15 12.5h2.5" />
    </svg>
  );
}

export function IdeGitHubNavIcon() {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.45"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M7.6 15.6c-3.1.9-3.1-1.5-4.4-1.9m8.8 3.8v-2.6a2.3 2.3 0 0 0-.6-1.8c2.1-.2 4.3-1 4.3-4.6a3.6 3.6 0 0 0-1-2.5 3.3 3.3 0 0 0-.1-2.5s-.8-.3-2.6 1a9 9 0 0 0-4.7 0c-1.8-1.3-2.6-1-2.6-1a3.3 3.3 0 0 0-.1 2.5 3.6 3.6 0 0 0-1 2.5c0 3.6 2.2 4.4 4.3 4.6a2.3 2.3 0 0 0-.6 1.8v2.6" />
    </svg>
  );
}

export function IdePublishNavIcon() {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.45"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M5.6 15.2h8.9a3 3 0 0 0 .45-5.96A4.6 4.6 0 0 0 6.1 8.1a3.5 3.5 0 0 0-.5 7.1Z" />
      <path d="M10 12.6V8.1" />
      <path d="M7.9 10.2 10 8.1l2.1 2.1" />
    </svg>
  );
}

export function IdeTerminalNavIcon() {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.45"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="2.8" y="3.8" width="14.4" height="12.4" rx="2" />
      <path d="m6.2 8 2.6 2.2-2.6 2.2" />
      <path d="M10.4 12.4h3.4" />
    </svg>
  );
}

export function IdeNewFileIcon() {
  return (
    <svg
      viewBox="0 0 16 16"
      width="14"
      height="14"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.35"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M3.5 2.2h5.8L12.5 5.4v8.4H3.5V2.2Z" />
      <path d="M8 7v3.6M6.2 8.8h3.6" />
    </svg>
  );
}

export function IdeNewFolderIcon() {
  return (
    <svg
      viewBox="0 0 16 16"
      width="14"
      height="14"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.35"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M2 3.8A1 1 0 0 1 3 2.8h3.1l1.2 1.4H13a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V3.8Z" />
      <path d="M8 7v3.4M6.3 8.7h3.4" />
    </svg>
  );
}

export function IdeRefreshIcon() {
  return (
    <svg
      viewBox="0 0 16 16"
      width="14"
      height="14"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.35"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M13 8a5 5 0 1 1-1.4-3.5" />
      <path d="M13 2.8v2.6h-2.6" />
    </svg>
  );
}

export function IdeCollapseAllIcon() {
  return (
    <svg
      viewBox="0 0 16 16"
      width="14"
      height="14"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.35"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="2.5" y="4.5" width="9" height="9" rx="1.2" />
      <path d="M4.8 9h4.4" />
      <path d="M5 2.5h7.3a1.2 1.2 0 0 1 1.2 1.2V11" />
    </svg>
  );
}

export function IdeFolderOpenIcon() {
  return (
    <svg
      viewBox="0 0 16 16"
      width="14"
      height="14"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.35"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M2 4.2A1 1 0 0 1 3 3.2h3l1.2 1.4H13a1 1 0 0 1 1 1v1.4H2V4.2Z" />
      <path d="M2 7h12l-1 5.6a1 1 0 0 1-1 .8H4a1 1 0 0 1-1-.8L2 7Z" />
    </svg>
  );
}

/* ─── Jupyter / Obsidian-Aligned Sidebar Toolbar & Row Glyphs ─────────────── */

export function IdePlusGlyph({ size = 14 }: { size?: number }) {
  return (
    <svg
      viewBox="0 0 16 16"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M8 3.2v9.6M3.2 8h9.6" />
    </svg>
  );
}

export function IdeFolderPlusGlyph({ size = 14 }: { size?: number }) {
  return (
    <svg
      viewBox="0 0 16 16"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.35"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M2 4a1.2 1.2 0 0 1 1.2-1.2h3l1.3 1.4h5.3A1.2 1.2 0 0 1 14 5.4v6.4a1.2 1.2 0 0 1-1.2 1.2H3.2A1.2 1.2 0 0 1 2 11.8V4Z" />
      <path d="M8 7v3.6M6.2 8.8h3.6" />
    </svg>
  );
}

export function IdeImportFolderGlyph({ size = 15 }: { size?: number }) {
  return (
    <svg
      viewBox="0 0 16 16"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.35"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M8 2.8v7.4M5.3 7.6 8 10.3l2.7-2.7" />
      <path d="M3 12.6h10" />
    </svg>
  );
}

export function IdeTreeSearchGlyph({ size = 13 }: { size?: number }) {
  return (
    <svg
      viewBox="0 0 16 16"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <circle cx="7" cy="7" r="4.5" />
      <path d="m10.5 10.5 3 3" />
    </svg>
  );
}

export function IdeTreeCollapseGlyph({
  allCollapsed,
}: {
  allCollapsed: boolean;
}) {
  return (
    <svg
      viewBox="0 0 16 16"
      width="13"
      height="13"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.35"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {allCollapsed ? (
        <>
          <path d="M4.5 6 8 2.8 11.5 6" />
          <path d="M4.5 10 8 13.2 11.5 10" />
        </>
      ) : (
        <>
          <path d="M4.5 3.2 8 6.4 11.5 3.2" />
          <path d="M4.5 12.8 8 9.6 11.5 12.8" />
        </>
      )}
    </svg>
  );
}

export function IdeSettingsGearGlyph({ size = 14 }: { size?: number }) {
  return (
    <svg
      viewBox="0 0 16 16"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.3"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="8" cy="8" r="2.2" />
      <path d="M13 8c0-.32-.03-.63-.1-.93l1.35-1.02-1.2-2.08-1.56.55a4.85 4.85 0 0 0-1.6-.93L9.6 2H7.2l-.3 1.59a4.85 4.85 0 0 0-1.6.93l-1.56-.55-1.2 2.08 1.35 1.02a4.9 4.9 0 0 0 0 1.86L2.54 9.95l1.2 2.08 1.56-.55c.48.4 1.02.72 1.6.93L7.2 14h2.4l.3-1.59c.58-.21 1.12-.53 1.6-.93l1.56.55 1.2-2.08-1.35-1.02c.07-.3.1-.61.1-.93Z" />
    </svg>
  );
}

export function IdeCollapseSidebarGlyph({ size = 13 }: { size?: number }) {
  return (
    <svg
      viewBox="0 0 16 16"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M10 3.5 5.5 8l4.5 4.5" />
    </svg>
  );
}

export function IdeBackChevronGlyph({ size = 13 }: { size?: number }) {
  return (
    <svg
      viewBox="0 0 16 16"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.45"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M9.8 3.5 5.2 8l4.6 4.5" />
    </svg>
  );
}

export function IdeSplitPaneGlyph({ size = 11 }: { size?: number }) {
  return (
    <svg
      viewBox="0 0 16 16"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.35"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="2.2" y="2.8" width="11.6" height="10.4" rx="1.6" />
      <path d="M8 2.8v10.4" />
    </svg>
  );
}

export function IdeRenameGlyph({ size = 11 }: { size?: number }) {
  return (
    <svg
      viewBox="0 0 16 16"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.35"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M10.8 2.8 13.2 5.2 5.6 12.8 2.6 13.4l.6-3 7.6-7.6Z" />
    </svg>
  );
}

export function IdeCloseGlyph({ size = 10 }: { size?: number }) {
  return (
    <svg
      viewBox="0 0 16 16"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M4 4l8 8M12 4l-8 8" />
    </svg>
  );
}

export function IdeArchitectureNavIcon() {
  return (
    <svg
      viewBox="0 0 20 20"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.45"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="10" cy="10" r="2.6" />
      <circle cx="4.4" cy="5.2" r="1.5" />
      <circle cx="15.8" cy="5.6" r="1.5" />
      <circle cx="5.2" cy="15.4" r="1.5" />
      <circle cx="15.2" cy="14.8" r="1.7" />
      <path d="M5.7 6.2 8.1 8.2M14.5 6.5 12 8.4M6.4 14.3 8.2 12M13.8 13.7 11.9 11.9" />
    </svg>
  );
}

export function IdeLogicGraphNavIcon() {
  return (
    <svg
      viewBox="0 0 20 20"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.45"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="2.6" y="3.2" width="5.6" height="4.4" rx="1.1" />
      <rect x="11.8" y="3.2" width="5.6" height="4.4" rx="1.1" />
      <rect x="7.2" y="12.4" width="5.6" height="4.4" rx="1.1" />
      <path d="M8.2 5.4h3.6M5.4 7.6v2.1a1.5 1.5 0 0 0 1.5 1.5h1.6M14.6 7.6v2.1a1.5 1.5 0 0 1-1.5 1.5h-1.6M10 11.2v1.2" />
    </svg>
  );
}
