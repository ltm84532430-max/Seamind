import { useMemo, useState } from 'react';
import {
  dissectIeee754,
  encodeInteger,
  floatToUint32,
  runAlu,
  runBoothMultiplication,
  toSignedInt,
  traceFloatAddition,
  type AluBitWidth,
  type AluOp,
} from '../engines/alu-ieee754';
import {
  LabDivider,
  LabPresetSelect,
  LabToolGroup,
} from '../components/LabChrome';

type SubMode = 'alu' | 'ieee754';

const ALU_OPS: ReadonlyArray<{ id: AluOp | 'BOOTH'; label: string }> = [
  { id: 'ADD', label: 'ADD 加' },
  { id: 'SUB', label: 'SUB 减' },
  { id: 'BOOTH', label: 'Booth 乘' },
  { id: 'AND', label: 'AND' },
  { id: 'OR', label: 'OR' },
  { id: 'XOR', label: 'XOR' },
  { id: 'SHL', label: 'SHL 左移' },
  { id: 'SHR', label: 'SHR 逻辑右' },
  { id: 'SAR', label: 'SAR 算术右' },
];

const FLOAT_PRESETS: ReadonlyArray<{ label: string; u32: number }> = [
  { label: '-0.75 (408 经典)', u32: floatToUint32(-0.75) },
  { label: '0.1 (二进制循环)', u32: floatToUint32(0.1) },
  { label: '3.14159', u32: floatToUint32(3.14159) },
  { label: '最小正规格化数', u32: 0x00800000 },
  { label: '最小正非规格化', u32: 0x00000001 },
  { label: '-0.0', u32: 0x80000000 },
  { label: '+∞ (Infinity)', u32: 0x7f800000 },
  { label: 'qNaN', u32: 0x7fc00001 },
];

export function AluIeee754Lab() {
  const [subMode, setSubMode] = useState<SubMode>('alu');

  // Fixed-point ALU state
  const [width, setWidth] = useState<AluBitWidth>(8);
  const [aVal, setAVal] = useState<number>(100);
  const [bVal, setBVal] = useState<number>(50);
  const [op, setOp] = useState<AluOp | 'BOOTH'>('ADD');

  // IEEE 754 state
  const [u32, setU32] = useState<number>(() => floatToUint32(-0.75));
  const [floatText, setFloatText] = useState('-0.75');
  const [addA, setAddA] = useState('0.1');
  const [addB, setAddB] = useState('0.2');

  const encA = useMemo(() => encodeInteger(aVal, width), [aVal, width]);
  const encB = useMemo(() => encodeInteger(bVal, width), [bVal, width]);
  const aluRes = useMemo(
    () =>
      runAlu(encA.unsigned, encB.unsigned, op === 'BOOTH' ? 'ADD' : op, width),
    [encA.unsigned, encB.unsigned, op, width],
  );
  const boothRes = useMemo(
    () =>
      op === 'BOOTH'
        ? runBoothMultiplication(encA.signed, encB.signed, width)
        : null,
    [op, encA.signed, encB.signed, width],
  );

  const floatInfo = useMemo(() => dissectIeee754(u32), [u32]);
  const floatAddTrace = useMemo(() => {
    const na = Number(addA);
    const nb = Number(addB);
    if (Number.isNaN(na) || Number.isNaN(nb)) return null;
    return traceFloatAddition(na, nb);
  }, [addA, addB]);

  function flipOperandBit(which: 'A' | 'B', bitIndexFromMsb: number) {
    const bitPos = width - 1 - bitIndexFromMsb;
    const curUnsigned = which === 'A' ? encA.unsigned : encB.unsigned;
    const nextUnsigned = curUnsigned ^ (1 << bitPos);
    const nextSigned = toSignedInt(nextUnsigned, width);
    if (which === 'A') setAVal(nextSigned);
    else setBVal(nextSigned);
  }

  function flipFloatBit(bitIndexFromMsb: number) {
    const bitPos = 31 - bitIndexFromMsb;
    const next = (u32 ^ (1 << bitPos)) >>> 0;
    setU32(next);
    setFloatText(dissectIeee754(next).exactDecimal);
  }

  return (
    <div className="cs-scroll-stage">
      <div className="cs-cmdbar">
        <div className="cs-cmdbar-left">
          <div className="cs-segmented">
            <button
              type="button"
              className={subMode === 'alu' ? 'is-on' : ''}
              onClick={() => setSubMode('alu')}
            >
              定点补码 & ALU
            </button>
            <button
              type="button"
              className={subMode === 'ieee754' ? 'is-on' : ''}
              onClick={() => setSubMode('ieee754')}
            >
              IEEE 754 浮点数
            </button>
          </div>
          {subMode === 'ieee754' && (
            <>
              <LabDivider />
              <LabPresetSelect
                label="预设浮点"
                value={
                  FLOAT_PRESETS.find((p) => p.u32 === u32)?.label ??
                  '__custom__'
                }
                options={[
                  ...(FLOAT_PRESETS.some((p) => p.u32 === u32)
                    ? []
                    : [
                        {
                          id: '__custom__',
                          label: `自定义 (${floatInfo.hex})`,
                        },
                      ]),
                  ...FLOAT_PRESETS.map((p) => ({
                    id: p.label,
                    label: p.label,
                  })),
                ]}
                onChange={(lbl) => {
                  const found = FLOAT_PRESETS.find((p) => p.label === lbl);
                  if (!found) return;
                  setU32(found.u32);
                  setFloatText(dissectIeee754(found.u32).exactDecimal);
                }}
              />
            </>
          )}
        </div>

        {subMode === 'alu' && (
          <div className="cs-cmdbar-right">
            <LabToolGroup title="数据位宽">
              {([4, 8, 16] as AluBitWidth[]).map((w) => (
                <button
                  key={w}
                  type="button"
                  className={width === w ? 'is-on' : ''}
                  onClick={() => setWidth(w)}
                >
                  {w}-bit
                </button>
              ))}
            </LabToolGroup>
            <LabDivider />
            <LabToolGroup title="经典 408 溢出与乘法示例">
              <button
                type="button"
                onClick={() => {
                  setWidth(8);
                  setAVal(100);
                  setBVal(50);
                  setOp('ADD');
                }}
              >
                正溢出 100+50
              </button>
              <button
                type="button"
                onClick={() => {
                  setWidth(8);
                  setAVal(-100);
                  setBVal(50);
                  setOp('SUB');
                }}
              >
                负溢出 -100-50
              </button>
              <button
                type="button"
                onClick={() => {
                  setWidth(4);
                  setAVal(-5);
                  setBVal(3);
                  setOp('BOOTH');
                }}
              >
                Booth -5×3
              </button>
            </LabToolGroup>
          </div>
        )}
      </div>

      {subMode === 'alu' ? (
        <div className="cs-alu-grid">
          {/* Operand A & B Interactive Bit Cards */}
          <div className="cs-card-pair">
            {[
              { tag: 'A', enc: encA, val: aVal, set: setAVal },
              { tag: 'B', enc: encB, val: bVal, set: setBVal },
            ].map(({ tag, enc, set }) => (
              <section key={tag} className="cs-card">
                <div className="cs-line-between">
                  <strong>
                    操作数 {tag}（{width} 位有符号 [{enc.minSigned},{' '}
                    {enc.maxSigned}]）
                  </strong>
                  <div className="cs-num-input-wrap">
                    <input
                      type="number"
                      aria-label={`操作数 ${tag}`}
                      value={enc.signed}
                      min={enc.minSigned}
                      max={enc.maxSigned}
                      onChange={(e) => set(Number(e.target.value) || 0)}
                    />
                    <span className="cs-mono cs-muted">{enc.hex}</span>
                  </div>
                </div>

                {/* Clickable binary bits */}
                <div
                  className="cs-bit-row"
                  role="group"
                  aria-label={`${tag} 补码位`}
                >
                  {enc.twosComp.split('').map((b, idx) => (
                    <button
                      key={idx}
                      type="button"
                      className={`cs-bit-cell${idx === 0 ? ' is-sign' : ''}${b === '1' ? ' is-one' : ''}`}
                      title={`第 ${width - 1 - idx} 位，点击翻转`}
                      onClick={() => flipOperandBit(tag as 'A' | 'B', idx)}
                    >
                      <span className="cs-bit-idx">{width - 1 - idx}</span>
                      <strong>{b}</strong>
                    </button>
                  ))}
                </div>

                <div className="cs-code-table">
                  <div>
                    <span>原码</span>
                    <code>{enc.signMag}</code>
                  </div>
                  <div>
                    <span>反码</span>
                    <code>{enc.onesComp}</code>
                  </div>
                  <div>
                    <span>补码</span>
                    <code className="is-accent">{enc.twosComp}</code>
                  </div>
                  <div>
                    <span>移码</span>
                    <code>{enc.excessBias}</code>
                  </div>
                  <div>
                    <span>双符号补码</span>
                    <code>{enc.doubleSignTwos}</code>
                  </div>
                  <div>
                    <span>无符号解释</span>
                    <code>{enc.unsigned}</code>
                  </div>
                </div>
              </section>
            ))}
          </div>

          {/* ALU Operations Bar */}
          <section className="cs-card">
            <div className="cs-line-between">
              <strong>ALU 运算与标志位诊断</strong>
              <LabToolGroup>
                {ALU_OPS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={op === item.id ? 'is-on' : ''}
                    onClick={() => setOp(item.id)}
                  >
                    {item.label}
                  </button>
                ))}
              </LabToolGroup>
            </div>

            {op === 'BOOTH' && boothRes ? (
              <div className="cs-stack">
                <div className="cs-stage-caption">
                  <strong>
                    Booth 补码一位乘（{boothRes.width} 位）：{boothRes.x} ×{' '}
                    {boothRes.y} = {boothRes.productSigned}
                  </strong>
                  <span>
                    [X]补 = <code>{boothRes.xBits}</code> · [-X]补 ={' '}
                    <code>{boothRes.negXBits}</code> · 最终乘积 ={' '}
                    <code>{boothRes.productBits}</code>
                  </span>
                </div>
                <table className="cs-data-table">
                  <thead>
                    <tr>
                      <th>步次</th>
                      <th>判断位 Q₀Q₋₁</th>
                      <th>微操作</th>
                      <th>部分积 ACC</th>
                      <th>乘数 Q</th>
                      <th>Q₋₁</th>
                    </tr>
                  </thead>
                  <tbody>
                    {boothRes.steps.map((s) => (
                      <tr key={s.step}>
                        <td className="cs-mono">T{s.step}</td>
                        <td className="cs-mono">{s.pair}</td>
                        <td>{s.action}</td>
                        <td className="cs-mono">{s.accBits}</td>
                        <td className="cs-mono">{s.qBits}</td>
                        <td className="cs-mono">{s.qMinus1}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="cs-stack">
                {/* Bit-aligned arithmetic breakdown */}
                <div className="cs-adder-matrix">
                  {(op === 'ADD' || op === 'SUB') && (
                    <div className="cs-adder-row is-carry">
                      <span className="cs-adder-lbl">进位 C</span>
                      <div className="cs-adder-bits">
                        {aluRes.carries
                          .slice(1)
                          .reverse()
                          .map((c, idx) => (
                            <span
                              key={idx}
                              className={c ? 'is-one' : ''}
                              title={`C${width - idx}`}
                            >
                              {c}
                            </span>
                          ))}
                      </div>
                    </div>
                  )}
                  <div className="cs-adder-row">
                    <span className="cs-adder-lbl">A ({aluRes.aSigned})</span>
                    <div className="cs-adder-bits">
                      {aluRes.aBits.split('').map((b, i) => (
                        <span key={i} className={b === '1' ? 'is-one' : ''}>
                          {b}
                        </span>
                      ))}
                    </div>
                  </div>
                  <div className="cs-adder-row">
                    <span className="cs-adder-lbl">
                      {op === 'SUB' ? `~B (+1)` : `${op} B (${aluRes.bSigned})`}
                    </span>
                    <div className="cs-adder-bits">
                      {aluRes.bEffectiveBits.split('').map((b, i) => (
                        <span key={i} className={b === '1' ? 'is-one' : ''}>
                          {b}
                        </span>
                      ))}
                    </div>
                  </div>
                  <div className="cs-adder-row is-result">
                    <span className="cs-adder-lbl">
                      结果 ({aluRes.resultSigned} / {aluRes.resultHex})
                    </span>
                    <div className="cs-adder-bits">
                      {aluRes.resultBits.split('').map((b, i) => (
                        <span key={i} className={b === '1' ? 'is-one' : ''}>
                          {b}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Status Flags */}
                <div className="cs-flags-bar">
                  {(
                    [
                      ['OF', '有符号溢出', aluRes.flags.OF, 'is-danger'],
                      ['CF', '无符号进/借位', aluRes.flags.CF, 'is-warn'],
                      ['SF', '符号位', aluRes.flags.SF, 'is-info'],
                      ['ZF', '零标志', aluRes.flags.ZF, 'is-good'],
                    ] as const
                  ).map(([code, name, val, tone]) => (
                    <div
                      key={code}
                      className={`cs-flag-box${val ? ` is-lit ${tone}` : ''}`}
                    >
                      <span className="cs-flag-code">{code}</span>
                      <strong>{val}</strong>
                      <small>{name}</small>
                    </div>
                  ))}
                  {(op === 'ADD' || op === 'SUB') && (
                    <div
                      className={`cs-flag-box${aluRes.flags.OF ? ' is-lit is-danger' : ''}`}
                    >
                      <span className="cs-flag-code">双符号位</span>
                      <strong>{aluRes.doubleSignResult}</strong>
                      <small>
                        {aluRes.doubleSignResult === '01'
                          ? '正溢出'
                          : aluRes.doubleSignResult === '10'
                            ? '负溢出'
                            : '未溢出'}
                      </small>
                    </div>
                  )}
                </div>

                <p className="cs-explain-box">{aluRes.explanation}</p>
              </div>
            )}
          </section>
        </div>
      ) : (
        <div className="cs-alu-grid">
          {/* IEEE 754 Interactive 32-bit Ruler */}
          <section className="cs-card">
            <div className="cs-line-between">
              <div className="cs-inline-field">
                <strong>十进制浮点数</strong>
                <input
                  value={floatText}
                  aria-label="输入十进制浮点数"
                  onChange={(e) => {
                    const txt = e.target.value;
                    setFloatText(txt);
                    const n = Number(txt);
                    if (txt.trim() !== '' && !Number.isNaN(n)) {
                      setU32(floatToUint32(n));
                    }
                  }}
                />
              </div>
              <div className="cs-inline-actions">
                <span className="cs-badge">{floatInfo.classLabel}</span>
                <code className="cs-hex-pill">{floatInfo.hex}</code>
              </div>
            </div>

            <div className="cs-ieee-ruler">
              <div className="cs-ieee-seg is-sign">
                <span className="cs-ieee-seg-lbl">符号 S (1b)</span>
                <div className="cs-ieee-bits">
                  <button
                    type="button"
                    className={`cs-bit-cell is-sign${floatInfo.signBit ? ' is-one' : ''}`}
                    onClick={() => flipFloatBit(0)}
                  >
                    <span className="cs-bit-idx">31</span>
                    <strong>{floatInfo.signBit}</strong>
                  </button>
                </div>
              </div>

              <div className="cs-ieee-seg is-exp">
                <span className="cs-ieee-seg-lbl">
                  阶码 E (8b, 移码偏置 127 → 原始 {floatInfo.rawExp}, 真值{' '}
                  {floatInfo.unbiasedExp})
                </span>
                <div className="cs-ieee-bits">
                  {floatInfo.expBits.split('').map((b, i) => (
                    <button
                      key={i}
                      type="button"
                      className={`cs-bit-cell is-exp${b === '1' ? ' is-one' : ''}`}
                      onClick={() => flipFloatBit(1 + i)}
                    >
                      <span className="cs-bit-idx">{30 - i}</span>
                      <strong>{b}</strong>
                    </button>
                  ))}
                </div>
              </div>

              <div className="cs-ieee-seg is-frac">
                <span className="cs-ieee-seg-lbl">
                  尾数 M (23b，隐含前导 1)
                </span>
                <div className="cs-ieee-bits">
                  {floatInfo.fracBits.split('').map((b, i) => (
                    <button
                      key={i}
                      type="button"
                      className={`cs-bit-cell is-frac${b === '1' ? ' is-one' : ''}`}
                      onClick={() => flipFloatBit(9 + i)}
                    >
                      <span className="cs-bit-idx">{22 - i}</span>
                      <strong>{b}</strong>
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="cs-kv-grid is-4">
              <div className="cs-kv">
                <span>数学真值公式</span>
                <strong className="cs-mono">{floatInfo.formula}</strong>
              </div>
              <div className="cs-kv">
                <span>float32 精确值</span>
                <strong className="cs-mono">{floatInfo.exactDecimal}</strong>
              </div>
              <div className="cs-kv">
                <span>16 进制机器码</span>
                <strong className="cs-mono">{floatInfo.hex}</strong>
              </div>
              <div className="cs-kv">
                <span>相邻间距 ULP</span>
                <strong className="cs-mono">{floatInfo.ulp}</strong>
              </div>
            </div>
          </section>

          {/* 5-step Floating-Point Addition Alignment Tracer */}
          <section className="cs-card">
            <div className="cs-line-between">
              <strong>浮点加减 5 步对阶与舍入演算</strong>
              <div className="cs-inline-actions">
                <input
                  className="cs-short-input"
                  value={addA}
                  aria-label="浮点加数 A"
                  onChange={(e) => setAddA(e.target.value)}
                />
                <span>+</span>
                <input
                  className="cs-short-input"
                  value={addB}
                  aria-label="浮点加数 B"
                  onChange={(e) => setAddB(e.target.value)}
                />
                <button
                  type="button"
                  className="cs-pill-btn"
                  onClick={() => {
                    setAddA('0.1');
                    setAddB('0.2');
                  }}
                >
                  0.1 + 0.2
                </button>
                <button
                  type="button"
                  className="cs-pill-btn"
                  onClick={() => {
                    setAddA('12.5');
                    setAddB('-0.375');
                  }}
                >
                  12.5 - 0.375
                </button>
              </div>
            </div>
            {floatAddTrace && (
              <div className="cs-step-list">
                {floatAddTrace.steps.map((st) => (
                  <div key={st.stage} className="cs-step-item">
                    <strong>{st.stage}</strong>
                    <span>{st.detail}</span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
