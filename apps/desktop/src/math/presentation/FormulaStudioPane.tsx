import { useWorkspacePhase } from '../../performance/lifecycle/use-workspace-runtime';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import katex from 'katex';
import type {
  FormulaParameterItem,
  MathFavoriteItem,
} from '../domain/math-studio-types';
import { getMathFavoriteSignature } from '../persistence/math-studio-store';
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
import {
  setSurfaceBoundary,
  surfaceBoundary,
} from '../scene-graph/surface-domain';
import { ObjectInspectorDrawer } from './ObjectInspectorDrawer';
import {
  MathSymbolPopover,
  type ActiveMatrixEditInfo,
  type MathCalculatorTab,
  type MathSymbolInsertPayload,
} from './MathSymbolPopover';
import {
  parseNamedMatrixDef,
  pickNextAvailableMatrixName,
  resizeMatrixCells,
  serializeNamedMatrixDef,
  type MatrixName,
} from '../solvers/matrix-algebra';
import { WorkspaceMenu } from '../../components/WorkspaceMenu';
import { ScrubNumber } from './ScrubNumber';

export interface FormulaStudioPaneProps {
  objects: MathSceneObject[];
  view: MathCoordinateView;
  params: FormulaParameterItem[];
  evaluatedScene: EvaluatedMathScene;
  favorites?: MathFavoriteItem[];
  onToggleFavorite?: (
    obj: MathSceneObject,
    latex: string,
    referencedParams: FormulaParameterItem[],
  ) => void;
  onOpenFavoritesPanel?: () => void;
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

const FormulaMarkup = memo(function FormulaMarkup({
  tex,
  className,
}: {
  tex: string;
  className: string;
}) {
  return (
    <span
      className={className}
      dangerouslySetInnerHTML={{ __html: renderKatexSafe(tex) }}
    />
  );
});

export function FormulaStudioPane({
  objects,
  view,
  params,
  evaluatedScene,
  favorites = [],
  onToggleFavorite,
  onOpenFavoritesPanel,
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
  const [calcTab, setCalcTab] = useState<MathCalculatorTab>('main');
  const [activeMatrixCell, setActiveMatrixCell] = useState<{
    objectId: string;
    row: number;
    col: number;
  } | null>(null);
  const [undoStack, setUndoStack] = useState<MathSceneObject[][]>([]);
  const [redoStack, setRedoStack] = useState<MathSceneObject[][]>([]);
  const [playingParam, setPlayingParam] = useState<string | null>(null);
  const [editingParamRange, setEditingParamRange] = useState<string | null>(
    null,
  );

  const inputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const matrixCellRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const playDirRef = useRef<Record<string, 1 | -1>>({});
  const presets = useMemo(() => getMathScenePresets(), []);
  const favoriteSignatureSet = useMemo(
    () => new Set(favorites.map((fav) => getMathFavoriteSignature(fav.object))),
    [favorites],
  );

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

  const awake = useWorkspacePhase('math') === 'active';
  const playback = useRef({ syncedParams, onChangeParams });
  playback.current = { syncedParams, onChangeParams };
  // Smooth parameter playback loop supporting oscillate / loop / once & variable speed
  useEffect(() => {
    if (!awake || !playingParam) return;
    const timer = window.setInterval(() => {
      const { syncedParams, onChangeParams } = playback.current;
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
  }, [awake, playingParam]);

  const editingObj =
    objects.find((o) => o.id === editingId) ?? objects[0] ?? null;

  const definedMatrixNames = useMemo<MatrixName[]>(() => {
    const names: MatrixName[] = [];
    const seen = new Set<string>();
    for (const o of objects) {
      const def = parseNamedMatrixDef(o.raw);
      if (def && !seen.has(def.name)) {
        seen.add(def.name);
        names.push(def.name);
      }
    }
    return names;
  }, [objects]);

  const activeMatrixDef = useMemo(() => {
    if (!activeMatrixCell) return null;
    const obj = objects.find((o) => o.id === activeMatrixCell.objectId);
    if (!obj) return null;
    const parsed = parseNamedMatrixDef(obj.raw);
    if (!parsed) return null;
    return { obj, parsed };
  }, [activeMatrixCell, objects]);

  const activeMatrixEditInfo: ActiveMatrixEditInfo | null = activeMatrixDef
    ? {
        name: activeMatrixDef.parsed.name,
        rows: activeMatrixDef.parsed.cells.length,
        cols: activeMatrixDef.parsed.cells[0]?.length ?? 1,
      }
    : null;

  const matrixCellKey = (objectId: string, row: number, col: number) =>
    `${objectId}:${row}:${col}`;

  const focusMatrixCell = (objectId: string, row: number, col: number) => {
    setEditingId(objectId);
    setActiveMatrixCell({ objectId, row, col });
    window.requestAnimationFrame(() => {
      const el = matrixCellRefs.current[matrixCellKey(objectId, row, col)];
      if (!el) return;
      el.focus();
      const len = el.value.length;
      el.setSelectionRange(len, len);
    });
  };

  const handleCreateMatrix = () => {
    const used = new Set<string>(definedMatrixNames);
    const nextName = pickNextAvailableMatrixName(used);
    const initialCells = [
      ['0', '0'],
      ['0', '0'],
    ];
    const nextObj = createSceneObjectByKind(
      'matrix-transform',
      objects.length,
      {
        label: `矩阵 ${nextName}`,
        raw: serializeNamedMatrixDef(nextName, initialCells),
      },
    );
    commitObjects([...objects, nextObj]);
    setCalcTab('matrix');
    setSymOpen(true);
    setExpandedId(null);
    focusMatrixCell(nextObj.id, 0, 0);
  };

  const handleUpdateMatrixCell = (
    objectId: string,
    row: number,
    col: number,
    nextVal: string,
  ) => {
    const obj = objects.find((o) => o.id === objectId);
    if (!obj) return;
    const parsed = parseNamedMatrixDef(obj.raw);
    if (!parsed) return;
    const nextCells = parsed.cells.map((r, rIdx) =>
      rIdx === row ? r.map((c, cIdx) => (cIdx === col ? nextVal : c)) : r,
    );
    patchObject(objectId, {
      raw: serializeNamedMatrixDef(parsed.name, nextCells),
      visible: true,
    });
  };

  const handleResizeActiveMatrix = (nextRows: number, nextCols: number) => {
    if (!activeMatrixDef || !activeMatrixCell) return;
    const resized = resizeMatrixCells(
      activeMatrixDef.parsed.cells,
      nextRows,
      nextCols,
    );
    patchObject(activeMatrixDef.obj.id, {
      raw: serializeNamedMatrixDef(activeMatrixDef.parsed.name, resized),
      visible: true,
    });
    const clampedRow = Math.min(activeMatrixCell.row, resized.length - 1);
    const clampedCol = Math.min(
      activeMatrixCell.col,
      (resized[0]?.length ?? 1) - 1,
    );
    focusMatrixCell(activeMatrixDef.obj.id, clampedRow, clampedCol);
  };

  const handleExitMatrixCellMode = () => {
    setActiveMatrixCell(null);
    const existingExpr = objects.find(
      (o) => o.id !== activeMatrixDef?.obj.id && !parseNamedMatrixDef(o.raw),
    );
    if (existingExpr && existingExpr.raw.trim().length === 0) {
      setEditingId(existingExpr.id);
      window.requestAnimationFrame(() =>
        inputRefs.current[existingExpr.id]?.focus(),
      );
      return;
    }
    const nextLine = createSceneObjectByKind('explicit-2d', objects.length, {
      raw: '',
      label: `矩阵运算 ${objects.length + 1}`,
    });
    commitObjects([...objects, nextLine]);
    setEditingId(nextLine.id);
    window.requestAnimationFrame(() => inputRefs.current[nextLine.id]?.focus());
  };

  const lastAnsValue = useMemo<number | null>(() => {
    for (let i = evaluatedScene.items.length - 1; i >= 0; i -= 1) {
      const item = evaluatedScene.items[i]!;
      if (item.object.id === editingObj?.id && !item.object.raw.trim()) {
        continue;
      }
      if (
        typeof item.scalarValue === 'number' &&
        Number.isFinite(item.scalarValue)
      ) {
        return item.scalarValue;
      }
    }
    return null;
  }, [evaluatedScene.items, editingObj?.id]);

  const lastAnsText = useMemo<string | null>(() => {
    if (lastAnsValue === null) return null;
    if (Math.abs(lastAnsValue) < 1e-10) return '0';
    return Number(lastAnsValue.toPrecision(8)).toString();
  }, [lastAnsValue]);

  const slashSuggestions = useMemo(() => {
    if (!editingObj || !editingId) return [];
    const match = editingObj.raw.match(/(\\[a-zA-Z]*)$/);
    if (!match) return [];
    const prefix = match[1]!.toLowerCase();
    return LATEX_SLASH_COMPLETIONS.filter((c) =>
      c.cmd.toLowerCase().startsWith(prefix),
    ).slice(0, 5);
  }, [editingObj, editingId]);

  const commitObjects = (nextObjects: MathSceneObject[]) => {
    setUndoStack((prev) => [...prev.slice(-39), objects]);
    setRedoStack([]);
    onChangeObjects(nextObjects);
  };

  const patchObject = (id: string, patch: Partial<MathSceneObject>) => {
    commitObjects(objects.map((o) => (o.id === id ? { ...o, ...patch } : o)));
  };

  const handleAddObject = (kind: MathObjectKind) => {
    const nextObj = createSceneObjectByKind(kind, objects.length);
    commitObjects([...objects, nextObj]);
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
    if (payload.action === 'undo') {
      if (undoStack.length === 0) return;
      const previous = undoStack[undoStack.length - 1]!;
      setUndoStack((prev) => prev.slice(0, -1));
      setRedoStack((prev) => [...prev.slice(-39), objects]);
      onChangeObjects(previous);
      return;
    }

    if (payload.action === 'redo') {
      if (redoStack.length === 0) return;
      const restored = redoStack[redoStack.length - 1]!;
      setRedoStack((prev) => prev.slice(0, -1));
      setUndoStack((prev) => [...prev.slice(-39), objects]);
      onChangeObjects(restored);
      return;
    }

    if (payload.action === 'clearAll') {
      if (activeMatrixDef && activeMatrixCell) {
        const zeroCells = activeMatrixDef.parsed.cells.map((r) =>
          r.map(() => '0'),
        );
        patchObject(activeMatrixDef.obj.id, {
          raw: serializeNamedMatrixDef(activeMatrixDef.parsed.name, zeroCells),
        });
        focusMatrixCell(activeMatrixDef.obj.id, 0, 0);
        return;
      }
      if (editingObj && editingObj.raw.trim().length > 0) {
        patchObject(editingObj.id, { raw: '' });
        if (editingId !== editingObj.id) setEditingId(editingObj.id);
        window.requestAnimationFrame(() => {
          const inp = inputRefs.current[editingObj.id];
          if (!inp) return;
          inp.focus();
          inp.setSelectionRange(0, 0);
        });
        return;
      }
      const fresh = createSceneObjectByKind('explicit-2d', 0, {
        raw: '',
        label: '表达式 1',
      });
      commitObjects([fresh]);
      setActiveMatrixCell(null);
      setEditingId(fresh.id);
      setExpandedId(null);
      window.requestAnimationFrame(() => inputRefs.current[fresh.id]?.focus());
      return;
    }

    if (payload.action === 'enter') {
      if (activeMatrixDef) {
        handleExitMatrixCellMode();
        return;
      }
      const emptyNext = objects.find(
        (o) =>
          o.id !== editingObj?.id &&
          !parseNamedMatrixDef(o.raw) &&
          o.raw.trim().length === 0,
      );
      if (emptyNext) {
        setEditingId(emptyNext.id);
        window.requestAnimationFrame(() =>
          inputRefs.current[emptyNext.id]?.focus(),
        );
        return;
      }
      const nextLine = createSceneObjectByKind('explicit-2d', objects.length, {
        raw: '',
        label: `表达式 ${objects.length + 1}`,
      });
      commitObjects([...objects, nextLine]);
      setEditingId(nextLine.id);
      window.requestAnimationFrame(() =>
        inputRefs.current[nextLine.id]?.focus(),
      );
      return;
    }

    // Route calculator inputs directly to the active bracketed matrix cell
    if (activeMatrixDef && activeMatrixCell) {
      const { obj, parsed } = activeMatrixDef;
      const rows = parsed.cells.length;
      const cols = parsed.cells[0]?.length ?? 1;
      const { row, col } = activeMatrixCell;
      const cellEl = matrixCellRefs.current[matrixCellKey(obj.id, row, col)];
      const curText = parsed.cells[row]?.[col] ?? '';
      const start = cellEl?.selectionStart ?? curText.length;
      const end = cellEl?.selectionEnd ?? curText.length;

      if (payload.action === 'cursorLeft' || payload.action === 'cursorRight') {
        const flat = row * cols + col;
        const total = rows * cols;
        const nextFlat =
          payload.action === 'cursorLeft'
            ? (flat - 1 + total) % total
            : (flat + 1) % total;
        focusMatrixCell(obj.id, Math.floor(nextFlat / cols), nextFlat % cols);
        return;
      }

      if (payload.action === 'backspace') {
        if (start === 0 && end === 0) return;
        const cutFrom = start === end ? Math.max(0, start - 1) : start;
        const nextCell = curText.slice(0, cutFrom) + curText.slice(end);
        handleUpdateMatrixCell(obj.id, row, col, nextCell);
        window.requestAnimationFrame(() => {
          const inp = matrixCellRefs.current[matrixCellKey(obj.id, row, col)];
          if (!inp) return;
          inp.focus();
          inp.setSelectionRange(cutFrom, cutFrom);
        });
        return;
      }

      const insertText =
        payload.action === 'ans' ? (lastAnsText ?? '0') : payload.text;
      const insertOffset =
        payload.action === 'ans' ? insertText.length : payload.cursorOffset;

      // Replace standalone default "0" cleanly when typing digits or functions
      const replaceZero =
        curText.trim() === '0' &&
        start === end &&
        start === curText.length &&
        insertText !== '.' &&
        !/^\s*[+\-*/^]/.test(insertText);

      const nextCell = replaceZero
        ? insertText
        : curText.slice(0, start) + insertText + curText.slice(end);
      const caretBase = replaceZero ? 0 : start;
      handleUpdateMatrixCell(obj.id, row, col, nextCell);
      window.requestAnimationFrame(() => {
        const inp = matrixCellRefs.current[matrixCellKey(obj.id, row, col)];
        if (!inp) return;
        inp.focus();
        const selStart = caretBase + insertOffset;
        const selEnd = selStart + (payload.selectLength ?? 0);
        inp.setSelectionRange(selStart, selEnd);
      });
      return;
    }

    const target = editingObj;
    if (!target) return;
    if (editingId !== target.id) setEditingId(target.id);
    const el = inputRefs.current[target.id];
    const start = el?.selectionStart ?? target.raw.length;
    const end = el?.selectionEnd ?? target.raw.length;

    if (payload.action === 'cursorLeft' || payload.action === 'cursorRight') {
      const nextPos =
        payload.action === 'cursorLeft'
          ? Math.max(0, start === end ? start - 1 : start)
          : Math.min(target.raw.length, start === end ? end + 1 : end);
      window.requestAnimationFrame(() => {
        const inp = inputRefs.current[target.id];
        if (!inp) return;
        inp.focus();
        inp.setSelectionRange(nextPos, nextPos);
      });
      return;
    }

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

    if (payload.action === 'ans') {
      const ansInsert = lastAnsText ?? '0';
      const nextRaw =
        target.raw.slice(0, start) + ansInsert + target.raw.slice(end);
      patchObject(target.id, { raw: nextRaw, visible: true });
      window.requestAnimationFrame(() => {
        const inp = inputRefs.current[target.id];
        if (!inp) return;
        inp.focus();
        const caret = start + ansInsert.length;
        inp.setSelectionRange(caret, caret);
      });
      return;
    }

    const selected = target.raw.slice(start, end);
    if (
      selected.length > 0 &&
      payload.wrapPrefix !== undefined &&
      payload.wrapSuffix !== undefined
    ) {
      const wrapped = `${payload.wrapPrefix}${selected}${payload.wrapSuffix}`;
      const nextRaw =
        target.raw.slice(0, start) + wrapped + target.raw.slice(end);
      patchObject(target.id, { raw: nextRaw, visible: true });
      window.requestAnimationFrame(() => {
        const inp = inputRefs.current[target.id];
        if (!inp) return;
        inp.focus();
        const caret = start + wrapped.length;
        inp.setSelectionRange(caret, caret);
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
          {evaluatedScene.items.map((evalItem, index) => {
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
                  <span className="math-channel-number">
                    {String(index + 1).padStart(2, '0')}
                  </span>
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

                  {/* Dual-mode formula area: Bracketed Desmos Matrix Editor, Raw Editor, or KaTeX */}
                  {(() => {
                    const namedMatDef = parseNamedMatrixDef(obj.raw);
                    if (isEditing && namedMatDef) {
                      const mRows = namedMatDef.cells.length;
                      const mCols = namedMatDef.cells[0]?.length ?? 1;
                      return (
                        <div className="math-matrix-inline-editor">
                          <span className="math-matrix-inline-lhs">
                            <em>{namedMatDef.name}</em> =
                          </span>
                          <div className="math-matrix-bracket-box">
                            <span
                              className="math-matrix-bracket is-left"
                              aria-hidden="true"
                            />
                            <div
                              className="math-matrix-cell-grid"
                              style={{
                                gridTemplateColumns: `repeat(${mCols}, minmax(30px, 1fr))`,
                              }}
                            >
                              {namedMatDef.cells.map((rowVals, rIdx) =>
                                rowVals.map((cellVal, cIdx) => {
                                  const isCellActive =
                                    activeMatrixCell?.objectId === obj.id &&
                                    activeMatrixCell.row === rIdx &&
                                    activeMatrixCell.col === cIdx;
                                  return (
                                    <input
                                      key={`${rIdx}-${cIdx}`}
                                      ref={(el) => {
                                        matrixCellRefs.current[
                                          matrixCellKey(obj.id, rIdx, cIdx)
                                        ] = el;
                                      }}
                                      type="text"
                                      className={`math-matrix-cell-input${isCellActive ? ' is-active' : ''}`}
                                      aria-label={`矩阵 ${namedMatDef.name} 第 ${rIdx + 1} 行第 ${cIdx + 1} 列`}
                                      spellCheck={false}
                                      value={cellVal}
                                      placeholder="0"
                                      onFocus={() =>
                                        setActiveMatrixCell({
                                          objectId: obj.id,
                                          row: rIdx,
                                          col: cIdx,
                                        })
                                      }
                                      onChange={(e) =>
                                        handleUpdateMatrixCell(
                                          obj.id,
                                          rIdx,
                                          cIdx,
                                          e.target.value,
                                        )
                                      }
                                      onKeyDown={(e) => {
                                        if (e.key === 'Enter') {
                                          e.preventDefault();
                                          handleExitMatrixCellMode();
                                        } else if (e.key === 'Escape') {
                                          e.preventDefault();
                                          setActiveMatrixCell(null);
                                          setEditingId(null);
                                        } else if (
                                          e.key === 'ArrowRight' &&
                                          e.currentTarget.selectionStart ===
                                            e.currentTarget.value.length
                                        ) {
                                          e.preventDefault();
                                          const nextFlat =
                                            (rIdx * mCols + cIdx + 1) %
                                            (mRows * mCols);
                                          focusMatrixCell(
                                            obj.id,
                                            Math.floor(nextFlat / mCols),
                                            nextFlat % mCols,
                                          );
                                        } else if (
                                          e.key === 'ArrowLeft' &&
                                          e.currentTarget.selectionStart === 0
                                        ) {
                                          e.preventDefault();
                                          const total = mRows * mCols;
                                          const prevFlat =
                                            (rIdx * mCols + cIdx - 1 + total) %
                                            total;
                                          focusMatrixCell(
                                            obj.id,
                                            Math.floor(prevFlat / mCols),
                                            prevFlat % mCols,
                                          );
                                        } else if (e.key === 'ArrowDown') {
                                          e.preventDefault();
                                          focusMatrixCell(
                                            obj.id,
                                            (rIdx + 1) % mRows,
                                            cIdx,
                                          );
                                        } else if (e.key === 'ArrowUp') {
                                          e.preventDefault();
                                          focusMatrixCell(
                                            obj.id,
                                            (rIdx - 1 + mRows) % mRows,
                                            cIdx,
                                          );
                                        }
                                      }}
                                    />
                                  );
                                }),
                              )}
                            </div>
                            <span
                              className="math-matrix-bracket is-right"
                              aria-hidden="true"
                            />
                          </div>
                        </div>
                      );
                    }
                    if (isEditing) {
                      return (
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
                                document.activeElement !==
                                inputRefs.current[obj.id]
                              ) {
                                setEditingId((curr) =>
                                  curr === obj.id ? null : curr,
                                );
                              }
                            }, 120);
                          }}
                          onKeyDown={(e) => {
                            if (
                              e.key === 'Tab' &&
                              slashSuggestions.length > 0
                            ) {
                              e.preventDefault();
                              applySlashCompletion(
                                slashSuggestions[0]!.snippet,
                              );
                            } else if (
                              e.key === 'Enter' ||
                              e.key === 'Escape'
                            ) {
                              setEditingId(null);
                            }
                          }}
                        />
                      );
                    }
                    return (
                      <button
                        type="button"
                        className="math-obj-katex-trigger"
                        title={
                          namedMatDef
                            ? `点击编辑矩阵 ${namedMatDef.name} 元素与维度`
                            : '点击编辑数学公式'
                        }
                        onClick={() => {
                          if (namedMatDef) {
                            setCalcTab('matrix');
                            setSymOpen(true);
                            focusMatrixCell(obj.id, 0, 0);
                          } else {
                            setActiveMatrixCell(null);
                            setEditingId(obj.id);
                            window.requestAnimationFrame(() =>
                              inputRefs.current[obj.id]?.focus(),
                            );
                          }
                        }}
                      >
                        {obj.raw.trim() ? (
                          <FormulaMarkup
                            className="math-obj-katex-inline"
                            tex={evalItem.latex}
                          />
                        ) : (
                          <span className="math-obj-placeholder">
                            点击输入 {kindMeta.label}…
                          </span>
                        )}
                      </button>
                    );
                  })()}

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
                      aria-expanded={isExpanded}
                      title={isExpanded ? '收起参数' : '外观与计算参数'}
                      onClick={() =>
                        setExpandedId((curr) =>
                          curr === obj.id ? null : obj.id,
                        )
                      }
                    >
                      <svg
                        width="14"
                        height="14"
                        viewBox="0 0 16 16"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.5"
                        aria-hidden="true"
                      >
                        <path d="M1 5h4m3 0h7M1 11h7m3 0h4" />
                        <circle cx="6" cy="5" r="1.7" />
                        <circle cx="10" cy="11" r="1.7" />
                      </svg>
                    </button>
                    <WorkspaceMenu
                      label="更多对象操作"
                      triggerClassName="math-obj-icon-btn"
                      panelClassName="math-channel-menu"
                    >
                      {onToggleFavorite &&
                        (() => {
                          const isFavorited = favoriteSignatureSet.has(
                            getMathFavoriteSignature(obj),
                          );
                          const canFavorite =
                            Boolean(obj.raw.trim()) ||
                            obj.kind === 'ode-system' ||
                            obj.kind === 'point-plane';
                          return (
                            <button
                              type="button"
                              role="menuitem"
                              className={`math-obj-fav-btn${isFavorited ? ' is-fav' : ''}`}
                              title={
                                isFavorited
                                  ? '已收藏（点击移出函数收藏库）'
                                  : '收藏此函数（下次可直接拖入可视化与计算）'
                              }
                              aria-label={
                                isFavorited ? '取消收藏' : '收藏此函数'
                              }
                              disabled={!canFavorite}
                              onClick={() => {
                                const refStrings =
                                  obj.kind === 'ode-system' && obj.odeData
                                    ? [
                                        obj.odeData.dxExpr,
                                        obj.odeData.dyExpr,
                                        obj.odeData.dzExpr,
                                      ]
                                    : obj.kind === 'matrix-transform' ||
                                        obj.kind === 'vector' ||
                                        obj.kind === 'point-plane'
                                      ? []
                                      : [obj.raw];
                                const refNames = new Set(
                                  extractFreeParameters(refStrings),
                                );
                                const referencedParams = syncedParams.filter(
                                  (p) => refNames.has(p.name),
                                );
                                onToggleFavorite(
                                  obj,
                                  evalItem.latex,
                                  referencedParams,
                                );
                              }}
                            >
                              <svg
                                viewBox="0 0 16 16"
                                width={12}
                                height={12}
                                fill={isFavorited ? 'currentColor' : 'none'}
                                stroke="currentColor"
                                strokeWidth={1.45}
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                aria-hidden="true"
                              >
                                <path d="M8 1.9l1.85 3.75 4.15.6-3 2.92.7 4.13L8 11.35 4.3 13.3l.7-4.13-3-2.92 4.15-.6L8 1.9Z" />
                              </svg>
                              {isFavorited ? '取消收藏' : '收藏此函数'}
                            </button>
                          );
                        })()}
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => handleDuplicate(obj)}
                      >
                        复制对象
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className="is-danger"
                        onClick={() => handleRemove(obj.id)}
                      >
                        删除对象
                      </button>
                    </WorkspaceMenu>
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

                {/* Right-aligned Desmos KaTeX Matrix / Scalar Result Output */}
                {evalItem.ok && evalItem.resultLatex && (
                  <div className="math-obj-result-katex-row">
                    <FormulaMarkup
                      className="math-obj-result-katex"
                      tex={evalItem.resultLatex}
                    />
                  </div>
                )}

                {/* Concise single-line analytical readout */}
                <div className="math-obj-readout-row">
                  {evalItem.error ? (
                    <span className="math-fs-meta-err">{evalItem.error}</span>
                  ) : (
                    <span className="math-obj-readout">{evalItem.readout}</span>
                  )}
                  {obj.kind === 'surface-3d' &&
                    surfaceBoundary(obj.domain) === 'custom' && (
                      <button
                        type="button"
                        className="math-obj-mini-chip"
                        title="以原点为中心，按当前最大轴界限绘制圆形曲面。可从自定义切回原范围"
                        onClick={(event) => {
                          event.stopPropagation();
                          patchObject(obj.id, {
                            domain: setSurfaceBoundary(obj.domain, 'disk'),
                          });
                        }}
                      >
                        一键对称
                      </button>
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

      {/* 4. On-demand Collapsible Desmos-Style Scientific & Matrix Calculator Keyboard */}
      {symOpen && (
        <MathSymbolPopover
          activeTab={calcTab}
          onChangeTab={setCalcTab}
          onInsert={handleInsertSymbol}
          onClose={() => setSymOpen(false)}
          canUndo={undoStack.length > 0}
          canRedo={redoStack.length > 0}
          canClear={
            objects.length > 1 ||
            Boolean(editingObj && editingObj.raw.trim().length > 0)
          }
          lastAnsLabel={lastAnsText}
          activeMatrixEdit={activeMatrixEditInfo}
          definedMatrixNames={definedMatrixNames}
          onCreateMatrix={handleCreateMatrix}
          onResizeMatrix={handleResizeActiveMatrix}
          onExitMatrixCellMode={handleExitMatrixCellMode}
        />
      )}

      <div className="math-fs-footer-bar">
        <button
          type="button"
          className={`math-obj-tool-btn${symOpen ? ' is-active' : ''}`}
          onClick={() => setSymOpen((v) => !v)}
        >
          ⌨ 计算器键盘
        </button>
        {onOpenFavoritesPanel && (
          <button
            type="button"
            className="math-obj-tool-btn"
            title="打开左侧函数收藏库，拖拽常用函数直接可视化与计算"
            onClick={onOpenFavoritesPanel}
          >
            ★ 收藏库{favorites.length > 0 ? ` (${favorites.length})` : ''}
          </button>
        )}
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
