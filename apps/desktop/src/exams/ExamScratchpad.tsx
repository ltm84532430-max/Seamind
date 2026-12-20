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
  clampScratchpadZoom,
  computeHandwritingWeight,
  estimateTextStrokeBox,
  filterHandwritingPoint,
  finalizeHandwritingWeights,
  hitTestScratchpadStroke,
  isStraightLineCandidate,
  loadExamScratchpad,
  resolveStrokeColor,
  roundCoord,
  saveExamScratchpad,
  SCRATCHPAD_COLORS,
  SCRATCHPAD_WIDTHS,
  scratchpadPageKey,
  snapLineEndpoint,
  textStrokeFontSize,
  type ExamScratchpadBook,
  type ScratchpadDockMode,
  type ScratchpadPaperStyle,
  type ScratchpadScope,
  type ScratchpadStroke,
  type ScratchpadTool,
  type ScratchpadViewport,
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
const HOLD_STRAIGHTEN_MS = 340;
const DEFAULT_VIEWPORT: ScratchpadViewport = { x: 0, y: 0, zoom: 1 };

interface SpineSample {
  x: number;
  y: number;
  r: number;
}

function makeStrokeId(): string {
  return `st_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function isDarkSurface(el: HTMLElement | null): boolean {
  const shell = el?.closest<HTMLElement>('.app-shell[data-theme]');
  const theme = shell?.getAttribute('data-theme');
  return theme === 'dark' || theme === 'navy' || theme === 'purple';
}

function samplePenSpine(
  pts: number[],
  weights: number[] | undefined,
  baseWidth: number,
): SpineSample[] {
  const count = Math.floor(pts.length / 2);
  const weightAt = (idx: number): number => {
    if (weights && idx < weights.length) return weights[idx];
    return 0.94;
  };
  const baseRadius = Math.max(0.5, baseWidth * 0.52);

  if (count === 0) return [];
  if (count === 1) {
    return [{ x: pts[0], y: pts[1], r: baseRadius * weightAt(0) }];
  }
  if (count === 2) {
    const r0 = baseRadius * weightAt(0);
    const r1 = baseRadius * weightAt(1);
    return [
      { x: pts[0], y: pts[1], r: r0 },
      { x: pts[2], y: pts[3], r: r1 },
    ];
  }

  const spine: SpineSample[] = [
    { x: pts[0], y: pts[1], r: baseRadius * weightAt(0) },
  ];

  let prevX = pts[0];
  let prevY = pts[1];
  let prevR = baseRadius * weightAt(0);

  for (let i = 1; i < count - 1; i += 1) {
    const cx = pts[i * 2];
    const cy = pts[i * 2 + 1];
    const cr = baseRadius * weightAt(i);
    const endX = (cx + pts[(i + 1) * 2]) * 0.5;
    const endY = (cy + pts[(i + 1) * 2 + 1]) * 0.5;
    const endR = (cr + baseRadius * weightAt(i + 1)) * 0.5;

    const segDist =
      Math.hypot(cx - prevX, cy - prevY) + Math.hypot(endX - cx, endY - cy);
    const steps = segDist > 12 ? 4 : segDist > 5 ? 3 : 2;

    for (let s = 1; s <= steps; s += 1) {
      const t = s / steps;
      const mt = 1 - t;
      const sx = mt * mt * prevX + 2 * mt * t * cx + t * t * endX;
      const sy = mt * mt * prevY + 2 * mt * t * cy + t * t * endY;
      const sr = mt * mt * prevR + 2 * mt * t * cr + t * t * endR;
      const last = spine[spine.length - 1];
      if (Math.hypot(sx - last.x, sy - last.y) >= 0.35) {
        spine.push({ x: sx, y: sy, r: sr });
      }
    }
    prevX = endX;
    prevY = endY;
    prevR = endR;
  }

  const lastX = pts[(count - 1) * 2];
  const lastY = pts[(count - 1) * 2 + 1];
  const lastR = baseRadius * weightAt(count - 1);
  if (
    Math.hypot(
      lastX - spine[spine.length - 1].x,
      lastY - spine[spine.length - 1].y,
    ) >= 0.25
  ) {
    spine.push({ x: lastX, y: lastY, r: lastR });
  }
  return spine;
}

/**
 * Renders velocity-modulated calligraphic gel-pen strokes as a smooth filled variable-width ribbon.
 */
function drawCalligraphicPenStroke(
  ctx: CanvasRenderingContext2D,
  stroke: ScratchpadStroke,
  inkColor: string,
): void {
  const spine = samplePenSpine(stroke.points, stroke.weights, stroke.width);
  if (spine.length === 0) return;

  ctx.save();
  ctx.fillStyle = inkColor;

  if (spine.length === 1) {
    ctx.beginPath();
    ctx.arc(spine[0].x, spine[0].y, Math.max(0.9, spine[0].r), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  const n = spine.length;
  const leftX = new Float64Array(n);
  const leftY = new Float64Array(n);
  const rightX = new Float64Array(n);
  const rightY = new Float64Array(n);

  for (let i = 0; i < n; i += 1) {
    const prev = spine[Math.max(0, i - 1)];
    const next = spine[Math.min(n - 1, i + 1)];
    let tx = next.x - prev.x;
    let ty = next.y - prev.y;
    const len = Math.hypot(tx, ty);
    if (len < 0.001) {
      tx = 1;
      ty = 0;
    } else {
      tx /= len;
      ty /= len;
    }
    const nx = -ty;
    const ny = tx;
    const r = Math.max(0.42, spine[i].r);
    leftX[i] = spine[i].x + nx * r;
    leftY[i] = spine[i].y + ny * r;
    rightX[i] = spine[i].x - nx * r;
    rightY[i] = spine[i].y - ny * r;
  }

  const first = spine[0];
  const last = spine[n - 1];
  const startAngle = Math.atan2(leftY[0] - first.y, leftX[0] - first.x);
  const endAngle = Math.atan2(leftY[n - 1] - last.y, leftX[n - 1] - last.x);

  ctx.beginPath();
  ctx.moveTo(leftX[0], leftY[0]);
  for (let i = 1; i < n; i += 1) {
    ctx.lineTo(leftX[i], leftY[i]);
  }
  ctx.arc(
    last.x,
    last.y,
    Math.max(0.42, last.r),
    endAngle,
    endAngle + Math.PI,
    true,
  );
  for (let i = n - 1; i >= 0; i -= 1) {
    ctx.lineTo(rightX[i], rightY[i]);
  }
  ctx.arc(
    first.x,
    first.y,
    Math.max(0.42, first.r),
    startAngle + Math.PI,
    startAngle,
    true,
  );
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawTextStroke(
  ctx: CanvasRenderingContext2D,
  stroke: ScratchpadStroke,
  inkColor: string,
): void {
  const content = stroke.text;
  if (!content) return;
  const x = stroke.points[0] ?? 0;
  const y = stroke.points[1] ?? 0;
  const fontSize = textStrokeFontSize(stroke.width);
  const lineHeight = fontSize * 1.45;
  ctx.save();
  ctx.fillStyle = inkColor;
  ctx.font = `500 ${fontSize}px 'Segoe UI', 'Microsoft YaHei UI', system-ui, sans-serif`;
  ctx.textBaseline = 'top';
  const lines = content.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    ctx.fillText(lines[i], x, y + i * lineHeight);
  }
  ctx.restore();
}

function drawStrokeOnContext(
  ctx: CanvasRenderingContext2D,
  stroke: ScratchpadStroke,
  dark: boolean,
): void {
  const inkColor = resolveStrokeColor(stroke.color, dark);
  if (stroke.tool === 'text') {
    drawTextStroke(ctx, stroke, inkColor);
    return;
  }
  const pts = stroke.points;
  if (pts.length < 2) return;

  if (stroke.tool === 'pen') {
    drawCalligraphicPenStroke(ctx, stroke, inkColor);
    return;
  }

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = inkColor;
  ctx.fillStyle = inkColor;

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
  vp: ScratchpadViewport,
  paper: ScratchpadPaperStyle,
  dark: boolean,
): void {
  if (paper === 'blank') return;
  const baseStep = paper === 'lined' ? 28 : 24;
  let step = baseStep * vp.zoom;
  // Keep grid readable when zoomed very far out or in.
  while (step < 12) step *= 2;
  while (step > 96) step /= 2;

  const offsetX = ((vp.x % step) + step) % step;
  const offsetY = ((vp.y % step) + step) % step;

  ctx.save();
  if (paper === 'dot') {
    ctx.fillStyle = dark
      ? 'rgba(226, 232, 240, 0.16)'
      : 'rgba(71, 85, 105, 0.22)';
    const dotSize = vp.zoom >= 1.5 ? 2 : 1.5;
    const half = dotSize / 2;
    for (let x = offsetX; x < width; x += step) {
      for (let y = offsetY; y < height; y += step) {
        ctx.fillRect(x - half, y - half, dotSize, dotSize);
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
  const textEditorRef = useRef<HTMLTextAreaElement>(null);

  const [book, setBook] = useState<ExamScratchpadBook>(() =>
    loadExamScratchpad(bookKey, examId),
  );
  const [tool, setTool] = useState<ScratchpadTool>('pen');
  const [color, setColor] = useState<string>('ink');
  const [strokeWidth, setStrokeWidth] = useState<number>(2);
  const [spacePanning, setSpacePanning] = useState(false);
  const [viewportByPage, setViewportByPage] = useState<
    Record<string, ScratchpadViewport>
  >({});
  const [historyByPage, setHistoryByPage] = useState<
    Record<string, { undo: ScratchpadStroke[][]; redo: ScratchpadStroke[][] }>
  >({});
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const [themeRevision, setThemeRevision] = useState(0);
  const [exportFeedback, setExportFeedback] = useState('');
  const [snapToast, setSnapToast] = useState('');
  const [textDraft, setTextDraft] = useState<{
    wx: number;
    wy: number;
    value: string;
  } | null>(null);

  // Reload saved scratchpad when switching exam.
  useEffect(() => {
    setBook(loadExamScratchpad(bookKey, examId));
    setHistoryByPage({});
    setViewportByPage({});
    setTextDraft(null);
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
  const viewport = viewportByPage[pageKey] ?? DEFAULT_VIEWPORT;
  const pageHistory = historyByPage[pageKey] ?? { undo: [], redo: [] };
  const effectiveTool: ScratchpadTool = spacePanning ? 'pan' : tool;

  const liveStrokeRef = useRef<ScratchpadStroke | null>(null);
  const eraserCursorRef = useRef<{ x: number; y: number } | null>(null);
  const holdStraightenTimerRef = useRef<number | undefined>(undefined);
  const snapToastTimerRef = useRef<number | undefined>(undefined);
  const lastSampleTimeRef = useRef<number>(0);
  const lastScreenPtRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const gestureRef = useRef<
    | { kind: 'draw'; pointerId: number; snappedLine: boolean }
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
  const viewportRef = useRef(viewport);
  viewportRef.current = viewport;

  const clearHoldTimer = useCallback(() => {
    if (holdStraightenTimerRef.current !== undefined) {
      window.clearTimeout(holdStraightenTimerRef.current);
      holdStraightenTimerRef.current = undefined;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearHoldTimer();
      if (snapToastTimerRef.current !== undefined) {
        window.clearTimeout(snapToastTimerRef.current);
      }
    };
  }, [clearHoldTimer]);

  const showSnapToast = useCallback((message: string) => {
    setSnapToast(message);
    if (snapToastTimerRef.current !== undefined) {
      window.clearTimeout(snapToastTimerRef.current);
    }
    snapToastTimerRef.current = window.setTimeout(() => {
      snapToastTimerRef.current = undefined;
      setSnapToast('');
    }, 950);
  }, []);

  // Focus inline text input whenever opened.
  useEffect(() => {
    if (textDraft) {
      window.requestAnimationFrame(() => textEditorRef.current?.focus());
    }
  }, [textDraft?.wx, textDraft?.wy]);

  // Clear inline text editor when page changes.
  useEffect(() => {
    setTextDraft(null);
  }, [pageKey]);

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
    const vp = viewportRef.current;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, stageSize.width, stageSize.height);

    drawBackgroundOnContext(
      ctx,
      stageSize.width,
      stageSize.height,
      vp,
      paper,
      dark,
    );

    ctx.save();
    ctx.translate(vp.x, vp.y);
    ctx.scale(vp.zoom, vp.zoom);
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
  }, [
    renderCanvas,
    strokes,
    viewport.x,
    viewport.y,
    viewport.zoom,
    themeRevision,
  ]);

  const setCurrentViewport = useCallback(
    (updater: (prev: ScratchpadViewport) => ScratchpadViewport) => {
      setViewportByPage((prev) => {
        const curr = prev[pageKey] ?? DEFAULT_VIEWPORT;
        const next = updater(curr);
        viewportRef.current = next;
        return { ...prev, [pageKey]: next };
      });
    },
    [pageKey],
  );

  const zoomAtPoint = useCallback(
    (factor: number, sx: number, sy: number) => {
      setCurrentViewport((curr) => {
        const nextZoom = clampScratchpadZoom(curr.zoom * factor);
        if (nextZoom === curr.zoom) return curr;
        const ratio = nextZoom / curr.zoom;
        return {
          x: Math.round((sx - (sx - curr.x) * ratio) * 10) / 10,
          y: Math.round((sy - (sy - curr.y) * ratio) * 10) / 10,
          zoom: nextZoom,
        };
      });
    },
    [setCurrentViewport],
  );

  const zoomAtCenter = useCallback(
    (factor: number) => {
      const cx = stageSize.width > 0 ? stageSize.width / 2 : 200;
      const cy = stageSize.height > 0 ? stageSize.height / 2 : 200;
      zoomAtPoint(factor, cx, cy);
    },
    [stageSize.width, stageSize.height, zoomAtPoint],
  );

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

  const commitTextDraft = useCallback(() => {
    if (!textDraft) return;
    const content = textDraft.value.replace(/\s+$/g, '');
    setTextDraft(null);
    if (!content.trim()) return;
    const stroke: ScratchpadStroke = {
      id: makeStrokeId(),
      tool: 'text',
      color,
      width: strokeWidth,
      points: [roundCoord(textDraft.wx), roundCoord(textDraft.wy)],
      text: content,
    };
    commitPageStrokes([...strokesRef.current, stroke], strokesRef.current);
  }, [textDraft, color, strokeWidth, commitPageStrokes]);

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
    setTextDraft(null);
    if (strokesRef.current.length === 0) return;
    commitPageStrokes([], strokesRef.current);
  }, [commitPageStrokes]);

  const handleResetView = useCallback(() => {
    setCurrentViewport(() => ({ ...DEFAULT_VIEWPORT }));
  }, [setCurrentViewport]);

  const handleExportPng = useCallback(() => {
    const current = strokesRef.current;
    if (current.length === 0) return;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const stroke of current) {
      if (stroke.tool === 'text') {
        const box = estimateTextStrokeBox(stroke);
        if (box.x < minX) minX = box.x;
        if (box.y < minY) minY = box.y;
        if (box.x + box.width > maxX) maxX = box.x + box.width;
        if (box.y + box.height > maxY) maxY = box.y + box.height;
        continue;
      }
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
    drawBackgroundOnContext(
      ctx,
      w,
      h,
      { x: -minX + pad, y: -minY + pad, zoom: 1 },
      paper,
      false,
    );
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
        ? 'exam-whiteboard.png'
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
    const vp = viewportRef.current;
    return {
      sx,
      sy,
      wx: (sx - vp.x) / vp.zoom,
      wy: (sy - vp.y) / vp.zoom,
    };
  };

  const scheduleHoldStraighten = useCallback(() => {
    clearHoldTimer();
    holdStraightenTimerRef.current = window.setTimeout(() => {
      holdStraightenTimerRef.current = undefined;
      const gesture = gestureRef.current;
      const live = liveStrokeRef.current;
      if (
        !gesture ||
        gesture.kind !== 'draw' ||
        gesture.snappedLine ||
        !live ||
        live.tool !== 'pen'
      ) {
        return;
      }
      const zoom = viewportRef.current.zoom;
      if (!isStraightLineCandidate(live.points, zoom)) return;
      const x0 = live.points[0];
      const y0 = live.points[1];
      const x1 = live.points[live.points.length - 2];
      const y1 = live.points[live.points.length - 1];
      const snapped = snapLineEndpoint(x0, y0, x1, y1, false, 6);
      live.tool = 'line';
      live.points = [x0, y0, snapped.x, snapped.y];
      live.weights = undefined;
      gesture.snappedLine = true;
      showSnapToast('已自动拉直');
      renderCanvas();
    }, HOLD_STRAIGHTEN_MS);
  }, [clearHoldTimer, renderCanvas, showSnapToast]);

  const handlePointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (textDraft) {
      commitTextDraft();
    }
    event.currentTarget.focus({ preventScroll: true });
    if (event.button === 1 || effectiveTool === 'pan') {
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      gestureRef.current = {
        kind: 'pan',
        pointerId: event.pointerId,
        startClientX: event.clientX,
        startClientY: event.clientY,
        startPanX: viewportRef.current.x,
        startPanY: viewportRef.current.y,
      };
      return;
    }
    if (event.button !== 0) return;
    event.preventDefault();
    const { sx, sy, wx, wy } = toCanvasLocal(event.clientX, event.clientY);

    if (effectiveTool === 'text') {
      setTextDraft({ wx: roundCoord(wx), wy: roundCoord(wy), value: '' });
      return;
    }

    event.currentTarget.setPointerCapture(event.pointerId);

    if (effectiveTool === 'eraser') {
      eraserCursorRef.current = { x: sx, y: sy };
      const eraserRadiusWorld = 11 / viewportRef.current.zoom;
      const snapshot = strokesRef.current;
      const filtered = snapshot.filter(
        (stroke) => !hitTestScratchpadStroke(stroke, wx, wy, eraserRadiusWorld),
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
    lastSampleTimeRef.current = performance.now();
    lastScreenPtRef.current = { x: sx, y: sy };
    liveStrokeRef.current = {
      id: makeStrokeId(),
      tool: drawTool,
      color,
      width: strokeWidth,
      points: [rx, ry, rx, ry],
      weights: drawTool === 'pen' ? [0.92, 0.96] : undefined,
    };
    gestureRef.current = {
      kind: 'draw',
      pointerId: event.pointerId,
      snappedLine: drawTool === 'line',
    };
    if (drawTool === 'pen') {
      scheduleHoldStraighten();
    }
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
      setCurrentViewport((curr) => ({ ...curr, x: nextX, y: nextY }));
      renderCanvas();
      return;
    }

    if (gesture.kind === 'erase') {
      const eraserRadiusWorld = 11 / viewportRef.current.zoom;
      const current = strokesRef.current;
      const filtered = current.filter(
        (stroke) => !hitTestScratchpadStroke(stroke, wx, wy, eraserRadiusWorld),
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
      const snapped = snapLineEndpoint(
        live.points[0],
        live.points[1],
        wx,
        wy,
        event.shiftKey,
        4.5,
      );
      live.points = [live.points[0], live.points[1], snapped.x, snapped.y];
    } else if (live.tool === 'pen') {
      const screenDelta = Math.hypot(
        sx - lastScreenPtRef.current.x,
        sy - lastScreenPtRef.current.y,
      );
      if (screenDelta > 2.5) {
        lastScreenPtRef.current = { x: sx, y: sy };
        scheduleHoldStraighten();
      }
      const minDist = Math.max(0.85, 1.25 / viewportRef.current.zoom);
      const filtered = filterHandwritingPoint(live.points, wx, wy, minDist);
      if (!filtered) return;
      const now = performance.now();
      const dt = now - lastSampleTimeRef.current;
      lastSampleTimeRef.current = now;
      const prevX = live.points[live.points.length - 2];
      const prevY = live.points[live.points.length - 1];
      const dist = Math.hypot(filtered.x - prevX, filtered.y - prevY);
      const weights = live.weights ?? [];
      const prevWeight = weights.length ? weights[weights.length - 1] : 0.96;
      const nextWeight = computeHandwritingWeight(dist, dt, prevWeight);
      live.points = [...live.points, filtered.x, filtered.y];
      live.weights = [...weights, nextWeight];
    } else {
      live.points = appendStrokePoint(
        live.points,
        wx,
        wy,
        Math.max(1.0, 1.6 / viewportRef.current.zoom),
      );
    }
    renderCanvas();
  };

  const finishGesture = (event?: ReactPointerEvent<HTMLCanvasElement>) => {
    clearHoldTimer();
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
        if (finished.tool === 'pen' && finished.weights) {
          finished.weights = finalizeHandwritingWeights(finished.weights);
        }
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

  // Native non-passive wheel listener: Ctrl/Cmd + wheel zooms at cursor; plain wheel pans.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const unit =
        event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? rect.height : 1;
      if (event.ctrlKey || event.metaKey) {
        const sx = event.clientX - rect.left;
        const sy = event.clientY - rect.top;
        const factor = Math.exp(-event.deltaY * unit * 0.0016);
        zoomAtPoint(factor, sx, sy);
        return;
      }
      const dx =
        (event.shiftKey && !event.deltaX ? event.deltaY : event.deltaX) * unit;
      const dy = (event.shiftKey && !event.deltaX ? 0 : event.deltaY) * unit;
      setCurrentViewport((curr) => ({
        ...curr,
        x: Math.round(curr.x - dx),
        y: Math.round(curr.y - dy),
      }));
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, [pageKey, setCurrentViewport, zoomAtPoint]);

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (
      event.target instanceof HTMLElement &&
      event.target.tagName === 'TEXTAREA'
    ) {
      return;
    }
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
    if (mod && (k === '=' || k === '+')) {
      event.preventDefault();
      event.stopPropagation();
      zoomAtCenter(1.18);
      return;
    }
    if (mod && k === '-') {
      event.preventDefault();
      event.stopPropagation();
      zoomAtCenter(0.85);
      return;
    }
    if (mod && k === '0') {
      event.preventDefault();
      event.stopPropagation();
      handleResetView();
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
    } else if (k === 't') {
      event.preventDefault();
      event.stopPropagation();
      setTool('text');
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
  const isViewMoved =
    viewport.x !== 0 || viewport.y !== 0 || Math.abs(viewport.zoom - 1) > 0.005;
  const zoomPercent = Math.round(viewport.zoom * 100);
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
            title="拟真手写画笔 (P，画完直线停顿 0.3 秒自动拉直)"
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
            title="直线 / 矩阵竖线 (L，自动微磁吸水平垂直，按住 Shift 锁定 45°)"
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
            className={`exam-sp-tool${effectiveTool === 'text' ? ' is-active' : ''}`}
            aria-pressed={effectiveTool === 'text'}
            title="点击画布输入文字或数字步骤 (T)"
            onClick={() => setTool('text')}
          >
            <svg
              viewBox="0 0 16 16"
              width="13"
              height="13"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.55"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M3.2 3.5h9.6M8 3.5v9M5.8 12.5h4.4" />
            </svg>
            <span>文字</span>
          </button>
          <button
            type="button"
            className={`exam-sp-tool${effectiveTool === 'eraser' ? ' is-active' : ''}`}
            aria-pressed={effectiveTool === 'eraser'}
            title="笔画橡皮，划过即擦除整笔或文字 (E)"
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
            title="抓手拖动画布 (H / 按住空格拖动 / 滚轮平移 / Ctrl+滚轮缩放)"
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

        {/* Zoom Controls */}
        <div className="exam-sp-zoom" role="group" aria-label="白板缩放">
          <button
            type="button"
            className="exam-sp-tool is-icon"
            aria-label="缩小白板"
            title="缩小 (Ctrl + 滚轮向下 / Ctrl+-)"
            onClick={() => zoomAtCenter(0.85)}
          >
            −
          </button>
          <button
            type="button"
            className="exam-sp-zoom-readout"
            title="重置为 100% 并回到原点 (Ctrl+0)"
            onClick={handleResetView}
          >
            {zoomPercent}%
          </button>
          <button
            type="button"
            className="exam-sp-tool is-icon"
            aria-label="放大白板"
            title="放大 (Ctrl + 滚轮向上 / Ctrl+=)"
            onClick={() => zoomAtCenter(1.18)}
          >
            +
          </button>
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
          {isViewMoved && (
            <button
              type="button"
              className="exam-sp-tool"
              title="回到画布起点并重置 100% (Ctrl+0)"
              onClick={handleResetView}
            >
              复位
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

      {/* Interactive Infinite Zoomable Scratchpad Canvas */}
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
        {textDraft && (
          <textarea
            ref={textEditorRef}
            className="exam-scratchpad-text-input"
            aria-label="输入草稿文字"
            placeholder="输入步骤或数字… (Ctrl+Enter 完成)"
            rows={2}
            value={textDraft.value}
            style={{
              left: `${viewport.x + textDraft.wx * viewport.zoom}px`,
              top: `${viewport.y + textDraft.wy * viewport.zoom}px`,
              color: resolveStrokeColor(color, dark),
              fontSize: `${Math.max(11, textStrokeFontSize(strokeWidth) * viewport.zoom)}px`,
            }}
            onChange={(event) =>
              setTextDraft((prev) =>
                prev ? { ...prev, value: event.target.value } : null,
              )
            }
            onBlur={commitTextDraft}
            onKeyDown={(event) => {
              event.stopPropagation();
              if (event.key === 'Escape') {
                event.preventDefault();
                setTextDraft(null);
              } else if (
                (event.ctrlKey || event.metaKey) &&
                event.key === 'Enter'
              ) {
                event.preventDefault();
                commitTextDraft();
              }
            }}
          />
        )}
        {snapToast && (
          <div
            className="exam-scratchpad-toast"
            role="status"
            aria-live="polite"
          >
            {snapToast}
          </div>
        )}
        {strokes.length === 0 && !textDraft && (
          <div className="exam-scratchpad-empty" aria-hidden="true">
            <span>鼠标直接书写推导步骤（拟真笔锋 + 停顿自动拉直）</span>
            <small>
              Ctrl + 滚轮缩放 · 滚轮/空格拖动平移 · L 直线 · T 文字 · E 擦除
            </small>
          </div>
        )}
      </div>
    </aside>
  );
}
