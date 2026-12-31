import React, { lazy, Suspense, useState, type CSSProperties } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { readTheme, type Theme } from './app/app-storage';
import { LaunchSplash } from './app/LaunchSplash';
import { hydrateEpubCoverStore } from './ebook/epub-cover-store';
import {
  applyThemePaletteToDocument,
  loadThemePaletteConfig,
} from './ui/theme-engine';
import { parseStandaloneWorkspaceFromSearch } from './app/workspace-window';
import type {
  TerminalCliPreset,
  TerminalCodeLabLanguage,
  TerminalShellType,
  TerminalTabKind,
} from './terminal/terminal-types';
import './ui/layers.css';
import './ui/tokens/palette.css';
import './ui/tokens/semantic.css';
import './ui/tokens/themes.css';
import './styles.css';
import './app/app-frame.css';
import './ebook/ebook-shelf-layout.css';
import './knowledge/knowledge-surface.css';
import './media/topbar-mini-player.css';
import './themes-extended.css';
import './ui/theme-unified-bridge.css';
import './ebook/ebook-tactile-redesign.css';

const TerminalWorkspace = lazy(() => import('./terminal/TerminalWorkspace'));

function parseThemeParam(value: string | null): Theme {
  if (
    value === 'light' ||
    value === 'dark' ||
    value === 'navy' ||
    value === 'purple'
  ) {
    return value;
  }
  return readTheme();
}

function parseShellParam(value: string | null): TerminalShellType {
  if (
    value === 'powershell' ||
    value === 'wsl' ||
    value === 'bash' ||
    value === 'cmd'
  ) {
    return value;
  }
  return 'powershell';
}

function parseCliParam(value: string | null): TerminalCliPreset | undefined {
  if (
    value === 'agy' ||
    value === 'gemini' ||
    value === 'claude' ||
    value === 'codex'
  ) {
    return value;
  }
  return undefined;
}

function parseKindParam(value: string | null): TerminalTabKind {
  if (value === 'agent' || value === 'lab') return value;
  return 'shell';
}

function parseLabParam(value: string | null): TerminalCodeLabLanguage {
  if (value === 'c' || value === 'cpp' || value === 'sql' || value === 'r') {
    return value;
  }
  return 'python';
}

const searchParams = new URLSearchParams(window.location.search);
const isStandaloneTerminal = searchParams.get('window') === 'terminal';
const standaloneWorkspaceTarget = parseStandaloneWorkspaceFromSearch(
  window.location.search,
);

function Root() {
  const [initialTheme] = useState<Theme>(() => readTheme());
  if (standaloneWorkspaceTarget) {
    return <App standaloneWorkspace={standaloneWorkspaceTarget} />;
  }
  if (isStandaloneTerminal) {
    const theme = parseThemeParam(searchParams.get('theme'));
    const palette = loadThemePaletteConfig(theme);
    const resolved = applyThemePaletteToDocument(palette);
    const cwd = searchParams.get('cwd') ?? '';
    const shell = parseShellParam(searchParams.get('shell'));
    const cli = parseCliParam(searchParams.get('cli'));
    const kind = parseKindParam(searchParams.get('kind'));
    const lab = parseLabParam(searchParams.get('lab'));
    return (
      <div
        className="app-shell"
        data-theme={resolved.legacyTheme}
        data-theme-preset={palette.presetId}
        data-theme-base={palette.baseId}
        data-theme-accent={palette.accentId}
        data-theme-pairing={palette.surfacePairing ?? 'balanced'}
        data-theme-border={palette.borderContrast ?? 'standard'}
        style={resolved.cssVars as CSSProperties}
      >
        <Suspense
          fallback={
            <div className="seamind-terminal-loading">正在启动独立终端…</div>
          }
        >
          <TerminalWorkspace
            active
            standalone
            cwd={cwd}
            theme={theme}
            initialShell={shell}
            initialCli={cli}
            initialKind={kind}
            initialLabLanguage={lab}
            initialLabFileId={searchParams.get('file') ?? undefined}
          />
        </Suspense>
      </div>
    );
  }
  return (
    <>
      <LaunchSplash theme={initialTheme} />
      <App />
    </>
  );
}

async function bootstrapApp() {
  // Start background hydration immediately without blocking first paint.
  // Standalone terminal windows wait briefly so CodeLab drafts hydrate first;
  // normal workspace startup mounts instantly while lazy Lab/Reader chunks
  // reconcile with the in-flight promises.
  const codeLabHydration = import('./terminal/codelab-storage-engine').then(
    (m) => m.hydrateCodeLabStorage(),
  );
  void hydrateEpubCoverStore();

  if (isStandaloneTerminal) {
    await Promise.race([
      codeLabHydration.catch(() => undefined),
      new Promise<void>((resolve) => {
        window.setTimeout(resolve, 1200);
      }),
    ]);
  }

  // Run non-blocking cleanup for redundant localStorage translation caches after startup settles.
  window.setTimeout(() => {
    void import('./app/storage-hygiene').then((m) =>
      m.runBackgroundStorageHygiene(),
    );
  }, 2000);

  createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <Root />
    </React.StrictMode>,
  );
}

void bootstrapApp();

if (import.meta.env.DEV) {
  void import('./performance/metrics/performance-report').then(
    ({ installPerformanceReport }) => {
      const uninstall = installPerformanceReport();
      import.meta.hot?.dispose(uninstall);
    },
  );
}
