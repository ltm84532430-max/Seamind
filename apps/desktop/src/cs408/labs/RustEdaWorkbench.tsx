import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as PE,
} from 'react';
import {
  computeEdaNodeLayout,
  defaultComponentAttrs,
  defaultSplitterSlices,
  EDA_KIND_META,
  EDA_PALETTE_GROUPS,
  edaEditMemory,
  edaExportHdl,
  edaGetPresets,
  edaGetSnapshot,
  edaImportCirc,
  edaResetSession,
  edaSetInput,
  edaSyncProject,
  edaTickClock,
  getEdaPortAnchor,
  type CircuitEvalSnapshot,
  type ComponentAttrs,
  type EdaCircuit,
  type EdaComponentKind,
  type EdaNode,
  type EdaProject,
  type EdaWire,
  type SerializedValue,
  type WireVisualState,
} from '../engines/eda-client';
import { registerEdaProjectListener } from '../cs408-runtime';
import {
  LabDivider,
  LabPaneHeader,
  LabPresetSelect,
  LabToolGroup,
} from '../components/LabChrome';
import { CombinationalAnalyzerModal } from './CombinationalAnalyzerModal';
import {
  BusChronogramStrip,
  type BusChronoChannel,
  type BusChronoFrame,
} from './BusChronogramStrip';

const SEVEN_SEG_HEX: Record<string, number> = {
  '0': 0b0111111,
  '1': 0b0000110,
  '2': 0b1011011,
  '3': 0b1001111,
  '4': 0b1100110,
  '5': 0b1101101,
  '6': 0b1111101,
  '7': 0b0000111,
  '8': 0b1111111,
  '9': 0b1101111,
  A: 0b1110111,
  B: 0b1111100,
  C: 0b0111001,
  D: 0b1011110,
  E: 0b1111001,
  F: 0b1110001,
};

const WIDTH_OPTIONS = [1, 2, 3, 4, 8, 16, 32] as const;

function wireBezier(x1: number, y1: number, x2: number, y2: number): string {
  const dx = Math.max(26, Math.abs(x2 - x1) * 0.45);
  return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
}

function wireManhattan(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  laneShift = 0,
): { path: string; midX: number; midY: number } {
  if (Math.abs(y1 - y2) < 2 && x2 >= x1) {
    return { path: `M ${x1} ${y1} H ${x2}`, midX: (x1 + x2) / 2, midY: y1 };
  }
  const stub = 14;
  if (x2 >= x1 + stub * 2) {
    const midX = Math.round((x1 + x2) / 2 + laneShift);
    return {
      path: `M ${x1} ${y1} H ${midX} V ${y2} H ${x2}`,
      midX,
      midY: (y1 + y2) / 2,
    };
  }
  const outX = x1 + stub + Math.abs(laneShift);
  const inX = x2 - stub;
  const detourY = y1 <= y2 ? Math.min(y1, y2) - 30 : Math.max(y1, y2) + 30;
  return {
    path: `M ${x1} ${y1} H ${outX} V ${detourY} H ${inX} V ${y2} H ${x2}`,
    midX: (outX + inX) / 2,
    midY: detourY,
  };
}

function stateClass(st?: WireVisualState): string {
  switch (st) {
    case 'high':
      return 'is-high';
    case 'unknown':
      return 'is-unknown';
    case 'error':
      return 'is-error';
    case 'bus':
      return 'is-bus';
    default:
      return 'is-low';
  }
}

function formatCompactVal(v?: SerializedValue): string {
  if (!v) return 'X';
  if (v.state === 'error') return v.width > 1 ? `E(${v.width}b)` : 'E';
  if (v.state === 'unknown') return v.width > 1 ? `X(${v.width}b)` : 'X';
  if (v.width === 1) return v.value ? '1' : '0';
  return v.hex;
}

function extractChronoValues(
  circuit: EdaCircuit,
  snap: CircuitEvalSnapshot,
): Record<string, SerializedValue> {
  const out: Record<string, SerializedValue> = {};
  for (const n of circuit.nodes) {
    if (
      n.kind === 'CLOCK' ||
      n.kind === 'INPUT_PIN' ||
      n.kind === 'DIP_SWITCH' ||
      n.kind === 'BUTTON' ||
      n.kind === 'REGISTER' ||
      n.kind === 'COUNTER'
    ) {
      const sv = snap.nodeStates[n.id] ?? snap.portValues[`${n.id}:out`];
      if (sv) out[n.id] = sv;
    } else if (n.kind === 'OUTPUT_PIN' || n.kind === 'PROBE') {
      const sv = snap.portValues[`${n.id}:in`];
      if (sv) out[n.id] = sv;
    }
  }
  return out;
}

function EdaMiniGlyph({ kind }: { kind: EdaComponentKind }) {
  const p = {
    width: 18,
    height: 13,
    viewBox: '0 0 24 16',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.5,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    className: 'cs-gate-mini-svg',
    'aria-hidden': true as const,
  };
  switch (kind) {
    case 'TRI_STATE_BUFFER':
      return (
        <svg {...p}>
          <path d="M2 8h4M6 3l11 5-11 5V3zM17 8h5M11.5 10.5V15" />
        </svg>
      );
    case 'TUNNEL':
      return (
        <svg {...p}>
          <path d="M3 4h11l5 4-5 4H3V4zM19 8h3" />
        </svg>
      );
    case 'SPLITTER':
      return (
        <svg {...p}>
          <path d="M2 8h7M9 8l5-4h8M9 8h13M9 8l5 4h8" />
        </svg>
      );
    case 'PULL_RESISTOR':
      return (
        <svg {...p}>
          <path d="M2 8h4l1.5-3 2 6 2-6 2 6 1.5-3h5" />
        </svg>
      );
    case 'RAM':
    case 'ROM':
      return (
        <svg {...p}>
          <rect x="5" y="2" width="14" height="12" rx="1.5" />
          <path d="M2 5h3M2 11h3M19 8h3M8 6h8M8 10h5" />
        </svg>
      );
    case 'LED_MATRIX':
      return (
        <svg {...p}>
          <rect x="4" y="2" width="16" height="12" rx="1.5" />
          <circle cx="8" cy="6" r="1" fill="currentColor" stroke="none" />
          <circle cx="12" cy="6" r="1" fill="currentColor" stroke="none" />
          <circle cx="16" cy="6" r="1" fill="currentColor" stroke="none" />
          <circle cx="10" cy="10" r="1" fill="currentColor" stroke="none" />
          <circle cx="14" cy="10" r="1" fill="currentColor" stroke="none" />
        </svg>
      );
    case 'HEX_DISPLAY':
    case 'SEVEN_SEG':
      return (
        <svg {...p}>
          <rect x="6" y="2" width="12" height="12" rx="1.5" />
          <path d="M9 5h6M9 8h6M9 11h6M15 5v6" />
        </svg>
      );
    case 'CLOCK':
      return (
        <svg {...p}>
          <path d="M2 12h4V4h5v8h5V4h4v8h2" />
        </svg>
      );
    case 'AND':
    case 'NAND':
      return (
        <svg {...p}>
          <path d="M2 5h4M2 11h4M6 2.5h6a5.5 5.5 0 0 1 0 11H6v-11z" />
          {kind === 'NAND' ? (
            <circle cx="19" cy="8" r="1.8" />
          ) : (
            <path d="M17.5 8h4.5" />
          )}
        </svg>
      );
    case 'OR':
    case 'NOR':
    case 'XOR':
    case 'XNOR':
      return (
        <svg {...p}>
          <path d="M2 5h4M2 11h4" />
          {(kind === 'XOR' || kind === 'XNOR') && (
            <path d="M4.5 3Q7.5 8 4.5 13" />
          )}
          <path d="M7 3Q10 8 7 13Q14 13 18 8Q14 3 7 3z" />
          {kind === 'NOR' || kind === 'XNOR' ? (
            <circle cx="20" cy="8" r="1.8" />
          ) : (
            <path d="M18 8h4" />
          )}
        </svg>
      );
    case 'NOT':
    case 'BUFFER':
      return (
        <svg {...p}>
          <path d="M2 8h4M6 3l10 5-10 5V3z" />
          {kind === 'NOT' ? (
            <circle cx="18" cy="8" r="1.8" />
          ) : (
            <path d="M16 8h6" />
          )}
        </svg>
      );
    default:
      return (
        <svg {...p}>
          <rect x="5" y="2.5" width="14" height="11" rx="1.6" />
          <path d="M2 6h3M2 10h3M19 8h3" />
        </svg>
      );
  }
}

function OnCanvasSevenSeg({
  mask,
  x,
  y,
}: {
  mask: number;
  x: number;
  y: number;
}) {
  const on = (bit: number) => ((mask >> bit) & 1) === 1;
  return (
    <g transform={`translate(${x}, ${y})`}>
      <rect
        x={0}
        y={0}
        width={36}
        height={52}
        rx={4}
        className="cs-eda-lcd-bg"
      />
      <polygon
        points="8,5 28,5 25,9 11,9"
        className={`cs-7seg-bar${on(0) ? ' is-on' : ''}`}
      />
      <polygon
        points="29,7 31,9 29,24 26,22 27,10"
        className={`cs-7seg-bar${on(1) ? ' is-on' : ''}`}
      />
      <polygon
        points="28,28 30,30 28,45 25,42 26,30"
        className={`cs-7seg-bar${on(2) ? ' is-on' : ''}`}
      />
      <polygon
        points="10,44 24,44 27,48 7,48"
        className={`cs-7seg-bar${on(3) ? ' is-on' : ''}`}
      />
      <polygon
        points="7,28 10,30 9,42 6,45 5,30"
        className={`cs-7seg-bar${on(4) ? ' is-on' : ''}`}
      />
      <polygon
        points="8,7 11,10 10,22 7,24 6,9"
        className={`cs-7seg-bar${on(5) ? ' is-on' : ''}`}
      />
      <polygon
        points="9,26 12,24 24,24 27,26 24,28 12,28"
        className={`cs-7seg-bar${on(6) ? ' is-on' : ''}`}
      />
    </g>
  );
}

function EdaNodeBodySvg({
  node,
  project,
  snapshot,
  layout,
}: {
  node: EdaNode;
  project: EdaProject;
  snapshot: CircuitEvalSnapshot | null;
  layout: ReturnType<typeof computeEdaNodeLayout>;
}) {
  const { width: w, height: h } = layout;
  const bw = node.attrs.bitWidth || 1;
  const st = snapshot?.nodeStates[node.id];
  const inVal = snapshot?.portValues[`${node.id}:in`];
  const outVal = snapshot?.portValues[`${node.id}:out`];
  const ioVal = snapshot?.portValues[`${node.id}:io`];

  if (
    node.kind === 'INPUT_PIN' ||
    node.kind === 'CONSTANT' ||
    node.kind === 'CLOCK' ||
    node.kind === 'BUTTON' ||
    node.kind === 'DIP_SWITCH'
  ) {
    const val = st ?? outVal;
    const cls = stateClass(val?.state);
    const isBitHigh = val && val.width === 1 && val.state === 'high';
    const tag =
      node.kind === 'CLOCK'
        ? 'CLK'
        : node.kind === 'CONSTANT'
          ? 'CONST'
          : node.kind === 'BUTTON'
            ? 'BTN'
            : node.kind === 'DIP_SWITCH'
              ? `DIP·${bw}b`
              : bw > 1
                ? `IN·${bw}b`
                : 'IN';
    return (
      <g>
        <text x={2} y={-5} className="cs-gate-ref">
          {tag}
        </text>
        <rect
          x={0}
          y={0}
          width={w}
          height={h}
          rx={5}
          className={`cs-gate-body is-io ${cls}`}
        />
        <text x={8} y={14} className="cs-gate-title">
          {node.label}
        </text>
        <text x={8} y={29} className={`cs-bit-text ${cls}`}>
          {node.kind === 'CLOCK'
            ? isBitHigh
              ? '↑ 1'
              : '↓ 0'
            : formatCompactVal(val)}
        </text>
        {bw === 1 && node.kind !== 'CONSTANT' && (
          <>
            <rect
              x={w - 22}
              y={7}
              width={16}
              height={22}
              rx={3}
              className={`cs-bit-pill${isBitHigh ? ' is-high' : ''}`}
            />
            <rect
              x={w - 20}
              y={isBitHigh ? 9 : 19}
              width={12}
              height={8}
              rx={2}
              className={`cs-dip-thumb${isBitHigh ? ' is-high' : ''}`}
            />
          </>
        )}
      </g>
    );
  }

  if (node.kind === 'OUTPUT_PIN' || node.kind === 'PROBE') {
    const cls = stateClass(inVal?.state);
    const isHigh = inVal?.state === 'high';
    return (
      <g>
        <text x={2} y={-5} className="cs-gate-ref">
          {node.kind === 'PROBE' ? `PRB·${bw}b` : bw > 1 ? `OUT·${bw}b` : 'OUT'}
        </text>
        <rect
          x={0}
          y={0}
          width={w}
          height={h}
          rx={5}
          className={`cs-gate-body is-io ${cls}`}
        />
        {bw === 1 ? (
          <>
            {isHigh && (
              <circle cx={15} cy={h / 2} r={9} className="cs-led-halo" />
            )}
            <circle
              cx={15}
              cy={h / 2}
              r={5.5}
              className={`cs-eda-led-bulb ${cls}`}
            />
            <text x={26} y={14} className="cs-gate-title">
              {node.label}
            </text>
            <text x={26} y={28} className={`cs-bit-text ${cls}`}>
              {formatCompactVal(inVal)}
            </text>
          </>
        ) : (
          <>
            <text x={10} y={14} className="cs-gate-title">
              {node.label}
            </text>
            <text x={10} y={29} className={`cs-bit-text ${cls}`}>
              {formatCompactVal(inVal)}
            </text>
          </>
        )}
      </g>
    );
  }

  if (node.kind === 'TUNNEL') {
    const isEast = node.attrs.facing === 'E';
    const cls = stateClass(ioVal?.state);
    const pts = isEast
      ? `3,3 ${w - 13},3 ${w - 2},${h / 2} ${w - 13},${h - 3} 3,${h - 3}`
      : `2,${h / 2} 13,3 ${w - 3},3 ${w - 3},${h - 3} 13,${h - 3}`;
    return (
      <g>
        <polygon points={pts} className={`cs-eda-tunnel ${cls}`} />
        <circle
          cx={isEast ? 11 : w - 11}
          cy={h / 2}
          r={3.2}
          className={`cs-eda-led-bulb ${cls}`}
        />
        <text
          x={isEast ? 19 : 16}
          y={h / 2 + 3.5}
          className="cs-eda-tunnel-lbl"
        >
          {node.attrs.tunnelName || node.label}
        </text>
      </g>
    );
  }

  if (node.kind === 'PULL_RESISTOR') {
    const isUp = node.attrs.pullValue === 1;
    const cls = stateClass(ioVal?.state);
    return (
      <g>
        <rect
          x={2}
          y={2}
          width={w - 4}
          height={h - 4}
          rx={4}
          className={`cs-gate-body ${cls}`}
        />
        <path
          d="M 8 14 L 12 14 L 14 9 L 17 19 L 20 9 L 23 19 L 25 14 L 29 14"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.3}
        />
        <text x={33} y={18} className="cs-gate-code">
          {isUp ? '↑1' : '↓0'}
        </text>
      </g>
    );
  }

  if (node.kind === 'SPLITTER') {
    const isWest = node.attrs.facing === 'W';
    const busPin = layout.pins.find((p) => p.id === 'bus');
    const slicePins = layout.pins.filter((p) => p.id !== 'bus');
    const spineX = isWest ? w - 16 : 16;
    const busVal = snapshot?.portValues[`${node.id}:bus`];
    return (
      <g>
        <text x={2} y={-5} className="cs-gate-ref">
          SPL·{bw}b
        </text>
        <rect
          x={2}
          y={2}
          width={w - 4}
          height={h - 4}
          rx={4}
          className="cs-eda-splitter-bg"
        />
        {busPin && (
          <line
            x1={busPin.rx}
            y1={busPin.ry}
            x2={spineX}
            y2={busPin.ry}
            className={`cs-eda-splitter-trunk ${stateClass(busVal?.state)}`}
          />
        )}
        <line
          x1={spineX}
          y1={slicePins[0]?.ry ?? 10}
          x2={spineX}
          y2={slicePins[slicePins.length - 1]?.ry ?? h - 10}
          className={`cs-eda-splitter-trunk ${stateClass(busVal?.state)}`}
        />
        {slicePins.map((sp) => {
          const sv = snapshot?.portValues[`${node.id}:${sp.id}`];
          return (
            <g key={sp.id}>
              <line
                x1={spineX}
                y1={sp.ry}
                x2={sp.rx}
                y2={sp.ry}
                className={`cs-eda-splitter-branch ${stateClass(sv?.state)}`}
              />
              <text
                x={isWest ? sp.rx + 7 : sp.rx - 7}
                y={sp.ry + 3}
                textAnchor={isWest ? 'start' : 'end'}
                className="cs-port-label"
              >
                {sp.label}
              </text>
            </g>
          );
        })}
      </g>
    );
  }

  if (node.kind === 'TRI_STATE_BUFFER') {
    const enVal = snapshot?.portValues[`${node.id}:en`];
    const enOn = enVal?.state === 'high';
    const outCls = stateClass(outVal?.state);
    return (
      <g>
        <text x={2} y={-5} className="cs-gate-ref">
          3-ST·{bw}b
        </text>
        <line x1={0} y1={20} x2={10} y2={20} className="cs-pin-stub" />
        <line x1={w - 10} y1={20} x2={w} y2={20} className="cs-pin-stub" />
        <line
          x1={w / 2 - 4}
          y1={29}
          x2={w / 2 - 4}
          y2={h}
          className="cs-pin-stub"
        />
        <polygon
          points={`10,4 ${w - 10},20 10,36`}
          className={`cs-gate-body ${enOn ? outCls : 'is-unknown'}`}
        />
        <text x={23} y={23} textAnchor="middle" className="cs-gate-code">
          {enOn ? 'ON' : 'Z'}
        </text>
        <text x={w / 2 + 2} y={h - 2} className="cs-port-label">
          EN
        </text>
      </g>
    );
  }

  if (node.kind === 'HEX_DISPLAY' || node.kind === 'SEVEN_SEG') {
    const val =
      node.kind === 'HEX_DISPLAY'
        ? snapshot?.portValues[`${node.id}:in`]
        : snapshot?.portValues[`${node.id}:segs`];
    let segMask = 0;
    if (node.kind === 'HEX_DISPLAY') {
      if (val && val.state !== 'unknown' && val.state !== 'error') {
        const hexDigit = (val.value & 0xf).toString(16).toUpperCase();
        segMask = SEVEN_SEG_HEX[hexDigit] ?? 0;
      } else if (val?.state === 'error') {
        segMask = SEVEN_SEG_HEX.E;
      }
    } else if (val && val.state !== 'unknown' && val.state !== 'error') {
      segMask = val.value & 0x7f;
    }
    return (
      <g>
        <text x={2} y={-5} className="cs-gate-ref">
          {node.label}
        </text>
        <rect
          x={0}
          y={0}
          width={w}
          height={h}
          rx={5}
          className="cs-gate-body is-ic"
        />
        <OnCanvasSevenSeg mask={segMask} x={14} y={12} />
      </g>
    );
  }

  if (node.kind === 'LED_MATRIX') {
    const mat = snapshot?.ledMatrices.find((m) => m.nodeId === node.id);
    const rows = mat?.rows ?? [0, 0, 0, 0, 0, 0, 0, 0];
    return (
      <g>
        <text x={2} y={-5} className="cs-gate-ref">
          MAT 8×8 · {node.label}
        </text>
        <rect
          x={0}
          y={0}
          width={w}
          height={h}
          rx={5}
          className="cs-gate-body is-ic"
        />
        <rect
          x={34}
          y={12}
          width={92}
          height={96}
          rx={4}
          className="cs-eda-lcd-bg"
        />
        {rows.map((rowMask, rIdx) =>
          Array.from({ length: 8 }, (_, cIdx) => {
            const lit = ((rowMask >> (7 - cIdx)) & 1) === 1;
            return (
              <rect
                key={`${rIdx}-${cIdx}`}
                x={40 + cIdx * 10.5}
                y={18 + rIdx * 10.8}
                width={7.8}
                height={7.8}
                rx={1.5}
                className={`cs-eda-led-px${lit ? ' is-lit' : ''}`}
              />
            );
          }),
        )}
      </g>
    );
  }

  if (
    node.kind === 'AND' ||
    node.kind === 'NAND' ||
    node.kind === 'OR' ||
    node.kind === 'NOR' ||
    node.kind === 'XOR' ||
    node.kind === 'XNOR' ||
    node.kind === 'NOT' ||
    node.kind === 'BUFFER'
  ) {
    const bubble =
      node.kind === 'NAND' ||
      node.kind === 'NOR' ||
      node.kind === 'XNOR' ||
      node.kind === 'NOT';
    const isOrFamily =
      node.kind === 'OR' ||
      node.kind === 'NOR' ||
      node.kind === 'XOR' ||
      node.kind === 'XNOR';
    const isTri = node.kind === 'NOT' || node.kind === 'BUFFER';
    const endX = bubble ? w - 10 : w - 3;
    const startX = node.kind === 'XOR' || node.kind === 'XNOR' ? 13 : 8;
    const inPins = layout.pins.filter((p) => p.dir !== 'out');

    return (
      <g>
        <text x={2} y={-5} className="cs-gate-ref">
          {EDA_KIND_META[node.kind].code}
          {bw > 1 ? `·${bw}b` : ''}
        </text>
        {inPins.map((ip, idx) => (
          <g key={ip.id}>
            <line
              x1={0}
              y1={ip.ry}
              x2={startX + 2}
              y2={ip.ry}
              className="cs-pin-stub"
            />
            {node.attrs.negateInputs[idx] && (
              <circle
                cx={startX - 2}
                cy={ip.ry}
                r={3.2}
                className="cs-gate-bubble"
              />
            )}
          </g>
        ))}
        <line x1={w - 4} y1={h / 2} x2={w} y2={h / 2} className="cs-pin-stub" />
        {isTri ? (
          <polygon
            points={`8,5 ${endX},${h / 2} 8,${h - 5}`}
            className="cs-gate-body"
          />
        ) : isOrFamily ? (
          <>
            {(node.kind === 'XOR' || node.kind === 'XNOR') && (
              <path
                d={`M 6 5 Q 14 ${h / 2} 6 ${h - 5}`}
                fill="none"
                className="cs-gate-arc"
              />
            )}
            <path
              d={`M ${startX} 4 Q ${startX + 9} ${h / 2} ${startX} ${h - 4} Q ${endX * 0.65} ${h - 2} ${endX} ${h / 2} Q ${endX * 0.65} 2 ${startX} 4 Z`}
              className="cs-gate-body"
            />
          </>
        ) : (
          <path
            d={`M 8 4 H ${endX * 0.56} A ${endX * 0.44} ${h / 2 - 4} 0 0 1 ${endX * 0.56} ${h - 4} H 8 Z`}
            className="cs-gate-body"
          />
        )}
        {bubble && (
          <circle cx={w - 6} cy={h / 2} r={3.8} className="cs-gate-bubble" />
        )}
        <text
          x={w * 0.46}
          y={h / 2 + 3.5}
          textAnchor="middle"
          className="cs-gate-code"
        >
          {EDA_KIND_META[node.kind].code}
        </text>
      </g>
    );
  }

  const isSub = node.kind === 'SUBCIRCUIT';
  const subName = isSub
    ? (project.circuits.find((c) => c.id === node.attrs.subcircuitId)?.name ??
      node.attrs.subcircuitId)
    : EDA_KIND_META[node.kind].code;
  const memSnap = snapshot?.memories.find((m) => m.nodeId === node.id);
  const badgeVal =
    memSnap && memSnap.activeAddr !== null
      ? `@${memSnap.activeAddr.toString(16).toUpperCase()}:0x${(memSnap.words[memSnap.activeAddr] ?? 0).toString(16).toUpperCase()}`
      : st
        ? formatCompactVal(st)
        : isSub
          ? '双击下钻'
          : `${bw}b`;

  return (
    <g>
      <text x={2} y={-5} className="cs-gate-ref">
        {isSub ? `SUB · ${subName}` : `${EDA_KIND_META[node.kind].code}·${bw}b`}
      </text>
      <rect
        x={0}
        y={0}
        width={w}
        height={h}
        rx={5}
        className={`cs-gate-body is-ic${isSub ? ' is-subcircuit' : ''}`}
      />
      <path
        d={`M ${w / 2 - 7} 0 A 7 7 0 0 0 ${w / 2 + 7} 0`}
        className="cs-ic-notch"
      />
      <text x={w / 2} y={h / 2 - 2} textAnchor="middle" className="cs-ic-title">
        {node.label}
      </text>
      <text x={w / 2} y={h / 2 + 12} textAnchor="middle" className="cs-ic-sub">
        {badgeVal}
      </text>
    </g>
  );
}

export function RustEdaWorkbench({
  onSwitchMode,
}: {
  onSwitchMode: (mode: 'pcb' | 'hdl') => void;
}) {
  const sessionIdRef = useRef(`eda-${Math.random().toString(36).slice(2, 9)}`);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  const [presets, setPresets] = useState<EdaProject[]>([]);
  const [project, setProject] = useState<EdaProject | null>(null);
  const [snapshot, setSnapshot] = useState<CircuitEvalSnapshot | null>(null);
  const [drillPath, setDrillPath] = useState<string[]>([]);
  const [editingCircuitId, setEditingCircuitId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [undoStack, setUndoStack] = useState<EdaProject[]>([]);
  const [redoStack, setRedoStack] = useState<EdaProject[]>([]);
  const [selectedNodeIds, setSelectedNodeIds] = useState<string[]>([]);
  const [clipboard, setClipboard] = useState<{
    nodes: EdaNode[];
    wires: EdaWire[];
  } | null>(null);

  const [autoClock, setAutoClock] = useState(false);
  const [routingMode, setRoutingMode] = useState<'manhattan' | 'bezier'>(
    'manhattan',
  );
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [spacePressed, setSpacePressed] = useState(false);
  const [showChrono, setShowChrono] = useState(true);
  const [chronoFrames, setChronoFrames] = useState<BusChronoFrame[]>([]);

  const [showKMapModal, setShowKMapModal] = useState(false);
  const [exportModal, setExportModal] = useState<{
    format: 'verilog' | 'hdl' | 'json';
    code: string;
    copied: boolean;
  } | null>(null);

  const [paletteOpen, setPaletteOpen] = useState(true);
  const [paletteQuery, setPaletteQuery] = useState('');
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({
    circuits: true,
    wiring: true,
    gates: true,
    plexers: false,
    arithmetic: false,
    memory: true,
    io: true,
  });

  const [dragState, setDragState] = useState<{
    primaryId: string;
    startX: number;
    startY: number;
    origins: Record<string, { x: number; y: number }>;
    moved: boolean;
  } | null>(null);

  const [panDrag, setPanDrag] = useState<{
    startClientX: number;
    startClientY: number;
    origPanX: number;
    origPanY: number;
  } | null>(null);

  const [marquee, setMarquee] = useState<{
    startX: number;
    startY: number;
    curX: number;
    curY: number;
  } | null>(null);

  const [wiringFrom, setWiringFrom] = useState<{
    nodeId: string;
    portId: string;
    x: number;
    y: number;
    curX: number;
    curY: number;
  } | null>(null);

  const [editingCell, setEditingCell] = useState<{
    nodeId: string;
    addr: number;
    draft: string;
  } | null>(null);

  const selectedNodeId = selectedNodeIds[selectedNodeIds.length - 1] ?? null;

  const appendChronoSample = useCallback(
    (proj: EdaProject, snap: CircuitEvalSnapshot, reset = false) => {
      const circ =
        proj.circuits.find((c) => c.id === snap.circuitId) ?? proj.circuits[0];
      if (!circ) return;
      const frame: BusChronoFrame = {
        tick: snap.tickCount,
        values: extractChronoValues(circ, snap),
      };
      setChronoFrames((prev) =>
        reset ? [frame] : [...prev.slice(-23), frame],
      );
    },
    [],
  );

  const syncToRust = useCallback(
    async (
      nextProject: EdaProject,
      nextPath: string[],
      hardReset = false,
      recordChrono = false,
    ) => {
      try {
        const snap = hardReset
          ? await edaResetSession(sessionIdRef.current, nextProject, nextPath)
          : await edaSyncProject(sessionIdRef.current, nextProject, nextPath);
        setSnapshot(snap);
        setErrorMsg(null);
        if (hardReset || recordChrono) {
          appendChronoSample(nextProject, snap, hardReset);
        }
      } catch (err) {
        setErrorMsg(String(err));
      }
    },
    [appendChronoSample],
  );

  const loadWholeProject = useCallback(
    (nextProj: EdaProject, recordUndo = false) => {
      if (recordUndo && project) {
        setUndoStack((u) => [...u.slice(-29), structuredClone(project)]);
        setRedoStack([]);
      }
      const copy = structuredClone(nextProj);
      setAutoClock(false);
      setSelectedNodeIds([]);
      setDrillPath([]);
      setEditingCircuitId(null);
      setPan({ x: 0, y: 0 });
      setProject(copy);
      void syncToRust(copy, [], true, true);
    },
    [project, syncToRust],
  );

  // Initial preset load from Rust crate
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const list = await edaGetPresets();
        if (cancelled || list.length === 0) return;
        setPresets(list);
        const first = structuredClone(list[0]);
        setProject(first);
        setDrillPath([]);
        setEditingCircuitId(null);
        const snap = await edaResetSession(sessionIdRef.current, first, []);
        if (!cancelled) {
          setSnapshot(snap);
          appendChronoSample(first, snap, true);
          setErrorMsg(null);
        }
      } catch (err) {
        if (!cancelled) setErrorMsg(`Rust EDA 引擎初始化失败：${String(err)}`);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [appendChronoSample]);

  // Listen for live circuits pushed from Agent/MCP synthesis tools!
  useEffect(() => {
    return registerEdaProjectListener((raw) => {
      const incoming = raw as unknown as EdaProject;
      if (
        incoming &&
        Array.isArray(incoming.circuits) &&
        incoming.circuits.length > 0
      ) {
        loadWholeProject(incoming, true);
      }
    });
  }, [loadWholeProject]);

  const activeCircuitId = useMemo(() => {
    if (!project) return '';
    if (
      editingCircuitId &&
      project.circuits.some((c) => c.id === editingCircuitId)
    ) {
      return editingCircuitId;
    }
    if (
      snapshot?.circuitId &&
      project.circuits.some((c) => c.id === snapshot.circuitId)
    ) {
      return snapshot.circuitId;
    }
    return project.mainCircuitId;
  }, [project, editingCircuitId, snapshot?.circuitId]);

  const activeCircuit: EdaCircuit | null = useMemo(() => {
    if (!project) return null;
    return (
      project.circuits.find((c) => c.id === activeCircuitId) ??
      project.circuits[0] ??
      null
    );
  }, [project, activeCircuitId]);

  const isViewingSubInstance = drillPath.length > 0 && !editingCircuitId;
  const isEditingSubDef = Boolean(
    editingCircuitId && project && editingCircuitId !== project.mainCircuitId,
  );

  const commitProjectChange = useCallback(
    (updater: (prev: EdaProject) => EdaProject, recordUndo = true) => {
      setProject((prev) => {
        if (!prev) return prev;
        if (recordUndo) {
          setUndoStack((u) => [...u.slice(-29), structuredClone(prev)]);
          setRedoStack([]);
        }
        const next = updater(structuredClone(prev));
        void syncToRust(next, editingCircuitId ? [] : drillPath, false, false);
        return next;
      });
    },
    [drillPath, editingCircuitId, syncToRust],
  );

  const handleUndo = useCallback(() => {
    setUndoStack((u) => {
      if (u.length === 0 || !project) return u;
      const prev = u[u.length - 1];
      setRedoStack((r) => [...r.slice(-29), structuredClone(project)]);
      setProject(prev);
      void syncToRust(prev, editingCircuitId ? [] : drillPath, false, false);
      return u.slice(0, -1);
    });
  }, [project, drillPath, editingCircuitId, syncToRust]);

  const handleRedo = useCallback(() => {
    setRedoStack((r) => {
      if (r.length === 0 || !project) return r;
      const next = r[r.length - 1];
      setUndoStack((u) => [...u.slice(-29), structuredClone(project)]);
      setProject(next);
      void syncToRust(next, editingCircuitId ? [] : drillPath, false, false);
      return r.slice(0, -1);
    });
  }, [project, drillPath, editingCircuitId, syncToRust]);

  const stepClock = useCallback(
    async (halfCycles: number) => {
      if (!project) return;
      try {
        const snap = await edaTickClock(
          sessionIdRef.current,
          editingCircuitId ? [] : drillPath,
          halfCycles,
        );
        setSnapshot(snap);
        appendChronoSample(project, snap, false);
      } catch (err) {
        setErrorMsg(String(err));
      }
    },
    [project, drillPath, editingCircuitId, appendChronoSample],
  );

  useEffect(() => {
    if (!autoClock || !project) return;
    const id = window.setInterval(() => {
      void stepClock(1);
    }, 650);
    return () => window.clearInterval(id);
  }, [autoClock, project, stepClock]);

  // Keyboard shortcuts: Delete, Ctrl+Z/Y, Ctrl+C/V, R rotate, Space pan
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.code === 'Space') {
        e.preventDefault();
        setSpacePressed(true);
        return;
      }
      if (
        (e.ctrlKey || e.metaKey) &&
        e.key.toLowerCase() === 'z' &&
        !e.shiftKey
      ) {
        e.preventDefault();
        handleUndo();
        return;
      }
      if (
        (e.ctrlKey || e.metaKey) &&
        (e.key.toLowerCase() === 'y' ||
          (e.shiftKey && e.key.toLowerCase() === 'z'))
      ) {
        e.preventDefault();
        handleRedo();
        return;
      }
      if (
        (e.ctrlKey || e.metaKey) &&
        e.key.toLowerCase() === 'c' &&
        activeCircuit &&
        selectedNodeIds.length > 0
      ) {
        e.preventDefault();
        const selSet = new Set(selectedNodeIds);
        const copiedNodes = activeCircuit.nodes
          .filter((n) => selSet.has(n.id))
          .map((n) => structuredClone(n));
        const copiedWires = activeCircuit.wires
          .filter((w) => selSet.has(w.fromNodeId) && selSet.has(w.toNodeId))
          .map((w) => structuredClone(w));
        setClipboard({ nodes: copiedNodes, wires: copiedWires });
        return;
      }
      if (
        (e.ctrlKey || e.metaKey) &&
        e.key.toLowerCase() === 'v' &&
        activeCircuit &&
        clipboard &&
        clipboard.nodes.length > 0
      ) {
        e.preventDefault();
        const idMap = new Map<string, string>();
        const stamp = Date.now().toString(36);
        const newNodes = clipboard.nodes.map((n, idx) => {
          const nid = `cp_${stamp}_${idx}`;
          idMap.set(n.id, nid);
          return { ...structuredClone(n), id: nid, x: n.x + 24, y: n.y + 24 };
        });
        const newWires = clipboard.wires.map((w, idx) => ({
          id: `cw_${stamp}_${idx}`,
          fromNodeId: idMap.get(w.fromNodeId) ?? w.fromNodeId,
          fromPort: w.fromPort,
          toNodeId: idMap.get(w.toNodeId) ?? w.toNodeId,
          toPort: w.toPort,
        }));
        commitProjectChange((p) => {
          const c = p.circuits.find((x) => x.id === activeCircuit.id);
          if (c) {
            c.nodes.push(...newNodes);
            c.wires.push(...newWires);
          }
          return p;
        });
        setSelectedNodeIds(newNodes.map((n) => n.id));
        return;
      }
      if (
        e.key.toLowerCase() === 'r' &&
        !e.ctrlKey &&
        !e.metaKey &&
        activeCircuit &&
        selectedNodeIds.length > 0
      ) {
        e.preventDefault();
        const selSet = new Set(selectedNodeIds);
        commitProjectChange((p) => {
          const c = p.circuits.find((x) => x.id === activeCircuit.id);
          if (!c) return p;
          for (const n of c.nodes) {
            if (
              selSet.has(n.id) &&
              (n.kind === 'TUNNEL' || n.kind === 'SPLITTER')
            ) {
              n.attrs.facing = n.attrs.facing === 'E' ? 'W' : 'E';
            }
          }
          return p;
        });
        return;
      }
      if (
        (e.key === 'Delete' || e.key === 'Backspace') &&
        selectedNodeIds.length > 0 &&
        activeCircuit
      ) {
        e.preventDefault();
        const delSet = new Set(selectedNodeIds);
        commitProjectChange((p) => {
          const c = p.circuits.find((x) => x.id === activeCircuit.id);
          if (!c) return p;
          c.nodes = c.nodes.filter((n) => !delSet.has(n.id));
          c.wires = c.wires.filter(
            (w) => !delSet.has(w.fromNodeId) && !delSet.has(w.toNodeId),
          );
          return p;
        });
        setSelectedNodeIds([]);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpacePressed(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [
    selectedNodeIds,
    activeCircuit,
    clipboard,
    commitProjectChange,
    handleUndo,
    handleRedo,
  ]);

  const EDA_TOP_OFFSET = 44;

  const clientToSvg = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return { x: 160, y: 120 };
    const rect = svg.getBoundingClientRect();
    return {
      x: (clientX - rect.left - pan.x) / zoom,
      y: (clientY - rect.top - EDA_TOP_OFFSET - pan.y) / zoom,
    };
  };

  const edaCanvasBounds = useMemo(() => {
    if (!project || !activeCircuit || activeCircuit.nodes.length === 0) {
      return { width: 920, height: 480 };
    }
    let maxX = 840;
    let maxY = 420;
    for (const n of activeCircuit.nodes) {
      const box = computeEdaNodeLayout(n, project);
      maxX = Math.max(maxX, n.x + box.width);
      maxY = Math.max(maxY, n.y + box.height);
    }
    return {
      width: Math.ceil((maxX + 180) * zoom + Math.max(0, pan.x)),
      height: Math.ceil(
        (maxY + 140) * zoom + EDA_TOP_OFFSET + Math.max(0, pan.y),
      ),
    };
  }, [project, activeCircuit, zoom, pan.x, pan.y]);

  const addComponent = (
    kind: EdaComponentKind,
    pos?: { x: number; y: number },
    subcircuitId = '',
  ) => {
    if (!project || !activeCircuit) return;
    const id = `n_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
    const count = activeCircuit.nodes.length;
    const x = pos
      ? Math.max(16, Math.round(pos.x / 10) * 10)
      : 140 + (count % 5) * 120;
    const y = pos
      ? Math.max(20, Math.round(pos.y / 10) * 10)
      : 70 + Math.floor(count / 5) * 90;
    const subDef = subcircuitId
      ? project.circuits.find((c) => c.id === subcircuitId)
      : undefined;
    const label = subDef
      ? `${subDef.name}_${activeCircuit.nodes.filter((n) => n.kind === 'SUBCIRCUIT').length}`
      : `${EDA_KIND_META[kind].code}${activeCircuit.nodes.filter((n) => n.kind === kind).length}`;
    const newNode: EdaNode = {
      id,
      kind,
      label,
      x,
      y,
      attrs: defaultComponentAttrs(kind, subcircuitId),
    };
    commitProjectChange((p) => {
      const c = p.circuits.find((x) => x.id === activeCircuit.id);
      if (c) c.nodes.push(newNode);
      return p;
    });
    setSelectedNodeIds([id]);
  };

  const createNewSubcircuit = () => {
    if (!project) return;
    const subIdx = project.circuits.length;
    const subId = `sub_${Date.now().toString(36)}`;
    const subName = `SubChip${subIdx}`;
    const newSub: EdaCircuit = {
      id: subId,
      name: subName,
      description:
        '自定义子电路：添加 INPUT_PIN / OUTPUT_PIN 即自动成为外部封装引脚。',
      nodes: [
        {
          id: 'in_a',
          kind: 'INPUT_PIN',
          label: 'A',
          x: 50,
          y: 70,
          attrs: defaultComponentAttrs('INPUT_PIN'),
        },
        {
          id: 'in_b',
          kind: 'INPUT_PIN',
          label: 'B',
          x: 50,
          y: 150,
          attrs: defaultComponentAttrs('INPUT_PIN'),
        },
        {
          id: 'g0',
          kind: 'AND',
          label: 'AND',
          x: 210,
          y: 105,
          attrs: defaultComponentAttrs('AND'),
        },
        {
          id: 'out_y',
          kind: 'OUTPUT_PIN',
          label: 'Y',
          x: 370,
          y: 110,
          attrs: defaultComponentAttrs('OUTPUT_PIN'),
        },
      ],
      wires: [
        {
          id: 'sw1',
          fromNodeId: 'in_a',
          fromPort: 'out',
          toNodeId: 'g0',
          toPort: 'a',
        },
        {
          id: 'sw2',
          fromNodeId: 'in_b',
          fromPort: 'out',
          toNodeId: 'g0',
          toPort: 'b',
        },
        {
          id: 'sw3',
          fromNodeId: 'g0',
          fromPort: 'out',
          toNodeId: 'out_y',
          toPort: 'in',
        },
      ],
    };
    commitProjectChange((p) => {
      p.circuits.push(newSub);
      return p;
    });
    setDrillPath([]);
    setEditingCircuitId(subId);
    setSelectedNodeIds([]);
  };

  const updateSelectedNode = (
    patcher: (n: EdaNode) => void,
    recordUndo = true,
  ) => {
    if (!selectedNodeId || !activeCircuit) return;
    commitProjectChange((p) => {
      const c = p.circuits.find((x) => x.id === activeCircuit.id);
      const target = c?.nodes.find((n) => n.id === selectedNodeId);
      if (target) patcher(target);
      return p;
    }, recordUndo);
  };

  const setInteractiveInput = async (nodeId: string, nextVal: number) => {
    if (!project || !activeCircuit) return;
    const copy = structuredClone(project);
    const c = copy.circuits.find((x) => x.id === activeCircuit.id);
    const n = c?.nodes.find((x) => x.id === nodeId);
    if (n) n.attrs.constantValue = nextVal;
    setProject(copy);
    try {
      const snap = await edaSetInput(
        sessionIdRef.current,
        editingCircuitId ? [] : drillPath,
        nodeId,
        nextVal,
      );
      setSnapshot(snap);
      appendChronoSample(copy, snap, false);
    } catch (err) {
      setErrorMsg(String(err));
    }
  };

  const drillIntoSubcircuit = async (instanceNodeId: string) => {
    if (!project || isEditingSubDef) return;
    const nextPath = [...drillPath, instanceNodeId];
    try {
      const snap = await edaGetSnapshot(sessionIdRef.current, nextPath);
      setDrillPath(nextPath);
      setSnapshot(snap);
      appendChronoSample(project, snap, true);
      setSelectedNodeIds([]);
    } catch (err) {
      setErrorMsg(String(err));
    }
  };

  const navigateBreadcrumb = async (depth: number) => {
    if (!project) return;
    const nextPath = drillPath.slice(0, depth);
    try {
      const snap = await edaGetSnapshot(sessionIdRef.current, nextPath);
      setDrillPath(nextPath);
      setEditingCircuitId(null);
      setSnapshot(snap);
      appendChronoSample(project, snap, true);
      setSelectedNodeIds([]);
    } catch (err) {
      setErrorMsg(String(err));
    }
  };

  const openExportDialog = async (format: 'verilog' | 'hdl' | 'json') => {
    if (!project) return;
    try {
      const code = await edaExportHdl(project, format);
      setExportModal({ format, code, copied: false });
    } catch (err) {
      setErrorMsg(`导出失败：${String(err)}`);
    }
  };

  const handleImportFile = async (file: File) => {
    try {
      const text = await file.text();
      if (file.name.toLowerCase().endsWith('.json')) {
        const parsed = JSON.parse(text) as EdaProject;
        if (!parsed.circuits || !parsed.mainCircuitId) {
          throw new Error('JSON 缺少 circuits 或 mainCircuitId 字段');
        }
        loadWholeProject(parsed, true);
      } else {
        const imported = await edaImportCirc(text);
        loadWholeProject(imported, true);
      }
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(`导入工程失败：${String(err)}`);
    }
  };

  const handleCanvasPointerMove = (e: PE<SVGSVGElement>) => {
    if (panDrag) {
      setPan({
        x: panDrag.origPanX + (e.clientX - panDrag.startClientX),
        y: panDrag.origPanY + (e.clientY - panDrag.startClientY),
      });
      return;
    }
    const pt = clientToSvg(e.clientX, e.clientY);
    if (marquee) {
      setMarquee((m) => (m ? { ...m, curX: pt.x, curY: pt.y } : null));
      return;
    }
    if (dragState && activeCircuit) {
      const dx = pt.x - dragState.startX;
      const dy = pt.y - dragState.startY;
      const moved = dragState.moved || Math.hypot(dx, dy) > 4;
      setDragState({ ...dragState, moved });
      if (moved) {
        setProject((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            circuits: prev.circuits.map((c) =>
              c.id !== activeCircuit.id
                ? c
                : {
                    ...c,
                    nodes: c.nodes.map((n) => {
                      const orig = dragState.origins[n.id];
                      if (!orig) return n;
                      return {
                        ...n,
                        x: Math.max(12, Math.round((orig.x + dx) / 10) * 10),
                        y: Math.max(16, Math.round((orig.y + dy) / 10) * 10),
                      };
                    }),
                  },
            ),
          };
        });
      }
      return;
    }
    if (wiringFrom) {
      setWiringFrom((prev) =>
        prev ? { ...prev, curX: pt.x, curY: pt.y } : null,
      );
    }
  };

  const handleCanvasPointerUp = () => {
    if (panDrag) {
      setPanDrag(null);
      return;
    }
    if (marquee && activeCircuit && project) {
      const x1 = Math.min(marquee.startX, marquee.curX);
      const x2 = Math.max(marquee.startX, marquee.curX);
      const y1 = Math.min(marquee.startY, marquee.curY);
      const y2 = Math.max(marquee.startY, marquee.curY);
      if (x2 - x1 > 6 || y2 - y1 > 6) {
        const hit = activeCircuit.nodes
          .filter((n) => {
            const box = computeEdaNodeLayout(n, project);
            return (
              n.x + box.width >= x1 &&
              n.x <= x2 &&
              n.y + box.height >= y1 &&
              n.y <= y2
            );
          })
          .map((n) => n.id);
        setSelectedNodeIds(hit);
      } else {
        setSelectedNodeIds([]);
      }
      setMarquee(null);
      return;
    }
    if (dragState && activeCircuit) {
      const node = activeCircuit.nodes.find(
        (n) => n.id === dragState.primaryId,
      );
      if (!dragState.moved && node) {
        if (
          node.kind === 'INPUT_PIN' &&
          (node.attrs.bitWidth || 1) === 1 &&
          !isEditingSubDef
        ) {
          const cur =
            snapshot?.nodeStates[node.id]?.value ??
            node.attrs.constantValue ??
            0;
          void setInteractiveInput(node.id, cur ? 0 : 1);
        } else if (node.kind === 'CLOCK' && !isEditingSubDef) {
          void stepClock(1);
        }
      }
      if (node?.kind === 'BUTTON' && !isEditingSubDef) {
        void setInteractiveInput(node.id, 0);
      }
      setDragState(null);
    }
    if (wiringFrom) setWiringFrom(null);
  };

  const completeWire = (toNodeId: string, toPort: string) => {
    if (!wiringFrom || !activeCircuit) {
      setWiringFrom(null);
      return;
    }
    if (wiringFrom.nodeId === toNodeId && wiringFrom.portId === toPort) {
      setWiringFrom(null);
      return;
    }
    const wireId = `w_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
    commitProjectChange((p) => {
      const c = p.circuits.find((x) => x.id === activeCircuit.id);
      if (!c) return p;
      const dup = c.wires.some(
        (w) =>
          (w.fromNodeId === wiringFrom.nodeId &&
            w.fromPort === wiringFrom.portId &&
            w.toNodeId === toNodeId &&
            w.toPort === toPort) ||
          (w.fromNodeId === toNodeId &&
            w.fromPort === toPort &&
            w.toNodeId === wiringFrom.nodeId &&
            w.toPort === wiringFrom.portId),
      );
      if (!dup) {
        c.wires.push({
          id: wireId,
          fromNodeId: wiringFrom.nodeId,
          fromPort: wiringFrom.portId,
          toNodeId,
          toPort,
        });
      }
      return p;
    });
    setWiringFrom(null);
  };

  const selectedNode = useMemo(
    () => activeCircuit?.nodes.find((n) => n.id === selectedNodeId) ?? null,
    [activeCircuit, selectedNodeId],
  );
  const selectedSet = useMemo(
    () => new Set(selectedNodeIds),
    [selectedNodeIds],
  );

  const oscNodeSet = useMemo(
    () => new Set(snapshot?.oscillatingNodes ?? []),
    [snapshot?.oscillatingNodes],
  );
  const oscWireSet = useMemo(
    () => new Set(snapshot?.oscillatingWires ?? []),
    [snapshot?.oscillatingWires],
  );

  const chronoChannels = useMemo<BusChronoChannel[]>(() => {
    if (!activeCircuit) return [];
    const order = (k: EdaComponentKind) =>
      k === 'CLOCK'
        ? 0
        : k === 'INPUT_PIN' || k === 'DIP_SWITCH' || k === 'BUTTON'
          ? 1
          : k === 'REGISTER' || k === 'COUNTER'
            ? 2
            : 3;
    return activeCircuit.nodes
      .filter((n) =>
        [
          'CLOCK',
          'INPUT_PIN',
          'DIP_SWITCH',
          'BUTTON',
          'REGISTER',
          'COUNTER',
          'OUTPUT_PIN',
          'PROBE',
        ].includes(n.kind),
      )
      .sort((a, b) => order(a.kind) - order(b.kind))
      .map((n) => ({
        id: n.id,
        label: n.label,
        width:
          n.kind === 'CLOCK' || n.kind === 'BUTTON' ? 1 : n.attrs.bitWidth || 1,
        kind:
          n.kind === 'CLOCK'
            ? 'clk'
            : n.kind === 'REGISTER' || n.kind === 'COUNTER'
              ? 'reg'
              : n.kind === 'OUTPUT_PIN' || n.kind === 'PROBE'
                ? 'out'
                : 'in',
      }));
  }, [activeCircuit]);

  const liveProbes = useMemo(() => {
    if (!activeCircuit || !snapshot) return [];
    return activeCircuit.nodes
      .filter((n) =>
        ['OUTPUT_PIN', 'PROBE', 'REGISTER', 'COUNTER', 'HEX_DISPLAY'].includes(
          n.kind,
        ),
      )
      .map((n) => {
        const val =
          n.kind === 'REGISTER' || n.kind === 'COUNTER'
            ? snapshot.nodeStates[n.id]
            : snapshot.portValues[`${n.id}:in`];
        return { node: n, val };
      });
  }, [activeCircuit, snapshot]);

  const presetOptions = useMemo(() => {
    const base = presets.map((p) => ({ id: p.id, label: p.name }));
    if (project && !presets.some((p) => p.id === project.id)) {
      return [{ id: project.id, label: project.name }, ...base];
    }
    return base;
  }, [presets, project]);

  if (!project || !activeCircuit) {
    return (
      <div className="cs-mode-shell" style={{ padding: 20 }}>
        <p className="cs-muted">
          {errorMsg ?? '正在连接 Rust 原生 64 位四态 EDA 仿真引擎…'}
        </p>
      </div>
    );
  }

  return (
    <div className="cs-mode-shell">
      <input
        ref={importInputRef}
        type="file"
        accept=".circ,.xml,.json"
        style={{ display: 'none' }}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleImportFile(f);
          e.target.value = '';
        }}
      />

      {/* Unified 36px EDA Command Bar */}
      <div className="cs-cmdbar">
        <div className="cs-cmdbar-left">
          <div className="cs-segmented">
            <button type="button" className="is-on">
              Rust EDA 工程台
            </button>
            <button type="button" onClick={() => onSwitchMode('pcb')}>
              经典 PCB
            </button>
            <button type="button" onClick={() => onSwitchMode('hdl')}>
              HDL 验真台
            </button>
          </div>

          <LabDivider />

          <LabPresetSelect
            label="工程"
            value={project.id}
            options={presetOptions}
            onChange={(id) => {
              const found = presets.find((p) => p.id === id);
              if (found) loadWholeProject(found, false);
            }}
          />

          <LabDivider />

          <LabToolGroup title="时钟同步控制">
            <button type="button" onClick={() => void stepClock(1)}>
              CLK ↑ ({snapshot?.tickCount ?? 0})
            </button>
            <button
              type="button"
              onClick={() => void stepClock(2)}
              title="完整上升+下降沿周期"
            >
              周期 ×1
            </button>
            <button
              type="button"
              className={autoClock ? 'is-on' : ''}
              onClick={() => setAutoClock((v) => !v)}
            >
              {autoClock ? '暂停' : '自动'}
            </button>
            <button
              type="button"
              title="复位所有寄存器 / 计数器 / RAM 初值"
              onClick={() => {
                setAutoClock(false);
                void syncToRust(
                  project,
                  editingCircuitId ? [] : drillPath,
                  true,
                  true,
                );
              }}
            >
              复位
            </button>
          </LabToolGroup>
        </div>

        <div className="cs-cmdbar-right">
          <LabToolGroup title="撤销 / 重做 (Ctrl+Z / Ctrl+Y)">
            <button
              type="button"
              disabled={undoStack.length === 0}
              onClick={handleUndo}
            >
              撤销
            </button>
            <button
              type="button"
              disabled={redoStack.length === 0}
              onClick={handleRedo}
            >
              重做
            </button>
          </LabToolGroup>

          <LabToolGroup title="画布与辅助工具">
            <button
              type="button"
              className={routingMode === 'manhattan' ? 'is-on' : ''}
              onClick={() =>
                setRoutingMode((m) =>
                  m === 'manhattan' ? 'bezier' : 'manhattan',
                )
              }
              title="切换直角/曲线走线"
            >
              {routingMode === 'manhattan' ? '直角' : '曲线'}
            </button>
            <button
              type="button"
              className={showChrono ? 'is-on' : ''}
              onClick={() => setShowChrono((v) => !v)}
              title="显示/隐藏多比特总线示波器"
            >
              示波器
            </button>
            <button
              type="button"
              onClick={() => void openExportDialog('verilog')}
              title="导出标准 Verilog (.v) / Nand2Tetris (.hdl) / JSON"
            >
              导出
            </button>
            <button
              type="button"
              onClick={() => importInputRef.current?.click()}
              title="导入 Logisim .circ 或 Seamind .json 工程"
            >
              导入
            </button>
          </LabToolGroup>

          <LabToolGroup title="画布缩放 (或 Ctrl+滚轮，空格平移)">
            <button
              type="button"
              disabled={zoom <= 0.7}
              onClick={() =>
                setZoom((z) =>
                  Math.max(0.7, Math.round((z - 0.15) * 100) / 100),
                )
              }
            >
              −
            </button>
            <button
              type="button"
              onClick={() => {
                setZoom(1);
                setPan({ x: 0, y: 0 });
              }}
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              disabled={zoom >= 1.3}
              onClick={() =>
                setZoom((z) =>
                  Math.min(1.3, Math.round((z + 0.15) * 100) / 100),
                )
              }
            >
              +
            </button>
          </LabToolGroup>

          <button
            type="button"
            className="cs-primary-btn"
            onClick={() => setShowKMapModal(true)}
            title="打开真值表 ↔ 卡诺图 ↔ Q-M 化简 ↔ 自动综合工作台"
          >
            卡诺图综合
          </button>
        </div>
      </div>

      {/* Subcircuit Drill-Down Breadcrumb Strip */}
      {(isViewingSubInstance || isEditingSubDef) && (
        <div className="cs-eda-breadcrumb">
          <span className="cs-eda-crumb-tag">
            {isEditingSubDef ? '子电路定义编辑' : '层次下钻实时视窗'}
          </span>
          {isEditingSubDef ? (
            <>
              <button
                type="button"
                className="cs-eda-crumb-btn"
                onClick={() => {
                  setEditingCircuitId(null);
                  setSelectedNodeIds([]);
                  void edaGetSnapshot(sessionIdRef.current, drillPath).then(
                    setSnapshot,
                  );
                }}
              >
                {project.circuits.find((c) => c.id === project.mainCircuitId)
                  ?.name ?? 'Main'}
              </button>
              <span className="cs-eda-crumb-sep">›</span>
              <span className="cs-eda-crumb-cur">
                {activeCircuit.name}（模板定义）
              </span>
            </>
          ) : (
            (snapshot?.breadcrumb ?? []).map((b, idx, arr) => (
              <span key={`${b.circuitId}-${idx}`} className="cs-eda-crumb-seg">
                {idx > 0 && <span className="cs-eda-crumb-sep">›</span>}
                {idx < arr.length - 1 ? (
                  <button
                    type="button"
                    className="cs-eda-crumb-btn"
                    onClick={() => void navigateBreadcrumb(idx)}
                  >
                    {b.instanceLabel
                      ? `${b.instanceLabel} (${b.circuitName})`
                      : b.circuitName}
                  </button>
                ) : (
                  <span className="cs-eda-crumb-cur">
                    {b.instanceLabel
                      ? `${b.instanceLabel} (${b.circuitName})`
                      : b.circuitName}
                  </span>
                )}
              </span>
            ))
          )}
          <button
            type="button"
            className="cs-mini-btn"
            style={{ marginLeft: 'auto' }}
            onClick={() =>
              isEditingSubDef
                ? setEditingCircuitId(null)
                : void navigateBreadcrumb(Math.max(0, drillPath.length - 1))
            }
          >
            ← 返回上层
          </button>
        </div>
      )}

      {/* Docked 3-Column EDA Stage */}
      <div
        className={`cs-lab-layout is-structured-logic${paletteOpen ? '' : ' is-palette-collapsed'}`}
      >
        {/* Left Collapsible Tree Sidebar */}
        {paletteOpen ? (
          <aside className="cs-side-palette is-docked is-tree-sidebar">
            <LabPaneHeader
              title="EDA 工程与器件"
              meta="41 种"
              actions={
                <button
                  type="button"
                  className="cs-sidebar-icon-btn"
                  title="收起器件侧栏"
                  onClick={() => setPaletteOpen(false)}
                >
                  <svg
                    width="13"
                    height="13"
                    viewBox="0 0 16 16"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M10 3.5L5.5 8L10 12.5" />
                  </svg>
                </button>
              }
            />

            <div className="cs-tree-search-wrap">
              <svg
                width="12"
                height="12"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <circle cx="7" cy="7" r="4.6" />
                <path d="M10.8 10.8L14 14" />
              </svg>
              <input
                type="text"
                className="cs-tree-search"
                placeholder="搜索 41 种器件 / RAM / 隧道…"
                value={paletteQuery}
                onChange={(e) => setPaletteQuery(e.target.value)}
              />
              {paletteQuery && (
                <button
                  type="button"
                  className="cs-tree-clear"
                  onClick={() => setPaletteQuery('')}
                >
                  ×
                </button>
              )}
            </div>

            <div className="cs-tree-scroll">
              {/* Project Circuits / Subcircuits Tree */}
              <div className="cs-tree-group">
                <button
                  type="button"
                  className="cs-tree-folder"
                  onClick={() =>
                    setOpenGroups((p) => ({
                      ...p,
                      circuits: !(p.circuits ?? true),
                    }))
                  }
                >
                  <span className="cs-tree-chevron">
                    {(openGroups.circuits ?? true) ? '▾' : '▸'}
                  </span>
                  <span className="cs-tree-folder-lbl">工程电路与子电路</span>
                  <span className="cs-tree-count cs-mono">
                    {project.circuits.length}
                  </span>
                </button>

                {(openGroups.circuits ?? true) && (
                  <div className="cs-tree-children">
                    {project.circuits.map((c) => {
                      const isMain = c.id === project.mainCircuitId;
                      const isCur = c.id === activeCircuit.id;
                      return (
                        <div
                          key={c.id}
                          className={`cs-tree-preset-row${isCur ? ' is-active' : ''}`}
                          onClick={() => {
                            if (isMain) {
                              setEditingCircuitId(null);
                              setDrillPath([]);
                              void edaGetSnapshot(
                                sessionIdRef.current,
                                [],
                              ).then(setSnapshot);
                            } else {
                              setDrillPath([]);
                              setEditingCircuitId(c.id);
                            }
                            setSelectedNodeIds([]);
                          }}
                        >
                          <span className="cs-tree-dot" />
                          <span className="cs-tree-item-name">
                            {c.name}
                            {isMain ? ' (主)' : ''}
                          </span>
                          {!isMain && activeCircuit.id !== c.id && (
                            <button
                              type="button"
                              className="cs-tree-add-btn"
                              style={{ opacity: 0.85 }}
                              title={`将 ${c.name} 作为子电路芯片放置到当前画布`}
                              onClick={(e) => {
                                e.stopPropagation();
                                addComponent('SUBCIRCUIT', undefined, c.id);
                              }}
                            >
                              +
                            </button>
                          )}
                        </div>
                      );
                    })}
                    <button
                      type="button"
                      className="cs-tree-preset-row cs-eda-new-sub"
                      onClick={createNewSubcircuit}
                    >
                      <span>＋ 新建可复用子电路…</span>
                    </button>
                  </div>
                )}
              </div>

              {EDA_PALETTE_GROUPS.map((grp) => {
                const q = paletteQuery.trim().toLowerCase();
                const items = q
                  ? grp.items.filter(
                      (it) =>
                        it.name.toLowerCase().includes(q) ||
                        it.code.toLowerCase().includes(q) ||
                        it.hint.toLowerCase().includes(q),
                    )
                  : grp.items;
                if (q && items.length === 0) return null;
                const isOpen = q ? true : (openGroups[grp.id] ?? false);
                return (
                  <div key={grp.id} className="cs-tree-group">
                    <button
                      type="button"
                      className="cs-tree-folder"
                      onClick={() =>
                        setOpenGroups((p) => ({ ...p, [grp.id]: !isOpen }))
                      }
                    >
                      <span className="cs-tree-chevron">
                        {isOpen ? '▾' : '▸'}
                      </span>
                      <span className="cs-tree-folder-lbl">{grp.label}</span>
                      <span className="cs-tree-count cs-mono">
                        {items.length}
                      </span>
                    </button>

                    {isOpen && (
                      <div className="cs-tree-children">
                        {items.map((item) => (
                          <div
                            key={item.kind}
                            className="cs-tree-item"
                            draggable
                            title={`${item.name} (${item.code}) — ${item.hint}`}
                            onDragStart={(e) => {
                              e.dataTransfer.setData(
                                'application/x-cs408-eda-kind',
                                item.kind,
                              );
                              e.dataTransfer.effectAllowed = 'copy';
                            }}
                            onClick={() => addComponent(item.kind)}
                          >
                            <span className="cs-tree-grip" aria-hidden="true">
                              ⋮⋮
                            </span>
                            <EdaMiniGlyph kind={item.kind} />
                            <span className="cs-tree-item-name">
                              {item.name}
                            </span>
                            <span className="cs-tree-item-code cs-mono">
                              {item.code}
                            </span>
                            <button
                              type="button"
                              className="cs-tree-add-btn"
                              onClick={(e) => {
                                e.stopPropagation();
                                addComponent(item.kind);
                              }}
                            >
                              +
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="cs-palette-footer">
              框选多选 · Ctrl+C/V 复制 · R 旋转 · 空格平移 ·{' '}
              <span className="cs-eda-leg is-unknown">X</span>{' '}
              <span className="cs-eda-leg is-error">E</span>
            </div>
          </aside>
        ) : (
          <div className="cs-sidebar-rail">
            <button
              type="button"
              className="cs-sidebar-icon-btn"
              title="展开 EDA 器件库"
              onClick={() => setPaletteOpen(true)}
            >
              <svg
                width="13"
                height="13"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M6 3.5L10.5 8L6 12.5" />
              </svg>
            </button>
            <span className="cs-sidebar-rail-label">器件库</span>
          </div>
        )}

        {/* Center 4-State Blueprint Canvas + Docked Multi-Bit Bus Chronogram */}
        <section className="cs-main-stage">
          <div className="cs-canvas-viewport">
            {/* Floating Schematic Titleplate (Pinned inside Viewport) */}
            <div
              className="cs-canvas-titleplate"
              title={`${activeCircuit.name} — ${activeCircuit.description}`}
            >
              <strong>{activeCircuit.name}</strong>
              <span>{activeCircuit.description}</span>
              <span className="cs-eda-engine-pill cs-mono">
                Rust · {snapshot?.eventCount ?? 0} ev
              </span>
              {selectedNodeIds.length > 1 && (
                <span className="cs-badge">
                  已选 {selectedNodeIds.length} 个器件
                </span>
              )}
              {errorMsg && <span className="cs-badge is-warn">{errorMsg}</span>}
              {snapshot?.oscillating && (
                <span className="cs-badge is-danger">
                  震荡环路：{snapshot.oscillatingNodes.join(', ')}
                </span>
              )}
              {(snapshot?.widthMismatches.length ?? 0) > 0 && (
                <span className="cs-badge is-warn">
                  {snapshot?.widthMismatches[0].message}
                </span>
              )}
            </div>

            <div
              className="cs-circuit-wrap is-blueprint"
              style={{ cursor: spacePressed || panDrag ? 'grab' : undefined }}
              onWheel={(e) => {
                if (e.ctrlKey || e.metaKey) {
                  e.preventDefault();
                  setZoom((z) =>
                    Math.max(
                      0.7,
                      Math.min(
                        1.3,
                        Math.round((z + (e.deltaY < 0 ? 0.1 : -0.1)) * 100) /
                          100,
                      ),
                    ),
                  );
                }
              }}
              onDragOver={(e) => {
                if (
                  e.dataTransfer.types.includes('application/x-cs408-eda-kind')
                ) {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'copy';
                }
              }}
              onDrop={(e) => {
                const kind = e.dataTransfer.getData(
                  'application/x-cs408-eda-kind',
                ) as EdaComponentKind;
                if (!kind || !(kind in EDA_KIND_META)) return;
                e.preventDefault();
                const pt = clientToSvg(e.clientX, e.clientY);
                addComponent(kind, {
                  x: pt.x - 30,
                  y: Math.max(20, pt.y - 18),
                });
              }}
            >
              <svg
                ref={svgRef}
                className="cs-circuit-svg"
                style={{
                  width: `max(100%, ${edaCanvasBounds.width}px)`,
                  height: `max(100%, ${edaCanvasBounds.height}px)`,
                }}
                onPointerMove={handleCanvasPointerMove}
                onPointerUp={handleCanvasPointerUp}
                onPointerDown={(e) => {
                  if (spacePressed || e.button === 1) {
                    e.preventDefault();
                    setPanDrag({
                      startClientX: e.clientX,
                      startClientY: e.clientY,
                      origPanX: pan.x,
                      origPanY: pan.y,
                    });
                    return;
                  }
                  if (e.target === svgRef.current) {
                    const pt = clientToSvg(e.clientX, e.clientY);
                    setMarquee({
                      startX: pt.x,
                      startY: pt.y,
                      curX: pt.x,
                      curY: pt.y,
                    });
                  }
                }}
              >
                <g
                  transform={`translate(${pan.x}, ${EDA_TOP_OFFSET + pan.y}) scale(${zoom})`}
                >
                  {/* 4-State Multi-Bit Wires */}
                  {activeCircuit.wires.map((wire, wIdx) => {
                    const fn = activeCircuit.nodes.find(
                      (n) => n.id === wire.fromNodeId,
                    );
                    const tn = activeCircuit.nodes.find(
                      (n) => n.id === wire.toNodeId,
                    );
                    if (!fn || !tn) return null;
                    const a = getEdaPortAnchor(fn, wire.fromPort, project);
                    const b = getEdaPortAnchor(tn, wire.toPort, project);
                    const wv = isEditingSubDef
                      ? undefined
                      : snapshot?.wireValues[wire.id];
                    const cls = stateClass(wv?.state);
                    const isBus = (wv?.width ?? 1) > 1;
                    const isOsc = oscWireSet.has(wire.id);
                    const laneShift = ((wIdx % 5) - 2) * 7;
                    const routed =
                      routingMode === 'manhattan'
                        ? wireManhattan(a.x, a.y, b.x, b.y, laneShift)
                        : {
                            path: wireBezier(a.x, a.y, b.x, b.y),
                            midX: (a.x + b.x) / 2,
                            midY: (a.y + b.y) / 2,
                          };

                    return (
                      <g
                        key={wire.id}
                        className="cs-wire-group"
                        onClick={(e) => {
                          e.stopPropagation();
                          commitProjectChange((p) => {
                            const c = p.circuits.find(
                              (x) => x.id === activeCircuit.id,
                            );
                            if (c)
                              c.wires = c.wires.filter((w) => w.id !== wire.id);
                            return p;
                          });
                        }}
                      >
                        <path d={routed.path} className="cs-wire-hit" />
                        <path
                          d={routed.path}
                          className={`cs-eda-wire ${cls}${isBus ? ' is-wide' : ''}${isOsc ? ' is-osc' : ''}`}
                        />
                        {isBus && wv && (
                          <g
                            transform={`translate(${routed.midX}, ${routed.midY})`}
                            className="cs-eda-bus-badge"
                          >
                            <rect
                              x={-20}
                              y={-8}
                              width={40}
                              height={16}
                              rx={3}
                              className={cls}
                            />
                            <text x={0} y={3.5} textAnchor="middle">
                              {formatCompactVal(wv)}
                            </text>
                          </g>
                        )}
                      </g>
                    );
                  })}

                  {wiringFrom && (
                    <path
                      d={
                        routingMode === 'manhattan'
                          ? wireManhattan(
                              wiringFrom.x,
                              wiringFrom.y,
                              wiringFrom.curX,
                              wiringFrom.curY,
                            ).path
                          : wireBezier(
                              wiringFrom.x,
                              wiringFrom.y,
                              wiringFrom.curX,
                              wiringFrom.curY,
                            )
                      }
                      className="cs-wire-preview"
                    />
                  )}

                  {/* Marquee Box Multi-Selection Rectangle */}
                  {marquee && (
                    <rect
                      x={Math.min(marquee.startX, marquee.curX)}
                      y={Math.min(marquee.startY, marquee.curY)}
                      width={Math.abs(marquee.curX - marquee.startX)}
                      height={Math.abs(marquee.curY - marquee.startY)}
                      className="cs-eda-marquee"
                    />
                  )}

                  {/* Component Nodes */}
                  {activeCircuit.nodes.map((node) => {
                    const layout = computeEdaNodeLayout(node, project);
                    const isSelected = selectedSet.has(node.id);
                    const isOsc = oscNodeSet.has(node.id);
                    const showPinLabels = ![
                      'INPUT_PIN',
                      'OUTPUT_PIN',
                      'CONSTANT',
                      'CLOCK',
                      'BUTTON',
                      'DIP_SWITCH',
                      'PROBE',
                      'TUNNEL',
                      'PULL_RESISTOR',
                      'SPLITTER',
                      'TRI_STATE_BUFFER',
                      'HEX_DISPLAY',
                      'SEVEN_SEG',
                      'AND',
                      'OR',
                      'NAND',
                      'NOR',
                      'XOR',
                      'XNOR',
                      'NOT',
                      'BUFFER',
                    ].includes(node.kind);

                    return (
                      <g
                        key={node.id}
                        transform={`translate(${node.x}, ${node.y})`}
                        className={`cs-gate-node${isSelected ? ' is-selected' : ''}${isOsc ? ' is-osc' : ''}`}
                        onPointerDown={(e) => {
                          if (spacePressed) return;
                          e.stopPropagation();
                          let nextSel: string[];
                          if (e.shiftKey) {
                            nextSel = selectedSet.has(node.id)
                              ? selectedNodeIds.filter((id) => id !== node.id)
                              : [...selectedNodeIds, node.id];
                          } else if (selectedSet.has(node.id)) {
                            nextSel = selectedNodeIds;
                          } else {
                            nextSel = [node.id];
                          }
                          setSelectedNodeIds(nextSel);

                          if (node.kind === 'BUTTON' && !isEditingSubDef) {
                            void setInteractiveInput(node.id, 1);
                          }
                          const pt = clientToSvg(e.clientX, e.clientY);
                          const origins: Record<
                            string,
                            { x: number; y: number }
                          > = {};
                          for (const sid of nextSel) {
                            const target = activeCircuit.nodes.find(
                              (x) => x.id === sid,
                            );
                            if (target)
                              origins[sid] = { x: target.x, y: target.y };
                          }
                          setDragState({
                            primaryId: node.id,
                            startX: pt.x,
                            startY: pt.y,
                            origins,
                            moved: false,
                          });
                        }}
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          if (node.kind === 'SUBCIRCUIT') {
                            void drillIntoSubcircuit(node.id);
                          }
                        }}
                      >
                        <EdaNodeBodySvg
                          node={node}
                          project={project}
                          snapshot={isEditingSubDef ? null : snapshot}
                          layout={layout}
                        />

                        {layout.pins.map((pin) => {
                          const pv = isEditingSubDef
                            ? undefined
                            : snapshot?.portValues[`${node.id}:${pin.id}`];
                          const pCls = stateClass(pv?.state);
                          return (
                            <g
                              key={pin.id}
                              transform={`translate(${pin.rx}, ${pin.ry})`}
                              className="cs-port-group"
                              onPointerDown={(e) => {
                                e.stopPropagation();
                                setWiringFrom({
                                  nodeId: node.id,
                                  portId: pin.id,
                                  x: node.x + pin.rx,
                                  y: node.y + pin.ry,
                                  curX: node.x + pin.rx,
                                  curY: node.y + pin.ry,
                                });
                              }}
                              onPointerUp={(e) => {
                                e.stopPropagation();
                                completeWire(node.id, pin.id);
                              }}
                            >
                              {showPinLabels && (
                                <text
                                  x={pin.side === 'right' ? -7 : 7}
                                  y={3}
                                  textAnchor={
                                    pin.side === 'right' ? 'end' : 'start'
                                  }
                                  className="cs-port-label"
                                >
                                  {pin.label}
                                </text>
                              )}
                              <circle
                                cx={0}
                                cy={0}
                                r={wiringFrom ? 5.8 : pin.width > 1 ? 4.8 : 4}
                                className={`cs-eda-pin ${pCls}${wiringFrom ? ' is-target' : ''}`}
                              >
                                <title>
                                  {pin.label} ({pin.width}-bit{' '}
                                  {pin.dir.toUpperCase()}):{' '}
                                  {formatCompactVal(pv)}
                                </title>
                              </circle>
                            </g>
                          );
                        })}
                      </g>
                    );
                  })}
                </g>
              </svg>
            </div>
          </div>

          {/* Docked Multi-Bit Hexagonal Bus Chronogram Strip */}
          {showChrono && !isEditingSubDef && (
            <BusChronogramStrip
              channels={chronoChannels}
              frames={chronoFrames}
              onSample={() => {
                if (snapshot) appendChronoSample(project, snapshot, false);
              }}
              onReset={() => {
                if (snapshot) appendChronoSample(project, snapshot, true);
              }}
            />
          )}
        </section>

        {/* Right Docked Hardware Inspector */}
        <aside className="cs-inspector is-docked">
          <div className="cs-dock-section">
            <LabPaneHeader
              title={
                selectedNode ? `属性 · ${selectedNode.label}` : '属性检查器'
              }
              meta={
                selectedNode
                  ? EDA_KIND_META[selectedNode.kind].code
                  : '点选器件'
              }
              actions={
                selectedNode && (
                  <button
                    type="button"
                    className="cs-mini-btn"
                    style={{ color: 'var(--ui-danger)' }}
                    onClick={() => {
                      const delSet = new Set(selectedNodeIds);
                      commitProjectChange((p) => {
                        const c = p.circuits.find(
                          (x) => x.id === activeCircuit.id,
                        );
                        if (!c) return p;
                        c.nodes = c.nodes.filter((n) => !delSet.has(n.id));
                        c.wires = c.wires.filter(
                          (w) =>
                            !delSet.has(w.fromNodeId) &&
                            !delSet.has(w.toNodeId),
                        );
                        return p;
                      });
                      setSelectedNodeIds([]);
                    }}
                  >
                    删除
                  </button>
                )
              }
            />
            <div className="cs-dock-body">
              {!selectedNode ? (
                <p className="cs-muted" style={{ margin: 0 }}>
                  单击器件配置位宽
                  (1~64b)、输入数、气泡取反、激励值；拖背景框选多器件并支持
                  Ctrl+C/V、R 旋转；双击子电路可实时下钻。
                </p>
              ) : (
                <div className="cs-eda-attr-grid">
                  <div className="cs-eda-attr-row">
                    <span>标签</span>
                    <input
                      value={selectedNode.label}
                      onChange={(e) =>
                        updateSelectedNode((n) => {
                          n.label = e.target.value;
                        }, false)
                      }
                    />
                  </div>

                  {['INPUT_PIN', 'CONSTANT', 'DIP_SWITCH'].includes(
                    selectedNode.kind,
                  ) &&
                    (() => {
                      const bw = selectedNode.attrs.bitWidth || 1;
                      const curVal =
                        (isEditingSubDef
                          ? selectedNode.attrs.constantValue
                          : snapshot?.nodeStates[selectedNode.id]?.value) ??
                        selectedNode.attrs.constantValue ??
                        0;
                      const maxMask = bw >= 32 ? 0xffffffff : (1 << bw) - 1;
                      return (
                        <>
                          <div className="cs-eda-attr-row">
                            <span>激励值 (Hex)</span>
                            <input
                              className="cs-mono"
                              value={`0x${curVal.toString(16).toUpperCase()}`}
                              onChange={(e) => {
                                const raw = e.target.value.trim();
                                const parsed =
                                  raw.startsWith('0x') || raw.startsWith('0X')
                                    ? parseInt(raw.slice(2) || '0', 16)
                                    : parseInt(raw || '0', 10);
                                if (!Number.isNaN(parsed)) {
                                  const next = (parsed >>> 0) & maxMask;
                                  if (
                                    selectedNode.kind === 'CONSTANT' ||
                                    isEditingSubDef
                                  ) {
                                    updateSelectedNode((n) => {
                                      n.attrs.constantValue = next;
                                    });
                                  } else {
                                    void setInteractiveInput(
                                      selectedNode.id,
                                      next,
                                    );
                                  }
                                }
                              }}
                            />
                          </div>
                          {bw <= 16 && (
                            <div className="cs-eda-bit-strip">
                              {Array.from({ length: bw }, (_, idx) => {
                                const bitIdx = bw - 1 - idx;
                                const isOn = ((curVal >> bitIdx) & 1) === 1;
                                return (
                                  <button
                                    key={bitIdx}
                                    type="button"
                                    className={`cs-eda-bit-cell cs-mono${isOn ? ' is-high' : ''}`}
                                    title={`翻转 bit ${bitIdx}`}
                                    onClick={() => {
                                      const next =
                                        (curVal ^ (1 << bitIdx)) & maxMask;
                                      if (
                                        selectedNode.kind === 'CONSTANT' ||
                                        isEditingSubDef
                                      ) {
                                        updateSelectedNode((n) => {
                                          n.attrs.constantValue = next;
                                        });
                                      } else {
                                        void setInteractiveInput(
                                          selectedNode.id,
                                          next,
                                        );
                                      }
                                    }}
                                  >
                                    {isOn ? '1' : '0'}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </>
                      );
                    })()}

                  {![
                    'CLOCK',
                    'BUTTON',
                    'HALF_ADDER',
                    'FULL_ADDER',
                    'D_FLIP_FLOP',
                    'SR_FLIP_FLOP',
                    'JK_FLIP_FLOP',
                    'T_FLIP_FLOP',
                    'DECODER',
                    'PRIORITY_ENCODER',
                    'HEX_DISPLAY',
                    'SEVEN_SEG',
                    'LED_MATRIX',
                    'SUBCIRCUIT',
                  ].includes(selectedNode.kind) && (
                    <div className="cs-eda-attr-row">
                      <span>总线位宽</span>
                      <select
                        value={selectedNode.attrs.bitWidth}
                        onChange={(e) => {
                          const bw = Number(e.target.value);
                          updateSelectedNode((n) => {
                            n.attrs.bitWidth = bw;
                            if (n.kind === 'SPLITTER') {
                              n.attrs.splitSlices = defaultSplitterSlices(
                                Math.max(2, bw),
                              );
                            }
                          });
                        }}
                      >
                        {WIDTH_OPTIONS.filter((v) =>
                          selectedNode.kind === 'SPLITTER' ? v >= 2 : true,
                        ).map((wOpt) => (
                          <option key={wOpt} value={wOpt}>
                            {wOpt} bit
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {['AND', 'OR', 'NAND', 'NOR', 'XOR', 'XNOR'].includes(
                    selectedNode.kind,
                  ) && (
                    <>
                      <div className="cs-eda-attr-row">
                        <span>输入引脚数</span>
                        <select
                          value={selectedNode.attrs.numInputs}
                          onChange={(e) => {
                            const ni = Number(e.target.value);
                            updateSelectedNode((n) => {
                              n.attrs.numInputs = ni;
                            });
                          }}
                        >
                          {[2, 3, 4].map((v) => (
                            <option key={v} value={v}>
                              {v} 输入
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="cs-eda-attr-row">
                        <span>引脚取反泡</span>
                        <div className="cs-inline-actions">
                          {['A', 'B', 'C', 'D']
                            .slice(0, selectedNode.attrs.numInputs)
                            .map((lbl, idx) => {
                              const neg = Boolean(
                                selectedNode.attrs.negateInputs[idx],
                              );
                              return (
                                <button
                                  key={lbl}
                                  type="button"
                                  className={`cs-mini-btn${neg ? ' is-on' : ''}`}
                                  onClick={() =>
                                    updateSelectedNode((n) => {
                                      const arr = [...n.attrs.negateInputs];
                                      while (arr.length <= idx) arr.push(false);
                                      arr[idx] = !arr[idx];
                                      n.attrs.negateInputs = arr;
                                    })
                                  }
                                >
                                  {neg ? `${lbl}̅` : lbl}
                                </button>
                              );
                            })}
                        </div>
                      </div>
                    </>
                  )}

                  {selectedNode.kind === 'TUNNEL' && (
                    <>
                      <div className="cs-eda-attr-row">
                        <span>隧道名称</span>
                        <input
                          className="cs-mono"
                          value={selectedNode.attrs.tunnelName}
                          onChange={(e) =>
                            updateSelectedNode((n) => {
                              n.attrs.tunnelName = e.target.value;
                              n.label = e.target.value;
                            }, false)
                          }
                        />
                      </div>
                      <div className="cs-eda-attr-row">
                        <span>引脚朝向</span>
                        <select
                          value={selectedNode.attrs.facing}
                          onChange={(e) =>
                            updateSelectedNode((n) => {
                              n.attrs.facing = e.target
                                .value as ComponentAttrs['facing'];
                            })
                          }
                        >
                          <option value="E">朝右 (引脚在右)</option>
                          <option value="W">朝左 (引脚在左)</option>
                        </select>
                      </div>
                    </>
                  )}

                  {selectedNode.kind === 'SPLITTER' && (
                    <div className="cs-eda-attr-row">
                      <span>拆分方向</span>
                      <select
                        value={selectedNode.attrs.facing}
                        onChange={(e) =>
                          updateSelectedNode((n) => {
                            n.attrs.facing = e.target
                              .value as ComponentAttrs['facing'];
                          })
                        }
                      >
                        <option value="E">左总右分 (拆分)</option>
                        <option value="W">左分右总 (合束)</option>
                      </select>
                    </div>
                  )}

                  {selectedNode.kind === 'PULL_RESISTOR' && (
                    <div className="cs-eda-attr-row">
                      <span>电阻模式</span>
                      <select
                        value={selectedNode.attrs.pullValue}
                        onChange={(e) =>
                          updateSelectedNode((n) => {
                            n.attrs.pullValue = Number(e.target.value);
                          })
                        }
                      >
                        <option value={0}>下拉至 0</option>
                        <option value={1}>上拉至 1</option>
                      </select>
                    </div>
                  )}

                  {['MUX', 'DEMUX', 'DECODER', 'PRIORITY_ENCODER'].includes(
                    selectedNode.kind,
                  ) && (
                    <div className="cs-eda-attr-row">
                      <span>选择位宽</span>
                      <select
                        value={selectedNode.attrs.selectBits}
                        onChange={(e) =>
                          updateSelectedNode((n) => {
                            n.attrs.selectBits = Number(e.target.value);
                          })
                        }
                      >
                        <option value={1}>1 bit (2 路)</option>
                        <option value={2}>2 bit (4 路)</option>
                        <option value={3}>3 bit (8 路)</option>
                      </select>
                    </div>
                  )}

                  {['RAM', 'ROM'].includes(selectedNode.kind) && (
                    <div className="cs-eda-attr-row">
                      <span>地址位宽</span>
                      <select
                        value={selectedNode.attrs.addrBits}
                        onChange={(e) =>
                          updateSelectedNode((n) => {
                            n.attrs.addrBits = Number(e.target.value);
                          })
                        }
                      >
                        {[2, 3, 4, 5, 6].map((ab) => (
                          <option key={ab} value={ab}>
                            {ab} bit ({1 << ab} 字)
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {[
                    'D_FLIP_FLOP',
                    'SR_FLIP_FLOP',
                    'JK_FLIP_FLOP',
                    'T_FLIP_FLOP',
                    'REGISTER',
                    'COUNTER',
                    'RAM',
                    'LED_MATRIX',
                  ].includes(selectedNode.kind) && (
                    <div className="cs-eda-attr-row">
                      <span>触发边沿</span>
                      <select
                        value={selectedNode.attrs.trigger}
                        onChange={(e) =>
                          updateSelectedNode((n) => {
                            n.attrs.trigger = e.target
                              .value as ComponentAttrs['trigger'];
                          })
                        }
                      >
                        <option value="rising">上升沿 ↑</option>
                        <option value="falling">下降沿 ↓</option>
                      </select>
                    </div>
                  )}

                  {selectedNode.kind === 'SHIFTER' && (
                    <div className="cs-eda-attr-row">
                      <span>移位模式</span>
                      <select
                        value={selectedNode.attrs.shiftMode}
                        onChange={(e) =>
                          updateSelectedNode((n) => {
                            n.attrs.shiftMode = e.target
                              .value as ComponentAttrs['shiftMode'];
                          })
                        }
                      >
                        <option value="lsl">逻辑左移 (LSL)</option>
                        <option value="lsr">逻辑右移 (LSR)</option>
                        <option value="asr">算术右移 (ASR)</option>
                      </select>
                    </div>
                  )}

                  {selectedNode.kind === 'COMPARATOR' && (
                    <div className="cs-eda-attr-row">
                      <span>数值编码</span>
                      <select
                        value={
                          selectedNode.attrs.signed ? 'signed' : 'unsigned'
                        }
                        onChange={(e) =>
                          updateSelectedNode((n) => {
                            n.attrs.signed = e.target.value === 'signed';
                          })
                        }
                      >
                        <option value="unsigned">无符号整数</option>
                        <option value="signed">补码有符号</option>
                      </select>
                    </div>
                  )}

                  {selectedNode.kind === 'SUBCIRCUIT' && (
                    <div className="cs-inline-actions" style={{ marginTop: 4 }}>
                      <button
                        type="button"
                        className="cs-primary-btn"
                        style={{ flex: 1 }}
                        onClick={() =>
                          void drillIntoSubcircuit(selectedNode.id)
                        }
                      >
                        下钻查看此实例内部 →
                      </button>
                      <button
                        type="button"
                        className="cs-pill-btn"
                        onClick={() => {
                          setDrillPath([]);
                          setEditingCircuitId(selectedNode.attrs.subcircuitId);
                          setSelectedNodeIds([]);
                        }}
                      >
                        编辑定义
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Inline RAM / ROM Hex Memory Editor */}
          {!isEditingSubDef && (snapshot?.memories.length ?? 0) > 0 && (
            <div className="cs-dock-section">
              <LabPaneHeader title="存储器 Hex 视窗" meta="单击单元编辑" />
              <div className="cs-dock-body cs-eda-mem-list">
                {snapshot!.memories.map((mem) => {
                  const hexPad = Math.max(2, Math.ceil(mem.dataBits / 4));
                  return (
                    <div key={mem.nodeId} className="cs-eda-mem-block">
                      <div className="cs-line-between">
                        <strong className="cs-mono" style={{ fontSize: 11 }}>
                          {mem.label} ({1 << mem.addrBits}×{mem.dataBits}b)
                        </strong>
                        <span className="cs-muted cs-mono">
                          {mem.activeAddr !== null
                            ? `ADDR 0x${mem.activeAddr.toString(16).toUpperCase()}`
                            : 'IDLE'}
                        </span>
                      </div>
                      <div className="cs-eda-hex-grid">
                        {mem.words.slice(0, 32).map((word, addr) => {
                          const isEditing =
                            editingCell?.nodeId === mem.nodeId &&
                            editingCell.addr === addr;
                          const isActive = mem.activeAddr === addr;
                          return (
                            <div
                              key={addr}
                              className={`cs-eda-hex-cell cs-mono${isActive ? ' is-active' : ''}`}
                              onClick={() =>
                                setEditingCell({
                                  nodeId: mem.nodeId,
                                  addr,
                                  draft: word
                                    .toString(16)
                                    .toUpperCase()
                                    .padStart(hexPad, '0'),
                                })
                              }
                            >
                              <span className="cs-eda-hex-addr">
                                {addr
                                  .toString(16)
                                  .toUpperCase()
                                  .padStart(2, '0')}
                              </span>
                              {isEditing ? (
                                <input
                                  autoFocus
                                  className="cs-eda-hex-input cs-mono"
                                  value={editingCell.draft}
                                  onChange={(e) =>
                                    setEditingCell({
                                      ...editingCell,
                                      draft: e.target.value,
                                    })
                                  }
                                  onBlur={() => {
                                    const parsed = parseInt(
                                      editingCell.draft || '0',
                                      16,
                                    );
                                    if (!Number.isNaN(parsed)) {
                                      void edaEditMemory(
                                        sessionIdRef.current,
                                        drillPath,
                                        mem.nodeId,
                                        addr,
                                        parsed,
                                      ).then((snap) => {
                                        setSnapshot(snap);
                                        appendChronoSample(
                                          project,
                                          snap,
                                          false,
                                        );
                                      });
                                    }
                                    setEditingCell(null);
                                  }}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter')
                                      (e.target as HTMLInputElement).blur();
                                    if (e.key === 'Escape')
                                      setEditingCell(null);
                                  }}
                                />
                              ) : (
                                <span className="cs-eda-hex-val">
                                  {word
                                    .toString(16)
                                    .toUpperCase()
                                    .padStart(hexPad, '0')}
                                </span>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Live 4-State Probes & Diagnostics */}
          <div className="cs-dock-section is-grow">
            <LabPaneHeader
              title="总线探针与诊断"
              meta={`${activeCircuit.nodes.length} 器件 / ${activeCircuit.wires.length} 线`}
            />
            <div className="cs-dock-body cs-eda-probe-scroll">
              {(snapshot?.widthMismatches ?? []).map((wm, idx) => (
                <div key={idx} className="cs-eda-diag is-warn">
                  位宽冲突：{wm.message}
                </div>
              ))}
              {snapshot?.oscillating && (
                <div className="cs-eda-diag is-error">
                  震荡定位：节点 [{snapshot.oscillatingNodes.join(', ')}]
                  无法收敛，请检查组合环路。
                </div>
              )}

              {liveProbes.length === 0 ? (
                <p className="cs-muted" style={{ margin: 0 }}>
                  放置输出引脚、总线探针、寄存器或计数器后可实时观测四态 Hex /
                  Bin 读数。
                </p>
              ) : (
                <table className="cs-truth-table">
                  <thead>
                    <tr>
                      <th>节点</th>
                      <th>状态</th>
                      <th>HEX</th>
                      <th>BIN</th>
                    </tr>
                  </thead>
                  <tbody>
                    {liveProbes.map(({ node, val }) => (
                      <tr
                        key={node.id}
                        className={selectedSet.has(node.id) ? 'is-current' : ''}
                        onClick={() => setSelectedNodeIds([node.id])}
                      >
                        <td className="cs-mono">{node.label}</td>
                        <td>
                          <span
                            className={`cs-eda-state-dot ${stateClass(val?.state)}`}
                          />
                        </td>
                        <td className="cs-mono">{formatCompactVal(val)}</td>
                        <td
                          className="cs-mono"
                          style={{
                            maxWidth: 88,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                          }}
                        >
                          {val?.bin ?? 'X'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </aside>
      </div>

      {/* Interactive K-Map / Q-M / Spine Auto-Synthesis Modal */}
      {showKMapModal && (
        <CombinationalAnalyzerModal
          sessionId={sessionIdRef.current}
          drillPath={editingCircuitId ? [] : drillPath}
          onClose={() => setShowKMapModal(false)}
          onSynthesized={(synthProj) => loadWholeProject(synthProj, true)}
        />
      )}

      {/* Multi-Format Export Preview Modal (Verilog .v / Nand2Tetris .hdl / JSON) */}
      {exportModal && (
        <div
          className="cs-eda-modal-backdrop"
          onClick={() => setExportModal(null)}
        >
          <div
            className="cs-eda-export-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="cs-eda-modal-head">
              <strong>导出工程硬件描述与网表</strong>
              <div className="cs-inline-actions">
                <LabToolGroup>
                  {(['verilog', 'hdl', 'json'] as const).map((fmt) => (
                    <button
                      key={fmt}
                      type="button"
                      className={exportModal.format === fmt ? 'is-on' : ''}
                      onClick={() => void openExportDialog(fmt)}
                    >
                      {fmt === 'verilog'
                        ? 'Verilog (.v)'
                        : fmt === 'hdl'
                          ? 'Nand2Tetris (.hdl)'
                          : '工程 (.json)'}
                    </button>
                  ))}
                </LabToolGroup>
                <button
                  type="button"
                  className="cs-primary-btn"
                  onClick={() => {
                    void navigator.clipboard?.writeText(exportModal.code);
                    setExportModal((prev) =>
                      prev ? { ...prev, copied: true } : null,
                    );
                  }}
                >
                  {exportModal.copied ? '已复制 ✓' : '复制代码'}
                </button>
                <button
                  type="button"
                  className="cs-pill-btn"
                  onClick={() => {
                    const ext =
                      exportModal.format === 'verilog'
                        ? 'v'
                        : exportModal.format === 'hdl'
                          ? 'hdl'
                          : 'json';
                    const blob = new Blob([exportModal.code], {
                      type: 'text/plain;charset=utf-8',
                    });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = `${project.id || 'circuit'}.${ext}`;
                    a.click();
                    URL.revokeObjectURL(url);
                  }}
                >
                  下载文件
                </button>
                <button
                  type="button"
                  className="cs-ghost-btn"
                  onClick={() => setExportModal(null)}
                >
                  ×
                </button>
              </div>
            </div>
            <pre className="cs-eda-export-pre cs-mono">{exportModal.code}</pre>
          </div>
        </div>
      )}
    </div>
  );
}
