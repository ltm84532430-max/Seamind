import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react';
import {
  TERMINAL_API_PRESETS,
  TERMINAL_ENGINE_SPECS,
  type TerminalAutocompleteCandidate,
  type TerminalAutocompleteMatch,
} from '../terminal-agent-protocol';
import type { CliEngineStatus, CliModelsCatalog } from '../terminal-api';
import type { TerminalAgentEngineMode } from '../terminal-types';
import {
  AlertTriangleIcon,
  ArrowUpIcon,
  BookIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CloseIcon,
  DatabaseIcon,
  FileTextIcon,
  MoreHorizontalIcon,
  PlusIcon,
  RefreshIcon,
  SlidersIcon,
  StopSquareIcon,
  TerminalIcon,
} from './AgentIcons';
import type {
  ActiveModelDisplay,
  CliEngineId,
  ContextSourceAvailability,
  LocalEngineConfig,
  ModelFamilyGroup,
} from './agent-workbench-types';
import {
  extractContextTagsFromInput,
  matchModelOption,
} from './agent-workbench-utils';
import {
  ASCII_SCENE_OPTIONS,
  type AsciiScenePreset,
} from './seamind-ascii-scene';
import { isWorld } from './scenes/core/registry';
import { readCustomDitherFileAsDataUrl } from './seamind-dither-assets';
import type { DitherSceneConfig } from './seamind-dither-engine';

export interface AgentComposerProps {
  inputRef: RefObject<HTMLTextAreaElement | null>;
  inputText: string;
  isBusy: boolean;
  canCancelActive?: boolean;
  canShowFlyout: boolean;
  compact?: boolean;
  engineConfig: LocalEngineConfig;
  defaultBaseUrl: string;
  defaultModel: string;
  activeCliEngine: CliEngineId | null;
  activeCliCatalog?: CliModelsCatalog;
  cliFamilyGroups: ModelFamilyGroup[];
  activeEffectiveModelId: string;
  activeModelDisplay: ActiveModelDisplay;
  engineShortBadge: string;
  cliEngines: CliEngineStatus[];
  cliModelsLoading: boolean;
  modelPopoverOpen: boolean;
  autocomplete: TerminalAutocompleteMatch | null;
  selectedAutoIdx: number;
  sentHistory: string[];
  historyCursor: number;
  contextSources: ContextSourceAvailability[];
  onInputChange: (value: string, caret: number) => void;
  onCaretChange: (caret: number) => void;
  onSelectAutoIdx: (updater: (prev: number) => number) => void;
  onApplyCompletion: (candidate: TerminalAutocompleteCandidate) => void;
  onHistoryNavigate: (nextCursor: number, nextValue: string) => void;
  onAttachToken: (token: string) => void;
  onRemoveContextTag: (token: string) => void;
  onSubmit: () => void;
  onCancel: () => void;
  onToggleModelPopover: (open: boolean) => void;
  onRefreshCliModels: (engine: CliEngineId) => void;
  onSelectCliModel: (engine: CliEngineId, modelId: string) => void;
  onSelectApiPreset: (presetId: string, baseUrl: string, model: string) => void;
  onSelectEngineMode: (mode: TerminalAgentEngineMode) => void;
  onOpenModelModal: () => void;
  onCloseModelModalIfOpen: () => boolean;
  onInsertPrompt?: (text: string) => void;
  onRunCommand?: (command: string) => void;
  onOpenCommandPalette?: () => void;
  asciiScenePreset?: AsciiScenePreset;
  onSelectAsciiScenePreset?: (preset: AsciiScenePreset) => void;
  ditherConfig?: DitherSceneConfig;
  onUpdateDitherConfig?: (patch: Partial<DitherSceneConfig>) => void;
}

export const AGENT_QUICK_COMMANDS: ReadonlyArray<{
  id: string;
  command: string;
  label: string;
  template: string;
}> = [
  {
    id: 'book',
    command: '/book',
    label: '伴读当前章节推导',
    template: '/book #chapter 提炼核心概念与关键推导步骤',
  },
  {
    id: 'data',
    command: '/data',
    label: '分析已挂载数据与实验本',
    template: '/data #data #lab 概览当前数据字段并给出分析方案',
  },
  {
    id: 'code',
    command: '/code',
    label: '编写并验证实验代码',
    template: '/code python ',
  },
  {
    id: 'exec',
    command: '/exec',
    label: '诊断终端报错',
    template: '/exec #last-error 分析报错原因并给出修复命令',
  },
];

const CONTEXT_GROUP_ORDER: ReadonlyArray<{
  id: 'lab' | 'reading' | 'knowledge' | 'terminal';
  label: string;
  tokens: string[];
}> = [
  { id: 'lab', label: '数据与实验', tokens: ['#data', '#lab', '#env'] },
  { id: 'reading', label: '书库与阅读', tokens: ['#chapter', '#book'] },
  { id: 'knowledge', label: '知识库与导图', tokens: ['#doc', '#kb', '#map'] },
  {
    id: 'terminal',
    label: '分屏终端与报错',
    tokens: ['#last-error', '#pane:2', '#pane:1'],
  },
];

function groupIcon(id: 'lab' | 'reading' | 'knowledge' | 'terminal') {
  if (id === 'lab') return <DatabaseIcon size={13} />;
  if (id === 'reading') return <BookIcon size={13} />;
  if (id === 'knowledge') return <FileTextIcon size={13} />;
  return <TerminalIcon size={13} />;
}

interface PopoverLayout {
  direction: 'up' | 'down';
  maxHeight: number;
}

function computePopoverLayout(
  anchorEl: HTMLElement | null,
  desiredHeight: number,
): PopoverLayout {
  if (!anchorEl) return { direction: 'up', maxHeight: desiredHeight };
  const rect = anchorEl.getBoundingClientRect();
  const stage = anchorEl.closest<HTMLElement>('.ag-stream-column');
  const stageRect = stage?.getBoundingClientRect();
  const safeTop = (stageRect ? stageRect.top : 0) + 10;
  const safeBottom = (stageRect ? stageRect.bottom : window.innerHeight) - 10;
  const spaceAbove = Math.max(140, rect.top - safeTop - 10);
  const spaceBelow = Math.max(140, safeBottom - rect.bottom - 10);

  if (spaceAbove >= desiredHeight || spaceAbove >= spaceBelow) {
    return {
      direction: 'up',
      maxHeight: Math.floor(spaceAbove),
    };
  }
  return {
    direction: 'down',
    maxHeight: Math.floor(spaceBelow),
  };
}

export const AgentComposer = memo(function AgentComposer({
  inputRef,
  inputText,
  isBusy,
  canCancelActive = true,
  canShowFlyout,
  compact = false,
  engineConfig,
  defaultBaseUrl,
  defaultModel,
  activeCliEngine,
  activeCliCatalog,
  cliFamilyGroups,
  activeEffectiveModelId,
  activeModelDisplay,
  engineShortBadge,
  cliEngines,
  cliModelsLoading,
  modelPopoverOpen,
  autocomplete,
  selectedAutoIdx,
  sentHistory,
  historyCursor,
  contextSources,
  onInputChange,
  onCaretChange,
  onSelectAutoIdx,
  onApplyCompletion,
  onHistoryNavigate,
  onAttachToken,
  onRemoveContextTag,
  onSubmit,
  onCancel,
  onToggleModelPopover,
  onRefreshCliModels,
  onSelectCliModel,
  onSelectApiPreset,
  onSelectEngineMode,
  onOpenModelModal,
  onCloseModelModalIfOpen,
  onInsertPrompt,
  onRunCommand,
  onOpenCommandPalette,
  asciiScenePreset,
  onSelectAsciiScenePreset,
  ditherConfig,
  onUpdateDitherConfig,
}: AgentComposerProps) {
  const ditherFileInputRef = useRef<HTMLInputElement>(null);
  const modelPopoverRef = useRef<HTMLDivElement>(null);
  const contextPickerRef = useRef<HTMLDivElement>(null);
  const moreMenuRef = useRef<HTMLDivElement>(null);
  const composingRef = useRef(false);
  const [hoveredFamily, setHoveredFamily] = useState<string | null>(null);
  const [hoveredFooterPanel, setHoveredFooterPanel] = useState(false);
  const [contextPickerOpen, setContextPickerOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [moreMenuLayout, setMoreMenuLayout] = useState<PopoverLayout>({
    direction: 'up',
    maxHeight: 340,
  });
  const [contextPickerLayout, setContextPickerLayout] = useState<PopoverLayout>(
    {
      direction: 'up',
      maxHeight: 320,
    },
  );
  const [modelPopoverLayout, setModelPopoverLayout] = useState<PopoverLayout>({
    direction: 'up',
    maxHeight: 340,
  });

  const mountedTags = useMemo(
    () => extractContextTagsFromInput(inputText),
    [inputText],
  );
  const mountedSet = useMemo(
    () => new Set(mountedTags.map((t) => t.toLowerCase())),
    [mountedTags],
  );

  const alertSources = useMemo(
    () => contextSources.filter((s) => s.alert),
    [contextSources],
  );

  const quickContextSources = useMemo(
    () => contextSources.filter((s) => !s.alert),
    [contextSources],
  );

  const groupedContextSources = useMemo(() => {
    const byToken = new Map(
      contextSources.map((src) => [src.token.toLowerCase(), src]),
    );
    return CONTEXT_GROUP_ORDER.map((group) => ({
      ...group,
      items: group.tokens
        .map((tk) => byToken.get(tk.toLowerCase()))
        .filter((item): item is ContextSourceAvailability => Boolean(item)),
    })).filter((g) => g.items.length > 0);
  }, [contextSources]);

  useEffect(() => {
    if (!modelPopoverOpen) {
      setHoveredFamily(null);
      setHoveredFooterPanel(false);
      return;
    }
    const handlePointerDown = (event: MouseEvent) => {
      if (
        modelPopoverRef.current &&
        !modelPopoverRef.current.contains(event.target as Node)
      ) {
        onToggleModelPopover(false);
      }
    };
    const handleEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onToggleModelPopover(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [modelPopoverOpen, onToggleModelPopover]);

  useEffect(() => {
    if (!contextPickerOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (
        contextPickerRef.current &&
        !contextPickerRef.current.contains(event.target as Node)
      ) {
        setContextPickerOpen(false);
      }
    };
    const handleEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setContextPickerOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [contextPickerOpen]);

  useEffect(() => {
    if (!moreMenuOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (
        moreMenuRef.current &&
        !moreMenuRef.current.contains(event.target as Node)
      ) {
        setMoreMenuOpen(false);
      }
    };
    const handleEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMoreMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [moreMenuOpen]);

  useLayoutEffect(() => {
    if (!moreMenuOpen) return;
    const sync = () =>
      setMoreMenuLayout(computePopoverLayout(moreMenuRef.current, 290));
    sync();
    window.addEventListener('resize', sync);
    return () => window.removeEventListener('resize', sync);
  }, [moreMenuOpen]);

  useLayoutEffect(() => {
    if (!contextPickerOpen) return;
    const sync = () =>
      setContextPickerLayout(
        computePopoverLayout(contextPickerRef.current, 300),
      );
    sync();
    window.addEventListener('resize', sync);
    return () => window.removeEventListener('resize', sync);
  }, [contextPickerOpen]);

  useLayoutEffect(() => {
    if (!modelPopoverOpen) return;
    const sync = () =>
      setModelPopoverLayout(computePopoverLayout(modelPopoverRef.current, 320));
    sync();
    window.addEventListener('resize', sync);
    return () => window.removeEventListener('resize', sync);
  }, [modelPopoverOpen]);

  const textareaRows = Math.min(
    6,
    Math.max(compact ? 1 : 2, inputText.split('\n').length),
  );

  const resizeRef = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    const input = inputRef.current;
    if (!compact || !input) return;
    const resize = () => {
      if (!input.clientWidth) return;
      const styles = getComputedStyle(input);
      const min = Number.parseFloat(styles.minHeight) || 22;
      const max = Number.parseFloat(styles.maxHeight) || 112;
      input.style.height = '0px';
      const height = input.scrollHeight;
      input.style.height = `${Math.min(max, Math.max(min, height))}px`;
      input.style.overflowY = height > max ? 'auto' : 'hidden';
    };
    resizeRef.current = resize;
    let width = input.clientWidth;
    const observer = new ResizeObserver(() => {
      const nextWidth = input.clientWidth;
      if (nextWidth !== width) {
        width = nextWidth;
        resize();
      }
    });
    observer.observe(input);
    return () => {
      resizeRef.current = null;
      observer.disconnect();
      input.style.removeProperty('height');
      input.style.removeProperty('overflow-y');
    };
  }, [compact, inputRef]);
  useLayoutEffect(() => {
    resizeRef.current?.();
  }, [compact, inputText, inputRef]);

  const handleInsertHashTrigger = () => {
    setContextPickerOpen(false);
    setMoreMenuOpen(false);
    const spacer = inputText && !/\s$/.test(inputText) ? ' ' : '';
    const next = `${inputText}${spacer}#`;
    onInputChange(next, next.length);
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(next.length, next.length);
      }
    });
  };

  const handleInsertSlashTemplate = (template: string) => {
    setMoreMenuOpen(false);
    if (onInsertPrompt) {
      onInsertPrompt(template);
      return;
    }
    onInputChange(template, template.length);
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(template.length, template.length);
      }
    });
  };

  return (
    <div
      className="ag-composer-region"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        if (contextPickerOpen || modelPopoverOpen || moreMenuOpen) {
          event.preventDefault();
          event.stopPropagation();
          setContextPickerOpen(false);
          setMoreMenuOpen(false);
          onToggleModelPopover(false);
        }
      }}
    >
      {/* Floating / and # Autocomplete Menu */}
      {autocomplete && autocomplete.candidates.length > 0 && (
        <div
          className="ag-autocomplete"
          role="listbox"
          aria-label={
            autocomplete.kind === 'slash' ? '/ 命令补全' : '# 资源引用补全'
          }
        >
          <div className="ag-autocomplete-head">
            <span>
              {autocomplete.kind === 'slash'
                ? '斜杠命令 (/)'
                : '工作区上下文引用 (#)'}
            </span>
            <span>↑/↓ 选择 · Tab/Enter 确认 · Esc 关闭</span>
          </div>
          <div className="ag-autocomplete-list">
            {autocomplete.candidates.map((cand, idx) => (
              <button
                key={cand.key}
                type="button"
                role="option"
                aria-selected={idx === selectedAutoIdx}
                className={`ag-autocomplete-item${idx === selectedAutoIdx ? ' is-selected' : ''}`}
                onMouseEnter={() => onSelectAutoIdx(() => idx)}
                onMouseDown={(e) => {
                  e.preventDefault();
                  onApplyCompletion(cand);
                }}
              >
                <span className="ag-autocomplete-badge">{cand.badge}</span>
                <strong className="ag-autocomplete-title">{cand.title}</strong>
                <span className="ag-autocomplete-sub">{cand.subtitle}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Unified Enterprise Codex-Style Composer Card */}
      <div className="ag-composer-shell">
        {/* Removable Mounted Context Tags & Urgent Error Alert (only shown when active) */}
        {(mountedTags.length > 0 || alertSources.length > 0) && (
          <div className="ag-mounted-strip" aria-label="已挂载上下文标签">
            {mountedTags.map((tag) => (
              <span key={tag} className="ag-mounted-tag">
                <span className="ag-mounted-tag-text">{tag}</span>
                <button
                  type="button"
                  className="ag-mounted-tag-remove"
                  onClick={() => onRemoveContextTag(tag)}
                  aria-label={`移除上下文 ${tag}`}
                  title={`移除 ${tag}`}
                >
                  <CloseIcon size={11} />
                </button>
              </span>
            ))}
            {alertSources
              .filter((s) => !mountedSet.has(s.token.toLowerCase()))
              .map((source) => (
                <button
                  key={source.token}
                  type="button"
                  className="ag-context-pill is-alert"
                  onClick={() => onAttachToken(source.token)}
                  title={source.hint}
                >
                  <AlertTriangleIcon size={12} />
                  <span className="ag-context-pill-token">{source.token}</span>
                  <span>{source.label}</span>
                </button>
              ))}
          </div>
        )}

        <div className="ag-composer-input-row">
          {compact && (
            <span className="ag-composer-prompt" aria-hidden="true">
              &gt;
            </span>
          )}
          <textarea
            ref={inputRef}
            className="ag-composer-textarea"
            rows={textareaRows}
            value={inputText}
            aria-label="输入研究指令或问题"
            onCompositionStart={() => {
              composingRef.current = true;
            }}
            onCompositionEnd={(e) => {
              composingRef.current = false;
              onCaretChange(
                e.currentTarget.selectionStart ?? e.currentTarget.value.length,
              );
            }}
            onChange={(e) => {
              onInputChange(
                e.target.value,
                e.target.selectionStart ?? e.target.value.length,
              );
            }}
            onClick={(e) => {
              onCaretChange(e.currentTarget.selectionStart ?? inputText.length);
            }}
            onKeyUp={(e) => {
              onCaretChange(e.currentTarget.selectionStart ?? inputText.length);
            }}
            onKeyDown={(e) => {
              // Strictly protect Chinese/CJK IME composition Enter & arrow keys
              if (
                composingRef.current ||
                e.nativeEvent.isComposing ||
                e.keyCode === 229
              ) {
                return;
              }

              if (autocomplete && autocomplete.candidates.length > 0) {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  onSelectAutoIdx(
                    (i) => (i + 1) % autocomplete.candidates.length,
                  );
                  return;
                }
                if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  onSelectAutoIdx(
                    (i) =>
                      (i - 1 + autocomplete.candidates.length) %
                      autocomplete.candidates.length,
                  );
                  return;
                }
                if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
                  e.preventDefault();
                  const chosen = autocomplete.candidates[selectedAutoIdx];
                  if (chosen) onApplyCompletion(chosen);
                  return;
                }
                if (e.key === 'Escape') {
                  e.preventDefault();
                  onCaretChange(-1);
                  return;
                }
              } else {
                if (
                  e.key === 'ArrowUp' &&
                  !inputText.includes('\n') &&
                  sentHistory.length > 0
                ) {
                  const nextCursor = Math.min(
                    sentHistory.length - 1,
                    historyCursor + 1,
                  );
                  if (nextCursor !== historyCursor) {
                    e.preventDefault();
                    onHistoryNavigate(nextCursor, sentHistory[nextCursor]);
                  }
                  return;
                }
                if (e.key === 'ArrowDown' && historyCursor >= 0) {
                  e.preventDefault();
                  const nextCursor = historyCursor - 1;
                  const nextVal =
                    nextCursor >= 0 ? sentHistory[nextCursor] : '';
                  onHistoryNavigate(nextCursor, nextVal);
                  return;
                }
              }

              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                onSubmit();
              } else if (e.key === 'Escape') {
                if (contextPickerOpen || moreMenuOpen) {
                  e.preventDefault();
                  setContextPickerOpen(false);
                  setMoreMenuOpen(false);
                } else if (onCloseModelModalIfOpen()) {
                  e.preventDefault();
                }
              }
            }}
            placeholder={
              compact
                ? '输入研究指令…'
                : '向 Seamind Agent 提问，输入 / 调度指令或 # 挂载上下文…'
            }
            title="Enter 发送，Shift+Enter 换行"
          />
        </div>

        <div className="ag-composer-toolbar">
          <div className="ag-composer-toolbar-left">
            {/* Grouped ContextPicker Popover */}
            <div className="ag-picker-anchor" ref={contextPickerRef}>
              <button
                type="button"
                className={`ag-composer-icon-btn${contextPickerOpen ? ' is-open' : ''}`}
                title="选择并挂载上下文资源"
                aria-label="打开上下文挂载选择器"
                aria-haspopup="menu"
                aria-expanded={contextPickerOpen}
                onClick={() => {
                  onToggleModelPopover(false);
                  setMoreMenuOpen(false);
                  setContextPickerOpen((open) => !open);
                }}
              >
                {compact ? (
                  <span aria-hidden="true">[+]</span>
                ) : (
                  <PlusIcon size={14} />
                )}
              </button>

              {contextPickerOpen && (
                <div
                  className={`ag-context-picker${contextPickerLayout.direction === 'down' ? ' is-drop-down' : ''}`}
                  style={{ maxHeight: `${contextPickerLayout.maxHeight}px` }}
                  role="menu"
                  aria-label="挂载上下文资源"
                >
                  <div className="ag-context-picker-head">
                    <span>挂载上下文资源</span>
                    <button
                      type="button"
                      className="ag-insp-link"
                      onClick={handleInsertHashTrigger}
                    >
                      输入 # 搜索…
                    </button>
                  </div>
                  <div className="ag-context-picker-body">
                    {groupedContextSources.map((group) => (
                      <div key={group.id} className="ag-context-picker-group">
                        <div className="ag-context-picker-group-title">
                          {groupIcon(group.id)}
                          <span>{group.label}</span>
                        </div>
                        {group.items.map((item) => {
                          const attached = mountedSet.has(
                            item.token.toLowerCase(),
                          );
                          return (
                            <button
                              key={item.token}
                              type="button"
                              role="menuitemcheckbox"
                              aria-checked={attached}
                              className={`ag-context-picker-item${attached ? ' is-attached' : ''}`}
                              onClick={() => {
                                if (attached) onRemoveContextTag(item.token);
                                else onAttachToken(item.token);
                              }}
                            >
                              <span className="ag-context-picker-token">
                                {item.token}
                              </span>
                              <span className="ag-context-picker-label">
                                {item.label}
                              </span>
                              <span className="ag-context-picker-state">
                                {attached ? (
                                  <CheckIcon size={12} />
                                ) : (
                                  item.badge || ''
                                )}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Integrated Commands, Context Chips & Workbench Tools (`···`) */}
            <div className="ag-more-anchor" ref={moreMenuRef}>
              <button
                type="button"
                className={`ag-composer-icon-btn ag-more-trigger${moreMenuOpen ? ' is-open' : ''}`}
                title="快捷指令、上下文挂载与工作台工具"
                aria-label="打开快捷指令与工具菜单"
                aria-haspopup="menu"
                aria-expanded={moreMenuOpen}
                onClick={() => {
                  onToggleModelPopover(false);
                  setContextPickerOpen(false);
                  setMoreMenuOpen((open) => !open);
                }}
              >
                {compact ? (
                  <span aria-hidden="true">...</span>
                ) : (
                  <MoreHorizontalIcon size={15} />
                )}
              </button>

              {moreMenuOpen && (
                <div
                  className={`ag-more-menu${moreMenuLayout.direction === 'down' ? ' is-drop-down' : ''}`}
                  style={{ maxHeight: `${moreMenuLayout.maxHeight}px` }}
                  role="menu"
                  aria-label="快捷指令、上下文与工具"
                >
                  <div className="ag-more-menu-section">
                    <div className="ag-more-menu-heading">
                      <span>快捷研究指令</span>
                      <span className="ag-more-menu-kbd">/</span>
                    </div>
                    <div className="ag-more-cmd-list">
                      {AGENT_QUICK_COMMANDS.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          role="menuitem"
                          className="ag-more-cmd-item"
                          title={item.label}
                          onClick={() =>
                            handleInsertSlashTemplate(item.template)
                          }
                        >
                          <span className="ag-more-cmd-token">
                            {item.command}
                          </span>
                          <span className="ag-more-cmd-label">
                            {item.label}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>

                  {quickContextSources.length > 0 && (
                    <div className="ag-more-menu-section">
                      <div className="ag-more-menu-heading">
                        <span>快捷挂载上下文</span>
                        <span className="ag-more-menu-kbd">#</span>
                      </div>
                      <div className="ag-more-context-grid">
                        {quickContextSources.map((source) => {
                          const attached = mountedSet.has(
                            source.token.toLowerCase(),
                          );
                          return (
                            <button
                              key={source.token}
                              type="button"
                              role="menuitemcheckbox"
                              aria-checked={attached}
                              className={`ag-more-context-chip${attached ? ' is-attached' : ''}${source.primary ? ' is-primary' : ''}`}
                              title={source.hint}
                              onClick={() => {
                                if (attached) onRemoveContextTag(source.token);
                                else onAttachToken(source.token);
                              }}
                            >
                              <span className="ag-more-context-icon">
                                {attached ? (
                                  <CheckIcon size={11} />
                                ) : (
                                  <PlusIcon size={11} />
                                )}
                              </span>
                              <span className="ag-more-context-token">
                                {source.token}
                              </span>
                              <span className="ag-more-context-label">
                                {source.label}
                              </span>
                              {source.badge && (
                                <span className="ag-more-context-badge">
                                  {source.badge}
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {!compact && asciiScenePreset && onSelectAsciiScenePreset && (
                    <div className="ag-more-menu-section">
                      <div className="ag-more-menu-heading">
                        <span>背景氛围</span>
                        <span className="ag-more-menu-kbd">SEA</span>
                      </div>
                      <div
                        className="ag-more-scene-row"
                        role="radiogroup"
                        aria-label="选择 背景氛围"
                      >
                        {ASCII_SCENE_OPTIONS.map((opt) => {
                          const isCurrent = asciiScenePreset === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              role="menuitemradio"
                              aria-checked={isCurrent}
                              className={`ag-more-scene-pill${isCurrent ? ' is-active' : ''}`}
                              title={opt.hint}
                              onClick={() => onSelectAsciiScenePreset(opt.id)}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                      {(asciiScenePreset === 'dither-etching' ||
                        isWorld(asciiScenePreset)) &&
                        ditherConfig &&
                        onUpdateDitherConfig && (
                          <div className="ag-more-dither-controls">
                            {asciiScenePreset === 'dither-etching' && (
                              <div className="ag-more-dither-row">
                                <span className="ag-more-dither-label">
                                  图例
                                </span>
                                <div className="ag-more-dither-pills">
                                  <button
                                    type="button"
                                    className={`ag-more-scene-pill${!ditherConfig.customImageDataUrl && ditherConfig.artwork === 'rio' ? ' is-active' : ''}`}
                                    onClick={() =>
                                      onUpdateDitherConfig({
                                        artwork: 'rio',
                                        customImageDataUrl: undefined,
                                        colorMode:
                                          ditherConfig.colorMode === 'theme'
                                            ? 'theme'
                                            : 'emerald',
                                      })
                                    }
                                  >
                                    里约
                                  </button>
                                  <button
                                    type="button"
                                    className={`ag-more-scene-pill${!ditherConfig.customImageDataUrl && ditherConfig.artwork === 'fuji' ? ' is-active' : ''}`}
                                    onClick={() =>
                                      onUpdateDitherConfig({
                                        artwork: 'fuji',
                                        customImageDataUrl: undefined,
                                        colorMode:
                                          ditherConfig.colorMode === 'theme'
                                            ? 'theme'
                                            : 'cobalt',
                                      })
                                    }
                                  >
                                    富士
                                  </button>
                                  <button
                                    type="button"
                                    className={`ag-more-scene-pill${ditherConfig.customImageDataUrl ? ' is-active' : ''}`}
                                    onClick={() =>
                                      ditherFileInputRef.current?.click()
                                    }
                                  >
                                    换图…
                                  </button>
                                </div>
                              </div>
                            )}
                            <div className="ag-more-dither-row">
                              <span className="ag-more-dither-label">
                                {isWorld(asciiScenePreset) ? '画质' : '颗粒'}
                              </span>
                              <div className="ag-more-dither-pills">
                                {([1, 2, 3] as const).map((g) => (
                                  <button
                                    key={g}
                                    type="button"
                                    className={`ag-more-scene-pill${ditherConfig.grainSize === g ? ' is-active' : ''}`}
                                    onClick={() =>
                                      onUpdateDitherConfig({ grainSize: g })
                                    }
                                  >
                                    {isWorld(asciiScenePreset)
                                      ? g === 1
                                        ? '高'
                                        : g === 2
                                          ? '中'
                                          : '省电'
                                      : g === 1
                                        ? '细'
                                        : g === 2
                                          ? '中'
                                          : '粗'}
                                  </button>
                                ))}
                              </div>
                            </div>
                            <div className="ag-more-dither-row">
                              <span className="ag-more-dither-label">
                                {isWorld(asciiScenePreset) ? '光影' : '配色'}
                              </span>
                              <div className="ag-more-dither-pills">
                                <button
                                  type="button"
                                  className={`ag-more-scene-pill${ditherConfig.colorMode === 'emerald' ? ' is-active' : ''}`}
                                  onClick={() =>
                                    onUpdateDitherConfig({
                                      colorMode: 'emerald',
                                    })
                                  }
                                >
                                  {isWorld(asciiScenePreset)
                                    ? asciiScenePreset === 'los-angeles-3d'
                                      ? '蓝调'
                                      : '晨曦'
                                    : '版画绿'}
                                </button>
                                <button
                                  type="button"
                                  className={`ag-more-scene-pill${ditherConfig.colorMode === 'cobalt' ? ' is-active' : ''}`}
                                  onClick={() =>
                                    onUpdateDitherConfig({
                                      colorMode: 'cobalt',
                                    })
                                  }
                                >
                                  {isWorld(asciiScenePreset)
                                    ? asciiScenePreset === 'los-angeles-3d'
                                      ? '深夜'
                                      : '暮光'
                                    : '青蓝'}
                                </button>
                                <button
                                  type="button"
                                  className={`ag-more-scene-pill${ditherConfig.colorMode === 'theme' ? ' is-active' : ''}`}
                                  onClick={() =>
                                    onUpdateDitherConfig({ colorMode: 'theme' })
                                  }
                                >
                                  {isWorld(asciiScenePreset)
                                    ? '随主题'
                                    : '主题'}
                                </button>
                              </div>
                            </div>
                            <div className="ag-more-dither-row">
                              <span className="ag-more-dither-label">
                                {isWorld(asciiScenePreset) ? '光动' : '抖动'}
                              </span>
                              <div className="ag-more-dither-pills">
                                <button
                                  type="button"
                                  className={`ag-more-scene-pill${ditherConfig.animated ? ' is-active' : ''}`}
                                  onClick={() =>
                                    onUpdateDitherConfig({
                                      animated: true,
                                    })
                                  }
                                >
                                  微动开
                                </button>
                                <button
                                  type="button"
                                  className={`ag-more-scene-pill${!ditherConfig.animated ? ' is-active' : ''}`}
                                  onClick={() =>
                                    onUpdateDitherConfig({
                                      animated: false,
                                    })
                                  }
                                >
                                  静止
                                </button>
                              </div>
                            </div>
                            {asciiScenePreset === 'dither-rio-3d' && (
                              <RioSceneCredits />
                            )}
                            <input
                              ref={ditherFileInputRef}
                              type="file"
                              accept="image/png,image/jpeg,image/webp"
                              hidden
                              onChange={(event) => {
                                const file = event.currentTarget.files?.[0];
                                event.currentTarget.value = '';
                                if (!file) return;
                                void readCustomDitherFileAsDataUrl(file).then(
                                  (dataUrl) => {
                                    onUpdateDitherConfig({
                                      customImageDataUrl: dataUrl,
                                    });
                                  },
                                );
                              }}
                            />
                          </div>
                        )}
                    </div>
                  )}

                  <div className="ag-more-menu-section ag-more-menu-footer">
                    <button
                      type="button"
                      role="menuitem"
                      className="ag-more-tool-item"
                      title="协议与命令速查 (/help)"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        if (onRunCommand) onRunCommand('/help');
                        else handleInsertSlashTemplate('/help');
                      }}
                    >
                      <span>速查</span>
                      <kbd>/help</kbd>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="ag-more-tool-item"
                      title="切换模型内核 (Ctrl+M)"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        onOpenModelModal();
                      }}
                    >
                      <span>内核</span>
                      <kbd>Ctrl+M</kbd>
                    </button>
                    {onOpenCommandPalette && (
                      <button
                        type="button"
                        role="menuitem"
                        className="ag-more-tool-item"
                        title="工作台命令面板 (Ctrl+K)"
                        onClick={() => {
                          setMoreMenuOpen(false);
                          onOpenCommandPalette();
                        }}
                      >
                        <span>面板</span>
                        <kbd>Ctrl+K</kbd>
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="ag-model-anchor" ref={modelPopoverRef}>
              <button
                type="button"
                className={`ag-model-trigger${modelPopoverOpen ? ' is-open' : ''}`}
                aria-haspopup="menu"
                aria-expanded={modelPopoverOpen}
                onClick={() => {
                  setContextPickerOpen(false);
                  setMoreMenuOpen(false);
                  const next = !modelPopoverOpen;
                  if (next && activeCliEngine && !activeCliCatalog) {
                    onRefreshCliModels(activeCliEngine);
                  }
                  onToggleModelPopover(next);
                }}
                title="切换当前模型、推理档位或运行内核 (Ctrl+M)"
              >
                <span className="ag-model-trigger-engine">
                  {compact ? `[${engineShortBadge}]` : engineShortBadge}
                </span>
                <span className="ag-model-trigger-name">
                  {activeModelDisplay.family}
                </span>
                {activeModelDisplay.tier &&
                  (!compact ||
                    activeModelDisplay.tier.toLowerCase() !==
                      engineShortBadge.toLowerCase()) && (
                    <span className="ag-model-trigger-tier">
                      {activeModelDisplay.tier}
                    </span>
                  )}
                {compact ? (
                  <span className="ag-model-trigger-caret" aria-hidden="true">
                    v
                  </span>
                ) : (
                  <ChevronDownIcon
                    size={12}
                    className="ag-model-trigger-caret"
                  />
                )}
              </button>

              {modelPopoverOpen && (
                <div
                  className={`t-agent-model-popover${modelPopoverLayout.direction === 'down' ? ' is-drop-down' : ''}`}
                  role="menu"
                  aria-label="模型与内核快速切换"
                  onMouseLeave={() => {
                    setHoveredFamily(null);
                    setHoveredFooterPanel(false);
                  }}
                >
                  <div className="t-agent-model-popover-head">
                    <span className="t-agent-model-popover-title">Model</span>
                    <div className="t-agent-model-popover-tools">
                      <span className="t-agent-model-engine-pill">
                        {engineShortBadge}
                      </span>
                      {activeCliEngine && (
                        <button
                          type="button"
                          className={`t-agent-model-refresh-btn${cliModelsLoading ? ' is-spinning' : ''}`}
                          disabled={cliModelsLoading}
                          onClick={() => onRefreshCliModels(activeCliEngine)}
                          title={`重新拉取 ${activeCliEngine.toUpperCase()} 可用模型`}
                          aria-label="刷新模型列表"
                        >
                          <RefreshIcon size={12} />
                        </button>
                      )}
                    </div>
                  </div>

                  <div
                    className="t-agent-model-list"
                    style={{
                      maxHeight: `${Math.max(110, modelPopoverLayout.maxHeight - 86)}px`,
                    }}
                  >
                    {activeCliEngine ? (
                      cliFamilyGroups.length === 0 ? (
                        <div className="t-agent-model-empty">
                          {cliModelsLoading
                            ? '正在扫描可用模型…'
                            : '未扫描到可用模型，请点击右上角刷新'}
                        </div>
                      ) : (
                        cliFamilyGroups.map((group) => {
                          const activeVariant = group.variants.find((v) =>
                            matchModelOption(v, activeEffectiveModelId),
                          );
                          const isActiveGroup = Boolean(activeVariant);
                          const isCliDefaultGroup = group.variants.some((v) =>
                            matchModelOption(
                              v,
                              activeCliCatalog?.currentDefault,
                            ),
                          );
                          const displayTier =
                            activeVariant?.tier ??
                            group.defaultVariant.tier ??
                            '';
                          const hasMultiTiers = group.variants.length > 1;
                          const isHovered = hoveredFamily === group.family;

                          return (
                            <div
                              key={group.family}
                              className="t-agent-model-row-wrap"
                              onMouseEnter={() => {
                                setHoveredFamily(
                                  hasMultiTiers ? group.family : null,
                                );
                                setHoveredFooterPanel(false);
                              }}
                            >
                              <button
                                type="button"
                                role="menuitemradio"
                                aria-checked={isActiveGroup}
                                className={`t-agent-model-row${isActiveGroup ? ' is-active' : ''}${isHovered ? ' is-hovered' : ''}`}
                                onClick={() => {
                                  const target =
                                    activeVariant ?? group.defaultVariant;
                                  onSelectCliModel(activeCliEngine, target.id);
                                  onToggleModelPopover(false);
                                }}
                              >
                                <span className="t-agent-model-row-main">
                                  <span className="t-agent-model-row-name">
                                    {group.family}
                                  </span>
                                  {displayTier && (
                                    <span className="t-agent-model-row-tier">
                                      {displayTier}
                                    </span>
                                  )}
                                  {isCliDefaultGroup && (
                                    <span className="t-agent-model-tag">
                                      Default
                                    </span>
                                  )}
                                </span>
                                <span className="t-agent-model-row-right">
                                  {isActiveGroup && (
                                    <CheckIcon
                                      size={14}
                                      className="t-agent-model-check"
                                    />
                                  )}
                                  {hasMultiTiers && (
                                    <ChevronRightIcon
                                      size={12}
                                      className="t-agent-model-chevron"
                                    />
                                  )}
                                </span>
                              </button>

                              {!canShowFlyout &&
                                hasMultiTiers &&
                                (isActiveGroup || isHovered) && (
                                  <div className="t-agent-model-inline-tiers">
                                    {group.variants.map((variant) => {
                                      const isVarActive = matchModelOption(
                                        variant,
                                        activeEffectiveModelId,
                                      );
                                      return (
                                        <button
                                          key={variant.id}
                                          type="button"
                                          className={`t-agent-model-tier-chip${isVarActive ? ' is-active' : ''}`}
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            onSelectCliModel(
                                              activeCliEngine,
                                              variant.id,
                                            );
                                            onToggleModelPopover(false);
                                          }}
                                        >
                                          {variant.tier ?? variant.label}
                                        </button>
                                      );
                                    })}
                                  </div>
                                )}
                            </div>
                          );
                        })
                      )
                    ) : (
                      TERMINAL_API_PRESETS.map((preset) => {
                        const isSelectedPreset =
                          engineConfig.presetId === preset.id;
                        const presetModelLabel =
                          preset.id === 'custom'
                            ? defaultModel
                            : preset.defaultModel;
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            role="menuitemradio"
                            aria-checked={isSelectedPreset}
                            className={`t-agent-model-row${isSelectedPreset ? ' is-active' : ''}`}
                            onMouseEnter={() => {
                              setHoveredFamily(null);
                              setHoveredFooterPanel(false);
                            }}
                            onClick={() => {
                              if (preset.id === 'custom') {
                                onSelectApiPreset(
                                  'custom',
                                  defaultBaseUrl,
                                  defaultModel,
                                );
                              } else {
                                onSelectApiPreset(
                                  preset.id,
                                  preset.baseUrl,
                                  preset.defaultModel,
                                );
                              }
                              onToggleModelPopover(false);
                            }}
                          >
                            <span className="t-agent-model-row-main">
                              <span className="t-agent-model-row-name">
                                {preset.label}
                              </span>
                              <span className="t-agent-model-row-tier">
                                {presetModelLabel}
                              </span>
                            </span>
                            <span className="t-agent-model-row-right">
                              {isSelectedPreset && (
                                <CheckIcon
                                  size={14}
                                  className="t-agent-model-check"
                                />
                              )}
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>

                  <div className="t-agent-model-divider" />

                  <button
                    type="button"
                    className={`t-agent-model-footer-row${hoveredFooterPanel ? ' is-hovered' : ''}`}
                    onMouseEnter={() => {
                      setHoveredFooterPanel(true);
                      setHoveredFamily(null);
                    }}
                    onClick={() => {
                      if (!canShowFlyout) {
                        setHoveredFooterPanel((v) => !v);
                      } else {
                        onToggleModelPopover(false);
                        onOpenModelModal();
                      }
                    }}
                  >
                    <span className="t-agent-model-footer-left">
                      <SlidersIcon size={14} />
                      <span>切换内核 / 引擎</span>
                    </span>
                    <span className="t-agent-model-row-right">
                      <ChevronRightIcon
                        size={12}
                        className="t-agent-model-chevron"
                      />
                    </span>
                  </button>

                  {!canShowFlyout && hoveredFooterPanel && (
                    <div className="t-agent-model-inline-engines">
                      {TERMINAL_ENGINE_SPECS.map((spec) => {
                        const isSelected = engineConfig.mode === spec.id;
                        return (
                          <button
                            key={spec.id}
                            type="button"
                            className={`t-agent-model-tier-chip${isSelected ? ' is-active' : ''}`}
                            onClick={() => {
                              onSelectEngineMode(spec.id);
                              setHoveredFooterPanel(false);
                            }}
                          >
                            {spec.badge}
                          </button>
                        );
                      })}
                      <button
                        type="button"
                        className="t-agent-model-tier-chip"
                        onClick={() => {
                          onToggleModelPopover(false);
                          onOpenModelModal();
                        }}
                      >
                        高级配置…
                      </button>
                    </div>
                  )}

                  {canShowFlyout &&
                    activeCliEngine &&
                    hoveredFamily &&
                    (() => {
                      const targetGroup = cliFamilyGroups.find(
                        (g) => g.family === hoveredFamily,
                      );
                      if (!targetGroup || targetGroup.variants.length <= 1) {
                        return null;
                      }
                      return (
                        <div
                          className="t-agent-model-flyout"
                          role="menu"
                          aria-label={`${targetGroup.family} 档位选择`}
                        >
                          <div className="t-agent-model-flyout-head">
                            <span>{targetGroup.family}</span>
                            <span className="t-agent-model-flyout-sub">
                              Reasoning / Tier
                            </span>
                          </div>
                          <div className="t-agent-model-flyout-list">
                            {targetGroup.variants.map((variant) => {
                              const isVarActive = matchModelOption(
                                variant,
                                activeEffectiveModelId,
                              );
                              const isDef = matchModelOption(
                                variant,
                                activeCliCatalog?.currentDefault,
                              );
                              return (
                                <button
                                  key={variant.id}
                                  type="button"
                                  role="menuitemradio"
                                  aria-checked={isVarActive}
                                  className={`t-agent-model-flyout-row${isVarActive ? ' is-active' : ''}`}
                                  onClick={() => {
                                    onSelectCliModel(
                                      activeCliEngine,
                                      variant.id,
                                    );
                                    onToggleModelPopover(false);
                                  }}
                                  title={variant.id}
                                >
                                  <span className="t-agent-model-row-main">
                                    <span className="t-agent-model-row-name">
                                      {variant.tier ?? variant.label}
                                    </span>
                                    {isDef && (
                                      <span className="t-agent-model-tag">
                                        Default
                                      </span>
                                    )}
                                  </span>
                                  {isVarActive && (
                                    <CheckIcon
                                      size={14}
                                      className="t-agent-model-check"
                                    />
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })()}

                  {canShowFlyout && hoveredFooterPanel && (
                    <div
                      className="t-agent-model-flyout is-engines"
                      role="menu"
                      aria-label="运行内核切换"
                    >
                      <div className="t-agent-model-flyout-head">
                        <span>运行内核</span>
                        <span className="t-agent-model-flyout-sub">
                          CLI / API / Hybrid
                        </span>
                      </div>
                      <div className="t-agent-model-flyout-list">
                        {TERMINAL_ENGINE_SPECS.map((spec) => {
                          const cliId = spec.id.startsWith('cli:')
                            ? spec.id.slice(4)
                            : null;
                          const cliStatus = cliId
                            ? cliEngines.find((c) => c.id === cliId)
                            : null;
                          const isSelected = engineConfig.mode === spec.id;
                          return (
                            <button
                              key={spec.id}
                              type="button"
                              role="menuitemradio"
                              aria-checked={isSelected}
                              className={`t-agent-model-flyout-row${isSelected ? ' is-active' : ''}`}
                              onClick={() => {
                                onSelectEngineMode(spec.id);
                                setHoveredFooterPanel(false);
                              }}
                            >
                              <span className="t-agent-model-row-main">
                                {cliStatus && (
                                  <span
                                    className={`t-agent-model-status-dot${cliStatus.available ? ' is-ok' : ''}`}
                                  />
                                )}
                                <span className="t-agent-model-row-name">
                                  {spec.label}
                                </span>
                              </span>
                              {isSelected && (
                                <CheckIcon
                                  size={14}
                                  className="t-agent-model-check"
                                />
                              )}
                            </button>
                          );
                        })}
                      </div>
                      <div className="t-agent-model-divider" />
                      <button
                        type="button"
                        className="t-agent-model-flyout-row"
                        onClick={() => {
                          onToggleModelPopover(false);
                          onOpenModelModal();
                        }}
                      >
                        <span className="t-agent-model-row-tier">
                          高级配置 / 自定义模型 (Ctrl+M)
                        </span>
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="ag-composer-toolbar-right">
            <span className="ag-composer-key-hint">
              {compact ? 'Shift+Enter 换行' : 'Enter 发送'}
            </span>
            {isBusy ? (
              canCancelActive ? (
                <button
                  type="button"
                  className="ag-stop-btn"
                  onClick={onCancel}
                  title="中断当前执行"
                  aria-label="中断当前执行"
                >
                  {compact ? (
                    <>
                      <span aria-hidden="true">[x]</span>
                      <span>停止</span>
                    </>
                  ) : (
                    <StopSquareIcon size={12} />
                  )}
                </button>
              ) : (
                <button
                  type="button"
                  className="ag-send-btn is-busy"
                  disabled
                  title="请求处理中"
                  aria-label="请求处理中"
                >
                  {compact ? (
                    <span>执行中…</span>
                  ) : (
                    <span className="ag-send-busy-dot" aria-hidden="true" />
                  )}
                </button>
              )
            ) : (
              <button
                type="button"
                className="ag-send-btn"
                disabled={!inputText.trim()}
                onClick={onSubmit}
                title="发送指令 (Enter)"
                aria-label="发送指令"
              >
                {compact ? (
                  <>
                    <span>发送</span>
                    <span aria-hidden="true">-&gt;</span>
                  </>
                ) : (
                  <ArrowUpIcon size={15} />
                )}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
});

function RioSceneCredits() {
  const [notice, setNotice] = useState('');
  return (
    <details
      className="ag-rio-credits"
      onToggle={(event) => {
        if (!event.currentTarget.open || notice) return;
        void fetch('/rio/NOTICE.txt')
          .then((response) => {
            if (!response.ok) throw Error('Rio credits unavailable');
            return response.text();
          })
          .then(setNotice)
          .catch(() => setNotice('无法读取本地场景来源说明'));
      }}
    >
      <summary>里约场景数据与授权</summary>
      <div tabIndex={0}>{notice}</div>
    </details>
  );
}
