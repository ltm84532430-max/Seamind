import { memo, useEffect, useMemo, useRef, useState } from 'react';
import type { Theme } from '../../app/app-storage';
import { THEME_PALETTE_CHANGED_EVENT } from '../../ui/theme-engine';
import { prepareDocVisualRuntimeUrl } from './doc-visual-api';
import {
  composeSandboxHtmlDocument,
  readLiveDocVisualThemeTokens,
} from './doc-visual-prompts';

export interface DocVisualSandboxRendererProps {
  docPath: string;
  html: string;
  versionKey: string;
  theme: Theme;
  reloadNonce: number;
  repairing: boolean;
  onRequestRepair?: (errorMessage: string) => void;
}

export const DocVisualSandboxRenderer = memo(function DocVisualSandboxRenderer({
  docPath,
  html,
  versionKey,
  theme,
  reloadNonce,
  repairing,
  onRequestRepair,
}: DocVisualSandboxRendererProps) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [frameUrl, setFrameUrl] = useState<string>('');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [runtimeError, setRuntimeError] = useState<string | null>(null);
  const [scriptReady, setScriptReady] = useState(false);
  const readyRef = useRef(false);
  const watchdogRef = useRef<number | null>(null);

  // Snapshot initial theme tokens when preparing the runtime HTML file;
  // subsequent theme changes sync live via postMessage without resetting UI state.
  const initialTokens = useMemo(
    () => readLiveDocVisualThemeTokens(theme),
    [versionKey, reloadNonce],
  );

  const composedHtml = useMemo(
    () => composeSandboxHtmlDocument(html, initialTokens),
    [html, initialTokens],
  );

  // Materialize the composed HTML to an asset-scoped runtime file so inline <script>
  // executes cleanly under Tauri's strict parent CSP while staying isolated via sandbox="allow-scripts".
  useEffect(() => {
    let alive = true;
    let revokeFn: (() => void) | undefined;
    readyRef.current = false;
    setScriptReady(false);
    setRuntimeError(null);
    setLoadError(null);
    if (watchdogRef.current !== null) {
      window.clearTimeout(watchdogRef.current);
      watchdogRef.current = null;
    }

    void prepareDocVisualRuntimeUrl({
      docPath,
      versionId: versionKey,
      composedHtml,
      cacheBust: reloadNonce,
    })
      .then((res) => {
        if (!alive) {
          res.revoke?.();
          return;
        }
        revokeFn = res.revoke;
        setFrameUrl(res.url);
      })
      .catch((err: unknown) => {
        if (!alive) return;
        setLoadError(
          err instanceof Error ? err.message : '无法加载交互沙箱运行文件',
        );
      });

    return () => {
      alive = false;
      if (watchdogRef.current !== null) {
        window.clearTimeout(watchdogRef.current);
        watchdogRef.current = null;
      }
      revokeFn?.();
    };
  }, [docPath, versionKey, composedHtml, reloadNonce]);

  // Live theme sync into sandbox without reloading iframe state
  useEffect(() => {
    const pushTheme = () => {
      const win = iframeRef.current?.contentWindow;
      if (!win) return;
      const tokens = readLiveDocVisualThemeTokens(theme);
      win.postMessage({ type: 'seamind-doc-visual-theme', tokens }, '*');
    };
    pushTheme();
    window.addEventListener(THEME_PALETTE_CHANGED_EVENT, pushTheme);
    return () =>
      window.removeEventListener(THEME_PALETTE_CHANGED_EVENT, pushTheme);
  }, [theme]);

  // Listen for sandbox ready-handshake & runtime errors strictly from this iframe
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== iframeRef.current?.contentWindow) return;
      const payload = event.data as {
        type?: string;
        message?: string;
        controls?: number;
      } | null;
      if (!payload?.type) return;
      if (payload.type === 'seamind-doc-visual-ready') {
        readyRef.current = true;
        setScriptReady(true);
        if (watchdogRef.current !== null) {
          window.clearTimeout(watchdogRef.current);
          watchdogRef.current = null;
        }
      } else if (
        payload.type === 'seamind-doc-visual-error' &&
        payload.message
      ) {
        setRuntimeError(String(payload.message).slice(0, 320));
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  const handleIframeLoad = () => {
    const win = iframeRef.current?.contentWindow;
    if (win) {
      const tokens = readLiveDocVisualThemeTokens(theme);
      win.postMessage({ type: 'seamind-doc-visual-theme', tokens }, '*');
    }
    if (watchdogRef.current !== null) {
      window.clearTimeout(watchdogRef.current);
    }
    watchdogRef.current = window.setTimeout(() => {
      watchdogRef.current = null;
      if (!readyRef.current) {
        setRuntimeError(
          '交互脚本未完成初始化（可能存在语法/逻辑中断），点击「自动修复」可重新生成可用版本',
        );
      }
    }, 2200);
  };

  const displayError = loadError || runtimeError;

  return (
    <div className="doc-visual-sandbox-wrap">
      {displayError && (
        <div className="doc-visual-runtime-bar" role="alert">
          <span className="doc-visual-runtime-msg" title={displayError}>
            沙箱异常：{displayError}
          </span>
          <div className="doc-visual-runtime-actions">
            {onRequestRepair && (
              <button
                type="button"
                className="doc-visual-runtime-btn is-accent"
                disabled={repairing}
                onClick={() => onRequestRepair(displayError)}
              >
                {repairing ? '修复中…' : '自动修复'}
              </button>
            )}
            <button
              type="button"
              className="doc-visual-runtime-btn"
              onClick={() => {
                setLoadError(null);
                setRuntimeError(null);
              }}
            >
              忽略
            </button>
          </div>
        </div>
      )}
      {frameUrl ? (
        <iframe
          key={`${versionKey}:${reloadNonce}:${frameUrl}`}
          ref={iframeRef}
          title="文档交互可视化画布"
          className={`doc-visual-iframe${scriptReady ? ' is-ready' : ''}`}
          sandbox="allow-scripts"
          referrerPolicy="no-referrer"
          src={frameUrl}
          onLoad={handleIframeLoad}
        />
      ) : (
        <div className="doc-visual-loading-state">正在准备交互画布…</div>
      )}
    </div>
  );
});
