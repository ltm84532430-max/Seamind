import { useEffect, useMemo, useState } from 'react';
import {
  CPU_PROGRAM_PRESETS,
  RV_ABI_NAMES,
  simulateRv32Program,
  type CpuSimulationResult,
  type PipelineHazardNote,
  type PipelineRow,
  type SingleCycleStep,
} from '../engines/cpu-sim';
import { HackCpuMmioPane } from './HackCpuMmioPane';
import {
  LabDivider,
  LabPaneHeader,
  LabPresetSelect,
  LabToolGroup,
} from '../components/LabChrome';

type CpuViewTab = 'microarch' | 'pipeline' | 'datapath' | 'isa';

interface CycleStageOccupant {
  row: PipelineRow;
  step: SingleCycleStep | null;
  status: 'normal' | 'stall' | 'flush';
}

interface CycleSnapshot {
  cycle: number;
  stages: {
    IF: CycleStageOccupant | null;
    ID: CycleStageOccupant | null;
    EX: CycleStageOccupant | null;
    MEM: CycleStageOccupant | null;
    WB: CycleStageOccupant | null;
  };
  hazards: PipelineHazardNote[];
  hasExForward: boolean;
  hasMemForward: boolean;
  hasStall: boolean;
  hasFlush: boolean;
  retiredStep: SingleCycleStep | null;
  activePcStages: Record<number, string[]>;
}

function formatWordBytes(val: number, littleEndian: boolean): string {
  const u = val >>> 0;
  const b0 = (u & 0xff).toString(16).toUpperCase().padStart(2, '0');
  const b1 = ((u >>> 8) & 0xff).toString(16).toUpperCase().padStart(2, '0');
  const b2 = ((u >>> 16) & 0xff).toString(16).toUpperCase().padStart(2, '0');
  const b3 = ((u >>> 24) & 0xff).toString(16).toUpperCase().padStart(2, '0');
  return littleEndian ? `${b0} ${b1} ${b2} ${b3}` : `${b3} ${b2} ${b1} ${b0}`;
}

function shortAsm(src: string, max = 16): string {
  const clean = src.replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

function buildCycleSnapshot(
  sim: CpuSimulationResult,
  cycle: number,
): CycleSnapshot {
  const stages: CycleSnapshot['stages'] = {
    IF: null,
    ID: null,
    EX: null,
    MEM: null,
    WB: null,
  };
  const activePcStages: Record<number, string[]> = {};
  const stepByOrder = new Map<number, SingleCycleStep>();
  let orderCounter = 0;
  for (const row of sim.pipeline.rows) {
    if (!row.flushed) {
      const st = sim.steps[orderCounter] ?? null;
      if (st) stepByOrder.set(row.execOrder, st);
      orderCounter++;
    }
  }

  let latestWbOrder = -1;

  for (const row of sim.pipeline.rows) {
    const label = row.stages[cycle];
    const step = stepByOrder.get(row.execOrder) ?? null;

    for (const [cyStr, stLbl] of Object.entries(row.stages)) {
      if (stLbl === 'WB' && Number(cyStr) <= cycle && !row.flushed) {
        if (row.execOrder > latestWbOrder) latestWbOrder = row.execOrder;
      }
    }

    if (!label) continue;
    const pc = row.inst.pc;
    if (!activePcStages[pc]) activePcStages[pc] = [];
    activePcStages[pc].push(label);

    if (
      label === 'IF' ||
      label === 'ID' ||
      label === 'EX' ||
      label === 'MEM' ||
      label === 'WB'
    ) {
      stages[label] = { row, step, status: 'normal' };
    } else if (label === 'STALL') {
      if (!stages.ID) stages.ID = { row, step, status: 'stall' };
    } else if (label === 'FLUSH') {
      if (!stages.IF) stages.IF = { row, step, status: 'flush' };
    }
  }

  const hazards = sim.pipeline.hazards.filter((h) => h.cycle === cycle);
  const hasExForward = hazards.some(
    (h) => h.kind === 'RAW-Forward' && !h.detail.includes('MEM/WB'),
  );
  const hasMemForward = hazards.some(
    (h) => h.kind === 'RAW-Forward' && h.detail.includes('MEM/WB'),
  );
  const hasStall = hazards.some(
    (h) => h.kind === 'Load-Use-Stall' || h.kind === 'RAW-Stall',
  );
  const hasFlush = hazards.some((h) => h.kind === 'Control-Flush');

  const retiredStep =
    latestWbOrder >= 0 ? (stepByOrder.get(latestWbOrder) ?? null) : null;

  return {
    cycle,
    stages,
    hazards,
    hasExForward,
    hasMemForward,
    hasStall,
    hasFlush,
    retiredStep,
    activePcStages,
  };
}

function FiveStageMicroarchSvg({
  snap,
  forwardingEnabled,
}: {
  snap: CycleSnapshot;
  forwardingEnabled: boolean;
}) {
  const { IF, ID, EX, MEM, WB } = snap.stages;
  const exCtrl = EX?.step?.controls;
  const memCtrl = MEM?.step?.controls;
  const wbCtrl = WB?.step?.controls;
  const on = (cond: unknown) => (cond ? ' is-active' : '');

  return (
    <div className="cs-microarch-wrap">
      <svg viewBox="0 0 980 415" className="cs-microarch-svg">
        {(
          [
            { x: 6, w: 162, code: 'IF', title: 'STAGE 1 · 取指', occ: IF },
            { x: 194, w: 184, code: 'ID', title: 'STAGE 2 · 译码', occ: ID },
            { x: 404, w: 204, code: 'EX', title: 'STAGE 3 · 执行', occ: EX },
            { x: 634, w: 168, code: 'MEM', title: 'STAGE 4 · 访存', occ: MEM },
            { x: 828, w: 146, code: 'WB', title: 'STAGE 5 · 写回', occ: WB },
          ] as const
        ).map((lane) => (
          <g key={lane.code}>
            <rect
              x={lane.x}
              y={8}
              width={lane.w}
              height={398}
              rx={5}
              className={`cs-stage-lane${lane.occ ? ' is-occupied' : ''}`}
            />
            <rect
              x={lane.x}
              y={8}
              width={lane.w}
              height={24}
              rx={5}
              className={`cs-stage-lane-head is-${lane.code.toLowerCase()}`}
            />
            <text x={lane.x + 8} y={24} className="cs-stage-lane-title">
              {lane.title}
            </text>
            <text
              x={lane.x + lane.w - 8}
              y={24}
              textAnchor="end"
              className="cs-stage-lane-inst"
            >
              {lane.occ
                ? lane.occ.status === 'stall'
                  ? '⏸ STALL'
                  : lane.occ.status === 'flush'
                    ? '✕ FLUSH'
                    : shortAsm(lane.occ.row.inst.source, 14)
                : 'IDLE'}
            </text>
          </g>
        ))}

        {/* Primary Buses */}
        <path d="M 68 184 H 96" className={`cs-ma-bus${on(IF)}`} />
        <path d="M 156 184 H 172" className={`cs-ma-bus${on(IF)}`} />
        <path d="M 48 154 V 104 H 98" className={`cs-ma-bus${on(IF)}`} />
        <path d="M 148 104 H 172" className={`cs-ma-bus${on(IF)}`} />
        <path d="M 192 184 H 214" className={`cs-ma-bus${on(ID)}`} />
        <path
          d="M 204 184 V 104 H 222"
          className={`cs-ma-bus is-ctrl${on(ID)}`}
        />
        <path d="M 204 184 V 292 H 224" className={`cs-ma-bus${on(ID)}`} />
        <path d="M 358 164 H 382" className={`cs-ma-bus${on(ID)}`} />
        <path d="M 358 206 H 382" className={`cs-ma-bus${on(ID)}`} />
        <path d="M 346 292 H 382" className={`cs-ma-bus${on(ID)}`} />
        <path d="M 348 104 H 382" className={`cs-ma-bus is-ctrl${on(ID)}`} />
        <path d="M 402 164 H 432" className={`cs-ma-bus${on(EX)}`} />
        <path d="M 402 214 H 432" className={`cs-ma-bus${on(EX)}`} />
        <path d="M 454 168 H 496" className={`cs-ma-bus${on(EX)}`} />
        <path
          d="M 454 218 H 474 V 206 H 496"
          className={`cs-ma-bus${on(EX && exCtrl?.ALUSrc === 0)}`}
        />
        <path
          d="M 402 292 H 470 V 214 H 496"
          className={`cs-ma-bus${on(EX && exCtrl?.ALUSrc === 1)}`}
        />
        <path d="M 580 188 H 612" className={`cs-ma-bus${on(EX)}`} />
        <path
          d="M 632 188 H 662"
          className={`cs-ma-bus${on(MEM && (memCtrl?.MemRead || memCtrl?.MemWrite))}`}
        />
        <path
          d="M 648 188 V 118 H 790 V 172 H 806"
          className={`cs-ma-bus${on(MEM && !memCtrl?.MemToReg)}`}
        />
        <path
          d="M 776 188 H 806"
          className={`cs-ma-bus${on(MEM && memCtrl?.MemRead)}`}
        />
        <path d="M 826 184 H 866" className={`cs-ma-bus${on(WB)}`} />
        <path
          d="M 906 184 H 952 V 394 H 286 V 236"
          className={`cs-ma-bus is-wb${on(WB && wbCtrl?.RegWrite)}`}
        />

        {/* Forwarding & Flush Buses */}
        <path
          d="M 622 252 V 350 H 443 V 242"
          className={`cs-ma-fwd-bus${snap.hasExForward ? ' is-firing' : forwardingEnabled ? ' is-armed' : ' is-off'}`}
        />
        <path
          d="M 816 252 V 370 H 437 V 192"
          className={`cs-ma-fwd-bus is-memfwd${snap.hasMemForward ? ' is-firing' : forwardingEnabled ? ' is-armed' : ' is-off'}`}
        />
        <path
          d="M 544 102 V 52 H 48 V 154"
          className={`cs-ma-flush-bus${snap.hasFlush ? ' is-firing' : ''}`}
        />

        {/* Pipeline Register Latch Walls */}
        {(
          [
            {
              x: 172,
              name: 'IF/ID',
              sub: IF ? `0x${IF.row.inst.pc.toString(16)}` : '—',
              lit: Boolean(IF || ID),
              badge: snap.hasFlush ? 'FLUSH' : snap.hasStall ? 'HOLD' : null,
            },
            {
              x: 382,
              name: 'ID/EX',
              sub: ID ? ID.row.inst.op.toUpperCase() : '—',
              lit: Boolean(ID || EX),
              badge: snap.hasStall ? 'NOP' : null,
            },
            {
              x: 612,
              name: 'EX/MEM',
              sub: EX?.step ? `=${EX.step.aluResult}` : '—',
              lit: Boolean(EX || MEM),
              badge: snap.hasExForward ? 'FWD' : null,
            },
            {
              x: 806,
              name: 'MEM/WB',
              sub: MEM?.step?.changedReg
                ? RV_ABI_NAMES[MEM.step.changedReg.reg]
                : '—',
              lit: Boolean(MEM || WB),
              badge: snap.hasMemForward ? 'FWD' : null,
            },
          ] as const
        ).map((wall) => (
          <g key={wall.name} transform={`translate(${wall.x}, 68)`}>
            <rect
              width={20}
              height={252}
              rx={3}
              className={`cs-latch-wall${wall.lit ? ' is-lit' : ''}${wall.badge === 'FLUSH' ? ' is-flush' : wall.badge === 'NOP' || wall.badge === 'HOLD' ? ' is-stall' : wall.badge === 'FWD' ? ' is-fwd' : ''}`}
            />
            <text
              x={10}
              y={114}
              textAnchor="middle"
              transform="rotate(-90 10 114)"
              className="cs-latch-label"
            >
              {wall.name}
            </text>
            <text x={10} y={240} textAnchor="middle" className="cs-latch-sub">
              {wall.sub}
            </text>
            {wall.badge && (
              <g transform="translate(-8, -18)">
                <rect
                  width={36}
                  height={14}
                  rx={3}
                  className={`cs-latch-badge is-${wall.badge.toLowerCase()}`}
                />
                <text
                  x={18}
                  y={10.5}
                  textAnchor="middle"
                  className="cs-latch-badge-txt"
                >
                  {wall.badge}
                </text>
              </g>
            )}
          </g>
        ))}

        {/* Stage 1-5 Hardware Units */}
        <g transform="translate(18, 154)">
          <rect
            width={50}
            height={60}
            rx={4}
            className={`cs-ma-box${on(IF)}`}
          />
          <text x={25} y={23} textAnchor="middle" className="cs-ma-title">
            PC
          </text>
          <text x={25} y={44} textAnchor="middle" className="cs-ma-val">
            {IF ? `0x${IF.row.inst.pc.toString(16).padStart(2, '0')}` : '—'}
          </text>
        </g>

        <g transform="translate(98, 86)">
          <rect
            width={50}
            height={36}
            rx={4}
            className={`cs-ma-box${on(IF)}`}
          />
          <text x={25} y={22} textAnchor="middle" className="cs-ma-sub">
            PC + 4
          </text>
        </g>

        <g transform="translate(96, 146)">
          <rect
            width={60}
            height={76}
            rx={4}
            className={`cs-ma-box${on(IF)}`}
          />
          <text x={30} y={24} textAnchor="middle" className="cs-ma-title">
            IMEM
          </text>
          <text x={30} y={42} textAnchor="middle" className="cs-ma-sub">
            指令缓存
          </text>
          <text x={30} y={62} textAnchor="middle" className="cs-ma-val">
            {IF ? IF.row.inst.op.toUpperCase() : '—'}
          </text>
        </g>

        <g transform="translate(222, 82)">
          <rect
            width={126}
            height={44}
            rx={4}
            className={`cs-ma-box is-ctrl${on(ID)}`}
          />
          <text x={63} y={19} textAnchor="middle" className="cs-ma-title">
            Control Unit
          </text>
          <text x={63} y={35} textAnchor="middle" className="cs-ma-sub">
            {ID
              ? `${ID.row.inst.format}-Type · ${ID.row.inst.op}`
              : '主译码控制器'}
          </text>
        </g>

        <g transform="translate(214, 142)">
          <rect
            width={144}
            height={94}
            rx={4}
            className={`cs-ma-box${on(ID || (WB && wbCtrl?.RegWrite))}`}
          />
          <text x={72} y={22} textAnchor="middle" className="cs-ma-title">
            Register File (32×32)
          </text>
          <text x={72} y={42} textAnchor="middle" className="cs-ma-val">
            {ID
              ? `rs1:${RV_ABI_NAMES[ID.row.inst.rs1]}  rs2:${RV_ABI_NAMES[ID.row.inst.rs2]}`
              : 'rs1:—  rs2:—'}
          </text>
          <text x={72} y={62} textAnchor="middle" className="cs-ma-sub">
            {WB && wbCtrl?.RegWrite && WB.step?.changedReg
              ? `WB 写回 ${RV_ABI_NAMES[WB.step.changedReg.reg]} = ${WB.step.changedReg.next}`
              : '等待写回'}
          </text>
          <text x={72} y={82} textAnchor="middle" className="cs-ma-sub">
            前半拍写 · 后半拍读
          </text>
        </g>

        <g transform="translate(224, 266)">
          <rect
            width={122}
            height={46}
            rx={4}
            className={`cs-ma-box${on(ID)}`}
          />
          <text x={61} y={19} textAnchor="middle" className="cs-ma-title">
            Imm Gen
          </text>
          <text x={61} y={36} textAnchor="middle" className="cs-ma-val">
            {ID ? `imm = ${ID.row.inst.imm}` : '符号扩展'}
          </text>
        </g>

        <g transform="translate(214, 330)">
          <rect
            width={144}
            height={42}
            rx={4}
            className={`cs-ma-unit${snap.hasStall ? ' is-stall-fire' : ''}`}
          />
          <text x={72} y={18} textAnchor="middle" className="cs-ma-title">
            Hazard Unit
          </text>
          <text x={72} y={33} textAnchor="middle" className="cs-ma-sub">
            {snap.hasStall ? 'PCWrite=0 · 插入气泡' : '冒险监测正常'}
          </text>
        </g>

        <g transform="translate(492, 82)">
          <rect
            width={104}
            height={42}
            rx={4}
            className={`cs-ma-box${snap.hasFlush ? ' is-flush-fire' : on(EX && (exCtrl?.Branch || exCtrl?.Jump))}`}
          />
          <text x={52} y={18} textAnchor="middle" className="cs-ma-sub">
            Branch / Jump
          </text>
          <text x={52} y={34} textAnchor="middle" className="cs-ma-val">
            {EX?.step?.branchTaken
              ? `→ 0x${EX.step.nextPc.toString(16)}`
              : EX && (exCtrl?.Branch || exCtrl?.Jump)
                ? '不跳转'
                : '待命'}
          </text>
        </g>

        <g transform="translate(432, 148)">
          <polygon
            points="0,0 22,6 22,34 0,40"
            className={`cs-ma-mux${snap.hasExForward || snap.hasMemForward ? ' is-fwd-fire' : on(EX)}`}
          />
          <text x={11} y={24} textAnchor="middle" className="cs-ma-mux-txt">
            M
          </text>
        </g>
        <g transform="translate(432, 198)">
          <polygon
            points="0,0 22,6 22,34 0,40"
            className={`cs-ma-mux${snap.hasExForward || snap.hasMemForward ? ' is-fwd-fire' : on(EX)}`}
          />
          <text x={11} y={24} textAnchor="middle" className="cs-ma-mux-txt">
            M
          </text>
        </g>

        <g transform="translate(496, 144)">
          <polygon
            points="0,0 84,22 84,66 0,88 0,56 17,44 0,32"
            className={`cs-ma-box${on(EX)}`}
          />
          <text x={48} y={35} textAnchor="middle" className="cs-ma-title">
            ALU
          </text>
          <text x={48} y={53} textAnchor="middle" className="cs-ma-val">
            {EX?.step ? EX.step.aluResult : '—'}
          </text>
          <text x={48} y={70} textAnchor="middle" className="cs-ma-sub">
            {exCtrl?.ALUOp ?? 'IDLE'}
          </text>
        </g>

        <g transform="translate(454, 304)">
          <rect
            width={136}
            height={42}
            rx={4}
            className={`cs-ma-unit${snap.hasExForward || snap.hasMemForward ? ' is-fwd-fire' : ''}`}
          />
          <text x={68} y={18} textAnchor="middle" className="cs-ma-title">
            Forwarding Unit
          </text>
          <text x={68} y={33} textAnchor="middle" className="cs-ma-sub">
            {!forwardingEnabled
              ? '旁路已关闭'
              : snap.hasExForward
                ? 'EX/MEM → EX 生效'
                : snap.hasMemForward
                  ? 'MEM/WB → EX 生效'
                  : '旁路就绪'}
          </text>
        </g>

        <g transform="translate(662, 142)">
          <rect
            width={114}
            height={92}
            rx={4}
            className={`cs-ma-box${on(MEM && (memCtrl?.MemRead || memCtrl?.MemWrite))}`}
          />
          <text x={57} y={24} textAnchor="middle" className="cs-ma-title">
            Data Memory
          </text>
          <text x={57} y={42} textAnchor="middle" className="cs-ma-sub">
            DMEM (32-bit)
          </text>
          <text x={57} y={62} textAnchor="middle" className="cs-ma-val">
            {MEM?.step?.memAddr !== undefined
              ? `0x${MEM.step.memAddr.toString(16)}`
              : '直通'}
          </text>
          <text x={57} y={80} textAnchor="middle" className="cs-ma-sub">
            {memCtrl?.MemRead
              ? `LW = ${MEM?.step?.memReadVal ?? 0}`
              : memCtrl?.MemWrite
                ? `SW = ${MEM?.step?.memWriteVal ?? 0}`
                : '无访存'}
          </text>
        </g>

        <g transform="translate(866, 152)">
          <polygon
            points="0,0 40,12 40,52 0,64"
            className={`cs-ma-box${on(WB && wbCtrl?.RegWrite)}`}
          />
          <text x={18} y={30} textAnchor="middle" className="cs-ma-sub">
            WB
          </text>
          <text x={18} y={46} textAnchor="middle" className="cs-ma-val">
            {wbCtrl?.MemToReg ? 'MEM' : 'ALU'}
          </text>
        </g>

        <g transform="translate(840, 248)">
          <rect
            width={122}
            height={52}
            rx={4}
            className={`cs-ma-box${on(WB && wbCtrl?.RegWrite)}`}
          />
          <text x={61} y={20} textAnchor="middle" className="cs-ma-sub">
            写回目标寄存器
          </text>
          <text x={61} y={40} textAnchor="middle" className="cs-ma-val">
            {WB?.step?.changedReg
              ? `${RV_ABI_NAMES[WB.step.changedReg.reg]} ← ${WB.step.changedReg.next}`
              : WB
                ? '不写回'
                : '—'}
          </text>
        </g>
      </svg>

      {/* Docked 5-Stage Telemetry Strip */}
      <div className="cs-stage-telemetry-strip">
        {(
          [
            ['IF', '取指', IF],
            ['ID', '译码', ID],
            ['EX', '执行', EX],
            ['MEM', '访存', MEM],
            ['WB', '写回', WB],
          ] as const
        ).map(([code, zh, occ]) => (
          <div
            key={code}
            className={`cs-stage-slot${occ?.status === 'stall' ? ' is-stall' : occ?.status === 'flush' ? ' is-flush' : ''}`}
          >
            <div className="cs-line-between">
              <span className={`cs-pipe-cell is-${code.toLowerCase()}`}>
                {code}
              </span>
              <span className="cs-muted">{zh}</span>
            </div>
            <code className="cs-stage-card-asm">
              {occ ? occ.row.inst.source : 'NOP'}
            </code>
            <small className="cs-mono cs-muted">
              {occ
                ? `0x${occ.row.inst.pc.toString(16).padStart(2, '0')}`
                : '空闲'}
            </small>
          </div>
        ))}
      </div>

      {snap.hazards.length > 0 && (
        <div className="cs-hazard-strip">
          {snap.hazards.map((h, i) => (
            <div key={i} className={`cs-hazard-item is-${h.kind}`}>
              <span className="cs-mono">C{h.cycle}</span>
              <strong>{h.kind}</strong>
              <span>{h.detail}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function SingleCycleDatapathSvg({ step }: { step: SingleCycleStep | null }) {
  const c = step?.controls;
  const active = (on?: unknown) => (on ? ' is-active' : '');
  return (
    <div className="cs-datapath-wrap">
      <svg viewBox="0 0 820 340" className="cs-datapath-svg">
        <path d="M 88 156 H 136" className={`cs-dp-wire${active(step)}`} />
        <path d="M 232 156 H 294" className={`cs-dp-wire${active(step)}`} />
        <path
          d="M 404 134 H 464"
          className={`cs-dp-wire${active(step && step.inst.format !== 'J')}`}
        />
        <path
          d="M 404 178 H 434 V 168 H 464"
          className={`cs-dp-wire${active(c && c.ALUSrc === 0)}`}
        />
        <path
          d="M 390 258 H 442 V 176 H 464"
          className={`cs-dp-wire${active(c && c.ALUSrc === 1)}`}
        />
        <path
          d="M 548 154 H 604"
          className={`cs-dp-wire${active(c && (c.MemRead || c.MemWrite))}`}
        />
        <path
          d="M 576 154 V 88 H 736 V 138"
          className={`cs-dp-wire${active(c && c.RegWrite && !c.MemToReg)}`}
        />
        <path
          d="M 702 154 H 728"
          className={`cs-dp-wire${active(c && c.MemToReg)}`}
        />
        <path
          d="M 762 154 H 790 V 308 H 348 V 202"
          className={`cs-dp-wire is-wb${active(c && c.RegWrite)}`}
        />
        <path
          d="M 56 124 V 44 H 496 V 62"
          className={`cs-dp-wire${active(c && (c.Branch || c.Jump))}`}
        />

        <g transform="translate(24, 124)">
          <rect
            width={64}
            height={64}
            rx={5}
            className={`cs-dp-box${active(step)}`}
          />
          <text x={32} y={26} textAnchor="middle" className="cs-dp-title">
            PC
          </text>
          <text x={32} y={46} textAnchor="middle" className="cs-dp-val">
            {step ? `0x${step.pc.toString(16).padStart(2, '0')}` : '0x00'}
          </text>
        </g>

        <g transform="translate(136, 114)">
          <rect
            width={96}
            height={84}
            rx={5}
            className={`cs-dp-box${active(step)}`}
          />
          <text x={48} y={26} textAnchor="middle" className="cs-dp-title">
            指令存储器
          </text>
          <text x={48} y={45} textAnchor="middle" className="cs-dp-sub">
            IMEM
          </text>
          <text x={48} y={66} textAnchor="middle" className="cs-dp-val">
            {step ? step.inst.op.toUpperCase() : '—'}
          </text>
        </g>

        <g transform="translate(294, 108)">
          <rect
            width={110}
            height={94}
            rx={5}
            className={`cs-dp-box${active(step)}`}
          />
          <text x={55} y={24} textAnchor="middle" className="cs-dp-title">
            寄存器堆
          </text>
          <text x={55} y={42} textAnchor="middle" className="cs-dp-sub">
            32 × 32-bit
          </text>
          <text x={55} y={62} textAnchor="middle" className="cs-dp-val">
            {step
              ? `rs1:${RV_ABI_NAMES[step.inst.rs1]} rs2:${RV_ABI_NAMES[step.inst.rs2]}`
              : '—'}
          </text>
          <text x={55} y={80} textAnchor="middle" className="cs-dp-sub">
            {step && c?.RegWrite
              ? `写回 → ${RV_ABI_NAMES[step.inst.rd]}`
              : '只读'}
          </text>
        </g>

        <g transform="translate(302, 232)">
          <rect
            width={88}
            height={52}
            rx={5}
            className={`cs-dp-box${active(c && c.ALUSrc === 1)}`}
          />
          <text x={44} y={22} textAnchor="middle" className="cs-dp-title">
            立即数扩展
          </text>
          <text x={44} y={40} textAnchor="middle" className="cs-dp-val">
            {step ? `imm = ${step.inst.imm}` : '0'}
          </text>
        </g>

        <g transform="translate(464, 112)">
          <polygon
            points="0,0 84,22 84,64 0,86 0,54 16,43 0,32"
            className={`cs-dp-box${active(step)}`}
          />
          <text x={48} y={36} textAnchor="middle" className="cs-dp-title">
            ALU
          </text>
          <text x={48} y={56} textAnchor="middle" className="cs-dp-val">
            {step ? step.aluResult : '—'}
          </text>
        </g>

        <g transform="translate(454, 18)">
          <rect
            width={118}
            height={44}
            rx={5}
            className={`cs-dp-box${active(step?.branchTaken)}`}
          />
          <text x={59} y={19} textAnchor="middle" className="cs-dp-sub">
            分支/跳转目标
          </text>
          <text x={59} y={35} textAnchor="middle" className="cs-dp-val">
            {step
              ? step.branchTaken
                ? `跳转 → 0x${step.nextPc.toString(16)}`
                : `顺序 → 0x${step.nextPc.toString(16)}`
              : 'PC+4'}
          </text>
        </g>

        <g transform="translate(604, 110)">
          <rect
            width={98}
            height={88}
            rx={5}
            className={`cs-dp-box${active(c && (c.MemRead || c.MemWrite))}`}
          />
          <text x={49} y={26} textAnchor="middle" className="cs-dp-title">
            数据存储器
          </text>
          <text x={49} y={44} textAnchor="middle" className="cs-dp-sub">
            DMEM
          </text>
          <text x={49} y={64} textAnchor="middle" className="cs-dp-val">
            {step?.memAddr !== undefined
              ? `0x${step.memAddr.toString(16)}`
              : '空闲'}
          </text>
          <text x={49} y={80} textAnchor="middle" className="cs-dp-sub">
            {c?.MemRead ? '读出 lw' : c?.MemWrite ? '写入 sw' : '—'}
          </text>
        </g>

        <g transform="translate(728, 128)">
          <rect
            width={34}
            height={52}
            rx={4}
            className={`cs-dp-box${active(c && c.RegWrite)}`}
          />
          <text x={17} y={24} textAnchor="middle" className="cs-dp-sub">
            WB
          </text>
          <text x={17} y={40} textAnchor="middle" className="cs-dp-val">
            {c?.MemToReg ? 'M' : 'A'}
          </text>
        </g>
      </svg>

      {step && c && (
        <div className="cs-ctrl-strip">
          <div className="cs-ctrl-inst">
            <code>{step.inst.source}</code>
            <span className="cs-muted">x86 等价：{step.inst.x86Hint}</span>
          </div>
          <div className="cs-ctrl-pills">
            {(
              [
                ['RegWrite', c.RegWrite],
                ['ALUSrc', c.ALUSrc],
                ['MemRead', c.MemRead],
                ['MemWrite', c.MemWrite],
                ['MemToReg', c.MemToReg],
                ['Branch', c.Branch],
                ['Jump', c.Jump],
              ] as const
            ).map(([k, v]) => (
              <span key={k} className={`cs-ctrl-pill${v ? ' is-high' : ''}`}>
                {k}={v}
              </span>
            ))}
            <span className="cs-ctrl-pill is-info">ALU: {c.ALUOp}</span>
          </div>
        </div>
      )}
    </div>
  );
}

export function CpuPipelineLab() {
  const [archMode, setArchMode] = useState<'rv32' | 'hack'>('rv32');
  const [presetId, setPresetId] = useState(CPU_PROGRAM_PRESETS[0].id);
  const [code, setCode] = useState(CPU_PROGRAM_PRESETS[0].code);
  const [forwarding, setForwarding] = useState(true);
  const [branchPredict, setBranchPredict] = useState<
    'stall' | 'predict-not-taken'
  >('predict-not-taken');
  const [viewTab, setViewTab] = useState<CpuViewTab>('microarch');
  const [editorMode, setEditorMode] = useState<'trace' | 'edit'>('trace');
  const [cycle, setCycle] = useState(3);
  const [stepIdx, setStepIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [showAllRegs, setShowAllRegs] = useState(false);
  const [hexRegs, setHexRegs] = useState(false);
  const [littleEndian, setLittleEndian] = useState(true);

  const sim = useMemo(
    () => simulateRv32Program(code, { forwarding, branchPredict }),
    [code, forwarding, branchPredict],
  );

  const maxCycle = Math.max(1, sim.pipeline.totalCycles);
  const clampedCycle = Math.min(Math.max(1, cycle), maxCycle);
  const maxStep = Math.max(0, sim.steps.length - 1);
  const clampedStep = Math.min(stepIdx, maxStep);

  const cycleSnap = useMemo(
    () => buildCycleSnapshot(sim, clampedCycle),
    [sim, clampedCycle],
  );

  const isPipelineClockMode = viewTab === 'microarch' || viewTab === 'pipeline';
  const inspectedStep = isPipelineClockMode
    ? cycleSnap.retiredStep
    : (sim.steps[clampedStep] ?? null);

  useEffect(() => {
    if (!playing) return;
    if (isPipelineClockMode) {
      if (clampedCycle >= maxCycle) {
        setPlaying(false);
        return;
      }
      const id = window.setInterval(() => {
        setCycle((c) => (c < maxCycle ? c + 1 : c));
      }, 650);
      return () => window.clearInterval(id);
    } else {
      if (clampedStep >= maxStep) {
        setPlaying(false);
        return;
      }
      const id = window.setInterval(() => {
        setStepIdx((s) => (s < maxStep ? s + 1 : s));
      }, 650);
      return () => window.clearInterval(id);
    }
  }, [
    playing,
    isPipelineClockMode,
    clampedCycle,
    maxCycle,
    clampedStep,
    maxStep,
  ]);

  const activeCycles = Array.from(
    { length: Math.min(sim.pipeline.totalCycles, 42) },
    (_, i) => i + 1,
  );

  const displayRegIndices = useMemo(() => {
    if (showAllRegs) return Array.from({ length: 32 }, (_, i) => i);
    const keySet = new Set([1, 2, 5, 6, 7, 8, 9, 10, 11, 18, 19]);
    if (inspectedStep) {
      inspectedStep.regs.forEach((val, idx) => {
        if (idx !== 0 && val !== 0) keySet.add(idx);
      });
    }
    return [...keySet].sort((a, b) => a - b);
  }, [showAllRegs, inspectedStep]);

  const memEntries = useMemo(() => {
    const src = inspectedStep?.memory ?? sim.initialMemory;
    return Object.entries(src)
      .map(([k, v]) => [Number(k), v] as [number, number])
      .sort((a, b) => a[0] - b[0]);
  }, [inspectedStep, sim.initialMemory]);

  const wbRegIndex = isPipelineClockMode
    ? cycleSnap.stages.WB?.step?.changedReg?.reg
    : inspectedStep?.changedReg?.reg;

  const presetOptions = useMemo(() => {
    const base = CPU_PROGRAM_PRESETS.map((p) => ({
      id: p.id,
      label: p.title,
      title: p.description,
    }));
    if (presetId === 'custom') {
      return [{ id: 'custom', label: '自定义 RV32I 汇编' }, ...base];
    }
    return base;
  }, [presetId]);

  if (archMode === 'hack') {
    return <HackCpuMmioPane onSwitchToRv32={() => setArchMode('rv32')} />;
  }

  return (
    <div className="cs-mode-shell">
      {/* Single Unified 36px Command Bar */}
      <div className="cs-cmdbar">
        <div className="cs-cmdbar-left">
          <div className="cs-segmented">
            <button type="button" className="is-on">
              RV32I 流水线
            </button>
            <button type="button" onClick={() => setArchMode('hack')}>
              Hack 16-bit MMIO
            </button>
          </div>
          <LabDivider />
          <LabPresetSelect
            label="程序"
            value={presetId}
            options={presetOptions}
            onChange={(id) => {
              const found = CPU_PROGRAM_PRESETS.find((p) => p.id === id);
              if (!found) return;
              setPlaying(false);
              setPresetId(found.id);
              setCode(found.code);
              setCycle(3);
              setStepIdx(0);
            }}
          />
        </div>

        <div className="cs-cmdbar-right">
          <LabToolGroup title="观察视图">
            {(
              [
                ['microarch', '微架构'],
                ['pipeline', '时空矩阵'],
                ['datapath', '单周期'],
                ['isa', '机器码'],
              ] as const
            ).map(([id, lbl]) => (
              <button
                key={id}
                type="button"
                className={viewTab === id ? 'is-on' : ''}
                onClick={() => setViewTab(id)}
              >
                {lbl}
              </button>
            ))}
          </LabToolGroup>

          <LabDivider />

          <label className="cs-check-pill">
            <input
              type="checkbox"
              checked={forwarding}
              onChange={(e) => setForwarding(e.target.checked)}
            />
            <span>旁路转发</span>
          </label>

          <button
            type="button"
            className="cs-pill-btn"
            title="切换分支冒险策略"
            onClick={() =>
              setBranchPredict((m) =>
                m === 'predict-not-taken' ? 'stall' : 'predict-not-taken',
              )
            }
          >
            分支：{branchPredict === 'predict-not-taken' ? '预测不跳' : '停顿'}
          </button>
        </div>
      </div>

      {/* Docked 3-Column Structural CPU Workbench */}
      <div className="cs-cpu-body is-docked">
        {/* Left: Assembly Trace / Editor + Clock Controller */}
        <section className="cs-cpu-editor-col is-docked">
          <LabPaneHeader
            title="RV32I 源码"
            meta={`${sim.instructions.length} inst`}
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
              aria-label="RV32I 汇编编辑器"
              value={code}
              onChange={(e) => {
                setPlaying(false);
                setPresetId('custom');
                setCode(e.target.value);
                setCycle(1);
                setStepIdx(0);
              }}
            />
          ) : (
            <div className="cs-asm-trace-list is-flush">
              {sim.instructions.map((inst) => {
                const badges = isPipelineClockMode
                  ? (cycleSnap.activePcStages[inst.pc] ?? [])
                  : inspectedStep?.pc === inst.pc
                    ? ['EXEC']
                    : [];
                return (
                  <div
                    key={inst.pc}
                    className={`cs-asm-trace-row${badges.length > 0 ? ' is-in-flight' : ''}`}
                    title={`${inst.hex} | x86: ${inst.x86Hint}`}
                  >
                    <span className="cs-asm-pc cs-mono">
                      0x{inst.pc.toString(16).padStart(2, '0')}
                    </span>
                    <code className="cs-asm-src">{inst.source}</code>
                    <span className="cs-asm-badges">
                      {badges.map((b, idx) => (
                        <span
                          key={`${b}-${idx}`}
                          className={`cs-pipe-cell is-${b.toLowerCase()}`}
                        >
                          {b}
                        </span>
                      ))}
                    </span>
                  </div>
                );
              })}
            </div>
          )}

          {!sim.ok && <div className="cs-dock-error">{sim.error}</div>}

          {/* Docked Clock Scrubber Footer */}
          <div className="cs-clock-footer">
            <div className="cs-line-between">
              <span className="cs-muted cs-mono">
                {isPipelineClockMode ? 'CLK CYCLE' : 'STEP'}
              </span>
              <strong className="cs-mono">
                {isPipelineClockMode
                  ? `C${clampedCycle} / C${maxCycle}`
                  : `${sim.steps.length ? clampedStep + 1 : 0} / ${sim.steps.length}`}
              </strong>
            </div>
            <input
              type="range"
              className="cs-clock-slider"
              min={isPipelineClockMode ? 1 : 0}
              max={isPipelineClockMode ? maxCycle : maxStep}
              value={isPipelineClockMode ? clampedCycle : clampedStep}
              onChange={(e) => {
                setPlaying(false);
                const val = Number(e.target.value);
                if (isPipelineClockMode) setCycle(val);
                else setStepIdx(val);
              }}
            />
            <div className="cs-line-between">
              <LabToolGroup>
                <button
                  type="button"
                  onClick={() => {
                    setPlaying(false);
                    if (isPipelineClockMode) setCycle(1);
                    else setStepIdx(0);
                  }}
                >
                  重置
                </button>
                <button
                  type="button"
                  disabled={
                    isPipelineClockMode ? clampedCycle <= 1 : clampedStep <= 0
                  }
                  onClick={() => {
                    setPlaying(false);
                    if (isPipelineClockMode)
                      setCycle((c) => Math.max(1, c - 1));
                    else setStepIdx((s) => Math.max(0, s - 1));
                  }}
                >
                  ◀
                </button>
                <button
                  type="button"
                  disabled={
                    isPipelineClockMode
                      ? clampedCycle >= maxCycle
                      : clampedStep >= maxStep
                  }
                  onClick={() => {
                    setPlaying(false);
                    if (isPipelineClockMode)
                      setCycle((c) => Math.min(maxCycle, c + 1));
                    else setStepIdx((s) => Math.min(maxStep, s + 1));
                  }}
                >
                  ▶
                </button>
              </LabToolGroup>
              <button
                type="button"
                className="cs-primary-btn"
                onClick={() => {
                  if (isPipelineClockMode && clampedCycle >= maxCycle)
                    setCycle(1);
                  if (!isPipelineClockMode && clampedStep >= maxStep)
                    setStepIdx(0);
                  setPlaying((v) => !v);
                }}
              >
                {playing ? '暂停' : '自动步进'}
              </button>
            </div>
          </div>
        </section>

        {/* Center Stage */}
        <section className="cs-cpu-center-col is-docked">
          <LabPaneHeader
            title={
              viewTab === 'microarch'
                ? '5 级微架构数据通路'
                : viewTab === 'pipeline'
                  ? '5 级流水线时空矩阵'
                  : viewTab === 'datapath'
                    ? '单周期 CPU 通路'
                    : '机器码与 x86 语义对照'
            }
            actions={
              <div className="cs-kpi-inline">
                <span>
                  周期 <strong>{sim.pipeline.totalCycles}</strong>
                </span>
                <span>
                  CPI <strong>{sim.pipeline.cpi.toFixed(2)}</strong>
                </span>
                <span>
                  气泡 <strong>{sim.pipeline.stallCount}</strong>
                </span>
                <span>
                  冲刷 <strong>{sim.pipeline.flushCount}</strong>
                </span>
                <span>
                  转发 <strong>{sim.pipeline.forwardCount}</strong>
                </span>
              </div>
            }
          />

          <div className="cs-center-content">
            {viewTab === 'microarch' && (
              <FiveStageMicroarchSvg
                snap={cycleSnap}
                forwardingEnabled={forwarding}
              />
            )}

            {viewTab === 'pipeline' && (
              <div className="cs-pipeline-pane">
                <div className="cs-table-scroll cs-pipeline-scroll is-flush">
                  <table className="cs-pipe-table">
                    <thead>
                      <tr>
                        <th className="cs-pipe-sticky">
                          指令序列（点列头切拍）
                        </th>
                        {activeCycles.map((c) => (
                          <th
                            key={c}
                            className={`cs-pipe-col-head${c === clampedCycle ? ' is-active-col' : ''}`}
                            onClick={() => {
                              setPlaying(false);
                              setCycle(c);
                            }}
                          >
                            C{c}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {sim.pipeline.rows.slice(0, 26).map((row) => (
                        <tr
                          key={row.execOrder}
                          className={row.flushed ? 'is-flushed' : ''}
                        >
                          <td className="cs-pipe-sticky">
                            <span className="cs-pipe-idx">
                              {row.flushed ? '✕' : `#${row.execOrder}`}
                            </span>
                            <code>{row.inst.source}</code>
                          </td>
                          {activeCycles.map((c) => {
                            const st = row.stages[c];
                            return (
                              <td
                                key={c}
                                className={
                                  c === clampedCycle ? 'is-active-col' : ''
                                }
                                onClick={() => {
                                  setPlaying(false);
                                  setCycle(c);
                                }}
                              >
                                {st && (
                                  <span
                                    className={`cs-pipe-cell is-${st.toLowerCase()}`}
                                  >
                                    {st === 'STALL'
                                      ? '气泡'
                                      : st === 'FLUSH'
                                        ? '冲刷'
                                        : st}
                                  </span>
                                )}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {sim.pipeline.hazards.length > 0 && (
                  <div className="cs-hazard-list is-flush">
                    <div className="cs-subhead-bar">
                      <span>流水线冒险与转发记录（点选跳转）</span>
                      <span className="cs-mono">
                        {sim.pipeline.hazards.length}
                      </span>
                    </div>
                    <div className="cs-hazard-scroll">
                      {sim.pipeline.hazards.slice(0, 10).map((h, i) => (
                        <div
                          key={i}
                          className={`cs-hazard-item is-${h.kind}${h.cycle === clampedCycle ? ' is-current' : ''}`}
                          style={{ cursor: 'pointer' }}
                          onClick={() => {
                            setPlaying(false);
                            setCycle(h.cycle);
                          }}
                        >
                          <span className="cs-mono">C{h.cycle}</span>
                          <strong>{h.kind}</strong>
                          <span>{h.detail}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {viewTab === 'datapath' && (
              <SingleCycleDatapathSvg step={sim.steps[clampedStep] ?? null} />
            )}

            {viewTab === 'isa' && (
              <div className="cs-table-scroll">
                <table className="cs-data-table cs-dock-table">
                  <thead>
                    <tr>
                      <th>PC</th>
                      <th>RV32I 指令</th>
                      <th>格式</th>
                      <th>32-bit 机器码</th>
                      <th>字段切分</th>
                      <th>x86-32 等价</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sim.instructions.map((inst) => (
                      <tr
                        key={inst.pc}
                        className={
                          (cycleSnap.activePcStages[inst.pc]?.length ?? 0) > 0
                            ? 'is-current'
                            : ''
                        }
                      >
                        <td className="cs-mono">
                          0x{inst.pc.toString(16).padStart(2, '0')}
                        </td>
                        <td className="cs-mono">{inst.source}</td>
                        <td>
                          <span className="cs-badge">{inst.format}</span>
                        </td>
                        <td className="cs-mono">{inst.hex}</td>
                        <td>
                          <div className="cs-isa-fields">
                            {inst.bitFields.map((f, idx) => (
                              <span
                                key={idx}
                                className="cs-isa-field"
                                title={`${f.name}: ${f.value}`}
                              >
                                <small>{f.name}</small>
                                <code>{f.bits}</code>
                              </span>
                            ))}
                          </div>
                        </td>
                        <td className="cs-mono cs-muted">{inst.x86Hint}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>

        {/* Right Docked Inspector: Registers & Endian Memory */}
        <aside className="cs-inspector is-docked">
          <div className="cs-dock-section">
            <LabPaneHeader
              title="寄存器堆 (WB)"
              actions={
                <LabToolGroup>
                  <button type="button" onClick={() => setHexRegs((v) => !v)}>
                    {hexRegs ? 'Hex' : 'Dec'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowAllRegs((v) => !v)}
                  >
                    {showAllRegs ? '精简' : '全32'}
                  </button>
                </LabToolGroup>
              }
            />
            <div className="cs-dock-body">
              <div className="cs-reg-grid">
                {displayRegIndices.map((rIdx) => {
                  const val =
                    inspectedStep?.regs[rIdx] ?? (rIdx === 2 ? 0x2000 : 0);
                  const isWb = wbRegIndex === rIdx;
                  return (
                    <div
                      key={rIdx}
                      className={`cs-reg-item${isWb ? ' is-changed' : ''}`}
                    >
                      <span className="cs-reg-name">
                        {RV_ABI_NAMES[rIdx]}
                        <small>x{rIdx}</small>
                      </span>
                      <code className="cs-reg-val">
                        {hexRegs
                          ? '0x' + (val >>> 0).toString(16).toUpperCase()
                          : val}
                      </code>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="cs-dock-section is-grow">
            <LabPaneHeader
              title="主存字节视图"
              actions={
                <button
                  type="button"
                  className="cs-mini-btn"
                  onClick={() => setLittleEndian((v) => !v)}
                >
                  {littleEndian ? '小端 LE' : '大端 BE'}
                </button>
              }
            />
            {memEntries.length === 0 ? (
              <p className="cs-empty-hint" style={{ padding: 10 }}>
                暂无 .data 或 sw 写入的内存字。
              </p>
            ) : (
              <div className="cs-table-scroll">
                <table className="cs-data-table cs-dock-table">
                  <thead>
                    <tr>
                      <th>地址</th>
                      <th>字值</th>
                      <th>字节排布</th>
                    </tr>
                  </thead>
                  <tbody>
                    {memEntries.map(([addr, val]) => (
                      <tr
                        key={addr}
                        className={
                          cycleSnap.stages.MEM?.step?.memAddr === addr
                            ? 'is-current'
                            : ''
                        }
                      >
                        <td className="cs-mono">
                          0x{addr.toString(16).toUpperCase()}
                        </td>
                        <td className="cs-mono">{val}</td>
                        <td className="cs-mono cs-muted">
                          {formatWordBytes(val, littleEndian)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
