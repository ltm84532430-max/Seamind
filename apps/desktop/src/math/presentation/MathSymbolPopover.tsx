import { useState, type ReactNode } from 'react';
import {
  MATRIX_NAMES,
  MAX_MATRIX_DIM,
  MIN_MATRIX_DIM,
  type MatrixName,
} from '../solvers/matrix-algebra';

export type MathCalculatorAction =
  | 'backspace'
  | 'cursorLeft'
  | 'cursorRight'
  | 'enter'
  | 'undo'
  | 'redo'
  | 'clearAll'
  | 'ans';

export type MathCalculatorTab = 'main' | 'abc' | 'func' | 'matrix';

export interface MathSymbolInsertPayload {
  text: string;
  /** Cursor offset from start of inserted text (or selection range) */
  cursorOffset: number;
  selectLength?: number;
  /** Optional wrapper applied when the input has an active text selection */
  wrapPrefix?: string;
  wrapSuffix?: string;
  /** Special calculator edit/navigation action */
  action?: MathCalculatorAction;
}

export interface ActiveMatrixEditInfo {
  name: MatrixName;
  rows: number;
  cols: number;
}

export interface MathSymbolPopoverProps {
  onInsert: (payload: MathSymbolInsertPayload) => void;
  onClose: () => void;
  activeTab?: MathCalculatorTab;
  onChangeTab?: (tab: MathCalculatorTab) => void;
  canUndo?: boolean;
  canRedo?: boolean;
  canClear?: boolean;
  lastAnsLabel?: string | null;
  activeMatrixEdit?: ActiveMatrixEditInfo | null;
  definedMatrixNames?: readonly MatrixName[];
  onCreateMatrix?: () => void;
  onResizeMatrix?: (nextRows: number, nextCols: number) => void;
  onExitMatrixCellMode?: () => void;
}

type CalcTab = MathCalculatorTab;
type AngleUnit = 'rad' | 'deg';

interface CalcKeySpec {
  id: string;
  label: ReactNode;
  title: string;
  tone: 'light' | 'shaded' | 'primary';
  mathItalic?: boolean;
  payload: MathSymbolInsertPayload;
  extraClass?: string;
}

const BackspaceIcon = () => (
  <svg
    viewBox="0 0 24 18"
    width={17}
    height={13}
    aria-hidden="true"
    className="math-desmos-svg"
  >
    <path
      d="M8.2 2.2h12.1a1.5 1.5 0 0 1 1.5 1.5v10.6a1.5 1.5 0 0 1-1.5 1.5H8.2a1.6 1.6 0 0 1-1.2-.55L2.2 9.9a1.35 1.35 0 0 1 0-1.8L7 2.75a1.6 1.6 0 0 1 1.2-.55Z"
      fill="currentColor"
    />
    <path
      d="M11.6 6.3 17 11.7M17 6.3l-5.4 5.4"
      stroke="var(--ms-surface)"
      strokeWidth={2}
      strokeLinecap="round"
    />
  </svg>
);

const EnterIcon = () => (
  <svg
    viewBox="0 0 24 16"
    width={18}
    height={12}
    fill="none"
    stroke="currentColor"
    strokeWidth={2.2}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className="math-desmos-svg"
  >
    <path d="M18.5 3.5v4.8a1.5 1.5 0 0 1-1.5 1.5H5.5" />
    <path d="M9.2 6.2 5.2 9.8l4 3.6" />
  </svg>
);

const UndoIcon = () => (
  <svg
    viewBox="0 0 20 16"
    width={15}
    height={12}
    fill="none"
    stroke="currentColor"
    strokeWidth={2}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M7.5 3.5 3.2 7.2l4.3 3.7" />
    <path d="M4.2 7.2h7.6a4.5 4.5 0 0 1 4.5 4.5v1" />
  </svg>
);

const RedoIcon = () => (
  <svg
    viewBox="0 0 20 16"
    width={15}
    height={12}
    fill="none"
    stroke="currentColor"
    strokeWidth={2}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M12.5 3.5 16.8 7.2l-4.3 3.7" />
    <path d="M15.8 7.2H8.2a4.5 4.5 0 0 0-4.5 4.5v1" />
  </svg>
);

const WrenchIcon = () => (
  <svg
    viewBox="0 0 20 20"
    width={14}
    height={14}
    fill="currentColor"
    aria-hidden="true"
  >
    <path d="M15.6 5.9a3.8 3.8 0 0 1-4.9 4.9L5.5 16a1.55 1.55 0 0 1-2.2-2.2l5.2-5.2a3.8 3.8 0 0 1 4.9-4.9l-2 2 1.8 1.8 2.4-1.6Z" />
  </svg>
);

const ShiftIcon = () => (
  <svg
    viewBox="0 0 18 18"
    width={13}
    height={13}
    fill="currentColor"
    aria-hidden="true"
  >
    <path d="M9 2.6 15.2 9.4h-3.7V15H6.5V9.4H2.8L9 2.6Z" />
  </svg>
);

const ArrowLeftIcon = () => (
  <svg
    viewBox="0 0 18 14"
    width={14}
    height={11}
    fill="none"
    stroke="currentColor"
    strokeWidth={2.1}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M14.5 7H4" />
    <path d="M7.5 3.5 3.8 7l3.7 3.5" />
  </svg>
);

const ArrowRightIcon = () => (
  <svg
    viewBox="0 0 18 14"
    width={14}
    height={11}
    fill="none"
    stroke="currentColor"
    strokeWidth={2.1}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M3.5 7H14" />
    <path d="M10.5 3.5 14.2 7l-3.7 3.5" />
  </svg>
);

const NthRootLabel = () => (
  <span className="math-desmos-nthroot" aria-hidden="true">
    <sup className="math-desmos-nthroot-n">n</sup>
    <span>√</span>
  </span>
);

const FractionLabel = () => (
  <span className="math-desmos-frac" aria-hidden="true">
    <span className="math-desmos-frac-top">a</span>
    <span className="math-desmos-frac-bar" />
    <span className="math-desmos-frac-bot">b</span>
  </span>
);

const WRENCH_EXTRA_KEYS: readonly {
  id: string;
  label: string;
  title: string;
  payload: MathSymbolInsertPayload;
}[] = [
  {
    id: 'int',
    label: '∫',
    title: '定积分 int(0, pi, sin(x))',
    payload: {
      text: 'int(0, pi, sin(x))',
      cursorOffset: 11,
      selectLength: 6,
    },
  },
  {
    id: 'ddx',
    label: 'd/dx',
    title: '一阶符号导数 d/dx (f)',
    payload: {
      text: 'd/dx (sin(x))',
      cursorOffset: 6,
      selectLength: 6,
      wrapPrefix: 'd/dx (',
      wrapSuffix: ')',
    },
  },
  {
    id: 'd2dx',
    label: 'd²/dx²',
    title: '二阶符号导数 d^2/dx^2 (f)',
    payload: {
      text: 'd^2/dx^2 (exp(-x^2))',
      cursorOffset: 10,
      selectLength: 9,
      wrapPrefix: 'd^2/dx^2 (',
      wrapSuffix: ')',
    },
  },
  {
    id: 'sum',
    label: '∑',
    title: '级数部分和 sum(k=1..7, ...)',
    payload: {
      text: 'sum(k=1..7, sin((2*k-1)*x)/(2*k-1))',
      cursorOffset: 12,
      selectLength: 22,
    },
  },
  {
    id: 'lim',
    label: 'lim',
    title: '极限 lim(x->0, sin(x)/x)',
    payload: {
      text: 'lim(x->0, sin(x)/x)',
      cursorOffset: 10,
      selectLength: 8,
    },
  },
  {
    id: 'mat',
    label: '[A]',
    title: '2×2 矩阵 [[a, b], [c, d]]',
    payload: {
      text: '[[1.5, 0.5], [0, 1.2]]',
      cursorOffset: 2,
      selectLength: 3,
    },
  },
  {
    id: 'rt',
    label: 'r(t)',
    title: '三维参数曲线 r(t) = (...)',
    payload: {
      text: 'r(t) = (cos(t), sin(t), 0.2*t)',
      cursorOffset: 8,
      selectLength: 6,
    },
  },
  {
    id: 'theta',
    label: 'θ',
    title: '极角 theta',
    payload: { text: 'theta', cursorOffset: 5 },
  },
  {
    id: 'phi',
    label: 'φ',
    title: '相位 phi',
    payload: { text: 'phi', cursorOffset: 3 },
  },
  {
    id: 'le',
    label: '≤',
    title: '小于等于 <=',
    payload: { text: ' <= ', cursorOffset: 4 },
  },
  {
    id: 'ge',
    label: '≥',
    title: '大于等于 >=',
    payload: { text: ' >= ', cursorOffset: 4 },
  },
];

function buildTrigPayload(
  fn: 'sin' | 'cos' | 'tan',
  angleUnit: AngleUnit,
): MathSymbolInsertPayload {
  if (angleUnit === 'deg') {
    return {
      text: `${fn}(°)`,
      cursorOffset: fn.length + 1,
      wrapPrefix: `${fn}(`,
      wrapSuffix: '°)',
    };
  }
  return {
    text: `${fn}()`,
    cursorOffset: fn.length + 1,
    wrapPrefix: `${fn}(`,
    wrapSuffix: ')',
  };
}

function buildInvTrigPayload(
  fn: 'asin' | 'acos' | 'atan',
  angleUnit: AngleUnit,
): MathSymbolInsertPayload {
  if (angleUnit === 'deg') {
    return {
      text: `${fn}() * 180 / pi`,
      cursorOffset: fn.length + 1,
      wrapPrefix: `${fn}(`,
      wrapSuffix: ') * 180 / pi',
    };
  }
  return {
    text: `${fn}()`,
    cursorOffset: fn.length + 1,
    wrapPrefix: `${fn}(`,
    wrapSuffix: ')',
  };
}

const ABC_ROW_1 = ['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p'] as const;
const ABC_ROW_2 = ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l'] as const;
const ABC_ROW_3_LETTERS = ['z', 'x', 'c', 'v', 'b', 'n', 'm'] as const;

export function MathSymbolPopover({
  onInsert,
  onClose,
  activeTab: controlledTab,
  onChangeTab,
  canUndo = false,
  canRedo = false,
  canClear = true,
  lastAnsLabel = null,
  activeMatrixEdit = null,
  definedMatrixNames = [],
  onCreateMatrix,
  onResizeMatrix,
  onExitMatrixCellMode,
}: MathSymbolPopoverProps) {
  const [internalTab, setInternalTab] = useState<CalcTab>('main');
  const activeTab = controlledTab ?? internalTab;
  const setActiveTab = (next: CalcTab) => {
    setInternalTab(next);
    onChangeTab?.(next);
  };
  const [angleUnit, setAngleUnit] = useState<AngleUnit>('rad');
  const [shiftOn, setShiftOn] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const definedMatrixSet = new Set<string>(definedMatrixNames);

  const keepInputFocus = (e: React.MouseEvent) => {
    e.preventDefault();
  };

  const mainLeftKeys: CalcKeySpec[] = [
    {
      id: 'sq',
      label: (
        <>
          <em>a</em>
          <sup>2</sup>
        </>
      ),
      title: '平方 ^2',
      tone: 'light',
      payload: {
        text: '^2',
        cursorOffset: 2,
        wrapPrefix: '(',
        wrapSuffix: ')^2',
      },
    },
    {
      id: 'pow',
      label: (
        <>
          <em>a</em>
          <sup>
            <em>b</em>
          </sup>
        </>
      ),
      title: '任意次幂 ^()',
      tone: 'light',
      payload: {
        text: '^()',
        cursorOffset: 2,
        wrapPrefix: '(',
        wrapSuffix: ')^()',
      },
    },
    {
      id: 'abs',
      label: (
        <>
          |<em>a</em>|
        </>
      ),
      title: '绝对值 abs()',
      tone: 'light',
      payload: {
        text: 'abs()',
        cursorOffset: 4,
        wrapPrefix: 'abs(',
        wrapSuffix: ')',
      },
    },
    {
      id: 'sqrt',
      label: '√',
      title: '平方根 sqrt()',
      tone: 'light',
      payload: {
        text: 'sqrt()',
        cursorOffset: 5,
        wrapPrefix: 'sqrt(',
        wrapSuffix: ')',
      },
    },
    {
      id: 'nthroot',
      label: <NthRootLabel />,
      title: 'n 次方根 nthroot(n, x)',
      tone: 'light',
      payload: {
        text: 'nthroot(3, )',
        cursorOffset: 8,
        selectLength: 1,
        wrapPrefix: 'nthroot(3, ',
        wrapSuffix: ')',
      },
    },
    {
      id: 'pi',
      label: 'π',
      title: '圆周率 pi',
      tone: 'light',
      mathItalic: true,
      payload: { text: 'pi', cursorOffset: 2 },
    },
    {
      id: 'sin',
      label: 'sin',
      title: angleUnit === 'deg' ? '正弦（角度）sin(°)' : '正弦（弧度）sin()',
      tone: 'light',
      payload: buildTrigPayload('sin', angleUnit),
    },
    {
      id: 'cos',
      label: 'cos',
      title: angleUnit === 'deg' ? '余弦（角度）cos(°)' : '余弦（弧度）cos()',
      tone: 'light',
      payload: buildTrigPayload('cos', angleUnit),
    },
    {
      id: 'tan',
      label: 'tan',
      title: angleUnit === 'deg' ? '正切（角度）tan(°)' : '正切（弧度）tan()',
      tone: 'light',
      payload: buildTrigPayload('tan', angleUnit),
    },
    {
      id: 'lp',
      label: '(',
      title: '左括号 (',
      tone: 'light',
      payload: { text: '(', cursorOffset: 1, wrapPrefix: '(', wrapSuffix: ')' },
    },
    {
      id: 'rp',
      label: ')',
      title: '右括号 )',
      tone: 'light',
      payload: { text: ')', cursorOffset: 1 },
    },
    {
      id: 'comma',
      label: ',',
      title: '逗号 ,',
      tone: 'light',
      payload: { text: ', ', cursorOffset: 2 },
    },
  ];

  const mainCenterKeys: CalcKeySpec[] = [
    {
      id: '7',
      label: '7',
      title: '7',
      tone: 'shaded',
      payload: { text: '7', cursorOffset: 1 },
    },
    {
      id: '8',
      label: '8',
      title: '8',
      tone: 'shaded',
      payload: { text: '8', cursorOffset: 1 },
    },
    {
      id: '9',
      label: '9',
      title: '9',
      tone: 'shaded',
      payload: { text: '9', cursorOffset: 1 },
    },
    {
      id: 'div',
      label: '÷',
      title: '除 /',
      tone: 'light',
      payload: { text: ' / ', cursorOffset: 3 },
    },
    {
      id: '4',
      label: '4',
      title: '4',
      tone: 'shaded',
      payload: { text: '4', cursorOffset: 1 },
    },
    {
      id: '5',
      label: '5',
      title: '5',
      tone: 'shaded',
      payload: { text: '5', cursorOffset: 1 },
    },
    {
      id: '6',
      label: '6',
      title: '6',
      tone: 'shaded',
      payload: { text: '6', cursorOffset: 1 },
    },
    {
      id: 'mul',
      label: '×',
      title: '乘 *',
      tone: 'light',
      payload: { text: ' * ', cursorOffset: 3 },
    },
    {
      id: '1',
      label: '1',
      title: '1',
      tone: 'shaded',
      payload: { text: '1', cursorOffset: 1 },
    },
    {
      id: '2',
      label: '2',
      title: '2',
      tone: 'shaded',
      payload: { text: '2', cursorOffset: 1 },
    },
    {
      id: '3',
      label: '3',
      title: '3',
      tone: 'shaded',
      payload: { text: '3', cursorOffset: 1 },
    },
    {
      id: 'sub',
      label: '−',
      title: '减 -',
      tone: 'light',
      payload: { text: ' - ', cursorOffset: 3 },
    },
    {
      id: '0',
      label: '0',
      title: '0',
      tone: 'shaded',
      payload: { text: '0', cursorOffset: 1 },
    },
    {
      id: 'dot',
      label: '.',
      title: '小数点 .',
      tone: 'shaded',
      payload: { text: '.', cursorOffset: 1 },
    },
    {
      id: 'ans',
      label: 'ans',
      title: lastAnsLabel
        ? `插入上次计算结果 (${lastAnsLabel})`
        : '插入上次计算结果',
      tone: 'light',
      extraClass: 'is-sans-label',
      payload: { text: '', cursorOffset: 0, action: 'ans' },
    },
    {
      id: 'add',
      label: '+',
      title: '加 +',
      tone: 'light',
      payload: { text: ' + ', cursorOffset: 3 },
    },
  ];

  const funcLeftKeys: CalcKeySpec[] = [
    {
      id: 'f-sin',
      label: 'sin',
      title: angleUnit === 'deg' ? '正弦（角度）sin(°)' : '正弦（弧度）sin()',
      tone: 'light',
      payload: buildTrigPayload('sin', angleUnit),
    },
    {
      id: 'f-cos',
      label: 'cos',
      title: angleUnit === 'deg' ? '余弦（角度）cos(°)' : '余弦（弧度）cos()',
      tone: 'light',
      payload: buildTrigPayload('cos', angleUnit),
    },
    {
      id: 'f-tan',
      label: 'tan',
      title: angleUnit === 'deg' ? '正切（角度）tan(°)' : '正切（弧度）tan()',
      tone: 'light',
      payload: buildTrigPayload('tan', angleUnit),
    },
    {
      id: 'f-asin',
      label: (
        <>
          sin<sup>−1</sup>
        </>
      ),
      title: '反正弦 asin()',
      tone: 'light',
      payload: buildInvTrigPayload('asin', angleUnit),
    },
    {
      id: 'f-acos',
      label: (
        <>
          cos<sup>−1</sup>
        </>
      ),
      title: '反余弦 acos()',
      tone: 'light',
      payload: buildInvTrigPayload('acos', angleUnit),
    },
    {
      id: 'f-atan',
      label: (
        <>
          tan<sup>−1</sup>
        </>
      ),
      title: '反正切 atan()',
      tone: 'light',
      payload: buildInvTrigPayload('atan', angleUnit),
    },
    {
      id: 'f-mean',
      label: 'mean',
      title: '均值 mean(a, b, ...)',
      tone: 'light',
      payload: {
        text: 'mean()',
        cursorOffset: 5,
        wrapPrefix: 'mean(',
        wrapSuffix: ')',
      },
    },
    {
      id: 'f-stdev',
      label: 'stdev',
      title: '样本标准差 stdev(a, b, ...)',
      tone: 'light',
      payload: {
        text: 'stdev()',
        cursorOffset: 6,
        wrapPrefix: 'stdev(',
        wrapSuffix: ')',
      },
    },
    {
      id: 'f-stdevp',
      label: 'stdevp',
      title: '总体标准差 stdevp(a, b, ...)',
      tone: 'light',
      payload: {
        text: 'stdevp()',
        cursorOffset: 7,
        wrapPrefix: 'stdevp(',
        wrapSuffix: ')',
      },
    },
    {
      id: 'f-npr',
      label: 'nPr',
      title: '排列数 nPr(n, r)',
      tone: 'light',
      payload: { text: 'nPr(, )', cursorOffset: 4 },
    },
    {
      id: 'f-ncr',
      label: 'nCr',
      title: '组合数 nCr(n, r)',
      tone: 'light',
      payload: { text: 'nCr(, )', cursorOffset: 4 },
    },
    {
      id: 'f-fact',
      label: '!',
      title: '阶乘 !',
      tone: 'light',
      payload: { text: '!', cursorOffset: 1 },
    },
  ];

  const funcRightKeys: CalcKeySpec[] = [
    {
      id: 'f-pow',
      label: (
        <>
          <em>a</em>
          <sup>
            <em>b</em>
          </sup>
        </>
      ),
      title: '任意次幂 ^()',
      tone: 'light',
      payload: {
        text: '^()',
        cursorOffset: 2,
        wrapPrefix: '(',
        wrapSuffix: ')^()',
      },
    },
    {
      id: 'f-sqrt',
      label: '√',
      title: '平方根 sqrt()',
      tone: 'light',
      payload: {
        text: 'sqrt()',
        cursorOffset: 5,
        wrapPrefix: 'sqrt(',
        wrapSuffix: ')',
      },
    },
    {
      id: 'f-nthroot',
      label: <NthRootLabel />,
      title: 'n 次方根 nthroot(n, x)',
      tone: 'light',
      payload: {
        text: 'nthroot(3, )',
        cursorOffset: 8,
        selectLength: 1,
        wrapPrefix: 'nthroot(3, ',
        wrapSuffix: ')',
      },
    },
    {
      id: 'f-exp',
      label: (
        <>
          <em>e</em>
          <sup>
            <em>x</em>
          </sup>
        </>
      ),
      title: '自然指数 exp()',
      tone: 'light',
      payload: {
        text: 'exp()',
        cursorOffset: 4,
        wrapPrefix: 'exp(',
        wrapSuffix: ')',
      },
    },
    {
      id: 'f-abs',
      label: 'abs',
      title: '绝对值 abs()',
      tone: 'light',
      payload: {
        text: 'abs()',
        cursorOffset: 4,
        wrapPrefix: 'abs(',
        wrapSuffix: ')',
      },
    },
    {
      id: 'f-round',
      label: 'round',
      title: '四舍五入 round()',
      tone: 'light',
      payload: {
        text: 'round()',
        cursorOffset: 6,
        wrapPrefix: 'round(',
        wrapSuffix: ')',
      },
    },
    {
      id: 'f-ln',
      label: 'ln',
      title: '自然对数 ln()',
      tone: 'light',
      payload: {
        text: 'ln()',
        cursorOffset: 3,
        wrapPrefix: 'ln(',
        wrapSuffix: ')',
      },
    },
    {
      id: 'f-log',
      label: 'log',
      title: '常用对数 log10()',
      tone: 'light',
      payload: {
        text: 'log10()',
        cursorOffset: 6,
        wrapPrefix: 'log10(',
        wrapSuffix: ')',
      },
    },
    {
      id: 'f-bs',
      label: <BackspaceIcon />,
      title: '退格删除',
      tone: 'shaded',
      payload: { text: '', cursorOffset: 0, action: 'backspace' },
    },
    {
      id: 'f-e',
      label: 'e',
      title: '自然常数 e',
      tone: 'light',
      mathItalic: true,
      payload: { text: 'e', cursorOffset: 1 },
    },
    {
      id: 'f-pi',
      label: 'π',
      title: '圆周率 pi',
      tone: 'light',
      mathItalic: true,
      payload: { text: 'pi', cursorOffset: 2 },
    },
    {
      id: 'f-enter',
      label: <EnterIcon />,
      title: '确认并新建公式行',
      tone: 'primary',
      payload: { text: '', cursorOffset: 0, action: 'enter' },
    },
  ];

  const matrixCenterKeys: CalcKeySpec[] = [
    {
      id: 'm-7',
      label: '7',
      title: '7',
      tone: 'shaded',
      payload: { text: '7', cursorOffset: 1 },
    },
    {
      id: 'm-8',
      label: '8',
      title: '8',
      tone: 'shaded',
      payload: { text: '8', cursorOffset: 1 },
    },
    {
      id: 'm-9',
      label: '9',
      title: '9',
      tone: 'shaded',
      payload: { text: '9', cursorOffset: 1 },
    },
    {
      id: 'm-div',
      label: '÷',
      title: '除 /',
      tone: 'light',
      payload: { text: '/', cursorOffset: 1 },
    },
    {
      id: 'm-4',
      label: '4',
      title: '4',
      tone: 'shaded',
      payload: { text: '4', cursorOffset: 1 },
    },
    {
      id: 'm-5',
      label: '5',
      title: '5',
      tone: 'shaded',
      payload: { text: '5', cursorOffset: 1 },
    },
    {
      id: 'm-6',
      label: '6',
      title: '6',
      tone: 'shaded',
      payload: { text: '6', cursorOffset: 1 },
    },
    {
      id: 'm-mul',
      label: '×',
      title: '乘 *',
      tone: 'light',
      payload: { text: ' * ', cursorOffset: 3 },
    },
    {
      id: 'm-1',
      label: '1',
      title: '1',
      tone: 'shaded',
      payload: { text: '1', cursorOffset: 1 },
    },
    {
      id: 'm-2',
      label: '2',
      title: '2',
      tone: 'shaded',
      payload: { text: '2', cursorOffset: 1 },
    },
    {
      id: 'm-3',
      label: '3',
      title: '3',
      tone: 'shaded',
      payload: { text: '3', cursorOffset: 1 },
    },
    {
      id: 'm-add',
      label: '+',
      title: '加 +',
      tone: 'light',
      payload: { text: ' + ', cursorOffset: 3 },
    },
    {
      id: 'm-0',
      label: '0',
      title: '0',
      tone: 'shaded',
      payload: { text: '0', cursorOffset: 1 },
    },
    {
      id: 'm-dot',
      label: '.',
      title: '小数点 .',
      tone: 'shaded',
      payload: { text: '.', cursorOffset: 1 },
    },
    {
      id: 'm-sqrt',
      label: '√',
      title: '平方根 sqrt()',
      tone: 'light',
      payload: {
        text: 'sqrt()',
        cursorOffset: 5,
        wrapPrefix: 'sqrt(',
        wrapSuffix: ')',
      },
    },
    {
      id: 'm-sub',
      label: '−',
      title: '减 / 负号 -',
      tone: 'light',
      payload: { text: '-', cursorOffset: 1 },
    },
  ];

  const matrixOpKeys: CalcKeySpec[] = [
    ...MATRIX_NAMES.map<CalcKeySpec>((name) => ({
      id: `mat-ref-${name}`,
      label: name,
      title: definedMatrixSet.has(name)
        ? `引用已定义矩阵 ${name}`
        : `矩阵 ${name}（尚未定义）`,
      tone: 'light',
      mathItalic: true,
      extraClass: definedMatrixSet.has(name) ? 'is-defined-mat' : undefined,
      payload: { text: name, cursorOffset: 1 },
    })),
    {
      id: 'mat-sq',
      label: (
        <>
          <em>A</em>
          <sup>2</sup>
        </>
      ),
      title: '矩阵平方 ^2',
      tone: 'light',
      payload: { text: '^2', cursorOffset: 2 },
    },
    {
      id: 'mat-inv',
      label: (
        <>
          <em>A</em>
          <sup>−1</sup>
        </>
      ),
      title: '逆矩阵 ^(-1)',
      tone: 'light',
      payload: { text: '^(-1)', cursorOffset: 5 },
    },
    {
      id: 'mat-trans',
      label: (
        <>
          <em>A</em>
          <sup>
            <em>T</em>
          </sup>
        </>
      ),
      title: '转置矩阵 ^T',
      tone: 'light',
      payload: { text: '^T', cursorOffset: 2 },
    },
    {
      id: 'mat-pow',
      label: (
        <>
          <em>A</em>
          <sup>
            <em>n</em>
          </sup>
        </>
      ),
      title: '矩阵整数次幂 ^()',
      tone: 'light',
      payload: { text: '^()', cursorOffset: 2 },
    },
    {
      id: 'mat-rref',
      label: 'rref',
      title: '简化行阶梯形 rref()',
      tone: 'light',
      payload: {
        text: 'rref()',
        cursorOffset: 5,
        wrapPrefix: 'rref(',
        wrapSuffix: ')',
      },
    },
    {
      id: 'mat-det',
      label: 'det',
      title: '行列式 det()',
      tone: 'light',
      payload: {
        text: 'det()',
        cursorOffset: 4,
        wrapPrefix: 'det(',
        wrapSuffix: ')',
      },
    },
    {
      id: 'mat-trace',
      label: 'trace',
      title: '矩阵迹 trace()',
      tone: 'light',
      payload: {
        text: 'trace()',
        cursorOffset: 6,
        wrapPrefix: 'trace(',
        wrapSuffix: ')',
      },
    },
  ];

  const renderKey = (k: CalcKeySpec) => (
    <button
      key={k.id}
      type="button"
      className={`math-desmos-key is-${k.tone}${k.mathItalic ? ' is-italic' : ''}${k.extraClass ? ` ${k.extraClass}` : ''}`}
      title={k.title}
      onMouseDown={keepInputFocus}
      onClick={() => onInsert(k.payload)}
    >
      {k.label}
    </button>
  );

  const insertLetter = (ch: string) => {
    const out = shiftOn ? ch.toUpperCase() : ch;
    onInsert({ text: out, cursorOffset: out.length });
    if (shiftOn) setShiftOn(false);
  };

  return (
    <div
      className="math-desmos-calc"
      role="region"
      aria-label="科学数学计算器键盘"
    >
      {/* Top Bar: Tabs | RAD/DEG Pill | Undo / Redo / Clear All / Wrench */}
      <div className="math-desmos-bar">
        <div
          className="math-desmos-tabs"
          role="tablist"
          aria-label="计算器键盘分区"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'main'}
            className={`math-desmos-tab${activeTab === 'main' ? ' is-active' : ''}`}
            onMouseDown={keepInputFocus}
            onClick={() => setActiveTab('main')}
          >
            主要
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'abc'}
            className={`math-desmos-tab${activeTab === 'abc' ? ' is-active' : ''}`}
            onMouseDown={keepInputFocus}
            onClick={() => setActiveTab('abc')}
          >
            abc
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'func'}
            className={`math-desmos-tab${activeTab === 'func' ? ' is-active' : ''}`}
            onMouseDown={keepInputFocus}
            onClick={() => setActiveTab('func')}
          >
            函数
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'matrix'}
            className={`math-desmos-tab${activeTab === 'matrix' ? ' is-active' : ''}`}
            onMouseDown={keepInputFocus}
            onClick={() => setActiveTab('matrix')}
          >
            矩阵
          </button>
        </div>

        {activeTab !== 'matrix' && (
          <div
            className="math-desmos-angle-pill"
            role="group"
            aria-label="三角函数角度制"
          >
            <button
              type="button"
              className={`math-desmos-angle-btn${angleUnit === 'rad' ? ' is-active' : ''}`}
              title="弧度制输入"
              onMouseDown={keepInputFocus}
              onClick={() => setAngleUnit('rad')}
            >
              弧度
            </button>
            <button
              type="button"
              className={`math-desmos-angle-btn${angleUnit === 'deg' ? ' is-active' : ''}`}
              title="角度制输入（自动附带 ° 或换算）"
              onMouseDown={keepInputFocus}
              onClick={() => setAngleUnit('deg')}
            >
              角度
            </button>
          </div>
        )}

        <div className="math-desmos-tools">
          <button
            type="button"
            className="math-desmos-tool-btn"
            title="撤销"
            aria-label="撤销"
            disabled={!canUndo}
            onMouseDown={keepInputFocus}
            onClick={() =>
              onInsert({ text: '', cursorOffset: 0, action: 'undo' })
            }
          >
            <UndoIcon />
          </button>
          <button
            type="button"
            className="math-desmos-tool-btn"
            title="重做"
            aria-label="重做"
            disabled={!canRedo}
            onMouseDown={keepInputFocus}
            onClick={() =>
              onInsert({ text: '', cursorOffset: 0, action: 'redo' })
            }
          >
            <RedoIcon />
          </button>
          <button
            type="button"
            className="math-desmos-clear-btn"
            title="清除当前公式内容"
            disabled={!canClear}
            onMouseDown={keepInputFocus}
            onClick={() =>
              onInsert({ text: '', cursorOffset: 0, action: 'clearAll' })
            }
          >
            清除全部
          </button>
          <button
            type="button"
            className={`math-desmos-tool-btn${toolsOpen ? ' is-active' : ''}`}
            title="高阶微积分/矩阵快捷栏与键盘设置"
            aria-label="高阶数学快捷栏"
            aria-expanded={toolsOpen}
            onMouseDown={keepInputFocus}
            onClick={() => setToolsOpen((v) => !v)}
          >
            <WrenchIcon />
          </button>
        </div>
      </div>

      {/* Expandable Wrench Strip: Higher-order Calculus / Matrix / Greek + Hide */}
      {toolsOpen && (
        <div className="math-desmos-wrench-strip">
          <div className="math-desmos-wrench-keys">
            {WRENCH_EXTRA_KEYS.map((item) => (
              <button
                key={item.id}
                type="button"
                className="math-desmos-wrench-chip"
                title={item.title}
                onMouseDown={keepInputFocus}
                onClick={() => onInsert(item.payload)}
              >
                {item.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="math-mini-link"
            onMouseDown={keepInputFocus}
            onClick={onClose}
          >
            收起
          </button>
        </div>
      )}

      {/* TAB 1: 主要 (3 Clusters: Functions | Numpad+Ops | Fraction/Nav/BS/Enter) */}
      {activeTab === 'main' && (
        <div className="math-desmos-main-body">
          <div className="math-desmos-cluster-left">
            {mainLeftKeys.map(renderKey)}
          </div>
          <div className="math-desmos-cluster-center">
            {mainCenterKeys.map(renderKey)}
          </div>
          <div className="math-desmos-cluster-right">
            <button
              type="button"
              className="math-desmos-key is-light math-desmos-r-col1"
              title="百分号 %"
              onMouseDown={keepInputFocus}
              onClick={() => onInsert({ text: '%', cursorOffset: 1 })}
            >
              %
            </button>
            <button
              type="button"
              className="math-desmos-key is-light math-desmos-r-col2"
              title="分式 (a)/(b)"
              onMouseDown={keepInputFocus}
              onClick={() =>
                onInsert({
                  text: '()/()',
                  cursorOffset: 1,
                  wrapPrefix: '(',
                  wrapSuffix: ')/()',
                })
              }
            >
              <FractionLabel />
            </button>
            <button
              type="button"
              className="math-desmos-key is-shaded math-desmos-r-col1"
              title="光标左移"
              aria-label="光标左移"
              onMouseDown={keepInputFocus}
              onClick={() =>
                onInsert({ text: '', cursorOffset: 0, action: 'cursorLeft' })
              }
            >
              <ArrowLeftIcon />
            </button>
            <button
              type="button"
              className="math-desmos-key is-shaded math-desmos-r-col2"
              title="光标右移"
              aria-label="光标右移"
              onMouseDown={keepInputFocus}
              onClick={() =>
                onInsert({ text: '', cursorOffset: 0, action: 'cursorRight' })
              }
            >
              <ArrowRightIcon />
            </button>
            <button
              type="button"
              className="math-desmos-key is-shaded math-desmos-r-bs"
              title="退格删除"
              aria-label="退格删除"
              onMouseDown={keepInputFocus}
              onClick={() =>
                onInsert({ text: '', cursorOffset: 0, action: 'backspace' })
              }
            >
              <BackspaceIcon />
            </button>
            <button
              type="button"
              className="math-desmos-key is-primary math-desmos-r-enter"
              title="确认并新建公式行"
              aria-label="确认并新建公式行"
              onMouseDown={keepInputFocus}
              onClick={() =>
                onInsert({ text: '', cursorOffset: 0, action: 'enter' })
              }
            >
              <EnterIcon />
            </button>
          </div>
        </div>
      )}

      {/* TAB 2: abc (Staggered QWERTY Math Keyboard) */}
      {activeTab === 'abc' && (
        <div className="math-desmos-abc-body">
          <div className="math-desmos-abc-row1">
            {ABC_ROW_1.map((ch) => {
              const display = shiftOn ? ch.toUpperCase() : ch;
              return (
                <button
                  key={ch}
                  type="button"
                  className="math-desmos-key is-light is-italic"
                  title={display}
                  onMouseDown={keepInputFocus}
                  onClick={() => insertLetter(ch)}
                >
                  {display}
                </button>
              );
            })}
          </div>

          <div className="math-desmos-abc-row2">
            {ABC_ROW_2.map((ch) => {
              const display = shiftOn ? ch.toUpperCase() : ch;
              return (
                <button
                  key={ch}
                  type="button"
                  className="math-desmos-key is-light is-italic"
                  title={display}
                  onMouseDown={keepInputFocus}
                  onClick={() => insertLetter(ch)}
                >
                  {display}
                </button>
              );
            })}
          </div>

          <div className="math-desmos-abc-row3">
            <button
              type="button"
              className="math-desmos-key is-shaded"
              title="等号 ="
              onMouseDown={keepInputFocus}
              onClick={() => onInsert({ text: ' = ', cursorOffset: 3 })}
            >
              =
            </button>
            {ABC_ROW_3_LETTERS.map((ch) => {
              const display = shiftOn ? ch.toUpperCase() : ch;
              return (
                <button
                  key={ch}
                  type="button"
                  className="math-desmos-key is-light is-italic"
                  title={display}
                  onMouseDown={keepInputFocus}
                  onClick={() => insertLetter(ch)}
                >
                  {display}
                </button>
              );
            })}
            <button
              type="button"
              className="math-desmos-key is-light"
              title="逗号 ,"
              onMouseDown={keepInputFocus}
              onClick={() => onInsert({ text: ', ', cursorOffset: 2 })}
            >
              ,
            </button>
            <button
              type="button"
              className="math-desmos-key is-shaded"
              title="退格删除"
              aria-label="退格删除"
              onMouseDown={keepInputFocus}
              onClick={() =>
                onInsert({ text: '', cursorOffset: 0, action: 'backspace' })
              }
            >
              <BackspaceIcon />
            </button>
          </div>

          <div className="math-desmos-abc-row4">
            <button
              type="button"
              className={`math-desmos-key is-shaded${shiftOn ? ' is-shift-active' : ''}`}
              title={shiftOn ? '关闭大写 Shift' : '切换大写 Shift'}
              aria-label="切换大小写"
              aria-pressed={shiftOn}
              onMouseDown={keepInputFocus}
              onClick={() => setShiftOn((v) => !v)}
            >
              <ShiftIcon />
            </button>
            <button
              type="button"
              className="math-desmos-key is-light"
              title="左圆括号 ("
              onMouseDown={keepInputFocus}
              onClick={() =>
                onInsert({
                  text: '(',
                  cursorOffset: 1,
                  wrapPrefix: '(',
                  wrapSuffix: ')',
                })
              }
            >
              (
            </button>
            <button
              type="button"
              className="math-desmos-key is-light"
              title="右圆括号 )"
              onMouseDown={keepInputFocus}
              onClick={() => onInsert({ text: ')', cursorOffset: 1 })}
            >
              )
            </button>
            <button
              type="button"
              className="math-desmos-key is-light"
              title="左方括号 ["
              onMouseDown={keepInputFocus}
              onClick={() =>
                onInsert({
                  text: '[',
                  cursorOffset: 1,
                  wrapPrefix: '[',
                  wrapSuffix: ']',
                })
              }
            >
              [
            </button>
            <button
              type="button"
              className="math-desmos-key is-light"
              title="右方括号 ]"
              onMouseDown={keepInputFocus}
              onClick={() => onInsert({ text: ']', cursorOffset: 1 })}
            >
              ]
            </button>
            <button
              type="button"
              className="math-desmos-key is-light"
              title="阶乘 !"
              onMouseDown={keepInputFocus}
              onClick={() => onInsert({ text: '!', cursorOffset: 1 })}
            >
              !
            </button>
            <button
              type="button"
              className="math-desmos-key is-light"
              title="一阶导数标记 '"
              onMouseDown={keepInputFocus}
              onClick={() =>
                onInsert({
                  text: 'd/dx ()',
                  cursorOffset: 6,
                  wrapPrefix: 'd/dx (',
                  wrapSuffix: ')',
                })
              }
            >
              ′
            </button>
            <button
              type="button"
              className="math-desmos-key is-light"
              title="角度符号 °"
              onMouseDown={keepInputFocus}
              onClick={() => onInsert({ text: '°', cursorOffset: 1 })}
            >
              °
            </button>
            <button
              type="button"
              className="math-desmos-key is-primary"
              title="确认并新建公式行"
              aria-label="确认并新建公式行"
              onMouseDown={keepInputFocus}
              onClick={() =>
                onInsert({ text: '', cursorOffset: 0, action: 'enter' })
              }
            >
              <EnterIcon />
            </button>
          </div>
        </div>
      )}

      {/* TAB 3: 函数 (Two 3×4 Scientific & Statistical Clusters) */}
      {activeTab === 'func' && (
        <div className="math-desmos-func-body">
          <div className="math-desmos-func-cluster">
            {funcLeftKeys.map(renderKey)}
          </div>
          <div className="math-desmos-func-cluster">
            {funcRightKeys.map(renderKey)}
          </div>
        </div>
      )}

      {/* TAB 4: 矩阵 (Desmos Matrix Calculator — Dimension Editor & Matrix Ops) */}
      {activeTab === 'matrix' && (
        <div className="math-desmos-matrix-wrap">
          <div className="math-desmos-matrix-top">
            <button
              type="button"
              className="math-desmos-new-matrix-btn"
              title="新建下一个可用命名矩阵（A–H）并进入元素编辑"
              onMouseDown={keepInputFocus}
              onClick={() => onCreateMatrix?.()}
            >
              新矩阵
            </button>
            <div className="math-desmos-matrix-status">
              {activeMatrixEdit ? (
                <>
                  <span>
                    编辑矩阵 {activeMatrixEdit.name} ({activeMatrixEdit.rows}×
                    {activeMatrixEdit.cols})
                  </span>
                  {onExitMatrixCellMode && (
                    <button
                      type="button"
                      className="math-mini-link"
                      onMouseDown={keepInputFocus}
                      onClick={onExitMatrixCellMode}
                    >
                      矩阵运算 →
                    </button>
                  )}
                </>
              ) : (
                <span>
                  {definedMatrixNames.length > 0
                    ? `已定义：${definedMatrixNames.join('、')}`
                    : '点击「新矩阵」创建 A–H 后即可参与运算'}
                </span>
              )}
            </div>
          </div>

          <div className="math-desmos-matrix-body">
            {activeMatrixEdit ? (
              <div className="math-desmos-matrix-dim-panel">
                <div className="math-desmos-matrix-dim-title">
                  矩阵 {activeMatrixEdit.name}
                </div>
                <div className="math-desmos-dim-row">
                  <button
                    type="button"
                    className="math-desmos-key is-light math-desmos-dim-btn"
                    title="减少行数"
                    aria-label="减少行数"
                    disabled={activeMatrixEdit.rows <= MIN_MATRIX_DIM}
                    onMouseDown={keepInputFocus}
                    onClick={() =>
                      onResizeMatrix?.(
                        activeMatrixEdit.rows - 1,
                        activeMatrixEdit.cols,
                      )
                    }
                  >
                    −
                  </button>
                  <div className="math-desmos-dim-meta">
                    <span className="math-desmos-dim-label">行</span>
                    <strong className="math-desmos-dim-val">
                      {activeMatrixEdit.rows}
                    </strong>
                  </div>
                  <button
                    type="button"
                    className="math-desmos-key is-light math-desmos-dim-btn"
                    title="增加行数"
                    aria-label="增加行数"
                    disabled={activeMatrixEdit.rows >= MAX_MATRIX_DIM}
                    onMouseDown={keepInputFocus}
                    onClick={() =>
                      onResizeMatrix?.(
                        activeMatrixEdit.rows + 1,
                        activeMatrixEdit.cols,
                      )
                    }
                  >
                    +
                  </button>
                </div>

                <div className="math-desmos-dim-row">
                  <button
                    type="button"
                    className="math-desmos-key is-light math-desmos-dim-btn"
                    title="减少列数"
                    aria-label="减少列数"
                    disabled={activeMatrixEdit.cols <= MIN_MATRIX_DIM}
                    onMouseDown={keepInputFocus}
                    onClick={() =>
                      onResizeMatrix?.(
                        activeMatrixEdit.rows,
                        activeMatrixEdit.cols - 1,
                      )
                    }
                  >
                    −
                  </button>
                  <div className="math-desmos-dim-meta">
                    <span className="math-desmos-dim-label">列</span>
                    <strong className="math-desmos-dim-val">
                      {activeMatrixEdit.cols}
                    </strong>
                  </div>
                  <button
                    type="button"
                    className="math-desmos-key is-light math-desmos-dim-btn"
                    title="增加列数"
                    aria-label="增加列数"
                    disabled={activeMatrixEdit.cols >= MAX_MATRIX_DIM}
                    onMouseDown={keepInputFocus}
                    onClick={() =>
                      onResizeMatrix?.(
                        activeMatrixEdit.rows,
                        activeMatrixEdit.cols + 1,
                      )
                    }
                  >
                    +
                  </button>
                </div>
              </div>
            ) : (
              <div className="math-desmos-matrix-ops-grid">
                {matrixOpKeys.map(renderKey)}
                <span className="math-desmos-empty-slot" aria-hidden="true" />
              </div>
            )}

            <div className="math-desmos-cluster-center">
              {matrixCenterKeys.map(renderKey)}
            </div>

            <div className="math-desmos-cluster-right">
              <button
                type="button"
                className="math-desmos-key is-light math-desmos-r-col1"
                title="左括号 ("
                onMouseDown={keepInputFocus}
                onClick={() =>
                  onInsert({
                    text: '(',
                    cursorOffset: 1,
                    wrapPrefix: '(',
                    wrapSuffix: ')',
                  })
                }
              >
                (
              </button>
              <button
                type="button"
                className="math-desmos-key is-light math-desmos-r-col2"
                title="右括号 )"
                onMouseDown={keepInputFocus}
                onClick={() => onInsert({ text: ')', cursorOffset: 1 })}
              >
                )
              </button>
              <button
                type="button"
                className="math-desmos-key is-shaded math-desmos-r-col1"
                title={activeMatrixEdit ? '上一单元格' : '光标左移'}
                aria-label={activeMatrixEdit ? '上一单元格' : '光标左移'}
                onMouseDown={keepInputFocus}
                onClick={() =>
                  onInsert({ text: '', cursorOffset: 0, action: 'cursorLeft' })
                }
              >
                <ArrowLeftIcon />
              </button>
              <button
                type="button"
                className="math-desmos-key is-shaded math-desmos-r-col2"
                title={activeMatrixEdit ? '下一单元格' : '光标右移'}
                aria-label={activeMatrixEdit ? '下一单元格' : '光标右移'}
                onMouseDown={keepInputFocus}
                onClick={() =>
                  onInsert({ text: '', cursorOffset: 0, action: 'cursorRight' })
                }
              >
                <ArrowRightIcon />
              </button>
              <button
                type="button"
                className="math-desmos-key is-shaded math-desmos-r-bs"
                title="退格删除"
                aria-label="退格删除"
                onMouseDown={keepInputFocus}
                onClick={() =>
                  onInsert({ text: '', cursorOffset: 0, action: 'backspace' })
                }
              >
                <BackspaceIcon />
              </button>
              <button
                type="button"
                className="math-desmos-key is-primary math-desmos-r-enter"
                title={
                  activeMatrixEdit
                    ? '完成矩阵编辑并新建运算行'
                    : '确认并新建公式行'
                }
                aria-label="确认并新建行"
                onMouseDown={keepInputFocus}
                onClick={() =>
                  onInsert({ text: '', cursorOffset: 0, action: 'enter' })
                }
              >
                <EnterIcon />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
