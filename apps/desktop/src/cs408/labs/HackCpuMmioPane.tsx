import { useEffect, useMemo, useRef, useState } from 'react';
import {
  assembleHack,
  createHackMachine,
  HACK_KBD_ADDR,
  HACK_PROGRAM_PRESETS,
  HACK_SCREEN_BASE,
  HACK_SCREEN_HEIGHT,
  HACK_SCREEN_WIDTH,
  HACK_SCREEN_WORDS,
  stepHackMachine,
  type HackHardwareTrace,
  type HackMachineState,
} from '../engines/hack-cpu';
import {
  LabDivider,
  LabPaneHeader,
  LabPresetSelect,
  LabToolGroup,
} from '../components/LabChrome';

export interface HackCpuMmioPaneProps {
  onSwitchToRv32: () => void;
}

function HackCpuSchematicSvg({
  trace,
  regA,
  regD,
  pc,
}: {
  trace: HackHardwareTrace;
  regA: number;
  regD: number;
  pc: number;
}) {
  const inst = trace.inst;
  const isC = inst?.kind === 'C' || inst?.kind === 'SHIFT';
  const on = (cond: unknown) => (cond ? ' is-active' : '');

  return (
    <svg viewBox="0 0 820 318" className="cs-microarch-svg cs-hack-svg">
      <rect
        x={96}
        y={14}
        width={624}
        height={290}
        rx={6}
        className="cs-hack-boundary"
      />
      <text x={110} y={32} className="cs-stage-lane-title">
        HACK 16-BIT CPU · GATE-LEVEL DATAPATH
      </text>
      <text x={706} y={32} textAnchor="end" className="cs-stage-lane-inst">
        {inst ? `${inst.kind}-INST · ${inst.binary}` : 'IDLE'}
      </text>

      <path d="M 16 112 H 146" className={`cs-ma-bus${on(inst)}`} />
      <text x={14} y={104} className="cs-ma-sub">
        instruction[16]
      </text>

      <path
        d="M 16 196 H 416"
        className={`cs-ma-bus${on(isC && inst?.aBit)}`}
      />
      <text x={14} y={188} className="cs-ma-sub">
        inM = {trace.inM}
      </text>

      <path d="M 16 266 H 404" className="cs-ma-bus" />
      <text x={14} y={258} className="cs-ma-sub">
        reset = 0
      </text>

      <path
        d="M 656 154 H 674 V 54 H 126 V 96 H 146"
        className={`cs-ma-bus${on(isC && trace.loadA)}`}
      />
      <path
        d="M 380 54 V 104 H 414"
        className={`cs-ma-bus${on(trace.loadD)}`}
      />
      <circle cx={380} cy={54} r={3.5} className="cs-solder-dot is-high" />
      <text x={490} y={48} className="cs-ma-sub">
        ALU output = {trace.aluOut}
      </text>

      <path d="M 186 106 H 230" className={`cs-ma-bus${on(trace.loadA)}`} />
      <path
        d="M 326 106 H 356 V 172 H 416"
        className={`cs-ma-bus${on(isC && !inst?.aBit)}`}
      />
      <path
        d="M 356 172 V 232 H 798"
        className={`cs-ma-bus${on(trace.writeM || (isC && inst?.aBit))}`}
      />
      <path
        d="M 356 232 V 262 H 404"
        className={`cs-ma-bus${on(trace.jumpTaken)}`}
      />
      <circle cx={356} cy={172} r={3.5} className="cs-solder-dot is-high" />
      <circle cx={356} cy={232} r={3.5} className="cs-solder-dot is-high" />

      <path d="M 508 112 H 544" className={`cs-ma-bus${on(isC)}`} />
      <path d="M 458 184 H 544" className={`cs-ma-bus${on(isC)}`} />

      <path
        d="M 632 154 H 798"
        className={`cs-ma-bus is-wb${on(trace.writeM)}`}
      />
      <text x={734} y={146} className="cs-ma-val">
        outM={trace.aluOut}
      </text>

      <path
        d="M 672 198 H 798"
        className={`cs-ma-bus is-wb${on(trace.writeM)}`}
      />
      <text x={734} y={191} className="cs-ma-sub">
        writeM={trace.writeM}
      </text>

      <text x={730} y={225} className="cs-ma-val">
        addrM={trace.addressM}
      </text>

      <path d="M 504 264 H 798" className={`cs-ma-bus${on(true)}`} />
      <text x={734} y={256} className="cs-ma-val">
        PC={pc}
      </text>

      <g transform="translate(146, 82)">
        <polygon
          points="0,0 40,12 40,38 0,50"
          className={`cs-ma-mux${on(trace.loadA)}`}
        />
        <text x={18} y={24} textAnchor="middle" className="cs-ma-mux-txt">
          Mux
        </text>
        <text x={18} y={35} textAnchor="middle" className="cs-ma-sub">
          16
        </text>
        <text x={20} y={62} textAnchor="middle" className="cs-ma-sub">
          sel={isC ? 1 : 0}
        </text>
      </g>

      <g transform="translate(230, 82)">
        <rect
          width={96}
          height={48}
          rx={4}
          className={`cs-ma-box${on(trace.loadA)}`}
        />
        <text x={48} y={19} textAnchor="middle" className="cs-ma-title">
          A Register
        </text>
        <text x={48} y={37} textAnchor="middle" className="cs-ma-val">
          {regA} (0x{(regA & 0xffff).toString(16).toUpperCase()})
        </text>
        <text x={48} y={-5} textAnchor="middle" className="cs-ma-sub">
          loadA={trace.loadA}
        </text>
      </g>

      <g transform="translate(414, 88)">
        <rect
          width={94}
          height={48}
          rx={4}
          className={`cs-ma-box${on(trace.loadD)}`}
        />
        <text x={47} y={19} textAnchor="middle" className="cs-ma-title">
          D Register
        </text>
        <text x={47} y={37} textAnchor="middle" className="cs-ma-val">
          {regD}
        </text>
        <text x={47} y={-5} textAnchor="middle" className="cs-ma-sub">
          loadD={trace.loadD}
        </text>
      </g>

      <g transform="translate(416, 158)">
        <polygon
          points="0,0 42,12 42,38 0,50"
          className={`cs-ma-mux${on(isC)}`}
        />
        <text x={19} y={24} textAnchor="middle" className="cs-ma-mux-txt">
          Mux
        </text>
        <text x={19} y={35} textAnchor="middle" className="cs-ma-sub">
          {inst?.aBit ? 'M' : 'A'}
        </text>
        <text x={21} y={62} textAnchor="middle" className="cs-ma-sub">
          a={inst?.aBit ?? 0}
        </text>
      </g>

      <g transform="translate(544, 102)">
        <polygon
          points="0,0 88,24 88,80 0,104 0,66 18,52 0,38"
          className={`cs-ma-box${on(isC)}`}
        />
        <text x={50} y={40} textAnchor="middle" className="cs-ma-title">
          {inst?.kind === 'SHIFT' ? 'EXT ALU' : 'HACK ALU'}
        </text>
        <text x={50} y={59} textAnchor="middle" className="cs-ma-val">
          {trace.aluOut}
        </text>
        <text x={50} y={76} textAnchor="middle" className="cs-ma-sub">
          zr={trace.aluZr} ng={trace.aluNg}
        </text>
        <text x={44} y={118} textAnchor="middle" className="cs-ma-sub">
          {inst?.kind === 'SHIFT'
            ? `SHIFT: ${inst.shiftOp}`
            : `c=${inst ? `${inst.zx}${inst.nx}${inst.zy}${inst.ny}${inst.f}${inst.no}` : '------'}`}
        </text>
      </g>

      <g transform="translate(404, 240)">
        <rect
          width={100}
          height={48}
          rx={4}
          className={`cs-ma-box${trace.jumpTaken ? ' is-flush-fire' : ' is-active'}`}
        />
        <text x={50} y={19} textAnchor="middle" className="cs-ma-title">
          PC
        </text>
        <text x={50} y={37} textAnchor="middle" className="cs-ma-val">
          {pc} → {trace.nextPc}
        </text>
        <text x={50} y={-5} textAnchor="middle" className="cs-ma-sub">
          {trace.jumpTaken ? 'JUMP load=1' : 'inc=1'}
        </text>
      </g>
    </svg>
  );
}

export function HackCpuMmioPane({ onSwitchToRv32 }: HackCpuMmioPaneProps) {
  const [presetId, setPresetId] = useState(HACK_PROGRAM_PRESETS[0].id);
  const [code, setCode] = useState(HACK_PROGRAM_PRESETS[0].code);
  const [r0Init, setR0Init] = useState(
    HACK_PROGRAM_PRESETS[0].initialRam?.[0] ?? 48,
  );
  const [r1Init, setR1Init] = useState(
    HACK_PROGRAM_PRESETS[0].initialRam?.[1] ?? 7,
  );
  const [running, setRunning] = useState(false);
  const [speedBatch, setSpeedBatch] = useState<number>(300);
  const [editorMode, setEditorMode] = useState<'trace' | 'edit'>('trace');
  const [kbdCode, setKbdCode] = useState<number>(0);
  const [renderTick, setRenderTick] = useState(0);

  const assembled = useMemo(() => assembleHack(code), [code]);
  const machineRef = useRef<HackMachineState>(
    createHackMachine(assembled.ok ? assembled.instructions : [], {
      0: r0Init,
      1: r1Init,
    }),
  );
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  function resetMachine(
    nextInsts = assembled.ok ? assembled.instructions : [],
    nextR0 = r0Init,
    nextR1 = r1Init,
  ) {
    setRunning(false);
    machineRef.current = createHackMachine(nextInsts, { 0: nextR0, 1: nextR1 });
    machineRef.current.ram[HACK_KBD_ADDR] = kbdCode;
    drawScreen(machineRef.current);
    setRenderTick((t) => t + 1);
  }

  useEffect(() => {
    if (!assembled.ok) return;
    resetMachine(assembled.instructions, r0Init, r1Init);
  }, [assembled]);

  function drawScreen(m: HackMachineState) {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const img = ctx.createImageData(HACK_SCREEN_WIDTH, HACK_SCREEN_HEIGHT);
    const data = img.data;
    const ram = m.ram;

    for (let wIdx = 0; wIdx < HACK_SCREEN_WORDS; wIdx++) {
      const word = ram[HACK_SCREEN_BASE + wIdx] & 0xffff;
      const basePx = wIdx * 16;
      for (let bit = 0; bit < 16; bit++) {
        const isLit = (word & (1 << bit)) !== 0;
        const pOff = (basePx + bit) * 4;
        if (isLit) {
          data[pOff] = 18;
          data[pOff + 1] = 28;
          data[pOff + 2] = 36;
          data[pOff + 3] = 255;
        } else {
          data[pOff] = 236;
          data[pOff + 1] = 242;
          data[pOff + 2] = 238;
          data[pOff + 3] = 255;
        }
      }
    }
    ctx.putImageData(img, 0, 0);
    m.screenDirty = false;
  }

  function setKeyRegister(codeVal: number) {
    setKbdCode(codeVal);
    machineRef.current.ram[HACK_KBD_ADDR] = codeVal;
    setRenderTick((t) => t + 1);
  }

  useEffect(() => {
    if (!running) return;
    let rafId = 0;
    const tickFrame = () => {
      const m = machineRef.current;
      stepHackMachine(m, speedBatch);
      if (m.screenDirty) drawScreen(m);
      setRenderTick((t) => t + 1);
      rafId = window.requestAnimationFrame(tickFrame);
    };
    rafId = window.requestAnimationFrame(tickFrame);
    return () => window.cancelAnimationFrame(rafId);
  }, [running, speedBatch]);

  useEffect(() => {
    drawScreen(machineRef.current);
  }, [renderTick]);

  const m = machineRef.current;
  const trace = m.lastTrace;

  const presetOptions = useMemo(() => {
    const base = HACK_PROGRAM_PRESETS.map((p) => ({
      id: p.id,
      label: p.title,
      meta: p.badge,
      title: p.description,
    }));
    if (presetId === 'custom') {
      return [{ id: 'custom', label: '自定义 Hack 汇编' }, ...base];
    }
    return base;
  }, [presetId]);

  return (
    <div className="cs-mode-shell">
      {/* Single Unified 36px Command Bar */}
      <div className="cs-cmdbar">
        <div className="cs-cmdbar-left">
          <div className="cs-segmented">
            <button type="button" onClick={onSwitchToRv32}>
              RV32I 流水线
            </button>
            <button type="button" className="is-on">
              Hack 16-bit MMIO
            </button>
          </div>
          <LabDivider />
          <LabPresetSelect
            label="程序"
            value={presetId}
            options={presetOptions}
            onChange={(id) => {
              const found = HACK_PROGRAM_PRESETS.find((p) => p.id === id);
              if (!found) return;
              setRunning(false);
              setPresetId(found.id);
              setCode(found.code);
              setR0Init(found.initialRam?.[0] ?? 48);
              setR1Init(found.initialRam?.[1] ?? 7);
            }}
          />
        </div>

        <div className="cs-cmdbar-right">
          <LabToolGroup title="每帧步进时钟数">
            {[
              { label: '慢 20', val: 20 },
              { label: '中 300', val: 300 },
              { label: '极速 2500', val: 2500 },
            ].map((sp) => (
              <button
                key={sp.val}
                type="button"
                className={speedBatch === sp.val ? 'is-on' : ''}
                onClick={() => setSpeedBatch(sp.val)}
              >
                {sp.label}
              </button>
            ))}
          </LabToolGroup>

          <LabToolGroup>
            <button type="button" onClick={() => resetMachine()}>
              重置
            </button>
            <button
              type="button"
              onClick={() => {
                setRunning(false);
                stepHackMachine(machineRef.current, 1);
                if (machineRef.current.screenDirty)
                  drawScreen(machineRef.current);
                setRenderTick((t) => t + 1);
              }}
            >
              单步 +1T
            </button>
          </LabToolGroup>

          <LabDivider />

          <button
            type="button"
            className="cs-primary-btn"
            disabled={!assembled.ok}
            onClick={() => setRunning((v) => !v)}
          >
            {running ? '暂停运行' : '连续运行'}
          </button>
        </div>
      </div>

      {/* Docked 3-Column Hack Machine Workbench */}
      <div className="cs-cpu-body is-docked">
        <section className="cs-cpu-editor-col is-docked">
          <LabPaneHeader
            title="Hack ROM 汇编"
            meta={`${assembled.instructions.length}w`}
            actions={
              <LabToolGroup>
                <button
                  type="button"
                  className={editorMode === 'trace' ? 'is-on' : ''}
                  onClick={() => setEditorMode('trace')}
                >
                  追踪
                </button>
                <button
                  type="button"
                  className={editorMode === 'edit' ? 'is-on' : ''}
                  onClick={() => setEditorMode('edit')}
                >
                  编辑
                </button>
              </LabToolGroup>
            }
          />

          {editorMode === 'edit' ? (
            <textarea
              className="cs-dock-textarea"
              spellCheck={false}
              aria-label="Hack 汇编编辑器"
              value={code}
              onChange={(e) => {
                setRunning(false);
                setPresetId('custom');
                setCode(e.target.value);
              }}
            />
          ) : (
            <div className="cs-asm-trace-list is-flush">
              {assembled.instructions.map((inst) => {
                const isNext = m.pc === inst.pc;
                const isLast = trace.inst?.pc === inst.pc && m.cycles > 0;
                return (
                  <div
                    key={inst.pc}
                    className={`cs-asm-trace-row${isNext ? ' is-in-flight' : ''}`}
                    title={`BIN: ${inst.binary}`}
                  >
                    <span className="cs-asm-pc cs-mono">
                      {inst.pc.toString().padStart(2, '0')}
                    </span>
                    <code className="cs-asm-src">{inst.source}</code>
                    <span className="cs-asm-badges">
                      {isNext && <span className="cs-pipe-cell is-if">PC</span>}
                      {isLast && !isNext && (
                        <span className="cs-pipe-cell is-wb">LAST</span>
                      )}
                    </span>
                  </div>
                );
              })}
            </div>
          )}

          {!assembled.ok && (
            <div className="cs-dock-error">{assembled.error}</div>
          )}

          <div className="cs-clock-footer">
            <div className="cs-line-between">
              <span className="cs-muted cs-mono">初始参数 RAM[0..1]</span>
              <span className="cs-mono cs-muted">{m.cycles} cycles</span>
            </div>
            <div className="cs-inline-actions">
              <label className="cs-inline-field">
                <span className="cs-mono cs-muted">R0</span>
                <input
                  type="number"
                  className="cs-hdl-num-input"
                  value={r0Init}
                  onChange={(e) => {
                    const v = Number(e.target.value) || 0;
                    setR0Init(v);
                    resetMachine(assembled.instructions, v, r1Init);
                  }}
                />
              </label>
              <label className="cs-inline-field">
                <span className="cs-mono cs-muted">R1</span>
                <input
                  type="number"
                  className="cs-hdl-num-input"
                  value={r1Init}
                  onChange={(e) => {
                    const v = Number(e.target.value) || 0;
                    setR1Init(v);
                    resetMachine(assembled.instructions, r0Init, v);
                  }}
                />
              </label>
            </div>
          </div>
        </section>

        {/* Center: Gate-Level Hack Schematic + Docked MMIO Screen */}
        <section className="cs-cpu-center-col is-docked">
          <div className="cs-hack-split">
            <div className="cs-hack-top-pane">
              <LabPaneHeader
                title="Hack 16-bit 门级 CPU 通路"
                meta={trace.inst ? trace.inst.source : '就绪'}
              />
              <div className="cs-hack-svg-stage">
                <HackCpuSchematicSvg
                  trace={trace}
                  regA={m.regA}
                  regD={m.regD}
                  pc={m.pc}
                />
              </div>
            </div>

            <div
              className="cs-mmio-dock"
              tabIndex={0}
              onKeyDown={(e) => {
                e.preventDefault();
                setKeyRegister(
                  e.key.length === 1 ? e.key.charCodeAt(0) : e.keyCode,
                );
              }}
              onKeyUp={() => setKeyRegister(0)}
            >
              <LabPaneHeader
                title="MMIO 点阵显存 (512×256)"
                meta={
                  <span className="cs-mono">
                    0x4000 · KBD={kbdCode}
                    {kbdCode >= 32 && kbdCode <= 126
                      ? ` '${String.fromCharCode(kbdCode)}'`
                      : ''}
                  </span>
                }
                actions={
                  <LabToolGroup>
                    <button
                      type="button"
                      className={kbdCode !== 0 ? 'is-on' : ''}
                      onPointerDown={() => setKeyRegister(65)}
                      onPointerUp={() => setKeyRegister(0)}
                      onPointerLeave={() => {
                        if (kbdCode === 65) setKeyRegister(0);
                      }}
                    >
                      按住键 'A'
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        machineRef.current.ram.fill(
                          0,
                          HACK_SCREEN_BASE,
                          HACK_SCREEN_BASE + HACK_SCREEN_WORDS,
                        );
                        drawScreen(machineRef.current);
                        setRenderTick((t) => t + 1);
                      }}
                    >
                      清屏
                    </button>
                  </LabToolGroup>
                }
              />
              <div className="cs-mmio-canvas-wrap">
                <canvas
                  ref={canvasRef}
                  width={HACK_SCREEN_WIDTH}
                  height={HACK_SCREEN_HEIGHT}
                  className="cs-mmio-canvas"
                />
              </div>
            </div>
          </div>
        </section>

        {/* Right Docked Inspector */}
        <aside className="cs-inspector is-docked">
          <div className="cs-dock-section">
            <LabPaneHeader title="核心寄存器 & MMIO" />
            <div className="cs-dock-body">
              <div className="cs-reg-grid">
                {[
                  ['A', m.regA, trace.loadA === 1],
                  ['D', m.regD, trace.loadD === 1],
                  ['PC', m.pc, trace.jumpTaken],
                  ['M[A]', m.ram[m.regA & 0x7fff] ?? 0, trace.writeM === 1],
                  ['KBD', m.ram[HACK_KBD_ADDR], kbdCode !== 0],
                  ['R2', m.ram[2], trace.writeM === 1 && trace.addressM === 2],
                ].map(([name, val, lit]) => (
                  <div
                    key={String(name)}
                    className={`cs-reg-item${lit ? ' is-changed' : ''}`}
                  >
                    <span className="cs-reg-name">{String(name)}</span>
                    <code className="cs-reg-val">{Number(val)}</code>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {trace.inst && (
            <div className="cs-dock-section">
              <LabPaneHeader title="16-bit 指令位域" meta={trace.inst.hex} />
              <div className="cs-dock-body">
                <div className="cs-isa-fields">
                  {trace.inst.kind === 'A' ? (
                    <>
                      <span className="cs-isa-field">
                        <small>op</small>
                        <code>0</code>
                      </span>
                      <span className="cs-isa-field">
                        <small>15-bit 值</small>
                        <code>{trace.inst.binary.slice(1)}</code>
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="cs-isa-field">
                        <small>op</small>
                        <code>{trace.inst.binary.slice(0, 3)}</code>
                      </span>
                      <span className="cs-isa-field">
                        <small>a</small>
                        <code>{trace.inst.aBit}</code>
                      </span>
                      <span className="cs-isa-field">
                        <small>ALU c1..c6</small>
                        <code>{trace.inst.binary.slice(4, 10)}</code>
                      </span>
                      <span className="cs-isa-field">
                        <small>ADM</small>
                        <code>{trace.inst.binary.slice(10, 13)}</code>
                      </span>
                      <span className="cs-isa-field">
                        <small>JMP</small>
                        <code>{trace.inst.binary.slice(13, 16)}</code>
                      </span>
                    </>
                  )}
                </div>
              </div>
            </div>
          )}

          <div className="cs-dock-section is-grow">
            <LabPaneHeader title="通用内存 RAM[0..23]" />
            <div className="cs-table-scroll">
              <table className="cs-data-table cs-dock-table">
                <thead>
                  <tr>
                    <th>地址</th>
                    <th>Dec</th>
                    <th>Hex</th>
                  </tr>
                </thead>
                <tbody>
                  {Array.from({ length: 24 }, (_, addr) => {
                    const v = m.ram[addr];
                    const isCur = trace.addressM === addr;
                    return (
                      <tr key={addr} className={isCur ? 'is-current' : ''}>
                        <td className="cs-mono">
                          {addr < 16 ? `R${addr}` : `[${addr}]`}
                        </td>
                        <td className="cs-mono">{v}</td>
                        <td className="cs-mono cs-muted">
                          0x
                          {(v & 0xffff)
                            .toString(16)
                            .toUpperCase()
                            .padStart(4, '0')}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
