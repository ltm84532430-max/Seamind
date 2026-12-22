import { useCallback, useEffect, useRef, useState } from 'react';
import { notebookLmApi } from './notebooklm-api';
import {
  artifactKindLabel,
  artifactStatusLabel,
  convertMindMapArtifactToMarkdown,
  convertQuizOrFlashcardsToMarkdown,
  describePendingSource,
  formatQueryAnswerAsMarkdown,
  isArtifactReady,
  sourceOriginLabel,
} from './notebooklm-artifacts';
import { useNotebookLmStore } from './notebooklm-store';
import type {
  NotebookArtifact,
  NotebookEnvironment,
  NotebookMcpConfig,
  NotebookQueryResult,
  NotebookSource,
  NotebookSummary,
} from './types';
import './notebooklm.css';

export interface NotebookLmModalProps {
  onPlayAudio: (payload: {
    id: string;
    title: string;
    audioUrl: string;
    subtitle: string;
  }) => void;
  onOpenMindmap: (markdown: string, title: string) => void;
  onSaveKnowledgeDoc: (
    title: string,
    markdown: string,
    category: string,
  ) => Promise<void>;
}

export function NotebookLmModal({
  onPlayAudio,
  onOpenMindmap,
  onSaveKnowledgeDoc,
}: NotebookLmModalProps) {
  const modalOpen = useNotebookLmStore((s) => s.modalOpen);
  const activeTab = useNotebookLmStore((s) => s.activeTab);
  const pendingSource = useNotebookLmStore((s) => s.pendingSource);
  const profile = useNotebookLmStore((s) => s.profile);
  const selectedNotebookId = useNotebookLmStore((s) => s.selectedNotebookId);
  const downloadedAudios = useNotebookLmStore((s) => s.downloadedAudios);
  const closeModal = useNotebookLmStore((s) => s.closeModal);
  const setActiveTab = useNotebookLmStore((s) => s.setActiveTab);
  const setProfile = useNotebookLmStore((s) => s.setProfile);
  const setSelectedNotebookId = useNotebookLmStore(
    (s) => s.setSelectedNotebookId,
  );
  const clearPendingSource = useNotebookLmStore((s) => s.clearPendingSource);
  const notifyStudio = (notebookId: string, section: 'sources' | 'artifacts') =>
    useNotebookLmStore.setState({
      lastModalWrite: { profile, notebookId, section },
    });
  const recordDownloadedAudio = useNotebookLmStore(
    (s) => s.recordDownloadedAudio,
  );

  const [env, setEnv] = useState<NotebookEnvironment | null>(null);
  const [envLoading, setEnvLoading] = useState(false);
  const [notebooks, setNotebooks] = useState<NotebookSummary[]>([]);
  const [sources, setSources] = useState<NotebookSource[]>([]);
  const [artifacts, setArtifacts] = useState<NotebookArtifact[]>([]);
  const [mcpConfig, setMcpConfig] = useState<NotebookMcpConfig | null>(null);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [newNotebookTitle, setNewNotebookTitle] = useState('');
  const [urlDraft, setUrlDraft] = useState('');
  const [question, setQuestion] = useState('');
  const [sentQuestion, setSentQuestion] = useState('');
  const [partialAnswer, setPartialAnswer] = useState('');
  const querySeq = useRef(0);
  const detailsSeq = useRef(0);
  const [queryResult, setQueryResult] = useState<NotebookQueryResult | null>(
    null,
  );
  const [studioFocus, setStudioFocus] = useState('');
  const [cdpOpen, setCdpOpen] = useState(false);
  const [cdpUrl, setCdpUrl] = useState('http://127.0.0.1:18800');
  const [epubScope, setEpubScope] = useState<'chapter' | 'book'>('book');
  const [sendTargetMode, setSendTargetMode] = useState<'existing' | 'new'>(
    'existing',
  );
  const [sendNewTitle, setSendNewTitle] = useState('');

  const refreshEnv = useCallback(async () => {
    setEnvLoading(true);
    try {
      const next = await notebookLmApi.getEnvironment();
      setEnv(next);
      return next;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return null;
    } finally {
      setEnvLoading(false);
    }
  }, []);

  const refreshNotebooks = useCallback(async () => {
    try {
      const list = await notebookLmApi.listNotebooks(profile);
      setNotebooks(list);
      if (list.length > 0) {
        const current = useNotebookLmStore.getState().selectedNotebookId;
        if (!current || !list.some((item) => item.id === current)) {
          setSelectedNotebookId(list[0].id);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [profile, setSelectedNotebookId]);

  const refreshNotebookDetails = useCallback(
    async (nbId: string) => {
      const state = useNotebookLmStore.getState();
      if (
        !state.modalOpen ||
        state.profile !== profile ||
        state.selectedNotebookId !== nbId
      )
        return;
      const seq = ++detailsSeq.current;
      const fail = (err: unknown) => {
        if (seq === detailsSeq.current)
          setError(err instanceof Error ? err.message : String(err));
      };
      await Promise.all([
        notebookLmApi.listSources(nbId, profile).then((items) => {
          if (seq === detailsSeq.current) setSources(items);
        }, fail),
        notebookLmApi.listArtifacts(nbId, profile).then((items) => {
          if (seq === detailsSeq.current) setArtifacts(items);
        }, fail),
      ]);
    },
    [profile],
  );

  useEffect(() => {
    if (!modalOpen) return;
    setError('');
    setNotice('');
    void refreshEnv().then((info) => {
      if (info?.installed && info.hasLogin) {
        void refreshNotebooks();
      }
    });
  }, [modalOpen, profile, refreshEnv, refreshNotebooks]);

  useEffect(() => {
    if (!modalOpen || activeTab !== 'mcp') return;
    let current = true;
    setMcpConfig(null);
    void notebookLmApi
      .getMcpConfig(profile)
      .then((config) => {
        if (current) setMcpConfig(config);
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [modalOpen, activeTab, profile]);

  useEffect(() => {
    setQueryResult(null);
    setPartialAnswer('');
    setSources([]);
    setArtifacts([]);
    return () => {
      querySeq.current++;
      detailsSeq.current++;
    };
  }, [modalOpen, selectedNotebookId, profile]);

  const needsDetails = activeTab === 'notebooks' || activeTab === 'studio';
  useEffect(() => {
    if (
      !modalOpen ||
      !needsDetails ||
      !selectedNotebookId ||
      !env?.installed ||
      !env?.hasLogin
    ) {
      return;
    }
    void refreshNotebookDetails(selectedNotebookId);
  }, [
    modalOpen,
    needsDetails,
    selectedNotebookId,
    env?.installed,
    env?.hasLogin,
    refreshNotebookDetails,
  ]);

  useEffect(() => {
    if (!pendingSource) return;
    setSendNewTitle(pendingSource.title);
    setEpubScope(
      typeof pendingSource.chapterIndex === 'number' ? 'chapter' : 'book',
    );
    setSendTargetMode(notebooks.length > 0 ? 'existing' : 'new');
  }, [pendingSource, notebooks.length]);

  useEffect(() => {
    if (!modalOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeModal();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [modalOpen, closeModal]);

  if (!modalOpen) return null;

  const selectedNotebook =
    notebooks.find((n) => n.id === selectedNotebookId) ?? null;
  const ready = Boolean(env?.installed && env?.hasLogin);

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setNotice(`已复制${label}`);
    } catch {
      setError(`复制${label}失败，请手动复制。`);
    }
  };

  const handleLaunchLogin = async () => {
    setError('');
    setBusy(true);
    try {
      const msg = await notebookLmApi.launchLogin(profile);
      setNotice(msg);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleImportCookies = async () => {
    setError('');
    setBusy(true);
    try {
      const filePath = await notebookLmApi.pickCookieFile();
      if (!filePath) return;
      const msg = await notebookLmApi.importCookies(filePath, profile);
      setNotice(msg);
      const next = await refreshEnv();
      if (next?.installed && next.hasLogin) {
        await refreshNotebooks();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleLoginCdp = async () => {
    setError('');
    setBusy(true);
    try {
      const msg = await notebookLmApi.loginWithCdp(cdpUrl, profile);
      setNotice(msg);
      setCdpOpen(false);
      const next = await refreshEnv();
      if (next?.installed && next.hasLogin) {
        await refreshNotebooks();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const selectCreatedNotebook = (created: NotebookSummary) => {
    if (useNotebookLmStore.getState().profile !== profile) return;
    setNotebooks((prev) => [created, ...prev]);
    useNotebookLmStore.setState({
      selectedNotebookId: created.id,
      lastModalWrite: { profile, section: 'notebook', notebook: created },
    });
  };

  const handleCreateNotebook = async () => {
    const title = newNotebookTitle.trim();
    if (!title) return;
    setError('');
    setBusy(true);
    try {
      const created = await notebookLmApi.createNotebook(title, profile);
      setNewNotebookTitle('');
      selectCreatedNotebook(created);
      setNotice(`已创建笔记本「${created.title}」`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleAddUrl = async () => {
    if (!selectedNotebookId || !urlDraft.trim()) return;
    setError('');
    setBusy(true);
    try {
      await notebookLmApi.addSourceUrl(
        selectedNotebookId,
        urlDraft.trim(),
        profile,
      );
      setUrlDraft('');
      notifyStudio(selectedNotebookId, 'sources');
      await refreshNotebookDetails(selectedNotebookId);
      setNotice('已添加链接来源');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmSend = async () => {
    if (!pendingSource || !ready) return;
    setError('');
    setNotice('');
    setBusy(true);
    try {
      let targetNotebookId = selectedNotebookId;
      if (sendTargetMode === 'new' || !targetNotebookId) {
        const created = await notebookLmApi.createNotebook(
          sendNewTitle.trim() || pendingSource.title || 'Seamind 研究笔记本',
          profile,
        );
        targetNotebookId = created.id;
        selectCreatedNotebook(created);
      }

      if (pendingSource.kind === 'url' && pendingSource.url) {
        await notebookLmApi.addSourceUrl(
          targetNotebookId,
          pendingSource.url,
          profile,
        );
      } else if (pendingSource.kind === 'epub' && pendingSource.relativePath) {
        const exported = await notebookLmApi.exportEpubSource(
          pendingSource.relativePath,
          epubScope === 'chapter' ? pendingSource.chapterIndex : null,
        );
        await notebookLmApi.addSourceFile(
          targetNotebookId,
          exported.filePath,
          exported.title,
          profile,
        );
      } else if (pendingSource.kind === 'markdown' && pendingSource.markdown) {
        const exported = await notebookLmApi.exportMarkdownSource(
          pendingSource.title,
          pendingSource.markdown,
        );
        await notebookLmApi.addSourceFile(
          targetNotebookId,
          exported.filePath,
          exported.title,
          profile,
        );
      } else if (pendingSource.filePath || pendingSource.relativePath) {
        await notebookLmApi.addSourceFile(
          targetNotebookId,
          pendingSource.filePath || pendingSource.relativePath || '',
          pendingSource.title,
          profile,
        );
      } else {
        throw new Error('缺少可上传的文件路径或链接。');
      }

      notifyStudio(targetNotebookId, 'sources');
      clearPendingSource();
      setActiveTab('notebooks');
      setNotice('来源已上传至 Google NotebookLM');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleQuery = async () => {
    if (!selectedNotebookId || !question.trim() || busy) return;
    const seq = ++querySeq.current;
    setSentQuestion(question.trim());
    setPartialAnswer('');
    setQueryResult(null);
    setError('');
    setBusy(true);
    try {
      const result = await notebookLmApi.query(
        selectedNotebookId,
        question.trim(),
        {
          profile,
          sourceIds: sources.map((source) => source.id),
          onAnswer: (snapshot) => {
            if (querySeq.current === seq) setPartialAnswer(snapshot);
          },
        },
      );
      if (querySeq.current !== seq) return;
      setPartialAnswer('');
      setQueryResult(result);
    } catch (err) {
      if (querySeq.current === seq)
        setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCreateArtifact = async (kind: string) => {
    if (!selectedNotebookId) return;
    setError('');
    setBusy(true);
    try {
      const created = await notebookLmApi.createArtifact(
        selectedNotebookId,
        kind,
        {
          instructions: studioFocus || null,
          language: 'zh-Hans',
          profile,
        },
      );
      notifyStudio(selectedNotebookId, 'artifacts');
      setArtifacts((prev) => [created, ...prev]);
      setNotice(
        `已发起生成「${artifactKindLabel(kind)}」，稍后点击刷新查看进度`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadAndReuse = async (artifact: NotebookArtifact) => {
    if (!selectedNotebookId) return;
    setError('');
    setBusy(true);
    try {
      const dl = await notebookLmApi.downloadArtifact(
        selectedNotebookId,
        artifact.id,
        artifact.kind,
        artifact.title,
        profile,
      );
      if (artifact.kind === 'audio') {
        recordDownloadedAudio({
          id: artifact.id,
          notebookId: selectedNotebookId,
          title: dl.title,
          localPath: dl.localPath,
          byteSize: dl.byteSize,
          createdAt: Date.now(),
        });
        onPlayAudio({
          id: `nlm-audio-${artifact.id}`,
          title: dl.title,
          audioUrl: notebookLmApi.toPlayableAudioUrl(dl.localPath),
          subtitle: selectedNotebook?.title ?? 'NotebookLM 音频概览',
        });
        setNotice(`已下载「${dl.title}」并在播放器中打开`);
        return;
      }
      if (artifact.kind === 'mind_map') {
        const md = convertMindMapArtifactToMarkdown(dl.textContent, dl.title);
        onOpenMindmap(md, dl.title);
        closeModal();
        return;
      }
      if (artifact.kind === 'quiz' || artifact.kind === 'flashcards') {
        const md = convertQuizOrFlashcardsToMarkdown(
          artifact.kind,
          dl.textContent,
          dl.title,
        );
        await onSaveKnowledgeDoc(dl.title, md, 'NotebookLM 测验');
        setNotice(`已将「${dl.title}」保存到知识库（NotebookLM 测验）`);
        return;
      }
      const reportMd =
        dl.textContent?.trim() && artifact.kind !== 'site'
          ? dl.textContent
          : `# ${dl.title}\n\n已下载至：\`${dl.localPath}\`\n`;
      await onSaveKnowledgeDoc(dl.title, reportMd, 'NotebookLM');
      setNotice(`已将「${dl.title}」保存到知识库（NotebookLM）`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="nlm-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) closeModal();
      }}
    >
      <section
        className="nlm-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="nlm-modal-title"
      >
        <header className="nlm-header">
          <div className="nlm-header-left">
            <span className="nlm-kicker">NOTEBOOKLM</span>
            <h2 id="nlm-modal-title">研究笔记本</h2>
            <div
              className="nlm-tabs"
              role="tablist"
              aria-label="NotebookLM 视图"
            >
              {pendingSource && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'send'}
                  className={`nlm-tab${activeTab === 'send' ? ' is-active' : ''}`}
                  onClick={() => setActiveTab('send')}
                >
                  发送来源
                </button>
              )}
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'notebooks'}
                className={`nlm-tab${activeTab === 'notebooks' ? ' is-active' : ''}`}
                onClick={() => setActiveTab('notebooks')}
              >
                笔记本与问答
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'studio'}
                className={`nlm-tab${activeTab === 'studio' ? ' is-active' : ''}`}
                onClick={() => setActiveTab('studio')}
              >
                Studio 产物
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'mcp'}
                className={`nlm-tab${activeTab === 'mcp' ? ' is-active' : ''}`}
                onClick={() => setActiveTab('mcp')}
              >
                Agent MCP
              </button>
            </div>
          </div>

          <div className="nlm-header-actions">
            {env && env.profiles.length > 0 && (
              <select
                className="nlm-profile-select"
                aria-label="选择 NotebookLM 账号 Profile"
                value={profile}
                onChange={(e) => setProfile(e.target.value)}
              >
                <option value="">默认账号</option>
                {env.profiles.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              className="nlm-btn is-small"
              onClick={() => void refreshEnv()}
              disabled={envLoading}
            >
              {envLoading ? '检测中…' : '重新检测'}
            </button>
            <button
              type="button"
              className="dialog-close"
              aria-label="关闭研究笔记本"
              onClick={closeModal}
            >
              ×
            </button>
          </div>
        </header>

        {env && !env.installed && (
          <div className="nlm-banner" role="status">
            <div className="nlm-banner-copy">
              <span>未检测到本机 nlm CLI（非官方接口，按需安装）：</span>
              <code>{env.installCommand}</code>
            </div>
            <div className="nlm-banner-actions">
              <button
                type="button"
                className="nlm-btn is-small"
                onClick={() => void copyText(env.installCommand, '安装命令')}
              >
                复制命令
              </button>
            </div>
          </div>
        )}

        {env && env.installed && !env.hasLogin && (
          <div className="nlm-banner" role="status">
            <div className="nlm-banner-copy">
              <span>
                已安装 {env.cliVersion || 'nlm'}，尚未登录 Google
                账号（推荐直接导入已登录 Chrome 的 Cookie 文件，或用独立 Chrome
                登录一次）
              </span>
            </div>
            <div className="nlm-banner-actions">
              <button
                type="button"
                className="nlm-btn is-small is-primary"
                onClick={() => void handleImportCookies()}
                disabled={busy}
              >
                导入 Cookie 文件
              </button>
              <button
                type="button"
                className="nlm-btn is-small"
                onClick={() => void handleLaunchLogin()}
                disabled={busy}
              >
                Chrome 登录
              </button>
              <button
                type="button"
                className="nlm-btn is-small"
                onClick={() => setCdpOpen((v) => !v)}
                disabled={busy}
              >
                连接 CDP
              </button>
            </div>
          </div>
        )}

        {env && env.installed && !env.hasLogin && cdpOpen && (
          <div
            className="nlm-banner is-info"
            role="region"
            aria-label="连接本机 Chrome CDP"
          >
            <div className="nlm-banner-copy">
              <span>本机 CDP 地址：</span>
              <input
                type="url"
                className="nlm-input"
                style={{ width: '210px', height: '24px' }}
                value={cdpUrl}
                onChange={(e) => setCdpUrl(e.target.value)}
                placeholder="http://127.0.0.1:18800"
              />
            </div>
            <div className="nlm-banner-actions">
              <button
                type="button"
                className="nlm-btn is-small is-primary"
                onClick={() => void handleLoginCdp()}
                disabled={busy || !cdpUrl.trim()}
              >
                连接并登录
              </button>
              <button
                type="button"
                className="nlm-btn is-small"
                onClick={() => setCdpOpen(false)}
              >
                收起
              </button>
            </div>
          </div>
        )}

        {error && (
          <div className="nlm-banner is-error" role="alert">
            <span>{error}</span>
            <button
              type="button"
              className="nlm-btn is-small"
              onClick={() => setError('')}
            >
              知道了
            </button>
          </div>
        )}

        {notice && !error && (
          <div className="nlm-banner is-info" role="status">
            <span>{notice}</span>
            <button
              type="button"
              className="nlm-btn is-small"
              onClick={() => setNotice('')}
            >
              关闭
            </button>
          </div>
        )}

        <div className="nlm-body">
          <aside className="nlm-rail" aria-label="NotebookLM 笔记本列表">
            <div className="nlm-rail-head">
              <span>笔记本 ({notebooks.length})</span>
              <button
                type="button"
                className="nlm-btn is-small"
                onClick={() => void refreshNotebooks()}
                disabled={!ready || busy}
              >
                刷新
              </button>
            </div>
            <div className="nlm-create-row">
              <input
                type="text"
                className="nlm-input"
                placeholder="新建笔记本标题…"
                value={newNotebookTitle}
                onChange={(e) => setNewNotebookTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleCreateNotebook();
                }}
                disabled={!ready || busy}
              />
              <button
                type="button"
                className="nlm-btn"
                onClick={() => void handleCreateNotebook()}
                disabled={!ready || busy || !newNotebookTitle.trim()}
              >
                新建
              </button>
            </div>
            <div className="nlm-nb-list">
              {notebooks.length === 0 ? (
                <div className="nlm-empty">
                  {ready
                    ? '暂无笔记本，可先新建一个。'
                    : '完成安装与登录后显示。'}
                </div>
              ) : (
                notebooks.map((nb) => (
                  <button
                    key={nb.id}
                    type="button"
                    className={`nlm-nb-item${nb.id === selectedNotebookId ? ' is-active' : ''}`}
                    onClick={() => setSelectedNotebookId(nb.id)}
                  >
                    <strong title={nb.title}>{nb.title}</strong>
                    <span>
                      {typeof nb.sourceCount === 'number'
                        ? `${nb.sourceCount} 个来源`
                        : nb.updatedAt || nb.id}
                    </span>
                  </button>
                ))
              )}
            </div>
          </aside>

          <main className="nlm-stage">
            {activeTab === 'send' && pendingSource && (
              <div className="nlm-section">
                <div className="nlm-section-head">
                  <h3>确认上传来源至 Google NotebookLM</h3>
                  <span className="nlm-status-pill">
                    来源：{sourceOriginLabel(pendingSource.sourceOrigin)}
                  </span>
                </div>

                <div className="nlm-privacy-note">
                  该操作会将下方所选文件正文或链接发送至你的 Google NotebookLM
                  云端账号（调用非官方社区 CLI
                  `nlm`）。请确认不含敏感私密资料后再继续。
                </div>

                <div className="nlm-send-source-card">
                  <strong>{pendingSource.title}</strong>
                  <span>{describePendingSource(pendingSource)}</span>
                </div>

                {pendingSource.kind === 'epub' && (
                  <div className="nlm-radio-row">
                    <span>EPUB 上传方式：</span>
                    <label>
                      <input
                        type="radio"
                        checked={epubScope === 'book'}
                        onChange={() => setEpubScope('book')}
                      />
                      整书提取为 Markdown
                    </label>
                    <label>
                      <input
                        type="radio"
                        checked={epubScope === 'chapter'}
                        disabled={
                          typeof pendingSource.chapterIndex !== 'number'
                        }
                        onChange={() => setEpubScope('chapter')}
                      />
                      仅当前章节
                    </label>
                  </div>
                )}

                <div className="nlm-radio-row">
                  <span>目标笔记本：</span>
                  <label>
                    <input
                      type="radio"
                      checked={sendTargetMode === 'existing'}
                      disabled={notebooks.length === 0}
                      onChange={() => setSendTargetMode('existing')}
                    />
                    加入当前选中笔记本
                  </label>
                  <label>
                    <input
                      type="radio"
                      checked={sendTargetMode === 'new'}
                      onChange={() => setSendTargetMode('new')}
                    />
                    新建笔记本
                  </label>
                </div>

                {sendTargetMode === 'new' ? (
                  <input
                    type="text"
                    className="nlm-input"
                    aria-label="新笔记本标题"
                    value={sendNewTitle}
                    onChange={(e) => setSendNewTitle(e.target.value)}
                    placeholder="输入新笔记本名称"
                  />
                ) : (
                  <p className="nlm-muted">
                    当前目标：
                    {selectedNotebook?.title || '请在左侧选择一个笔记本'}
                  </p>
                )}

                <div className="nlm-inline-actions">
                  <button
                    type="button"
                    className="nlm-btn is-primary"
                    disabled={!ready || busy}
                    onClick={() => void handleConfirmSend()}
                  >
                    {busy ? '正在上传…' : '确认上传到 NotebookLM'}
                  </button>
                  <button
                    type="button"
                    className="nlm-btn"
                    onClick={() => {
                      clearPendingSource();
                      setActiveTab('notebooks');
                    }}
                  >
                    取消
                  </button>
                </div>
              </div>
            )}

            {activeTab === 'notebooks' && (
              <>
                <div className="nlm-section">
                  <div className="nlm-section-head">
                    <h3>
                      {selectedNotebook
                        ? `来源 · ${selectedNotebook.title}`
                        : '来源列表'}
                    </h3>
                    {selectedNotebookId && (
                      <button
                        type="button"
                        className="nlm-btn is-small"
                        onClick={() =>
                          void refreshNotebookDetails(selectedNotebookId)
                        }
                        disabled={busy}
                      >
                        刷新来源
                      </button>
                    )}
                  </div>
                  <div className="nlm-create-row">
                    <input
                      type="url"
                      className="nlm-input"
                      placeholder="粘贴网页或 YouTube 链接加入当前笔记本…"
                      value={urlDraft}
                      onChange={(e) => setUrlDraft(e.target.value)}
                      disabled={!ready || !selectedNotebookId || busy}
                    />
                    <button
                      type="button"
                      className="nlm-btn"
                      onClick={() => void handleAddUrl()}
                      disabled={
                        !ready ||
                        !selectedNotebookId ||
                        !urlDraft.trim() ||
                        busy
                      }
                    >
                      添加链接
                    </button>
                  </div>
                  {sources.length === 0 ? (
                    <p className="nlm-muted">
                      {selectedNotebook
                        ? '此笔记本暂无来源，可从电子书、论文、播放器或知识库一键发送。'
                        : '请先在左侧选择或新建一个笔记本。'}
                    </p>
                  ) : (
                    <div className="nlm-source-list">
                      {sources.map((src) => (
                        <div className="nlm-source-row" key={src.id}>
                          <div className="nlm-row-copy">
                            <strong>{src.title}</strong>
                            <span>
                              {src.kind}
                              {src.status ? ` · ${src.status}` : ''}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="nlm-section">
                  <div className="nlm-section-head">
                    <h3>基于来源提问</h3>
                    {queryResult && (
                      <button
                        type="button"
                        className="nlm-btn is-small"
                        onClick={() => {
                          const md = formatQueryAnswerAsMarkdown(
                            sentQuestion,
                            queryResult.answer,
                            queryResult.citations,
                          );
                          void onSaveKnowledgeDoc(
                            sentQuestion.slice(0, 36) || 'NotebookLM 问答',
                            md,
                            'NotebookLM',
                          ).then(() => setNotice('已保存问答记录到知识库'));
                        }}
                      >
                        存为知识库笔记
                      </button>
                    )}
                  </div>
                  <textarea
                    className="nlm-textarea"
                    placeholder="向当前笔记本中的全部书本、论文与视频来源提问…"
                    value={question}
                    onChange={(e) => setQuestion(e.target.value)}
                    disabled={!ready || !selectedNotebookId || busy}
                  />
                  <div className="nlm-inline-actions">
                    <button
                      type="button"
                      className="nlm-btn is-primary"
                      onClick={() => void handleQuery()}
                      disabled={
                        !ready ||
                        !selectedNotebookId ||
                        !question.trim() ||
                        busy
                      }
                    >
                      {busy ? '检索回答中…' : '发送提问'}
                    </button>
                  </div>
                  {partialAnswer && (
                    <div className="nlm-qa-result" aria-busy={busy}>
                      {partialAnswer}
                    </div>
                  )}
                  {queryResult && (
                    <div className="nlm-qa-result">
                      <div>{queryResult.answer}</div>
                      {queryResult.citations.length > 0 && (
                        <div className="nlm-citations">
                          {queryResult.citations.map((c, idx) => (
                            <span key={`${c.label}-${idx}`}>
                              <strong>{c.label}</strong> {c.text || c.sourceId}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </>
            )}

            {activeTab === 'studio' && (
              <>
                <div className="nlm-section">
                  <div className="nlm-section-head">
                    <h3>生成 Studio 产物并回流 Seamind</h3>
                    {selectedNotebookId && (
                      <button
                        type="button"
                        className="nlm-btn is-small"
                        onClick={() =>
                          void refreshNotebookDetails(selectedNotebookId)
                        }
                        disabled={busy}
                      >
                        刷新状态
                      </button>
                    )}
                  </div>
                  <input
                    type="text"
                    className="nlm-input"
                    placeholder="可选提示词：例如重点讲解线性变换几何意义与常见考题…"
                    value={studioFocus}
                    onChange={(e) => setStudioFocus(e.target.value)}
                    disabled={!ready || !selectedNotebookId || busy}
                  />
                  <div className="nlm-studio-grid">
                    <button
                      type="button"
                      className="nlm-btn"
                      disabled={!ready || !selectedNotebookId || busy}
                      onClick={() => void handleCreateArtifact('audio')}
                    >
                      生成音频概览
                    </button>
                    <button
                      type="button"
                      className="nlm-btn"
                      disabled={!ready || !selectedNotebookId || busy}
                      onClick={() => void handleCreateArtifact('slides')}
                    >
                      生成演示文稿
                    </button>
                    <button
                      type="button"
                      className="nlm-btn"
                      disabled={!ready || !selectedNotebookId || busy}
                      onClick={() => void handleCreateArtifact('video')}
                    >
                      生成视频概览
                    </button>
                    <button
                      type="button"
                      className="nlm-btn"
                      disabled={!ready || !selectedNotebookId || busy}
                      onClick={() => void handleCreateArtifact('mind_map')}
                    >
                      生成思维导图
                    </button>
                    <button
                      type="button"
                      className="nlm-btn"
                      disabled={!ready || !selectedNotebookId || busy}
                      onClick={() => void handleCreateArtifact('report')}
                    >
                      生成报告
                    </button>
                    <button
                      type="button"
                      className="nlm-btn"
                      disabled={!ready || !selectedNotebookId || busy}
                      onClick={() => void handleCreateArtifact('study_guide')}
                    >
                      生成学习指南
                    </button>
                    <button
                      type="button"
                      className="nlm-btn"
                      disabled={!ready || !selectedNotebookId || busy}
                      onClick={() => void handleCreateArtifact('flashcards')}
                    >
                      生成复习闪卡
                    </button>
                    <button
                      type="button"
                      className="nlm-btn"
                      disabled={!ready || !selectedNotebookId || busy}
                      onClick={() => void handleCreateArtifact('quiz')}
                    >
                      生成测验题
                    </button>
                    <button
                      type="button"
                      className="nlm-btn"
                      disabled={!ready || !selectedNotebookId || busy}
                      onClick={() => void handleCreateArtifact('infographic')}
                    >
                      生成信息图
                    </button>
                    <button
                      type="button"
                      className="nlm-btn"
                      disabled={!ready || !selectedNotebookId || busy}
                      onClick={() => void handleCreateArtifact('site')}
                    >
                      生成网站
                    </button>
                    <button
                      type="button"
                      className="nlm-btn"
                      disabled={!ready || !selectedNotebookId || busy}
                      onClick={() => void handleCreateArtifact('comic')}
                    >
                      生成漫画
                    </button>
                  </div>
                </div>

                <div className="nlm-section">
                  <div className="nlm-section-head">
                    <h3>云端产物列表 ({artifacts.length})</h3>
                  </div>
                  {artifacts.length === 0 ? (
                    <p className="nlm-muted">暂无 Studio 产物。</p>
                  ) : (
                    <div className="nlm-artifact-list">
                      {artifacts.map((art) => {
                        const readyArt = isArtifactReady(art.status);
                        const failed = art.status
                          .toLowerCase()
                          .includes('fail');
                        return (
                          <div className="nlm-artifact-row" key={art.id}>
                            <div className="nlm-row-copy">
                              <strong>{art.title}</strong>
                              <span>{artifactKindLabel(art.kind)}</span>
                            </div>
                            <div className="nlm-inline-actions">
                              <span
                                className={`nlm-status-pill${readyArt ? ' is-ready' : failed ? ' is-failed' : ''}`}
                              >
                                {artifactStatusLabel(art.status)}
                              </span>
                              <button
                                type="button"
                                className="nlm-btn is-small is-primary"
                                disabled={busy || !readyArt}
                                onClick={() => void handleDownloadAndReuse(art)}
                              >
                                {art.kind === 'audio'
                                  ? '下载并播放'
                                  : art.kind === 'mind_map'
                                    ? '打开为导图'
                                    : '导入知识库'}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {downloadedAudios.length > 0 && (
                  <div className="nlm-section">
                    <div className="nlm-section-head">
                      <h3>已下载的音频概览 ({downloadedAudios.length})</h3>
                    </div>
                    <div className="nlm-artifact-list">
                      {downloadedAudios.map((item) => (
                        <div className="nlm-artifact-row" key={item.localPath}>
                          <div className="nlm-row-copy">
                            <strong>{item.title}</strong>
                            <span>
                              {(item.byteSize / (1024 * 1024)).toFixed(1)} MB
                            </span>
                          </div>
                          <button
                            type="button"
                            className="nlm-btn is-small"
                            onClick={() =>
                              onPlayAudio({
                                id: `nlm-audio-${item.id}`,
                                title: item.title,
                                audioUrl: notebookLmApi.toPlayableAudioUrl(
                                  item.localPath,
                                ),
                                subtitle: 'NotebookLM 音频概览',
                              })
                            }
                          >
                            播放
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}

            {activeTab === 'mcp' && (
              <div className="nlm-section">
                <div className="nlm-section-head">
                  <h3>Agent MCP 服务配置（`notebooklm-mcp`）</h3>
                  <span
                    className={`nlm-status-pill${mcpConfig?.available ? ' is-ready' : ''}`}
                  >
                    {mcpConfig?.available ? '已安装' : '未安装'}
                  </span>
                </div>
                <p className="nlm-muted">
                  安装 `notebooklm-mcp-cli` 后，可将下方配置接入 Claude
                  Code、Cursor 或 Seamind CLI
                  Agent，直接在对话中检索笔记本、添加来源与生成 Studio 产物。
                </p>
                {mcpConfig && (
                  <>
                    <pre className="nlm-code-box">
                      {mcpConfig.claudeAddCommand}
                    </pre>
                    <div className="nlm-inline-actions">
                      <button
                        type="button"
                        className="nlm-btn is-small"
                        onClick={() =>
                          void copyText(
                            mcpConfig.claudeAddCommand,
                            'Claude MCP 命令',
                          )
                        }
                      >
                        复制 CLI 命令
                      </button>
                      <button
                        type="button"
                        className="nlm-btn is-small"
                        onClick={() =>
                          void copyText(mcpConfig.configJson, 'MCP JSON 配置')
                        }
                      >
                        复制 JSON 配置
                      </button>
                    </div>
                    <pre className="nlm-code-box">{mcpConfig.configJson}</pre>
                  </>
                )}
              </div>
            )}
          </main>
        </div>
      </section>
    </div>
  );
}
