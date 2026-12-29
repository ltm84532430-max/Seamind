import { useState } from 'react';
import type { SerializedValue, WireVisualState } from '../engines/eda-client';
import { LabPaneHeader, LabToolGroup } from '../components/LabChrome';

export interface BusChronoChannel {
  id: string;
  label: string;
  width: number;
  kind: 'clk' | 'in' | 'out' | 'reg';
}

export interface BusChronoFrame {
  tick: number;
  values: Record<string, SerializedValue>;
}

const STEP_W = 44;
const ROW_H = 24;

function stateColor(st?: WireVisualState): string {
  switch (st) {
    case 'high':
      return '#16a34a';
    case 'unknown':
      return '#2563eb';
    case 'error':
      return '#dc2626';
    case 'bus':
      return '#334155';
    default:
      return '#0f766e';
  }
}

function compactBusLabel(v?: SerializedValue): string {
  if (!v) return 'X';
  if (v.state === 'error') return 'ERR';
  if (v.state === 'unknown') return 'HI-Z';
  if (v.width === 1) return v.value ? '1' : '0';
  return v.hex;
}

export function BusChronogramStrip({
  channels,
  frames,
  onSample,
  onReset,
}: {
  channels: BusChronoChannel[];
  frames: BusChronoFrame[];
  onSample: () => void;
  onReset: () => void;
}) {
  const [cursorA, setCursorA] = useState<number | null>(null);
  const [cursorB, setCursorB] = useState<number | null>(null);

  const cols = Math.max(14, frames.length);
  const svgW = cols * STEP_W;

  const deltaText =
    cursorA !== null && cursorB !== null
      ? `ΔT = ${Math.abs(cursorB - cursorA)} 拍 (T${Math.min(cursorA, cursorB)}→T${Math.max(cursorA, cursorB)})`
      : cursorA !== null
        ? `游标 T${frames[cursorA]?.tick ?? cursorA} (Shift+点选测 ΔT)`
        : '点击波形列放置游标';

  return (
    <div className="cs-analyzer-strip is-bus-chrono">
      <LabPaneHeader
        title="多比特总线时序示波器"
        meta={
          <span className="cs-mono">
            {frames.length} 拍 · {channels.length} 通道 · {deltaText}
          </span>
        }
        actions={
          <LabToolGroup>
            <button type="button" onClick={onSample}>
              采样 +1
            </button>
            <button
              type="button"
              onClick={() => {
                setCursorA(null);
                setCursorB(null);
                onReset();
              }}
            >
              重置
            </button>
          </LabToolGroup>
        }
      />

      <div className="cs-analyzer-body">
        {channels.length === 0 ? (
          <p className="cs-empty-hint" style={{ padding: '8px 10px' }}>
            放置时钟、输入/输出引脚、寄存器或计数器后自动采样 1-bit 方波与多比特
            Hex 总线波形。
          </p>
        ) : (
          channels.slice(0, 8).map((ch) => {
            const inspectedIdx =
              cursorA !== null && cursorA < frames.length
                ? cursorA
                : frames.length - 1;
            const curVal = frames[inspectedIdx]?.values[ch.id];

            // Group consecutive frames with identical bus value into unified hexagonal segments
            const segments: Array<{
              start: number;
              end: number;
              val?: SerializedValue;
            }> = [];
            if (ch.width > 1) {
              for (let i = 0; i < frames.length; i++) {
                const v = frames[i].values[ch.id];
                const prev = segments[segments.length - 1];
                if (
                  prev &&
                  prev.val?.value === v?.value &&
                  prev.val?.unknown === v?.unknown &&
                  prev.val?.error === v?.error &&
                  prev.val?.state === v?.state
                ) {
                  prev.end = i + 1;
                } else {
                  segments.push({ start: i, end: i + 1, val: v });
                }
              }
            }

            return (
              <div key={ch.id} className="cs-wave-row is-bus-row">
                <div className="cs-wave-label is-bus-label">
                  <strong className="cs-mono">{ch.label}</strong>
                  <span className="cs-muted cs-mono">{ch.width}b</span>
                  <span
                    className="cs-eda-chrono-val cs-mono"
                    style={{ color: stateColor(curVal?.state) }}
                  >
                    {compactBusLabel(curVal)}
                  </span>
                </div>

                <div
                  className="cs-wave-track"
                  onClick={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    const relX = e.clientX - rect.left;
                    const idx = Math.max(
                      0,
                      Math.min(
                        frames.length - 1,
                        Math.floor((relX / rect.width) * cols),
                      ),
                    );
                    if (e.shiftKey && cursorA !== null) {
                      setCursorB(idx);
                    } else {
                      setCursorA(idx);
                      setCursorB(null);
                    }
                  }}
                >
                  <svg
                    viewBox={`0 0 ${svgW} ${ROW_H}`}
                    preserveAspectRatio="none"
                    className="cs-wave-svg"
                  >
                    {/* Vertical tick grid */}
                    {Array.from({ length: cols }, (_, i) => (
                      <line
                        key={i}
                        x1={i * STEP_W}
                        y1={0}
                        x2={i * STEP_W}
                        y2={ROW_H}
                        className="cs-wave-gridline"
                      />
                    ))}

                    {/* 1-bit 4-state waveform */}
                    {ch.width === 1
                      ? frames.map((frame, idx) => {
                          const v = frame.values[ch.id];
                          const prevV =
                            idx > 0 ? frames[idx - 1].values[ch.id] : undefined;
                          const x0 = idx * STEP_W;
                          const x1 = (idx + 1) * STEP_W;
                          const yOf = (sv?: SerializedValue) =>
                            sv?.state === 'high'
                              ? 4
                              : sv?.state === 'low'
                                ? 19
                                : 11.5;
                          const y = yOf(v);
                          const prevY = yOf(prevV);
                          const stroke = stateColor(v?.state);
                          const isSpecial =
                            v?.state === 'unknown' || v?.state === 'error';
                          return (
                            <g key={idx}>
                              {idx > 0 && prevY !== y && (
                                <line
                                  x1={x0}
                                  y1={prevY}
                                  x2={x0}
                                  y2={y}
                                  stroke={stroke}
                                  strokeWidth={1.6}
                                />
                              )}
                              {v?.state === 'error' ? (
                                <rect
                                  x={x0 + 0.5}
                                  y={5}
                                  width={STEP_W - 1}
                                  height={14}
                                  fill="rgba(220,38,38,0.2)"
                                  stroke="#dc2626"
                                  strokeWidth={1}
                                />
                              ) : (
                                <line
                                  x1={x0}
                                  y1={y}
                                  x2={x1}
                                  y2={y}
                                  stroke={stroke}
                                  strokeWidth={1.8}
                                  strokeDasharray={
                                    isSpecial ? '4 2.5' : undefined
                                  }
                                />
                              )}
                            </g>
                          );
                        })
                      : /* Multi-bit hexagonal/diamond bus segments */
                        segments.map((seg, sIdx) => {
                          const x0 = seg.start * STEP_W;
                          const x1 = seg.end * STEP_W;
                          const bevel = Math.min(6, (x1 - x0) / 4);
                          const pts = `${x0},12 ${x0 + bevel},3 ${x1 - bevel},3 ${x1},12 ${x1 - bevel},21 ${x0 + bevel},21`;
                          const st = seg.val?.state;
                          const fill =
                            st === 'error'
                              ? 'rgba(220, 38, 38, 0.18)'
                              : st === 'unknown'
                                ? 'rgba(37, 99, 235, 0.14)'
                                : 'rgba(15, 118, 110, 0.11)';
                          const stroke = stateColor(st);
                          return (
                            <g key={sIdx}>
                              <polygon
                                points={pts}
                                fill={fill}
                                stroke={stroke}
                                strokeWidth={1.3}
                              />
                              <text
                                x={(x0 + x1) / 2}
                                y={15.5}
                                textAnchor="middle"
                                className="cs-eda-bus-wave-txt cs-mono"
                                fill={stroke}
                              >
                                {compactBusLabel(seg.val)}
                              </text>
                            </g>
                          );
                        })}

                    {/* Cursor A & B vertical timing crosshairs */}
                    {cursorA !== null && (
                      <line
                        x1={cursorA * STEP_W + STEP_W / 2}
                        y1={0}
                        x2={cursorA * STEP_W + STEP_W / 2}
                        y2={ROW_H}
                        stroke="#2563eb"
                        strokeWidth={1.6}
                        strokeDasharray="3 2"
                      />
                    )}
                    {cursorB !== null && (
                      <line
                        x1={cursorB * STEP_W + STEP_W / 2}
                        y1={0}
                        x2={cursorB * STEP_W + STEP_W / 2}
                        y2={ROW_H}
                        stroke="#d97706"
                        strokeWidth={1.6}
                        strokeDasharray="3 2"
                      />
                    )}
                  </svg>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
