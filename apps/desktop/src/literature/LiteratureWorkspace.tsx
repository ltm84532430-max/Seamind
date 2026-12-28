import { useAgentPage } from '../agent/active-page';
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { literatureApi } from './literature-api';
import {
  PaperOrganizationDialog,
  type PaperOrganizationRequest,
} from './PaperOrganizationDialog';
import PaperDiscoveryView, {
  isPaperDiscoveryQueryTooLong,
} from './PaperDiscoveryView';
import type {
  PaperDiscoveryOperation,
  PaperDiscoverySearch,
} from './PaperDiscoveryView';
import type {
  LiteratureOverview,
  PaperFilter,
  PaperFolderImportResult,
  PaperInput,
  PaperItem,
  LiteratureSearchResult,
  PaperPdfSource,
} from './types';
import {
  RailBookIcon,
  RailBookOpenIcon,
  RailCheckCircleIcon,
  RailFolderIcon,
  RailInboxIcon,
  RailPlusIcon,
  RailStarIcon,
  RailTagIcon,
  SidebarCollapseButton,
  useSidebarCollapseShortcut,
  WorkspaceSidebarRail,
} from '../components/WorkspaceSidebarRail';
import { WorkspaceMenu } from '../components/WorkspaceMenu';
import './literature-workspace.css';

const PaperPdfReader = React.lazy(() => import('./PaperPdfReader'));
const PaperPdfPreview = React.lazy(() => import('./PaperPdfPreview'));
const LITERATURE_SIDEBAR_COLLAPSED_KEY =
  'seamind:literature-sidebar-collapsed:v1';

function readLiteratureSidebarCollapsed(): boolean {
  try {
    return localStorage.getItem(LITERATURE_SIDEBAR_COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
}

function writeLiteratureSidebarCollapsed(collapsed: boolean): void {
  try {
    localStorage.setItem(
      LITERATURE_SIDEBAR_COLLAPSED_KEY,
      collapsed ? '1' : '0',
    );
  } catch {
    // Keep the current state for this session when storage is unavailable.
  }
}

export interface LiteratureWorkspaceProps {
  active?: boolean;
  onOpenMindmap?: (markdown: string, title: string) => void;
  onOpenKnowledgeDoc?: (
    relativePath: string,
    title: string,
  ) => Promise<void> | void;
  onImportEpubToShelf?: (
    epubPath: string,
    title: string,
  ) => Promise<void> | void;
  onPushCodeToLab?: (code: string, title: string) => void;
}

export const LiteratureWorkspace: React.FC<LiteratureWorkspaceProps> = ({
  active = true,
  onOpenMindmap,
  onOpenKnowledgeDoc,
  onImportEpubToShelf,
  onPushCodeToLab,
}) => {
  // ---------------------------------------------------------------------------
  // State
  // ---------------------------------------------------------------------------
  const [overview, setOverview] = useState<LiteratureOverview | null>(null);
  const [papers, setPapers] = useState<PaperItem[]>([]);
  const [selectedPaperId, setSelectedPaperId] = useState<string | null>(null);
  const [compactPane, setCompactPane] = useState<'list' | 'detail'>('list');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(
    readLiteratureSidebarCollapsed,
  );
  const [readerPaper, setReaderPaper] = useState<PaperItem | null>(null);
  const [readerInitialMineruMode, setReaderInitialMineruMode] = useState<
    'pdf' | 'split' | 'markdown'
  >('pdf');
  const [busyPdfIds, setBusyPdfIds] = useState<string[]>([]);
  const pdfRequests = useRef(new Set<string>());
  const selectedRef = useRef<string | null>(null);
  selectedRef.current = selectedPaperId;
  const [pdfError, setPdfError] = useState<{
    id: string;
    message: string;
  } | null>(null);
  const [pdfSource, setPdfSource] = useState<PaperPdfSource | null>(null);
  const [oaEmail, setOaEmail] = useState(() => {
    try {
      return localStorage.getItem('seamind:literature:unpaywall-email') || '';
    } catch {
      return '';
    }
  });
  const [loading, setLoading] = useState(false);
  const listRequest = useRef(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<
    'all' | 'unread' | 'reading' | 'completed' | 'starred'
  >('all');
  const [activeCollectionId, setActiveCollectionId] = useState<string | null>(
    null,
  );
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [sortBy, setSortBy] = useState<
    'updatedAt' | 'year' | 'title' | 'rating'
  >('updatedAt');

  // Notes draft state for currently selected paper
  const [notesDraft, setNotesDraft] = useState('');

  // Modals
  const [showFetchModal, setShowFetchModal] = useState(false);
  const [fetchMode, setFetchMode] = useState<'identifier' | 'discovery'>(
    'identifier',
  );
  const [showBibtexModal, setShowBibtexModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [editingPaper, setEditingPaper] = useState<PaperInput | null>(null);
  const [showNewCollectionModal, setShowNewCollectionModal] = useState(false);
  const [newCollectionName, setNewCollectionName] = useState('');
  const [organization, setOrganization] =
    useState<PaperOrganizationRequest | null>(null);
  const [groupSelection, setGroupSelection] = useState<Set<string> | null>(
    null,
  );
  const [groupNotice, setGroupNotice] = useState('');
  const groupModeButton = useRef<HTMLButtonElement>(null);
  const groupActionButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!groupNotice) return;
    const timeout = window.setTimeout(() => setGroupNotice(''), 3500);
    return () => window.clearTimeout(timeout);
  }, [groupNotice]);

  const selectingPapers = groupSelection !== null;
  useEffect(() => {
    if (
      !selectingPapers ||
      organization ||
      showNewCollectionModal ||
      readerPaper
    )
      return;
    const exitSelection = (event: KeyboardEvent) => {
      const button = groupModeButton.current;
      const focus = document.activeElement;
      if (
        event.key !== 'Escape' ||
        event.defaultPrevented ||
        !button?.getClientRects().length ||
        (focus !== document.body && !button.closest('main')?.contains(focus))
      )
        return;
      event.preventDefault();
      setGroupSelection(null);
      button.focus();
    };
    window.addEventListener('keydown', exitSelection);
    return () => window.removeEventListener('keydown', exitSelection);
  }, [organization, readerPaper, selectingPapers, showNewCollectionModal]);

  // Fetch modal state
  const [fetchType, setFetchType] = useState<'doi' | 'arxiv'>('doi');
  const [fetchInput, setFetchInput] = useState('');
  const [fetchLoading, setFetchLoading] = useState(false);
  const [fetchedPreview, setFetchedPreview] = useState<PaperInput | null>(null);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [discoveryQuery, setDiscoveryQuery] = useState('');
  const [discoverySource, setDiscoverySource] = useState<'crossref' | 'arxiv'>(
    'arxiv',
  );
  const [discoveryLoading, setDiscoveryLoading] = useState(false);
  const [discoveryError, setDiscoveryError] = useState<string | null>(null);
  const [discoveryResults, setDiscoveryResults] = useState<
    LiteratureSearchResult[]
  >([]);

  // Bibtex paste modal state
  const [bibtexDraft, setBibtexDraft] = useState('');
  const [bibtexLoading, setBibtexLoading] = useState(false);

  // Copy notice toast
  const [copyNotice, setCopyNotice] = useState<string | null>(null);

  const workspaceRef = useRef<HTMLDivElement>(null);
  const explorationOpener = useRef<HTMLElement | null>(null);
  const [exploring, setExploring] = useState(false);
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiSearch, setAiSearch] = useState<PaperDiscoverySearch>({
    status: 'idle',
  });
  const [aiResults, setAiResults] = useState<LiteratureSearchResult[]>([]);
  const [selectedAiIndices, setSelectedAiIndices] = useState<Set<number>>(
    new Set(),
  );
  const [aiImportError, setAiImportError] = useState<string | null>(null);
  const [aiOperation, setAiOperation] =
    useState<PaperDiscoveryOperation | null>(null);
  const aiOperationRef = useRef<PaperDiscoveryOperation | null>(null);

  const showToast = (text: string) => {
    setCopyNotice(text);
    setTimeout(() => setCopyNotice(null), 2000);
  };

  // ---------------------------------------------------------------------------
  // Data Loading
  // ---------------------------------------------------------------------------
  const loadOverview = useCallback(async () => {
    try {
      const data = await literatureApi.overview();
      setOverview(data);
    } catch (e) {
      console.error('加载文献统计概览失败:', e);
    }
  }, []);

  const loadPapers = useCallback(
    async (background = false) => {
      const request = ++listRequest.current;
      if (!background) setLoading(true);
      setErrorMsg(null);
      try {
        const filter: PaperFilter = {
          query: searchQuery.trim() || undefined,
          collectionId: activeCollectionId || undefined,
          tag: activeTag || undefined,
          readStatus: statusFilter,
          sortBy,
          sortOrder: sortBy === 'title' ? 'asc' : 'desc',
        };
        const list = await literatureApi.list(filter);
        if (request !== listRequest.current) return;
        setPapers(list);
        if (list.length > 0) {
          setSelectedPaperId((prev) => {
            if (prev && list.some((p) => p.id === prev)) return prev;
            return list[0].id;
          });
        } else {
          setSelectedPaperId(null);
        }
      } catch (e: any) {
        if (request === listRequest.current)
          setErrorMsg(e?.toString() || '加载文献列表失败');
      } finally {
        if (request === listRequest.current) setLoading(false);
      }
    },
    [searchQuery, activeCollectionId, activeTag, statusFilter, sortBy],
  );

  const latestListLoad = useRef(loadPapers);
  latestListLoad.current = loadPapers;

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    loadPapers();
  }, [loadPapers]);

  const selectedPaper = useMemo(
    () => papers.find((p) => p.id === selectedPaperId) || null,
    [papers, selectedPaperId],
  );
  const activePaper = readerPaper ?? selectedPaper;
  useAgentPage('literature', {
    label: readerPaper ? '论文阅读' : '论文库',
    title: activePaper?.title,
    id: activePaper?.id,
  });
  const selectedForGroup = groupSelection
    ? papers.filter((paper) => groupSelection.has(paper.id))
    : [];
  const allPapersSelected =
    papers.length > 0 && selectedForGroup.length === papers.length;
  const paperCollections = (overview?.collections ?? []).filter((collection) =>
    selectedPaper?.collectionIds.includes(collection.id),
  );

  function toggleGroupSelection(id: string) {
    setGroupSelection((current) => {
      if (!current) return current;
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function handleFolderImported(
    result: PaperFolderImportResult,
    collectionId: string | null,
  ) {
    if (!result.firstPaperId) return;
    setGroupSelection(null);
    setGroupNotice('');
    setSearchQuery('');
    setStatusFilter('all');
    setActiveTag(null);
    setActiveCollectionId(collectionId);
    setSelectedPaperId(result.firstPaperId);
    setCompactPane('list');
    void loadOverview();
    if (
      !searchQuery.trim() &&
      statusFilter === 'all' &&
      !activeTag &&
      activeCollectionId === collectionId
    ) {
      void latestListLoad.current(true);
    }
  }
  const pdfBusy = Boolean(
    selectedPaper && busyPdfIds.includes(selectedPaper.id),
  );

  useEffect(() => {
    let active = true;
    setPdfSource(null);
    setPdfError(null);
    if (selectedPaper?.pdfPath) {
      void literatureApi
        .pdfSource(selectedPaper.id)
        .then((source) => {
          if (active) setPdfSource(source);
        })
        .catch(() => {});
    } else if (selectedPaper) {
      const id = selectedPaper.id;
      void literatureApi
        .pdfAttempt(id)
        .then((attempt) => {
          if (!active || pdfRequests.current.has(id)) return;
          if (attempt?.status === 'failed')
            setPdfError({
              id,
              message: attempt.message || '上次未找到原文，可重试或手动添加。',
            });
          else if (attempt?.status === 'searching')
            setPdfError({ id, message: '上次查找未完成，可以重新尝试。' });
        })
        .catch(() => {});
    }
    return () => {
      active = false;
    };
  }, [selectedPaper?.id, selectedPaper?.pdfSha256]);

  useEffect(() => {
    if (selectedPaper) {
      setNotesDraft(selectedPaper.notes || '');
    } else {
      setNotesDraft('');
    }
  }, [selectedPaper?.id]);

  // ---------------------------------------------------------------------------
  // Handlers
  // ---------------------------------------------------------------------------
  const handleUpdateStatus = async (id: string, status: string) => {
    try {
      await literatureApi.updateReadStatus(id, status);
      setPapers((prev) =>
        prev.map((p) =>
          p.id === id ? { ...p, readStatus: status as any } : p,
        ),
      );
      loadOverview();
    } catch (e) {
      console.error('更新阅读状态失败:', e);
    }
  };

  const handleUpdateRating = async (id: string, rating: number) => {
    try {
      await literatureApi.updateRating(id, rating);
      setPapers((prev) =>
        prev.map((p) => (p.id === id ? { ...p, rating } : p)),
      );
      loadOverview();
    } catch (e) {
      console.error('更新评分失败:', e);
    }
  };

  const handleSaveNotes = async () => {
    if (!selectedPaperId) return;
    try {
      await literatureApi.updateNotes(selectedPaperId, notesDraft);
      setPapers((prev) =>
        prev.map((p) =>
          p.id === selectedPaperId ? { ...p, notes: notesDraft } : p,
        ),
      );
      showToast('笔记已保存');
    } catch (e) {
      console.error('保存笔记失败:', e);
    }
  };

  const handleDeletePaper = async (id: string) => {
    if (!window.confirm('确认删除该文献记录？')) return;
    try {
      await literatureApi.delete(id);
      loadOverview();
      loadPapers();
    } catch (e: any) {
      alert(`删除失败: ${e}`);
    }
  };

  const handleGenerateMindmap = async () => {
    if (!selectedPaperId || !onOpenMindmap) return;
    try {
      const md = await literatureApi.generateMindmap(selectedPaperId);
      const title = selectedPaper?.title || '文献解构导图';
      onOpenMindmap(md, title);
    } catch (e: any) {
      alert(`生成导图失败: ${e}`);
    }
  };

  const handleCopyCitation = (
    format: 'citekey' | 'bibtex' | 'apa' | 'ieee',
  ) => {
    if (!selectedPaper) return;
    let textToCopy = '';
    if (format === 'citekey') {
      textToCopy = `[@${selectedPaper.citeKey}]`;
    } else if (format === 'bibtex') {
      textToCopy = selectedPaper.bibtex || '';
    } else if (format === 'ieee') {
      const author =
        selectedPaper.authors.length > 0 ? selectedPaper.authors[0] : 'Anon';
      textToCopy = `${author} et al., "${selectedPaper.title}," ${selectedPaper.venue || ''}, ${selectedPaper.year || ''}.`;
    } else {
      const author =
        selectedPaper.authors.length > 0 ? selectedPaper.authors[0] : 'Anon';
      const year = selectedPaper.year ? `(${selectedPaper.year})` : '(n.d.)';
      textToCopy = `${author} et al. ${year}. ${selectedPaper.title}. ${selectedPaper.venue || ''}.`;
    }

    navigator.clipboard.writeText(textToCopy).then(() => {
      showToast('已复制到剪贴板');
    });
  };

  const handleOpenLink = (url?: string | null) => {
    if (!url) return;
    window.open(url, '_blank');
  };

  const handleAttachPdf = async (replaceExisting = false) => {
    if (!selectedPaper || pdfBusy) return;
    if (
      replaceExisting &&
      !window.confirm(
        '更换后，旧 PDF 的批注仍会保留，但不会显示在新文件上。继续更换吗？',
      )
    )
      return;
    const paperId = selectedPaper.id;
    setBusyPdfIds((ids) => [...ids, paperId]);
    try {
      const updatedPaper = await literatureApi.attachPdf(paperId);
      if (!updatedPaper) return;
      setPapers((current) =>
        current.map((paper) =>
          paper.id === updatedPaper.id ? updatedPaper : paper,
        ),
      );
      setPdfError(null);
      if (selectedRef.current === paperId) setReaderPaper(updatedPaper);
      showToast(replaceExisting ? 'PDF 原文已更换' : 'PDF 已加入文献库');
    } catch (attachError) {
      alert(`添加 PDF 失败：${attachError}`);
    } finally {
      setBusyPdfIds((ids) => ids.filter((id) => id !== paperId));
    }
  };

  const acquireAndRead = async (paper: PaperItem) => {
    if (pdfRequests.current.has(paper.id)) return;
    pdfRequests.current.add(paper.id);
    setBusyPdfIds((ids) => [...ids, paper.id]);
    setPdfError(null);
    try {
      const updated = await literatureApi.acquirePdf(
        paper.id,
        oaEmail.trim() || undefined,
      );
      setPapers((current) =>
        current.map((item) => (item.id === updated.id ? updated : item)),
      );
      if (selectedRef.current === paper.id) setReaderPaper(updated);
      else showToast('原文已保存到文献库');
    } catch (error) {
      if (String(error).includes('已取消')) showToast('已取消获取原文');
      else setPdfError({ id: paper.id, message: String(error) });
    } finally {
      pdfRequests.current.delete(paper.id);
      setBusyPdfIds((ids) => ids.filter((id) => id !== paper.id));
    }
  };

  const handleOpenPdfReader = () => {
    if (selectedPaper) void acquireAndRead(selectedPaper);
  };

  const toggleSidebarCollapsed = useCallback(() => {
    setSidebarCollapsed((current) => {
      const next = !current;
      writeLiteratureSidebarCollapsed(next);
      return next;
    });
  }, []);

  useSidebarCollapseShortcut(
    toggleSidebarCollapsed,
    active && !readerPaper,
    'literature',
  );

  const handleReaderStarted = useCallback(
    (paperId: string) => {
      setPapers((current) =>
        current.map((paper) =>
          paper.id === paperId ? { ...paper, readStatus: 'reading' } : paper,
        ),
      );
      void loadOverview();
    },
    [loadOverview],
  );

  const handleExecuteFetch = async () => {
    if (!fetchInput.trim()) return;
    setFetchLoading(true);
    setFetchError(null);
    setFetchedPreview(null);
    try {
      if (fetchType === 'doi') {
        const result = await literatureApi.fetchDoi(fetchInput.trim());
        setFetchedPreview(result);
      } else {
        const result = await literatureApi.fetchArxiv(fetchInput.trim());
        setFetchedPreview(result);
      }
    } catch (e: any) {
      setFetchError(e?.toString() || '未检索到对应元数据');
    } finally {
      setFetchLoading(false);
    }
  };

  const handleSearchOnline = async () => {
    const query = discoveryQuery.trim();
    if (query.length < 2) return;
    setDiscoveryLoading(true);
    setDiscoveryError(null);
    setDiscoveryResults([]);
    try {
      const results = await literatureApi.searchOnline(query, discoverySource);
      setDiscoveryResults(results);
      if (results.length === 0) setDiscoveryError('没有找到匹配的论文。');
    } catch (e: any) {
      setDiscoveryError(e?.toString() || '在线检索失败，请稍后重试。');
    } finally {
      setDiscoveryLoading(false);
    }
  };

  const handleOpenDiscoveredPaper = async (result: LiteratureSearchResult) => {
    if (!result.existingPaperId) return;
    try {
      const paper = await literatureApi.get(result.existingPaperId);
      if (!paper) return;
      setPapers((current) => [
        paper,
        ...current.filter((p) => p.id !== paper.id),
      ]);
      setSelectedPaperId(paper.id);
      setCompactPane('detail');
      setShowFetchModal(false);
    } catch (e: any) {
      setDiscoveryError(e?.toString() || '打开文献失败。');
    }
  };

  const handleImportDiscoveredPaper = async (
    result: LiteratureSearchResult,
    downloadPdf = false,
  ) => {
    if (result.existingPaperId) {
      await handleOpenDiscoveredPaper(result);
      if (downloadPdf) {
        const existing = await literatureApi.get(result.existingPaperId);
        if (existing) {
          selectedRef.current = existing.id;
          void acquireAndRead(existing);
        }
      }
      return;
    }

    try {
      const paper = await literatureApi.save({
        ...result.paper,
        collectionIds: activeCollectionId ? [activeCollectionId] : undefined,
      });
      setPapers((current) => [
        paper,
        ...current.filter((p) => p.id !== paper.id),
      ]);
      setSelectedPaperId(paper.id);
      selectedRef.current = paper.id;
      setCompactPane('detail');
      setDiscoveryResults((current) =>
        current.map((item) =>
          item === result ? { ...item, existingPaperId: paper.id } : item,
        ),
      );
      setShowFetchModal(false);
      setStatusFilter('all');
      setActiveTag(null);
      setSearchQuery('');
      void loadOverview();

      if (downloadPdf) void acquireAndRead(paper);
      else showToast('论文已添加到文献库。');
    } catch (e: any) {
      setDiscoveryError(e?.toString() || '添加论文失败。');
    }
  };

  const handleSaveFetchedPaper = async (read = false) => {
    if (!fetchedPreview) return;
    try {
      const paper = await literatureApi.save(fetchedPreview);
      setShowFetchModal(false);
      setFetchedPreview(null);
      setFetchInput('');
      setStatusFilter('all');
      setActiveCollectionId(null);
      setActiveTag(null);
      setSearchQuery('');
      setPapers((current) => [
        paper,
        ...current.filter((item) => item.id !== paper.id),
      ]);
      setSelectedPaperId(paper.id);
      selectedRef.current = paper.id;
      setCompactPane('detail');
      void loadOverview();
      if (read) void acquireAndRead(paper);
      else showToast('论文已保存');
    } catch (e: any) {
      alert(`保存文献失败: ${e}`);
    }
  };

  const openExploration = (opener?: HTMLElement) => {
    if (exploring) {
      workspaceRef.current
        ?.querySelector<HTMLTextAreaElement>('.lit-discovery-form textarea')
        ?.focus();
      return;
    }
    explorationOpener.current =
      opener ??
      workspaceRef.current
        ?.querySelector('.lit-discovery-rail-text')
        ?.closest('button') ??
      null;
    setGroupSelection(null);
    setExploring(true);
  };

  const returnToLibrary = () => {
    setExploring(false);
    requestAnimationFrame(() => {
      const opener = explorationOpener.current;
      if (opener?.isConnected && opener.getClientRects().length) {
        opener.focus();
      } else {
        const entries = workspaceRef.current?.querySelectorAll<HTMLElement>(
          '[data-paper-discovery-entry], button:has(.lit-discovery-rail-text), .lit-search-input',
        );
        Array.from(entries ?? [])
          .find((entry) => entry.getClientRects().length)
          ?.focus();
      }
    });
  };

  const openLibraryList = () => {
    setGroupSelection(null);
    if (!exploring) return;
    setExploring(false);
    setCompactPane('list');
  };

  const beginAiOperation = (operation: PaperDiscoveryOperation) => {
    if (aiOperationRef.current !== null) return false;
    aiOperationRef.current = operation;
    setAiOperation(operation);
    setAiImportError(null);
    return true;
  };

  const finishAiOperation = () => {
    aiOperationRef.current = null;
    setAiOperation(null);
  };

  const handleAiDiscover = async (query: string) => {
    const prompt = query.trim();
    if (
      !prompt ||
      isPaperDiscoveryQueryTooLong(prompt) ||
      !beginAiOperation('search')
    )
      return;
    setAiSearch({ status: 'searching', query: prompt });
    setAiResults([]);
    setSelectedAiIndices(new Set());
    try {
      const results = await literatureApi.aiDiscover(prompt);
      setAiResults(results);
      setAiSearch({ status: 'complete', query: prompt });
    } catch (error) {
      setAiSearch({
        status: 'error',
        query: prompt,
        message:
          error instanceof Error
            ? error.message
            : String(error ?? '请检查模型设置与网络连接。'),
      });
    } finally {
      finishAiOperation();
    }
  };

  const clearAiResults = () => {
    if (aiOperationRef.current !== null) return;
    setAiSearch({ status: 'idle' });
    setAiResults([]);
    setSelectedAiIndices(new Set());
    setAiImportError(null);
  };

  const handleToggleSelectAiResult = (index: number) => {
    const result = aiResults[index];
    if (aiOperationRef.current !== null || !result || result.existingPaperId)
      return;
    setSelectedAiIndices((current) => {
      const next = new Set(current);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  };

  const handleToggleSelectAllAiResults = () => {
    if (aiOperationRef.current !== null) return;
    const unadded = aiResults.flatMap((result, index) =>
      result.existingPaperId ? [] : [index],
    );
    setSelectedAiIndices((current) =>
      current.size === unadded.length ? new Set() : new Set(unadded),
    );
  };

  const registerAddedAiPaper = (index: number, saved: PaperItem) => {
    setAiResults((current) =>
      current.map((result, position) =>
        position === index ? { ...result, existingPaperId: saved.id } : result,
      ),
    );
    setSelectedAiIndices((current) => {
      const next = new Set(current);
      next.delete(index);
      return next;
    });
  };

  const saveAiResult = (result: LiteratureSearchResult) =>
    literatureApi.save({
      ...result.paper,
      collectionIds: activeCollectionId ? [activeCollectionId] : undefined,
    });

  const showAiPaperInLibrary = (paper: PaperItem) => {
    if (!papers.some((item) => item.id === paper.id)) {
      setSearchQuery('');
      setActiveTag(null);
      setStatusFilter('all');
      if (
        activeCollectionId &&
        !paper.collectionIds.includes(activeCollectionId)
      )
        setActiveCollectionId(null);
    }
    setPapers((current) =>
      current.some((item) => item.id === paper.id)
        ? current
        : [paper, ...current],
    );
    setSelectedPaperId(paper.id);
    selectedRef.current = paper.id;
    setCompactPane('detail');
    setExploring(false);
  };

  const handleImportSingleAiResult = async (index: number, read: boolean) => {
    const result = aiResults[index];
    if (!result || result.existingPaperId || !beginAiOperation(index)) return;
    try {
      const saved = await saveAiResult(result);
      registerAddedAiPaper(index, saved);
      showToast('已加入文献库。');
      void loadOverview();
      if (read) {
        showAiPaperInLibrary(saved);
        void acquireAndRead(saved);
      } else {
        void latestListLoad.current(true);
      }
    } catch (error) {
      setAiImportError(
        '加入文献库失败。' +
          (error instanceof Error ? error.message : String(error ?? '')),
      );
    } finally {
      finishAiOperation();
    }
  };

  const handleBatchImportAiResults = async () => {
    const indices = Array.from(selectedAiIndices).filter(
      (index) => aiResults[index] && !aiResults[index].existingPaperId,
    );
    if (!indices.length || !beginAiOperation('batch')) return;
    let added = 0;
    try {
      for (const index of indices) {
        const result = aiResults[index];
        try {
          const saved = await saveAiResult(result);
          registerAddedAiPaper(index, saved);
          if (result.source === 'arXiv' || result.pdfUrl) {
            void literatureApi.acquirePdf(saved.id).catch(() => undefined);
          }
          added += 1;
        } catch {
          // Retain this selection so it can be retried after the rest of the batch.
        }
      }
      if (added) {
        showToast('已加入 ' + added + ' 篇论文。');
        void loadOverview();
        void latestListLoad.current(true);
      }
      if (added !== indices.length)
        setAiImportError(
          '已加入 ' +
            added +
            ' 篇，' +
            (indices.length - added) +
            ' 篇加入失败。失败条目仍保持选中，可再次提交。',
        );
    } finally {
      finishAiOperation();
    }
  };

  const handleOpenAiResult = async (index: number) => {
    const id = aiResults[index]?.existingPaperId;
    if (!id || !beginAiOperation(index)) return;
    try {
      const existing = await literatureApi.get(id);
      if (existing) {
        showAiPaperInLibrary(existing);
      } else {
        setAiResults((current) =>
          current.map((result, position) =>
            position === index ? { ...result, existingPaperId: null } : result,
          ),
        );
        setAiImportError('该论文已从文献库移除，可以重新加入。');
      }
    } catch (error) {
      setAiImportError(
        '打开文献失败。' +
          (error instanceof Error ? error.message : String(error ?? '')),
      );
    } finally {
      finishAiOperation();
    }
  };

  const handleExecuteBibtexImport = async () => {
    if (!bibtexDraft.trim()) return;
    setBibtexLoading(true);
    try {
      const count = await literatureApi.importBibtexText(
        bibtexDraft,
        activeCollectionId || undefined,
      );
      showToast(`已导入 ${count} 篇文献`);
      setShowBibtexModal(false);
      setBibtexDraft('');
      loadOverview();
      loadPapers();
    } catch (e: any) {
      alert(`导入失败: ${e}`);
    } finally {
      setBibtexLoading(false);
    }
  };

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------
  return (
    <div
      className="literature-workspace"
      ref={workspaceRef}
      data-compact-pane={exploring ? 'list' : compactPane}
    >
      {/* -------------------------------------------------------------------- */}
      {/* Left Sidebar                                                         */}
      {/* -------------------------------------------------------------------- */}
      {sidebarCollapsed ? (
        <aside
          className="lit-sidebar is-collapsed"
          id="literature-sidebar"
          aria-label="已收起的文献导航"
        >
          <WorkspaceSidebarRail
            ariaLabel="已收起的文献导航"
            expandTitle="展开文献侧栏 (快捷键 Ctrl+B)"
            expandAriaLabel="展开文献侧栏"
            ariaControls="literature-sidebar-scroll"
            headerHeight={44}
            onExpand={() => {
              setSidebarCollapsed(false);
              writeLiteratureSidebarCollapsed(false);
            }}
            sections={[
              {
                key: 'status',
                items: [
                  {
                    key: 'all',
                    label: `全部文献 (${overview?.totalPapers || 0})`,
                    active:
                      !exploring &&
                      statusFilter === 'all' &&
                      !activeCollectionId &&
                      !activeTag,
                    icon: <RailBookIcon />,
                    onClick: () => {
                      openLibraryList();
                      setStatusFilter('all');
                      setActiveCollectionId(null);
                      setActiveTag(null);
                    },
                  },
                  {
                    key: 'unread',
                    label: `未读 (${overview?.unreadCount || 0})`,
                    active: !exploring && statusFilter === 'unread',
                    icon: <RailInboxIcon />,
                    dot: (overview?.unreadCount || 0) > 0,
                    onClick: () => {
                      openLibraryList();
                      setStatusFilter('unread');
                      setActiveCollectionId(null);
                      setActiveTag(null);
                    },
                  },
                  {
                    key: 'reading',
                    label: `在读 (${overview?.readingCount || 0})`,
                    active: !exploring && statusFilter === 'reading',
                    icon: <RailBookOpenIcon />,
                    onClick: () => {
                      openLibraryList();
                      setStatusFilter('reading');
                      setActiveCollectionId(null);
                      setActiveTag(null);
                    },
                  },
                  {
                    key: 'completed',
                    label: `已读 (${overview?.completedCount || 0})`,
                    active: !exploring && statusFilter === 'completed',
                    icon: (
                      <RailCheckCircleIcon
                        filled={statusFilter === 'completed'}
                      />
                    ),
                    onClick: () => {
                      openLibraryList();
                      setStatusFilter('completed');
                      setActiveCollectionId(null);
                      setActiveTag(null);
                    },
                  },
                  {
                    key: 'starred',
                    label: `星标文献 (${overview?.starredCount || 0})`,
                    active: !exploring && statusFilter === 'starred',
                    icon: <RailStarIcon filled={statusFilter === 'starred'} />,
                    onClick: () => {
                      openLibraryList();
                      setStatusFilter('starred');
                      setActiveCollectionId(null);
                      setActiveTag(null);
                    },
                  },
                ],
              },
              {
                key: 'collections',
                items: (overview?.collections ?? []).map((col) => ({
                  key: `col:${col.id}`,
                  label: `${col.name} (${col.paperCount})`,
                  active: !exploring && activeCollectionId === col.id,
                  thumb: {
                    name: col.name,
                    shape: 'square' as const,
                    tone: 'index' as const,
                  },
                  onClick: () => {
                    openLibraryList();
                    setActiveCollectionId(col.id);
                    setActiveTag(null);
                    setStatusFilter('all');
                  },
                })),
              },
              {
                key: 'tags-and-ai',
                items: [
                  ...(overview?.allTags && overview.allTags.length > 0
                    ? [
                        {
                          key: 'tags',
                          label: `标签筛选 (${overview.allTags.length})`,
                          active: !exploring && Boolean(activeTag),
                          icon: <RailTagIcon />,
                          onClick: () => {
                            setSidebarCollapsed(false);
                            writeLiteratureSidebarCollapsed(false);
                          },
                        },
                      ]
                    : []),
                  {
                    key: 'ai-discover',
                    label: 'AI 论文探索',
                    active: exploring,
                    icon: (
                      <span
                        className="lit-discovery-rail-text"
                        aria-hidden="true"
                      >
                        AI
                      </span>
                    ),
                    onClick: () => openExploration(),
                  },
                ],
              },
            ]}
            footerItems={[
              {
                key: 'new-col',
                label: '新建文献集',
                icon: <RailFolderIcon />,
                onClick: () => setShowNewCollectionModal(true),
              },
              {
                key: 'fetch-paper',
                label: 'DOI / arXiv 检索添加',
                icon: <RailPlusIcon />,
                onClick: () => {
                  openLibraryList();
                  setFetchMode('identifier');
                  setShowFetchModal(true);
                },
              },
            ]}
          />
        </aside>
      ) : (
        <aside className="lit-sidebar" id="literature-sidebar">
          <div className="lit-sidebar-head">
            <span className="lit-sidebar-title">文献管理</span>
            <SidebarCollapseButton
              collapsed={false}
              title="收起文献侧栏 (快捷键 Ctrl+B)"
              ariaLabel="收起文献侧栏"
              ariaControls="literature-sidebar-scroll"
              className="lit-sidebar-toggle"
              onClick={toggleSidebarCollapsed}
            />
          </div>

          <div className="lit-sidebar-scroll" id="literature-sidebar-scroll">
            <div className="lit-nav-section lit-discovery-nav">
              <button
                type="button"
                className={'lit-nav-item' + (exploring ? ' is-active' : '')}
                aria-current={exploring ? 'page' : undefined}
                data-paper-discovery-entry="sidebar"
                onClick={(event) => openExploration(event.currentTarget)}
              >
                <span className="lit-nav-name">AI 论文探索</span>
              </button>
            </div>
            {/* Main categories */}
            <div className="lit-nav-section">
              <div className="lit-section-label">分类</div>
              <button
                type="button"
                className={`lit-nav-item ${
                  !exploring &&
                  statusFilter === 'all' &&
                  !activeCollectionId &&
                  !activeTag
                    ? 'is-active'
                    : ''
                }`}
                onClick={() => {
                  openLibraryList();
                  setStatusFilter('all');
                  setActiveCollectionId(null);
                  setActiveTag(null);
                }}
              >
                <span className="lit-nav-name">全部文献</span>
                <span className="lit-nav-count">
                  {overview?.totalPapers || 0}
                </span>
              </button>

              <button
                type="button"
                className={`lit-nav-item ${!exploring && statusFilter === 'unread' ? 'is-active' : ''}`}
                onClick={() => {
                  openLibraryList();
                  setStatusFilter('unread');
                  setActiveCollectionId(null);
                  setActiveTag(null);
                }}
              >
                <span className="lit-nav-name">未读</span>
                <span className="lit-nav-count">
                  {overview?.unreadCount || 0}
                </span>
              </button>

              <button
                type="button"
                className={`lit-nav-item ${!exploring && statusFilter === 'reading' ? 'is-active' : ''}`}
                onClick={() => {
                  openLibraryList();
                  setStatusFilter('reading');
                  setActiveCollectionId(null);
                  setActiveTag(null);
                }}
              >
                <span className="lit-nav-name">在读</span>
                <span className="lit-nav-count">
                  {overview?.readingCount || 0}
                </span>
              </button>

              <button
                type="button"
                className={`lit-nav-item ${!exploring && statusFilter === 'completed' ? 'is-active' : ''}`}
                onClick={() => {
                  openLibraryList();
                  setStatusFilter('completed');
                  setActiveCollectionId(null);
                  setActiveTag(null);
                }}
              >
                <span className="lit-nav-name">已读</span>
                <span className="lit-nav-count">
                  {overview?.completedCount || 0}
                </span>
              </button>

              <button
                type="button"
                className={`lit-nav-item ${!exploring && statusFilter === 'starred' ? 'is-active' : ''}`}
                onClick={() => {
                  openLibraryList();
                  setStatusFilter('starred');
                  setActiveCollectionId(null);
                  setActiveTag(null);
                }}
              >
                <span className="lit-nav-name">星标文献</span>
                <span className="lit-nav-count">
                  {overview?.starredCount || 0}
                </span>
              </button>
            </div>

            {/* Collections */}
            <div className="lit-nav-section">
              <div className="lit-section-label">
                <span>文献集</span>
                <button
                  type="button"
                  className="lit-section-btn"
                  title="新建文献集"
                  onClick={() => setShowNewCollectionModal(true)}
                >
                  +
                </button>
              </div>
              {overview?.collections && overview.collections.length > 0 ? (
                overview.collections.map((col) => (
                  <button
                    key={col.id}
                    type="button"
                    className={`lit-nav-item ${
                      !exploring && activeCollectionId === col.id
                        ? 'is-active'
                        : ''
                    }`}
                    onClick={() => {
                      openLibraryList();
                      setActiveCollectionId(col.id);
                      setActiveTag(null);
                      setStatusFilter('all');
                    }}
                  >
                    <span className="lit-nav-name">{col.name}</span>
                    <span className="lit-nav-count">{col.paperCount}</span>
                  </button>
                ))
              ) : (
                <div className="lit-empty-hint">无自定义分组</div>
              )}
            </div>

            {/* Tags */}
            {overview?.allTags && overview.allTags.length > 0 && (
              <div className="lit-nav-section">
                <div className="lit-section-label">标签</div>
                <div className="lit-tag-list">
                  {overview.allTags.slice(0, 16).map((t) => (
                    <span
                      key={t.name}
                      className={`lit-tag-pill ${!exploring && activeTag === t.name ? 'is-active' : ''}`}
                      onClick={() => {
                        openLibraryList();
                        setActiveTag((prev) =>
                          prev === t.name ? null : t.name,
                        );
                      }}
                    >
                      {t.name} ({t.count})
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        </aside>
      )}

      {/* -------------------------------------------------------------------- */}
      {/* Center Main List                                                     */}
      {/* -------------------------------------------------------------------- */}
      {exploring && (
        <PaperDiscoveryView
          draft={aiPrompt}
          search={aiSearch}
          results={aiResults}
          selected={selectedAiIndices}
          operation={aiOperation}
          importError={aiImportError}
          onDraftChange={setAiPrompt}
          onSearch={(query) => void handleAiDiscover(query)}
          onClear={clearAiResults}
          onBack={returnToLibrary}
          onToggle={handleToggleSelectAiResult}
          onToggleAll={handleToggleSelectAllAiResults}
          onImportSelected={() => void handleBatchImportAiResults()}
          onOpen={(index) => void handleOpenAiResult(index)}
          onAdd={(index, read) => void handleImportSingleAiResult(index, read)}
        />
      )}
      <main className="lit-main lit-library-main" hidden={exploring}>
        {/* Toolbar */}
        <div className="lit-toolbar">
          <div className="lit-search-wrap">
            <input
              type="text"
              className="lit-search-input"
              placeholder="搜索文献库的标题、作者或期刊"
              aria-label="搜索本地文献库"
              value={searchQuery}
              onChange={(event) => {
                setSearchQuery(event.target.value);
                if (groupSelection) setGroupSelection(new Set());
              }}
            />
          </div>

          <div className="lit-toolbar-actions">
            {groupSelection ? (
              <>
                <span className="lit-selection-count" role="status">
                  已选 {selectedForGroup.length} 篇
                </span>
                <button
                  className="lit-btn"
                  type="button"
                  disabled={loading || papers.length === 0}
                  title="选择当前列表中的全部论文"
                  onClick={() =>
                    setGroupSelection(
                      allPapersSelected
                        ? new Set()
                        : new Set(papers.map((paper) => paper.id)),
                    )
                  }
                >
                  {allPapersSelected ? '取消全选' : '全选'}
                </button>
                <button
                  ref={groupActionButton}
                  className="lit-btn lit-btn-primary"
                  type="button"
                  disabled={loading || selectedForGroup.length === 0}
                  onClick={() =>
                    setOrganization({ kind: 'group', papers: selectedForGroup })
                  }
                >
                  管理文献集…
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="lit-btn"
                  data-paper-discovery-entry="toolbar"
                  onClick={(event) => openExploration(event.currentTarget)}
                >
                  AI 论文探索
                </button>
                <select
                  className="lit-select"
                  aria-label="文献排序"
                  value={sortBy}
                  onChange={(event) =>
                    setSortBy(event.target.value as typeof sortBy)
                  }
                >
                  <option value="updatedAt">按更新时间</option>
                  <option value="year">按发表年份</option>
                  <option value="title">按标题排序</option>
                  <option value="rating">按评分排序</option>
                </select>
              </>
            )}
            <button
              ref={groupModeButton}
              type="button"
              className="lit-btn"
              disabled={!groupSelection && (loading || papers.length === 0)}
              title={
                groupSelection ? '退出多选（Esc）' : '多选论文并管理文献集'
              }
              onClick={() => {
                setGroupNotice('');
                setGroupSelection(groupSelection ? null : new Set());
              }}
            >
              {groupSelection ? '退出多选' : '多选'}
            </button>
            {!groupSelection && (
              <WorkspaceMenu
                label="添加文献"
                trigger="添加文献"
                panelClassName="lit-add-paper-menu"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setFetchMode('identifier');
                    setShowFetchModal(true);
                    setFetchedPreview(null);
                    setFetchError(null);
                    setFetchInput('');
                  }}
                >
                  DOI / arXiv 检索
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => setOrganization({ kind: 'import' })}
                >
                  导入 PDF…
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => setShowBibtexModal(true)}
                >
                  导入 BibTeX…
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setEditingPaper({
                      title: '',
                      authors: [],
                      entryType: 'article',
                      readStatus: 'unread',
                      rating: 0,
                    });
                    setShowEditModal(true);
                  }}
                >
                  手动新建…
                </button>
              </WorkspaceMenu>
            )}
          </div>
        </div>

        {/* List Content */}
        <div className="lit-list">
          {loading && (
            <div className="lit-empty-state">
              <span className="lit-empty-desc">正在加载文献数据...</span>
            </div>
          )}

          {!loading && errorMsg && (
            <div className="lit-empty-state">
              <span
                className="lit-empty-desc"
                style={{ color: 'var(--accent)' }}
              >
                {errorMsg}
              </span>
            </div>
          )}

          {!loading && papers.length === 0 && (
            <div className="lit-empty-state">
              <span className="lit-empty-title">暂无文献记录</span>
              <span className="lit-empty-desc">
                导入本地 PDF、导入 BibTeX，或在线检索添加论文。
              </span>
            </div>
          )}

          {!loading &&
            papers.map((p) => {
              const selectionClass = groupSelection
                ? groupSelection.has(p.id)
                  ? ' is-selecting is-group-selected'
                  : ' is-selecting'
                : p.id === selectedPaperId
                  ? ' is-selected'
                  : '';
              const authorsText =
                p.authors.length > 0
                  ? p.authors.length > 2
                    ? `${p.authors[0]} et al.`
                    : p.authors.join(', ')
                  : '佚名';

              const statusText =
                p.readStatus === 'completed'
                  ? '已读'
                  : p.readStatus === 'reading'
                    ? '在读'
                    : '未读';

              return (
                <div
                  key={p.id}
                  className={`lit-card${selectionClass}`}
                  onClick={(event) => {
                    if (groupSelection) {
                      event.currentTarget
                        .querySelector<HTMLInputElement>('.lit-group-checkbox')
                        ?.focus({ preventScroll: true });
                      toggleGroupSelection(p.id);
                      return;
                    }
                    setSelectedPaperId(p.id);
                    setCompactPane('detail');
                  }}
                >
                  {groupSelection && (
                    <input
                      type="checkbox"
                      className="lit-group-checkbox"
                      aria-label={`选择 ${p.title}`}
                      checked={groupSelection.has(p.id)}
                      onClick={(event) => event.stopPropagation()}
                      onChange={() => toggleGroupSelection(p.id)}
                    />
                  )}
                  <div className="lit-card-row-1">
                    <span className="lit-card-title">{p.title}</span>
                    <span className="lit-citekey-badge">@{p.citeKey}</span>
                  </div>

                  <div className="lit-card-meta">
                    <span>{authorsText}</span>
                    {p.year && <span>{p.year}</span>}
                    {p.venue && <span>{p.venue}</span>}
                    {p.doi && (
                      <span style={{ color: 'var(--muted)' }}>
                        DOI: {p.doi}
                      </span>
                    )}
                  </div>

                  <div className="lit-card-footer">
                    <div
                      style={{
                        display: 'flex',
                        gap: '8px',
                        alignItems: 'center',
                      }}
                    >
                      <span className={`lit-status-tag ${p.readStatus}`}>
                        {statusText}
                      </span>

                      {/* Discrete Star Indicators */}
                      <span className="lit-stars">
                        {[1, 2, 3, 4, 5].map((star) => (
                          <span
                            key={star}
                            className={`lit-star ${star <= p.rating ? 'is-filled' : ''}`}
                            onClick={(e) => {
                              if (groupSelection) return;
                              e.stopPropagation();
                              handleUpdateRating(
                                p.id,
                                star === p.rating ? 0 : star,
                              );
                            }}
                          >
                            ★
                          </span>
                        ))}
                      </span>
                    </div>

                    {p.keywords && p.keywords.length > 0 && (
                      <div style={{ display: 'flex', gap: '4px' }}>
                        {p.keywords.slice(0, 3).map((k) => (
                          <span key={k} className="lit-tag-pill">
                            {k}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
        </div>
        <div className="lit-group-notice" role="status">
          {groupNotice && <span>{groupNotice}</span>}
        </div>
      </main>

      {/* -------------------------------------------------------------------- */}
      {/* Right Inspector                                                      */}
      {/* -------------------------------------------------------------------- */}
      {selectedPaper && (
        <aside className="lit-inspector" hidden={exploring}>
          <div className="lit-inspector-head">
            <button
              type="button"
              className="lit-btn lit-compact-back"
              onClick={() => setCompactPane('list')}
            >
              ‹ 文献列表
            </button>
            <div
              className="lit-inspector-actions"
              style={{ display: 'flex', gap: '6px', alignItems: 'center' }}
            >
              {onOpenMindmap && (
                <button
                  type="button"
                  className="lit-btn lit-btn-primary"
                  title="根据题录和摘要生成阅读模板；不分析 PDF 正文"
                  onClick={handleGenerateMindmap}
                >
                  生成阅读模板
                </button>
              )}

              <select
                className="lit-select"
                style={{ height: '28px', padding: '0 6px', fontSize: '11.5px' }}
                onChange={(e) => {
                  if (e.target.value) {
                    handleCopyCitation(e.target.value as any);
                    e.target.value = '';
                  }
                }}
                defaultValue=""
              >
                <option value="" disabled>
                  复制引用
                </option>
                <option value="citekey">Markdown [@citekey]</option>
                <option value="bibtex">BibTeX 条目</option>
                <option value="apa">APA 格式</option>
                <option value="ieee">IEEE 格式</option>
              </select>

              <button
                type="button"
                className="lit-btn"
                title="编辑元数据"
                onClick={() => {
                  setEditingPaper({ ...selectedPaper });
                  setShowEditModal(true);
                }}
              >
                编辑
              </button>

              <button
                type="button"
                className="lit-btn"
                style={{ color: 'var(--accent)' }}
                title="删除文献"
                onClick={() => handleDeletePaper(selectedPaper.id)}
              >
                删除
              </button>
            </div>
          </div>

          <div className="lit-inspector-body">
            {copyNotice && (
              <div
                style={{
                  padding: '6px 12px',
                  borderRadius: '4px',
                  background:
                    'color-mix(in srgb, var(--accent) 15%, transparent)',
                  color: 'var(--accent)',
                  fontSize: '11.5px',
                  textAlign: 'center',
                }}
              >
                {copyNotice}
              </div>
            )}

            <div className="lit-doc-title">{selectedPaper.title}</div>

            {selectedPaper.pdfPath && (
              <React.Suspense
                fallback={
                  <div className="lit-pdf-preview-loading" role="status">
                    正在加载首页预览…
                  </div>
                }
              >
                <PaperPdfPreview
                  key={`${selectedPaper.id}:${selectedPaper.pdfSha256 || selectedPaper.pdfPath}`}
                  paperId={selectedPaper.id}
                  revision={selectedPaper.pdfSha256 || selectedPaper.pdfPath}
                  onOpenReader={handleOpenPdfReader}
                />
              </React.Suspense>
            )}

            <div className="lit-pdf-source-actions">
              <button
                type="button"
                className="lit-btn lit-btn-primary"
                disabled={pdfBusy}
                onClick={() => {
                  setReaderInitialMineruMode('pdf');
                  handleOpenPdfReader();
                }}
              >
                {pdfBusy ? '正在查找原文…' : '阅读原文'}
              </button>
              {selectedPaper.pdfPath && !pdfBusy && (
                <button
                  type="button"
                  className="lit-btn"
                  title="打开阅读器并直接进入本地 MinerU 对照精读（公式/表格/图表/EPUB/知识库）"
                  onClick={() => {
                    setReaderInitialMineruMode('split');
                    setReaderPaper(selectedPaper);
                  }}
                >
                  MinerU 精读
                </button>
              )}
              {pdfBusy ? (
                <button
                  type="button"
                  className="lit-btn"
                  onClick={() => void literatureApi.cancelPdf(selectedPaper.id)}
                >
                  取消
                </button>
              ) : (
                <button
                  type="button"
                  className="lit-btn"
                  onClick={() =>
                    void handleAttachPdf(Boolean(selectedPaper.pdfPath))
                  }
                >
                  {selectedPaper.pdfPath ? '更换 PDF' : '手动添加'}
                </button>
              )}
              {selectedPaper.pdfPath && (
                <span>
                  已保存在本机
                  {pdfSource
                    ? ` · ${pdfSource.sourceType}${pdfSource.version ? ` · ${pdfSource.version}` : ''}${pdfSource.license ? ` · ${pdfSource.license}` : ''}`
                    : ''}
                </span>
              )}
              {selectedPaper.pdfPath && pdfSource?.sourceUrl && (
                <button
                  type="button"
                  className="lit-btn"
                  onClick={() => handleOpenLink(pdfSource.sourceUrl)}
                >
                  查看来源
                </button>
              )}
            </div>
            {pdfError?.id === selectedPaper.id && !pdfBusy && (
              <div className="lit-pdf-feedback" role="status">
                <span>{pdfError.message}</span>
                <details>
                  <summary>尝试更多开放来源</summary>
                  <label>
                    Unpaywall 联系邮箱（仅用于查询该来源）
                    <input
                      className="lit-text-input"
                      type="email"
                      value={oaEmail}
                      onChange={(event) => setOaEmail(event.target.value)}
                      placeholder="name@example.com"
                    />
                  </label>
                  <button
                    type="button"
                    className="lit-btn"
                    onClick={() => {
                      try {
                        if (oaEmail.trim())
                          localStorage.setItem(
                            'seamind:literature:unpaywall-email',
                            oaEmail.trim(),
                          );
                        else
                          localStorage.removeItem(
                            'seamind:literature:unpaywall-email',
                          );
                      } catch {
                        /* optional */
                      }
                      void acquireAndRead(selectedPaper);
                    }}
                  >
                    保存并重试
                  </button>
                </details>
              </div>
            )}

            {/* Metadata Grid */}
            <div className="lit-kv-grid">
              <span className="lit-kv-key">引用键</span>
              <span
                className="lit-kv-val"
                style={{ fontFamily: 'var(--mono)' }}
              >
                @{selectedPaper.citeKey}
              </span>

              <span className="lit-kv-key">作者</span>
              <span className="lit-kv-val">
                {selectedPaper.authors.join(', ') || '未记录'}
              </span>

              <span className="lit-kv-key">发表刊物</span>
              <span className="lit-kv-val">{selectedPaper.venue || '—'}</span>

              <span className="lit-kv-key">发表年份</span>
              <span className="lit-kv-val">{selectedPaper.year || '—'}</span>

              <span className="lit-kv-key">文献集</span>
              <div className="lit-kv-val lit-paper-collections">
                {paperCollections.map(({ id, name }) => (
                  <button
                    type="button"
                    className="lit-tag-pill"
                    key={id}
                    onClick={() => {
                      openLibraryList();
                      setActiveCollectionId(id);
                      setStatusFilter('all');
                      setSearchQuery('');
                      setActiveTag(null);
                    }}
                    title={`查看文献集 ${name}`}
                  >
                    {name}
                  </button>
                ))}
                <button
                  type="button"
                  className="lit-btn"
                  onClick={() =>
                    setOrganization({ kind: 'group', papers: [selectedPaper] })
                  }
                  aria-label="管理此论文的文献集"
                >
                  管理…
                </button>
              </div>

              <span className="lit-kv-key">阅读状态</span>
              <span className="lit-kv-val">
                <select
                  className="lit-select"
                  style={{
                    height: '24px',
                    fontSize: '11.5px',
                    padding: '0 6px',
                  }}
                  value={selectedPaper.readStatus}
                  onChange={(e) =>
                    handleUpdateStatus(selectedPaper.id, e.target.value)
                  }
                >
                  <option value="unread">未读</option>
                  <option value="reading">在读</option>
                  <option value="completed">已读</option>
                </select>
              </span>

              <span className="lit-kv-key">重要度评分</span>
              <span className="lit-kv-val">
                <span className="lit-stars">
                  {[1, 2, 3, 4, 5].map((star) => (
                    <span
                      key={star}
                      className={`lit-star ${
                        star <= selectedPaper.rating ? 'is-filled' : ''
                      }`}
                      onClick={() =>
                        handleUpdateRating(
                          selectedPaper.id,
                          star === selectedPaper.rating ? 0 : star,
                        )
                      }
                    >
                      ★
                    </span>
                  ))}
                </span>
              </span>

              {selectedPaper.doi && (
                <>
                  <span className="lit-kv-key">DOI</span>
                  <span className="lit-kv-val">
                    <a
                      href={`https://doi.org/${selectedPaper.doi}`}
                      target="_blank"
                      rel="noreferrer"
                      style={{
                        color: 'var(--ink)',
                        textDecoration: 'underline',
                      }}
                    >
                      {selectedPaper.doi}
                    </a>
                  </span>
                </>
              )}

              {selectedPaper.url && (
                <>
                  <span className="lit-kv-key">原文链接</span>
                  <span className="lit-kv-val">
                    <button
                      type="button"
                      className="lit-btn"
                      style={{
                        height: '22px',
                        fontSize: '11px',
                        padding: '0 6px',
                      }}
                      onClick={() => handleOpenLink(selectedPaper.url)}
                    >
                      打开原文链接
                    </button>
                  </span>
                </>
              )}
            </div>

            {/* Abstract */}
            {selectedPaper.abstractText && (
              <div className="lit-block-section">
                <div className="lit-block-label">摘要概览</div>
                <div className="lit-abstract-content">
                  {selectedPaper.abstractText}
                </div>
              </div>
            )}

            {/* Notes Section */}
            <div className="lit-block-section">
              <div className="lit-block-label">
                <span>研读笔记</span>
                <button
                  type="button"
                  className="lit-section-btn"
                  onClick={handleSaveNotes}
                >
                  保存
                </button>
              </div>
              <textarea
                className="lit-notes-input"
                placeholder="记录论文方法论要点、批判性评价或启发思考..."
                value={notesDraft}
                onChange={(e) => setNotesDraft(e.target.value)}
                onBlur={handleSaveNotes}
              />
            </div>

            {/* BibTeX Source Block */}
            {selectedPaper.bibtex && (
              <div className="lit-block-section">
                <div className="lit-block-label">
                  <span>BibTeX 源码</span>
                  <button
                    type="button"
                    className="lit-section-btn"
                    onClick={() => handleCopyCitation('bibtex')}
                  >
                    复制源码
                  </button>
                </div>
                <pre className="lit-bibtex-pre">{selectedPaper.bibtex}</pre>
              </div>
            )}
          </div>
        </aside>
      )}

      {/* -------------------------------------------------------------------- */}
      {/* Modals                                                               */}
      {/* -------------------------------------------------------------------- */}

      {/* DOI / arXiv Search Modal */}
      {showFetchModal && (
        <div
          className="lit-dialog-backdrop"
          onClick={() => setShowFetchModal(false)}
        >
          <div className="lit-dialog-box" onClick={(e) => e.stopPropagation()}>
            <div className="lit-dialog-head">
              <span className="lit-dialog-title">在线文献检索</span>
              <button
                type="button"
                className="lit-btn"
                style={{ height: '24px', padding: '0 6px' }}
                onClick={() => setShowFetchModal(false)}
              >
                关闭
              </button>
            </div>

            <div className="lit-dialog-body">
              <div className="lit-search-mode-tabs">
                <button
                  type="button"
                  className={`lit-btn ${fetchMode === 'identifier' ? 'is-active' : ''}`}
                  onClick={() => setFetchMode('identifier')}
                >
                  DOI / arXiv ID
                </button>
                <button
                  type="button"
                  className={`lit-btn ${fetchMode === 'discovery' ? 'is-active' : ''}`}
                  onClick={() => {
                    setFetchMode('discovery');
                    setDiscoveryError(null);
                  }}
                >
                  关键词发现
                </button>
              </div>

              {fetchMode === 'identifier' ? (
                <>
                  <div style={{ display: 'flex', gap: '20px' }}>
                    <label
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px',
                        fontSize: '12px',
                      }}
                    >
                      <input
                        type="radio"
                        name="fetchType"
                        checked={fetchType === 'doi'}
                        onChange={() => setFetchType('doi')}
                      />
                      DOI (Crossref)
                    </label>
                    <label
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px',
                        fontSize: '12px',
                      }}
                    >
                      <input
                        type="radio"
                        name="fetchType"
                        checked={fetchType === 'arxiv'}
                        onChange={() => setFetchType('arxiv')}
                      />
                      arXiv ID (如 1706.03762)
                    </label>
                  </div>

                  <div className="lit-field-group">
                    <div style={{ display: 'flex', gap: '8px' }}>
                      <input
                        type="text"
                        className="lit-text-input"
                        placeholder={
                          fetchType === 'doi'
                            ? '输入 DOI，例如 10.48550/arXiv.1706.03762'
                            : '输入 arXiv ID，例如 1706.03762'
                        }
                        value={fetchInput}
                        onChange={(e) => setFetchInput(e.target.value)}
                        onKeyDown={(e) =>
                          e.key === 'Enter' && handleExecuteFetch()
                        }
                      />
                      <button
                        type="button"
                        className="lit-btn lit-btn-primary"
                        disabled={fetchLoading || !fetchInput.trim()}
                        onClick={handleExecuteFetch}
                      >
                        {fetchLoading ? '检索中...' : '检索'}
                      </button>
                    </div>
                  </div>

                  {fetchError && (
                    <div style={{ color: 'var(--accent)', fontSize: '11.5px' }}>
                      {fetchError}
                    </div>
                  )}

                  {fetchedPreview && (
                    <div
                      style={{
                        background:
                          'color-mix(in srgb, var(--panel) 94%, #000)',
                        padding: '12px',
                        borderRadius: '4px',
                        border: '1px solid var(--line)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '6px',
                      }}
                    >
                      <div
                        style={{
                          fontWeight: 600,
                          fontSize: '13px',
                          color: 'var(--ink)',
                        }}
                      >
                        {fetchedPreview.title}
                      </div>
                      <div
                        style={{ fontSize: '11.5px', color: 'var(--muted)' }}
                      >
                        {fetchedPreview.authors.join(', ')} (
                        {fetchedPreview.year || '年份未标注'})
                      </div>
                      {fetchedPreview.venue && (
                        <div
                          style={{ fontSize: '11.5px', color: 'var(--muted)' }}
                        >
                          刊物/会议: {fetchedPreview.venue}
                        </div>
                      )}
                      {fetchedPreview.abstractText && (
                        <div
                          style={{
                            fontSize: '11px',
                            color: 'var(--muted)',
                            maxHeight: '100px',
                            overflowY: 'auto',
                            lineHeight: 1.5,
                          }}
                        >
                          {fetchedPreview.abstractText}
                        </div>
                      )}
                    </div>
                  )}
                </>
              ) : (
                <>
                  <div className="lit-field-group">
                    <div className="lit-dialog-search-row">
                      <input
                        type="text"
                        className="lit-text-input"
                        placeholder="按论文主题、标题或作者搜索"
                        value={discoveryQuery}
                        onChange={(e) => setDiscoveryQuery(e.target.value)}
                        onKeyDown={(e) =>
                          e.key === 'Enter' && handleSearchOnline()
                        }
                      />
                      <select
                        className="lit-dialog-select"
                        style={{ width: '108px', flex: '0 0 108px' }}
                        value={discoverySource}
                        onChange={(e) =>
                          setDiscoverySource(
                            e.target.value as 'crossref' | 'arxiv',
                          )
                        }
                      >
                        <option value="arxiv">arXiv</option>
                        <option value="crossref">Crossref</option>
                      </select>
                      <button
                        type="button"
                        className="lit-btn lit-btn-primary"
                        disabled={
                          discoveryLoading || discoveryQuery.trim().length < 2
                        }
                        onClick={handleSearchOnline}
                      >
                        {discoveryLoading ? '搜索中…' : '搜索'}
                      </button>
                    </div>
                  </div>

                  <div className="lit-search-result-meta">
                    arXiv 提供论文摘要及开放 PDF；Crossref
                    提供书目元数据。结果只在你选择后写入本地文献库。
                  </div>

                  {discoveryError && (
                    <div style={{ color: 'var(--accent)', fontSize: '11.5px' }}>
                      {discoveryError}
                    </div>
                  )}

                  {discoveryResults.length > 0 && (
                    <div className="lit-search-results">
                      {discoveryResults.map((result, index) => (
                        <article
                          className="lit-search-result"
                          key={
                            result.paper.doi ||
                            result.paper.arxivId ||
                            `${result.paper.title}-${index}`
                          }
                        >
                          <div className="lit-search-result-title">
                            {result.paper.title}
                          </div>
                          <div className="lit-search-result-meta">
                            {result.source} ·{' '}
                            {result.paper.authors.slice(0, 4).join(', ')}
                            {result.paper.authors.length > 4 ? ' et al.' : ''}
                            {result.paper.year ? ` · ${result.paper.year}` : ''}
                            {result.paper.venue
                              ? ` · ${result.paper.venue}`
                              : ''}
                          </div>
                          {result.paper.abstractText && (
                            <div className="lit-search-result-abstract">
                              {result.paper.abstractText}
                            </div>
                          )}
                          <div className="lit-search-result-actions">
                            {result.existingPaperId ? (
                              <>
                                <button
                                  type="button"
                                  className="lit-btn lit-btn-primary"
                                  onClick={() =>
                                    void handleImportDiscoveredPaper(
                                      result,
                                      true,
                                    )
                                  }
                                >
                                  阅读原文
                                </button>
                                <button
                                  type="button"
                                  className="lit-btn"
                                  onClick={() =>
                                    void handleOpenDiscoveredPaper(result)
                                  }
                                >
                                  查看条目
                                </button>
                              </>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  className="lit-btn"
                                  onClick={() =>
                                    void handleImportDiscoveredPaper(result)
                                  }
                                >
                                  加入文献库
                                </button>
                                <button
                                  type="button"
                                  className="lit-btn lit-btn-primary"
                                  onClick={() =>
                                    void handleImportDiscoveredPaper(
                                      result,
                                      true,
                                    )
                                  }
                                >
                                  加入并阅读
                                </button>
                              </>
                            )}
                          </div>
                        </article>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>

            <div className="lit-dialog-foot">
              <button
                type="button"
                className="lit-btn"
                onClick={() => setShowFetchModal(false)}
              >
                取消
              </button>
              {fetchMode === 'identifier' && (
                <>
                  <button
                    type="button"
                    className="lit-btn"
                    disabled={!fetchedPreview}
                    onClick={() => void handleSaveFetchedPaper(false)}
                  >
                    仅保存
                  </button>
                  <button
                    type="button"
                    className="lit-btn lit-btn-primary"
                    disabled={!fetchedPreview}
                    onClick={() => void handleSaveFetchedPaper(true)}
                  >
                    保存并阅读
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* BibTeX Import Modal */}
      {showBibtexModal && (
        <div
          className="lit-dialog-backdrop"
          onClick={() => setShowBibtexModal(false)}
        >
          <div className="lit-dialog-box" onClick={(e) => e.stopPropagation()}>
            <div className="lit-dialog-head">
              <span className="lit-dialog-title">导入 BibTeX 源码</span>
              <button
                type="button"
                className="lit-btn"
                style={{ height: '24px', padding: '0 6px' }}
                onClick={() => setShowBibtexModal(false)}
              >
                关闭
              </button>
            </div>

            <div className="lit-dialog-body">
              <textarea
                className="lit-textarea"
                rows={10}
                style={{ fontFamily: 'var(--mono)', fontSize: '11px' }}
                placeholder={`@article{vaswani2017attention,\n  title = {Attention is all you need},\n  author = {Vaswani, Ashish and ...},\n  journal = {NeurIPS},\n  year = {2017}\n}`}
                value={bibtexDraft}
                onChange={(e) => setBibtexDraft(e.target.value)}
              />
            </div>

            <div className="lit-dialog-foot">
              <button
                type="button"
                className="lit-btn"
                onClick={() => setShowBibtexModal(false)}
              >
                取消
              </button>
              <button
                type="button"
                className="lit-btn lit-btn-primary"
                disabled={bibtexLoading || !bibtexDraft.trim()}
                onClick={handleExecuteBibtexImport}
              >
                {bibtexLoading ? '正在解析导入...' : '开始导入'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Manual / Edit Paper Modal */}
      {showEditModal && editingPaper && (
        <div
          className="lit-dialog-backdrop"
          onClick={() => setShowEditModal(false)}
        >
          <div className="lit-dialog-box" onClick={(e) => e.stopPropagation()}>
            <div className="lit-dialog-head">
              <span className="lit-dialog-title">
                {editingPaper.id ? '编辑文献信息' : '新建文献记录'}
              </span>
              <button
                type="button"
                className="lit-btn"
                style={{ height: '24px', padding: '0 6px' }}
                onClick={() => setShowEditModal(false)}
              >
                关闭
              </button>
            </div>

            <div className="lit-dialog-body">
              <div className="lit-field-group">
                <label className="lit-field-label">标题 *</label>
                <input
                  type="text"
                  className="lit-text-input"
                  value={editingPaper.title}
                  onChange={(e) =>
                    setEditingPaper({ ...editingPaper, title: e.target.value })
                  }
                />
              </div>

              <div className="lit-field-group">
                <label className="lit-field-label">
                  作者 (英文或中文，逗号分隔)
                </label>
                <input
                  type="text"
                  className="lit-text-input"
                  value={editingPaper.authors.join(', ')}
                  onChange={(e) =>
                    setEditingPaper({
                      ...editingPaper,
                      authors: e.target.value
                        .split(',')
                        .map((s) => s.trim())
                        .filter(Boolean),
                    })
                  }
                />
              </div>

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: '1fr 1fr',
                  gap: '10px',
                }}
              >
                <div className="lit-field-group">
                  <label className="lit-field-label">引用键 (CiteKey)</label>
                  <input
                    type="text"
                    className="lit-text-input"
                    placeholder="留空根据作者+年份自动生成"
                    value={editingPaper.citeKey || ''}
                    onChange={(e) =>
                      setEditingPaper({
                        ...editingPaper,
                        citeKey: e.target.value,
                      })
                    }
                  />
                </div>

                <div className="lit-field-group">
                  <label className="lit-field-label">发表年份</label>
                  <input
                    type="number"
                    className="lit-text-input"
                    value={editingPaper.year || ''}
                    onChange={(e) =>
                      setEditingPaper({
                        ...editingPaper,
                        year: e.target.value
                          ? parseInt(e.target.value, 10)
                          : null,
                      })
                    }
                  />
                </div>
              </div>

              <div className="lit-field-group">
                <label className="lit-field-label">发表期刊 / 会议</label>
                <input
                  type="text"
                  className="lit-text-input"
                  value={editingPaper.venue || ''}
                  onChange={(e) =>
                    setEditingPaper({ ...editingPaper, venue: e.target.value })
                  }
                />
              </div>

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: '1fr 1fr',
                  gap: '10px',
                }}
              >
                <div className="lit-field-group">
                  <label className="lit-field-label">DOI</label>
                  <input
                    type="text"
                    className="lit-text-input"
                    value={editingPaper.doi || ''}
                    onChange={(e) =>
                      setEditingPaper({ ...editingPaper, doi: e.target.value })
                    }
                  />
                </div>

                <div className="lit-field-group">
                  <label className="lit-field-label">原文链接</label>
                  <input
                    type="text"
                    className="lit-text-input"
                    value={editingPaper.url || ''}
                    onChange={(e) =>
                      setEditingPaper({ ...editingPaper, url: e.target.value })
                    }
                  />
                </div>
              </div>

              <div className="lit-field-group">
                <label className="lit-field-label">摘要</label>
                <textarea
                  className="lit-textarea"
                  rows={4}
                  value={editingPaper.abstractText || ''}
                  onChange={(e) =>
                    setEditingPaper({
                      ...editingPaper,
                      abstractText: e.target.value,
                    })
                  }
                />
              </div>
            </div>

            <div className="lit-dialog-foot">
              <button
                type="button"
                className="lit-btn"
                onClick={() => setShowEditModal(false)}
              >
                取消
              </button>
              <button
                type="button"
                className="lit-btn lit-btn-primary"
                disabled={!editingPaper.title.trim()}
                onClick={async () => {
                  try {
                    await literatureApi.save(editingPaper);
                    setShowEditModal(false);
                    loadOverview();
                    loadPapers();
                  } catch (e: any) {
                    alert(`保存失败: ${e}`);
                  }
                }}
              >
                保存
              </button>
            </div>
          </div>
        </div>
      )}

      {organization && (
        <PaperOrganizationDialog
          request={organization}
          collections={overview?.collections ?? []}
          initialCollectionId={
            activeCollectionId ??
            (organization.kind === 'group' && organization.papers.length === 1
              ? (organization.papers[0].collectionIds[0] ?? null)
              : null)
          }
          onClose={() => {
            setOrganization(null);
            if (groupSelection) {
              requestAnimationFrame(() => groupActionButton.current?.focus());
            }
          }}
          onImported={handleFolderImported}
          onGrouped={(collection, add, changed) => {
            if (groupSelection) {
              requestAnimationFrame(() => groupModeButton.current?.focus());
            }
            setOrganization(null);
            setGroupSelection(null);
            setGroupNotice(
              add
                ? `已将 ${changed} 篇论文加入「${collection.name}」`
                : `已从「${collection.name}」移出 ${changed} 篇论文`,
            );
            void loadOverview();
            void latestListLoad.current(true);
          }}
        />
      )}

      {/* New Collection Modal */}
      {showNewCollectionModal && (
        <div
          className="lit-dialog-backdrop"
          onClick={() => setShowNewCollectionModal(false)}
        >
          <div className="lit-dialog-box" onClick={(e) => e.stopPropagation()}>
            <div className="lit-dialog-head">
              <span className="lit-dialog-title">新建文献集</span>
              <button
                type="button"
                className="lit-btn"
                style={{ height: '24px', padding: '0 6px' }}
                onClick={() => setShowNewCollectionModal(false)}
              >
                关闭
              </button>
            </div>
            <div className="lit-dialog-body">
              <div className="lit-field-group">
                <label className="lit-field-label">文献集名称</label>
                <input
                  type="text"
                  className="lit-text-input"
                  placeholder="例如：大语言模型长文本、强化学习、视觉生成"
                  value={newCollectionName}
                  onChange={(e) => setNewCollectionName(e.target.value)}
                />
              </div>
            </div>
            <div className="lit-dialog-foot">
              <button
                type="button"
                className="lit-btn"
                onClick={() => setShowNewCollectionModal(false)}
              >
                取消
              </button>
              <button
                type="button"
                className="lit-btn lit-btn-primary"
                disabled={!newCollectionName.trim()}
                onClick={async () => {
                  try {
                    await literatureApi.saveCollection({
                      name: newCollectionName.trim(),
                    });
                    setShowNewCollectionModal(false);
                    setNewCollectionName('');
                    loadOverview();
                  } catch (e: any) {
                    alert(`创建文献集失败: ${e}`);
                  }
                }}
              >
                创建
              </button>
            </div>
          </div>
        </div>
      )}

      {readerPaper && (
        <React.Suspense
          fallback={
            <div className="paper-reader-overlay">
              <div className="paper-reader-message">正在加载 PDF 阅读器…</div>
            </div>
          }
        >
          <PaperPdfReader
            paper={readerPaper}
            initialMineruViewMode={readerInitialMineruMode}
            onClose={() => {
              setReaderPaper(null);
              setReaderInitialMineruMode('pdf');
            }}
            onReadStarted={handleReaderStarted}
            onOpenMindmap={onOpenMindmap}
            onOpenKnowledgeDoc={onOpenKnowledgeDoc}
            onImportEpubToShelf={onImportEpubToShelf}
            onPushCodeToLab={onPushCodeToLab}
          />
        </React.Suspense>
      )}
    </div>
  );
};

export default LiteratureWorkspace;
