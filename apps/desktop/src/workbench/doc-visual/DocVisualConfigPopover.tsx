import { useEffect, useMemo, useRef, useState } from 'react';
import { agentApi } from '../../agent/agent-api';
import { readProviderSettings } from '../../app/app-storage';
import { TERMINAL_API_PRESETS } from '../../terminal/terminal-agent-protocol';
import {
  terminalApi,
  type CliEngineStatus,
  type CliModelsCatalog,
} from '../../terminal/terminal-api';
import type { MarkdownHeading } from '../markdown-outline';
import { LabPreview } from './LabPreview';
import { usesLab, type LabScene } from './doc-lab-model';
import {
  CheckSvg,
  ChevronDownSvg,
  CloseSvg,
  LayersSvg,
  ModelBrandIcon,
  PresetModeIcon,
  RefreshSvg,
  SectionListSvg,
  StudioMarkIcon,
  TrashSvg,
} from './DocVisualIcons';
import {
  DOC_VISUAL_PRESETS,
  formatCompactCharCount,
  formatCompactTierLabel,
  groupDocVisualCliModels,
  resolveModelBrandKind,
  splitModelDisplayParts,
  type DocVisualPresetId,
  type DocVisualProviderKind,
  type DocVisualUserPrefs,
  type DocVisualVersion,
} from './doc-visual-types';

export interface DocVisualSubmitParams {
  providerKind: DocVisualProviderKind;
  cliEngine: string;
  cliModel: string;
  apiPresetId: string;
  apiBaseUrl: string;
  apiModel: string;
  preset: DocVisualPresetId;
  instruction: string;
  selectedHeadingLines: number[];
  refineFromCurrent: boolean;
  useLocalExample?: boolean;
  sceneIndex?: number;
}

export interface DocVisualConfigPopoverProps {
  open: boolean;
  docTitle: string;
  docCharCount: number;
  headings: readonly MarkdownHeading[];
  existingVersion: DocVisualVersion | null;
  upgradeLab?: boolean;
  sceneTarget?: { name: string; index: number };
  preview?: LabScene[];
  sourceStale: boolean;
  prefs: DocVisualUserPrefs;
  generating: boolean;
  progressText: string;
  errorText: string | null;
  fullscreenAnchor?: boolean;
  onUpdatePrefs: (patch: Partial<DocVisualUserPrefs>) => void;
  onSubmit: (params: DocVisualSubmitParams) => void;
  onLocalExample?: () => void;
  onCancelGenerate: () => void;
  onDeleteVisual?: () => void;
  onClose: () => void;
}

interface QuickDirectiveChip {
  id: string;
  label: string;
  text: string;
}

const QUICK_DIRECTIVES: readonly QuickDirectiveChip[] = [
  {
    id: 'single-screen',
    label: '单屏多 Tab',
    text: '精简为单屏多 Tab 工作台，避免长页面滚动',
  },
  {
    id: 'editable-input',
    label: '可编输入',
    text: '支持自由编辑示例输入并实时重算轨迹与输出',
  },
  {
    id: 'step-trace',
    label: '步进追踪',
    text: '增加单步推进、当前代码行高亮与变量状态面板',
  },
  {
    id: 'card-flow',
    label: '卡片流图',
    text: '用结构化节点卡片呈现流程，杜绝 SVG 文字裁切',
  },
];

const LAB_DIRECTIVES: readonly QuickDirectiveChip[] = [
  {
    id: 'structure',
    label: '结构演示',
    text: '按正文选择序列、链表或栈，逐步展示数据变化',
  },
  {
    id: 'chart',
    label: '数值图表',
    text: '用柱状图和状态表对照每一步的数值变化',
  },
  {
    id: 'flow',
    label: '流程图',
    text: '按关键决策设计可点击的流程，说明各阶段状态',
  },
  {
    id: 'inputs',
    label: '对照输入',
    text: '用相同过程对照两组输入，突出结果出现差异的步骤',
  },
  {
    id: 'boundary',
    label: '边界情况',
    text: '加入一个有代表性的边界场景，解释结果为什么不同',
  },
  {
    id: 'changes',
    label: '变量变化',
    text: '逐步记录核心变量，说明每次变化的原因',
  },
  {
    id: 'link',
    label: '原文联动',
    text: '优先使用原文中的小标题和行内术语作为步骤锚点',
  },
];

const FALLBACK_CLI_PLACEHOLDERS: readonly { id: string; shortLabel: string }[] =
  [
    { id: 'agy', shortLabel: 'AGY' },
    { id: 'claude', shortLabel: 'Claude' },
    { id: 'codex', shortLabel: 'Codex' },
    { id: 'gemini', shortLabel: 'Gemini' },
  ];

const ORDERED_API_PRESETS = (() => {
  const custom = TERMINAL_API_PRESETS.find((p) => p.id === 'custom');
  const others = TERMINAL_API_PRESETS.filter((p) => p.id !== 'custom');
  return custom ? [custom, ...others] : TERMINAL_API_PRESETS;
})();

function shortCliEngineLabel(id: string, fallbackLabel?: string): string {
  const key = id.trim().toLowerCase();
  if (key === 'agy') return 'AGY';
  if (key === 'claude') return 'Claude';
  if (key === 'codex') return 'Codex';
  if (key === 'gemini') return 'Gemini';
  return fallbackLabel?.trim() || id.toUpperCase();
}

function shortApiPresetLabel(id: string, fallbackLabel: string): string {
  if (id === 'custom') return '全局';
  if (id === 'openai') return 'OpenAI';
  if (id === 'deepseek') return 'DeepSeek';
  if (id === 'ollama') return 'Ollama';
  return fallbackLabel;
}

export function DocVisualConfigPopover({
  open,
  docTitle,
  docCharCount,
  headings,
  existingVersion,
  upgradeLab,
  sceneTarget,
  preview,
  sourceStale,
  prefs,
  generating,
  progressText,
  errorText,
  fullscreenAnchor = false,
  onUpdatePrefs,
  onSubmit,
  onLocalExample,
  onCancelGenerate,
  onDeleteVisual,
  onClose,
}: DocVisualConfigPopoverProps) {
  const popoverRef = useRef<HTMLDivElement>(null);

  const [cliEngines, setCliEngines] = useState<CliEngineStatus[]>([]);
  const [cliLoaded, setCliLoaded] = useState(false);
  const [cliCatalogs, setCliCatalogs] = useState<
    Record<string, CliModelsCatalog>
  >({});
  const [loadingCliModels, setLoadingCliModels] = useState(false);

  const [apiModels, setApiModels] = useState<string[]>([]);
  const [loadingApiModels, setLoadingApiModels] = useState(false);

  const [modelDrawerOpen, setModelDrawerOpen] = useState(false);
  const [hoveredPresetId, setHoveredPresetId] =
    useState<DocVisualPresetId | null>(null);
  const [instruction, setInstruction] = useState('');
  const [refineFromCurrent, setRefineFromCurrent] = useState(
    Boolean(existingVersion),
  );
  const [sectionsExpanded, setSectionsExpanded] = useState(false);
  const [selectedLines, setSelectedLines] = useState<number[]>([]);

  const globalApiSettings = useMemo(() => readProviderSettings(), [open]);

  // Reset transient drawers and contextual fields when popover opens
  useEffect(() => {
    if (!open) return;
    setRefineFromCurrent(Boolean(existingVersion) && !upgradeLab);
    if (sceneTarget) setInstruction('');
    else if (sourceStale && existingVersion && !instruction.trim()) {
      setInstruction('文档原文已更新，请同步最新内容并保留现有良好交互结构');
    } else if (!existingVersion) {
      setInstruction('');
    }
    setSelectedLines([]);
    setSectionsExpanded(false);
    setModelDrawerOpen(false);
    setHoveredPresetId(null);
  }, [open, existingVersion?.id, sourceStale, upgradeLab, sceneTarget?.index]);

  // Detect installed local CLIs once when popover opens
  useEffect(() => {
    if (!open || cliLoaded) return;
    let alive = true;
    void terminalApi
      .detectCliAgents()
      .then((list) => {
        if (!alive) return;
        setCliEngines(list);
        setCliLoaded(true);
        const currentOk = list.some(
          (e) => e.id === prefs.cliEngine && e.available,
        );
        if (!currentOk) {
          const firstAvail = list.find((e) => e.available);
          if (firstAvail) {
            onUpdatePrefs({ cliEngine: firstAvail.id, cliModel: '' });
          } else if (prefs.providerKind === 'cli') {
            onUpdatePrefs({ providerKind: 'api' });
          }
        }
      })
      .catch(() => {
        if (!alive) return;
        setCliEngines([]);
        setCliLoaded(true);
      });
    return () => {
      alive = false;
    };
  }, [open, cliLoaded, prefs.cliEngine, prefs.providerKind, onUpdatePrefs]);

  // Load model catalog for the selected CLI engine
  useEffect(() => {
    if (!open || prefs.providerKind !== 'cli' || !prefs.cliEngine) return;
    if (cliCatalogs[prefs.cliEngine]) return;
    const isAvail = cliEngines.some(
      (e) => e.id === prefs.cliEngine && e.available,
    );
    if (!isAvail) return;
    let alive = true;
    setLoadingCliModels(true);
    void terminalApi
      .listCliAgentModels({ engine: prefs.cliEngine })
      .then((catalog) => {
        if (!alive) return;
        setCliCatalogs((prev) => ({ ...prev, [prefs.cliEngine]: catalog }));
        if (
          prefs.cliModel &&
          catalog.options.length > 0 &&
          !catalog.options.some((opt) => opt.id === prefs.cliModel)
        ) {
          const matchedByLabel = catalog.options.find(
            (opt) => opt.label.toLowerCase() === prefs.cliModel.toLowerCase(),
          );
          onUpdatePrefs({ cliModel: matchedByLabel?.id ?? '' });
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (alive) setLoadingCliModels(false);
      });
    return () => {
      alive = false;
    };
  }, [
    open,
    prefs.providerKind,
    prefs.cliEngine,
    prefs.cliModel,
    cliEngines,
    cliCatalogs,
    onUpdatePrefs,
  ]);

  // Close drawer first on Escape, then close popover (when idle)
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !generating) {
        event.preventDefault();
        event.stopPropagation();
        if (modelDrawerOpen) {
          setModelDrawerOpen(false);
          return;
        }
        if (sectionsExpanded) {
          setSectionsExpanded(false);
          return;
        }
        onClose();
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      if (generating) return;
      const target = event.target as Node | null;
      if (
        popoverRef.current &&
        target &&
        !popoverRef.current.contains(target) &&
        !(
          target instanceof Element &&
          target.closest('[data-doc-visual-trigger="true"]')
        )
      ) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [open, generating, modelDrawerOpen, sectionsExpanded, onClose]);

  const selectableHeadings = useMemo(
    () => headings.filter((h) => h.depth <= 2),
    [headings],
  );

  const activeCliCatalog = cliCatalogs[prefs.cliEngine];
  const cliFamilyGroups = useMemo(
    () =>
      groupDocVisualCliModels(
        activeCliCatalog?.options,
        activeCliCatalog?.models,
        prefs.cliEngine,
      ),
    [activeCliCatalog, prefs.cliEngine],
  );

  if (!open) return null;

  const activeCliMeta = cliEngines.find((e) => e.id === prefs.cliEngine);
  const engineBrand = resolveModelBrandKind(prefs.cliEngine, 'agy');

  // Resolve current CLI display parts (explicit selection or engine default)
  const matchedCliOption = prefs.cliModel
    ? activeCliCatalog?.options.find(
        (opt) =>
          opt.id.toLowerCase() === prefs.cliModel.toLowerCase() ||
          opt.label.toLowerCase() === prefs.cliModel.toLowerCase(),
      )
    : undefined;

  const activeCliDisplay = (() => {
    if (matchedCliOption) {
      const parsed = splitModelDisplayParts(
        matchedCliOption.label || matchedCliOption.id,
      );
      const family = matchedCliOption.family?.trim() || parsed.family;
      const tier = matchedCliOption.tier?.trim() || parsed.tier;
      return {
        isDefault: false,
        family,
        tier,
        brand: resolveModelBrandKind(family, engineBrand),
      };
    }
    if (prefs.cliModel.trim()) {
      const parsed = splitModelDisplayParts(prefs.cliModel);
      return {
        isDefault: false,
        family: parsed.family,
        tier: parsed.tier,
        brand: resolveModelBrandKind(parsed.family, engineBrand),
      };
    }
    if (activeCliCatalog?.currentDefault) {
      const parsed = splitModelDisplayParts(activeCliCatalog.currentDefault);
      return {
        isDefault: true,
        family: parsed.family,
        tier: parsed.tier,
        brand: resolveModelBrandKind(parsed.family, engineBrand),
      };
    }
    return {
      isDefault: true,
      family: loadingCliModels ? '正在读取模型列表…' : '跟随引擎默认',
      tier: null as string | null,
      brand: engineBrand,
    };
  })();

  const totalCliVariants = cliFamilyGroups.reduce(
    (sum, group) => sum + group.variants.length,
    0,
  );

  const effectiveApiBaseUrl =
    prefs.apiPresetId === 'custom'
      ? prefs.apiBaseUrl.trim() || globalApiSettings.baseUrl
      : (TERMINAL_API_PRESETS.find((p) => p.id === prefs.apiPresetId)
          ?.baseUrl ??
        prefs.apiBaseUrl.trim() ??
        globalApiSettings.baseUrl);

  const effectiveApiModel =
    prefs.apiModel.trim() ||
    (prefs.apiPresetId === 'custom'
      ? globalApiSettings.model
      : (TERMINAL_API_PRESETS.find((p) => p.id === prefs.apiPresetId)
          ?.defaultModel ?? globalApiSettings.model));

  const apiModelBrand = resolveModelBrandKind(
    effectiveApiModel,
    resolveModelBrandKind(prefs.apiPresetId, 'custom'),
  );

  const handleFetchApiModels = async () => {
    if (!effectiveApiBaseUrl) return;
    setLoadingApiModels(true);
    try {
      const models = await agentApi.listProviderModels({
        baseUrl: effectiveApiBaseUrl,
      });
      setApiModels(models);
      if (models.length > 0) {
        if (!prefs.apiModel.trim()) {
          onUpdatePrefs({ apiModel: models[0] });
        }
        setModelDrawerOpen(true);
      }
    } catch {
      setApiModels([]);
    } finally {
      setLoadingApiModels(false);
    }
  };

  const toggleHeadingLine = (lineIndex: number) => {
    setSelectedLines((prev) =>
      prev.includes(lineIndex)
        ? prev.filter((l) => l !== lineIndex)
        : [...prev, lineIndex],
    );
  };

  const toggleDirective = (chip: QuickDirectiveChip) => {
    setInstruction((prev) => {
      const trimmed = prev.trim();
      if (!trimmed) return chip.text;
      if (trimmed.includes(chip.text)) {
        const cleaned = trimmed
          .replace(chip.text, '')
          .replace(/^[；;，,\s]+|[；;，,\s]+$/g, '')
          .replace(/[；;]{2,}/g, '；');
        return cleaned;
      }
      return `${trimmed}；${chip.text}`;
    });
  };

  const canSubmit =
    !(sceneTarget && sourceStale) &&
    !generating &&
    (prefs.providerKind === 'cli'
      ? Boolean(activeCliMeta?.available)
      : Boolean(effectiveApiBaseUrl && effectiveApiModel));

  const handleSubmit = () => {
    if (!canSubmit) return;
    onSubmit({
      providerKind: prefs.providerKind,
      cliEngine: prefs.cliEngine,
      cliModel: prefs.cliModel,
      apiPresetId: prefs.apiPresetId,
      apiBaseUrl: effectiveApiBaseUrl,
      apiModel: effectiveApiModel,
      sceneIndex: sceneTarget?.index,
      preset: sceneTarget
        ? (existingVersion?.preset ?? 'stepper')
        : prefs.preset,
      instruction,
      selectedHeadingLines: selectedLines,
      refineFromCurrent: Boolean(
        existingVersion && (sceneTarget || refineFromCurrent),
      ),
    });
  };

  const nativeLab =
    Boolean(sceneTarget) ||
    usesLab(
      prefs.preset,
      refineFromCurrent ? existingVersion?.engine : undefined,
    );
  const directives = sceneTarget
    ? LAB_DIRECTIVES.filter((d) => d.id !== 'inputs' && d.id !== 'boundary')
    : nativeLab
      ? LAB_DIRECTIVES
      : QUICK_DIRECTIVES;
  const activePresetMeta =
    DOC_VISUAL_PRESETS.find(
      (p) => p.id === (hoveredPresetId ?? prefs.preset),
    ) ?? DOC_VISUAL_PRESETS[0];

  return (
    <div
      ref={popoverRef}
      className={`doc-visual-popover${fullscreenAnchor ? ' is-fullscreen-anchor' : ''}`}
      role="dialog"
      aria-label="文档交互可视化配置"
    >
      {/* 1. Compact Software Chrome Titlebar */}
      <header className="dv-head">
        <div className="dv-head-left">
          <span className="dv-head-glyph" aria-hidden="true">
            <StudioMarkIcon size={13} />
          </span>
          <strong className="dv-head-title" title={docTitle}>
            {docTitle || '当前文档'}
          </strong>
          {sourceStale ? (
            <span className="dv-status-badge is-stale">
              <span className="dv-status-dot" aria-hidden="true" />
              原文已更新
            </span>
          ) : (
            <span className="dv-status-badge">
              {sceneTarget ? '重做场景' : existingVersion ? '微调' : '新建'}
            </span>
          )}
        </div>

        <div className="dv-head-right">
          <div
            className="dv-channel-switch"
            role="tablist"
            aria-label="模型通道"
          >
            <button
              type="button"
              role="tab"
              aria-selected={prefs.providerKind === 'cli'}
              className={`dv-channel-btn${prefs.providerKind === 'cli' ? ' is-active' : ''}`}
              disabled={generating}
              onClick={() => {
                onUpdatePrefs({ providerKind: 'cli' });
                setModelDrawerOpen(false);
              }}
            >
              CLI
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={prefs.providerKind === 'api'}
              className={`dv-channel-btn${prefs.providerKind === 'api' ? ' is-active' : ''}`}
              disabled={generating}
              onClick={() => {
                onUpdatePrefs({ providerKind: 'api' });
                setModelDrawerOpen(false);
              }}
            >
              API
            </button>
          </div>

          <button
            type="button"
            className="doc-visual-icon-btn"
            disabled={generating}
            onClick={onClose}
            aria-label="关闭配置面板"
            title="关闭 (Esc)"
          >
            <CloseSvg size={12} />
          </button>
        </div>
      </header>

      <div className="dv-body">
        {/* 2. Stacked Engine Dock + Collapsible Model Family Matrix */}
        <section className="dv-model-stack" aria-label="引擎与模型选择">
          {prefs.providerKind === 'cli' ? (
            <>
              <div
                className="dv-engine-dock"
                role="radiogroup"
                aria-label="本机 CLI 引擎"
              >
                {cliEngines.length > 0
                  ? cliEngines.map((eng) => {
                      const active = prefs.cliEngine === eng.id;
                      const brand = resolveModelBrandKind(eng.id, 'agy');
                      return (
                        <button
                          key={eng.id}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          disabled={generating || !eng.available}
                          className={`dv-engine-tab${active ? ' is-active' : ''}${!eng.available ? ' is-unavailable' : ''}`}
                          title={
                            eng.available
                              ? eng.path
                                ? `${eng.label} · ${eng.path}`
                                : eng.label
                              : eng.hint || `${eng.label} · 未安装或未检测到`
                          }
                          onClick={() => {
                            if (prefs.cliEngine !== eng.id) {
                              onUpdatePrefs({
                                cliEngine: eng.id,
                                cliModel: '',
                              });
                              setModelDrawerOpen(false);
                            }
                          }}
                        >
                          <ModelBrandIcon brand={brand} size={13} />
                          <span className="dv-engine-tab-label">
                            {shortCliEngineLabel(eng.id, eng.label)}
                          </span>
                          <span
                            className={`dv-engine-dot${eng.available ? ' is-ready' : ''}`}
                            aria-hidden="true"
                          />
                        </button>
                      );
                    })
                  : FALLBACK_CLI_PLACEHOLDERS.map((item) => {
                      const active = prefs.cliEngine === item.id;
                      const brand = resolveModelBrandKind(item.id, 'agy');
                      return (
                        <button
                          key={item.id}
                          type="button"
                          disabled
                          className={`dv-engine-tab is-probing${active ? ' is-active' : ''}`}
                        >
                          <ModelBrandIcon brand={brand} size={13} />
                          <span className="dv-engine-tab-label">
                            {item.shortLabel}
                          </span>
                          <span className="dv-engine-dot" aria-hidden="true" />
                        </button>
                      );
                    })}
              </div>

              <button
                type="button"
                className={`dv-model-trigger${modelDrawerOpen ? ' is-open' : ''}`}
                disabled={generating || !activeCliMeta?.available}
                aria-expanded={modelDrawerOpen}
                onClick={() => setModelDrawerOpen((v) => !v)}
              >
                <span className="dv-model-trigger-main">
                  <span className="dv-model-brand-badge">
                    <ModelBrandIcon brand={activeCliDisplay.brand} size={13} />
                  </span>
                  <span className="dv-model-trigger-name">
                    {activeCliDisplay.family}
                  </span>
                  {activeCliDisplay.tier && (
                    <span className="dv-tier-badge">
                      {formatCompactTierLabel(activeCliDisplay.tier)}
                    </span>
                  )}
                  {activeCliDisplay.isDefault &&
                    activeCliCatalog?.currentDefault && (
                      <span className="dv-default-tag">默认</span>
                    )}
                </span>

                <span className="dv-model-trigger-meta">
                  {loadingCliModels ? (
                    <span className="dv-count-chip">扫描中</span>
                  ) : totalCliVariants > 0 ? (
                    <span className="dv-count-chip">
                      {cliFamilyGroups.length} 族
                    </span>
                  ) : null}
                  <ChevronDownSvg
                    size={12}
                    className={`dv-chevron${modelDrawerOpen ? ' is-rotated' : ''}`}
                  />
                </span>
              </button>

              {modelDrawerOpen && (
                <div
                  className="dv-model-drawer"
                  role="listbox"
                  aria-label="选择模型家族与档位"
                >
                  <button
                    type="button"
                    role="option"
                    aria-selected={!prefs.cliModel}
                    className={`dv-model-default-row${!prefs.cliModel ? ' is-active' : ''}`}
                    onClick={() => {
                      onUpdatePrefs({ cliModel: '' });
                      setModelDrawerOpen(false);
                    }}
                  >
                    <span className="dv-family-left">
                      <ModelBrandIcon brand={engineBrand} size={13} />
                      <span className="dv-family-name">跟随引擎默认</span>
                    </span>
                    <span className="dv-default-right">
                      {activeCliCatalog?.currentDefault && (
                        <span className="dv-default-sub">
                          {activeCliCatalog.currentDefault}
                        </span>
                      )}
                      {!prefs.cliModel && <CheckSvg size={12} />}
                    </span>
                  </button>

                  {cliFamilyGroups.length > 0 ? (
                    <div className="dv-family-list">
                      {cliFamilyGroups.map((group) => {
                        const groupActive = group.variants.some(
                          (v) =>
                            v.id.toLowerCase() === prefs.cliModel.toLowerCase(),
                        );
                        const hasTiers =
                          group.variants.length > 1 ||
                          Boolean(group.variants[0]?.tier);

                        return (
                          <div
                            key={group.family}
                            className={`dv-family-row${groupActive ? ' is-active' : ''}`}
                          >
                            <button
                              type="button"
                              className="dv-family-name-btn"
                              title={`选择 ${group.defaultVariant.label}`}
                              onClick={() => {
                                onUpdatePrefs({
                                  cliModel: group.defaultVariant.id,
                                });
                                setModelDrawerOpen(false);
                              }}
                            >
                              <ModelBrandIcon brand={group.brand} size={13} />
                              <span className="dv-family-name">
                                {group.family}
                              </span>
                            </button>

                            {hasTiers ? (
                              <div className="dv-tier-group">
                                {group.variants.map((variant) => {
                                  const selected =
                                    variant.id.toLowerCase() ===
                                    prefs.cliModel.toLowerCase();
                                  const tierText =
                                    formatCompactTierLabel(variant.tier) ||
                                    'Std';
                                  return (
                                    <button
                                      key={variant.id}
                                      type="button"
                                      role="option"
                                      aria-selected={selected}
                                      className={`dv-tier-pill${selected ? ' is-active' : ''}`}
                                      title={variant.label}
                                      onClick={() => {
                                        onUpdatePrefs({ cliModel: variant.id });
                                        setModelDrawerOpen(false);
                                      }}
                                    >
                                      {tierText}
                                    </button>
                                  );
                                })}
                              </div>
                            ) : (
                              <button
                                type="button"
                                role="option"
                                aria-selected={groupActive}
                                className="dv-single-check-btn"
                                onClick={() => {
                                  onUpdatePrefs({
                                    cliModel: group.defaultVariant.id,
                                  });
                                  setModelDrawerOpen(false);
                                }}
                              >
                                {groupActive && <CheckSvg size={12} />}
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="dv-drawer-empty">
                      {loadingCliModels
                        ? '正在加载可用模型列表…'
                        : '该引擎未返回独立模型列表，将直接使用引擎默认模型'}
                    </div>
                  )}
                </div>
              )}
            </>
          ) : (
            <>
              <div
                className="dv-engine-dock is-api"
                role="radiogroup"
                aria-label="API 服务商"
              >
                {ORDERED_API_PRESETS.map((preset) => {
                  const active = prefs.apiPresetId === preset.id;
                  const brand = resolveModelBrandKind(preset.id, 'custom');
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      disabled={generating}
                      className={`dv-engine-tab${active ? ' is-active' : ''}`}
                      title={preset.label}
                      onClick={() => {
                        onUpdatePrefs({
                          apiPresetId: preset.id,
                          apiBaseUrl: preset.baseUrl,
                          apiModel: preset.defaultModel,
                        });
                        setApiModels([]);
                        setModelDrawerOpen(false);
                      }}
                    >
                      <ModelBrandIcon brand={brand} size={13} />
                      <span className="dv-engine-tab-label">
                        {shortApiPresetLabel(preset.id, preset.label)}
                      </span>
                    </button>
                  );
                })}
                <button
                  type="button"
                  className={`dv-api-refresh-btn${loadingApiModels ? ' is-spinning' : ''}`}
                  disabled={
                    generating || loadingApiModels || !effectiveApiBaseUrl
                  }
                  title="拉取该接口的可用模型列表"
                  aria-label="拉取可用模型"
                  onClick={() => void handleFetchApiModels()}
                >
                  <RefreshSvg size={12} />
                </button>
              </div>

              <div className="dv-api-model-bar">
                <span className="dv-model-brand-badge">
                  <ModelBrandIcon brand={apiModelBrand} size={13} />
                </span>
                <input
                  type="text"
                  className="dv-api-input"
                  aria-label="API 模型名称"
                  placeholder="输入模型名，如 gpt-4o / deepseek-chat"
                  value={prefs.apiModel || effectiveApiModel}
                  disabled={generating}
                  onChange={(ev) =>
                    onUpdatePrefs({ apiModel: ev.target.value })
                  }
                />
                {apiModels.length > 0 && (
                  <button
                    type="button"
                    className={`dv-api-list-toggle${modelDrawerOpen ? ' is-open' : ''}`}
                    disabled={generating}
                    onClick={() => setModelDrawerOpen((v) => !v)}
                  >
                    <span>{apiModels.length}</span>
                    <ChevronDownSvg
                      size={11}
                      className={`dv-chevron${modelDrawerOpen ? ' is-rotated' : ''}`}
                    />
                  </button>
                )}
              </div>

              {modelDrawerOpen && apiModels.length > 0 && (
                <div className="dv-model-drawer" role="listbox">
                  <div className="dv-family-list">
                    {apiModels.map((modelName) => {
                      const selected = effectiveApiModel === modelName;
                      const brand = resolveModelBrandKind(
                        modelName,
                        resolveModelBrandKind(prefs.apiPresetId, 'custom'),
                      );
                      return (
                        <button
                          key={modelName}
                          type="button"
                          role="option"
                          aria-selected={selected}
                          className={`dv-api-option-row${selected ? ' is-active' : ''}`}
                          onClick={() => {
                            onUpdatePrefs({ apiModel: modelName });
                            setModelDrawerOpen(false);
                          }}
                        >
                          <span className="dv-family-left">
                            <ModelBrandIcon brand={brand} size={13} />
                            <span className="dv-api-option-name">
                              {modelName}
                            </span>
                          </span>
                          {selected && <CheckSvg size={12} />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          )}
        </section>

        {/* 3. Stacked Interactive Mode Tool Dock */}
        {!sceneTarget && (
          <section className="dv-section" aria-label="交互形态">
            <div className="dv-section-head">
              <span className="dv-section-label">交互形态</span>
              <span
                className="dv-section-caption"
                title={activePresetMeta.summary}
              >
                {activePresetMeta.summary}
              </span>
            </div>

            <div
              className="dv-mode-tray"
              role="radiogroup"
              aria-label="选择交互形态"
              onMouseLeave={() => setHoveredPresetId(null)}
            >
              {DOC_VISUAL_PRESETS.map((preset) => {
                const active = prefs.preset === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={`dv-mode-tile${active ? ' is-active' : ''}`}
                    disabled={generating}
                    onMouseEnter={() => setHoveredPresetId(preset.id)}
                    onFocus={() => setHoveredPresetId(preset.id)}
                    onBlur={() => setHoveredPresetId(null)}
                    onClick={() => {
                      if (
                        existingVersion?.engine === 'sandbox-html' &&
                        usesLab(preset.id)
                      )
                        setRefineFromCurrent(false);
                      onUpdatePrefs({ preset: preset.id });
                    }}
                  >
                    <PresetModeIcon
                      preset={preset.id}
                      size={13}
                      className="dv-mode-icon"
                    />
                    <span className="dv-mode-label">{preset.label}</span>
                  </button>
                );
              })}
            </div>
          </section>
        )}

        <div className="dv-lab-info">
          <span>
            {sceneTarget
              ? sourceStale
                ? '原文已更新，请关闭后重新生成整版。'
                : '仅更新「' + sceneTarget.name + '」，其他场景保持不变。'
              : nativeLab
                ? '交互实验室 · 自动选择图示与推演方式'
                : '独立沙箱 · 保留自定义交互'}
          </span>
          {onLocalExample && !sceneTarget && (
            <button
              type="button"
              className="doc-visual-tool-btn"
              disabled={generating}
              onClick={onLocalExample}
            >
              本地循环示例
            </button>
          )}
        </div>
        {/* 4. Unified Command Composer (Corpus + Iterate + Prompt + Quick Directives) */}
        <section className="dv-composer" aria-label="微调指令与语料范围">
          <div className="dv-composer-bar">
            <button
              type="button"
              className={`dv-scope-pill${selectedLines.length > 0 ? ' is-filtered' : ''}${sectionsExpanded ? ' is-open' : ''}`}
              disabled={generating || selectableHeadings.length === 0}
              title={
                selectableHeadings.length === 0
                  ? `全文 ${docCharCount.toLocaleString()} 字`
                  : docCharCount > 8800 && selectedLines.length === 0
                    ? `全文 ${docCharCount.toLocaleString()} 字（超长文档自动提纯核心语料），点击按章节筛选`
                    : '点击按章节筛选语料范围'
              }
              onClick={() => {
                if (selectableHeadings.length > 0) {
                  setSectionsExpanded((v) => !v);
                }
              }}
            >
              <SectionListSvg size={12} />
              <span>
                {selectedLines.length > 0
                  ? `已选 ${selectedLines.length} 章`
                  : `全文 · ${formatCompactCharCount(docCharCount)}`}
              </span>
              {selectableHeadings.length > 0 && (
                <ChevronDownSvg
                  size={11}
                  className={`dv-chevron${sectionsExpanded ? ' is-rotated' : ''}`}
                />
              )}
            </button>

            {existingVersion && !sceneTarget && (
              <button
                type="button"
                role="switch"
                aria-checked={refineFromCurrent}
                className={`dv-iterate-pill${refineFromCurrent ? ' is-on' : ''}`}
                disabled={generating}
                title={
                  refineFromCurrent
                    ? '保留现有交互结构并增量微调，点击切换为全新生成'
                    : '丢弃旧版结构重新生成，点击切换为基于当前版本迭代'
                }
                onClick={() => setRefineFromCurrent((v) => !v)}
              >
                <LayersSvg size={12} />
                <span>{refineFromCurrent ? '增量迭代' : '全新生成'}</span>
                <span className="dv-switch-dot" aria-hidden="true" />
              </button>
            )}
          </div>

          {sectionsExpanded && selectableHeadings.length > 0 && (
            <div className="dv-section-shelf">
              {selectableHeadings.map((h) => {
                const checked = selectedLines.includes(h.lineIndex);
                return (
                  <button
                    key={h.lineIndex}
                    type="button"
                    className={`dv-section-chip${checked ? ' is-active' : ''}`}
                    disabled={generating}
                    onClick={() => toggleHeadingLine(h.lineIndex)}
                  >
                    {h.text}
                  </button>
                );
              })}
              {selectedLines.length > 0 && (
                <button
                  type="button"
                  className="dv-section-chip is-reset"
                  disabled={generating}
                  onClick={() => setSelectedLines([])}
                >
                  恢复全文
                </button>
              )}
            </div>
          )}

          <textarea
            id="doc-visual-instruction"
            className="dv-composer-input"
            rows={3}
            disabled={generating}
            placeholder={
              nativeLab
                ? '可以指定想对照的输入、需要展开的步骤或容易混淆的概念…'
                : existingVersion && refineFromCurrent
                  ? '描述要微调的交互细节（如：放慢步进、新增自定义输入、补全流程节点）…'
                  : '可选：补充想突出的核心概念、控件形态或可视化重点（留空自动设计）…'
            }
            value={instruction}
            onChange={(ev) => setInstruction(ev.target.value)}
            onKeyDown={(ev) => {
              if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') {
                ev.preventDefault();
                handleSubmit();
              }
            }}
          />

          <div className="dv-directive-bar">
            {directives.map((chip) => {
              const applied = instruction.includes(chip.text);
              return (
                <button
                  key={chip.id}
                  type="button"
                  className={`dv-directive-chip${applied ? ' is-applied' : ''}`}
                  disabled={generating}
                  title={chip.text}
                  onClick={() => toggleDirective(chip)}
                >
                  <span className="dv-directive-mark" aria-hidden="true">
                    {applied ? <CheckSvg size={10} /> : '+'}
                  </span>
                  <span>{chip.label}</span>
                </button>
              );
            })}
          </div>
        </section>

        {errorText && (
          <div className="doc-visual-error" role="alert">
            {errorText}
          </div>
        )}
      </div>

      {generating && preview?.length ? <LabPreview scenes={preview} /> : null}
      {/* 5. Crisp Software Footer */}
      <footer className="dv-foot">
        <div className="dv-foot-left">
          {generating ? (
            <span className="doc-visual-progress">
              <span className="doc-visual-pulse" aria-hidden="true" />
              <span>{progressText || '正在生成交互页面…'}</span>
            </span>
          ) : existingVersion && onDeleteVisual ? (
            <button
              type="button"
              className="dv-danger-btn"
              onClick={onDeleteVisual}
              title="移除当前文档已保存的交互视图"
            >
              <TrashSvg size={12} />
              <span>移除</span>
            </button>
          ) : (
            <span className="dv-kbd-hint">
              <kbd className="dv-kbd">Ctrl</kbd>
              <kbd className="dv-kbd">↵</kbd>
              <span>生成</span>
            </span>
          )}
        </div>

        <div className="dv-foot-actions">
          {generating ? (
            <button
              type="button"
              className="doc-visual-ghost-btn"
              onClick={onCancelGenerate}
            >
              取消
            </button>
          ) : (
            <>
              <button
                type="button"
                className="doc-visual-ghost-btn"
                onClick={onClose}
              >
                取消
              </button>
              <button
                type="button"
                className="doc-visual-primary-btn"
                disabled={!canSubmit}
                onClick={handleSubmit}
              >
                {sceneTarget
                  ? '重做此场景'
                  : existingVersion && refineFromCurrent
                    ? '应用微调'
                    : '生成交互视图'}
              </button>
            </>
          )}
        </div>
      </footer>
    </div>
  );
}
