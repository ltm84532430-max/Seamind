export interface MathSymbolInsertPayload {
  text: string;
  /** Cursor offset from start of inserted text (or selection range) */
  cursorOffset: number;
  selectLength?: number;
  /** Special calculator edit action (e.g. backspace) */
  action?: 'backspace';
}

interface MathSymbolPopoverProps {
  onInsert: (payload: MathSymbolInsertPayload) => void;
  onClose: () => void;
}

type CalcKeyTone = 'var' | 'fn' | 'calc' | 'op' | 'action';

interface CalcKeyDef {
  id: string;
  label: string;
  title: string;
  tone: CalcKeyTone;
  text: string;
  cursorOffset: number;
  selectLength?: number;
  action?: 'backspace';
}

/**
 * Unified 7×5 High-Order Scientific Math Calculator Keypad (zero tab switching).
 * Covers variables/constants, trig/exp/log, calculus/series/limits/matrices/tuples,
 * powers/fractions/relations/Greek, and core operators + backspace in one tactile pad.
 */
const CALCULATOR_KEYS: readonly CalcKeyDef[] = [
  // Row 1: Variables & Constants
  {
    id: 'x',
    label: 'x',
    title: '自变量 x',
    tone: 'var',
    text: 'x',
    cursorOffset: 1,
  },
  {
    id: 'y',
    label: 'y',
    title: '变量 y',
    tone: 'var',
    text: 'y',
    cursorOffset: 1,
  },
  {
    id: 'z',
    label: 'z',
    title: '空间变量 z',
    tone: 'var',
    text: 'z',
    cursorOffset: 1,
  },
  {
    id: 't',
    label: 't',
    title: '参数变量 t',
    tone: 'var',
    text: 't',
    cursorOffset: 1,
  },
  {
    id: 'theta',
    label: 'θ',
    title: '极角 theta',
    tone: 'var',
    text: 'theta',
    cursorOffset: 5,
  },
  {
    id: 'pi',
    label: 'π',
    title: '圆周率 pi',
    tone: 'var',
    text: 'pi',
    cursorOffset: 2,
  },
  {
    id: 'e',
    label: 'e',
    title: '自然常数 e',
    tone: 'var',
    text: 'e',
    cursorOffset: 1,
  },

  // Row 2: Elementary & Transcendental Functions
  {
    id: 'sin',
    label: 'sin',
    title: '正弦 sin(x)',
    tone: 'fn',
    text: 'sin(x)',
    cursorOffset: 4,
    selectLength: 1,
  },
  {
    id: 'cos',
    label: 'cos',
    title: '余弦 cos(x)',
    tone: 'fn',
    text: 'cos(x)',
    cursorOffset: 4,
    selectLength: 1,
  },
  {
    id: 'tan',
    label: 'tan',
    title: '正切 tan(x)',
    tone: 'fn',
    text: 'tan(x)',
    cursorOffset: 4,
    selectLength: 1,
  },
  {
    id: 'exp',
    label: 'exp',
    title: '指数 exp(x)',
    tone: 'fn',
    text: 'exp(x)',
    cursorOffset: 4,
    selectLength: 1,
  },
  {
    id: 'ln',
    label: 'ln',
    title: '自然对数 ln(x)',
    tone: 'fn',
    text: 'ln(x)',
    cursorOffset: 3,
    selectLength: 1,
  },
  {
    id: 'sqrt',
    label: '√',
    title: '平方根 sqrt(x)',
    tone: 'fn',
    text: 'sqrt(x)',
    cursorOffset: 5,
    selectLength: 1,
  },
  {
    id: 'abs',
    label: '|x|',
    title: '绝对值 abs(x)',
    tone: 'fn',
    text: 'abs(x)',
    cursorOffset: 4,
    selectLength: 1,
  },

  // Row 3: Higher-Order Calculus, Series, Limits & Linear Algebra
  {
    id: 'int',
    label: '∫',
    title: '定积分 int(0, pi, sin(x))',
    tone: 'calc',
    text: 'int(0, pi, sin(x))',
    cursorOffset: 11,
    selectLength: 6,
  },
  {
    id: 'ddx',
    label: 'd/dx',
    title: '一阶符号导数 d/dx (f)',
    tone: 'calc',
    text: 'd/dx (sin(x))',
    cursorOffset: 6,
    selectLength: 6,
  },
  {
    id: 'd2dx',
    label: 'd²/dx²',
    title: '二阶符号导数 d^2/dx^2 (f)',
    tone: 'calc',
    text: 'd^2/dx^2 (exp(-x^2))',
    cursorOffset: 10,
    selectLength: 9,
  },
  {
    id: 'sum',
    label: '∑',
    title: '级数部分和 sum(k=1..7, ...)',
    tone: 'calc',
    text: 'sum(k=1..7, sin((2*k-1)*x)/(2*k-1))',
    cursorOffset: 12,
    selectLength: 22,
  },
  {
    id: 'lim',
    label: 'lim',
    title: '极限 lim(x->0, sin(x)/x)',
    tone: 'calc',
    text: 'lim(x->0, sin(x)/x)',
    cursorOffset: 10,
    selectLength: 8,
  },
  {
    id: 'mat',
    label: '[A]',
    title: '2×2 矩阵 [[a, b], [c, d]]',
    tone: 'calc',
    text: '[[1.5, 0.5], [0, 1.2]]',
    cursorOffset: 2,
    selectLength: 3,
  },
  {
    id: 'tuple',
    label: 'r(t)',
    title: '三维参数曲线 r(t) = (...)',
    tone: 'calc',
    text: 'r(t) = (cos(t), sin(t), 0.2*t)',
    cursorOffset: 8,
    selectLength: 6,
  },

  // Row 4: Powers, Fractions, Inequalities & Greek Parameters
  {
    id: 'sq',
    label: 'x²',
    title: '平方 ^2',
    tone: 'fn',
    text: '^2',
    cursorOffset: 2,
  },
  {
    id: 'pow',
    label: 'xⁿ',
    title: '任意次幂 ^n',
    tone: 'fn',
    text: '^n',
    cursorOffset: 1,
    selectLength: 1,
  },
  {
    id: 'frac',
    label: 'a/b',
    title: '分式 (a)/(b)',
    tone: 'fn',
    text: '(a)/(b)',
    cursorOffset: 1,
    selectLength: 1,
  },
  {
    id: 'le',
    label: '≤',
    title: '小于等于 <=',
    tone: 'op',
    text: ' <= ',
    cursorOffset: 4,
  },
  {
    id: 'ge',
    label: '≥',
    title: '大于等于 >=',
    tone: 'op',
    text: ' >= ',
    cursorOffset: 4,
  },
  {
    id: 'phi',
    label: 'φ',
    title: '相位参数 phi',
    tone: 'var',
    text: 'phi',
    cursorOffset: 3,
  },
  {
    id: 'paramA',
    label: 'a',
    title: '自由参数 a',
    tone: 'var',
    text: 'a',
    cursorOffset: 1,
  },

  // Row 5: Delimiters, Core Operators & Backspace
  {
    id: 'lp',
    label: '(',
    title: '左括号 (',
    tone: 'op',
    text: '(',
    cursorOffset: 1,
  },
  {
    id: 'rp',
    label: ')',
    title: '右括号 )',
    tone: 'op',
    text: ')',
    cursorOffset: 1,
  },
  {
    id: 'plus',
    label: '+',
    title: '加 +',
    tone: 'op',
    text: ' + ',
    cursorOffset: 3,
  },
  {
    id: 'minus',
    label: '−',
    title: '减 -',
    tone: 'op',
    text: ' - ',
    cursorOffset: 3,
  },
  {
    id: 'mul',
    label: '×',
    title: '乘 *',
    tone: 'op',
    text: ' * ',
    cursorOffset: 3,
  },
  {
    id: 'eq',
    label: '=',
    title: '等号 =',
    tone: 'op',
    text: ' = ',
    cursorOffset: 3,
  },
  {
    id: 'bs',
    label: '⌫',
    title: '删除光标前字符',
    tone: 'action',
    text: '',
    cursorOffset: 0,
    action: 'backspace',
  },
];

export function MathSymbolPopover({
  onInsert,
  onClose,
}: MathSymbolPopoverProps) {
  return (
    <div
      className="math-sym-popover"
      role="region"
      aria-label="高阶数学计算器键盘"
    >
      <div className="math-sym-popover-head">
        <span className="math-sym-calc-title">高阶数学键盘</span>
        <button type="button" className="math-mini-link" onClick={onClose}>
          收起
        </button>
      </div>
      <div className="math-calc-keypad">
        {CALCULATOR_KEYS.map((keyDef) => (
          <button
            key={keyDef.id}
            type="button"
            className={`math-calc-key is-${keyDef.tone}`}
            title={keyDef.title}
            onMouseDown={(e) => {
              // Keep cursor & selection intact inside the formula input!
              e.preventDefault();
            }}
            onClick={() =>
              onInsert({
                text: keyDef.text,
                cursorOffset: keyDef.cursorOffset,
                selectLength: keyDef.selectLength,
                action: keyDef.action,
              })
            }
          >
            {keyDef.label}
          </button>
        ))}
      </div>
    </div>
  );
}
