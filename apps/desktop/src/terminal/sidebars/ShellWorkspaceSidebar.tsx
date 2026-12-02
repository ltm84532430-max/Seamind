import { memo } from 'react';
import type {
  TerminalCliPreset,
  TerminalShellOption,
  TerminalTab,
  WslDistroInfo,
  WslDistroScanResult,
} from '../terminal-types';

export interface CliPresetItem {
  id: TerminalCliPreset;
  label: string;
  desc: string;
}

export interface ShellWorkspaceSidebarProps {
  shellTabs: TerminalTab[];
  activeTabId: string;
  shells: TerminalShellOption[];
  cliPresets: readonly CliPresetItem[];
  wslScan: WslDistroScanResult | null;
  wslScanning: boolean;
  wslTerminating: string | null;
  wslStartInHome: boolean;
  tabLimitReached: boolean;
  drawerOpen: boolean;
  onCreateShellTab: (
    shellId: TerminalShellOption['id'],
    cliId?: TerminalCliPreset,
  ) => void;
  onLaunchWslDistro: (distro: WslDistroInfo) => void;
  onTerminateWslDistro: (distroName: string) => void;
  onRefreshWslDistros: () => void;
  onToggleWslStartInHome: (startInHome: boolean) => void;
  onOpenLinuxStudyDrawer: () => void;
  onSelectTab: (tabId: string) => void;
  onToggleCommandDrawer: () => void;
}

function distroFamilyTag(family: string): string {
  switch (family) {
    case 'ubuntu':
      return 'UBU';
    case 'debian':
      return 'DEB';
    case 'kali':
      return 'KALI';
    case 'arch':
      return 'ARCH';
    case 'fedora':
      return 'FED';
    case 'alpine':
      return 'ALP';
    case 'opensuse':
      return 'SUSE';
    case 'nixos':
      return 'NIX';
    default:
      return 'LNX';
  }
}

export const ShellWorkspaceSidebar = memo(function ShellWorkspaceSidebar({
  shellTabs,
  activeTabId,
  shells,
  cliPresets,
  wslScan,
  wslScanning,
  wslTerminating,
  wslStartInHome,
  tabLimitReached,
  drawerOpen,
  onCreateShellTab,
  onLaunchWslDistro,
  onTerminateWslDistro,
  onRefreshWslDistros,
  onToggleWslStartInHome,
  onOpenLinuxStudyDrawer,
  onSelectTab,
  onToggleCommandDrawer,
}: ShellWorkspaceSidebarProps) {
  const allDistros = wslScan?.distros ?? [];
  const userDistros = allDistros.filter((d) => !d.isSystem);
  const hiddenSystemCount = allDistros.length - userDistros.length;

  return (
    <div className="terminal-rail-section">
      <div className="terminal-rail-group-head">
        <span>活跃终端会话 ({shellTabs.length})</span>
        <button
          type="button"
          className="terminal-rail-mini-btn is-accent"
          disabled={tabLimitReached}
          onClick={() => onCreateShellTab('powershell')}
        >
          + 新建终端
        </button>
      </div>
      <div className="terminal-rail-session-list">
        {shellTabs.map((t) => (
          <div
            key={t.id}
            className={`terminal-rail-session-item${t.id === activeTabId ? ' is-active' : ''}`}
          >
            <button
              type="button"
              className="terminal-rail-session-main"
              onClick={() => onSelectTab(t.id)}
              title={
                t.wslDistro
                  ? `WSL Linux · ${t.wslDistro}${t.wslStartInHome ? ' (~)' : ''}`
                  : t.title
              }
            >
              <span className="option-badge">
                {t.wslDistro ? 'LINUX' : t.shell.toUpperCase()}
              </span>
              <span className="terminal-rail-session-name">{t.title}</span>
            </button>
          </div>
        ))}
      </div>

      {/* WSL Linux 发行版自动扫描与一键进入 */}
      <div className="wsl-distro-section" aria-label="WSL Linux 发行版">
        <div className="wsl-panel-head">
          <div className="wsl-panel-title">
            <span>WSL Linux</span>
            {userDistros.length > 0 && (
              <span className="wsl-panel-count">{userDistros.length}</span>
            )}
          </div>
          <div className="wsl-panel-controls">
            <div
              className="wsl-cwd-seg"
              role="group"
              aria-label="Linux 启动目录"
            >
              <button
                type="button"
                className={wslStartInHome ? 'is-active' : ''}
                title="进入 Linux 原生主目录 (~)，文件系统快且适合学习 Linux 命令"
                onClick={() => onToggleWslStartInHome(true)}
              >
                ~
              </button>
              <button
                type="button"
                className={!wslStartInHome ? 'is-active' : ''}
                title="进入映射后的当前 Windows 工作区目录 (/mnt/...)"
                onClick={() => onToggleWslStartInHome(false)}
              >
                工作区
              </button>
            </div>
            <button
              type="button"
              className="wsl-refresh-btn"
              disabled={wslScanning}
              title="重新扫描本机已安装的 WSL Linux 发行版"
              aria-label="重新扫描 WSL 发行版"
              onClick={onRefreshWslDistros}
            >
              <svg
                className={wslScanning ? 'is-spinning' : ''}
                viewBox="0 0 16 16"
                width="12"
                height="12"
                fill="none"
                aria-hidden="true"
              >
                <path
                  d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9L13.5 2.5m0 0v4m0-4h-4"
                  stroke="currentColor"
                  strokeWidth="1.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
          </div>
        </div>

        {wslScanning && !wslScan ? (
          <div className="wsl-distro-empty">
            正在自动扫描已安装的 Linux 发行版…
          </div>
        ) : userDistros.length > 0 ? (
          <>
            <div className="wsl-distro-list">
              {userDistros.map((distro) => {
                const isStopping = wslTerminating === distro.name;
                return (
                  <div
                    key={distro.name}
                    className={`wsl-distro-card${distro.isRunning ? ' is-running' : ''}`}
                  >
                    <button
                      type="button"
                      className="wsl-distro-launch"
                      disabled={tabLimitReached || isStopping}
                      title={`点击直接进入 ${distro.name} 交互式 Linux 终端（WSL${distro.version} · ${wslStartInHome ? '主目录 ~' : '当前工作区'}）`}
                      onClick={() => onLaunchWslDistro(distro)}
                    >
                      <span
                        className={`wsl-status-dot${distro.isRunning ? ' is-running' : ''}`}
                        aria-hidden="true"
                      />
                      <span
                        className={`wsl-family-tag is-${distro.family}`}
                        aria-hidden="true"
                      >
                        {distroFamilyTag(distro.family)}
                      </span>
                      <span className="wsl-distro-body">
                        <span className="wsl-distro-name-row">
                          <span className="wsl-distro-name">{distro.name}</span>
                          {distro.isDefault && (
                            <span className="wsl-default-tag">默认</span>
                          )}
                        </span>
                        <span className="wsl-distro-meta">
                          WSL{distro.version} ·{' '}
                          {distro.isRunning ? '运行中' : '点击进入'}
                        </span>
                      </span>
                      <span className="wsl-enter-arrow" aria-hidden="true">
                        →
                      </span>
                    </button>
                    {distro.isRunning && (
                      <button
                        type="button"
                        className="wsl-stop-btn"
                        disabled={isStopping}
                        title={`停止 ${distro.name} 以释放内存（wsl --terminate）`}
                        aria-label={`停止 ${distro.name}`}
                        onClick={() => onTerminateWslDistro(distro.name)}
                      >
                        {isStopping ? '…' : '■'}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
            {hiddenSystemCount > 0 && (
              <div className="wsl-hidden-hint">
                已自动过滤 {hiddenSystemCount} 个 Docker / 系统容器分发
              </div>
            )}
            <button
              type="button"
              className="wsl-study-btn"
              onClick={onOpenLinuxStudyDrawer}
              title="打开交互式 Linux 常用命令速查与练习面板"
            >
              <span>Linux 命令速查与练习</span>
              <span aria-hidden="true">→</span>
            </button>
          </>
        ) : wslScan && !wslScan.wslAvailable ? (
          <div className="wsl-distro-empty">
            <span>当前未检测到 WSL 环境</span>
            {wslScan.error && <small>{wslScan.error}</small>}
          </div>
        ) : (
          <div className="wsl-distro-empty">
            <span>
              {wslScan?.error
                ? 'WSL 扫描受限或未就绪'
                : '尚未安装 Linux 发行版'}
            </span>
            <small>
              {wslScan?.error ??
                '在管理员终端运行 wsl --install -d Ubuntu 后点击右上角刷新'}
            </small>
          </div>
        )}
      </div>

      <div className="terminal-rail-group-label">启动 Shell 外壳</div>
      <div className="terminal-rail-action-grid">
        {shells.map((opt) => (
          <button
            key={opt.id}
            type="button"
            className="terminal-rail-mini-btn"
            disabled={!opt.available || tabLimitReached}
            onClick={() => onCreateShellTab(opt.id)}
            title={opt.description}
          >
            + {opt.badge}
          </button>
        ))}
      </div>

      <div className="terminal-rail-group-label">CLI 模型套娃会话 (MCP)</div>
      <div className="terminal-rail-action-grid is-three-col">
        {cliPresets.map((cli) => (
          <button
            key={cli.id}
            type="button"
            className="terminal-rail-mini-btn"
            disabled={tabLimitReached}
            onClick={() => onCreateShellTab('powershell', cli.id)}
            title={cli.desc}
          >
            {cli.label}
          </button>
        ))}
      </div>

      <div className="terminal-rail-group-label">命令速查与知识动作</div>
      <button
        type="button"
        className="terminal-rail-full-btn"
        onClick={onToggleCommandDrawer}
      >
        {drawerOpen ? '收起命令工具抽屉' : '打开命令工具抽屉'}
      </button>
    </div>
  );
});
