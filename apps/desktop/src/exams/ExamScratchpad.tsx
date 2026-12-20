import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  appendStrokePoint,
  hitTestScratchpadStroke,
  loadExamScratchpad,
  resolveStrokeColor,
  roundCoord,
  saveExamScratchpad,
  SCRATCHPAD_COLORS,
  SCRATCHPAD_WIDTHS,
  scratchpadPageKey,
  type ExamScratchpadBook,
  type ScratchpadDockMode,
  type ScratchpadPaperStyle,
  type ScratchpadScope,
  type ScratchpadStroke,
  type ScratchpadTool,
} from './exam-scratchpad-store';
import './exam-scratchpad.css';

export interface ExamScratchpadProps {
  bookKey: string;
  examId: string;
  questionId: string;
  questionNumber: number;
  dock: ScratchpadDockMode;
  paper: ScratchpadPaperStyle;
  scope: ScratchpadScope;
  onDockChange: (dock: ScratchpadDockMode) => void;
  onPaperChange: (paper: ScratchpadPaperStyle) => void;
  onScopeChange: (scope: ScratchpadScope) => void;
  onResizeStart?: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onHasStrokesChange?: (hasAny: boolean) => void;
  onClose: () => void;
}

const MAX_HISTORY = 60;

function makeStrokeId(): string {
  return `st_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function isDarkSurface(el: HTMLElement | null): boolean {
  const shell = el?.closest<HTMLElement>('.app-shell[data-theme]');
  const theme = shell?.getAttribute('data-theme');
  return theme === 'dark' || theme === 'navy' || theme === 'purple';
}

function drawStrokeOnContext(
  ctx: CanvasRenderingContext2D,
  stroke: ScratchpadStroke,
  dark: boolean,
): void {
  const pts = stroke.points;
  if (pts.length < 2) return;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = resolveStrokeColor(stroke.color, dark);
  ctx.fillStyle = ctx.strokeStyle;

  if (stroke.tool === 'highlighter') {
    ctx.globalAlpha = dark ? 0.34 : 0.28;
    ctx.lineWidth = stroke.width * 3.8;
  } else {
    ctx.globalAlpha = 1;
    ctx.lineWidth = stroke.width;
  }

  if (
    pts.length === 2 ||
    (pts.length === 4 && pts[0] === pts[2] && pts[1] === pts[3])
  ) {
    ctx.beginPath();
    ctx.arc(pts[0], pts[1], Math.max(1, ctx.lineWidth * 0.5), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  ctx.beginPath();
  ctx.moveTo(pts[0], pts[1]);

  if (stroke.tool === 'line' || pts.length === 4) {
    ctx.lineTo(pts[pts.length - 2], pts[pts.length - 1]);
  } else {
    // Smooth quadratic midpoint Bezier curve for natural mouse handwriting.
    for (let i = 2; i < pts.length - 2; i += 2) {
      const midX = (pts[i] + pts[i + 2]) / 2;
      const midY = (pts[i + 1] + pts[i + 3]) / 2;
      ctx.quadraticCurveTo(pts[i], pts[i + 1], midX, midY);
    }
    const last = pts.length - 2;
    ctx.lineTo(pts[last], pts[last + 1]);
  }
  ctx.stroke();
  ctx.restore();
}

function drawBackgroundOnContext(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  panX: number,
  panY: number,
  paper: ScratchpadPaperStyle,
  dark: boolean,
): void {
  if (paper === 'blank') return;
  const step = paper === 'lined' ? 28 : 24;
  const offsetX = ((panX % step) + step) % step;
  const offsetY = ((panY % step) + step) % step;

  ctx.save();
  if (paper === 'dot') {
    ctx.fillStyle = dark
      ? 'rgba(226, 232, 240, 0.16)'
      : 'rgba(71, 85, 105, 0.2)';
    for (let x = offsetX; x < width; x += step) {
      for (let y = offsetY; y < height; y += step) {
        ctx.fillRect(x - 0.75, y - 0.75, 1.5, 1.5);
      }
    }
  } else if (paper === 'grid') {
    ctx.strokeStyle = dark
      ? 'rgba(226, 232, 240, 0.07)'
      : 'rgba(15, 23, 42, 0.065)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = offsetX; x < width; x += step) {
      const px = Math.floor(x) + 0.5;
      ctx.moveTo(px, 0);
      ctx.lineTo(px, height);
    }
    for (let y = offsetY; y < height; y += step) {
      const py = Math.floor(y) + 0.5;
      ctx.moveTo(0, py);
      ctx.lineTo(width, py);
    }
    ctx.stroke();
  } else if (paper === 'lined') {
    ctx.strokeStyle = dark
      ? 'rgba(226, 232, 240, 0.085)'
      : 'rgba(15, 23, 42, 0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let y = offsetY; y < height; y += step) {
      const py = Math.floor(y) + 0.5;
      ctx.moveTo(0, py);
      ctx.lineTo(width, py);
    }
    ctx.stroke();
  }
  ctx.restore();
}

export function ExamScratchpad({
  bookKey,
  examId,
  questionId,
  questionNumber,
  dock,
  paper,
  scope,
  onDockChange,
  onPaperChange,
  onScopeChange,
  onResizeStart,
  onHasStrokesChange,
  onClose,
}: ExamScratchpadProps) {
  const rootRef = useRef<HTMLElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const [book, setBook] = useState<ExamScratchpadBook>(() =>
    loadExamScratchpad(bookKey, examId),
  );
  const [tool, setTool] = useState<ScratchpadTool>('pen');
  const [color, setColor] = useState<string>('ink');
  const [strokeWidth, setStrokeWidth] = useState<number>(2);
  const [spacePanning, setSpacePanning] = useState(false);
  const [panByPage, setPanByPage] = useState<
    Record<string, { x: number; y: number }>
  >({});
  const [historyByPage, setHistoryByPage] = useState<
    Record<string, { undo: ScratchpadStroke[][]; redo: ScratchpadStroke[][] }>
  >({});
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const [themeRevision, setThemeRevision] = useState(0);
  const [exportFeedback, setExportFeedback] = useState('');

  // Reload saved scratchpad when switching exam.
  useEffect(() => {
    setBook(loadExamScratchpad(bookKey, examId));
    setHistoryByPage({});
    setPanByPage({});
  }, [bookKey, examId]);

  // Persist book changes cleanly with a short debounce.
  const saveTimerRef = useRef<number | undefined>(undefined);
  useEffect(() => {
    const hasAny = Object.values(book.pages).some((list) => list.length > 0);
    onHasStrokesChange?.(hasAny);
    if (saveTimerRef.current !== undefined) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = undefined;
      saveExamScratchpad(bookKey, examId, book);
    }, 180);
    return () => {
      if (saveTimerRef.current !== undefined) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = undefined;
      }
    };
  }, [book, bookKey, examId, onHasStrokesChange]);

  // Flush save on unmount so no last stroke is ever lost.
  const latestBookRef = useRef(book);
  latestBookRef.current = book;
  useEffect(() => {
    return () => {
      saveExamScratchpad(bookKey, examId, latestBookRef.current);
    };
  }, [bookKey, examId]);

  // Watch theme changes on .app-shell to re-render auto ink color immediately.
  useEffect(() => {
    const shell = rootRef.current?.closest('.app-shell');
    if (!shell) return;
    const observer = new MutationObserver(() => {
      setThemeRevision((n) => n + 1);
    });
    observer.observe(shell, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });
    return () => observer.disconnect();
  }, []);

  // Measure canvas stage container dynamically (handles dock switch & drag resize).
  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const measure = () => {
      const rect = stage.getBoundingClientRect();
      const width = Math.max(0, Math.floor(rect.width));
      const height = Math.max(0, Math.floor(rect.height));
      setStageSize((prev) =>
        prev.width === width && prev.height === height
          ? prev
          : { width, height },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [dock]);

  const pageKey = scratchpadPageKey(scope, questionId);
  const strokes = useMemo(
    () => book.pages[pageKey] ?? [],
    [book.pages, pageKey],
  );
  const pan = panByPage[pageKey] ?? { x: 0, y: 0 };
  const pageHistory = historyByPage[pageKey] ?? { undo: [], redo: [] };
  const effectiveTool: ScratchpadTool = spacePanning ? 'pan' : tool;

  const liveStrokeRef = useRef<ScratchpadStroke | null>(null);
  const eraserCursorRef = useRef<{ x: number; y: number } | null>(null);
  const gestureRef = useRef<
    | { kind: 'draw'; pointerId: number }
    | {
        kind: 'erase';
        pointerId: number;
        snapshot: ScratchpadStroke[];
        changed: boolean;
      }
    | {
        kind: 'pan';
        pointerId: number;
        startClientX: number;
        startClientY: number;
        startPanX: number;
        startPanY: number;
      }
    | null
  >(null);

  const strokesRef = useRef(strokes);
  strokesRef.current = strokes;
  const panRef = useRef(pan);
  panRef.current = pan;

  // Render HiDPI canvas.
  const renderCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || stageSize.width <= 0 || stageSize.height <= 0) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const targetW = Math.round(stageSize.width * dpr);
    const targetH = Math.round(stageSize.height * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dark = isDarkSurface(rootRef.current);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, stageSize.width, stageSize.height);

    drawBackgroundOnContext(
      ctx,
      stageSize.width,
      stageSize.height,
      panRef.current.x,
      panRef.current.y,
      paper,
      dark,
    );

    ctx.save();
    ctx.translate(panRef.current.x, panRef.current.y);
    for (const stroke of strokesRef.current) {
      drawStrokeOnContext(ctx, stroke, dark);
    }
    if (liveStrokeRef.current) {
      drawStrokeOnContext(ctx, liveStrokeRef.current, dark);
    }
    ctx.restore();

    if (eraserCursorRef.current && effectiveTool === 'eraser') {
      ctx.save();
      ctx.beginPath();
      ctx.arc(
        eraserCursorRef.current.x,
        eraserCursorRef.current.y,
        11,
        0,
        Math.PI * 2,
      );
      ctx.strokeStyle = dark
        ? 'rgba(248, 113, 113, 0.85)'
        : 'rgba(220, 38, 38, 0.72)';
      ctx.lineWidth = 1.25;
      ctx.setLineDash([3, 3]);
      ctx.stroke();
      ctx.restore();
    }
  }, [stageSize.width, stageSize.height, paper, effectiveTool]);

  useEffect(() => {
    renderCanvas();
  }, [renderCanvas, strokes, pan.x, pan.y, themeRevision]);

  const commitPageStrokes = useCallback(
    (nextStrokes: ScratchpadStroke[], previousSnapshot: ScratchpadStroke[]) => {
      setHistoryByPage((prev) => {
        const entry = prev[pageKey] ?? { undo: [], redo: [] };
        return {
          ...prev,
          [pageKey]: {
            undo: [...entry.undo.slice(-(MAX_HISTORY - 1)), previousSnapshot],
            redo: [],
          },
        };
      });
      setBook((prev) => ({
        version: 1,
        updatedAt: Date.now(),
        pages: {
          ...prev.pages,
          [pageKey]: nextStrokes,
        },
      }));
    },
    [pageKey],
  );

  const handleUndo = useCallback(() => {
    setHistoryByPage((prev) => {
      const entry = prev[pageKey];
      if (!entry || entry.undo.length === 0) return prev;
      const previous = entry.undo[entry.undo.length - 1];
      const current = strokesRef.current;
      setBook((curr) => ({
        version: 1,
        updatedAt: Date.now(),
        pages: {
          ...curr.pages,
          [pageKey]: previous,
        },
      }));
      return {
        ...prev,
        [pageKey]: {
          undo: entry.undo.slice(0, -1),
          redo: [...entry.redo.slice(-(MAX_HISTORY - 1)), current],
        },
      };
    });
  }, [pageKey]);

  const handleRedo = useCallback(() => {
    setHistoryByPage((prev) => {
      const entry = prev[pageKey];
      if (!entry || entry.redo.length === 0) return prev;
      const next = entry.redo[entry.redo.length - 1];
      const current = strokesRef.current;
      setBook((curr) => ({
        version: 1,
        updatedAt: Date.now(),
        pages: {
          ...curr.pages,
          [pageKey]: next,
        },
      }));
      return {
        ...prev,
        [pageKey]: {
          undo: [...entry.undo.slice(-(MAX_HISTORY - 1)), current],
          redo: entry.redo.slice(0, -1),
        },
      };
    });
  }, [pageKey]);

  const handleClearPage = useCallback(() => {
    if (strokesRef.current.length === 0) return;
    commitPageStrokes([], strokesRef.current);
  }, [commitPageStrokes]);

  const handleResetPan = useCallback(() => {
    setPanByPage((prev) => ({ ...prev, [pageKey]: { x: 0, y: 0 } }));
  }, [pageKey]);

  const handleExportPng = useCallback(() => {
    const current = strokesRef.current;
    if (current.length === 0) return;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const stroke of current) {
      for (let i = 0; i < stroke.points.length; i += 2) {
        const px = stroke.points[i];
        const py = stroke.points[i + 1];
        if (px < minX) minX = px;
        if (py < minY) minY = py;
        if (px > maxX) maxX = px;
        if (py > maxY) maxY = py;
      }
    }
    if (!Number.isFinite(minX)) return;
    const pad = 32;
    const w = Math.max(320, Math.ceil(maxX - minX + pad * 2));
    const h = Math.max(200, Math.ceil(maxY - minY + pad * 2));
    const off = document.createElement('canvas');
    const scale = 2;
    off.width = w * scale;
    off.height = h * scale;
    const ctx = off.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    drawBackgroundOnContext(ctx, w, h, -minX + pad, -minY + pad, paper, false);
    ctx.save();
    ctx.translate(-minX + pad, -minY + pad);
    for (const stroke of current) {
      drawStrokeOnContext(ctx, stroke, false);
    }
    ctx.restore();
    const url = off.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download =
      scope === 'exam'
        ? `exam-whiteboard.png`
        : `exam-q${String(questionNumber).padStart(2, '0')}-steps.png`;
    a.click();
    setExportFeedback('已导出');
    window.setTimeout(() => setExportFeedback(''), 1600);
  }, [paper, scope, questionNumber]);

  const toCanvasLocal = (clientX: number, clientY: number) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return { sx: 0, sy: 0, wx: 0, wy: 0 };
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    return {
      sx,
      sy,
      wx: sx - panRef.current.x,
      wy: sy - panRef.current.y,
    };
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    event.currentTarget.focus({ preventScroll: true });
    if (event.button === 1 || effectiveTool === 'pan') {
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      gestureRef.current = {
        kind: 'pan',
        pointerId: event.pointerId,
        startClientX: event.clientX,
        startClientY: event.clientY,
        startPanX: panRef.current.x,
        startPanY: panRef.current.y,
      };
      return;
    }
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const { sx, sy, wx, wy } = toCanvasLocal(event.clientX, event.clientY);

    if (effectiveTool === 'eraser') {
      eraserCursorRef.current = { x: sx, y: sy };
      const snapshot = strokesRef.current;
      const filtered = snapshot.filter(
        (stroke) => !hitTestScratchpadStroke(stroke, wx, wy),
      );
      const changed = filtered.length !== snapshot.length;
      gestureRef.current = {
        kind: 'erase',
        pointerId: event.pointerId,
        snapshot,
        changed,
      };
      if (changed) {
        strokesRef.current = filtered;
        setBook((prev) => ({
          version: 1,
          updatedAt: Date.now(),
          pages: { ...prev.pages, [pageKey]: filtered },
        }));
      }
      renderCanvas();
      return;
    }

    const drawTool =
      effectiveTool === 'highlighter' || effectiveTool === 'line'
        ? effectiveTool
        : 'pen';
    const rx = roundCoord(wx);
    const ry = roundCoord(wy);
    liveStrokeRef.current = {
      id: makeStrokeId(),
      tool: drawTool,
      color,
      width: strokeWidth,
      points: [rx, ry, rx, ry],
    };
    gestureRef.current = { kind: 'draw', pointerId: event.pointerId };
    renderCanvas();
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const { sx, sy, wx, wy } = toCanvasLocal(event.clientX, event.clientY);
    if (effectiveTool === 'eraser') {
      eraserCursorRef.current = { x: sx, y: sy };
    } else if (eraserCursorRef.current) {
      eraserCursorRef.current = null;
    }

    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) {
      if (effectiveTool === 'eraser') renderCanvas();
      return;
    }

    if (gesture.kind === 'pan') {
      const nextX = Math.round(
        gesture.startPanX + (event.clientX - gesture.startClientX),
      );
      const nextY = Math.round(
        gesture.startPanY + (event.clientY - gesture.startClientY),
      );
      panRef.current = { x: nextX, y: nextY };
      setPanByPage((prev) => ({ ...prev, [pageKey]: { x: nextX, y: nextY } }));
      renderCanvas();
      return;
    }

    if (gesture.kind === 'erase') {
      const current = strokesRef.current;
      const filtered = current.filter(
        (stroke) => !hitTestScratchpadStroke(stroke, wx, wy),
      );
      if (filtered.length !== current.length) {
        gesture.changed = true;
        strokesRef.current = filtered;
        setBook((prev) => ({
          version: 1,
          updatedAt: Date.now(),
          pages: { ...prev.pages, [pageKey]: filtered },
        }));
      }
      renderCanvas();
      return;
    }

    const live = liveStrokeRef.current;
    if (!live) return;
    if (live.tool === 'line') {
      let endX = roundCoord(wx);
      let endY = roundCoord(wy);
      // Shift constrains straight line to horizontal, vertical, or 45-degree angles.
      if (event.shiftKey) {
        const dx = endX - live.points[0];
        const dy = endY - live.points[1];
        const angle =
          Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
        const dist = Math.hypot(dx, dy);
        endX = roundCoord(live.points[0] + Math.cos(angle) * dist);
        endY = roundCoord(live.points[1] + Math.sin(angle) * dist);
      }
      live.points = [live.points[0], live.points[1], endX, endY];
    } else {
      live.points = appendStrokePoint(live.points, wx, wy);
    }
    renderCanvas();
  };

  const finishGesture = (event?: ReactPointerEvent<HTMLCanvasElement>) => {
    const gesture = gestureRef.current;
    if (!gesture) return;
    if (event && gesture.pointerId !== event.pointerId) return;
    gestureRef.current = null;
    if (event && event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (gesture.kind === 'draw') {
      const finished = liveStrokeRef.current;
      liveStrokeRef.current = null;
      if (finished && finished.points.length >= 2) {
        commitPageStrokes(
          [...strokesRef.current, finished],
          strokesRef.current,
        );
      } else {
        renderCanvas();
      }
    } else if (gesture.kind === 'erase' && gesture.changed) {
      setHistoryByPage((prev) => {
        const entry = prev[pageKey] ?? { undo: [], redo: [] };
        return {
          ...prev,
          [pageKey]: {
            undo: [...entry.undo.slice(-(MAX_HISTORY - 1)), gesture.snapshot],
            redo: [],
          },
        };
      });
    }
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const dx = event.shiftKey && !event.deltaX ? event.deltaY : event.deltaX;
      const dy = event.shiftKey && !event.deltaX ? 0 : event.deltaY;
      const nextX = Math.round(panRef.current.x - dx);
      const nextY = Math.round(panRef.current.y - dy);
      panRef.current = { x: nextX, y: nextY };
      setPanByPage((prev) => ({
        ...prev,
        [pageKey]: { x: nextX, y: nextY },
      }));
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, [pageKey]);

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.nativeEvent.isComposing) return;
    const mod = event.ctrlKey || event.metaKey;
    const k = event.key.toLowerCase();
    if (mod && k === 'z') {
      event.preventDefault();
      event.stopPropagation();
      if (event.shiftKey) handleRedo();
      else handleUndo();
      return;
    }
    if (mod && k === 'y') {
      event.preventDefault();
      event.stopPropagation();
      handleRedo();
      return;
    }
    if (event.code === 'Space' && !mod) {
      event.preventDefault();
      event.stopPropagation();
      setSpacePanning(true);
      return;
    }
    if (mod || event.altKey) return;
    if (k === 'p') {
      event.preventDefault();
      event.stopPropagation();
      setTool('pen');
    } else if (k === 'm') {
      event.preventDefault();
      event.stopPropagation();
      setTool('highlighter');
    } else if (k === 'l') {
      event.preventDefault();
      event.stopPropagation();
      setTool('line');
    } else if (k === 'e') {
      event.preventDefault();
      event.stopPropagation();
      setTool('eraser');
    } else if (k === 'h') {
      event.preventDefault();
      event.stopPropagation();
      setTool('pan');
    }
  };

  const handleKeyUp = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.code === 'Space') {
      setSpacePanning(false);
    }
  };

  const questionStrokeCount = (
    book.pages[scratchpadPageKey('question', questionId)] ?? []
  ).length;
  const examStrokeCount = (
    book.pages[scratchpadPageKey('exam', questionId)] ?? []
  ).length;
  const isPanned = pan.x !== 0 || pan.y !== 0;
  const dark = isDarkSurface(rootRef.current);

  const cyclePaper = () => {
    const order: ScratchpadPaperStyle[] = ['grid', 'dot', 'lined', 'blank'];
    const next = order[(order.indexOf(paper) + 1) % order.length];
    onPaperChange(next);
  };

  const paperLabels: Record<ScratchpadPaperStyle, string> = {
    grid: '方格',
    dot: '点阵',
    lined: '横线',
    blank: '空白',
  };

  return (
    <aside
      ref={rootRef}
      className={`exam-scratchpad is-dock-${dock}`}
      aria-label="试卷草稿白板"
      onKeyDown={handleKeyDown}
      onKeyUp={handleKeyUp}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setSpacePanning(false);
        }
      }}
    >
      {dock !== 'expanded' && onResizeStart && (
        <div
          className="exam-scratchpad-resizer"
          role="separator"
          aria-orientation={dock === 'right' ? 'vertical' : 'horizontal'}
          aria-label="拖动调整白板大小"
          title="拖动调整白板大小"
          onPointerDown={onResizeStart}
        />
      )}

      {/* Compact Header: Scope Switch + Layout Mode + Close */}
      <header className="exam-scratchpad-head">
        <div
          className="exam-scratchpad-scope"
          role="tablist"
          aria-label="草稿范围"
        >
          <button
            type="button"
            role="tab"
            aria-selected={scope === 'question'}
            className={scope === 'question' ? 'is-active' : ''}
            onClick={() => onScopeChange('question')}
            title="当前题目的独立草稿页，切题自动切换"
          >
            第 {String(questionNumber).padStart(2, '0')} 题草稿
            {questionStrokeCount > 0 && (
              <i className="exam-scratchpad-dot" aria-hidden="true" />
            )}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={scope === 'exam'}
            className={scope === 'exam' ? 'is-active' : ''}
            onClick={() => onScopeChange('exam')}
            title="整套试卷共享草稿白板"
          >
            整卷白板
            {examStrokeCount > 0 && (
              <i className="exam-scratchpad-dot" aria-hidden="true" />
            )}
          </button>
        </div>

        <div className="exam-scratchpad-head-actions">
          <button
            type="button"
            className={`exam-sp-mini-btn${dock === 'right' ? ' is-active' : ''}`}
            title="右侧分栏"
            aria-label="白板停靠右侧"
            onClick={() => onDockChange('right')}
          >
            右侧
          </button>
          <button
            type="button"
            className={`exam-sp-mini-btn${dock === 'bottom' ? ' is-active' : ''}`}
            title="底部展开"
            aria-label="白板停靠底部"
            onClick={() => onDockChange('bottom')}
          >
            底部
          </button>
          <button
            type="button"
            className={`exam-sp-mini-btn${dock === 'expanded' ? ' is-active' : ''}`}
            title={dock === 'expanded' ? '恢复分栏' : '全屏白板'}
            aria-label={dock === 'expanded' ? '恢复分栏' : '全屏白板'}
            onClick={() =>
              onDockChange(dock === 'expanded' ? 'right' : 'expanded')
            }
          >
            {dock === 'expanded' ? '还原' : '全屏'}
          </button>
          <button
            type="button"
            className="exam-sp-close-btn"
            aria-label="收起白板"
            title="收起白板 (W)"
            onClick={onClose}
          >
            ×
          </button>
        </div>
      </header>

      {/* Compact Drawing Toolbar */}
      <div
        className="exam-scratchpad-toolbar"
        role="toolbar"
        aria-label="白板绘制工具"
      >
        <div className="exam-sp-group">
          <button
            type="button"
            className={`exam-sp-tool${effectiveTool === 'pen' ? ' is-active' : ''}`}
            aria-pressed={effectiveTool === 'pen'}
            title="手写画笔 (P)"
            onClick={() => setTool('pen')}
          >
            <svg
              viewBox="0 0 16 16"
              width="13"
              height="13"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M11.4 2.4a1.5 1.5 0 0 1 2.1 2.1L5.8 12.2l-3.1.8.8-3.1 7.9-7.5Z" />
              <path d="m9.8 4 2.1 2.1" />
            </svg>
            <span>画笔</span>
          </button>
          <button
            type="button"
            className={`exam-sp-tool${effectiveTool === 'highlighter' ? ' is-active' : ''}`}
            aria-pressed={effectiveTool === 'highlighter'}
            title="荧光标记 (M)"
            onClick={() => setTool('highlighter')}
          >
            <svg
              viewBox="0 0 16 16"
              width="13"
              height="13"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="m9.5 2.4 4.1 4.1-6 6-4.1-4.1 6-6Z" />
              <path d="M3.5 8.4 2.1 13l4.6-1.4" />
            </svg>
            <span>荧光</span>
          </button>
          <button
            type="button"
            className={`exam-sp-tool${effectiveTool === 'line' ? ' is-active' : ''}`}
            aria-pressed={effectiveTool === 'line'}
            title="直线 / 矩阵竖线 (L，按住 Shift 水平/垂直)"
            onClick={() => setTool('line')}
          >
            <svg
              viewBox="0 0 16 16"
              width="13"
              height="13"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M3 13 13 3" />
            </svg>
            <span>直线</span>
          </button>
          <button
            type="button"
            className={`exam-sp-tool${effectiveTool === 'eraser' ? ' is-active' : ''}`}
            aria-pressed={effectiveTool === 'eraser'}
            title="笔画橡皮，划过即擦除整笔 (E)"
            onClick={() => setTool('eraser')}
          >
            <svg
              viewBox="0 0 16 16"
              width="13"
              height="13"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="m8.2 3.2 4.6 4.6a1.2 1.2 0 0 1 0 1.7l-2.9 2.9a1.2 1.2 0 0 1-.8.4H5.5l-2.5-2.5a1.2 1.2 0 0 1 0-1.7l3.5-5.4a1.2 1.2 0 0 1 1.7 0Z" />
              <path d="M5.5 12.8h8" />
            </svg>
            <span>橡皮</span>
          </button>
          <button
            type="button"
            className={`exam-sp-tool is-icon${effectiveTool === 'pan' ? ' is-active' : ''}`}
            aria-pressed={effectiveTool === 'pan'}
            aria-label="抓手拖动画布"
            title="抓手拖动画布 (H / 按住空格拖动 / 滚轮平移)"
            onClick={() => setTool('pan')}
          >
            <svg
              viewBox="0 0 16 16"
              width="13"
              height="13"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.45"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M5.6 8V4a.85.85 0 0 1 1.7 0v3.1" />
              <path d="M7.3 7.1V3.2a.85.85 0 0 1 1.7 0v3.9" />
              <path d="M9 7.1V4a.85.85 0 0 1 1.7 0v4" />
              <path d="M10.7 8V5.6a.85.85 0 0 1 1.7 0v4.1a4 4 0 0 1-4 4H7.5a3.4 3.4 0 0 1-3-1.7L3 9.4a.85.85 0 0 1 1.3-1l1.3 1.2" />
            </svg>
          </button>
        </div>

        <span className="exam-sp-sep" aria-hidden="true" />

        {/* Colors */}
        <div className="exam-sp-swatches" role="group" aria-label="墨水颜色">
          {SCRATCHPAD_COLORS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`exam-sp-swatch${color === item.id ? ' is-active' : ''}`}
              aria-label={item.label}
              aria-pressed={color === item.id}
              title={item.label}
              style={{
                backgroundColor: dark ? item.swatchDark : item.swatchLight,
              }}
              onClick={() => {
                setColor(item.id);
                if (tool === 'eraser' || tool === 'pan') setTool('pen');
              }}
            />
          ))}
        </div>

        <span className="exam-sp-sep" aria-hidden="true" />

        {/* Stroke Width */}
        <div className="exam-sp-widths" role="group" aria-label="笔触粗细">
          {SCRATCHPAD_WIDTHS.map((w) => (
            <button
              key={w.value}
              type="button"
              className={`exam-sp-width${strokeWidth === w.value ? ' is-active' : ''}`}
              aria-label={`笔触${w.label}`}
              aria-pressed={strokeWidth === w.value}
              title={`笔触：${w.label}`}
              onClick={() => setStrokeWidth(w.value)}
            >
              <i
                style={{
                  width: `${Math.max(3, w.value * 1.4)}px`,
                  height: `${Math.max(3, w.value * 1.4)}px`,
                }}
              />
            </button>
          ))}
        </div>

        <span className="exam-sp-sep" aria-hidden="true" />

        {/* Paper Style & Actions */}
        <div className="exam-sp-group exam-sp-ops">
          <button
            type="button"
            className="exam-sp-tool"
            title="切换草稿底纹（方格 / 点阵 / 横线 / 空白）"
            onClick={cyclePaper}
          >
            {paperLabels[paper]}
          </button>
          <button
            type="button"
            className="exam-sp-tool is-icon"
            aria-label="撤销"
            title="撤销 (Ctrl+Z)"
            disabled={pageHistory.undo.length === 0}
            onClick={handleUndo}
          >
            ↶
          </button>
          <button
            type="button"
            className="exam-sp-tool is-icon"
            aria-label="重做"
            title="重做 (Ctrl+Y)"
            disabled={pageHistory.redo.length === 0}
            onClick={handleRedo}
          >
            ↷
          </button>
          {isPanned && (
            <button
              type="button"
              className="exam-sp-tool"
              title="回到画布起点"
              onClick={handleResetPan}
            >
              回原点
            </button>
          )}
          <button
            type="button"
            className="exam-sp-tool"
            title="导出当前步骤为 PNG 图片"
            disabled={strokes.length === 0}
            onClick={handleExportPng}
          >
            {exportFeedback || '导出'}
          </button>
          <button
            type="button"
            className="exam-sp-tool is-danger"
            title="清空当前页草稿（可撤销）"
            disabled={strokes.length === 0}
            onClick={handleClearPage}
          >
            清空
          </button>
        </div>
      </div>

      {/* Interactive Infinite Scratchpad Canvas */}
      <div ref={stageRef} className="exam-scratchpad-stage">
        <canvas
          ref={canvasRef}
          tabIndex={0}
          className={`exam-scratchpad-canvas tool-${effectiveTool}`}
          aria-label={
            scope === 'exam'
              ? '整卷草稿白板画布'
              : `第 ${questionNumber} 题步骤草稿画布`
          }
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishGesture}
          onPointerCancel={finishGesture}
          onPointerLeave={() => {
            if (eraserCursorRef.current) {
              eraserCursorRef.current = null;
              renderCanvas();
            }
          }}
        />
        {strokes.length === 0 && (
          <div className="exam-scratchpad-empty" aria-hidden="true">
            <span>鼠标直接书写推导步骤</span>
            <small>滚轮 / 空格拖动可向下延展 · L 画直线 · E 擦除整笔</small>
          </div>
        )}
      </div>
    </aside>
  );
}
