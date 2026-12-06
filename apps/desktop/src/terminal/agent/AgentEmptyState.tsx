import { memo } from 'react';
import { normalizeDisplayPath } from '../terminal-alacritty';
import { AlertTriangleIcon, SparkCpuIcon } from './AgentIcons';
import { SeamindAsciiBook } from './SeamindAsciiBook';

export interface AgentEmptyStateProps {
  activeEngineTitle: string;
  engineModeLabel: string;
  cwd: string;
  compact?: boolean;
  showFullWorld?: boolean;
  mcpToolCount: number | null;
  mcpReady: boolean;
  detectedPaneError: boolean;
  onInsertPrompt: (text: string) => void;
  onRunCommand: (command: string) => void;
  onOpenModelModal: () => void;
  onOpenCommandPalette?: () => void;
}

export const AgentEmptyState = memo(function AgentEmptyState({
  activeEngineTitle,
  engineModeLabel,
  cwd,
  compact = false,
  showFullWorld = false,
  mcpToolCount,
  mcpReady,
  detectedPaneError,
  onInsertPrompt,
  onRunCommand,
  onOpenModelModal,
}: AgentEmptyStateProps) {
  const displayPath = normalizeDisplayPath(cwd || '.');

  return (
    <section
      className={`ag-empty${compact ? ' is-compact' : ''}${showFullWorld ? ' is-over-world' : ''}`}
      aria-label="空白会话引导"
    >
      {!showFullWorld && (
        <div className="ag-empty-ascii-hero">
          <SeamindAsciiBook variant="hero" compact={compact} />
        </div>
      )}

      <div className="ag-empty-head">
        <div className="ag-empty-brand">
          <div className="ag-empty-titles">
            <h2 className="ag-empty-title">
              {compact
                ? 'Seamind Agent'
                : showFullWorld
                  ? 'What’s on your mind?'
                  : 'Seamind Research Agent'}
            </h2>
            <p className="ag-empty-subtitle">
              {compact
                ? '使用下方 ··· 展开指令与上下文工具'
                : showFullWorld
                  ? 'Seamind Research Agent · 书海与思想之海 · 点击 ··· 展开指令与上下文'
                  : '从书本、数据与实验出发 · 点击下方 ··· 展开全部研究指令与上下文'}
            </p>
          </div>
        </div>

        {!compact && (
          <div className="ag-empty-meta" aria-label="当前工作区状态">
            <button
              type="button"
              className="ag-empty-meta-pill is-interactive"
              onClick={onOpenModelModal}
              title="切换模型与协同内核 (Ctrl+M)"
            >
              <SparkCpuIcon size={13} />
              <span>{activeEngineTitle}</span>
              <span className="ag-empty-meta-dim">{engineModeLabel}</span>
            </button>
            <button
              type="button"
              className="ag-empty-meta-pill is-interactive"
              onClick={() => onRunCommand('/mcp')}
              title="查看当前 MCP 工具通道状态"
            >
              <span
                className={`ag-status-dot${mcpReady ? ' is-ready' : ' is-muted'}`}
                aria-hidden="true"
              />
              <span>
                MCP{' '}
                {mcpToolCount !== null
                  ? `${mcpToolCount} tools`
                  : mcpReady
                    ? '已就绪'
                    : '未提供'}
              </span>
            </button>
            <span className="ag-empty-meta-path" title={cwd || '.'}>
              {displayPath}
            </span>
          </div>
        )}
      </div>

      {detectedPaneError && (
        <div className="ag-empty-alert">
          <span className="ag-empty-alert-text">
            <AlertTriangleIcon size={14} />
            <span>检测到相邻终端或实验本存在报错输出</span>
          </span>
          <button
            type="button"
            className="ag-inline-btn is-warning"
            onClick={() =>
              onInsertPrompt('/exec #last-error 诊断报错并给出修复方案')
            }
          >
            附带 #last-error 诊断
          </button>
        </div>
      )}
    </section>
  );
});
