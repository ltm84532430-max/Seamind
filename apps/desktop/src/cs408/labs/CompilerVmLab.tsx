import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  compileFullStack,
  FULLSTACK_PRESETS,
  simulateStackVm,
  type AsmMappedLine,
  type AstNode,
  type VmInstruction,
} from '../engines/fullstack-compiler';
import {
  COMPILER_LANGUAGES,
  compileMultiLangFullStack,
  transpileJackToLanguage,
  type CompilerLang,
} from '../engines/multi-lang-compiler';
import {
  IR_TARGETS,
  ISA_TARGETS,
  lowerVmToLlvmIr,
  lowerVmToPyBytecode,
  lowerVmToRiscV32,
  lowerVmToX86_64,
  type IrTargetId,
  type IsaTargetId,
  type TargetIrLine,
  type TargetIsaLine,
} from '../engines/multi-target-backend';
import {
  LabDivider,
  LabPaneHeader,
  LabPresetSelect,
  LabToolGroup,
} from '../components/LabChrome';

type QuadLayoutPreset = 'quad' | 'src-ir' | 'src-isa' | 'compact-parse';
type PlaySpeed = 0.5 | 1 | 2 | 4;

const LANG_DOT_COLOR: Record<CompilerLang, string> = {
  jack: '#10b981',
  python: '#3b82f6',
  c: '#64748b',
  cpp: '#6366f1',
  rust: '#ea580c',
  typescript: '#0284c7',
  r: '#8b5cf6',
};

const LAYOUT_PRESETS: ReadonlyArray<{
  id: QuadLayoutPreset;
  label: string;
  title: string;
}> = [
  { id: 'quad', label: '四栏', title: '源码 · 解析 · IR · 目标汇编 全景四栏' },
  {
    id: 'compact-parse',
    label: '三栏',
    title: '折叠语法解析，专注源码 → IR → 目标汇编',
  },
  {
    id: 'src-ir',
    label: '源+IR',
    title: '左右双栏对照高级源码与中间表示（VM / PyBC / LLVM）',
  },
  {
    id: 'src-isa',
    label: '源+汇编',
    title: '左右双栏对照高级源码与目标指令（Hack / RV32I / x86-64）',
  },
];

const AstTreeBranch = memo(function AstTreeBranch({
  node,
  depth,
  activeLine,
  onSelectLine,
}: {
  node: AstNode;
  depth: number;
  activeLine: number | null;
  onSelectLine: (line: number) => void;
}) {
  const isHl = activeLine !== null && node.sourceLine === activeLine;
  return (
    <div className="cs-ast-branch">
      <button
        type="button"
        className={`cs-ast-row${isHl ? ' is-hl' : ''}`}
        style={{ paddingLeft: 8 + depth * 12 }}
        onClick={() => onSelectLine(node.sourceLine)}
      >
        <span className="cs-ast-kind">{node.kind}</span>
        <code className="cs-ast-lbl">{node.label}</code>
        <span className="cs-ast-ln cs-mono">L{node.sourceLine}</span>
      </button>
      {node.children.map((ch) => (
        <AstTreeBranch
          key={ch.id}
          node={ch}
          depth={depth + 1}
          activeLine={activeLine}
          onSelectLine={onSelectLine}
        />
      ))}
    </div>
  );
});

const IrPaneBody = memo(function IrPaneBody({
  irTarget,
  vmLines,
  altIrLines,
  activeVmIndex,
  effectiveLine,
  effectiveVmIdx,
  onPickVm,
}: {
  irTarget: IrTargetId;
  vmLines: VmInstruction[];
  altIrLines: TargetIrLine[];
  activeVmIndex: number | null;
  effectiveLine: number | null;
  effectiveVmIdx: number | null;
  onPickVm: (vmIdx: number, sourceLine: number) => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (activeVmIndex === null || !scrollRef.current) return;
    const activeEl = scrollRef.current.querySelector<HTMLElement>('.is-exec');
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [activeVmIndex, irTarget]);

  if (irTarget === 'hack-vm') {
    return (
      <div className="cs-cc-scroll cs-mono" ref={scrollRef}>
        {vmLines.map((v) => {
          const isIp = activeVmIndex === v.index;
          const isLineMatch =
            effectiveLine !== null && v.sourceLine === effectiveLine;
          const isVmSel = effectiveVmIdx === v.index;
          return (
            <div
              key={v.index}
              className={`cs-cc-vm-row${isLineMatch ? ' is-hl' : ''}${isIp || isVmSel ? ' is-exec' : ''}`}
              onClick={() => onPickVm(v.index, v.sourceLine)}
            >
              <span className="cs-cc-ln">{isIp ? '▶' : v.index}</span>
              <span className="cs-cc-vm-txt">{v.text}</span>
              <span className="cs-ast-ln">L{v.sourceLine}</span>
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <div className="cs-cc-scroll cs-mono" ref={scrollRef}>
      {altIrLines.map((row) => {
        const isIp = activeVmIndex === row.vmIndex;
        const isLineMatch =
          effectiveLine !== null && row.sourceLine === effectiveLine;
        const isVmSel = effectiveVmIdx === row.vmIndex;
        return (
          <div
            key={row.index}
            className={`cs-cc-vm-row${isLineMatch ? ' is-hl' : ''}${isIp || isVmSel ? ' is-exec' : ''}`}
            onClick={() => onPickVm(row.vmIndex, row.sourceLine)}
          >
            <span className="cs-cc-ln">{isIp ? '▶' : row.gutter}</span>
            <span className="cs-cc-vm-txt" title={row.meta ?? row.text}>
              {row.text}
              {row.meta && <em className="cs-cc-ir-meta"> {row.meta}</em>}
            </span>
            <span className="cs-ast-ln">L{row.sourceLine}</span>
          </div>
        );
      })}
    </div>
  );
});

const IsaPaneBody = memo(function IsaPaneBody({
  isaTarget,
  asmLines,
  altIsaLines,
  effectiveVmIdx,
  effectiveLine,
  expandedAll,
  onExpandAll,
  onPickVm,
}: {
  isaTarget: IsaTargetId;
  asmLines: AsmMappedLine[];
  altIsaLines: TargetIsaLine[];
  effectiveVmIdx: number | null;
  effectiveLine: number | null;
  expandedAll: boolean;
  onExpandAll: () => void;
  onPickVm: (vmIdx: number, sourceLine: number) => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const cap = expandedAll ? Infinity : 280;

  useEffect(() => {
    if (effectiveVmIdx === null || !scrollRef.current) return;
    const activeEl = scrollRef.current.querySelector<HTMLElement>('.is-exec');
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [effectiveVmIdx, isaTarget]);

  if (isaTarget === 'hack-asm') {
    const visible = asmLines.slice(0, cap);
    const hiddenCount = Math.max(0, asmLines.length - visible.length);
    return (
      <div className="cs-cc-scroll cs-mono" ref={scrollRef}>
        {visible.map((a) => {
          const isVmMatch =
            effectiveVmIdx !== null && a.vmIndex === effectiveVmIdx;
          const isLineMatch =
            effectiveVmIdx === null &&
            effectiveLine !== null &&
            a.sourceLine === effectiveLine;
          return (
            <div
              key={a.asmIndex}
              className={`cs-cc-asm-row${isVmMatch ? ' is-exec' : isLineMatch ? ' is-hl' : ''}`}
              onClick={() => onPickVm(a.vmIndex, a.sourceLine)}
            >
              <span className="cs-cc-ln">
                {a.romPc !== null ? a.romPc : '·'}
              </span>
              <span className="cs-cc-asm-txt">{a.text}</span>
              <span className="cs-cc-bin-txt">{a.binary ?? ''}</span>
            </div>
          );
        })}
        {hiddenCount > 0 && (
          <button
            type="button"
            className="cs-cc-load-more"
            onClick={onExpandAll}
          >
            展开剩余 {hiddenCount} 行机器码…
          </button>
        )}
      </div>
    );
  }

  const visible = altIsaLines.slice(0, cap);
  const hiddenCount = Math.max(0, altIsaLines.length - visible.length);
  return (
    <div className="cs-cc-scroll cs-mono" ref={scrollRef}>
      {visible.map((a) => {
        const isVmMatch =
          effectiveVmIdx !== null && a.vmIndex === effectiveVmIdx;
        const isLineMatch =
          effectiveVmIdx === null &&
          effectiveLine !== null &&
          a.sourceLine === effectiveLine;
        return (
          <div
            key={a.index}
            className={`cs-cc-asm-row${a.isLabel ? ' is-label' : ''}${isVmMatch ? ' is-exec' : isLineMatch ? ' is-hl' : ''}`}
            onClick={() => onPickVm(a.vmIndex, a.sourceLine)}
          >
            <span className="cs-cc-ln cs-cc-addr">{a.addr}</span>
            <span className="cs-cc-asm-txt">{a.text}</span>
            <span className="cs-cc-bin-txt">{a.encoding}</span>
          </div>
        );
      })}
      {hiddenCount > 0 && (
        <button type="button" className="cs-cc-load-more" onClick={onExpandAll}>
          展开剩余 {hiddenCount} 行指令…
        </button>
      )}
    </div>
  );
});

export function CompilerVmLab() {
  const [presetId, setPresetId] = useState(FULLSTACK_PRESETS[0].id);
  const [source, setSource] = useState(FULLSTACK_PRESETS[0].code);
  const [viewLang, setViewLang] = useState<CompilerLang>('jack');
  const [langMode, setLangMode] = useState<'mirror' | 'direct'>('mirror');
  const [directSource, setDirectSource] = useState('');
  const [debouncedSource, setDebouncedSource] = useState(source);
  const [debouncedDirect, setDebouncedDirect] = useState('');
  const [showLoweredIr, setShowLoweredIr] = useState(false);
  const [editingCode, setEditingCode] = useState(false);
  const [langMenuOpen, setLangMenuOpen] = useState(false);

  // Stacked pane tabs & M3 targets
  const [pane2Tab, setPane2Tab] = useState<'ast' | 'symbols' | 'tokens'>('ast');
  const [irTarget, setIrTarget] = useState<IrTargetId>('hack-vm');
  const [isaTarget, setIsaTarget] = useState<IsaTargetId>('hack-asm');
  const [layoutPreset, setLayoutPreset] = useState<QuadLayoutPreset>('quad');
  const [focusedPane, setFocusedPane] = useState<null | 1 | 2 | 3 | 4>(null);
  const [isaExpandedAll, setIsaExpandedAll] = useState(false);

  // VM runtime drawer & playback controls
  const [selectedLine, setSelectedLine] = useState<number | null>(4);
  const [selectedVmIdx, setSelectedVmIdx] = useState<number | null>(null);
  const [vmStep, setVmStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [playSpeed, setPlaySpeed] = useState<PlaySpeed>(1);
  const [benchCollapsed, setBenchCollapsed] = useState(false);
  const [benchTab, setBenchTab] = useState<'all' | 'frames' | 'stack' | 'heap'>(
    'all',
  );

  const langMenuRef = useRef<HTMLDivElement>(null);

  // Close language popover on outside click
  useEffect(() => {
    if (!langMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (!langMenuRef.current?.contains(e.target as Node)) {
        setLangMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [langMenuOpen]);

  // Debounce compilation by 140ms while typing so keystrokes stay 60fps smooth
  useEffect(() => {
    if (!editingCode) {
      setDebouncedSource(source);
      return;
    }
    const id = window.setTimeout(() => setDebouncedSource(source), 140);
    return () => window.clearTimeout(id);
  }, [source, editingCode]);

  useEffect(() => {
    if (!editingCode) {
      setDebouncedDirect(directSource);
      return;
    }
    const id = window.setTimeout(() => setDebouncedDirect(directSource), 140);
    return () => window.clearTimeout(id);
  }, [directSource, editingCode]);

  const activeLangMeta = useMemo(
    () =>
      COMPILER_LANGUAGES.find((l) => l.id === viewLang) ??
      COMPILER_LANGUAGES[0],
    [viewLang],
  );

  const mirrored = useMemo(
    () =>
      langMode === 'mirror' && viewLang !== 'jack'
        ? transpileJackToLanguage(debouncedSource, viewLang)
        : null,
    [langMode, viewLang, debouncedSource],
  );

  const compiled = useMemo(() => {
    if (langMode === 'direct' && viewLang !== 'jack') {
      return compileMultiLangFullStack(debouncedDirect, viewLang);
    }
    return {
      ...compileFullStack(debouncedSource),
      language: 'jack' as CompilerLang,
      loweredJack: debouncedSource,
    };
  }, [langMode, viewLang, debouncedSource, debouncedDirect]);

  // Lazy M3 target compilation: only computes the actively selected backend!
  const altIrLines = useMemo<TargetIrLine[]>(() => {
    if (!compiled.ok || irTarget === 'hack-vm') return [];
    if (irTarget === 'py-bytecode')
      return lowerVmToPyBytecode(compiled.vmLines);
    return lowerVmToLlvmIr(compiled.vmLines);
  }, [compiled, irTarget]);

  const altIsaLines = useMemo<TargetIsaLine[]>(() => {
    if (!compiled.ok || isaTarget === 'hack-asm') return [];
    if (isaTarget === 'riscv32') return lowerVmToRiscV32(compiled.vmLines);
    return lowerVmToX86_64(compiled.vmLines);
  }, [compiled, isaTarget]);

  const vmTrace = useMemo(
    () => (compiled.ok ? simulateStackVm(compiled.vmLines, 260) : []),
    [compiled],
  );

  const maxStep = Math.max(0, vmTrace.length - 1);
  const clampedStep = Math.min(vmStep, maxStep);
  const curSnap = vmTrace[clampedStep] ?? null;

  useEffect(() => {
    if (!playing) return;
    if (clampedStep >= maxStep) {
      setPlaying(false);
      return;
    }
    const intervalMs = Math.max(85, Math.round(440 / playSpeed));
    const id = window.setInterval(() => {
      setVmStep((s) => (s < maxStep ? s + 1 : s));
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [playing, clampedStep, maxStep, playSpeed]);

  // Keyboard shortcuts for crisp debugging (Space = play/pause, ←/→ = step, R = reset)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'TEXTAREA' || tag === 'INPUT' || tag === 'SELECT') return;
      if (e.key === ' ' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (vmTrace.length > 1) {
          e.preventDefault();
          setSelectedLine(null);
          setSelectedVmIdx(null);
          setPlaying((v) => !v);
        }
      } else if (e.key === 'ArrowRight' && !e.ctrlKey && !e.metaKey) {
        if (clampedStep < maxStep) {
          e.preventDefault();
          setPlaying(false);
          setSelectedLine(null);
          setSelectedVmIdx(null);
          setVmStep((s) => Math.min(maxStep, s + 1));
        }
      } else if (e.key === 'ArrowLeft' && !e.ctrlKey && !e.metaKey) {
        if (clampedStep > 0) {
          e.preventDefault();
          setPlaying(false);
          setSelectedLine(null);
          setSelectedVmIdx(null);
          setVmStep((s) => Math.max(0, s - 1));
        }
      } else if ((e.key === 'r' || e.key === 'R') && !e.ctrlKey && !e.metaKey) {
        setPlaying(false);
        setSelectedLine(null);
        setSelectedVmIdx(null);
        setVmStep(0);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [vmTrace.length, clampedStep, maxStep]);

  const effectiveLine = selectedLine ?? (curSnap ? curSnap.sourceLine : null);
  const effectiveVmIdx = selectedVmIdx ?? (curSnap ? curSnap.vmIndex : null);

  const displayedCodeLines = useMemo<
    Array<{ displayLine: number; text: string; originLine: number }>
  >(() => {
    if (langMode === 'direct' && viewLang !== 'jack') {
      if (showLoweredIr) {
        return compiled.loweredJack.split(/\r?\n/).map((text, idx) => ({
          displayLine: idx + 1,
          text,
          originLine: idx + 1,
        }));
      }
      return directSource.split(/\r?\n/).map((text, idx) => ({
        displayLine: idx + 1,
        text,
        originLine: idx + 1,
      }));
    }
    if (mirrored && mirrored.ok) {
      return mirrored.lines.map((l) => ({
        displayLine: l.line,
        text: l.text,
        originLine: l.originLine,
      }));
    }
    return source.split(/\r?\n/).map((text, idx) => ({
      displayLine: idx + 1,
      text,
      originLine: idx + 1,
    }));
  }, [
    langMode,
    viewLang,
    showLoweredIr,
    compiled.loweredJack,
    directSource,
    mirrored,
    source,
  ]);

  const selectLanguage = useCallback(
    (nextLang: CompilerLang) => {
      setPlaying(false);
      setShowLoweredIr(false);
      setLangMenuOpen(false);
      if (nextLang === viewLang) return;
      if (nextLang === 'jack') {
        setViewLang('jack');
        setLangMode('mirror');
        setEditingCode(false);
        setSelectedLine(null);
        setSelectedVmIdx(null);
        setVmStep(0);
        return;
      }
      setViewLang(nextLang);
      setLangMode('mirror');
      setEditingCode(false);
      setSelectedLine(null);
      setSelectedVmIdx(null);
    },
    [viewLang],
  );

  const enterDirectEdit = useCallback(() => {
    setLangMenuOpen(false);
    if (viewLang === 'jack') {
      setEditingCode((v) => !v);
      return;
    }
    if (langMode === 'mirror') {
      const seed = mirrored?.ok ? mirrored.code : '';
      setDirectSource(seed);
      setDebouncedDirect(seed);
      setLangMode('direct');
      setShowLoweredIr(false);
      setEditingCode(true);
      setPlaying(false);
      setVmStep(0);
      setSelectedLine(null);
      setSelectedVmIdx(null);
    } else {
      setEditingCode((v) => !v);
    }
  }, [viewLang, langMode, mirrored]);

  const handleSelectLine = useCallback((line: number) => {
    setSelectedLine(line);
    setSelectedVmIdx(null);
  }, []);

  const handlePickVm = useCallback((vmIdx: number, sourceLine: number) => {
    setSelectedVmIdx(vmIdx);
    setSelectedLine(sourceLine);
  }, []);

  const presetOptions = useMemo(() => {
    const base = FULLSTACK_PRESETS.map((p) => ({
      id: p.id,
      label: p.title,
      meta: p.badge,
      title: p.description,
    }));
    if (presetId === 'custom') {
      return [{ id: 'custom', label: '自定义程序' }, ...base];
    }
    return base;
  }, [presetId]);

  const showPane = (n: 1 | 2 | 3 | 4) => {
    if (focusedPane !== null) return focusedPane === n;
    if (layoutPreset === 'quad') return true;
    if (layoutPreset === 'compact-parse') return n !== 2;
    if (layoutPreset === 'src-ir') return n === 1 || n === 3;
    return n === 1 || n === 4;
  };

  const quadGridClass =
    focusedPane !== null
      ? 'is-focused-single'
      : layoutPreset === 'compact-parse'
        ? 'is-tri'
        : layoutPreset === 'src-ir' || layoutPreset === 'src-isa'
          ? 'is-dual'
          : 'is-quad';

  const activeIrCount =
    irTarget === 'hack-vm' ? compiled.vmLines.length : altIrLines.length;
  const activeIsaCount =
    isaTarget === 'hack-asm'
      ? compiled.hackInstructions.length
      : altIsaLines.filter((r) => !r.isLabel).length;

  return (
    <div className="cs-cc-root">
      {/* Unified 36px Command Bar with Stacked Preset, Layout & VM Playback */}
      <div className="cs-cmdbar">
        <div className="cs-cmdbar-left">
          <LabPresetSelect
            label="程序"
            value={presetId}
            options={presetOptions}
            onChange={(id) => {
              const found = FULLSTACK_PRESETS.find((p) => p.id === id);
              if (!found) return;
              setPlaying(false);
              setPresetId(found.id);
              setSource(found.code);
              setDebouncedSource(found.code);
              setLangMode('mirror');
              setShowLoweredIr(false);
              setEditingCode(false);
              setIsaExpandedAll(false);
              setVmStep(0);
              setSelectedLine(null);
              setSelectedVmIdx(null);
            }}
          />

          <LabDivider />

          <LabToolGroup>
            {LAYOUT_PRESETS.map((lp) => (
              <button
                key={lp.id}
                type="button"
                className={
                  focusedPane === null && layoutPreset === lp.id ? 'is-on' : ''
                }
                title={lp.title}
                onClick={() => {
                  setFocusedPane(null);
                  setLayoutPreset(lp.id);
                }}
              >
                {lp.label}
              </button>
            ))}
          </LabToolGroup>

          {curSnap && curSnap.outputs.length > 0 && (
            <>
              <LabDivider />
              <span className="cs-verdict is-hit cs-mono">
                OUT [{curSnap.outputs.join(', ')}]
              </span>
            </>
          )}
        </div>

        <div className="cs-cmdbar-right">
          <div className="cs-cc-scrubber-wrap" title="拖动快速定位 VM 执行步">
            <input
              type="range"
              className="cs-cc-scrubber"
              min={0}
              max={maxStep}
              value={clampedStep}
              disabled={maxStep <= 0}
              aria-label="VM 执行进度滑块"
              onChange={(e) => {
                setPlaying(false);
                setSelectedLine(null);
                setSelectedVmIdx(null);
                setVmStep(Number(e.target.value));
              }}
            />
            <span className="cs-mono cs-muted cs-cc-step-readout">
              {vmTrace.length ? clampedStep + 1 : 0}/{vmTrace.length}
            </span>
          </div>

          <button
            type="button"
            className="cs-mini-btn cs-mono"
            title="切换自动步进倍速"
            onClick={() => {
              const order: PlaySpeed[] = [0.5, 1, 2, 4];
              setPlaySpeed(
                order[(order.indexOf(playSpeed) + 1) % order.length],
              );
            }}
          >
            {playSpeed}×
          </button>

          <LabToolGroup>
            <button
              type="button"
              title="重置 (R)"
              onClick={() => {
                setPlaying(false);
                setSelectedLine(null);
                setSelectedVmIdx(null);
                setVmStep(0);
              }}
            >
              重置
            </button>
            <button
              type="button"
              title="上一步 (←)"
              disabled={clampedStep <= 0}
              onClick={() => {
                setPlaying(false);
                setSelectedLine(null);
                setSelectedVmIdx(null);
                setVmStep((s) => Math.max(0, s - 1));
              }}
            >
              ◀
            </button>
            <button
              type="button"
              title="下一步 (→)"
              disabled={clampedStep >= maxStep}
              onClick={() => {
                setPlaying(false);
                setSelectedLine(null);
                setSelectedVmIdx(null);
                setVmStep((s) => Math.min(maxStep, s + 1));
              }}
            >
              ▶
            </button>
          </LabToolGroup>

          <button
            type="button"
            className="cs-primary-btn"
            title="运行 / 暂停 (Space)"
            disabled={vmTrace.length <= 1}
            onClick={() => {
              setSelectedLine(null);
              setSelectedVmIdx(null);
              if (clampedStep >= maxStep) setVmStep(0);
              setPlaying((v) => !v);
            }}
          >
            {playing ? '暂停' : '运行 VM'}
          </button>
        </div>
      </div>

      {!compiled.ok && (
        <div className="cs-dock-error">编译错误：{compiled.error}</div>
      )}

      {/* Docked Multi-Column Synchronized Compilation Pipeline */}
      <div className={`cs-cc-quad ${quadGridClass}`}>
        {showPane(1) && (
          <section className="cs-cc-pane">
            <LabPaneHeader
              title="1 · 源码"
              actions={
                <div className="cs-cc-pane1-actions">
                  {/* Stacked Language & Mode Popover */}
                  <div className="cs-cc-lang-popwrap" ref={langMenuRef}>
                    <button
                      type="button"
                      className={`cs-cc-lang-pill${langMenuOpen ? ' is-open' : ''}`}
                      aria-haspopup="menu"
                      aria-expanded={langMenuOpen}
                      title={`${activeLangMeta.label}（${activeLangMeta.ext}）— ${activeLangMeta.subsetNote}`}
                      onClick={() => setLangMenuOpen((v) => !v)}
                    >
                      <span
                        className="cs-cc-lang-dot"
                        style={{ background: LANG_DOT_COLOR[viewLang] }}
                      />
                      <span>{activeLangMeta.label}</span>
                      {viewLang !== 'jack' && (
                        <small>{langMode === 'direct' ? '直编' : '对照'}</small>
                      )}
                      <span className="cs-cc-caret">▾</span>
                    </button>

                    {langMenuOpen && (
                      <div
                        className="cs-cc-lang-popover"
                        role="menu"
                        aria-label="源码语言与编译模式"
                      >
                        <div className="cs-cc-pop-kicker">
                          选择语言（M1 / M2）
                        </div>
                        <div className="cs-cc-pop-grid">
                          {COMPILER_LANGUAGES.map((l) => (
                            <button
                              key={l.id}
                              type="button"
                              role="menuitemradio"
                              aria-checked={viewLang === l.id}
                              className={`cs-cc-pop-item${viewLang === l.id ? ' is-active' : ''}`}
                              title={l.subsetNote}
                              onClick={() => selectLanguage(l.id)}
                            >
                              <span
                                className="cs-cc-lang-dot"
                                style={{ background: LANG_DOT_COLOR[l.id] }}
                              />
                              <span>{l.label}</span>
                              <small className="cs-mono">{l.ext}</small>
                            </button>
                          ))}
                        </div>
                        {viewLang !== 'jack' && (
                          <div className="cs-cc-pop-footer">
                            <button
                              type="button"
                              className={langMode === 'mirror' ? 'is-on' : ''}
                              onClick={() => {
                                setLangMode('mirror');
                                setShowLoweredIr(false);
                                setEditingCode(false);
                                setLangMenuOpen(false);
                              }}
                            >
                              M1 对照转换
                            </button>
                            <button
                              type="button"
                              className={langMode === 'direct' ? 'is-on' : ''}
                              onClick={enterDirectEdit}
                            >
                              M2 源码直编
                            </button>
                            {langMode === 'direct' && (
                              <button
                                type="button"
                                className={showLoweredIr ? 'is-on' : ''}
                                onClick={() => {
                                  setShowLoweredIr((v) => !v);
                                  setLangMenuOpen(false);
                                }}
                              >
                                {showLoweredIr ? '回看原码' : '看 Jack IR'}
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    className={`cs-mini-btn${editingCode ? ' is-on' : ''}`}
                    title={
                      viewLang === 'jack'
                        ? '编辑 Jack 源码'
                        : langMode === 'mirror'
                          ? `进入 ${activeLangMeta.label} 直编模式`
                          : editingCode
                            ? '退出编辑查看高亮联动'
                            : `编辑 ${activeLangMeta.label} 源码`
                    }
                    onClick={enterDirectEdit}
                  >
                    {editingCode
                      ? '完成'
                      : viewLang === 'jack'
                        ? '编辑'
                        : '直编'}
                  </button>

                  <button
                    type="button"
                    className={`cs-cc-focus-btn${focusedPane === 1 ? ' is-on' : ''}`}
                    title={
                      focusedPane === 1 ? '恢复多栏布局' : '专注最大化本栏'
                    }
                    onClick={() => setFocusedPane((p) => (p === 1 ? null : 1))}
                  >
                    {focusedPane === 1 ? '⤡' : '⤢'}
                  </button>
                </div>
              }
            />
            {mirrored && !mirrored.ok && (
              <div className="cs-cc-lang-warn">转换失败：{mirrored.error}</div>
            )}
            {editingCode && !showLoweredIr ? (
              <textarea
                className="cs-dock-textarea"
                spellCheck={false}
                aria-label={`${activeLangMeta.label} 语言编辑器`}
                value={
                  langMode === 'direct' && viewLang !== 'jack'
                    ? directSource
                    : source
                }
                onChange={(e) => {
                  setPlaying(false);
                  if (langMode === 'direct' && viewLang !== 'jack') {
                    setDirectSource(e.target.value);
                  } else {
                    setPresetId('custom');
                    setSource(e.target.value);
                  }
                  setVmStep(0);
                }}
              />
            ) : (
              <div className="cs-cc-scroll cs-mono">
                {displayedCodeLines.map((ln) => {
                  const isExec = curSnap?.sourceLine === ln.originLine;
                  const isSel = effectiveLine === ln.originLine;
                  return (
                    <div
                      key={ln.displayLine}
                      className={`cs-cc-code-row${isSel ? ' is-hl' : ''}${isExec ? ' is-exec' : ''}`}
                      onClick={() => handleSelectLine(ln.originLine)}
                    >
                      <span className="cs-cc-ln">{ln.displayLine}</span>
                      <pre className="cs-cc-pre">{ln.text || ' '}</pre>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {showPane(2) && (
          <section className="cs-cc-pane">
            <LabPaneHeader
              title="2 · 语法解析"
              actions={
                <div className="cs-cc-pane1-actions">
                  <LabToolGroup>
                    <button
                      type="button"
                      className={pane2Tab === 'ast' ? 'is-on' : ''}
                      onClick={() => setPane2Tab('ast')}
                    >
                      AST
                    </button>
                    <button
                      type="button"
                      className={pane2Tab === 'symbols' ? 'is-on' : ''}
                      onClick={() => setPane2Tab('symbols')}
                    >
                      符号表
                    </button>
                    <button
                      type="button"
                      className={pane2Tab === 'tokens' ? 'is-on' : ''}
                      onClick={() => setPane2Tab('tokens')}
                    >
                      Tokens
                    </button>
                  </LabToolGroup>
                  <button
                    type="button"
                    className={`cs-cc-focus-btn${focusedPane === 2 ? ' is-on' : ''}`}
                    title={
                      focusedPane === 2 ? '恢复多栏布局' : '专注最大化本栏'
                    }
                    onClick={() => setFocusedPane((p) => (p === 2 ? null : 2))}
                  >
                    {focusedPane === 2 ? '⤡' : '⤢'}
                  </button>
                </div>
              }
            />

            <div className="cs-cc-scroll">
              {pane2Tab === 'ast' && compiled.ast && (
                <AstTreeBranch
                  node={compiled.ast}
                  depth={0}
                  activeLine={effectiveLine}
                  onSelectLine={handleSelectLine}
                />
              )}

              {pane2Tab === 'symbols' && (
                <table className="cs-data-table cs-dock-table">
                  <thead>
                    <tr>
                      <th>作用域</th>
                      <th>名称</th>
                      <th>类型</th>
                      <th>段#</th>
                    </tr>
                  </thead>
                  <tbody>
                    {compiled.symbols.map((s, i) => (
                      <tr key={`${s.scope}-${s.name}-${i}`}>
                        <td className="cs-mono cs-muted">{s.scope}</td>
                        <td className="cs-mono">
                          <strong>{s.name}</strong>
                        </td>
                        <td className="cs-mono">{s.type}</td>
                        <td className="cs-mono">
                          {s.kind} {s.index}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              {pane2Tab === 'tokens' && (
                <div className="cs-token-cloud">
                  {compiled.tokens.map((tok, i) => (
                    <button
                      key={i}
                      type="button"
                      className={`cs-token-chip is-${tok.kind}${effectiveLine === tok.line ? ' is-hl' : ''}`}
                      onClick={() => handleSelectLine(tok.line)}
                    >
                      <code>{tok.value}</code>
                      <small>L{tok.line}</small>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </section>
        )}

        {showPane(3) && (
          <section className="cs-cc-pane">
            <LabPaneHeader
              title="3 · 中间表示"
              meta={`${activeIrCount}`}
              actions={
                <div className="cs-cc-pane1-actions">
                  <LabToolGroup>
                    {IR_TARGETS.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        className={irTarget === t.id ? 'is-on' : ''}
                        title={`${t.label}（${t.badge}）— ${t.description}`}
                        onClick={() => setIrTarget(t.id)}
                      >
                        {t.shortLabel}
                      </button>
                    ))}
                  </LabToolGroup>
                  <button
                    type="button"
                    className={`cs-cc-focus-btn${focusedPane === 3 ? ' is-on' : ''}`}
                    title={
                      focusedPane === 3 ? '恢复多栏布局' : '专注最大化本栏'
                    }
                    onClick={() => setFocusedPane((p) => (p === 3 ? null : 3))}
                  >
                    {focusedPane === 3 ? '⤡' : '⤢'}
                  </button>
                </div>
              }
            />
            <IrPaneBody
              irTarget={irTarget}
              vmLines={compiled.vmLines}
              altIrLines={altIrLines}
              activeVmIndex={curSnap?.vmIndex ?? null}
              effectiveLine={effectiveLine}
              effectiveVmIdx={effectiveVmIdx}
              onPickVm={handlePickVm}
            />
          </section>
        )}

        {showPane(4) && (
          <section className="cs-cc-pane">
            <LabPaneHeader
              title="4 · 目标汇编"
              meta={`${activeIsaCount}`}
              actions={
                <div className="cs-cc-pane1-actions">
                  <LabToolGroup>
                    {ISA_TARGETS.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        className={isaTarget === t.id ? 'is-on' : ''}
                        title={`${t.label}（${t.badge}）— ${t.description}`}
                        onClick={() => {
                          setIsaTarget(t.id);
                          setIsaExpandedAll(false);
                        }}
                      >
                        {t.shortLabel}
                      </button>
                    ))}
                  </LabToolGroup>
                  <button
                    type="button"
                    className={`cs-cc-focus-btn${focusedPane === 4 ? ' is-on' : ''}`}
                    title={
                      focusedPane === 4 ? '恢复多栏布局' : '专注最大化本栏'
                    }
                    onClick={() => setFocusedPane((p) => (p === 4 ? null : 4))}
                  >
                    {focusedPane === 4 ? '⤡' : '⤢'}
                  </button>
                </div>
              }
            />
            <IsaPaneBody
              isaTarget={isaTarget}
              asmLines={compiled.asmLines}
              altIsaLines={altIsaLines}
              effectiveVmIdx={effectiveVmIdx}
              effectiveLine={effectiveLine}
              expandedAll={isaExpandedAll}
              onExpandAll={() => setIsaExpandedAll(true)}
              onPickVm={handlePickVm}
            />
          </section>
        )}
      </div>

      {/* Collapsible Bottom Docked Stack VM Runtime Bench */}
      <div className={`cs-vm-bench${benchCollapsed ? ' is-collapsed' : ''}`}>
        <div className="cs-vm-bench-bar">
          <button
            type="button"
            className="cs-vm-collapse-btn"
            aria-expanded={!benchCollapsed}
            onClick={() => setBenchCollapsed((v) => !v)}
          >
            <span className="cs-cc-caret">{benchCollapsed ? '▸' : '▾'}</span>
            <strong>栈式虚拟机运行时</strong>
          </button>

          {curSnap && <span className="cs-vm-note">{curSnap.note}</span>}

          <div className="cs-vm-bar-right">
            {!benchCollapsed && (
              <LabToolGroup>
                {(
                  [
                    ['all', '全景'],
                    ['frames', `栈帧 ${curSnap?.frames.length ?? 0}`],
                    ['stack', `栈 ${curSnap?.stack.length ?? 0}`],
                    ['heap', `堆 ${curSnap?.heap.length ?? 0}`],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    className={benchTab === id ? 'is-on' : ''}
                    onClick={() => setBenchTab(id)}
                  >
                    {label}
                  </button>
                ))}
              </LabToolGroup>
            )}

            {curSnap && (
              <div className="cs-kpi-inline">
                <span>
                  SP <strong>{curSnap.sp}</strong>
                </span>
                <span>
                  LCL <strong>{curSnap.lcl}</strong>
                </span>
                <span>
                  ARG <strong>{curSnap.arg}</strong>
                </span>
                <span>
                  THIS <strong>{curSnap.thisPtr}</strong>
                </span>
                <span>
                  THAT <strong>{curSnap.thatPtr}</strong>
                </span>
              </div>
            )}
          </div>
        </div>

        {!benchCollapsed && (
          <div
            className={`cs-vm-bench-grid${benchTab !== 'all' ? ' is-single' : ''}`}
          >
            {(benchTab === 'all' || benchTab === 'frames') && (
              <div className="cs-vm-box">
                <div className="cs-subhead-bar">
                  <span>调用栈帧</span>
                  <span className="cs-mono">{curSnap?.frames.length ?? 0}</span>
                </div>
                <div className="cs-vm-frames">
                  {(curSnap?.frames ?? []).map((f, i) => (
                    <div
                      key={`${f.funcName}-${i}`}
                      className={`cs-vm-frame-chip${i === (curSnap?.frames.length ?? 1) - 1 ? ' is-top' : ''}`}
                    >
                      <strong className="cs-mono">{f.funcName}</strong>
                      <span className="cs-mono cs-muted">
                        a:{f.argCount} l:{f.localCount}
                        {f.returnAddr >= 0 ? ` @${f.returnAddr}` : ''}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {(benchTab === 'all' || benchTab === 'stack') && (
              <div className="cs-vm-box">
                <div className="cs-subhead-bar">
                  <span>栈内存 RAM[256..SP-1]</span>
                  <span className="cs-mono">{curSnap?.stack.length ?? 0}</span>
                </div>
                <div className="cs-vm-stack-strip">
                  {(curSnap?.stack ?? []).length === 0 ? (
                    <span className="cs-muted">栈空 (SP=256)</span>
                  ) : (
                    (curSnap?.stack ?? [])
                      .slice(benchTab === 'stack' ? -48 : -18)
                      .map((slot) => (
                        <div
                          key={slot.addr}
                          className={`cs-vm-slot${slot.tag ? ' is-marked' : ''}`}
                        >
                          <small className="cs-mono">
                            {slot.addr}
                            {slot.tag ? ` ${slot.tag}` : ''}
                          </small>
                          <strong className="cs-mono">{slot.value}</strong>
                        </div>
                      ))
                  )}
                </div>
              </div>
            )}

            {(benchTab === 'all' || benchTab === 'heap') && (
              <div className="cs-vm-box">
                <div className="cs-subhead-bar">
                  <span>对象堆 Heap[2048..]</span>
                  <span className="cs-mono">{curSnap?.heap.length ?? 0}</span>
                </div>
                <div className="cs-vm-stack-strip">
                  {(curSnap?.heap ?? []).length === 0 ? (
                    <span className="cs-muted">尚未分配对象</span>
                  ) : (
                    (curSnap?.heap ?? []).map((h) => (
                      <div
                        key={h.addr}
                        className={`cs-vm-slot${curSnap && curSnap.thisPtr === h.addr ? ' is-marked' : ''}`}
                      >
                        <small className="cs-mono">
                          @{h.addr}
                          {curSnap && curSnap.thisPtr === h.addr ? ' THIS' : ''}
                        </small>
                        <strong className="cs-mono">{h.value}</strong>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
