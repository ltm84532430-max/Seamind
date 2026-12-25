import { memo } from 'react';
import { detectIdeLanguage } from './ide-model';

export function IdeChevronIcon({ open }: { open: boolean }) {
  return (
    <svg
      className={`ide-svg-chevron${open ? ' is-open' : ''}`}
      viewBox="0 0 16 16"
      width="12"
      height="12"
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

function folderAccentColor(folderName: string): string {
  const n = folderName.toLowerCase();
  if (n === 'src' || n === 'lib' || n === 'core') return '#34d399';
  if (n === 'apps' || n === 'packages' || n === 'modules') return '#f87171';
  if (n === 'desktop' || n === 'web' || n === 'client' || n === 'components')
    return '#38bdf8';
  if (n === 'ui' || n === 'styles' || n === 'theme' || n === 'themes')
    return '#c084fc';
  if (n === 'test' || n === 'tests' || n === '__tests__' || n === 'spec')
    return '#2dd4bf';
  if (n === 'stores' || n === 'state' || n === 'data' || n === 'datasets')
    return '#fb923c';
  if (n === 'models' || n === 'ml' || n === 'ai' || n === 'train')
    return '#f59e0b';
  if (n === 'tasks' || n === 'scripts' || n === 'configs' || n === 'config')
    return '#818cf8';
  if (n === 'src-tauri' || n === 'crates' || n === 'native') return '#e07a5f';
  if (n === 'tokens' || n === 'auth' || n === 'security') return '#22c55e';
  return '#8a9bb0';
}

export const IdeFolderIcon = memo(function IdeFolderIcon({
  name,
  open,
}: {
  name: string;
  open: boolean;
}) {
  const color = folderAccentColor(name);
  return (
    <svg
      className="ide-svg-file-icon"
      viewBox="0 0 16 16"
      width="15"
      height="15"
      fill="none"
      aria-hidden="true"
    >
      {open ? (
        <>
          <path
            d="M1.6 4.1A1.1 1.1 0 0 1 2.7 3h3.2l1.2 1.4h6.2a1.1 1.1 0 0 1 1.1 1.1v1.2H1.6V4.1Z"
            fill={color}
            opacity="0.72"
          />
          <path
            d="M1.4 6.4h13.2l-1.1 6.1a1.1 1.1 0 0 1-1.1.9H3.6a1.1 1.1 0 0 1-1.1-.9L1.4 6.4Z"
            fill={color}
          />
        </>
      ) : (
        <path
          d="M1.6 4.1A1.1 1.1 0 0 1 2.7 3h3.2l1.2 1.4h6.2a1.1 1.1 0 0 1 1.1 1.1v6.8a1.1 1.1 0 0 1-1.1 1.1H2.7a1.1 1.1 0 0 1-1.1-1.1V4.1Z"
          fill={color}
        />
      )}
    </svg>
  );
});

export const IdeFileIcon = memo(function IdeFileIcon({
  path,
}: {
  path: string;
}) {
  const name = path.split('/').pop()?.toLowerCase() ?? '';
  const ext = name.includes('.') ? (name.split('.').pop() ?? '') : '';
  const lang = detectIdeLanguage(path);

  // React TSX / JSX atom icon
  if (ext === 'tsx' || ext === 'jsx') {
    const color = ext === 'tsx' ? '#38bdf8' : '#facc15';
    return (
      <svg
        className="ide-svg-file-icon"
        viewBox="0 0 16 16"
        width="15"
        height="15"
        fill="none"
        aria-hidden="true"
      >
        <circle cx="8" cy="8" r="1.4" fill={color} />
        <ellipse
          cx="8"
          cy="8"
          rx="6.2"
          ry="2.4"
          stroke={color}
          strokeWidth="1.05"
        />
        <ellipse
          cx="8"
          cy="8"
          rx="6.2"
          ry="2.4"
          stroke={color}
          strokeWidth="1.05"
          transform="rotate(60 8 8)"
        />
        <ellipse
          cx="8"
          cy="8"
          rx="6.2"
          ry="2.4"
          stroke={color}
          strokeWidth="1.05"
          transform="rotate(120 8 8)"
        />
      </svg>
    );
  }

  // TypeScript solid blue square badge
  if (lang === 'typescript') {
    return (
      <svg
        className="ide-svg-file-icon"
        viewBox="0 0 16 16"
        width="15"
        height="15"
        aria-hidden="true"
      >
        <rect
          x="1.8"
          y="1.8"
          width="12.4"
          height="12.4"
          rx="2"
          fill="#2563eb"
        />
        <text
          x="8"
          y="11.3"
          textAnchor="middle"
          fill="#ffffff"
          fontSize="7.4"
          fontWeight="700"
          fontFamily="system-ui, sans-serif"
        >
          TS
        </text>
      </svg>
    );
  }

  // JavaScript badge
  if (lang === 'javascript') {
    return (
      <svg
        className="ide-svg-file-icon"
        viewBox="0 0 16 16"
        width="15"
        height="15"
        aria-hidden="true"
      >
        <rect
          x="1.8"
          y="1.8"
          width="12.4"
          height="12.4"
          rx="2"
          fill="#eab308"
        />
        <text
          x="8"
          y="11.3"
          textAnchor="middle"
          fill="#111827"
          fontSize="7.4"
          fontWeight="800"
          fontFamily="system-ui, sans-serif"
        >
          JS
        </text>
      </svg>
    );
  }

  // Python dual-color emblem
  if (lang === 'python') {
    return (
      <svg
        className="ide-svg-file-icon"
        viewBox="0 0 16 16"
        width="15"
        height="15"
        fill="none"
        aria-hidden="true"
      >
        <path
          d="M7.9 2C5.7 2 5.9 3 5.9 3v1.4h2.8v.5H4.4S2.5 4.7 2.5 7.4s1.6 2.6 1.6 2.6h1V8.6s-.1-1.6 1.6-1.6h2.7s1.5 0 1.5-1.4V3.3S11.1 2 7.9 2Z"
          fill="#3b82f6"
        />
        <path
          d="M8.1 14c2.2 0 2-1 2-1v-1.4H7.3v-.5h4.3s1.9.2 1.9-2.5S11.9 6 11.9 6h-1v1.4s.1 1.6-1.6 1.6H6.6S5.1 9 5.1 10.4v2.3S4.9 14 8.1 14Z"
          fill="#eab308"
        />
        <circle cx="6.8" cy="3.4" r="0.6" fill="#ffffff" />
        <circle cx="9.2" cy="12.6" r="0.6" fill="#ffffff" />
      </svg>
    );
  }

  // CSS purple badge
  if (lang === 'css') {
    return (
      <svg
        className="ide-svg-file-icon"
        viewBox="0 0 16 16"
        width="15"
        height="15"
        aria-hidden="true"
      >
        <rect
          x="1.8"
          y="1.8"
          width="12.4"
          height="12.4"
          rx="2.4"
          fill="#7c3aed"
        />
        <text
          x="8"
          y="10.9"
          textAnchor="middle"
          fill="#ffffff"
          fontSize="5.6"
          fontWeight="700"
          fontFamily="system-ui, sans-serif"
        >
          CSS
        </text>
      </svg>
    );
  }

  // HTML orange shield
  if (lang === 'html') {
    return (
      <svg
        className="ide-svg-file-icon"
        viewBox="0 0 16 16"
        width="15"
        height="15"
        aria-hidden="true"
      >
        <path d="M2.6 2h10.8l-1 10.4L8 14l-4.4-1.6L2.6 2Z" fill="#ea580c" />
        <text
          x="8"
          y="10.7"
          textAnchor="middle"
          fill="#ffffff"
          fontSize="7.8"
          fontWeight="800"
          fontFamily="system-ui, sans-serif"
        >
          5
        </text>
      </svg>
    );
  }

  // Rust
  if (lang === 'rust') {
    return (
      <svg
        className="ide-svg-file-icon"
        viewBox="0 0 16 16"
        width="15"
        height="15"
        aria-hidden="true"
      >
        <circle cx="8" cy="8" r="6" fill="#c2593f" />
        <text
          x="8"
          y="11"
          textAnchor="middle"
          fill="#ffffff"
          fontSize="7.4"
          fontWeight="800"
          fontFamily="system-ui, sans-serif"
        >
          RS
        </text>
      </svg>
    );
  }

  // C / C++ / CUDA
  if (lang === 'cpp' || lang === 'c' || lang === 'cuda') {
    const fill = lang === 'cuda' ? '#16a34a' : '#2563eb';
    const txt = lang === 'cuda' ? 'CU' : lang === 'cpp' ? 'C+' : 'C';
    return (
      <svg
        className="ide-svg-file-icon"
        viewBox="0 0 16 16"
        width="15"
        height="15"
        aria-hidden="true"
      >
        <rect x="1.8" y="1.8" width="12.4" height="12.4" rx="2.4" fill={fill} />
        <text
          x="8"
          y="11"
          textAnchor="middle"
          fill="#ffffff"
          fontSize="6.8"
          fontWeight="700"
          fontFamily="system-ui, sans-serif"
        >
          {txt}
        </text>
      </svg>
    );
  }

  // JSON / YAML / TOML config
  if (lang === 'json' || lang === 'yaml' || lang === 'toml') {
    const stroke = name === 'package.json' ? '#84cc16' : '#f59e0b';
    return (
      <svg
        className="ide-svg-file-icon"
        viewBox="0 0 16 16"
        width="15"
        height="15"
        fill="none"
        stroke={stroke}
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M5.6 3.2C4.2 3.2 4 4.2 4 5.4v1.2c0 .8-.5 1.4-1.2 1.4.7 0 1.2.6 1.2 1.4v1.2c0 1.2.2 2.2 1.6 2.2" />
        <path d="M10.4 3.2c1.4 0 1.6 1 1.6 2.2v1.2c0 .8.5 1.4 1.2 1.4-.7 0-1.2.6-1.2 1.4v1.2c0 1.2-.2 2.2-1.6 2.2" />
      </svg>
    );
  }

  // Markdown info circle (like VS Code Material Icon Theme README.md)
  if (lang === 'markdown') {
    return (
      <svg
        className="ide-svg-file-icon"
        viewBox="0 0 16 16"
        width="15"
        height="15"
        aria-hidden="true"
      >
        <circle cx="8" cy="8" r="6" fill="#38bdf8" />
        <circle cx="8" cy="5.2" r="0.9" fill="#0f172a" />
        <rect x="7.2" y="7" width="1.6" height="4.4" rx="0.6" fill="#0f172a" />
      </svg>
    );
  }

  // Default clean file glyph
  return (
    <svg
      className="ide-svg-file-icon"
      viewBox="0 0 16 16"
      width="15"
      height="15"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.25"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3.5 2.2h6l3 3v8.6a.8.8 0 0 1-.8.8H4.3a.8.8 0 0 1-.8-.8V2.2Z" />
      <path d="M9.5 2.2v3h3" />
    </svg>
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
