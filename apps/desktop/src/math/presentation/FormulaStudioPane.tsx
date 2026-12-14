import { useEffect, useMemo, useRef, useState } from 'react';
import katex from 'katex';
import type { FormulaParameterItem } from '../domain/math-studio-types';
import { extractFreeParameters } from '../solvers/formula-interpreter';
import {
  createSceneObjectByKind,
  getMathScenePresets,
  MATH_OBJECT_KIND_BY_ID,
  MATH_OBJECT_KIND_LIST,
  type MathCoordinateView,
  type MathObjectKind,
  type MathSceneObject,
  type MathScenePreset,
} from '../scene-graph/math-scene-types';
import type { EvaluatedMathScene } from '../scene-graph/math-scene-evaluator';
import { ObjectInspectorDrawer } from './ObjectInspectorDrawer';
import {
  MathSymbolPopover,
  type MathSymbolInsertPayload,
} from './MathSymbolPopover';
import { ScrubNumber } from './ScrubNumber';

export interface FormulaStudioPaneProps {
  objects: MathSceneObject[];
  view: MathCoordinateView;
  params: FormulaParameterItem[];
  evaluatedScene: EvaluatedMathScene;
  onChangeObjects: (next: MathSceneObject[]) => void;
  onChangeView: (next: MathCoordinateView) => void;
  onChangeParams: (next: FormulaParameterItem[]) => void;
  onComposeStoryDeck: () => void;
  onSendToPython: () => void;
}

const LATEX_SLASH_COMPLETIONS: ReadonlyArray<{
  cmd: string;
  snippet: string;
  desc: string;
}> = [
  { cmd: '\\sin', snippet: 'sin(x)', desc: '正弦' },
  { cmd: '\\cos', snippet: 'cos(x)', desc: '余弦' },
  { cmd: '\\frac', snippet: '\\frac{1}{x}', desc: '分式' },
  { cmd: '\\sqrt', snippet: '\\sqrt{x^2 + 1}', desc: '根式' },
  {
    cmd: '\\sum',
    snippet: 'sum(k=1..7, sin((2*k-1)*x)/(2*k-1))',
    desc: '级数和',
  },
  { cmd: '\\pi', snippet: 'pi', desc: '圆周率 π' },
  { cmd: '\\theta', snippet: 'theta', desc: '极角 θ' },
];

const ADD_CATEGORIES: ReadonlyArray<{
  id: 'curve' | 'space3d' | 'linalg' | 'dynamics';
  label: string;
}> = [
  { id: 'curve', label: '曲线与可行域' },
  { id: 'space3d', label: '三维曲线与曲面' },
  { id: 'linalg', label: '矩阵、向量与点面' },
  { id: 'dynamics', label: '向量场与动力系统' },
];

function renderKatexSafe(tex: string): string {
  try {
    return katex.renderToString(tex, {
      throwOnError: false,
      displayMode: false,
    });
  } catch {
    return tex;
  }
}

export function FormulaStudioPane({
  objects,
  view,
  params,
  evaluatedScene,
  onChangeObjects,
  onChangeView,
  onChangeParams,
  onComposeStoryDeck,
  onSendToPython,
}: FormulaStudioPaneProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [presetMenuOpen, setPresetMenuOpen] = useState(false);
  const [symOpen, setSymOpen] = useState(false);
  const [playingParam, setPlayingParam] = useState<string | null>(null);
  const [editingParamRange, setEditingParamRange] = useState<string | null>(
    null,
  );

  const inputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const playDirRef = useRef<Record<string, 1 | -1>>({});
  const presets = useMemo(() => getMathScenePresets(), []);

  // Auto-extract free slider parameters from all active scene objects
  const freeParamNames = useMemo(() => {
    const rawStrings: string[] = [];
    for (const o of objects) {
      if (o.kind === 'ode-system' && o.odeData) {
        rawStrings.push(o.odeData.dxExpr, o.odeData.dyExpr, o.odeData.dzExpr);
      } else if (
        o.kind !== 'matrix-transform' &&
        o.kind !== 'vector' &&
        o.kind !== 'point-plane'
      ) {
        rawStrings.push(o.raw);
      }
    }
    return extractFreeParameters(rawStrings);
  }, [objects]);

  const syncedParams = useMemo<FormulaParameterItem[]>(() => {
    const existing = new Map(params.map((p) => [p.name, p]));
    return freeParamNames.map(
      (name) =>
        existing.get(name) ?? {
          name,
          value: 1,
          min: -4,
          max: 4,
          step: 0.05,
          playMode: 'oscillate',
          speed: 1,
        },
    );
  }, [freeParamNames, params]);

  // Smooth parameter playback loop supporting oscillate / loop / once & variable speed
  useEffect(() => {
    if (!playingParam) return;
    const timer = window.setInterval(() => {
      const target = syncedParams.find((p) => p.name === playingParam);
      if (!target) {
        setPlayingParam(null);
        return;
      }
      const mode = target.playMode ?? 'oscillate';
      const speed = target.speed ?? 1;
      const dir = playDirRef.current[target.name] ?? 1;
      const span = Math.max(0.05, target.max - target.min);
      let nextVal = target.value + dir * (span / 75) * speed;

      if (nextVal >= target.max) {
        if (mode === 'loop') {
          nextVal = target.min;
        } else if (mode === 'once') {
          nextVal = target.max;
          setPlayingParam(null);
        } else {
          nextVal = target.max;
          playDirRef.current[target.name] = -1;
        }
      } else if (nextVal <= target.min) {
        nextVal = target.min;
        playDirRef.current[target.name] = 1;
      }

      onChangeParams(
        syncedParams.map((p) =>
          p.name === playingParam
            ? { ...p, value: Number(nextVal.toFixed(3)) }
            : p,
        ),
      );
    }, 36);
    return () => window.clearInterval(timer);
  }, [playingParam, syncedParams, onChangeParams]);

  const editingObj =
    objects.find((o) => o.id === editingId) ?? objects[0] ?? null;

  const slashSuggestions = useMemo(() => {
    if (!editingObj || !editingId) return [];
    const match = editingObj.raw.match(/(\\[a-zA-Z]*)$/);
    if (!match) return [];
    const prefix = match[1]!.toLowerCase();
    return LATEX_SLASH_COMPLETIONS.filter((c) =>
      c.cmd.toLowerCase().startsWith(prefix),
    ).slice(0, 5);
  }, [editingObj, editingId]);

  const patchObject = (id: string, patch: Partial<MathSceneObject>) => {
    onChangeObjects(objects.map((o) => (o.id === id ? { ...o, ...patch } : o)));
  };

  const handleAddObject = (kind: MathObjectKind) => {
    const nextObj = createSceneObjectByKind(kind, objects.length);
    onChangeObjects([...objects, nextObj]);
    setAddMenuOpen(false);
    setEditingId(nextObj.id);
    setExpandedId(nextObj.id);

    // Switch coordinate view intelligently if user adds a 3D or Polar object
    if (kind === 'polar-2d' && view.space === 'cartesian-2d') {
      onChangeView({ ...view, space: 'polar', bend: 1, tickUnit: 'pi' });
    } else if (
      (kind === 'surface-3d' ||
        kind === 'vector-field' ||
        kind === 'ode-system' ||
        kind === 'parametric-curve') &&
      view.space === 'cartesian-2d'
    ) {
      onChangeView({ ...view, space: 'cartesian-3d', bend: 0 });
    }

    window.requestAnimationFrame(() => inputRefs.current[nextObj.id]?.focus());
  };

  const handleApplyPreset = (preset: MathScenePreset) => {
    setPlayingParam(null);
    setPresetMenuOpen(false);
    setEditingId(null);
    setExpandedId(null);
    onChangeView(preset.view);
    onChangeObjects(preset.objects);
    onChangeParams(preset.params);
  };

  const handleDuplicate = (obj: MathSceneObject) => {
    const copy: MathSceneObject = {
      ...obj,
      id: `mo-copy-${Date.now().toString(36)}`,
      label: `${obj.label} 副本`,
      style: { ...obj.style },
      domain: { ...obj.domain },
    };
    onChangeObjects([...objects, copy]);
    setExpandedId(copy.id);
  };

  const handleDeriveObject = (obj: MathSceneObject) => {
    const clean = obj.raw.replace(/^(?:y|f\s*\(\s*x\s*\))\s*=\s*/i, '').trim();
    const derivObj = createSceneObjectByKind('explicit-2d', objects.length, {
      label: `${obj.label} 的导数`,
      raw: `d/dx (${clean})`,
      style: {
        lineWidth: 1.7,
        stroke: 'dashed',
        opacity: 0.9,
        showKeyPoints: false,
      },
      domain: { ...obj.domain },
    });
    onChangeObjects([...objects, derivObj]);
  };

  const handleRemove = (id: string) => {
    if (objects.length <= 1) {
      const fresh = createSceneObjectByKind('explicit-2d', 0, {
        id,
        raw: '',
        label: '函数 1',
      });
      onChangeObjects([fresh]);
      setEditingId(id);
      return;
    }
    onChangeObjects(objects.filter((o) => o.id !== id));
    if (editingId === id) setEditingId(null);
    if (expandedId === id) setExpandedId(null);
  };

  const handleInsertSymbol = (payload: MathSymbolInsertPayload) => {
    const target = editingObj;
    if (!target) return;
    if (editingId !== target.id) setEditingId(target.id);
    const el = inputRefs.current[target.id];
    const start = el?.selectionStart ?? target.raw.length;
    const end = el?.selectionEnd ?? target.raw.length;

    if (payload.action === 'backspace') {
      if (start === 0 && end === 0) return;
      const cutFrom = start === end ? Math.max(0, start - 1) : start;
      const nextRaw = target.raw.slice(0, cutFrom) + target.raw.slice(end);
      patchObject(target.id, { raw: nextRaw, visible: true });
      window.requestAnimationFrame(() => {
        const inp = inputRefs.current[target.id];
        if (!inp) return;
        inp.focus();
        inp.setSelectionRange(cutFrom, cutFrom);
      });
      return;
    }

    const nextRaw =
      target.raw.slice(0, start) + payload.text + target.raw.slice(end);
    patchObject(target.id, { raw: nextRaw, visible: true });
    window.requestAnimationFrame(() => {
      const inp = inputRefs.current[target.id];
      if (!inp) return;
      inp.focus();
      const selStart = start + payload.cursorOffset;
      const selEnd = selStart + (payload.selectLength ?? 0);
      inp.setSelectionRange(selStart, selEnd);
    });
  };

  const applySlashCompletion = (snippet: string) => {
    if (!editingObj) return;
    const nextRaw = editingObj.raw.replace(/\\[a-zA-Z]*$/, snippet);
    patchObject(editingObj.id, { raw: nextRaw });
    inputRefs.current[editingObj.id]?.focus();
  };

  const patchParam = (name: string, partial: Partial<FormulaParameterItem>) => {
    onChangeParams(
      syncedParams.map((p) => (p.name === name ? { ...p, ...partial } : p)),
    );
  };

  const cyclePlayMode = (p: FormulaParameterItem) => {
    const order: Array<'oscillate' | 'loop' | 'once'> = [
      'oscillate',
      'loop',
      'once',
    ];
    const curr = p.playMode ?? 'oscillate';
    const next = order[(order.indexOf(curr) + 1) % order.length]!;
    patchParam(p.name, { playMode: next });
  };

  return (
    <div
      className="math-formula-studio"
      onClick={() => {
        if (addMenuOpen) setAddMenuOpen(false);
        if (presetMenuOpen) setPresetMenuOpen(false);
      }}
    >
      {/* 1. Crisp Single-Row Object Workbench Toolbar */}
      <div className="math-obj-toolbar">
        <div
          className="math-obj-menu-anchor"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            className="math-obj-add-primary"
            onClick={() => {
              setAddMenuOpen((v) => !v);
              setPresetMenuOpen(false);
            }}
          >
            + 添加对象 ▾
          </button>
          {addMenuOpen && (
            <div className="math-obj-dropdown" role="menu">
              {ADD_CATEGORIES.map((cat) => (
                <div key={cat.id} className="math-obj-dropdown-group">
                  <div className="math-obj-dropdown-title">{cat.label}</div>
                  {MATH_OBJECT_KIND_LIST.filter(
                    (m) => m.category === cat.id,
                  ).map((meta) => (
                    <button
                      key={meta.kind}
                      type="button"
                      role="menuitem"
                      className="math-obj-dropdown-item"
                      onClick={() => handleAddObject(meta.kind)}
                    >
                      <span className="math-obj-dropdown-tag">
                        {meta.shortTag}
                      </span>
                      <span className="math-obj-dropdown-main">
                        <strong>{meta.label}</strong>
                        <small>{meta.description}</small>
                      </span>
                    </button>
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>

        <div
          className="math-obj-menu-anchor"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            className="math-obj-tool-btn"
            onClick={() => {
              setPresetMenuOpen((v) => !v);
              setAddMenuOpen(false);
            }}
          >
            场景预设 ▾
          </button>
          {presetMenuOpen && (
            <div className="math-obj-dropdown is-presets" role="menu">
              {presets.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  role="menuitem"
                  className="math-obj-dropdown-item"
                  onClick={() => handleApplyPreset(preset)}
                >
                  <span className="math-obj-dropdown-tag">
                    {preset.category}
                  </span>
                  <span className="math-obj-dropdown-main">
                    <strong>{preset.label}</strong>
                    <small>{preset.description}</small>
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        <button
          type="button"
          className="math-obj-tool-btn is-accent"
          title="将当前全部对象与参数一键编排为可步进推演的故事板"
          onClick={onComposeStoryDeck}
        >
          → 编排推演
        </button>
      </div>

      {/* 2. Main Scrollable Math Object Stack + Customizable Parameter Sliders */}
      <div className="math-fs-scroll">
        <div className="math-obj-list">
          {evaluatedScene.items.map((evalItem) => {
            const obj = evalItem.object;
            const kindMeta = MATH_OBJECT_KIND_BY_ID[obj.kind];
            const isEditing = editingId === obj.id;
            const isExpanded = expandedId === obj.id;

            return (
              <div
                key={obj.id}
                className={`math-obj-card${isEditing ? ' is-editing' : ''}${isExpanded ? ' is-expanded' : ''}${!obj.visible ? ' is-hidden' : ''}`}
              >
                <div className="math-obj-card-head">
                  {/* Style & visibility swatch dot */}
                  <button
                    type="button"
                    className="math-fs-color-dot"
                    style={{
                      backgroundColor: obj.visible ? obj.color : 'transparent',
                      borderColor: obj.color,
                    }}
                    title={obj.visible ? '点击隐藏对象' : '点击显示对象'}
                    onClick={() =>
                      patchObject(obj.id, { visible: !obj.visible })
                    }
                  />

                  <span className="math-obj-kind-pill" title={kindMeta.label}>
                    {kindMeta.shortTag}
                  </span>

                  {/* Dual-mode formula area: Pure KaTeX when unfocused, crisp editor when clicked */}
                  {isEditing ? (
                    <input
                      ref={(el) => {
                        inputRefs.current[obj.id] = el;
                      }}
                      type="text"
                      className="math-obj-inline-input"
                      spellCheck={false}
                      value={obj.raw}
                      placeholder={kindMeta.defaultRaw}
                      onChange={(e) =>
                        patchObject(obj.id, { raw: e.target.value })
                      }
                      onBlur={() => {
                        window.setTimeout(() => {
                          if (
                            document.activeElement !== inputRefs.current[obj.id]
                          ) {
                            setEditingId((curr) =>
                              curr === obj.id ? null : curr,
                            );
                          }
                        }, 120);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Tab' && slashSuggestions.length > 0) {
                          e.preventDefault();
                          applySlashCompletion(slashSuggestions[0]!.snippet);
                        } else if (e.key === 'Enter' || e.key === 'Escape') {
                          setEditingId(null);
                        }
                      }}
                    />
                  ) : (
                    <button
                      type="button"
                      className="math-obj-katex-trigger"
                      title="点击编辑数学公式"
                      onClick={() => {
                        setEditingId(obj.id);
                        window.requestAnimationFrame(() =>
                          inputRefs.current[obj.id]?.focus(),
                        );
                      }}
                    >
                      {obj.raw.trim() ? (
                        <span
                          className="math-obj-katex-inline"
                          dangerouslySetInnerHTML={{
                            __html: renderKatexSafe(evalItem.latex),
                          }}
                        />
                      ) : (
                        <span className="math-obj-placeholder">
                          点击输入 {kindMeta.label}…
                        </span>
                      )}
                    </button>
                  )}

                  {/* Quick Hover / Always-Accessible Object Actions */}
                  <div className="math-obj-actions">
                    {obj.kind === 'explicit-2d' && (
                      <button
                        type="button"
                        className="math-obj-icon-btn"
                        title="生成一阶符号导数对象"
                        onClick={() => handleDeriveObject(obj)}
                      >
                        d/dx
                      </button>
                    )}
                    <button
                      type="button"
                      className={`math-obj-icon-btn${isExpanded ? ' is-active' : ''}`}
                      title="展开样式、定义域与专属 GUI 属性"
                      onClick={() =>
                        setExpandedId((curr) =>
                          curr === obj.id ? null : obj.id,
                        )
                      }
                    >
                      ⚙
                    </button>
                    <button
                      type="button"
                      className="math-obj-icon-btn"
                      title="复制对象"
                      onClick={() => handleDuplicate(obj)}
                    >
                      ⎘
                    </button>
                    <button
                      type="button"
                      className="math-obj-icon-btn is-danger"
                      title="删除对象"
                      onClick={() => handleRemove(obj.id)}
                    >
                      ×
                    </button>
                  </div>
                </div>

                {/* Live LaTeX Slash Autocomplete while editing */}
                {isEditing && slashSuggestions.length > 0 && (
                  <div className="math-fs-slash-bar">
                    {slashSuggestions.map((s) => (
                      <button
                        key={s.cmd}
                        type="button"
                        className="math-fs-slash-chip"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => applySlashCompletion(s.snippet)}
                      >
                        <code>{s.cmd}</code>
                        <span>{s.desc}</span>
                      </button>
                    ))}
                  </div>
                )}

                {/* Concise single-line analytical readout */}
                <div className="math-obj-readout-row">
                  {evalItem.error ? (
                    <span className="math-fs-meta-err">{evalItem.error}</span>
                  ) : (
                    <span className="math-obj-readout">{evalItem.readout}</span>
                  )}
                </div>

                {/* Expandable Rich GUI Inspector Drawer */}
                {isExpanded && (
                  <ObjectInspectorDrawer
                    obj={obj}
                    onPatch={(patch) => patchObject(obj.id, patch)}
                  />
                )}
              </div>
            );
          })}
        </div>

        {/* 3. Enhanced Free Parameter Sliders with Editable Bounds, Mode & Speed */}
        {syncedParams.length > 0 && (
          <div className="math-fs-params-card">
            <div className="math-fs-params-head">
              <span>自由参数滑块</span>
              <span className="math-mono">{syncedParams.length} 个变量</span>
            </div>
            {syncedParams.map((p) => {
              const isPlaying = playingParam === p.name;
              const mode = p.playMode ?? 'oscillate';
              const modeGlyph =
                mode === 'loop' ? '↻' : mode === 'once' ? '→' : '⇄';
              const showBounds = editingParamRange === p.name;

              return (
                <div key={p.name} className="math-param-item-wrap">
                  <div className="math-fs-param-row is-enhanced">
                    <button
                      type="button"
                      className={`math-fs-param-play${isPlaying ? ' is-active' : ''}`}
                      title={isPlaying ? '暂停动画' : `播放 ${p.name}`}
                      onClick={() => setPlayingParam(isPlaying ? null : p.name)}
                    >
                      {isPlaying ? '❚❚' : '▶'}
                    </button>
                    <span className="math-fs-param-name">{p.name} =</span>
                    <ScrubNumber
                      value={p.value}
                      min={p.min}
                      max={p.max}
                      step={p.step}
                      precision={2}
                      onChange={(v) => {
                        setPlayingParam(null);
                        patchParam(p.name, { value: v });
                      }}
                    />
                    <input
                      type="range"
                      min={p.min}
                      max={p.max}
                      step={p.step}
                      value={p.value}
                      onChange={(e) => {
                        setPlayingParam(null);
                        patchParam(p.name, { value: Number(e.target.value) });
                      }}
                    />
                    <button
                      type="button"
                      className="math-param-mini-btn"
                      title={`循环模式：${mode === 'loop' ? '单向循环' : mode === 'once' ? '单次' : '往返振荡'}`}
                      onClick={() => cyclePlayMode(p)}
                    >
                      {modeGlyph}
                    </button>
                    <button
                      type="button"
                      className={`math-param-mini-btn${showBounds ? ' is-active' : ''}`}
                      title="自定义参数上下限、步长与速度"
                      onClick={() =>
                        setEditingParamRange(showBounds ? null : p.name)
                      }
                    >
                      [{p.min},{p.max}]
                    </button>
                  </div>

                  {showBounds && (
                    <div className="math-param-bounds-row">
                      <div className="math-obj-field">
                        <span>下限</span>
                        <ScrubNumber
                          value={p.min}
                          min={-100}
                          max={p.max - 0.05}
                          step={0.5}
                          precision={2}
                          onChange={(v) => patchParam(p.name, { min: v })}
                        />
                      </div>
                      <div className="math-obj-field">
                        <span>上限</span>
                        <ScrubNumber
                          value={p.max}
                          min={p.min + 0.05}
                          max={100}
                          step={0.5}
                          precision={2}
                          onChange={(v) => patchParam(p.name, { max: v })}
                        />
                      </div>
                      <div className="math-obj-field">
                        <span>步长</span>
                        <ScrubNumber
                          value={p.step}
                          min={0.01}
                          max={2}
                          step={0.01}
                          precision={2}
                          onChange={(v) => patchParam(p.name, { step: v })}
                        />
                      </div>
                      <div className="math-obj-field">
                        <span>倍速</span>
                        <ScrubNumber
                          value={p.speed ?? 1}
                          min={0.25}
                          max={3}
                          step={0.25}
                          precision={2}
                          onChange={(v) => patchParam(p.name, { speed: v })}
                        />
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 4. On-demand Collapsible Symbol Popover + Compact Bottom Utility Strip */}
      {symOpen && (
        <MathSymbolPopover
          onInsert={handleInsertSymbol}
          onClose={() => setSymOpen(false)}
        />
      )}

      <div className="math-fs-footer-bar">
        <button
          type="button"
          className={`math-obj-tool-btn${symOpen ? ' is-active' : ''}`}
          onClick={() => setSymOpen((v) => !v)}
        >
          ⌨ 符号面板
        </button>
        <button
          type="button"
          className="math-obj-tool-btn"
          onClick={onSendToPython}
        >
          导出 Python / Manim →
        </button>
      </div>
    </div>
  );
}
