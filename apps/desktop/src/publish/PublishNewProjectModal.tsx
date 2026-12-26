import { useEffect, useState } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { IdeCloseGlyph } from '../terminal/ide/IdeFileIcons';
import type { IdeGitHubAuthStatus } from '../terminal/ide/ide-types';
import { publishApi } from './publish-api';
import {
  createPublishProject,
  PUBLISH_PROJECT_TEMPLATES,
  PUBLISH_SITE_THEMES,
  suggestGitHubRepoSlug,
} from './publish-model';
import type {
  PublishProject,
  PublishProjectTemplateId,
  PublishSiteThemeId,
} from './publish-types';

export interface PublishNewProjectModalProps {
  open: boolean;
  authStatus: IdeGitHubAuthStatus | null;
  initialTemplateId?: PublishProjectTemplateId;
  initialName?: string;
  onClose: () => void;
  onCreated: (project: PublishProject, message: string) => void;
}

export function PublishNewProjectModal({
  open,
  authStatus,
  initialTemplateId = 'blank',
  initialName = '',
  onClose,
  onCreated,
}: PublishNewProjectModalProps) {
  const [templateId, setTemplateId] =
    useState<PublishProjectTemplateId>(initialTemplateId);
  const [name, setName] = useState(initialName);
  const [description, setDescription] = useState('');
  const [siteTheme, setSiteTheme] = useState<PublishSiteThemeId>('warm-paper');
  const [bindGitHubNow, setBindGitHubNow] = useState(false);
  const [repoMode, setRepoMode] = useState<'create' | 'bind'>('create');
  const [repoSlug, setRepoSlug] = useState('');
  const [repoSlugTouched, setRepoSlugTouched] = useState(false);
  const [isPrivate, setIsPrivate] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const tpl =
      PUBLISH_PROJECT_TEMPLATES.find((t) => t.id === initialTemplateId) ??
      PUBLISH_PROJECT_TEMPLATES[0];
    setTemplateId(tpl.id);
    const seedName = initialName.trim();
    setName(seedName);
    setDescription(seedName ? tpl.sampleDescription : '');
    setSiteTheme(tpl.defaultTheme);
    setBindGitHubNow(Boolean(authStatus?.authenticated && isTauri()));
    setRepoMode('create');
    setRepoSlug(suggestGitHubRepoSlug(seedName || tpl.sampleName));
    setRepoSlugTouched(false);
    setIsPrivate(false);
    setBusy(false);
    setError(null);
  }, [authStatus?.authenticated, initialName, initialTemplateId, open]);

  if (!open) return null;

  const activeTemplate =
    PUBLISH_PROJECT_TEMPLATES.find((t) => t.id === templateId) ??
    PUBLISH_PROJECT_TEMPLATES[0];

  const handleSelectTemplate = (nextId: PublishProjectTemplateId) => {
    const tpl =
      PUBLISH_PROJECT_TEMPLATES.find((t) => t.id === nextId) ??
      PUBLISH_PROJECT_TEMPLATES[0];
    setTemplateId(tpl.id);
    setSiteTheme(tpl.defaultTheme);
    if (!name.trim()) {
      setRepoSlug(suggestGitHubRepoSlug(tpl.sampleName));
    }
    if (!description.trim()) {
      setDescription(tpl.sampleDescription);
    }
  };

  const handleNameChange = (val: string) => {
    setName(val);
    if (!repoSlugTouched) {
      setRepoSlug(suggestGitHubRepoSlug(val || activeTemplate.sampleName));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    if (!cleanName) {
      setError('请先填写开源项目名称（如「机器学习从0到1」或「数据分析」）');
      return;
    }
    setError(null);

    const cleanDesc = description.trim() || activeTemplate.sampleDescription;
    const draft = createPublishProject({
      name: cleanName,
      description: cleanDesc,
      templateId,
      siteTheme,
    });

    if (bindGitHubNow && authStatus?.authenticated && isTauri()) {
      const cleanSlug = repoSlug.trim();
      if (!cleanSlug) {
        setError('请填写 GitHub 仓库英文名（例如 ml-from-0-to-1）');
        return;
      }
      setBusy(true);
      try {
        const bound = await publishApi.createOrBindRepo({
          repoName: cleanSlug,
          description: cleanDesc,
          isPrivate,
          mode: repoMode,
        });
        const boundProject: PublishProject = {
          ...draft,
          siteConfig: {
            ...draft.siteConfig,
            owner: bound.owner,
            repo: bound.repo,
            branch: bound.defaultBranch || 'main',
            authorName: bound.owner,
            siteTitle: cleanName,
            siteDescription: cleanDesc,
          },
        };
        onCreated(
          boundProject,
          repoMode === 'create'
            ? `已创建项目「${cleanName}」并新建 GitHub 仓库 ${bound.fullName}`
            : `已创建项目「${cleanName}」并绑定仓库 ${bound.fullName}`,
        );
      } catch (err) {
        setError(err instanceof Error ? err.message : '绑定 GitHub 仓库失败');
        setBusy(false);
      }
      return;
    }

    onCreated(
      draft,
      `已创建独立开源项目「${cleanName}」，随时可添加内容并绑定 GitHub 仓库`,
    );
  };

  return (
    <div
      className="pub-modal-backdrop"
      onMouseDown={() => {
        if (!busy) onClose();
      }}
    >
      <form
        className="pub-project-modal"
        onMouseDown={(e) => e.stopPropagation()}
        onSubmit={(e) => void handleSubmit(e)}
      >
        <header className="pub-picker-head">
          <div className="pub-picker-head-title">
            <strong>新建独立开源项目</strong>
            <span>
              每个项目拥有独立的目录树、精选内容、GitHub 公开仓库与 VitePress
              在线知识站
            </span>
          </div>
          <button
            type="button"
            className="pub-icon-btn"
            disabled={busy}
            onClick={onClose}
            aria-label="关闭新建项目窗口"
          >
            <IdeCloseGlyph size={12} />
          </button>
        </header>

        <div className="pub-project-modal-body">
          <div className="pub-field">
            <span>选择初始分类结构</span>
            <div className="pub-tpl-grid">
              {PUBLISH_PROJECT_TEMPLATES.map((tpl) => {
                const selected = tpl.id === templateId;
                return (
                  <button
                    key={tpl.id}
                    type="button"
                    className={`pub-tpl-option${selected ? ' is-active' : ''}`}
                    onClick={() => handleSelectTemplate(tpl.id)}
                  >
                    <strong>{tpl.label}</strong>
                    <span>{tpl.folders.join(' · ')}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="pub-field-two-col">
            <label className="pub-field">
              <span>项目名称（支持中文）</span>
              <input
                type="text"
                className="pub-underline-input"
                autoFocus
                placeholder={`如：${activeTemplate.sampleName}`}
                value={name}
                onChange={(e) => handleNameChange(e.target.value)}
              />
            </label>
            <label className="pub-field">
              <span>一句话简介</span>
              <input
                type="text"
                className="pub-underline-input"
                placeholder={activeTemplate.sampleDescription}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </label>
          </div>

          <div className="pub-field">
            <span>在线知识站配色主题</span>
            <div className="pub-theme-chips">
              {PUBLISH_SITE_THEMES.map((theme) => (
                <button
                  key={theme.id}
                  type="button"
                  className={`pub-theme-chip${siteTheme === theme.id ? ' is-active' : ''}`}
                  onClick={() => setSiteTheme(theme.id)}
                >
                  <span
                    className="pub-theme-chip-dot"
                    style={{
                      background: theme.canvas,
                      borderColor: theme.accent,
                    }}
                  />
                  <span>{theme.label}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="pub-modal-divider" />

          <div className="pub-setting-row">
            <div>
              <strong>创建时立即新建 / 绑定 GitHub 仓库</strong>
              <span>
                {authStatus?.authenticated
                  ? `已授权 GitHub（${authStatus.source === 'gh_cli' ? 'gh CLI' : 'PAT'}），可直接为此项目创建独立远端仓库`
                  : '尚未授权 GitHub，将先创建本地项目，稍后可在「自动同步与仓库」中绑定'}
              </span>
            </div>
            <input
              type="checkbox"
              className="pub-switch"
              disabled={!authStatus?.authenticated}
              checked={bindGitHubNow && Boolean(authStatus?.authenticated)}
              onChange={(e) => setBindGitHubNow(e.target.checked)}
            />
          </div>

          {bindGitHubNow && authStatus?.authenticated && (
            <div className="pub-repo-bind-area">
              <div className="pub-seg-minimal">
                <button
                  type="button"
                  className={repoMode === 'create' ? 'is-active' : ''}
                  onClick={() => setRepoMode('create')}
                >
                  新建公开仓库
                </button>
                <button
                  type="button"
                  className={repoMode === 'bind' ? 'is-active' : ''}
                  onClick={() => setRepoMode('bind')}
                >
                  绑定已有仓库
                </button>
              </div>
              <div className="pub-field-two-col">
                <label className="pub-field">
                  <span>
                    {repoMode === 'create'
                      ? 'GitHub 仓库名（英文 Slug）'
                      : '已有仓库名（repo 或 owner/repo）'}
                  </span>
                  <input
                    type="text"
                    className="pub-underline-input pub-mono-input"
                    value={repoSlug}
                    onChange={(e) => {
                      setRepoSlugTouched(true);
                      setRepoSlug(e.target.value);
                    }}
                    placeholder="ml-from-0-to-1"
                  />
                </label>
                {repoMode === 'create' && (
                  <div className="pub-field">
                    <span>仓库可见性</span>
                    <label className="pub-switch-row">
                      <input
                        type="checkbox"
                        className="pub-switch"
                        checked={!isPrivate}
                        onChange={(e) => setIsPrivate(!e.target.checked)}
                      />
                      <span>
                        {isPrivate
                          ? '私有仓库（仅自己可见）'
                          : '公开仓库（支持免费 GitHub Pages）'}
                      </span>
                    </label>
                  </div>
                )}
              </div>
              <p className="pub-muted-note">
                GitHub 仓库路径将使用英文名{' '}
                <code>{repoSlug || 'repo-name'}</code>
                ；在线知识站与 README 标题将保留「
                {name.trim() || activeTemplate.sampleName}」。
              </p>
            </div>
          )}

          {error && <div className="pub-modal-error">{error}</div>}
        </div>

        <footer className="pub-picker-foot">
          <span className="pub-picker-count">
            初始目录：{activeTemplate.folders.join(' / ')}
          </span>
          <div className="pub-picker-foot-actions">
            <button
              type="button"
              className="pub-ghost-btn"
              disabled={busy}
              onClick={onClose}
            >
              取消
            </button>
            <button type="submit" className="pub-ink-cta" disabled={busy}>
              {busy
                ? '正在创建…'
                : bindGitHubNow && authStatus?.authenticated
                  ? '创建并绑定仓库'
                  : '创建开源项目'}
            </button>
          </div>
        </footer>
      </form>
    </div>
  );
}
