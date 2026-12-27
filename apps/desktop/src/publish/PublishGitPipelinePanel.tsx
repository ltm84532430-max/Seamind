import { useMemo, useState } from 'react';
import type {
  PublishGitActionKind,
  PublishGitRepoState,
  PublishGitStep,
} from './publish-types';

export interface PublishGitPipelinePanelProps {
  repoBound: boolean;
  owner: string;
  repo: string;
  branch: string;
  siteEnabled: boolean;
  hasItems: boolean;
  secretBlocked: boolean;
  commitDraft: string;
  commitPlaceholder: string;
  onChangeCommitDraft: (value: string) => void;
  gitState: PublishGitRepoState | null;
  inspectBusy: boolean;
  actionBusy: string | null;
  syncBusy: boolean;
  lastSteps: PublishGitStep[];
  lastError: {
    message: string;
    errorCode?: string | null;
    missingWorkflowScope?: boolean;
  } | null;
  onRefreshInspect: () => void;
  onRunGitAction: (
    action: PublishGitActionKind,
    opts?: { skipWorkflow?: boolean },
  ) => void;
  onRunFullPipeline: (opts?: { skipWorkflow?: boolean }) => void;
  onOpenRepoSettings: () => void;
}

interface CanonicalStage {
  id: string;
  index: string;
  label: string;
  defaultCommand: string;
}

const CANONICAL_STAGES: CanonicalStage[] = [
  {
    id: 'auth',
    index: '01',
    label: '鉴权与权限校验',
    defaultCommand: 'GET /user (X-OAuth-Scopes)',
  },
  {
    id: 'init',
    index: '02',
    label: '初始化仓库与远端',
    defaultCommand: 'git init && git remote origin',
  },
  {
    id: 'fetch',
    index: '03',
    label: '拉取并对齐远端',
    defaultCommand: 'git fetch --prune origin',
  },
  {
    id: 'stage',
    index: '04',
    label: '生成文件并暂存',
    defaultCommand: 'generate && git add -A',
  },
  {
    id: 'commit',
    index: '05',
    label: '创建本地提交',
    defaultCommand: 'git commit -m "..."',
  },
  {
    id: 'push',
    index: '06',
    label: '推送与 Pages 部署',
    defaultCommand: 'git push -u origin <branch>',
  },
];

function authSourceLabel(source: string): string {
  switch (source) {
    case 'gh_cli':
      return 'gh CLI';
    case 'pat':
      return 'Personal Access Token';
    case 'env':
      return '环境变量 Token';
    default:
      return '未登录';
  }
}

function stepStatusLabel(status: string): string {
  switch (status) {
    case 'ok':
      return '完成';
    case 'warn':
      return '提示';
    case 'error':
      return '失败';
    case 'skipped':
      return '跳过';
    default:
      return '待执行';
  }
}

function statusCodeLabel(code: string): string {
  switch (code) {
    case 'A':
      return '新增';
    case 'M':
      return '修改';
    case 'D':
      return '删除';
    case 'R':
      return '重命名';
    case '?':
      return '未跟踪';
    default:
      return code;
  }
}

export function PublishGitPipelinePanel({
  repoBound,
  owner,
  repo,
  branch,
  siteEnabled,
  hasItems,
  secretBlocked,
  commitDraft,
  commitPlaceholder,
  onChangeCommitDraft,
  gitState,
  inspectBusy,
  actionBusy,
  syncBusy,
  lastSteps,
  lastError,
  onRefreshInspect,
  onRunGitAction,
  onRunFullPipeline,
  onOpenRepoSettings,
}: PublishGitPipelinePanelProps) {
  const [confirmReset, setConfirmReset] = useState(false);

  const busy = syncBusy || Boolean(actionBusy);
  const effectiveBranch = gitState?.branch || branch || 'main';

  const missingWorkflowWarning = Boolean(
    (siteEnabled &&
      gitState &&
      gitState.authSource !== 'none' &&
      !gitState.isFineGrainedToken &&
      !gitState.hasWorkflowScope) ||
    lastError?.missingWorkflowScope ||
    lastError?.errorCode === 'missing_workflow_scope',
  );

  const stageRows = useMemo(() => {
    const byId = new Map<string, PublishGitStep>();
    for (const st of lastSteps) {
      if (st.id === 'remote') {
        const existing = byId.get('init');
        if (existing) {
          byId.set('init', {
            ...existing,
            detail: `${existing.detail} · ${st.detail}`,
            durationMs: existing.durationMs + st.durationMs,
            status:
              existing.status === 'error' || st.status === 'error'
                ? 'error'
                : existing.status,
          });
        } else {
          byId.set('init', st);
        }
        continue;
      }
      if (st.id === 'pages') {
        const existing = byId.get('push');
        if (existing && existing.status === 'ok') {
          byId.set('push', {
            ...existing,
            detail: `${existing.detail} · ${st.detail}`,
            durationMs: existing.durationMs + st.durationMs,
          });
          continue;
        }
      }
      byId.set(st.id, st);
    }

    const rows = CANONICAL_STAGES.map((stage) => {
      const matched = byId.get(stage.id);
      if (matched) {
        return {
          index: stage.index,
          id: stage.id,
          label: matched.label || stage.label,
          command: matched.command || stage.defaultCommand,
          status: matched.status,
          detail: matched.detail,
          durationMs: matched.durationMs,
        };
      }
      // Infer baseline idle state from gitState when no run has occurred yet
      let inferredStatus = 'idle';
      let inferredDetail = '尚未运行';
      if (gitState) {
        if (stage.id === 'auth') {
          if (gitState.authSource === 'none') {
            inferredStatus = 'warn';
            inferredDetail = '尚未连接 GitHub 账号';
          } else if (missingWorkflowWarning) {
            inferredStatus = 'warn';
            inferredDetail = `当前令牌（${authSourceLabel(gitState.authSource)}）缺少 workflow 权限`;
          } else {
            inferredStatus = 'ok';
            inferredDetail = `${gitState.authLogin ?? owner}（${authSourceLabel(gitState.authSource)}）已就绪`;
          }
        } else if (stage.id === 'init') {
          inferredStatus = gitState.isInitialized ? 'ok' : 'idle';
          inferredDetail = gitState.isInitialized
            ? `已初始化（分支 ${effectiveBranch}${gitState.remoteUrl ? ' · origin 已配置' : ''}）`
            : '尚未初始化本地发布镜像 .git';
        } else if (stage.id === 'fetch') {
          inferredStatus = gitState.hasRemoteTracking ? 'ok' : 'idle';
          inferredDetail = gitState.hasRemoteTracking
            ? `远端 origin/${effectiveBranch} 已追踪（领先 ${gitState.ahead} / 落后 ${gitState.behind}）`
            : '尚未拉取远端引用或远端为空仓库';
        } else if (stage.id === 'stage') {
          const total =
            gitState.stagedFiles.length + gitState.unstagedFiles.length;
          inferredDetail =
            total > 0
              ? `工作区有 ${total} 项未提交变更`
              : '等待生成发布文件并暂存';
        } else if (stage.id === 'commit') {
          inferredStatus = gitState.headHash ? 'ok' : 'idle';
          inferredDetail = gitState.headHash
            ? `当前 HEAD：${gitState.headHash}${gitState.headSubject ? ` · ${gitState.headSubject}` : ''}`
            : '尚无本地提交';
        } else if (stage.id === 'push') {
          if (gitState.ahead > 0) {
            inferredStatus = 'warn';
            inferredDetail = `本地有 ${gitState.ahead} 个提交尚未推送到 origin/${effectiveBranch}`;
          } else if (gitState.hasRemoteTracking && gitState.headHash) {
            inferredStatus = 'ok';
            inferredDetail = `已与远端 origin/${effectiveBranch} 保持同步`;
          } else {
            inferredDetail = '等待首次推送到 GitHub';
          }
        }
      }
      return {
        index: stage.index,
        id: stage.id,
        label: stage.label,
        command: stage.defaultCommand.replace('<branch>', effectiveBranch),
        status: inferredStatus,
        detail: inferredDetail,
        durationMs: 0,
      };
    });

    // Include auxiliary steps such as clean_workflow or reset when they ran
    for (const st of lastSteps) {
      if (
        ![
          'auth',
          'init',
          'remote',
          'fetch',
          'stage',
          'commit',
          'push',
          'pages',
        ].includes(st.id)
      ) {
        rows.splice(3, 0, {
          index: '··',
          id: st.id,
          label: st.label,
          command: st.command,
          status: st.status,
          detail: st.detail,
          durationMs: st.durationMs,
        });
      }
    }

    return rows;
  }, [effectiveBranch, gitState, lastSteps, missingWorkflowWarning, owner]);

  const allStatusFiles = useMemo(() => {
    if (!gitState) return [];
    return [...gitState.stagedFiles, ...gitState.unstagedFiles];
  }, [gitState]);

  return (
    <div className="pub-tab-panel pub-git-panel">
      {!repoBound && (
        <div className="pub-alert-line is-warn">
          <div className="pub-alert-head">
            <strong>尚未绑定目标 GitHub 仓库</strong>
            <button
              type="button"
              className="pub-inline-link"
              onClick={onOpenRepoSettings}
            >
              去创建或绑定仓库 →
            </button>
          </div>
          <span>
            绑定仓库后，Seamind 会为该项目自动维护独立的 Git
            发布镜像与完整提交推送流水线。
          </span>
        </div>
      )}

      {gitState && !gitState.gitInstalled && (
        <div className="pub-alert-line is-danger">
          <strong>未检测到本机 Git 可执行文件</strong>
          <span>
            请先安装 Git for Windows 并确保 <code>git</code> 已加入系统 PATH。
          </span>
        </div>
      )}

      {missingWorkflowWarning && (
        <div className="pub-alert-line is-danger">
          <div className="pub-alert-head">
            <strong>
              推送拦截原因：当前 GitHub 令牌缺少 <code>workflow</code> 权限
            </strong>
          </div>
          <span>
            在线知识站会自动生成 <code>.github/workflows/deploy-site.yml</code>
            。当前 {authSourceLabel(
              gitState?.authSource ?? 'gh_cli',
            )} 令牌仅有{' '}
            <code>
              {(gitState?.tokenScopes ?? []).length > 0
                ? gitState!.tokenScopes.join(', ')
                : 'repo'}
            </code>
            ，不含 <code>workflow</code>，因此 GitHub 会拒绝包含该文件的推送
            {gitState?.localUnpushedHasWorkflow
              ? '（且本地未推送提交已包含 workflow 文件）'
              : ''}
            。任选下方一种方式即可立刻解决：
          </span>
          <div className="pub-git-fix-actions">
            {gitState?.canRefreshGhWorkflow ? (
              <button
                type="button"
                className="pub-ink-cta is-compact"
                disabled={busy}
                onClick={() => onRunGitAction('grant_workflow_scope')}
              >
                {actionBusy === 'grant_workflow_scope'
                  ? '正在启动授权终端…'
                  : '① 一键补充 workflow 权限（推荐 · 启用自动部署）'}
              </button>
            ) : (
              <button
                type="button"
                className="pub-ghost-btn is-strong"
                onClick={onOpenRepoSettings}
              >
                ① 去更换包含 workflow 权限的 PAT
              </button>
            )}
            <button
              type="button"
              className="pub-ghost-btn"
              disabled={busy || !repoBound || !hasItems || secretBlocked}
              onClick={() => onRunFullPipeline({ skipWorkflow: true })}
            >
              {syncBusy
                ? '正在推送…'
                : '② 跳过 Workflow 立即推送全部内容（自动清理卡住的历史）'}
            </button>
          </div>
        </div>
      )}

      {lastError && !missingWorkflowWarning && (
        <div className="pub-alert-line is-danger">
          <div className="pub-alert-head">
            <strong>最近一次 Git 流水线未完成</strong>
            {lastError.errorCode && (
              <span className="pub-pastel-tag is-missing">
                {lastError.errorCode}
              </span>
            )}
          </div>
          <span className="pub-git-error-text">{lastError.message}</span>
        </div>
      )}

      {/* Preflight Environment & Repository Health Strip */}
      <div className="pub-band">
        <div className="pub-band-head">
          <div>
            <h3>Git 镜像仓库体检</h3>
            <span>
              {gitState?.gitVersion ?? '正在检测本机 Git 环境…'} ·
              隔离镜像目录执行，不修改本地原文件
            </span>
          </div>
          <div className="pub-git-head-actions">
            <button
              type="button"
              className="pub-text-action"
              disabled={inspectBusy || busy}
              onClick={onRefreshInspect}
            >
              {inspectBusy ? '体检中…' : '刷新体检'}
            </button>
            {repoBound && (
              <button
                type="button"
                className="pub-text-action"
                disabled={busy}
                onClick={() => onRunGitAction('open_mirror')}
              >
                打开镜像目录
              </button>
            )}
          </div>
        </div>

        <div className="pub-git-health-grid">
          <div className="pub-git-health-cell">
            <span className="pub-kpi-label">本地仓库</span>
            <div className="pub-git-health-main">
              <span
                className={`pub-status-dot ${gitState?.isInitialized ? 'is-unchanged' : 'is-added'}`}
              />
              <strong>
                {gitState?.isInitialized ? '已初始化 (.git)' : '未初始化'}
              </strong>
            </div>
            <span className="pub-kpi-sub">
              分支 <code>{effectiveBranch}</code>
              {gitState?.headHash
                ? ` · HEAD ${gitState.headHash}`
                : ' · 无提交'}
            </span>
          </div>

          <div className="pub-git-health-cell">
            <span className="pub-kpi-label">远端同步</span>
            <div className="pub-git-health-main">
              <span
                className={`pub-status-dot ${
                  !repoBound
                    ? 'is-missing'
                    : (gitState?.ahead ?? 0) > 0 || (gitState?.behind ?? 0) > 0
                      ? 'is-modified'
                      : 'is-unchanged'
                }`}
              />
              <strong>
                {!repoBound
                  ? '未绑定'
                  : gitState?.hasRemoteTracking
                    ? `↑ ${gitState.ahead} 待推 · ↓ ${gitState.behind} 落后`
                    : (gitState?.ahead ?? 0) > 0
                      ? `本地 ${gitState!.ahead} 提交待首次推送`
                      : '待首次推送'}
              </strong>
            </div>
            <span className="pub-kpi-sub">
              {repoBound ? `${owner}/${repo}` : '请先绑定目标仓库'}
            </span>
          </div>

          <div className="pub-git-health-cell">
            <span className="pub-kpi-label">鉴权与权限</span>
            <div className="pub-git-health-main">
              <span
                className={`pub-status-dot ${
                  !gitState || gitState.authSource === 'none'
                    ? 'is-missing'
                    : missingWorkflowWarning
                      ? 'is-modified'
                      : 'is-unchanged'
                }`}
              />
              <strong>
                {gitState
                  ? `${gitState.authLogin ?? 'GitHub'} · ${authSourceLabel(gitState.authSource)}`
                  : '检测中…'}
              </strong>
            </div>
            <div className="pub-git-scope-row">
              {gitState?.isFineGrainedToken ? (
                <span className="pub-pastel-tag is-unchanged">
                  Fine-Grained PAT
                </span>
              ) : (
                <>
                  <span
                    className={`pub-pastel-tag ${gitState?.hasRepoScope ? 'is-unchanged' : 'is-missing'}`}
                  >
                    repo {gitState?.hasRepoScope ? '✓' : '✕'}
                  </span>
                  <span
                    className={`pub-pastel-tag ${gitState?.hasWorkflowScope ? 'is-unchanged' : 'is-modified'}`}
                  >
                    workflow {gitState?.hasWorkflowScope ? '✓' : '缺'}
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="pub-git-health-cell">
            <span className="pub-kpi-label">提交身份与工作区</span>
            <div className="pub-git-health-main">
              <strong>{gitState?.userName || owner || '未配置'}</strong>
            </div>
            <span className="pub-kpi-sub">
              {allStatusFiles.length > 0
                ? `暂存 ${gitState?.stagedFiles.length ?? 0} · 未暂存 ${gitState?.unstagedFiles.length ?? 0}`
                : gitState?.userEmail || '工作区干净'}
            </span>
          </div>
        </div>
      </div>

      {/* Full Pipeline Controls + Granular Single-Step Git Toolbar */}
      <div className="pub-band">
        <div className="pub-band-head">
          <div>
            <h3>Git 流水线操作台</h3>
            <span>
              支持一键跑完全套发布流水线，也可以按阶段单独执行 Init / Fetch /
              Pull / Stage / Commit / Push
            </span>
          </div>
        </div>

        <div className="pub-commit-line">
          <span className="pub-commit-label">提交说明</span>
          <input
            type="text"
            className="pub-underline-input"
            value={commitDraft}
            onChange={(e) => onChangeCommitDraft(e.target.value)}
            placeholder={commitPlaceholder}
          />
        </div>

        <div className="pub-git-primary-bar">
          <button
            type="button"
            className="pub-ink-cta"
            disabled={busy || !repoBound || !hasItems || secretBlocked}
            onClick={() => onRunFullPipeline({ skipWorkflow: false })}
          >
            {syncBusy
              ? '流水线运行中…'
              : siteEnabled
                ? '运行完整 Git 流水线（同步并部署）'
                : '运行完整 Git 流水线（同步到 GitHub）'}
          </button>

          {siteEnabled && (
            <button
              type="button"
              className="pub-ghost-btn"
              disabled={busy || !repoBound || !hasItems || secretBlocked}
              onClick={() => onRunFullPipeline({ skipWorkflow: true })}
              title="不写入 .github/workflows/deploy-site.yml，自动清理卡住的本地 workflow 提交并直接推送内容"
            >
              跳过 Workflow 仅推送内容
            </button>
          )}

          {gitState?.canRefreshGhWorkflow && (
            <button
              type="button"
              className="pub-ghost-btn"
              disabled={busy}
              onClick={() => onRunGitAction('grant_workflow_scope')}
            >
              {actionBusy === 'grant_workflow_scope'
                ? '启动中…'
                : '补充 workflow 权限'}
            </button>
          )}
        </div>

        <div
          className="pub-git-step-toolbar"
          role="group"
          aria-label="单步 Git 命令"
        >
          <span className="pub-git-toolbar-label">单步执行</span>
          <button
            type="button"
            className="pub-git-cmd-btn"
            disabled={busy || !repoBound}
            onClick={() => onRunGitAction('init')}
          >
            {actionBusy === 'init' ? '初始化中…' : '1. git init'}
          </button>
          <button
            type="button"
            className="pub-git-cmd-btn"
            disabled={busy || !repoBound}
            onClick={() => onRunGitAction('fetch')}
          >
            {actionBusy === 'fetch' ? '拉取中…' : '2. git fetch'}
          </button>
          <button
            type="button"
            className="pub-git-cmd-btn"
            disabled={busy || !repoBound}
            onClick={() => onRunGitAction('pull')}
          >
            {actionBusy === 'pull' ? '对齐中…' : '3. pull --rebase'}
          </button>
          <button
            type="button"
            className="pub-git-cmd-btn"
            disabled={busy || !repoBound || !hasItems || secretBlocked}
            onClick={() =>
              onRunGitAction('stage', {
                skipWorkflow: missingWorkflowWarning,
              })
            }
          >
            {actionBusy === 'stage' ? '暂存中…' : '4. 生成 & add -A'}
          </button>
          <button
            type="button"
            className="pub-git-cmd-btn"
            disabled={busy || !repoBound}
            onClick={() => onRunGitAction('commit')}
          >
            {actionBusy === 'commit' ? '提交中…' : '5. git commit'}
          </button>
          <button
            type="button"
            className="pub-git-cmd-btn"
            disabled={busy || !repoBound}
            onClick={() =>
              onRunGitAction('push', {
                skipWorkflow: false,
              })
            }
          >
            {actionBusy === 'push' ? '推送中…' : '6. git push'}
          </button>

          <span className="pub-git-toolbar-spacer" />

          {confirmReset ? (
            <span className="pub-inline-confirm">
              <button
                type="button"
                className="pub-text-action is-danger"
                disabled={busy}
                onClick={() => {
                  setConfirmReset(false);
                  onRunGitAction('reset_mirror');
                }}
              >
                确认重建镜像
              </button>
              <button
                type="button"
                className="pub-text-action"
                onClick={() => setConfirmReset(false)}
              >
                取消
              </button>
            </span>
          ) : (
            <button
              type="button"
              className="pub-text-action is-danger"
              disabled={busy || !repoBound}
              onClick={() => setConfirmReset(true)}
              title="清空本地发布镜像的 .git 历史并从远端重新初始化（绝不影响你的知识库和代码原文件）"
            >
              重建干净镜像
            </button>
          )}
        </div>
      </div>

      {/* 6-Stage Pipeline Visualization & Execution Trace */}
      <div className="pub-band">
        <div className="pub-band-head">
          <div>
            <h3>流水线执行阶段</h3>
            <span>每一步命令状态、耗时与 Git 输出诊断</span>
          </div>
        </div>

        <div className="pub-git-pipeline-list">
          {stageRows.map((row) => (
            <div
              key={`${row.id}-${row.index}`}
              className={`pub-git-stage-row is-${row.status}`}
            >
              <span className="pub-git-stage-num">{row.index}</span>
              <div className="pub-git-stage-body">
                <div className="pub-git-stage-head">
                  <strong>{row.label}</strong>
                  <code className="pub-git-stage-cmd">{row.command}</code>
                  <span className={`pub-git-stage-badge is-${row.status}`}>
                    {stepStatusLabel(row.status)}
                  </span>
                  {row.durationMs > 0 && (
                    <span className="pub-git-stage-ms">{row.durationMs}ms</span>
                  )}
                </div>
                <div className="pub-git-stage-detail">{row.detail}</div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Working Tree Status + Local Commit History */}
      <div className="pub-git-two-col">
        <div className="pub-band">
          <div className="pub-band-head">
            <div>
              <h3>工作区变更（git status）</h3>
              <span>当前镜像目录内待提交文件</span>
            </div>
            <span className="pub-kpi-sub">{allStatusFiles.length} 项</span>
          </div>
          {allStatusFiles.length === 0 ? (
            <div className="pub-muted-note">
              {gitState?.isInitialized
                ? '工作区干净，没有未提交的文件变更。'
                : '尚未初始化本地镜像仓库。'}
            </div>
          ) : (
            <div className="pub-git-file-list">
              {allStatusFiles.map((f, idx) => (
                <div
                  key={`${f.staged ? 's' : 'u'}-${f.path}-${idx}`}
                  className="pub-git-file-row"
                >
                  <span
                    className={`pub-pastel-tag ${
                      f.status === 'D'
                        ? 'is-missing'
                        : f.status === 'A' || f.status === '?'
                          ? 'is-added'
                          : 'is-modified'
                    }`}
                  >
                    {statusCodeLabel(f.status)}
                  </span>
                  <code className="pub-git-file-path">{f.path}</code>
                  <span className="pub-git-file-scope">
                    {f.staged ? '已暂存' : '未暂存'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="pub-band">
          <div className="pub-band-head">
            <div>
              <h3>提交历史（git log）</h3>
              <span>最近 12 条镜像仓库本地提交</span>
            </div>
            <span className="pub-kpi-sub">
              {gitState?.recentCommits.length ?? 0} 条
            </span>
          </div>
          {!gitState || gitState.recentCommits.length === 0 ? (
            <div className="pub-muted-note">尚无本地提交记录。</div>
          ) : (
            <div className="pub-git-commit-list">
              {gitState.recentCommits.map((c) => (
                <div key={c.hash} className="pub-git-commit-row">
                  <code className="pub-history-hash">{c.shortHash}</code>
                  <div className="pub-git-commit-main">
                    <span className="pub-git-commit-subject">{c.subject}</span>
                    <span className="pub-git-commit-meta">
                      {c.author} · {c.date}
                    </span>
                  </div>
                  <span
                    className={`pub-pastel-tag ${c.pushed ? 'is-unchanged' : 'is-modified'}`}
                  >
                    {c.pushed ? '已推' : '待推'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {gitState?.mirrorDir && (
        <div className="pub-git-mirror-foot">
          <span>镜像路径：</span>
          <code>{gitState.mirrorDir}</code>
        </div>
      )}
    </div>
  );
}
