export type AluBitWidth = 4 | 8 | 16;

export type AluOp =
  'ADD' | 'SUB' | 'AND' | 'OR' | 'XOR' | 'SHL' | 'SHR' | 'SAR';

export interface IntegerEncodingView {
  width: AluBitWidth;
  signed: number;
  unsigned: number;
  hex: string;
  signMag: string;
  onesComp: string;
  twosComp: string;
  excessBias: string;
  doubleSignTwos: string;
  minSigned: number;
  maxSigned: number;
}

export function maskForWidth(width: AluBitWidth): number {
  return (1 << width) - 1;
}

export function toBinaryStr(val: number, width: number): string {
  const masked = val & ((1 << width) - 1);
  return masked.toString(2).padStart(width, '0');
}

export function toSignedInt(raw: number, width: AluBitWidth): number {
  const mask = maskForWidth(width);
  const v = raw & mask;
  const signBit = 1 << (width - 1);
  return v & signBit ? v - (1 << width) : v;
}

export function encodeInteger(
  signedValue: number,
  width: AluBitWidth,
): IntegerEncodingView {
  const minSigned = -(1 << (width - 1));
  const maxSigned = (1 << (width - 1)) - 1;
  const clamped = Math.max(
    minSigned,
    Math.min(maxSigned, Math.trunc(signedValue)),
  );
  const mask = maskForWidth(width);
  const unsigned = clamped & mask;
  const twosComp = toBinaryStr(unsigned, width);
  const hex =
    '0x' +
    unsigned
      .toString(16)
      .toUpperCase()
      .padStart(Math.ceil(width / 4), '0');

  let signMag: string;
  let onesComp: string;
  if (clamped === minSigned) {
    signMag = '无法表示';
    onesComp = '无法表示';
  } else if (clamped >= 0) {
    signMag = toBinaryStr(clamped, width);
    onesComp = signMag;
  } else {
    const absVal = Math.abs(clamped);
    signMag = '1' + toBinaryStr(absVal, width - 1);
    const magBits = toBinaryStr(absVal, width - 1)
      .split('')
      .map((b) => (b === '1' ? '0' : '1'))
      .join('');
    onesComp = '1' + magBits;
  }

  const bias = 1 << (width - 1);
  const excessBias = toBinaryStr((clamped + bias) & mask, width);
  const signBitChar = twosComp[0];
  const doubleSignTwos = signBitChar + twosComp;

  return {
    width,
    signed: clamped,
    unsigned,
    hex,
    signMag,
    onesComp,
    twosComp,
    excessBias,
    doubleSignTwos,
    minSigned,
    maxSigned,
  };
}

export interface AluResult {
  width: AluBitWidth;
  op: AluOp;
  aSigned: number;
  bSigned: number;
  aBits: string;
  bBits: string;
  bEffectiveBits: string;
  resultBits: string;
  resultSigned: number;
  resultUnsigned: number;
  resultHex: string;
  /** Carry into each bit [0..width], where carries[width] is C_out */
  carries: number[];
  /** Double-sign bits (Sf1, Sf2) for ADD/SUB overflow verification */
  doubleSignResult: string;
  flags: {
    ZF: 0 | 1;
    SF: 0 | 1;
    OF: 0 | 1;
    CF: 0 | 1;
  };
  explanation: string;
}

export function runAlu(
  aInput: number,
  bInput: number,
  op: AluOp,
  width: AluBitWidth,
): AluResult {
  const mask = maskForWidth(width);
  const aU = aInput & mask;
  const bU = bInput & mask;
  const aSigned = toSignedInt(aU, width);
  const bSigned = toSignedInt(bU, width);
  const aBits = toBinaryStr(aU, width);
  const bBits = toBinaryStr(bU, width);

  let resultU = 0;
  let bEff = bU;
  const carries: number[] = new Array(width + 1).fill(0);
  let OF: 0 | 1 = 0;
  let CF: 0 | 1 = 0;
  let doubleSignResult = '00';
  let explanation = '';

  if (op === 'ADD' || op === 'SUB') {
    const isSub = op === 'SUB';
    bEff = isSub ? ~bU & mask : bU;
    carries[0] = isSub ? 1 : 0;
    let res = 0;
    for (let i = 0; i < width; i++) {
      const bitA = (aU >> i) & 1;
      const bitB = (bEff >> i) & 1;
      const sum = bitA + bitB + carries[i];
      if (sum & 1) res |= 1 << i;
      carries[i + 1] = sum >= 2 ? 1 : 0;
    }
    resultU = res & mask;
    const cMsbIn = carries[width - 1];
    const cMsbOut = carries[width];
    OF = (cMsbIn ^ cMsbOut) as 0 | 1;
    // Standard x86/408 rule: CF = Cout ^ Sub (borrow flag for unsigned subtraction)
    CF = (isSub ? cMsbOut ^ 1 : cMsbOut) as 0 | 1;

    // Double-sign verification (变形补码)
    const extMask = (1 << (width + 1)) - 1;
    const aSign = (aU >> (width - 1)) & 1;
    const bSign = (bU >> (width - 1)) & 1;
    const aDouble = (aSign << width) | aU;
    const bDouble = (bSign << width) | bU;
    const bDoubleEff = isSub ? ~bDouble & extMask : bDouble;
    const dsRes = (aDouble + bDoubleEff + (isSub ? 1 : 0)) & extMask;
    doubleSignResult = ((dsRes >> (width - 1)) & 3)
      .toString(2)
      .padStart(2, '0');

    explanation = isSub
      ? `补码减法：[A - B]补 = [A]补 + [-B]补（按位取反末位 +1）。最高位进位 C${width}=${cMsbOut}，次高位进位 C${width - 1}=${cMsbIn}，OF = C${width} ⊕ C${width - 1} = ${OF}；变形补码双符号位 = ${doubleSignResult}${OF ? '（01 正溢 / 10 负溢）' : '（无符号溢出）'}；无符号借位 CF = ${CF}。`
      : `补码加法：C${width}=${cMsbOut}，C${width - 1}=${cMsbIn}，OF = C${width} ⊕ C${width - 1} = ${OF}；变形补码双符号位 = ${doubleSignResult}${OF ? '（发生有符号溢出）' : '（正常未溢出）'}；无符号进位 CF = ${CF}。`;
  } else if (op === 'AND') {
    resultU = aU & bU;
    explanation = '按位与 (AND)：常用于位掩码屏蔽（清零指定位）。';
  } else if (op === 'OR') {
    resultU = aU | bU;
    explanation = '按位或 (OR)：常用于将指定控制位/标志位置 1。';
  } else if (op === 'XOR') {
    resultU = aU ^ bU;
    explanation = '按位异或 (XOR)：常用于奇偶校验、位翻转或判等。';
  } else if (op === 'SHL') {
    const shamt = Math.min(width, Math.max(0, bU));
    CF = shamt > 0 ? (((aU >> (width - shamt)) & 1) as 0 | 1) : 0;
    resultU = (aU << shamt) & mask;
    explanation = `逻辑左移 ${shamt} 位：低位补 0，移出最高位进入 CF=${CF}。`;
  } else if (op === 'SHR') {
    const shamt = Math.min(width, Math.max(0, bU));
    CF = shamt > 0 ? (((aU >> (shamt - 1)) & 1) as 0 | 1) : 0;
    resultU = aU >>> shamt;
    explanation = `逻辑右移 ${shamt} 位：高位补 0（适用于无符号数除以 2^k）。`;
  } else if (op === 'SAR') {
    const shamt = Math.min(width, Math.max(0, bU));
    CF = shamt > 0 ? (((aU >> (shamt - 1)) & 1) as 0 | 1) : 0;
    resultU = (aSigned >> shamt) & mask;
    explanation = `算术右移 ${shamt} 位：高位保持符号位 ${aBits[0]} 不变（适用于有符号补码除以 2^k）。`;
  }

  const resultSigned = toSignedInt(resultU, width);
  const ZF: 0 | 1 = resultU === 0 ? 1 : 0;
  const SF: 0 | 1 = ((resultU >> (width - 1)) & 1) as 0 | 1;

  return {
    width,
    op,
    aSigned,
    bSigned,
    aBits,
    bBits,
    bEffectiveBits: toBinaryStr(bEff, width),
    resultBits: toBinaryStr(resultU, width),
    resultSigned,
    resultUnsigned: resultU,
    resultHex:
      '0x' +
      resultU
        .toString(16)
        .toUpperCase()
        .padStart(Math.ceil(width / 4), '0'),
    carries,
    doubleSignResult,
    flags: { ZF, SF, OF, CF },
    explanation,
  };
}

// ── Booth's Twos-Complement Multiplication Step-by-Step ────────────────────

export interface BoothStep {
  step: number;
  pair: string;
  action: string;
  accBits: string;
  qBits: string;
  qMinus1: 0 | 1;
}

export interface BoothResult {
  width: AluBitWidth;
  x: number;
  y: number;
  xBits: string;
  negXBits: string;
  steps: BoothStep[];
  productBits: string;
  productSigned: number;
}

export function runBoothMultiplication(
  xInput: number,
  yInput: number,
  width: AluBitWidth,
): BoothResult {
  const n = Math.min(width, 8) as 4 | 8;
  const mask = (1 << n) - 1;
  const x = toSignedInt(xInput, n);
  const y = toSignedInt(yInput, n);
  // Use double-sign accumulator (n+2 bits) to match 408 Booth textbook cleanly,
  // stored via signed JS arithmetic on (n+1) bits then shifted.
  let acc = 0; // signed integer representing upper n bits
  let q = y & mask;
  let qMinus1: 0 | 1 = 0;

  const steps: BoothStep[] = [
    {
      step: 0,
      pair: `${q & 1}${qMinus1}`,
      action: '初始化：ACC = 0，Q = [Y]补，Q₋₁ = 0',
      accBits: toBinaryStr(acc, n),
      qBits: toBinaryStr(q, n),
      qMinus1,
    },
  ];

  for (let i = 1; i <= n; i++) {
    const q0 = (q & 1) as 0 | 1;
    const pair = `${q0}${qMinus1}`;
    let opDesc = '00/11：仅算术右移';
    if (q0 === 1 && qMinus1 === 0) {
      acc = acc - x;
      opDesc = '10：ACC ← ACC - X，再算术右移';
    } else if (q0 === 0 && qMinus1 === 1) {
      acc = acc + x;
      opDesc = '01：ACC ← ACC + X，再算术右移';
    }
    // Arithmetic right shift of combined [acc (signed), q (n bits), qMinus1]
    const nextQMinus1 = (q & 1) as 0 | 1;
    const accLsb = acc & 1;
    q = ((accLsb << (n - 1)) | (q >>> 1)) & mask;
    acc = acc >> 1; // JS >> is arithmetic right shift preserving sign
    qMinus1 = nextQMinus1;

    steps.push({
      step: i,
      pair,
      action: opDesc,
      accBits: toBinaryStr(acc, n),
      qBits: toBinaryStr(q, n),
      qMinus1,
    });
  }

  const productBits = toBinaryStr(acc, n) + toBinaryStr(q, n);
  const productSigned = x * y;
  return {
    width: n,
    x,
    y,
    xBits: toBinaryStr(x & mask, n),
    negXBits: toBinaryStr(-x & mask, n),
    steps,
    productBits,
    productSigned,
  };
}

// ── IEEE 754 Single-Precision (32-bit) Dissector & Adder ───────────────────

export type FloatClass = 'normal' | 'subnormal' | 'zero' | 'infinity' | 'nan';

export interface Ieee754Breakdown {
  bits: string; // 32 chars
  signBit: 0 | 1;
  expBits: string; // 8 chars
  fracBits: string; // 23 chars
  rawExp: number; // 0..255
  unbiasedExp: number;
  hex: string;
  value: number;
  classification: FloatClass;
  classLabel: string;
  formula: string;
  exactDecimal: string;
  ulp: string;
}

export function floatToUint32(val: number): number {
  const buf = new ArrayBuffer(4);
  const view = new DataView(buf);
  view.setFloat32(0, val, false);
  return view.getUint32(0, false);
}

export function uint32ToFloat(u32: number): number {
  const buf = new ArrayBuffer(4);
  const view = new DataView(buf);
  view.setUint32(0, u32 >>> 0, false);
  return view.getFloat32(0, false);
}

export function dissectIeee754(u32Input: number): Ieee754Breakdown {
  const u32 = u32Input >>> 0;
  const bits = u32.toString(2).padStart(32, '0');
  const signBit = ((u32 >>> 31) & 1) as 0 | 1;
  const rawExp = (u32 >>> 23) & 0xff;
  const rawFrac = u32 & 0x7fffff;
  const expBits = bits.slice(1, 9);
  const fracBits = bits.slice(9, 32);
  const hex = '0x' + u32.toString(16).toUpperCase().padStart(8, '0');
  const value = uint32ToFloat(u32);

  let classification: FloatClass;
  let classLabel: string;
  let unbiasedExp: number;
  let formula: string;
  let ulp: string;

  const signStr = signBit ? '-' : '+';

  if (rawExp === 0xff) {
    unbiasedExp = 128;
    if (rawFrac === 0) {
      classification = 'infinity';
      classLabel = signBit ? '负无穷 (-∞)' : '正无穷 (+∞)';
      formula = `E = 255 (全 1), M = 0 ⇒ ${signStr}∞`;
      ulp = '∞';
    } else {
      classification = 'nan';
      classLabel = rawFrac & 0x400000 ? 'qNaN (静默非数)' : 'sNaN (信令非数)';
      formula = 'E = 255 (全 1), M ≠ 0 ⇒ NaN';
      ulp = 'NaN';
    }
  } else if (rawExp === 0) {
    unbiasedExp = -126;
    if (rawFrac === 0) {
      classification = 'zero';
      classLabel = signBit ? '负零 (-0.0)' : '正零 (+0.0)';
      formula = `(-1)^${signBit} × 0.0 × 2⁻¹²⁶ = ${signBit ? '-0' : '+0'}`;
      ulp = '2⁻¹⁴⁹ ≈ 1.40e-45';
    } else {
      classification = 'subnormal';
      classLabel = '非规格化数 (Subnormal)';
      const fracVal = rawFrac / Math.pow(2, 23);
      formula = `${signStr}(0 + ${fracVal.toFixed(6)}) × 2⁻¹²⁶`;
      ulp = '2⁻¹⁴⁹ ≈ 1.40e-45';
    }
  } else {
    classification = 'normal';
    classLabel = '规格化数 (Normalized)';
    unbiasedExp = rawExp - 127;
    const mantissa = 1 + rawFrac / Math.pow(2, 23);
    formula = `${signStr}${mantissa.toFixed(6)} × 2^(${rawExp} - 127 = ${unbiasedExp})`;
    ulp = `2^(${unbiasedExp - 23}) ≈ ${Math.pow(2, unbiasedExp - 23).toExponential(2)}`;
  }

  const exactDecimal = Number.isNaN(value)
    ? 'NaN'
    : !Number.isFinite(value)
      ? signBit
        ? '-Infinity'
        : '+Infinity'
      : Object.is(value, -0)
        ? '-0'
        : String(value);

  return {
    bits,
    signBit,
    expBits,
    fracBits,
    rawExp,
    unbiasedExp,
    hex,
    value,
    classification,
    classLabel,
    formula,
    exactDecimal,
    ulp,
  };
}

export interface FloatAddStep {
  stage: string;
  detail: string;
}

export function traceFloatAddition(
  aVal: number,
  bVal: number,
): {
  a: Ieee754Breakdown;
  b: Ieee754Breakdown;
  sum: Ieee754Breakdown;
  steps: FloatAddStep[];
} {
  const aU = floatToUint32(aVal);
  const bU = floatToUint32(bVal);
  const a = dissectIeee754(aU);
  const b = dissectIeee754(bU);
  const f32Sum = Math.fround(a.value + b.value);
  const sum = dissectIeee754(floatToUint32(f32Sum));

  const deltaE = Math.abs(a.unbiasedExp - b.unbiasedExp);
  const smaller = a.unbiasedExp <= b.unbiasedExp ? 'A' : 'B';
  const targetExp = Math.max(a.unbiasedExp, b.unbiasedExp);

  const steps: FloatAddStep[] = [
    {
      stage: '1. 拆解阶码与尾数',
      detail: `A: ${a.formula}；B: ${b.formula}`,
    },
    {
      stage: '2. 对阶（小阶向大阶看齐）',
      detail:
        deltaE === 0
          ? `两数阶码相等 (e = ${targetExp})，无需移位。`
          : `阶差 Δe = ${deltaE}，将 ${smaller} 的尾数右移 ${deltaE} 位（低位进入保护位 G/R/S），公共阶码 e = ${targetExp}。`,
    },
    {
      stage: '3. 尾数加减',
      detail:
        a.signBit === b.signBit
          ? '两数同号，隐藏位 1.M 直接相加。'
          : '两数异号，大绝对值尾数减去小绝对值尾数，结果符号取绝对值较大者。',
    },
    {
      stage: '4. 规格化与舍入 (RNE)',
      detail: `结果规格化为 ${sum.formula}，按 IEEE 754 就近舍入到偶数（Round to Nearest Even）。`,
    },
    {
      stage: '5. 溢出检查与最终编码',
      detail: `最终 32 位编码 ${sum.hex}（${sum.classLabel}），十进制 = ${sum.exactDecimal}。`,
    },
  ];

  return { a, b, sum, steps };
}
