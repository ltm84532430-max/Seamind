import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFeedAudio } from '../feed/FeedAudioEngine';
import type { FeedArticle } from '../feed/types';
import type { EpubBookDocument, PdfBookDocument } from '../library/library';
import { libraryApi } from '../library/library-api';
import { useWorkspaceStore } from '../stores/use-workspace-store';
import { notebookLmApi } from './notebooklm-api';
import { NotebookReads } from './notebooklm-reads';
import {
  artifactKindLabel,
  artifactStatusLabel,
  convertMindMapArtifactToMarkdown,
  convertQuizOrFlashcardsToMarkdown,
  formatQueryAnswerAsMarkdown,
  isArtifactReady,
  studioTileLabel,
} from './notebooklm-artifacts';
import { getNotebookHostHandlers } from './notebooklm-host-bridge';
import { useNotebookLmStore } from './notebooklm-store';
import type {
  NotebookArtifact,
  NotebookArtifactKind,
  NotebookChatTurn,
  NotebookDescription,
  NotebookEnvironment,
  NotebookMcpConfig,
  NotebookNote,
  NotebookSource,
  NotebookSummary,
} from './types';
import {
  NotebookMarkdown,
  NotebookPreviewDialog,
  PendingNotebookAnswer,
  type NotebookPreview,
} from './NotebookContent';
import type { DownloadedArtifact } from './types';
import { NotebookHubView } from './NotebookHubView';
import {
  loadNotebookHubCategories,
  loadNotebookHubMeta,
  resolveNotebookDisplayTitle,
  saveNotebookHubCategories,
  saveNotebookHubMeta,
  type NotebookHubMetaEntry,
  type NotebookHubMetaMap,
} from './notebooklm-hub-model';
import { SourceGlyph, SourcePicker } from './NotebookSourcePicker';
import './notebooklm-studio.css';

const STUDIO_TILE_ORDER: NotebookArtifactKind[] = [
  'audio',
  'slides',
  'video',
  'mind_map',
  'report',
  'flashcards',
  'quiz',
  'infographic',
  'site',
  'comic',
];

export interface NotebookStudioWorkspaceProps {
  active: boolean;
  libraryBooks: EpubBookDocument[];
  libraryPdfBooks: PdfBookDocument[];
  onRefreshLibrary: () => void;
}

export function NotebookStudioWorkspace({
  active,
  libraryBooks,
  libraryPdfBooks,
  onRefreshLibrary,
}: NotebookStudioWorkspaceProps) {
  const { playArticle } = useFeedAudio();
  const profile = useNotebookLmStore((s) => s.profile);
  const selectedNotebookId = useNotebookLmStore((s) => s.selectedNotebookId);
  const downloadedAudios = useNotebookLmStore((s) => s.downloadedAudios);
  const setProfile = useNotebookLmStore((s) => s.setProfile);
  const setSelectedNotebookId = useNotebookLmStore(
    (s) => s.setSelectedNotebookId,
  );
  const recordDownloadedAudio = useNotebookLmStore(
    (s) => s.recordDownloadedAudio,
  );

  const [env, setEnv] = useState<NotebookEnvironment | null>(null);
  const [envLoading, setEnvLoading] = useState(false);
  const [viewMode, setViewMode] = useState<'hub' | 'studio'>('hub');
  const [notebooks, setNotebooks] = useState<NotebookSummary[]>([]);
  const [notebooksLoading, setNotebooksLoading] = useState(false);
  const [hubMeta, setHubMeta] = useState<NotebookHubMetaMap>(() =>
    loadNotebookHubMeta(profile),
  );
  const [hubCategories, setHubCategories] = useState<string[]>(() =>
    loadNotebookHubCategories(profile),
  );
  const [sources, setSources] = useState<NotebookSource[]>([]);
  const [selectedSourceIds, setSelectedSourceIds] = useState<string[]>([]);
  const [artifacts, setArtifacts] = useState<NotebookArtifact[]>([]);
  const [notes, setNotes] = useState<NotebookNote[]>([]);
  const [description, setDescription] = useState<NotebookDescription | null>(
    null,
  );
  const [descriptionError, setDescriptionError] = useState('');
  const [sourcesLoading, setSourcesLoading] = useState(false);
  const [preview, setPreview] = useState<NotebookPreview | null>(null);
  const [loadingArtifact, setLoadingArtifact] = useState('');
  const [descriptionLoading, setDescriptionLoading] = useState(false);
  const [mcpConfig, setMcpConfig] = useState<NotebookMcpConfig | null>(null);

  const [leftCollapsed, setLeftCollapsed] = useState(false);
  const [rightCollapsed, setRightCollapsed] = useState(false);
  const [nbMenuOpen, setNbMenuOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [mcpOpen, setMcpOpen] = useState(false);
  const [createNbOpen, setCreateNbOpen] = useState(false);
  const [newNbTitle, setNewNbTitle] = useState('');

  const [addSourceOpen, setAddSourceOpen] = useState(false);
  const [addUrlDraft, setAddUrlDraft] = useState('');
  const [libraryFilter, setLibraryFilter] = useState('');
  const [addNoteOpen, setAddNoteOpen] = useState(false);
  const [noteTitleDraft, setNoteTitleDraft] = useState('');
  const [noteContentDraft, setNoteContentDraft] = useState('');

  const [discoverQuery, setDiscoverQuery] = useState('');
  const [discoverSource, setDiscoverSource] = useState<'web' | 'drive'>('web');
  const [discoverMode, setDiscoverMode] = useState<'fast' | 'deep'>('fast');

  const [cdpOpen, setCdpOpen] = useState(false);
  const [cdpUrl, setCdpUrl] = useState('http://127.0.0.1:18800');

  const [focusOpen, setFocusOpen] = useState(false);
  const [studioFocus, setStudioFocus] = useState('');

  const [conversationId, setConversationId] = useState<string | null>(null);
  const [turns, setTurns] = useState<NotebookChatTurn[]>([]);
  const [pending, setPending] = useState<{
    prompt: string;
    count: number;
  } | null>(null);
  const querying = pending !== null;
  const answerRef = useRef<((snapshot: string) => void) | null>(null);
  const querySeqRef = useRef(0);
  const followChat = useRef(true);
  const downloadRef = useRef(new Map<string, DownloadedArtifact>());
  const summaries = useRef(new Map<string, NotebookDescription>());
  const previousSourceCount = useRef(0);
  const [reads] = useState(() => new NotebookReads());

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [showScrollBottom, setShowScrollBottom] = useState(false);

  const initializedRef = useRef<string | null>(null);
  const nbMenuRef = useRef<HTMLDivElement | null>(null);
  const chatScrollRef = useRef<HTMLDivElement | null>(null);

  const ready = Boolean(env?.installed && env?.hasLogin);
  const selectedNotebook =
    notebooks.find((n) => n.id === selectedNotebookId) ?? null;
  const selectedNotebookDisplayTitle = selectedNotebook
    ? resolveNotebookDisplayTitle(
        selectedNotebook,
        hubMeta[selectedNotebook.id],
      )
    : '';

  useEffect(() => {
    setHubMeta(loadNotebookHubMeta(profile));
    setHubCategories(loadNotebookHubCategories(profile));
  }, [profile]);

  const updateHubMeta = useCallback(
    (notebookId: string, patch: Partial<NotebookHubMetaEntry>) => {
      setHubMeta((prev) => {
        const nextEntry: NotebookHubMetaEntry = {
          ...(prev[notebookId] ?? {}),
          ...patch,
        };
        const next: NotebookHubMetaMap = { ...prev, [notebookId]: nextEntry };
        saveNotebookHubMeta(profile, next);
        return next;
      });
    },
    [profile],
  );

  const addHubCategory = useCallback(
    (category: string) => {
      const clean = category.trim();
      if (!clean) return;
      setHubCategories((prev) => {
        if (prev.includes(clean)) return prev;
        const next = [...prev, clean];
        saveNotebookHubCategories(profile, next);
        return next;
      });
    },
    [profile],
  );

  const openNotebookFromHub = useCallback(
    (notebookId: string) => {
      updateHubMeta(notebookId, { lastOpenedAt: Date.now() });
      setNbMenuOpen(false);
      setSelectedNotebookId(notebookId);
      setViewMode('studio');
    },
    [setSelectedNotebookId, updateHubMeta],
  );

  const backToHub = useCallback(() => {
    setNbMenuOpen(false);
    setCreateNbOpen(false);
    setViewMode('hub');
  }, []);

  const notifyHost = useCallback((message: string) => {
    setNotice(message);
    getNotebookHostHandlers()?.onNotify(message);
  }, []);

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
    setNotebooksLoading(true);
    try {
      const list = await notebookLmApi.listNotebooks(profile);
      if (profile !== useNotebookLmStore.getState().profile) return;
      setNotebooks(list);
      const current = useNotebookLmStore.getState().selectedNotebookId;
      if (current && !list.some((item) => item.id === current)) {
        setSelectedNotebookId(null);
        setViewMode('hub');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setNotebooksLoading(false);
    }
  }, [profile, setSelectedNotebookId]);

  const refreshDescription = useCallback(
    (nbId: string, force = true) =>
      reads.read(
        'overview',
        () => {
          setDescriptionError('');
          return notebookLmApi.describeNotebook(nbId, profile);
        },
        (desc) => {
          if (desc.summary) {
            setDescription(desc);
            const cache = summaries.current;
            const key = JSON.stringify([profile, nbId]);
            cache.delete(key);
            if (cache.size >= 8) cache.delete(cache.keys().next().value!);
            cache.set(key, desc);
          } else {
            if (desc.suggestedTopics.length)
              setDescription((prev) => (prev?.summary ? prev : desc));
            setDescriptionError(
              'NotebookLM 暂未提供摘要。可直接提问或稍后重试。',
            );
          }
        },
        (err) =>
          setDescriptionError(
            '摘要加载失败 · ' +
              (err instanceof Error ? err.message : String(err)),
          ),
        { force, loading: setDescriptionLoading },
      ),
    [profile, reads],
  );

  const refreshArtifacts = useCallback(
    (nbId: string, force = true) =>
      reads.read(
        'artifacts',
        () => notebookLmApi.listArtifacts(nbId, profile),
        setArtifacts,
        (err) => setError('产物加载失败 · ' + String(err)),
        { force, freshMs: 10_000 },
      ),
    [profile, reads],
  );

  const refreshSources = useCallback(
    (nbId: string, force: boolean) =>
      reads.read(
        'sources',
        () => notebookLmApi.listSources(nbId, profile),
        (items) => {
          const oldCount = previousSourceCount.current;
          previousSourceCount.current = items.length;
          setSources(items);
          const ids = items.map((s) => s.id);
          setSelectedSourceIds((prev) => {
            if (prev.length === oldCount) return ids;
            const valid = new Set(ids);
            return prev.filter((id) => valid.has(id));
          });
        },
        (err) => setError('来源加载失败 · ' + String(err)),
        { force, loading: setSourcesLoading },
      ),
    [profile, reads],
  );

  const refreshNotebookDetails = useCallback(
    async (nbId: string, force = false) => {
      const store = useNotebookLmStore.getState();
      if (store.profile !== profile || store.selectedNotebookId !== nbId)
        return;
      // Start the source request first. Render each section as soon as it arrives.
      await Promise.all([
        refreshSources(nbId, force),
        refreshDescription(nbId, force),
        refreshArtifacts(nbId, force),
        reads.read(
          'notes',
          () => notebookLmApi.listNotes(nbId, profile),
          setNotes,
          (err) => setError('笔记加载失败 · ' + String(err)),
          { force },
        ),
      ]);
    },
    [profile, reads, refreshSources, refreshDescription, refreshArtifacts],
  );

  const refreshAfterUpload = async (nbId: string) => {
    const store = useNotebookLmStore.getState();
    if (store.profile !== profile || store.selectedNotebookId !== nbId) return;
    const loaded = refreshSources(nbId, true);
    void refreshDescription(nbId);
    await loaded;
  };

  const handleRefreshAll = useCallback(async () => {
    if (refreshing) return;
    setRefreshing(true);
    setError('');
    try {
      const info = await refreshEnv();
      if (info?.installed && info.hasLogin) {
        const prevId = useNotebookLmStore.getState().selectedNotebookId;
        await refreshNotebooks();
        const nextId = useNotebookLmStore.getState().selectedNotebookId;
        if (viewMode === 'studio' && nextId && nextId === prevId) {
          await refreshNotebookDetails(nextId, true);
        }
      }
    } finally {
      setRefreshing(false);
    }
  }, [
    refreshing,
    refreshEnv,
    refreshNotebooks,
    refreshNotebookDetails,
    viewMode,
  ]);

  useEffect(() => {
    if (!nbMenuOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (
        nbMenuRef.current &&
        !nbMenuRef.current.contains(event.target as Node)
      ) {
        setNbMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setNbMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [nbMenuOpen]);

  useEffect(() => {
    if (!active) return;
    if (initializedRef.current !== profile || !ready) {
      initializedRef.current = profile;
      void refreshEnv().then((info) => {
        if (
          info?.installed &&
          info.hasLogin &&
          profile === useNotebookLmStore.getState().profile
        ) {
          void refreshNotebooks();
        }
      });
    }
  }, [active, ready, profile, refreshEnv, refreshNotebooks]);

  useEffect(() => {
    if (!mcpOpen) return;
    let current = true;
    setMcpConfig(null);
    void notebookLmApi.getMcpConfig(profile).then(
      (config) => {
        if (current) setMcpConfig(config);
      },
      (err) => {
        if (current) {
          setError(String(err));
          setMcpOpen(false);
        }
      },
    );
    return () => {
      current = false;
    };
  }, [mcpOpen, profile]);

  useEffect(() => {
    setError('');
    setTurns([]);
    setPending(null);
    setConversationId(null);
    setDescription(
      summaries.current.get(JSON.stringify([profile, selectedNotebookId])) ??
        null,
    );
    setDescriptionLoading(false);
    setDescriptionError('');
    setSources([]);
    setSourcesLoading(false);
    setArtifacts([]);
    setNotes([]);
    setPreview(null);
    setSelectedSourceIds([]);
    previousSourceCount.current = 0;
    downloadRef.current.clear();
    followChat.current = true;
    if (chatScrollRef.current) chatScrollRef.current.scrollTop = 0;
    return () => {
      reads.clear();
      querySeqRef.current++;
    };
  }, [profile, selectedNotebookId, reads]);

  useEffect(() => {
    if (!active || !ready || viewMode !== 'studio' || !selectedNotebookId)
      return;
    void refreshNotebookDetails(selectedNotebookId);
  }, [active, ready, viewMode, selectedNotebookId, refreshNotebookDetails]);

  // Uploads from the shelf bypass this component. Do not hide those writes
  // behind the short window used for ordinary tab switches.
  useEffect(
    () =>
      useNotebookLmStore.subscribe((state, prev) => {
        const write = state.lastModalWrite;
        if (
          !write ||
          write === prev.lastModalWrite ||
          write.profile !== profile
        )
          return;
        if (write.section === 'notebook') {
          setNotebooks((items) => [
            write.notebook,
            ...items.filter((n) => n.id !== write.notebook.id),
          ]);
          return;
        }
        if (write.notebookId !== selectedNotebookId) return;
        reads.invalidate(write.section);
        if (write.section === 'sources') reads.invalidate('overview');
        if (active && ready) void refreshNotebookDetails(write.notebookId);
      }),
    [active, ready, selectedNotebookId, profile, reads, refreshNotebookDetails],
  );

  useEffect(() => {
    const el = chatScrollRef.current;
    if (!active || !el || !querying || !el.firstElementChild) return;
    const observer = new ResizeObserver(() => {
      if (followChat.current) el.scrollTop = el.scrollHeight;
    });
    observer.observe(el.firstElementChild);
    return () => observer.disconnect();
  }, [active, querying]);

  const handleChatScroll = () => {
    const el = chatScrollRef.current;
    if (!el) return;
    followChat.current = el.scrollHeight - el.scrollTop - el.clientHeight <= 80;
    setShowScrollBottom(!followChat.current);
  };

  const scrollToBottom = () => {
    const el = chatScrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  };

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setNotice(`已复制${label}`);
    } catch {
      setError(`复制${label}失败，请手动复制。`);
    }
  };

  const saveToKnowledgeBase = useCallback(
    async (title: string, markdown: string, category = 'NotebookLM') => {
      await libraryApi.createTextDocument({
        kind: 'doc',
        category,
        title: title.trim() || 'NotebookLM 笔记',
        source: markdown,
      });
      const host = getNotebookHostHandlers();
      if (host) {
        await host.onRefreshLibrary();
      } else {
        onRefreshLibrary();
      }
      notifyHost(`已保存「${title}」到知识库（${category}）`);
    },
    [notifyHost, onRefreshLibrary],
  );

  const previewNote = useCallback((note: NotebookNote) => {
    setPreview({ title: note.title, text: note.content });
  }, []);

  const playLocalAudio = (
    id: string,
    title: string,
    localPath: string,
    subtitle: string,
  ) => {
    const syntheticEpisode: FeedArticle = {
      id,
      channelId: 'notebooklm-audio',
      channelTitle: subtitle || 'NotebookLM 音频概览',
      guid: id,
      title,
      author: 'NotebookLM Studio',
      url: '',
      content: '',
      summary: '由 Google NotebookLM 生成并已下载到本地的音频概览。',
      publishedAt: Math.floor(Date.now() / 1000),
      readStatus: 'unread',
      starred: false,
      readingTimeMin: 0,
      createdAt: Math.floor(Date.now() / 1000),
      audioUrl: notebookLmApi.toPlayableAudioUrl(localPath),
      audioType: 'audio/mp4',
    };
    playArticle(syntheticEpisode);
    useWorkspaceStore.getState().setFeedSection('podcasts');
    notifyHost(`正在播放「${title}」`);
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

  const handleCreateNotebook = async (
    titleOverride?: string,
    category?: string,
  ) => {
    const title = (titleOverride ?? newNbTitle).trim();
    if (!title) return;
    setError('');
    setBusy(true);
    try {
      const created = await notebookLmApi.createNotebook(title, profile);
      setNotebooks((prev) => [created, ...prev]);
      updateHubMeta(created.id, {
        ...(category?.trim() ? { category: category.trim() } : {}),
        lastOpenedAt: Date.now(),
      });
      setSelectedNotebookId(created.id);
      setViewMode('studio');
      setNewNbTitle('');
      setCreateNbOpen(false);
      notifyHost(`已创建笔记本「${created.title}」`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleAddUrlSource = async () => {
    if (!selectedNotebookId || !addUrlDraft.trim()) return;
    setError('');
    setBusy(true);
    try {
      await notebookLmApi.addSourceUrl(
        selectedNotebookId,
        addUrlDraft.trim(),
        profile,
      );
      setAddUrlDraft('');
      await refreshAfterUpload(selectedNotebookId);
      notifyHost('已添加网页/视频来源');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleAddLocalFile = async () => {
    if (!selectedNotebookId) return;
    setError('');
    setBusy(true);
    try {
      const filePath = await notebookLmApi.pickLocalSourceFile();
      if (!filePath) return;
      await notebookLmApi.addSourceFile(
        selectedNotebookId,
        filePath,
        null,
        profile,
      );
      await refreshAfterUpload(selectedNotebookId);
      notifyHost('已上传本地文件来源');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleAddLibraryBook = async (
    kind: 'epub' | 'pdf',
    relativePath: string,
    title: string,
  ) => {
    if (!selectedNotebookId) return;
    const confirmed = window.confirm(
      `确认将「${title}」正文上传至 Google NotebookLM 云端账号吗？\n\n（调用非官方社区 nlm CLI，请确认不含私密资料）`,
    );
    if (!confirmed) return;
    setError('');
    setBusy(true);
    try {
      if (kind === 'epub') {
        const exported = await notebookLmApi.exportEpubSource(
          relativePath,
          null,
        );
        await notebookLmApi.addSourceFile(
          selectedNotebookId,
          exported.filePath,
          exported.title,
          profile,
        );
      } else {
        await notebookLmApi.addSourceFile(
          selectedNotebookId,
          relativePath,
          title,
          profile,
        );
      }
      setAddSourceOpen(false);
      await refreshAfterUpload(selectedNotebookId);
      notifyHost(`已将「${title}」添加为笔记本来源`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCreateNote = async (title: string, content: string) => {
    if (!selectedNotebookId || !content.trim()) return;
    setError('');
    setBusy(true);
    try {
      const created = await notebookLmApi.createNote(
        selectedNotebookId,
        title.trim() || '学习笔记',
        content.trim(),
        profile,
      );
      const store = useNotebookLmStore.getState();
      if (
        store.selectedNotebookId !== selectedNotebookId ||
        store.profile !== profile
      )
        return;
      reads.invalidate('notes');
      setNotes((prev) => [
        created,
        ...prev.filter((note) => note.id !== created.id),
      ]);
      setNoteTitleDraft('');
      setNoteContentDraft('');
      setAddNoteOpen(false);
      notifyHost(`已保存到笔记本笔记「${created.title}」`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleResearchStart = async () => {
    if (!selectedNotebookId || !discoverQuery.trim()) return;
    setError('');
    setBusy(true);
    try {
      const msg = await notebookLmApi.startResearch(
        selectedNotebookId,
        discoverQuery.trim(),
        {
          source: discoverSource,
          mode: discoverMode,
          profile,
        },
      );
      setDiscoverQuery('');
      notifyHost(msg);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleAsk = async (question: string) => {
    const prompt = question.trim();
    if (!selectedNotebookId || !prompt || querying || !selectedSourceIds.length)
      return;
    const seq = ++querySeqRef.current;
    const count = selectedSourceIds.length;
    const turn = {
      id: 'turn-' + seq,
      question: prompt,
      sourceCount: count,
      createdAt: Date.now(),
    };
    let partial = '';
    setError('');
    setPending({ prompt, count });
    followChat.current = true;
    try {
      const result = await notebookLmApi.query(selectedNotebookId, prompt, {
        // The CLI re-fetches notebook metadata when the source list is omitted.
        sourceIds: selectedSourceIds,
        conversationId,
        profile,
        onAnswer: (text) => {
          if (querySeqRef.current !== seq) return;
          partial = text;
          answerRef.current?.(text);
        },
      });
      if (querySeqRef.current !== seq) return;
      if (result.conversationId) setConversationId(result.conversationId);
      setTurns((prev) => [
        ...prev,
        { ...turn, answer: result.answer, citations: result.citations },
      ]);
    } catch (err) {
      if (querySeqRef.current !== seq) return;
      setTurns((prev) => [
        ...prev,
        {
          ...turn,
          answer: partial,
          citations: [],
          failure: err instanceof Error ? err.message : String(err),
        },
      ]);
    } finally {
      if (querySeqRef.current === seq) {
        setPending(null);
        requestAnimationFrame(() => {
          if (querySeqRef.current === seq && followChat.current)
            scrollToBottom();
        });
      }
    }
  };

  const handleCreateArtifact = async (kind: NotebookArtifactKind) => {
    if (!selectedNotebookId || !selectedSourceIds.length) return;
    setError('');
    setBusy(true);
    const activeIds =
      selectedSourceIds.length > 0 && selectedSourceIds.length < sources.length
        ? selectedSourceIds
        : undefined;
    try {
      const created = await notebookLmApi.createArtifact(
        selectedNotebookId,
        kind,
        {
          instructions: studioFocus || null,
          language: 'zh-Hans',
          sourceIds: activeIds,
          profile,
        },
      );
      if (
        useNotebookLmStore.getState().selectedNotebookId !== selectedNotebookId
      )
        return;
      reads.invalidate('artifacts');
      setArtifacts((prev) => [
        created,
        ...prev.filter((item) => item.id !== created.id),
      ]);
      notifyHost(
        `已发起生成「${studioTileLabel(kind)}」，完成后可在下方播放或导入`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleReuseArtifact = async (
    artifact: NotebookArtifact,
    previewOnly = false,
  ) => {
    if (!selectedNotebookId) return;
    setError('');
    setBusy(true);
    try {
      setLoadingArtifact(artifact.id);
      const dl =
        downloadRef.current.get(artifact.id) ??
        (await notebookLmApi.downloadArtifact(
          selectedNotebookId,
          artifact.id,
          artifact.kind,
          artifact.title,
          profile,
        ));
      const current = useNotebookLmStore.getState();
      if (
        current.selectedNotebookId !== selectedNotebookId ||
        current.profile !== profile
      )
        return;
      if (downloadRef.current.size >= 8)
        downloadRef.current.delete(downloadRef.current.keys().next().value!);
      downloadRef.current.set(artifact.id, dl);
      if (
        previewOnly ||
        ['video', 'infographic', 'slides', 'comic', 'site'].includes(
          artifact.kind,
        )
      ) {
        setPreview({ title: dl.title, file: dl });
        return;
      }
      if (artifact.kind !== 'audio' && !dl.textContent?.trim()) {
        setPreview({ title: dl.title, file: dl });
        return;
      }
      if (artifact.kind === 'audio') {
        recordDownloadedAudio({
          id: artifact.id,
          notebookId: selectedNotebookId,
          title: dl.title,
          localPath: dl.localPath,
          byteSize: dl.byteSize,
          createdAt: Date.now(),
        });
        playLocalAudio(
          `nlm-audio-${artifact.id}`,
          dl.title,
          dl.localPath,
          selectedNotebook?.title ?? 'NotebookLM 音频概览',
        );
        return;
      }
      if (artifact.kind === 'mind_map') {
        const md = convertMindMapArtifactToMarkdown(dl.textContent, dl.title);
        const host = getNotebookHostHandlers();
        if (host) {
          host.onOpenMindmap(md, dl.title);
          host.onNotify(`已将「${dl.title}」导入思维导图工作区`);
        } else {
          await saveToKnowledgeBase(dl.title, md, 'NotebookLM');
        }
        return;
      }
      if (artifact.kind === 'quiz' || artifact.kind === 'flashcards') {
        const md = convertQuizOrFlashcardsToMarkdown(
          artifact.kind,
          dl.textContent,
          dl.title,
        );
        await saveToKnowledgeBase(dl.title, md, 'NotebookLM 测验');
        return;
      }
      const md =
        dl.textContent?.trim() && artifact.kind !== 'site'
          ? dl.textContent
          : `# ${dl.title}\n\n产物已下载至本地：\n\n\`${dl.localPath}\`\n`;
      await saveToKnowledgeBase(dl.title, md, 'NotebookLM');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
      setLoadingArtifact('');
    }
  };

  const sourceNames = useMemo(
    () => new Map(sources.map((item) => [item.id, item.title])),
    [sources],
  );
  const previewSource = useCallback(
    (sourceId: string, title: string) => {
      setPreview({
        title,
        loadSource: () => notebookLmApi.sourceContent(sourceId, profile),
      });
    },
    [profile],
  );
  const checkedCount =
    sources.length > 0
      ? selectedSourceIds.length
      : (selectedNotebook?.sourceCount ?? 0);

  const suggestedPrompts = useMemo(() => {
    const raw = description?.suggestedTopics ?? [];
    if (raw.length >= 3) return raw.slice(0, 3);
    const title = selectedNotebookDisplayTitle || '这些资料';
    const fallbacks = [
      `概括「${title}」的核心概念与知识脉络？`,
      `这些来源之间有哪些关键联系与前置依赖？`,
      `列出最值得复习的 5 个要点与常见误区。`,
    ];
    return [...raw, ...fallbacks].slice(0, 3);
  }, [description?.suggestedTopics, selectedNotebookDisplayTitle]);

  const filteredBooks = useMemo(() => {
    if (!addSourceOpen) return [];
    const q = libraryFilter.trim().toLowerCase();
    const items = [
      ...libraryBooks.map((b) => ({
        key: `epub:${b.relativePath}`,
        kind: 'epub' as const,
        title: b.title,
        relativePath: b.relativePath,
      })),
      ...libraryPdfBooks.map((b) => ({
        key: `pdf:${b.relativePath}`,
        kind: 'pdf' as const,
        title: b.title,
        relativePath: b.relativePath,
      })),
    ];
    if (!q) return items.slice(0, 24);
    return items
      .filter((item) => item.title.toLowerCase().includes(q))
      .slice(0, 24);
  }, [addSourceOpen, libraryBooks, libraryPdfBooks, libraryFilter]);

  const notebookMetaLine = useMemo(() => {
    if (!selectedNotebook) return '选择或创建笔记本以开始研究';
    const count = sources.length || selectedNotebook.sourceCount || 0;
    const datePart = selectedNotebook.updatedAt
      ? selectedNotebook.updatedAt.slice(0, 10)
      : '';
    return datePart ? `${count} 个来源 · ${datePart}` : `${count} 个来源`;
  }, [selectedNotebook, sources.length]);

  const actionLabelForArtifact = (kind: NotebookArtifactKind): string => {
    if (kind === 'audio') return '播放';
    if (kind === 'mind_map') return '导图';
    if (
      kind === 'video' ||
      kind === 'slides' ||
      kind === 'infographic' ||
      kind === 'comic' ||
      kind === 'site'
    ) {
      return '下载';
    }
    return '入库';
  };

  return (
    <div className="nlm-ws" aria-label="研究笔记本工作区">
      {preview && active && (
        <NotebookPreviewDialog
          preview={preview}
          onClose={() => setPreview(null)}
        />
      )}
      {/* Slim Notebook Header Bar */}
      <header className="nlm-ws-topbar">
        <div className="nlm-ws-topbar-left">
          {viewMode === 'studio' ? (
            <>
              <button
                type="button"
                className="nlm-ws-back-hub-btn"
                title="返回研究笔记本卡片总览"
                onClick={backToHub}
              >
                <BackChevronGlyph />
                <span className="nlm-ws-brand" aria-hidden="true">
                  <NotebookBrandGlyph />
                </span>
                <span>全部笔记本</span>
              </button>
              <span className="nlm-ws-topbar-sep" aria-hidden="true" />
              {notebooks.length > 0 ? (
                <div className="nlm-ws-nb-picker" ref={nbMenuRef}>
                  <button
                    type="button"
                    className={`nlm-ws-nb-trigger${nbMenuOpen ? ' is-open' : ''}`}
                    aria-label="切换研究笔记本"
                    aria-haspopup="listbox"
                    aria-expanded={nbMenuOpen}
                    onClick={() => setNbMenuOpen((v) => !v)}
                  >
                    <span className="nlm-ws-nb-trigger-label">
                      {selectedNotebookDisplayTitle || '选择笔记本'}
                    </span>
                    <ChevronDownGlyph />
                  </button>
                  {nbMenuOpen && (
                    <div
                      className="nlm-ws-nb-popover"
                      role="listbox"
                      aria-label="笔记本列表"
                    >
                      <button
                        type="button"
                        className="nlm-ws-nb-option is-hub-entry"
                        onClick={backToHub}
                      >
                        <span className="nlm-ws-nb-option-title">
                          ← 返回卡片总览（{notebooks.length}）
                        </span>
                      </button>
                      <div className="nlm-ws-nb-popover-sep" />
                      {notebooks.map((nb) => {
                        const isActive = nb.id === selectedNotebookId;
                        const label = resolveNotebookDisplayTitle(
                          nb,
                          hubMeta[nb.id],
                        );
                        return (
                          <button
                            key={nb.id}
                            type="button"
                            role="option"
                            aria-selected={isActive}
                            className={`nlm-ws-nb-option${isActive ? ' is-active' : ''}`}
                            onClick={() => {
                              openNotebookFromHub(nb.id);
                            }}
                          >
                            <span
                              className="nlm-ws-nb-option-title"
                              title={label}
                            >
                              {label}
                            </span>
                            <span className="nlm-ws-nb-option-meta">
                              {typeof nb.sourceCount === 'number'
                                ? `${nb.sourceCount} 源`
                                : ''}
                              {isActive ? ' ✓' : ''}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              ) : (
                <span className="nlm-ws-title-static">研究笔记本</span>
              )}
            </>
          ) : (
            <>
              <span className="nlm-ws-brand" aria-hidden="true">
                <NotebookBrandGlyph />
              </span>
              <span className="nlm-ws-title-static">研究笔记本</span>
            </>
          )}
          <button
            type="button"
            className={`nlm-ws-icon-btn${refreshing ? ' is-spinning' : ''}`}
            title={refreshing ? '正在刷新…' : '刷新笔记本与来源'}
            aria-label="刷新笔记本与来源"
            disabled={busy || envLoading || refreshing}
            onClick={() => void handleRefreshAll()}
          >
            <RefreshGlyph />
          </button>
        </div>

        <div className="nlm-ws-topbar-right">
          {viewMode === 'studio' &&
            (createNbOpen ? (
              <>
                <input
                  type="text"
                  className="nlm-ws-input"
                  style={{ width: '170px', height: '28px' }}
                  placeholder="新笔记本标题…"
                  value={newNbTitle}
                  onChange={(e) => setNewNbTitle(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleCreateNotebook();
                    if (e.key === 'Escape') setCreateNbOpen(false);
                  }}
                  autoFocus
                />
                <button
                  type="button"
                  className="nlm-ws-pill-btn is-primary"
                  disabled={!ready || busy || !newNbTitle.trim()}
                  onClick={() => void handleCreateNotebook()}
                >
                  确认
                </button>
                <button
                  type="button"
                  className="nlm-ws-pill-btn"
                  onClick={() => setCreateNbOpen(false)}
                >
                  取消
                </button>
              </>
            ) : (
              <button
                type="button"
                className="nlm-ws-pill-btn"
                disabled={!ready || busy}
                onClick={() => setCreateNbOpen(true)}
              >
                + 创建笔记本
              </button>
            ))}

          <button
            type="button"
            className="nlm-ws-pill-btn"
            onClick={() => setMcpOpen((v) => !v)}
          >
            MCP
          </button>

          {env && env.profiles.length > 0 && (
            <select
              className="nlm-ws-mini-select"
              aria-label="选择 NotebookLM 账号 Profile"
              value={profile}
              onChange={(e) => {
                setNotebooks([]);
                setSelectedNotebookId(null);
                setViewMode('hub');
                setProfile(e.target.value);
              }}
            >
              <option value="">默认账号</option>
              {env.profiles.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          )}

          <span
            className={`nlm-ws-auth-badge${ready ? ' is-ready' : ' is-warn'}`}
          >
            {envLoading
              ? '检测中'
              : ready
                ? '已就绪'
                : env?.installed
                  ? '未登录'
                  : '未安装'}
          </span>
        </div>
      </header>

      {/* Optional MCP Config Strip */}
      {mcpOpen && mcpConfig && (
        <div className="nlm-ws-mcp-panel" role="region" aria-label="MCP 配置">
          <div className="nlm-ws-drawer-head">
            <span>
              Agent MCP（notebooklm-mcp）·{' '}
              {mcpConfig.available ? '已安装' : '未安装'}
            </span>
            <div className="nlm-ws-strip-actions">
              <button
                type="button"
                className="nlm-ws-artifact-cta"
                onClick={() =>
                  void copyText(mcpConfig.claudeAddCommand, 'Claude MCP 命令')
                }
              >
                复制命令
              </button>
              <button
                type="button"
                className="nlm-ws-artifact-cta"
                onClick={() =>
                  void copyText(mcpConfig.configJson, 'MCP JSON 配置')
                }
              >
                复制 JSON
              </button>
              <button
                type="button"
                className="nlm-ws-artifact-cta"
                onClick={() => setMcpOpen(false)}
              >
                收起
              </button>
            </div>
          </div>
          <pre className="nlm-ws-mcp-code">{mcpConfig.claudeAddCommand}</pre>
          <pre className="nlm-ws-mcp-code">{mcpConfig.configJson}</pre>
        </div>
      )}

      {/* Environment / Auth / Feedback Banners */}
      {env && !env.installed && (
        <div className="nlm-ws-strip" role="status">
          <div className="nlm-ws-strip-copy">
            <span>未检测到本机 nlm CLI（非官方接口）：</span>
            <code>{env.installCommand}</code>
          </div>
          <div className="nlm-ws-strip-actions">
            <button
              type="button"
              className="nlm-ws-artifact-cta"
              onClick={() => void copyText(env.installCommand, '安装命令')}
            >
              复制命令
            </button>
          </div>
        </div>
      )}

      {env && env.installed && !env.hasLogin && (
        <div className="nlm-ws-strip" role="status">
          <div className="nlm-ws-strip-copy">
            <span>
              已安装 {env.cliVersion || 'nlm'}，尚未登录 Google
              账号（推荐导入已登录 Chrome 导出的 Cookie 文件，或使用独立 Chrome
              登录）
            </span>
          </div>
          <div className="nlm-ws-strip-actions">
            <button
              type="button"
              className="nlm-ws-pill-btn is-primary"
              style={{ height: '26px' }}
              disabled={busy}
              onClick={() => void handleImportCookies()}
            >
              导入 Cookie 文件
            </button>
            <button
              type="button"
              className="nlm-ws-artifact-cta"
              disabled={busy}
              onClick={() => void handleLaunchLogin()}
            >
              独立 Chrome 登录
            </button>
            <button
              type="button"
              className="nlm-ws-artifact-cta"
              disabled={busy}
              onClick={() => setCdpOpen((v) => !v)}
            >
              连接 CDP
            </button>
          </div>
        </div>
      )}

      {env && env.installed && !env.hasLogin && cdpOpen && (
        <div
          className="nlm-ws-strip is-info"
          role="region"
          aria-label="CDP 登录"
        >
          <div className="nlm-ws-strip-copy">
            <span>本机 CDP 地址：</span>
            <input
              type="url"
              className="nlm-ws-input"
              style={{ width: '210px', height: '24px' }}
              value={cdpUrl}
              onChange={(e) => setCdpUrl(e.target.value)}
              placeholder="http://127.0.0.1:18800"
            />
          </div>
          <div className="nlm-ws-strip-actions">
            <button
              type="button"
              className="nlm-ws-artifact-cta"
              disabled={busy || !cdpUrl.trim()}
              onClick={() => void handleLoginCdp()}
            >
              连接并登录
            </button>
            <button
              type="button"
              className="nlm-ws-artifact-cta"
              onClick={() => setCdpOpen(false)}
            >
              收起
            </button>
          </div>
        </div>
      )}

      {error && (
        <div className="nlm-ws-strip is-error" role="alert">
          <span>{error}</span>
          <button
            type="button"
            className="nlm-ws-artifact-cta"
            onClick={() => setError('')}
          >
            知道了
          </button>
        </div>
      )}

      {notice && !error && (
        <div className="nlm-ws-strip is-info" role="status">
          <span>{notice}</span>
          <button
            type="button"
            className="nlm-ws-artifact-cta"
            onClick={() => setNotice('')}
          >
            关闭
          </button>
        </div>
      )}

      {/* Entry Hub Card Grid vs 3-Column Studio Layout */}
      {viewMode === 'hub' || !selectedNotebook ? (
        <NotebookHubView
          notebooks={notebooks}
          loading={notebooksLoading || envLoading}
          ready={ready}
          busy={busy}
          env={env}
          metaMap={hubMeta}
          categories={hubCategories}
          onOpenNotebook={openNotebookFromHub}
          onCreateNotebook={(title, cat) => handleCreateNotebook(title, cat)}
          onUpdateMeta={updateHubMeta}
          onAddCategory={addHubCategory}
          onCopyText={(text, label) => void copyText(text, label)}
          onImportCookies={() => void handleImportCookies()}
          onLaunchLogin={() => void handleLaunchLogin()}
          onToggleCdp={() => setCdpOpen((v) => !v)}
        />
      ) : (
        <div className="nlm-ws-columns">
          {/* LEFT COLUMN: 来源 */}
          <aside
            className={`nlm-ws-col nlm-ws-col-sources${leftCollapsed ? ' is-collapsed' : ''}`}
            aria-label="笔记本来源"
          >
            {leftCollapsed ? (
              <>
                <button
                  type="button"
                  className="nlm-ws-icon-btn"
                  title="展开来源栏"
                  aria-label="展开来源栏"
                  onClick={() => setLeftCollapsed(false)}
                >
                  <PanelGlyph />
                </button>
                <span className="nlm-ws-collapsed-label">来源</span>
              </>
            ) : (
              <>
                <div className="nlm-ws-col-head">
                  <h3>来源</h3>
                  <button
                    type="button"
                    className="nlm-ws-icon-btn"
                    title="收起来源栏"
                    aria-label="收起来源栏"
                    onClick={() => setLeftCollapsed(true)}
                  >
                    <PanelGlyph />
                  </button>
                </div>
                <div className="nlm-ws-col-body">
                  <div className="nlm-ws-dual-actions">
                    <button
                      type="button"
                      className={`nlm-ws-action-pill${addSourceOpen ? ' is-active' : ''}`}
                      disabled={!ready || !selectedNotebookId || busy}
                      onClick={() => {
                        setAddSourceOpen((v) => !v);
                        setAddNoteOpen(false);
                      }}
                    >
                      + 添加来源
                    </button>
                    <button
                      type="button"
                      className={`nlm-ws-action-pill${addNoteOpen ? ' is-active' : ''}`}
                      disabled={!ready || !selectedNotebookId || busy}
                      onClick={() => {
                        setAddNoteOpen((v) => !v);
                        setAddSourceOpen(false);
                      }}
                    >
                      + 创建笔记
                    </button>
                  </div>

                  {addSourceOpen && (
                    <div className="nlm-ws-drawer-card">
                      <div className="nlm-ws-drawer-head">
                        <span>添加来源至当前笔记本</span>
                        <button
                          type="button"
                          className="nlm-ws-icon-btn"
                          aria-label="关闭添加来源面板"
                          onClick={() => setAddSourceOpen(false)}
                        >
                          ×
                        </button>
                      </div>
                      <div className="nlm-ws-discover-row">
                        <input
                          type="url"
                          className="nlm-ws-input"
                          placeholder="粘贴网页或 YouTube 链接…"
                          value={addUrlDraft}
                          onChange={(e) => setAddUrlDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') void handleAddUrlSource();
                          }}
                        />
                        <button
                          type="button"
                          className="nlm-ws-artifact-cta"
                          disabled={busy || !addUrlDraft.trim()}
                          onClick={() => void handleAddUrlSource()}
                        >
                          添加
                        </button>
                      </div>
                      <button
                        type="button"
                        className="nlm-ws-action-pill"
                        disabled={busy}
                        onClick={() => void handleAddLocalFile()}
                      >
                        上传本地文件（PDF/MD/TXT）
                      </button>
                      {libraryBooks.length + libraryPdfBooks.length > 0 && (
                        <>
                          <input
                            type="search"
                            className="nlm-ws-input"
                            placeholder="从当前书架挑选书籍…"
                            value={libraryFilter}
                            onChange={(e) => setLibraryFilter(e.target.value)}
                          />
                          <div className="nlm-ws-book-picker">
                            {filteredBooks.map((item) => (
                              <div
                                className="nlm-ws-book-pick-row"
                                key={item.key}
                              >
                                <span title={item.title}>{item.title}</span>
                                <button
                                  type="button"
                                  className="nlm-ws-artifact-cta"
                                  disabled={busy}
                                  onClick={() =>
                                    void handleAddLibraryBook(
                                      item.kind,
                                      item.relativePath,
                                      item.title,
                                    )
                                  }
                                >
                                  发送
                                </button>
                              </div>
                            ))}
                          </div>
                        </>
                      )}
                    </div>
                  )}

                  {addNoteOpen && (
                    <div className="nlm-ws-drawer-card">
                      <div className="nlm-ws-drawer-head">
                        <span>新建笔记本笔记</span>
                        <button
                          type="button"
                          className="nlm-ws-icon-btn"
                          aria-label="关闭新建笔记面板"
                          onClick={() => setAddNoteOpen(false)}
                        >
                          ×
                        </button>
                      </div>
                      <input
                        type="text"
                        className="nlm-ws-input"
                        placeholder="笔记标题"
                        value={noteTitleDraft}
                        onChange={(e) => setNoteTitleDraft(e.target.value)}
                      />
                      <textarea
                        className="nlm-ws-textarea"
                        placeholder="输入笔记内容…"
                        value={noteContentDraft}
                        onChange={(e) => setNoteContentDraft(e.target.value)}
                      />
                      <div className="nlm-ws-discover-row">
                        <button
                          type="button"
                          className="nlm-ws-pill-btn is-primary"
                          style={{ height: '26px' }}
                          disabled={busy || !noteContentDraft.trim()}
                          onClick={() =>
                            void handleCreateNote(
                              noteTitleDraft,
                              noteContentDraft,
                            )
                          }
                        >
                          保存至云端
                        </button>
                        <button
                          type="button"
                          className="nlm-ws-artifact-cta"
                          disabled={!noteContentDraft.trim()}
                          onClick={() => {
                            void saveToKnowledgeBase(
                              noteTitleDraft || 'NotebookLM 笔记',
                              `# ${noteTitleDraft || 'NotebookLM 笔记'}\n\n${noteContentDraft}`,
                            );
                          }}
                        >
                          存到知识库
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Web Discovery Card */}
                  <div className="nlm-ws-discover-card">
                    <input
                      type="text"
                      className="nlm-ws-discover-input"
                      placeholder="在网络中搜索新来源"
                      value={discoverQuery}
                      disabled={!ready || !selectedNotebookId || busy}
                      onChange={(e) => setDiscoverQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void handleResearchStart();
                      }}
                    />
                    <div className="nlm-ws-discover-row">
                      <div className="nlm-ws-discover-pills">
                        <label className="nlm-ws-discover-pill">
                          <SourceGlyph
                            kind={discoverSource === 'drive' ? 'GD' : 'WEB'}
                          />
                          <select
                            className="nlm-ws-mini-select"
                            aria-label="来源检索范围"
                            value={discoverSource}
                            onChange={(e) =>
                              setDiscoverSource(
                                e.target.value === 'drive' ? 'drive' : 'web',
                              )
                            }
                          >
                            <option value="web">Web</option>
                            <option value="drive">Drive</option>
                          </select>
                          <ChevronDownGlyph />
                        </label>
                        <label className="nlm-ws-discover-pill">
                          <SourceGlyph kind="research" />
                          <select
                            className="nlm-ws-mini-select"
                            aria-label="检索深度"
                            value={discoverMode}
                            onChange={(e) =>
                              setDiscoverMode(
                                e.target.value === 'deep' ? 'deep' : 'fast',
                              )
                            }
                          >
                            <option value="fast">Fast Research</option>
                            <option value="deep">Deep Research</option>
                          </select>
                          <ChevronDownGlyph />
                        </label>
                      </div>
                      <button
                        type="button"
                        className="nlm-ws-icon-btn"
                        title="开始搜索新来源"
                        aria-label="开始搜索新来源"
                        disabled={
                          !ready ||
                          !selectedNotebookId ||
                          !discoverQuery.trim() ||
                          busy
                        }
                        onClick={() => void handleResearchStart()}
                      >
                        <ArrowRightGlyph />
                      </button>
                    </div>
                  </div>

                  <SourcePicker
                    key={JSON.stringify([profile, selectedNotebookId])}
                    sources={sources}
                    sourcesLoading={sourcesLoading}
                    ready={ready}
                    selectedSourceIds={selectedSourceIds}
                    setSelectedSourceIds={setSelectedSourceIds}
                    previewSource={previewSource}
                    notes={notes}
                    previewNote={previewNote}
                    saveToKnowledgeBase={saveToKnowledgeBase}
                  />
                </div>
              </>
            )}
          </aside>

          {/* CENTER COLUMN: Overview & Grounded Chat */}
          <section
            className="nlm-ws-col nlm-ws-col-chat"
            aria-label="笔记本概览与问答"
          >
            <div
              ref={chatScrollRef}
              className="nlm-ws-chat-scroll"
              onScroll={handleChatScroll}
            >
              <div className="nlm-ws-chat-inner">
                {!ready ? (
                  <div className="nlm-ws-empty-center">
                    <span className="nlm-ws-hero-badge" aria-hidden="true">
                      <NotebookBrandGlyph size={22} />
                    </span>
                    <h2>连接 Google NotebookLM 研究笔记本</h2>
                    <p>
                      在 Seamind
                      内整合来源管理、跨源引用问答、音频概览、思维导图与测验生成。请先完成上方提示的安装或登录步骤。
                    </p>
                    {env?.installed && !env.hasLogin && (
                      <div className="nlm-ws-strip-actions">
                        <button
                          type="button"
                          className="nlm-ws-pill-btn is-primary"
                          disabled={busy}
                          onClick={() => void handleImportCookies()}
                        >
                          导入 Cookie 文件
                        </button>
                        <button
                          type="button"
                          className="nlm-ws-pill-btn"
                          disabled={busy}
                          onClick={() => void handleLaunchLogin()}
                        >
                          独立 Chrome 登录
                        </button>
                      </div>
                    )}
                  </div>
                ) : !selectedNotebook ? (
                  <div className="nlm-ws-empty-center">
                    <span className="nlm-ws-hero-badge" aria-hidden="true">
                      <NotebookBrandGlyph size={22} />
                    </span>
                    <h2>还没有选中的研究笔记本</h2>
                    <p>
                      点击右上角「+
                      创建笔记本」新建一个笔记本，或从书架、论文、播放器与知识库一键发送资料。
                    </p>
                    <button
                      type="button"
                      className="nlm-ws-pill-btn is-primary"
                      onClick={() => setCreateNbOpen(true)}
                    >
                      + 创建第一个笔记本
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="nlm-ws-hero">
                      <span className="nlm-ws-hero-badge" aria-hidden="true">
                        <BookCoverGlyph />
                      </span>
                      <h1>{selectedNotebookDisplayTitle}</h1>
                      <span className="nlm-ws-hero-meta">
                        {notebookMetaLine}
                      </span>
                    </div>

                    {description?.summary && (
                      <div className="nlm-ws-overview">
                        <NotebookMarkdown text={description.summary} />
                      </div>
                    )}
                    {descriptionError ? (
                      <p className="nlm-ws-overview is-muted" role="status">
                        {descriptionError}
                      </p>
                    ) : descriptionLoading && !description?.summary ? (
                      <p className="nlm-ws-overview is-muted">
                        正在读取摘要与推荐问题…
                      </p>
                    ) : !description?.summary &&
                      !sourcesLoading &&
                      !sources.length ? (
                      <p className="nlm-ws-overview is-muted">
                        添加来源后即可生成摘要并提问。
                      </p>
                    ) : null}

                    <div className="nlm-ws-overview-actions">
                      <button
                        type="button"
                        className="nlm-ws-ghost-btn"
                        disabled={!description?.summary || busy}
                        onClick={() => {
                          if (!description?.summary) return;
                          void handleCreateNote(
                            `${selectedNotebook.title} · 概览`,
                            description.summary,
                          );
                        }}
                      >
                        <PinGlyph />
                        <span>保存到笔记</span>
                      </button>
                      <button
                        type="button"
                        className="nlm-ws-ghost-btn"
                        disabled={!description?.summary}
                        onClick={() => {
                          if (description?.summary) {
                            void copyText(description.summary, '笔记本摘要');
                          }
                        }}
                      >
                        <CopyGlyph />
                        <span>复制</span>
                      </button>
                      <button
                        type="button"
                        className="nlm-ws-ghost-btn"
                        disabled={descriptionLoading || busy}
                        onClick={() =>
                          void refreshDescription(selectedNotebook.id)
                        }
                      >
                        <RefreshGlyph />
                        <span>刷新摘要</span>
                      </button>
                      {descriptionError &&
                        !description?.summary &&
                        selectedSourceIds.length > 0 && (
                          <button
                            type="button"
                            className="nlm-ws-ghost-btn"
                            disabled={querying}
                            onClick={() =>
                              void handleAsk(
                                '请基于已选来源，概括主要内容、核心概念和它们之间的关系，并标注引用来源。',
                              )
                            }
                          >
                            在对话中生成摘要
                          </button>
                        )}
                    </div>

                    <div className="nlm-ws-prompt-grid">
                      {suggestedPrompts.map((prompt) => (
                        <button
                          key={prompt}
                          type="button"
                          className="nlm-ws-prompt-card"
                          disabled={querying || !selectedSourceIds.length}
                          onClick={() => void handleAsk(prompt)}
                        >
                          <span>{prompt}</span>
                          <PromptArrowGlyph />
                        </button>
                      ))}
                    </div>

                    {(turns.length > 0 || pending) && (
                      <div className="nlm-ws-turn-list">
                        {turns.map((turn) => (
                          <article className="nlm-ws-turn" key={turn.id}>
                            <div className="nlm-ws-turn-q">{turn.question}</div>
                            <div className="nlm-ws-turn-a">
                              {turn.answer && (
                                <NotebookMarkdown text={turn.answer} />
                              )}
                              {turn.failure && (
                                <div className="nlm-ws-retry" role="alert">
                                  <span>
                                    {turn.answer
                                      ? '回答中断，已保留收到的部分'
                                      : '提问失败'}{' '}
                                    · {turn.failure}
                                  </span>
                                  <button
                                    type="button"
                                    className="nlm-ws-ghost-btn"
                                    disabled={
                                      querying || !selectedSourceIds.length
                                    }
                                    onClick={() =>
                                      void handleAsk(turn.question)
                                    }
                                  >
                                    重新提问
                                  </button>
                                </div>
                              )}
                              {turn.citations.length > 0 && (
                                <details className="nlm-ws-citations">
                                  <summary>
                                    引用来源 · {turn.citations.length}
                                  </summary>
                                  {turn.citations.map((c, idx) => {
                                    const id = c.sourceId;
                                    const name = id && sourceNames.get(id);
                                    return (
                                      <div key={idx}>
                                        <strong>
                                          {c.label}{' '}
                                          {name && id ? (
                                            <button
                                              type="button"
                                              className="nlm-ws-citation-link"
                                              title="查看来源正文"
                                              onClick={() =>
                                                previewSource(id, name)
                                              }
                                            >
                                              {name}
                                            </button>
                                          ) : (
                                            !c.text && id
                                          )}
                                        </strong>
                                        {c.text && name !== c.text && (
                                          <p>{c.text}</p>
                                        )}
                                      </div>
                                    );
                                  })}
                                </details>
                              )}
                              {turn.answer && (
                                <div className="nlm-ws-turn-actions">
                                  <button
                                    type="button"
                                    className="nlm-ws-ghost-btn"
                                    onClick={() => {
                                      const md = formatQueryAnswerAsMarkdown(
                                        turn.question,
                                        turn.answer,
                                        turn.citations,
                                      );
                                      void saveToKnowledgeBase(
                                        turn.question.slice(0, 36),
                                        md,
                                      );
                                    }}
                                  >
                                    <PinGlyph />
                                    <span>存为知识库</span>
                                  </button>
                                  <button
                                    type="button"
                                    className="nlm-ws-ghost-btn"
                                    onClick={() =>
                                      void handleCreateNote(
                                        turn.question.slice(0, 36),
                                        turn.answer,
                                      )
                                    }
                                  >
                                    保存到笔记
                                  </button>
                                  <button
                                    type="button"
                                    className="nlm-ws-ghost-btn"
                                    onClick={() =>
                                      void copyText(turn.answer, '回答内容')
                                    }
                                  >
                                    复制
                                  </button>
                                </div>
                              )}
                            </div>
                          </article>
                        ))}
                        {pending && (
                          <PendingNotebookAnswer
                            active={active}
                            ref={answerRef}
                            prompt={pending.prompt}
                            count={pending.count}
                          />
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>

            {/* Floating Composer Dock */}
            <div className="nlm-ws-composer-dock">
              {showScrollBottom && (
                <button
                  type="button"
                  className="nlm-ws-scroll-btn"
                  title="滚动到底部"
                  aria-label="滚动到底部"
                  onClick={scrollToBottom}
                >
                  <ChevronDownGlyph />
                </button>
              )}
              <QuestionComposer
                key={JSON.stringify([profile, selectedNotebookId])}
                ready={ready && !!selectedNotebookId}
                hasSelection={selectedSourceIds.length > 0}
                querying={querying}
                checkedCount={checkedCount}
                onAsk={handleAsk}
                onToggleFocus={() => {
                  setRightCollapsed(false);
                  setFocusOpen((v) => !v);
                }}
              />
              <span className="nlm-ws-footnote">
                Gemini Notebook 可能会出错，请注意核查。
              </span>
            </div>
          </section>

          {/* RIGHT COLUMN: Studio */}
          <aside
            className={`nlm-ws-col nlm-ws-col-studio${rightCollapsed ? ' is-collapsed' : ''}`}
            aria-label="Studio 创作产物"
          >
            {rightCollapsed ? (
              <>
                <button
                  type="button"
                  className="nlm-ws-icon-btn"
                  title="展开 Studio"
                  aria-label="展开 Studio"
                  onClick={() => setRightCollapsed(false)}
                >
                  <PanelGlyph />
                </button>
                <span className="nlm-ws-collapsed-label">Studio</span>
              </>
            ) : (
              <>
                <div className="nlm-ws-col-head">
                  <h3>Studio</h3>
                  <div className="nlm-ws-strip-actions">
                    <button
                      type="button"
                      className="nlm-ws-icon-btn"
                      title="自定义生成重点提示词"
                      aria-label="自定义生成重点提示词"
                      onClick={() => setFocusOpen((v) => !v)}
                    >
                      <SlidersGlyph />
                    </button>
                    <button
                      type="button"
                      className="nlm-ws-icon-btn"
                      title="收起 Studio"
                      aria-label="收起 Studio"
                      onClick={() => setRightCollapsed(true)}
                    >
                      <PanelGlyph />
                    </button>
                  </div>
                </div>
                <div className="nlm-ws-col-body">
                  {focusOpen && (
                    <input
                      type="text"
                      className="nlm-ws-input"
                      placeholder="可选：聚焦主题或导图标题…"
                      value={studioFocus}
                      onChange={(e) => setStudioFocus(e.target.value)}
                    />
                  )}

                  <div className="nlm-ws-studio-tiles">
                    {STUDIO_TILE_ORDER.map((kind) => (
                      <button
                        key={kind}
                        type="button"
                        className={`nlm-ws-studio-tile is-${kind}`}
                        disabled={
                          !ready ||
                          !selectedNotebookId ||
                          !selectedSourceIds.length ||
                          busy
                        }
                        title={`生成${artifactKindLabel(kind)}`}
                        onClick={() => void handleCreateArtifact(kind)}
                      >
                        <span
                          className="nlm-ws-studio-tile-icon"
                          aria-hidden="true"
                        >
                          <StudioKindGlyph kind={kind} />
                        </span>
                        <span className="nlm-ws-studio-tile-label">
                          {studioTileLabel(kind)}
                        </span>
                      </button>
                    ))}
                  </div>

                  <div className="nlm-ws-artifacts-head">
                    <span>已生成产物 ({artifacts.length})</span>
                    <button
                      type="button"
                      className="nlm-ws-icon-btn"
                      title="刷新产物状态"
                      aria-label="刷新产物状态"
                      disabled={!ready || !selectedNotebookId || busy}
                      onClick={() => {
                        if (selectedNotebookId) {
                          void refreshArtifacts(selectedNotebookId);
                        }
                      }}
                    >
                      <RefreshGlyph />
                    </button>
                  </div>

                  {artifacts.length === 0 ? (
                    <div className="nlm-ws-empty">
                      点击上方任意卡片，基于已选来源生成 Studio
                      产物并回流到播客、导图或知识库。
                    </div>
                  ) : (
                    <div className="nlm-ws-artifact-list">
                      {artifacts.map((art, index) => {
                        const readyArt = isArtifactReady(art.status);
                        const title =
                          art.title && art.title !== art.kind
                            ? art.title
                            : studioTileLabel(art.kind) +
                              ' ' +
                              (artifacts.length - index);
                        const item = { ...art, title };
                        return (
                          <div className="nlm-ws-artifact-item" key={art.id}>
                            <button
                              type="button"
                              className="nlm-ws-artifact-meta"
                              title={'预览 · ' + title}
                              disabled={busy || !readyArt}
                              onClick={() =>
                                void handleReuseArtifact(item, true)
                              }
                            >
                              <strong>{title}</strong>
                              <span>
                                {studioTileLabel(art.kind)} ·{' '}
                                {artifactStatusLabel(art.status)}
                                {readyArt && ' · 预览'}
                              </span>
                            </button>
                            <button
                              type="button"
                              className="nlm-ws-artifact-cta"
                              disabled={busy || !readyArt}
                              onClick={() => void handleReuseArtifact(item)}
                            >
                              {loadingArtifact === art.id
                                ? '读取中…'
                                : actionLabelForArtifact(art.kind)}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {downloadedAudios.length > 0 && (
                    <>
                      <div className="nlm-ws-artifacts-head">
                        <span>本地音频 ({downloadedAudios.length})</span>
                      </div>
                      <div className="nlm-ws-artifact-list">
                        {downloadedAudios.map((item) => (
                          <div
                            className="nlm-ws-artifact-item"
                            key={item.localPath}
                          >
                            <div className="nlm-ws-artifact-meta">
                              <strong title={item.title}>{item.title}</strong>
                              <span>
                                {(item.byteSize / (1024 * 1024)).toFixed(1)} MB
                                · 已缓存
                              </span>
                            </div>
                            <button
                              type="button"
                              className="nlm-ws-artifact-cta"
                              onClick={() =>
                                playLocalAudio(
                                  `nlm-audio-${item.id}`,
                                  item.title,
                                  item.localPath,
                                  'NotebookLM 音频概览',
                                )
                              }
                            >
                              播放
                            </button>
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              </>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}

function QuestionComposer({
  ready,
  hasSelection,
  querying,
  checkedCount,
  onAsk,
  onToggleFocus,
}: {
  ready: boolean;
  hasSelection: boolean;
  querying: boolean;
  checkedCount: number;
  onAsk: (question: string) => void;
  onToggleFocus: () => void;
}) {
  const [question, setQuestion] = useState('');
  const canAsk = ready && hasSelection && !querying;
  return (
    <form
      className="nlm-ws-composer"
      onSubmit={(e) => {
        e.preventDefault();
        if (!canAsk || !question.trim()) return;
        onAsk(question);
        setQuestion('');
      }}
    >
      <button
        type="button"
        className="nlm-ws-icon-btn"
        title="切换 Studio 聚焦提示词"
        aria-label="切换 Studio 聚焦提示词"
        onClick={() => {
          onToggleFocus();
        }}
      >
        <SlidersGlyph />
      </button>
      <input
        type="text"
        placeholder={
          !hasSelection
            ? '请先选择来源'
            : querying
              ? '可以先输入下一个问题'
              : '提问或创作内容'
        }
        aria-label="提问或创作内容"
        value={question}
        disabled={!ready}
        onChange={(e) => setQuestion(e.target.value)}
      />
      <span className="nlm-ws-source-counter">{checkedCount} 个来源</span>
      <button
        type="submit"
        className="nlm-ws-send-circle"
        title="发送提问"
        aria-label="发送提问"
        disabled={!canAsk || !question.trim()}
      >
        <ArrowUpGlyph />
      </button>
    </form>
  );
}

function BackChevronGlyph() {
  return (
    <svg
      width={14}
      height={14}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.65}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M10 3.5 5.5 8l4.5 4.5" />
    </svg>
  );
}

function NotebookBrandGlyph({ size = 15 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 18 18"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M2.5 13a6.5 6.5 0 0 1 13 0" />
      <path d="M5.2 13a3.8 3.8 0 0 1 7.6 0" />
      <path d="M8 13a1 1 0 0 1 2 0" />
    </svg>
  );
}

function BookCoverGlyph() {
  return (
    <svg
      width={22}
      height={22}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="4" y="3" width="16" height="18" rx="2.5" />
      <path d="M8 8h8M8 12h8M8 16h5" />
    </svg>
  );
}

function PanelGlyph() {
  return (
    <svg
      width={14}
      height={14}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.4}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="2" y="2.5" width="12" height="11" rx="2" />
      <path d="M6 2.5v11" />
    </svg>
  );
}

function RefreshGlyph() {
  return (
    <svg
      width={13}
      height={13}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9" />
      <path d="M13.5 2.5v3h-3" />
    </svg>
  );
}

function SlidersGlyph() {
  return (
    <svg
      width={13}
      height={13}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.4}
      strokeLinecap="round"
    >
      <path d="M2.5 5h11M2.5 11h11" />
      <circle cx="5.5" cy="5" r="1.4" fill="currentColor" />
      <circle cx="10.5" cy="11" r="1.4" fill="currentColor" />
    </svg>
  );
}

function PinGlyph() {
  return (
    <svg
      width={12}
      height={12}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.4}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M9.5 2.5 13.5 6.5 10.5 8l-2 3.5-4-4L8 5.5 9.5 2.5Z" />
      <path d="M6.5 9.5 2.5 13.5" />
    </svg>
  );
}

function CopyGlyph() {
  return (
    <svg
      width={12}
      height={12}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.4}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" />
      <path d="M3 10.5V4a1.5 1.5 0 0 1 1.5-1.5H11" />
    </svg>
  );
}

function PromptArrowGlyph() {
  return (
    <svg
      width={13}
      height={13}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.4}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M3 4v4.5a2 2 0 0 0 2 2h7.5" />
      <path d="m10 8 2.5 2.5L10 13" />
    </svg>
  );
}

function ArrowRightGlyph() {
  return (
    <svg
      width={13}
      height={13}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M3 8h10M9 4l4 4-4 4" />
    </svg>
  );
}

function ArrowUpGlyph() {
  return (
    <svg
      width={14}
      height={14}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M8 12.5v-9M4 7.5l4-4 4 4" />
    </svg>
  );
}

function ChevronDownGlyph() {
  return (
    <svg
      width={14}
      height={14}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="m4 6 4 4 4-4" />
    </svg>
  );
}

function StudioKindGlyph({ kind }: { kind: NotebookArtifactKind }) {
  const props = {
    width: 13,
    height: 13,
    viewBox: '0 0 16 16',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.5,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
  };
  switch (kind) {
    case 'audio':
      return (
        <svg {...props}>
          <path d="M3 8v1M5.5 5v6M8 3.5v9M10.5 5.5v5M13 7v2" />
        </svg>
      );
    case 'slides':
      return (
        <svg {...props}>
          <rect x="2" y="3" width="12" height="8.5" rx="1.5" />
          <path d="M5 13.5h6M8 11.5v2" />
        </svg>
      );
    case 'video':
      return (
        <svg {...props}>
          <rect x="2" y="3.5" width="9" height="9" rx="1.5" />
          <path d="m11 6.5 3-1.8v6.6l-3-1.8" />
        </svg>
      );
    case 'mind_map':
      return (
        <svg {...props}>
          <circle cx="3.5" cy="8" r="1.5" />
          <circle cx="12.5" cy="4" r="1.5" />
          <circle cx="12.5" cy="12" r="1.5" />
          <path d="M5 7.4 11 4.6M5 8.6l6 2.8" />
        </svg>
      );
    case 'report':
      return (
        <svg {...props}>
          <path d="M4 2.5h6l2.5 2.5v8.5h-8.5V2.5Z" />
          <path d="M6 7h4M6 10h4" />
        </svg>
      );
    case 'flashcards':
      return (
        <svg {...props}>
          <rect x="2.5" y="4" width="9" height="8" rx="1.5" />
          <path d="M5.5 2.5H12a1.5 1.5 0 0 1 1.5 1.5v6.5" />
        </svg>
      );
    case 'quiz':
      return (
        <svg {...props}>
          <rect x="2.5" y="2.5" width="11" height="11" rx="2" />
          <path d="M6.4 6.2a1.7 1.7 0 0 1 3.3.5c0 1.2-1.7 1.5-1.7 2.6M8 11.4v.1" />
        </svg>
      );
    case 'infographic':
      return (
        <svg {...props}>
          <path d="M3 13V8M8 13V3.5M13 13V6" />
        </svg>
      );
    case 'site':
      return (
        <svg {...props}>
          <rect x="2" y="3" width="12" height="10" rx="1.5" />
          <path d="M2 6h12M5 9h6" />
        </svg>
      );
    case 'comic':
      return (
        <svg {...props}>
          <rect x="2.5" y="2.5" width="11" height="11" rx="1.5" />
          <path d="M2.5 8h11M8 2.5v5.5" />
        </svg>
      );
    default:
      return (
        <svg {...props}>
          <circle cx="8" cy="8" r="5" />
        </svg>
      );
  }
}
