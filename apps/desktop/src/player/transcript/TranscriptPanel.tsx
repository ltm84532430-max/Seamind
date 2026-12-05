import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import type { AgentProviderSettings } from '../../agent/runtime';
import type { PlayerExportedDocument } from '../PlayerNotePanel';
import {
  clearTranscriptCache,
  fetchBrowserTranscript,
  fetchVideoTranscript,
  transcriptErrorMessage,
  TranscriptFetchError,
} from './fetcher';
import {
  buildTranscriptKnowledgeExport,
  formatCueTime,
  renderTranscriptStagesMarkdown,
  type TranscriptKnowledgeExportPayload,
  type TranscriptKnowledgeExportResult,
  type TranscriptRefinementStatus,
} from './export';
import {
  refineTranscriptStagesProgressively,
  type TranscriptStageProgress,
} from './refiner';
import { parseVttOrSrt } from './parser';
import { findActiveCueIndex } from './timing';
import type {
  TranscriptCue,
  TranscriptTrack,
  TranscriptTranslationLanguage,
  TranscriptViewMode,
} from './types';

export interface TranscriptPanelProps {
  videoId: string;
  videoTitle?: string | null;
  channelName?: string | null;
  provider?: AgentProviderSettings;
  currentTime: number;
  onSeek(seconds: number): void;
  onToggleLoopCue?(cue: TranscriptCue | null): void;
  loopingCueId?: string | null;
  onToggleShadowMode?(enabled: boolean): void;
  shadowMode?: boolean;
  onShowNotice?(
    text: string,
    kind?: 'info' | 'error',
    action?: { label: string; onClick(): void },
  ): void;
  onCuesLoaded?(cues: TranscriptCue[]): void;
  onExportToKnowledge?(
    payload: TranscriptKnowledgeExportPayload,
  ): Promise<TranscriptKnowledgeExportResult | void>;
  onDocumentExported?(document: PlayerExportedDocument): void;
  onDocumentMarkdownChange?(markdown: string): void;
  onRefinementActivityChange?(active: boolean): void;
}

function transcriptErrorTitle(code: TranscriptFetchError['code']): string {
  switch (code) {
    case 'transcriptsDisabled':
      return '没有可用字幕';
    case 'languageUnavailable':
    case 'trackUnavailable':
      return '字幕轨道不可用';
    case 'requestBlocked':
    case 'poTokenRequired':
      return 'YouTube 验证受限';
    case 'rateLimited':
      return '字幕请求频率受限';
    case 'ageRestricted':
      return '年龄限制视频';
    case 'videoUnavailable':
      return '视频不可访问';
    case 'network':
    case 'timeout':
      return '字幕网络请求失败';
    case 'http':
      return '字幕服务返回错误';
    case 'emptyResponse':
      return '字幕响应为空';
    case 'unexpectedResponse':
      return '字幕服务返回异常内容';
    case 'parse':
      return '字幕格式无法解析';
    default:
      return '字幕读取失败';
  }
}

export default function TranscriptPanel({
  videoId,
  videoTitle,
  channelName,
  provider,
  currentTime,
  onSeek,
  onToggleLoopCue,
  loopingCueId,
  onToggleShadowMode,
  shadowMode = false,
  onShowNotice,
  onCuesLoaded,
  onExportToKnowledge,
  onDocumentExported,
  onDocumentMarkdownChange,
  onRefinementActivityChange,
}: TranscriptPanelProps) {
  const [cues, setCues] = useState<TranscriptCue[]>([]);
  const [tracks, setTracks] = useState<TranscriptTrack[]>([]);
  const [translationLanguages, setTranslationLanguages] = useState<
    TranscriptTranslationLanguage[]
  >([]);
  const [translationLang, setTranslationLang] = useState('zh-Hans');
  const [activeTrackId, setActiveTrackId] = useState<string | null>(null);
  const [trackSelection, setTrackSelection] = useState<{
    videoId: string;
    trackId: string;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [refinementProgress, setRefinementProgress] =
    useState<TranscriptStageProgress | null>(null);
  const [cancelRequested, setCancelRequested] = useState(false);
  const [error, setError] = useState<TranscriptFetchError | null>(null);
  const [retryCount, setRetryCount] = useState(0);
  const [browser, setBrowser] = useState<'firefox' | 'edge' | 'chrome'>(
    'firefox',
  );
  const [search, setSearch] = useState('');
  const [viewMode, setViewMode] = useState<TranscriptViewMode>('bilingual');
  const [toolbarCollapsed, setToolbarCollapsed] = useState(false);
  const [autoScroll, setAutoScroll] = useState(true);
  const listRef = useRef<HTMLDivElement | null>(null);
  const activeElementRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cancelRefinementRef = useRef(false);
  const lastVideoIdRef = useRef(videoId);
  const forceRefreshNextRef = useRef(false);
  const browserResultVideoRef = useRef<string | null>(null);
  const requestedTrackId =
    trackSelection?.videoId === videoId ? trackSelection.trackId : undefined;
  const translationTrackId = requestedTrackId ?? activeTrackId;
  const translationTrack = tracks.find(
    (track) => track.id === translationTrackId,
  );
  const selectedTranslationLanguage = translationLanguages.find(
    (language) =>
      language.languageCode.toLowerCase() === translationLang.toLowerCase(),
  );
  const effectiveTranslationLang =
    selectedTranslationLanguage?.languageCode ??
    translationLanguages.find((language) =>
      language.languageCode.toLowerCase().startsWith('zh'),
    )?.languageCode ??
    translationLanguages[0]?.languageCode ??
    translationLang;

  const handleRetry = useCallback(() => {
    browserResultVideoRef.current = null;
    clearTranscriptCache(videoId);
    forceRefreshNextRef.current = true;
    setRetryCount((c) => c + 1);
  }, [videoId]);

  const handleBrowserRetry = async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await fetchBrowserTranscript(
        videoId,
        browser,
        effectiveTranslationLang,
      );
      if (lastVideoIdRef.current !== videoId) return;
      browserResultVideoRef.current = videoId;
      setTracks(result.tracks);
      setTranslationLanguages([]);
      setActiveTrackId(result.activeTrackId);
      setCues(result.cues);
      onCuesLoaded?.(result.cues);
    } catch (reason) {
      if (lastVideoIdRef.current !== videoId) return;
      setError(
        reason instanceof TranscriptFetchError
          ? reason
          : new TranscriptFetchError('unknown', transcriptErrorMessage(reason)),
      );
    } finally {
      if (lastVideoIdRef.current === videoId) setLoading(false);
    }
  };

  // Load the selected track. Cleanup aborts the network request, not only the UI update.
  useEffect(() => {
    if (lastVideoIdRef.current !== videoId)
      browserResultVideoRef.current = null;
    if (browserResultVideoRef.current === videoId) return;
    let cancelled = false;
    const controller = new AbortController();
    if (lastVideoIdRef.current !== videoId) {
      lastVideoIdRef.current = videoId;
      setTracks([]);
      setTranslationLanguages([]);
      setActiveTrackId(null);
      setTrackSelection(null);
    }
    setLoading(true);
    setError(null);
    setCues([]);
    onCuesLoaded?.([]);
    const forceRefresh = forceRefreshNextRef.current;
    forceRefreshNextRef.current = false;

    fetchVideoTranscript(videoId, 'zh-Hans', {
      signal: controller.signal,
      trackId: requestedTrackId,
      translationLang: effectiveTranslationLang,
      forceRefresh,
    })
      .then((res) => {
        if (cancelled) return;
        setTracks(res.tracks);
        setTranslationLanguages(res.translationLanguages ?? []);
        setActiveTrackId(res.activeTrackId);
        setCues(res.cues);
        onCuesLoaded?.(res.cues);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (
          cancelled ||
          (err instanceof DOMException && err.name === 'AbortError')
        )
          return;
        const normalized =
          err instanceof TranscriptFetchError
            ? err
            : new TranscriptFetchError('unknown', transcriptErrorMessage(err));
        if (normalized.tracks) setTracks(normalized.tracks);
        if (normalized.translationLanguages)
          setTranslationLanguages(normalized.translationLanguages);
        if (normalized.activeTrackId !== undefined)
          setActiveTrackId(normalized.activeTrackId);
        setError(normalized);
        setCues([]);
        onCuesLoaded?.([]);
        setLoading(false);
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [
    videoId,
    retryCount,
    requestedTrackId,
    effectiveTranslationLang,
    onCuesLoaded,
  ]);

  const activeCue = useMemo(
    () => cues[findActiveCueIndex(cues, currentTime)] ?? null,
    [cues, currentTime],
  );

  // Auto-scroll to active cue smoothly
  useEffect(() => {
    if (
      !autoScroll ||
      !activeCue ||
      !listRef.current ||
      !activeElementRef.current
    )
      return;
    const container = listRef.current;
    const element = activeElementRef.current;

    const containerTop = container.scrollTop;
    const containerHeight = container.clientHeight;
    const containerBottom = containerTop + containerHeight;
    const elemTop = element.offsetTop;
    const elemBottom = elemTop + element.offsetHeight;

    if (elemTop < containerTop + 40 || elemBottom > containerBottom - 40) {
      container.scrollTo({
        top: elemTop - (containerHeight - element.offsetHeight) / 2,
        behavior: 'smooth',
      });
    }
  }, [activeCue, autoScroll]);

  // Filtered cues
  const filteredCues = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return cues;
    return cues.filter(
      (c) =>
        c.text.toLowerCase().includes(q) ||
        (c.translation && c.translation.toLowerCase().includes(q)),
    );
  }, [cues, search]);

  const handleImportFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (e) => {
      const content = e.target?.result as string;
      if (content) {
        const parsed = parseVttOrSrt(content);
        if (parsed.length > 0) {
          setCues(parsed);
          onCuesLoaded?.(parsed);
          setError(null);
          onShowNotice?.(`成功导入 ${parsed.length} 条本地字幕`);
        } else {
          onShowNotice?.(
            '无法解析此字幕文件，请确认是否为有效 .vtt 或 .srt 格式',
          );
        }
      }
    };
    reader.readAsText(file);
    event.target.value = '';
  };

  const activeTrack = useMemo(
    () =>
      tracks.find(
        (track) => track.id === (requestedTrackId ?? activeTrackId),
      ) ?? null,
    [tracks, requestedTrackId, activeTrackId],
  );

  const handleExportToKnowledge = useCallback(async () => {
    if (!onExportToKnowledge || exporting || filteredCues.length === 0) return;
    setExporting(true);
    setRefinementProgress(null);
    setCancelRequested(false);
    cancelRefinementRef.current = false;
    let savedResult: TranscriptKnowledgeExportResult | void = undefined;
    let refinementActivityReported = false;
    try {
      const trackLabel = activeTrack
        ? `${activeTrack.name} · ${activeTrack.languageCode}${activeTrack.isGenerated ? ' · 自动生成' : ''}`
        : undefined;
      const exportedAt = new Date();
      const payload = buildTranscriptKnowledgeExport({
        videoId,
        videoTitle,
        channelName,
        cues: filteredCues,
        viewMode,
        trackLabel,
        searchQuery: search,
        exportedAt,
      });
      const result = await onExportToKnowledge(payload);
      savedResult = result;
      onDocumentExported?.({
        ...(result?.id ? { id: result.id } : {}),
        title: result?.title ?? payload.title,
        category: result?.category ?? payload.category,
        markdown: payload.markdown,
        ...(result?.open ? { openKnowledge: result.open } : {}),
        ...(result?.updateMarkdown
          ? { updateMarkdown: result.updateMarkdown }
          : {}),
      });

      const model = provider?.model.trim() ?? '';
      const baseUrl = provider?.baseUrl.trim() ?? '';
      if (
        result?.updateMarkdown &&
        model &&
        baseUrl &&
        payload.stageCount > 0 &&
        !search.trim()
      ) {
        refinementActivityReported = true;
        onRefinementActivityChange?.(true);
        const saveProgress = result.updateMarkdown;
        const persistProgress = async (
          markdown: string,
          statusLabel?: string,
        ) => {
          await saveProgress(markdown, statusLabel);
          onDocumentMarkdownChange?.(markdown);
        };
        const hasTranslation = filteredCues.some((cue) =>
          Boolean(cue.translation?.trim()),
        );
        const renderMarkdown = (
          stages: TranscriptKnowledgeExportPayload['stages'],
          refinement: TranscriptRefinementStatus,
        ) =>
          renderTranscriptStagesMarkdown({
            videoId,
            videoTitle,
            channelName,
            trackLabel,
            searchQuery: search,
            viewMode,
            hasTranslation,
            exportedAt,
            stages,
            rawCueCount: payload.cueCount,
            refinement,
          });
        const totalStages = payload.stageCount;
        const initialProgress: TranscriptStageProgress = {
          phase: 'running',
          currentStageIndex: 0,
          completedStages: 0,
          totalStages,
          stageTimeRange: payload.stages[0]?.heading ?? '',
          refinedStages: 0,
          fallbackStages: 0,
        };
        setRefinementProgress(initialProgress);

        await persistProgress(
          renderMarkdown(payload.stages, {
            kind: 'in-progress',
            completedStages: 0,
            totalStages,
            model,
          }).markdown,
          `AI 精修准备中：0 / ${totalStages} 阶段`,
        );

        const outcome = await refineTranscriptStagesProgressively({
          provider: { baseUrl, model },
          videoTitle,
          channelName,
          viewMode,
          stages: payload.stages,
          isCancelled: () => cancelRefinementRef.current,
          onProgress: setRefinementProgress,
          onStageUpdated: async ({
            stages,
            completedStages,
            totalStages: updatedTotal,
          }) => {
            const rendered = renderMarkdown(stages, {
              kind: 'in-progress',
              completedStages,
              totalStages: updatedTotal,
              model,
            });
            await persistProgress(
              rendered.markdown,
              `AI 精修进行中：${completedStages} / ${updatedTotal} 阶段`,
            );
          },
        });

        const finalStageHeading =
          outcome.stages[outcome.stages.length - 1]?.heading ?? '';
        if (outcome.status === 'completed') {
          const finalStatus: TranscriptRefinementStatus = {
            kind: 'completed',
            refinedStages: outcome.refinedStages,
            totalStages: outcome.stages.length,
            fallbackStages: outcome.fallbackStages,
            model,
          };
          const rendered = renderMarkdown(outcome.stages, finalStatus);
          await persistProgress(
            rendered.markdown,
            `AI 精修完成：${outcome.refinedStages} 阶段已精修`,
          );
          setRefinementProgress({
            phase: 'completed',
            currentStageIndex: Math.max(0, outcome.stages.length - 1),
            completedStages: outcome.completedStages,
            totalStages: outcome.stages.length,
            stageTimeRange: finalStageHeading,
            refinedStages: outcome.refinedStages,
            fallbackStages: outcome.fallbackStages,
          });
          setCancelRequested(false);
          const finalSummary =
            payload.cueCount > rendered.paragraphCount
              ? `已整理 ${payload.cueCount} 条字幕为 ${rendered.paragraphCount} 段 AI 精修文稿`
              : `已导出 ${rendered.paragraphCount} 段 AI 精修文稿`;
          const fallbackSummary =
            outcome.fallbackStages > 0
              ? `，${outcome.fallbackStages} 个阶段保留智能分段`
              : '';
          onShowNotice?.(
            `${finalSummary}${fallbackSummary}，已存入知识库「${result.category} / ${result.title}」`,
            'info',
            { label: '知识库打开', onClick: result.open },
          );
        } else if (outcome.status === 'cancelled') {
          const finalStatus: TranscriptRefinementStatus = {
            kind: 'cancelled',
            completedStages: outcome.completedStages,
            totalStages: outcome.stages.length,
            model,
          };
          const rendered = renderMarkdown(outcome.stages, finalStatus);
          await persistProgress(
            rendered.markdown,
            `AI 精修已停止：${outcome.completedStages} / ${outcome.stages.length} 阶段已完成`,
          );
          setRefinementProgress({
            phase: 'cancelled',
            currentStageIndex: Math.max(0, outcome.completedStages - 1),
            completedStages: outcome.completedStages,
            totalStages: outcome.stages.length,
            stageTimeRange: finalStageHeading,
            refinedStages: outcome.refinedStages,
            fallbackStages: outcome.fallbackStages,
          });
          setCancelRequested(false);
          onShowNotice?.(
            `AI 精修已停止；已完成的 ${outcome.completedStages} 个阶段已实时写回知识库「${result.category} / ${result.title}」`,
            'info',
            { label: '知识库打开', onClick: result.open },
          );
        } else {
          if (outcome.completedStages > 0) {
            const finalStatus: TranscriptRefinementStatus = {
              kind: 'partial',
              completedStages: outcome.completedStages,
              totalStages: outcome.stages.length,
              refinedStages: outcome.refinedStages,
              fallbackStages: outcome.fallbackStages,
              model,
              ...(outcome.errorMessage ? { reason: outcome.errorMessage } : {}),
            };
            await persistProgress(
              renderMarkdown(outcome.stages, finalStatus).markdown,
              `AI 精修部分完成：${outcome.completedStages} / ${outcome.stages.length} 阶段`,
            );
          } else {
            const finalStatus: TranscriptRefinementStatus = {
              kind: 'failed',
              totalStages: outcome.stages.length,
              model,
              ...(outcome.errorMessage ? { reason: outcome.errorMessage } : {}),
            };
            await persistProgress(
              renderMarkdown(outcome.stages, finalStatus).markdown,
              'AI 精修未能开始，已保留智能整理文稿',
            );
          }
          setRefinementProgress({
            phase: 'fallback',
            currentStageIndex: Math.min(
              outcome.completedStages,
              Math.max(0, outcome.stages.length - 1),
            ),
            completedStages: outcome.completedStages,
            totalStages: outcome.stages.length,
            stageTimeRange: finalStageHeading,
            refinedStages: outcome.refinedStages,
            fallbackStages: outcome.fallbackStages,
            errorMessage: outcome.errorMessage,
          });
          setCancelRequested(false);
          const message =
            outcome.completedStages > 0
              ? `AI 精修中断，已完成阶段已写回，其余内容保留智能分段：${outcome.errorMessage ?? '服务调用失败'}`
              : `AI 精修未能开始，已保留智能整理文稿：${outcome.errorMessage ?? '服务调用失败'}`;
          onShowNotice?.(message, 'error', {
            label: '知识库打开',
            onClick: result.open,
          });
        }
        return;
      }

      const summaryText =
        payload.cueCount > payload.paragraphCount
          ? `已整理 ${payload.cueCount} 条字幕为 ${payload.paragraphCount} 段带时间戳文稿`
          : `已导出 ${payload.paragraphCount} 段带时间戳文稿`;
      const skippedReason = search.trim()
        ? '搜索结果摘录不进行 AI 分阶段精修'
        : !model || !baseUrl
          ? '当前未配置可用模型，保留智能整理结果'
          : !result?.updateMarkdown
            ? '当前导出入口不支持阶段写回，保留智能整理结果'
            : payload.stageCount === 0
              ? '没有可精修的文稿阶段'
              : '';
      const action = result
        ? { label: '知识库打开', onClick: result.open }
        : undefined;
      if (result) {
        onShowNotice?.(
          `${summaryText}${skippedReason ? `；${skippedReason}` : ''}，已存入知识库「${result.category} / ${result.title}」`,
          'info',
          action,
        );
      } else {
        onShowNotice?.(
          `${summaryText}至知识库${skippedReason ? `；${skippedReason}` : ''}`,
        );
      }
    } catch (reason) {
      setCancelRequested(false);
      setRefinementProgress((current) =>
        current
          ? {
              ...current,
              phase: 'fallback',
              errorMessage: transcriptErrorMessage(reason),
            }
          : current,
      );
      onShowNotice?.(
        transcriptErrorMessage(reason),
        'error',
        savedResult
          ? { label: '知识库打开', onClick: savedResult.open }
          : undefined,
      );
    } finally {
      if (refinementActivityReported) onRefinementActivityChange?.(false);
      setExporting(false);
    }
  }, [
    onExportToKnowledge,
    onDocumentExported,
    onDocumentMarkdownChange,
    onRefinementActivityChange,
    exporting,
    filteredCues,
    activeTrack,
    videoId,
    videoTitle,
    channelName,
    viewMode,
    search,
    provider,
    onShowNotice,
  ]);

  const requestRefinementCancel = useCallback(() => {
    cancelRefinementRef.current = true;
    setCancelRequested(true);
  }, []);

  return (
    <div
      className="player-transcript-panel"
      aria-label={
        videoTitle ? `《${videoTitle}》视频台词与字幕` : '视频台词与字幕'
      }
    >
      {/* 台词内容列表 */}
      <div ref={listRef} className="player-transcript-list">
        {loading && (
          <div className="player-transcript-state">
            <span className="player-transcript-spinner" aria-hidden="true" />
            <p>正在获取字幕与双语台词…</p>
          </div>
        )}

        {!loading && error && cues.length === 0 && (
          <div className="player-transcript-state is-error">
            <span className="player-transcript-error-badge">
              ⚠️ {transcriptErrorTitle(error.code)}
            </span>
            <p className="player-transcript-error-msg">{error.message}</p>
            {(error.stage || error.status || error.traceId) && (
              <p className="player-transcript-error-detail">
                {error.stage &&
                  `环节：${
                    (
                      {
                        watch: '视频页面',
                        player: '字幕轨道发现',
                        catalog: '轨道选择',
                        caption: '字幕正文',
                        parse: '字幕解析',
                        network: '网络请求',
                        ipc: '桌面服务',
                        native: '受信播放器',
                        embed: '内嵌播放器',
                        ytdlp: '本地提取器',
                        browser: '浏览器会话',
                      } as Record<string, string>
                    )[error.stage] ?? error.stage
                  }`}
                {error.status ? ` · HTTP ${error.status}` : ''}
                {error.traceId
                  ? ` · 诊断编号 ${error.traceId.slice(0, 8)}`
                  : ''}
              </p>
            )}
            <div className="player-transcript-state-actions">
              <button
                type="button"
                className="player-btn is-primary"
                onClick={handleRetry}
              >
                🔄 重新检测字幕
              </button>
              <button
                type="button"
                className="player-btn"
                onClick={() => fileInputRef.current?.click()}
              >
                导入本地字幕 (.vtt / .srt)
              </button>
            </div>
            {(error.code === 'requestBlocked' ||
              error.code === 'ageRestricted' ||
              error.code === 'poTokenRequired' ||
              (error.code === 'http' &&
                [400, 401, 403].includes(error.status ?? 0))) && (
              <div className="player-transcript-state-actions">
                <select
                  aria-label="用于读取字幕的浏览器会话"
                  value={browser}
                  onChange={(event) =>
                    setBrowser(
                      event.target.value as 'firefox' | 'edge' | 'chrome',
                    )
                  }
                >
                  <option value="firefox">Firefox</option>
                  <option value="edge">Edge</option>
                  <option value="chrome">Chrome</option>
                </select>
                <button
                  type="button"
                  className="player-btn"
                  onClick={handleBrowserRetry}
                >
                  使用浏览器会话重试
                </button>
                <span>点击后仅在本机读取所选会话；Seamind 不保存 Cookie。</span>
              </div>
            )}
          </div>
        )}

        {!loading && !error && cues.length === 0 && (
          <div className="player-transcript-state">
            <p>此视频未提供官方台词字幕</p>
            <div className="player-transcript-state-actions">
              <button
                type="button"
                className="player-btn"
                onClick={handleRetry}
                title="重新请求网络检测字幕"
              >
                🔄 刷新检测
              </button>
              <button
                type="button"
                className="player-btn is-primary"
                onClick={() => fileInputRef.current?.click()}
              >
                导入字幕 (.vtt / .srt)
              </button>
            </div>
          </div>
        )}

        {!loading &&
          filteredCues.map((cue) => {
            const isActive = activeCue?.id === cue.id;
            const isLooping = loopingCueId === cue.id;

            return (
              <div
                key={cue.id}
                ref={isActive ? activeElementRef : null}
                className={`player-transcript-cue${isActive ? ' is-active' : ''}${
                  isLooping ? ' is-looping' : ''
                }`}
                onClick={() => onSeek(cue.start)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') onSeek(cue.start);
                }}
              >
                <div className="player-transcript-cue-head">
                  <span className="player-transcript-cue-time">
                    {formatCueTime(cue.start)}
                  </span>
                </div>

                <div className="player-transcript-cue-text">
                  {viewMode !== 'translation' && (
                    <p className="cue-original">{cue.text}</p>
                  )}
                  {viewMode !== 'original' && cue.translation && (
                    <p className="cue-translation">{cue.translation}</p>
                  )}
                </div>
              </div>
            );
          })}
      </div>
      <div
        className={`player-transcript-dock${toolbarCollapsed ? ' is-collapsed' : ''}`}
      >
        <button
          type="button"
          className="player-transcript-dock-toggle"
          aria-expanded={!toolbarCollapsed}
          aria-controls="player-transcript-controls"
          aria-label={toolbarCollapsed ? '展开字幕设置' : '收起字幕设置'}
          title={toolbarCollapsed ? '展开字幕设置' : '收起字幕设置'}
          onClick={() => setToolbarCollapsed((collapsed) => !collapsed)}
        >
          <span>字幕设置</span>
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path
              d="m4 6 4 4 4-4"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
        <div
          id="player-transcript-controls"
          className="player-transcript-toolbar"
          hidden={toolbarCollapsed}
        >
          <div className="player-transcript-search">
            <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
              <circle
                cx="7"
                cy="7"
                r="4.5"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
              />
              <path
                d="M10.5 10.5L14 14"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
              />
            </svg>
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索台词或中英文关键词…"
              aria-label="搜索台词"
            />
            {search && (
              <button
                type="button"
                className="player-transcript-search-clear"
                onClick={() => setSearch('')}
                title="清除搜索"
              >
                ×
              </button>
            )}
          </div>

          {tracks.length > 0 &&
            !activeTrackId?.startsWith('browser:') &&
            !activeTrackId?.startsWith('ytdlp:') && (
              <label className="player-transcript-track-picker">
                <span>字幕</span>
                <select
                  aria-label="字幕轨道"
                  value={requestedTrackId ?? ''}
                  disabled={loading}
                  onChange={(event) => {
                    const trackId = event.target.value;
                    setTrackSelection(trackId ? { videoId, trackId } : null);
                  }}
                >
                  <option value="">
                    {`自动选择 · ${tracks.find((track) => track.id === activeTrackId)?.name ?? '首选语言'}`}
                  </option>
                  {tracks.map((track) => (
                    <option key={track.id} value={track.id}>
                      {`${track.name} · ${track.languageCode}${track.isGenerated ? ' · 自动生成' : ' · 人工字幕'}`}
                    </option>
                  ))}
                </select>
              </label>
            )}

          {translationTrack?.isTranslatable &&
            translationLanguages.length > 0 && (
              <label className="player-transcript-track-picker">
                <span>译文</span>
                <select
                  aria-label="字幕翻译语言"
                  value={effectiveTranslationLang}
                  disabled={loading}
                  onChange={(event) => setTranslationLang(event.target.value)}
                >
                  {translationLanguages.map((language) => (
                    <option
                      key={language.languageCode}
                      value={language.languageCode}
                    >
                      {language.name}
                    </option>
                  ))}
                </select>
              </label>
            )}

          <div className="player-transcript-modes">
            <button
              type="button"
              className={`player-transcript-btn${viewMode === 'bilingual' ? ' is-active' : ''}`}
              onClick={() => setViewMode('bilingual')}
              title="双语对照模式"
            >
              双语
            </button>
            <button
              type="button"
              className={`player-transcript-btn${viewMode === 'original' ? ' is-active' : ''}`}
              onClick={() => setViewMode('original')}
              title="仅显示原文"
            >
              原文
            </button>
            {cues.some((c) => Boolean(c.translation)) && (
              <button
                type="button"
                className={`player-transcript-btn${viewMode === 'translation' ? ' is-active' : ''}`}
                onClick={() => setViewMode('translation')}
                title="仅显示译文"
              >
                译文
              </button>
            )}
          </div>

          <div className="player-transcript-actions-bar">
            {/* 单句循环切换 */}
            <button
              type="button"
              className={`player-transcript-tool-icon${loopingCueId ? ' is-active' : ''}`}
              onClick={() => onToggleLoopCue?.(loopingCueId ? null : activeCue)}
              title={
                loopingCueId
                  ? '正在单句循环 (快捷键 R 关闭)'
                  : '单句 A-B 循环 (快捷键 R)'
              }
            >
              <svg
                viewBox="0 0 16 16"
                width="13"
                height="13"
                aria-hidden="true"
              >
                <path
                  d="M13 5H3.5a2.5 2.5 0 0 0 0 5H4M10 2l3 3-3 3M3 11h9.5a2.5 2.5 0 0 0 0-5H12M6 14l-3-3 3-3"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              <span>{loopingCueId ? '循环中' : '循环'}</span>
            </button>

            {/* 跟读暂停模式 */}
            <button
              type="button"
              className={`player-transcript-tool-icon${shadowMode ? ' is-active' : ''}`}
              onClick={() => onToggleShadowMode?.(!shadowMode)}
              title={
                shadowMode
                  ? '影子跟读模式已开启 (每句结束自动暂停)'
                  : '开启影子跟读模式'
              }
            >
              <svg
                viewBox="0 0 16 16"
                width="13"
                height="13"
                aria-hidden="true"
              >
                <circle
                  cx="8"
                  cy="8"
                  r="6"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                />
                <rect
                  x="6"
                  y="5.5"
                  width="1.5"
                  height="5"
                  rx="0.5"
                  fill="currentColor"
                />
                <rect
                  x="8.5"
                  y="5.5"
                  width="1.5"
                  height="5"
                  rx="0.5"
                  fill="currentColor"
                />
              </svg>
              <span>{shadowMode ? '跟读中' : '跟读'}</span>
            </button>

            {/* 自动滚动锁定 */}
            <button
              type="button"
              className={`player-transcript-tool-icon${autoScroll ? ' is-active' : ''}`}
              onClick={() => setAutoScroll((prev) => !prev)}
              title={
                autoScroll ? '跟随播放自动滚动已开启' : '点击开启跟随自动滚动'
              }
            >
              <svg
                viewBox="0 0 16 16"
                width="13"
                height="13"
                aria-hidden="true"
              >
                <path
                  d="M8 2v12M4 10l4 4 4-4"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              <span>{autoScroll ? '跟随' : '锁定'}</span>
            </button>

            {/* 导入外部字幕 */}
            <button
              type="button"
              className="player-transcript-tool-icon"
              onClick={() => fileInputRef.current?.click()}
              title="导入本地 .vtt 或 .srt 字幕文件"
            >
              <svg
                viewBox="0 0 16 16"
                width="13"
                height="13"
                aria-hidden="true"
              >
                <path
                  d="M3 13h10M8 3v7M5 7l3 3 3-3"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              <span>导入</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".vtt,.srt"
              style={{ display: 'none' }}
              onChange={handleImportFile}
            />

            {/* 一键导出至知识库文档 */}
            {onExportToKnowledge && (
              <button
                type="button"
                className="player-transcript-tool-icon is-export"
                disabled={loading || exporting || filteredCues.length === 0}
                onClick={() => void handleExportToKnowledge()}
                title={
                  filteredCues.length === 0
                    ? '暂无可导出的字幕'
                    : search.trim()
                      ? `导出当前筛选的 ${filteredCues.length} 条带时间戳字幕到知识库`
                      : `一键导出全部 ${cues.length} 条带时间戳字幕到知识库文档`
                }
              >
                <svg
                  viewBox="0 0 16 16"
                  width="13"
                  height="13"
                  aria-hidden="true"
                >
                  <path
                    d="M4 2.5h5.5L13 6v7.5H4V2.5Z"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinejoin="round"
                  />
                  <path
                    d="M9.2 2.5V6H13M6.5 9.5h4M8.5 7.8l1.8 1.7-1.8 1.7"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
                <span>
                  {exporting
                    ? refinementProgress?.phase === 'running'
                      ? 'AI 精修中…'
                      : '导出中…'
                    : '导出'}
                </span>
              </button>
            )}
          </div>
        </div>
        {refinementProgress && (
          <div
            className={`player-transcript-refinement is-${refinementProgress.phase}`}
            role="status"
            aria-live="polite"
          >
            <span className="player-transcript-refinement-label">
              {refinementProgress.phase === 'running'
                ? `${cancelRequested ? '当前阶段完成后停止' : 'AI 分阶段精修'} · ${refinementProgress.completedStages} / ${refinementProgress.totalStages}${refinementProgress.stageTimeRange ? ` · ${refinementProgress.stageTimeRange}` : ''}`
                : refinementProgress.phase === 'completed'
                  ? `AI 精修完成 · ${refinementProgress.refinedStages} 个阶段${refinementProgress.fallbackStages > 0 ? ` · ${refinementProgress.fallbackStages} 个阶段保留智能分段` : ''}`
                  : refinementProgress.phase === 'cancelled'
                    ? `AI 精修已停止 · ${refinementProgress.completedStages} / ${refinementProgress.totalStages} 阶段已写回`
                    : `AI 精修中断 · ${refinementProgress.completedStages} / ${refinementProgress.totalStages} 阶段${refinementProgress.errorMessage ? ` · ${refinementProgress.errorMessage}` : ''}`}
            </span>
            {refinementProgress.phase === 'running' ? (
              <button
                type="button"
                className="player-transcript-refinement-action"
                onClick={requestRefinementCancel}
                disabled={cancelRequested}
              >
                {cancelRequested ? '停止中…' : '停止'}
              </button>
            ) : (
              <button
                type="button"
                className="player-transcript-refinement-action"
                onClick={() => setRefinementProgress(null)}
                aria-label="关闭精修状态"
              >
                ×
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
