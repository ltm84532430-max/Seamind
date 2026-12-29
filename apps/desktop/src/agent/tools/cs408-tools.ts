import {
  buildCs408CatalogSnapshot,
  openAndPushCs408Lab,
  pushEdaProjectToCanvas,
  pushNetLabToCanvas,
  pushPcapToCaptureLab,
} from '../../cs408/cs408-runtime';
import {
  netExportPcap,
  netGetPresets,
  netInspectNode,
  netResetSession,
  netRunCommand,
  netUpdateLink,
} from '../../cs408/engines/net-lab-client';
import { parseMininetDsl } from '../../cs408/engines/net-dsl';
import {
  edaAnalyzeTruthTable,
  edaExportHdl,
  edaParseExpression,
  edaSynthesizeCircuit,
  type SynthesisMode,
  type TruthCell,
} from '../../cs408/engines/eda-client';
import { CS408_LABS, type Cs408LabId } from '../../cs408/cs408-types';
import {
  evaluateCircuit,
  generateTruthTable,
  LOGIC_PRESETS,
} from '../../cs408/engines/logic-sim';
import {
  dissectIeee754,
  encodeInteger,
  floatToUint32,
  runAlu,
  runBoothMultiplication,
  traceFloatAddition,
  type AluBitWidth,
  type AluOp,
} from '../../cs408/engines/alu-ieee754';
import {
  CPU_PROGRAM_PRESETS,
  RV_ABI_NAMES,
  simulateRv32Program,
} from '../../cs408/engines/cpu-sim';
import {
  CACHE_PRESETS,
  parseCacheAccessTrace,
  simulateCache,
  type CacheConfig,
} from '../../cs408/engines/cache-sim';
import {
  analyzeCidrRoute,
  computeCrcMod2,
  DEFAULT_ROUTER_LINKS,
  DEFAULT_ROUTER_NODES,
  fragmentIpv4Packet,
  runOspfDijkstra,
  runRipBellmanFord,
  simulateSlidingWindow,
  simulateTcpCongestion,
  type SlidingProtocol,
  type TcpFaultKind,
} from '../../cs408/engines/net-sim';
import {
  computeUnixInodeCapacity,
  DEFAULT_BANKERS_INPUT,
  DEFAULT_OS_PROCESSES,
  runBankersSafety,
  simulateCpuScheduling,
  simulateDiskScheduling,
  simulatePageReplacement,
  tryBankersRequest,
  type DiskSchedAlgo,
  type PageReplacementAlgo,
  type SchedAlgo,
} from '../../cs408/engines/os-sim';
import {
  buildKmpTables,
  computeAoeCriticalPath,
  DEFAULT_AOE_EDGES,
  DEFAULT_AOE_NODES,
  simulateAvlSequence,
  simulateBTreeSequence,
  simulateHashProbing,
  simulateKmpMatch,
  simulateRbSequence,
} from '../../cs408/engines/ds-sim';
import type { AgentToolResult, ToolHandler } from '../tool-api';
import type { AgentToolDescriptor } from '../types';
import { assertOnlyKeys, optionalString, requireString, schema } from './parse';

export const CS408_TOOL_NAMES = [
  'cs408_open_lab',
  'cs408_simulate_logic_or_alu',
  'cs408_simulate_cpu_and_cache',
  'cs408_simulate_network',
  'cs408_simulate_os',
  'cs408_simulate_ds',
  'cs408_eda_analyze_kmap',
  'cs408_eda_synthesize_circuit',
  'cs408_net_run_mini_internet',
] as const;

type Cs408ToolName = (typeof CS408_TOOL_NAMES)[number];

function okResult(
  name: Cs408ToolName,
  label: string,
  summary: string,
  result: Record<string, unknown>,
): AgentToolResult {
  return {
    version: 1,
    permission: 'read',
    name,
    label,
    summary,
    result,
  };
}

function asNumArray(raw: unknown, fallback: number[]): number[] {
  if (!Array.isArray(raw)) return fallback;
  const nums = raw.map(Number).filter((n) => Number.isFinite(n));
  return nums.length > 0 ? nums : fallback;
}

export const cs408ToolCatalog: AgentToolDescriptor[] = [
  {
    name: 'cs408_open_lab',
    description:
      '查看 408 动手实验室（计组 CO / 计网 CN / 操作系统 OS / 数据结构 DS）的 10 个实验目录，并可直接在编辑器中打开指定实验台。',
    version: 1,
    permission: 'read',
    inputSchema: schema(
      {
        labId: {
          type: 'string',
          enum: CS408_LABS.map((l) => l.id),
          description: '可选：要打开的 408 实验 ID',
        },
      },
      [],
    ),
  },
  {
    name: 'cs408_simulate_logic_or_alu',
    description:
      '运行 408 计组数字逻辑门真值表、定点补码/ALU/Booth 乘法或 IEEE 754 浮点数位级解剖与对阶加法仿真，返回精确位级结果。',
    version: 1,
    permission: 'read',
    inputSchema: schema(
      {
        mode: {
          type: 'string',
          enum: ['logic-preset', 'alu', 'booth', 'ieee754', 'float-add'],
          description: '仿真模式',
        },
        presetId: {
          type: 'string',
          description:
            'logic-preset 模式下的电路预设 ID (full-adder / half-adder / adder-4bit / nand-xor / dff-shift)',
        },
        a: { type: 'number', description: '操作数 A（定点或浮点）' },
        b: { type: 'number', description: '操作数 B（定点或浮点）' },
        width: {
          type: 'integer',
          enum: [4, 8, 16],
          description: '定点位宽 (4/8/16)',
        },
        op: {
          type: 'string',
          enum: ['ADD', 'SUB', 'AND', 'OR', 'XOR', 'SHL', 'SHR', 'SAR'],
          description: 'ALU 操作类型',
        },
        openLab: {
          type: 'boolean',
          description: '是否同时在编辑器中打开对应实验台',
        },
      },
      ['mode'],
    ),
  },
  {
    name: 'cs408_simulate_cpu_and_cache',
    description:
      '运行 RV32I 汇编执行与 5 级流水线冒险/CPI 仿真，或运行直接/组相联/全相联 Cache 命中率、LRU 淘汰与写回脏位仿真。',
    version: 1,
    permission: 'read',
    inputSchema: schema(
      {
        mode: {
          type: 'string',
          enum: ['cpu', 'cache'],
          description: 'cpu（汇编与 5 级流水线）或 cache（存储层次）',
        },
        code: {
          type: 'string',
          description: 'mode=cpu 时的 RV32I 汇编源码（留空可用 presetId）',
        },
        presetId: { type: 'string', description: '内置预设 ID' },
        forwarding: {
          type: 'boolean',
          description: 'mode=cpu 时是否开启旁路转发 (默认 true)',
        },
        branchPredict: {
          type: 'string',
          enum: ['predict-not-taken', 'stall'],
          description: '控制冒险策略',
        },
        trace: {
          type: 'string',
          description:
            'mode=cache 时的访存地址流，如 "R 0x000, W 0x004, R 0x080"',
        },
        mapping: {
          type: 'string',
          enum: ['direct', 'set-assoc', 'fully-assoc'],
        },
        associativity: { type: 'integer', enum: [1, 2, 4, 8] },
        blockSizeBytes: { type: 'integer', enum: [4, 8, 16, 32, 64] },
        totalLines: { type: 'integer', enum: [4, 8, 16, 32] },
        replacement: { type: 'string', enum: ['LRU', 'FIFO'] },
        writePolicy: { type: 'string', enum: ['write-back', 'write-through'] },
        openLab: {
          type: 'boolean',
          description: '是否同时在编辑器中打开对应实验台',
        },
      },
      ['mode'],
    ),
  },
  {
    name: 'cs408_simulate_network',
    description:
      '运行 408 计算机网络仿真：CRC 模 2 验错、停等/GBN/SR 滑动窗口丢包、CIDR 最长前缀匹配、IPv4 分片、OSPF/RIP 动态路由或 TCP Reno/Tahoe 拥塞控制曲线。',
    version: 1,
    permission: 'read',
    inputSchema: schema(
      {
        mode: {
          type: 'string',
          enum: [
            'crc',
            'sliding',
            'cidr',
            'fragment',
            'ospf',
            'rip',
            'tcp-congestion',
          ],
          description: '计网仿真子模式',
        },
        dataBits: { type: 'string', description: 'CRC 数据位串' },
        generator: { type: 'string', description: 'CRC 生成多项式位串' },
        flippedIndices: {
          type: 'array',
          items: { type: 'integer' },
          description: 'CRC 模拟翻转位索引',
        },
        protocol: { type: 'string', enum: ['stop-wait', 'gbn', 'sr'] },
        windowSize: { type: 'integer' },
        seqBits: { type: 'integer' },
        totalFrames: { type: 'integer' },
        lostDataSeqs: { type: 'array', items: { type: 'integer' } },
        destIp: { type: 'string', description: 'CIDR 目的 IPv4 地址' },
        packetLen: { type: 'integer', description: 'IPv4 原总长度 (B)' },
        mtu: { type: 'integer', description: '链路 MTU (B)' },
        variant: { type: 'string', enum: ['reno', 'tahoe'] },
        initialSsthresh: { type: 'integer' },
        rwnd: { type: 'integer' },
        maxRtt: { type: 'integer' },
        timeoutRtts: {
          type: 'array',
          items: { type: 'integer' },
          description: '注入 RTO 超时的 RTT 轮次列表',
        },
        dupAckRtts: {
          type: 'array',
          items: { type: 'integer' },
          description: '注入 3-Dup-ACK 的 RTT 轮次列表',
        },
        openLab: { type: 'boolean' },
      },
      ['mode'],
    ),
  },
  {
    name: 'cs408_simulate_os',
    description:
      '运行 408 操作系统仿真：CPU 进程调度 (FCFS/SJF/SRTF/RR/PRIORITY)、银行家算法安全性与试探请求、页面置换 (OPT/FIFO/LRU/CLOCK + Belady 检测)、磁盘移臂调度或 Unix inode 容量计算。',
    version: 1,
    permission: 'read',
    inputSchema: schema(
      {
        mode: {
          type: 'string',
          enum: ['schedule', 'banker', 'paging', 'disk', 'inode'],
          description: 'OS 仿真子模式',
        },
        algo: { type: 'string', description: '调度 / 页面置换 / 磁盘算法名' },
        quantum: { type: 'integer', description: 'RR 时间片' },
        sequence: {
          type: 'array',
          items: { type: 'integer' },
          description: '页面访问序列或磁盘柱面请求序列',
        },
        frameCount: { type: 'integer', description: '物理页框数' },
        startHead: { type: 'integer', description: '磁盘初始磁头位置' },
        procIdx: {
          type: 'integer',
          description: '银行家算法发起试探请求的进程序号 (0-4)',
        },
        request: {
          type: 'array',
          items: { type: 'integer' },
          description: '银行家算法请求向量 [A,B,C]',
        },
        blockSizeBytes: {
          type: 'integer',
          description: 'inode 磁盘块大小 (B)',
        },
        addrBytes: { type: 'integer', description: 'inode 块地址字节数 (4/8)' },
        openLab: { type: 'boolean' },
      },
      ['mode'],
    ),
  },
  {
    name: 'cs408_simulate_ds',
    description:
      '运行 408 数据结构仿真：AVL / 红黑树插入旋转变色、B 树上溢分裂、KMP next/nextval 匹配追踪、哈希线性探测 vs 拉链法 ASL 计算、AOE 关键路径。',
    version: 1,
    permission: 'read',
    inputSchema: schema(
      {
        mode: {
          type: 'string',
          enum: ['avl', 'rb', 'btree', 'kmp', 'hash', 'aoe'],
          description: '数据结构仿真子模式',
        },
        keys: {
          type: 'array',
          items: { type: 'number' },
          description: '插入关键字序列',
        },
        order: {
          type: 'integer',
          enum: [3, 4, 5],
          description: 'B 树阶数 (3/4/5)',
        },
        text: { type: 'string', description: 'KMP 主串' },
        pattern: { type: 'string', description: 'KMP 模式串' },
        useNextval: { type: 'boolean', description: 'KMP 是否使用 nextval' },
        tableSize: { type: 'integer', description: '哈希表长 m' },
        modP: { type: 'integer', description: '哈希除数 p' },
        openLab: { type: 'boolean' },
      },
      ['mode'],
    ),
  },
  {
    name: 'cs408_eda_analyze_kmap',
    description:
      '调用 Seamind Rust EDA 引擎（Quine-McCluskey + 格雷码卡诺图）化简布尔表达式或真值表最小项/无关项，返回最简 SOP、POS、纯 NAND 表达式及卡诺图质蕴含项圈选。',
    version: 1,
    permission: 'read',
    inputSchema: schema(
      {
        expr: {
          type: 'string',
          description:
            '可选：布尔表达式，如 "F = A\'B + AB\'" 或 "~(A & B) ^ C"（提供 expr 时自动推导变量与真值表）',
        },
        inputs: {
          type: 'array',
          items: { type: 'string' },
          description:
            '可选：输入变量名列表（1~6 个，如 ["A","B","C","D"]），与 minterms 配合使用',
        },
        outputName: { type: 'string', description: '输出变量名（默认 F）' },
        minterms: {
          type: 'array',
          items: { type: 'integer' },
          description: '输出为 1 的最小项编号列表（如 [0, 2, 8, 10]）',
        },
        dontCares: {
          type: 'array',
          items: { type: 'integer' },
          description: '可选：无关项 X 编号列表',
        },
      },
      [],
    ),
  },
  {
    name: 'cs408_eda_synthesize_circuit',
    description:
      '调用 Seamind Rust EDA 脊柱自动综合器，将布尔表达式或最小项一键综合为最简标准门 (AND/OR/NOT) 或纯 NAND 门电路，可选导出 Verilog/HDL 并直接推送到 Rust EDA 画布中实时仿真。',
    version: 1,
    permission: 'read',
    inputSchema: schema(
      {
        name: { type: 'string', description: '综合电路名称' },
        expr: {
          type: 'string',
          description: '可选：布尔表达式，如 "Y = A\'B + AB\'"',
        },
        inputs: {
          type: 'array',
          items: { type: 'string' },
          description: '可选：输入变量名列表',
        },
        outputName: { type: 'string', description: '输出名（默认 F）' },
        minterms: {
          type: 'array',
          items: { type: 'integer' },
          description: '最小项编号列表',
        },
        dontCares: {
          type: 'array',
          items: { type: 'integer' },
          description: '无关项编号列表',
        },
        mode: {
          type: 'string',
          enum: ['standard', 'purenand'],
          description:
            '综合门库模式：standard（标准门）或 purenand（纯与非门）',
        },
        exportFormat: {
          type: 'string',
          enum: ['verilog', 'hdl'],
          description:
            '可选：同时导出标准 Verilog (.v) 或 Nand2Tetris (.hdl) 源码',
        },
        pushToCanvas: {
          type: 'boolean',
          description:
            '是否打开 408 逻辑门实验室并将综合电路实时推送至 Rust EDA 画布（默认 true）',
        },
      },
      [],
    ),
  },
  {
    name: 'cs408_net_run_mini_internet',
    description:
      '调用 Seamind Rust 微型互联网真实字节协议栈内核 (crates/seamind-net)：加载预设拓扑或解析 Mininet DSL 脚本，可选注入链路损伤 (MTU/丢包/时延)，在虚拟主机上执行 ping/traceroute/curl/echo/nslookup/dhcp，返回真实逐跳 MAC/IP/TTL 帧轨迹与内核表，并可实时推送到前端画布或 PCAP 抓包台。',
    version: 1,
    permission: 'read',
    inputSchema: schema(
      {
        presetId: {
          type: 'string',
          description:
            '内置拓扑 ID (mini-internet-two-lan / home-nat-gateway / multihop-traceroute-mtu / lossy-tcp-retransmit / switch-arp-dhcp)',
        },
        dslScript: {
          type: 'string',
          description:
            '可选：自定义 Mininet 风格拓扑 DSL 脚本（提供时优先于 presetId）',
        },
        linkId: {
          type: 'string',
          description: '可选：要施加链路损伤的链路 ID',
        },
        mtu: {
          type: 'integer',
          description: '可选：修改该链路的 MTU (如 576 触发真实 IPv4 分片)',
        },
        lossRate: {
          type: 'number',
          description: '可选：修改链路随机丢包率 (0.0~0.6)',
        },
        latencyMs: { type: 'integer', description: '可选：修改单向时延 (ms)' },
        linkUp: { type: 'boolean', description: '可选：断开或恢复该链路' },
        nodeId: {
          type: 'string',
          description:
            '执行终端命令的虚拟主机 ID（如 pc_a / lan_pc1 / src_pc）',
        },
        command: {
          type: 'string',
          description:
            '要在虚拟主机上运行的命令（如 "curl http://www.seamind.lab/"、"traceroute 10.0.4.2"、"ping -c 1 -s 1200 10.0.4.2"、"dhcp renew"）',
        },
        inspectNodeId: {
          type: 'string',
          description:
            '可选：需要同时返回内核表 (SAT/ARP/NAT/TCP TCB) 的设备 ID',
        },
        pushToCanvas: {
          type: 'boolean',
          description:
            '是否将拓扑与帧追踪实时推送至微型互联网画布（默认 true）',
        },
        openPcap: {
          type: 'boolean',
          description: '是否同时导出真实 .pcap 并打开 PCAP 抓包分析仪',
        },
      },
      [],
    ),
  },
];

export const cs408Handlers: Record<Cs408ToolName, ToolHandler> = {
  async cs408_open_lab(args) {
    assertOnlyKeys(args, ['labId']);
    const labId = optionalString(args, 'labId', 40) as Cs408LabId | undefined;
    if (labId) {
      openAndPushCs408Lab(labId);
    }
    const snap = buildCs408CatalogSnapshot();
    return okResult(
      'cs408_open_lab',
      '打开 408 实验台',
      labId ? `已打开 408 实验台：${labId}` : '已读取 408 实验室目录',
      snap as unknown as Record<string, unknown>,
    );
  },

  async cs408_simulate_logic_or_alu(args) {
    assertOnlyKeys(args, [
      'mode',
      'presetId',
      'a',
      'b',
      'width',
      'op',
      'openLab',
    ]);
    const mode = requireString(args, 'mode', 24);
    if (args.openLab) {
      openAndPushCs408Lab(
        mode === 'logic-preset' ? 'logic-gates' : 'alu-ieee754',
      );
    }

    if (mode === 'logic-preset') {
      const pid = optionalString(args, 'presetId', 40) ?? 'full-adder';
      const preset =
        LOGIC_PRESETS.find((p) => p.id === pid) ?? LOGIC_PRESETS[0];
      const circuit = preset.create();
      const ev = evaluateCircuit(circuit);
      const table = generateTruthTable(circuit);
      return okResult(
        'cs408_simulate_logic_or_alu',
        '逻辑门电路仿真',
        `逻辑电路仿真完成：${circuit.name}`,
        {
          circuit: circuit.name,
          converged: ev.converged,
          inputs: table.inputs.map((i) => i.label),
          outputs: table.outputs.map((o) => o.label),
          truthTableRows: table.rows.map((r) => ({
            in: r.inputBits.join(''),
            out: r.outputBits.join(''),
          })),
        },
      );
    }

    const width = (
      [4, 8, 16].includes(Number(args.width)) ? Number(args.width) : 8
    ) as AluBitWidth;
    const a = Number(args.a ?? 100);
    const b = Number(args.b ?? 50);

    if (mode === 'alu') {
      const op = (optionalString(args, 'op', 12) ?? 'ADD') as AluOp;
      const res = runAlu(a, b, op, width);
      return okResult(
        'cs408_simulate_logic_or_alu',
        'ALU 定点运算',
        `ALU ${op} (${width}b) 完成`,
        {
          aEnc: encodeInteger(a, width),
          bEnc: encodeInteger(b, width),
          result: res,
        },
      );
    }
    if (mode === 'booth') {
      const res = runBoothMultiplication(a, b, width);
      return okResult(
        'cs408_simulate_logic_or_alu',
        'Booth 补码乘法',
        `Booth 乘法 ${res.x} × ${res.y} = ${res.productSigned}`,
        res as unknown as Record<string, unknown>,
      );
    }
    if (mode === 'ieee754') {
      const val = Number(args.a ?? -0.75);
      const info = dissectIeee754(floatToUint32(val));
      return okResult(
        'cs408_simulate_logic_or_alu',
        'IEEE 754 浮点解剖',
        `IEEE 754 解剖 ${val} → ${info.hex}`,
        info as unknown as Record<string, unknown>,
      );
    }
    const trace = traceFloatAddition(
      Number(args.a ?? 0.1),
      Number(args.b ?? 0.2),
    );
    return okResult(
      'cs408_simulate_logic_or_alu',
      'IEEE 754 浮点加法',
      `IEEE 754 浮点加法结果 ${trace.sum.exactDecimal}`,
      trace as unknown as Record<string, unknown>,
    );
  },

  async cs408_simulate_cpu_and_cache(args) {
    assertOnlyKeys(args, [
      'mode',
      'code',
      'presetId',
      'forwarding',
      'branchPredict',
      'trace',
      'mapping',
      'associativity',
      'blockSizeBytes',
      'totalLines',
      'replacement',
      'writePolicy',
      'openLab',
    ]);
    const mode = requireString(args, 'mode', 16);
    if (args.openLab) {
      openAndPushCs408Lab(mode === 'cpu' ? 'asm-cpu' : 'cache-sim');
    }

    if (mode === 'cpu') {
      const preset = CPU_PROGRAM_PRESETS.find((p) => p.id === args.presetId);
      const code =
        typeof args.code === 'string' && args.code.trim()
          ? args.code
          : (preset?.code ?? CPU_PROGRAM_PRESETS[0].code);
      const res = simulateRv32Program(code, {
        forwarding: args.forwarding !== false,
        branchPredict:
          args.branchPredict === 'stall' ? 'stall' : 'predict-not-taken',
      });
      const last = res.steps[res.steps.length - 1];
      const nonZeroRegs: Record<string, number> = {};
      last?.regs.forEach((v, i) => {
        if (i !== 0 && v !== 0) nonZeroRegs[`${RV_ABI_NAMES[i]}(x${i})`] = v;
      });
      return okResult(
        'cs408_simulate_cpu_and_cache',
        'RV32I 流水线仿真',
        res.ok
          ? `RV32I 流水线仿真完成：${res.pipeline.totalCycles} 周期，CPI=${res.pipeline.cpi.toFixed(2)}`
          : `汇编错误：${res.error}`,
        {
          ok: res.ok,
          error: res.error,
          pipeline: {
            totalCycles: res.pipeline.totalCycles,
            retiredCount: res.pipeline.retiredCount,
            cpi: Number(res.pipeline.cpi.toFixed(3)),
            stallCount: res.pipeline.stallCount,
            flushCount: res.pipeline.flushCount,
            forwardCount: res.pipeline.forwardCount,
            hazards: res.pipeline.hazards.slice(0, 12),
          },
          finalRegisters: nonZeroRegs,
          finalMemory: last?.memory ?? {},
        },
      );
    }

    const basePreset =
      CACHE_PRESETS.find((p) => p.id === args.presetId) ?? CACHE_PRESETS[0];
    const cfg: CacheConfig = {
      ...basePreset.config,
      ...(args.mapping
        ? { mapping: args.mapping as CacheConfig['mapping'] }
        : {}),
      ...(args.associativity
        ? {
            associativity: Number(
              args.associativity,
            ) as CacheConfig['associativity'],
          }
        : {}),
      ...(args.blockSizeBytes
        ? {
            blockSizeBytes: Number(
              args.blockSizeBytes,
            ) as CacheConfig['blockSizeBytes'],
          }
        : {}),
      ...(args.totalLines
        ? { totalLines: Number(args.totalLines) as CacheConfig['totalLines'] }
        : {}),
      ...(args.replacement
        ? { replacement: args.replacement as CacheConfig['replacement'] }
        : {}),
      ...(args.writePolicy
        ? { writePolicy: args.writePolicy as CacheConfig['writePolicy'] }
        : {}),
    };
    const traceStr =
      typeof args.trace === 'string' && args.trace.trim()
        ? args.trace
        : basePreset.trace;
    const ops = parseCacheAccessTrace(traceStr);
    const sim = simulateCache(cfg, ops);
    return okResult(
      'cs408_simulate_cpu_and_cache',
      'Cache 映射仿真',
      `Cache 仿真完成：命中率 ${sim.hitRate.toFixed(1)}% (${sim.hits}/${ops.length})`,
      {
        geometry: sim.geometry,
        hits: sim.hits,
        misses: sim.misses,
        writeBacks: sim.writeBacks,
        hitRate: Number(sim.hitRate.toFixed(2)),
        amat: Number(sim.amat.toFixed(2)),
        steps: sim.steps.map((s) => ({
          step: s.step,
          op: `${s.op.kind} ${s.addressHex}`,
          tag: s.tagBits,
          index: s.index,
          hit: s.hit,
          missKind: s.missKind,
          writeBack: s.writeBackTriggered,
        })),
      },
    );
  },

  async cs408_simulate_network(args) {
    assertOnlyKeys(args, [
      'mode',
      'dataBits',
      'generator',
      'flippedIndices',
      'protocol',
      'windowSize',
      'seqBits',
      'totalFrames',
      'lostDataSeqs',
      'destIp',
      'packetLen',
      'mtu',
      'variant',
      'initialSsthresh',
      'rwnd',
      'maxRtt',
      'timeoutRtts',
      'dupAckRtts',
      'openLab',
    ]);
    const mode = requireString(args, 'mode', 24);
    if (args.openLab) {
      openAndPushCs408Lab(
        mode === 'crc' || mode === 'sliding'
          ? 'net-link'
          : mode === 'tcp-congestion'
            ? 'net-tcp'
            : 'net-routing',
      );
    }

    if (mode === 'crc') {
      const res = computeCrcMod2(
        String(args.dataBits ?? '101001'),
        String(args.generator ?? '1101'),
        asNumArray(args.flippedIndices, []),
      );
      return okResult(
        'cs408_simulate_network',
        'CRC 模 2 校验',
        `CRC 校验码 FCS=${res.fcs}，检错=${res.errorDetected}`,
        res as unknown as Record<string, unknown>,
      );
    }
    if (mode === 'sliding') {
      const res = simulateSlidingWindow({
        protocol: (optionalString(args, 'protocol', 16) ??
          'gbn') as SlidingProtocol,
        windowSize: Number(args.windowSize ?? 4),
        seqBits: Number(args.seqBits ?? 3),
        totalFrames: Number(args.totalFrames ?? 6),
        lostDataSeqs: asNumArray(args.lostDataSeqs, [2]),
        lostAckSeqs: [],
      });
      return okResult(
        'cs408_simulate_network',
        '滑动窗口仿真',
        `滑动窗口 (${res.config.protocol.toUpperCase()}) 总发 ${res.totalTransmissions} 次，重传 ${res.retransmissions} 帧`,
        {
          invariantOk: res.windowInvariantOk,
          invariantNote: res.invariantNote,
          totalTransmissions: res.totalTransmissions,
          retransmissions: res.retransmissions,
          efficiencyPercent: Number(res.efficiencyPercent.toFixed(1)),
          events: res.events.slice(0, 24).map((e) => `T${e.tick} ${e.detail}`),
        },
      );
    }
    if (mode === 'cidr') {
      const res = analyzeCidrRoute(String(args.destIp ?? '202.114.18.210'), [
        {
          id: 'r1',
          cidr: '202.114.18.0/24',
          nextHop: '10.0.0.1',
          iface: 'eth0',
        },
        {
          id: 'r2',
          cidr: '202.114.18.128/25',
          nextHop: '10.0.0.2',
          iface: 'eth1',
        },
        {
          id: 'r3',
          cidr: '202.114.18.192/26',
          nextHop: '直连交付',
          iface: 'eth2',
        },
        { id: 'r4', cidr: '0.0.0.0/0', nextHop: '10.0.0.254', iface: 'wan0' },
      ]);
      return okResult(
        'cs408_simulate_network',
        'CIDR 最长前缀匹配',
        `CIDR 最长前缀匹配：${res.winner?.entry.cidr ?? '无匹配'}`,
        res as unknown as Record<string, unknown>,
      );
    }
    if (mode === 'fragment') {
      const res = fragmentIpv4Packet(
        Number(args.packetLen ?? 3820),
        Number(args.mtu ?? 1420),
        20,
      );
      return okResult(
        'cs408_simulate_network',
        'IPv4 分片计算',
        `IPv4 分片：共 ${res.fragments.length} 片`,
        res as unknown as Record<string, unknown>,
      );
    }
    if (mode === 'ospf') {
      const res = runOspfDijkstra(
        DEFAULT_ROUTER_NODES,
        DEFAULT_ROUTER_LINKS,
        'R1',
      );
      return okResult(
        'cs408_simulate_network',
        'OSPF Dijkstra 路由',
        `OSPF Dijkstra 完成，R1→R6 最短代价=${res.finalDist.R6}`,
        res as unknown as Record<string, unknown>,
      );
    }
    if (mode === 'rip') {
      const rounds = runRipBellmanFord(
        DEFAULT_ROUTER_NODES,
        DEFAULT_ROUTER_LINKS,
      );
      return okResult(
        'cs408_simulate_network',
        'RIP 距离向量收敛',
        `RIP 距离向量共 ${rounds.length - 1} 轮收敛`,
        {
          rounds: rounds.length - 1,
          finalR1Table: rounds[rounds.length - 1].tables.R1,
        },
      );
    }
    // tcp-congestion
    const faults: Record<number, TcpFaultKind> = {};
    for (const r of asNumArray(args.timeoutRtts, [])) faults[r] = 'timeout';
    for (const r of asNumArray(args.dupAckRtts, [8]))
      faults[r] = 'triple-dup-ack';
    const pts = simulateTcpCongestion({
      variant: args.variant === 'tahoe' ? 'tahoe' : 'reno',
      initialSsthresh: Number(args.initialSsthresh ?? 16),
      rwnd: Number(args.rwnd ?? 28),
      maxRtt: Math.min(30, Math.max(5, Number(args.maxRtt ?? 16))),
      faults,
    });
    return okResult(
      'cs408_simulate_network',
      'TCP 拥塞控制曲线',
      `TCP 拥塞控制曲线 (${pts.length} 轮 RTT)`,
      { points: pts },
    );
  },

  async cs408_simulate_os(args) {
    assertOnlyKeys(args, [
      'mode',
      'algo',
      'quantum',
      'sequence',
      'frameCount',
      'startHead',
      'procIdx',
      'request',
      'blockSizeBytes',
      'addrBytes',
      'openLab',
    ]);
    const mode = requireString(args, 'mode', 16);
    if (args.openLab) {
      openAndPushCs408Lab(
        mode === 'schedule' || mode === 'banker' ? 'os-process' : 'os-memory',
      );
    }

    if (mode === 'schedule') {
      const algo = (optionalString(args, 'algo', 16)?.toUpperCase() ??
        'RR') as SchedAlgo;
      const res = simulateCpuScheduling(
        DEFAULT_OS_PROCESSES,
        algo,
        Number(args.quantum ?? 2),
      );
      return okResult(
        'cs408_simulate_os',
        'CPU 进程调度',
        `CPU 调度 (${algo}) 平均周转=${res.avgTurnaround.toFixed(2)}`,
        res as unknown as Record<string, unknown>,
      );
    }
    if (mode === 'banker') {
      if (Array.isArray(args.request)) {
        const res = tryBankersRequest(
          DEFAULT_BANKERS_INPUT,
          Number(args.procIdx ?? 1),
          asNumArray(args.request, [1, 0, 2]),
        );
        return okResult(
          'cs408_simulate_os',
          '银行家试探分配',
          res.message,
          res as unknown as Record<string, unknown>,
        );
      }
      const res = runBankersSafety(DEFAULT_BANKERS_INPUT);
      return okResult(
        'cs408_simulate_os',
        '银行家安全性校验',
        res.reason,
        res as unknown as Record<string, unknown>,
      );
    }
    if (mode === 'paging') {
      const seq = asNumArray(
        args.sequence,
        [1, 2, 3, 4, 1, 2, 5, 1, 2, 3, 4, 5],
      );
      const frames = Number(args.frameCount ?? 3);
      const algo = (optionalString(args, 'algo', 12)?.toUpperCase() ??
        'FIFO') as PageReplacementAlgo;
      const res = simulatePageReplacement(seq, frames, algo);
      return okResult(
        'cs408_simulate_os',
        '页面置换仿真',
        `页面置换 (${algo}, ${frames}块) 缺页 ${res.faults}/${seq.length} (${res.faultRate.toFixed(1)}%)`,
        {
          algo: res.algo,
          frameCount: res.frameCount,
          faults: res.faults,
          hits: res.hits,
          faultRate: Number(res.faultRate.toFixed(2)),
        },
      );
    }
    if (mode === 'disk') {
      const reqs = asNumArray(
        args.sequence,
        [98, 183, 37, 122, 14, 124, 65, 67],
      );
      const algo = (optionalString(args, 'algo', 12)?.toUpperCase() ??
        'SCAN') as DiskSchedAlgo;
      const res = simulateDiskScheduling(
        reqs,
        Number(args.startHead ?? 53),
        algo,
      );
      return okResult(
        'cs408_simulate_os',
        '磁盘移臂调度',
        `磁盘调度 (${algo}) 总寻道=${res.totalSeek}，平均=${res.avgSeek.toFixed(1)}`,
        res as unknown as Record<string, unknown>,
      );
    }
    const inode = computeUnixInodeCapacity({
      blockSizeBytes: Number(args.blockSizeBytes ?? 4096),
      addrBytes: Number(args.addrBytes ?? 4),
      directCount: 10,
      singleIndirect: 1,
      doubleIndirect: 1,
      tripleIndirect: 1,
    });
    return okResult(
      'cs408_simulate_os',
      'Unix inode 容量计算',
      `Unix inode 最大单文件容量 ${(inode.totalBytes / 1024 ** 3).toFixed(2)} GB`,
      inode as unknown as Record<string, unknown>,
    );
  },

  async cs408_simulate_ds(args) {
    assertOnlyKeys(args, [
      'mode',
      'keys',
      'order',
      'text',
      'pattern',
      'useNextval',
      'tableSize',
      'modP',
      'openLab',
    ]);
    const mode = requireString(args, 'mode', 16);
    if (args.openLab) {
      openAndPushCs408Lab('ds-structures');
    }

    if (mode === 'avl') {
      const steps = simulateAvlSequence(
        asNumArray(args.keys, [30, 20, 10, 25, 40, 50]),
      );
      return okResult(
        'cs408_simulate_ds',
        'AVL 平衡树仿真',
        `AVL 树共 ${steps.length} 步插入完成`,
        {
          actions: steps.map((s) => s.action),
          finalNodes: steps[steps.length - 1]?.nodes ?? [],
        },
      );
    }
    if (mode === 'rb') {
      const steps = simulateRbSequence(
        asNumArray(args.keys, [30, 20, 10, 25, 40, 50]),
      );
      return okResult(
        'cs408_simulate_ds',
        '红黑树仿真',
        `红黑树共 ${steps.length} 步插入完成`,
        {
          actions: steps.map((s) => s.action),
          finalNodes: steps[steps.length - 1]?.nodes ?? [],
        },
      );
    }
    if (mode === 'btree') {
      const order = (
        [3, 4, 5].includes(Number(args.order)) ? Number(args.order) : 3
      ) as 3 | 4 | 5;
      const steps = simulateBTreeSequence(
        asNumArray(args.keys, [10, 20, 30, 40, 50, 60, 70]),
        order,
      );
      return okResult(
        'cs408_simulate_ds',
        'B 树分裂仿真',
        `${order} 阶 B 树共 ${steps.length} 步完成`,
        {
          notes: steps.map((s) => s.note),
          finalRoot: steps[steps.length - 1]?.root ?? null,
        },
      );
    }
    if (mode === 'kmp') {
      const pat = String(args.pattern ?? 'ababaa');
      const txt = String(args.text ?? 'ababbaababaaababa');
      const tables = buildKmpTables(pat);
      const match = simulateKmpMatch(txt, pat, args.useNextval !== false);
      return okResult(
        'cs408_simulate_ds',
        'KMP 串匹配仿真',
        `KMP 匹配结果 idx=${match.matchIndex}，比较 ${match.comparisons} 次`,
        {
          next: tables.next,
          nextval: tables.nextval,
          matchIndex: match.matchIndex,
          comparisons: match.comparisons,
        },
      );
    }
    if (mode === 'hash') {
      const res = simulateHashProbing(
        asNumArray(args.keys, [19, 14, 23, 1, 68, 20, 84, 27, 55]),
        Number(args.tableSize ?? 11),
        Number(args.modP ?? 11),
      );
      return okResult(
        'cs408_simulate_ds',
        '哈希探测 ASL 对比',
        `哈希对比：线性探测 ASL成功=${res.linear.aslSuccess.toFixed(2)}，拉链法=${res.chaining.aslSuccess.toFixed(2)}`,
        res as unknown as Record<string, unknown>,
      );
    }
    const aoe = computeAoeCriticalPath(DEFAULT_AOE_NODES, DEFAULT_AOE_EDGES);
    return okResult(
      'cs408_simulate_ds',
      'AOE 关键路径',
      `AOE 最短工期=${aoe.projectDuration}，关键活动=${aoe.criticalEdges.join(',')}`,
      aoe as unknown as Record<string, unknown>,
    );
  },

  async cs408_eda_analyze_kmap(args) {
    assertOnlyKeys(args, [
      'expr',
      'inputs',
      'outputName',
      'minterms',
      'dontCares',
    ]);
    const expr = optionalString(args, 'expr', 240);
    const outputName = optionalString(args, 'outputName', 32) ?? 'F';
    let analysis;
    if (expr) {
      analysis = await edaParseExpression(expr, outputName);
    } else {
      const inputs =
        Array.isArray(args.inputs) && args.inputs.length > 0
          ? args.inputs.map(String).slice(0, 6)
          : ['A', 'B', 'C'];
      const rows = 1 << inputs.length;
      const minSet = new Set(asNumArray(args.minterms, []));
      const dcSet = new Set(asNumArray(args.dontCares, []));
      const cells: TruthCell[] = Array.from({ length: rows }, (_, i) =>
        minSet.has(i) ? 'one' : dcSet.has(i) ? 'dontcare' : 'zero',
      );
      analysis = await edaAnalyzeTruthTable(inputs, [
        { name: outputName, cells },
      ]);
    }
    const primary = analysis.results[0];
    return okResult(
      'cs408_eda_analyze_kmap',
      '卡诺图与 Q-M 化简',
      primary
        ? `SOP: ${primary.name} = ${primary.sopExpression} | POS: ${primary.posExpression}`
        : '组合逻辑分析完成',
      analysis as unknown as Record<string, unknown>,
    );
  },

  async cs408_eda_synthesize_circuit(args) {
    assertOnlyKeys(args, [
      'name',
      'expr',
      'inputs',
      'outputName',
      'minterms',
      'dontCares',
      'mode',
      'exportFormat',
      'pushToCanvas',
    ]);
    const expr = optionalString(args, 'expr', 240);
    const outputName = optionalString(args, 'outputName', 32) ?? 'F';
    const mode = (
      optionalString(args, 'mode', 16) === 'purenand' ? 'purenand' : 'standard'
    ) as SynthesisMode;
    const exportFormat = optionalString(args, 'exportFormat', 16) as
      'verilog' | 'hdl' | undefined;

    let inputs: string[];
    let outputs: Array<{ name: string; cells: TruthCell[] }>;
    if (expr) {
      const parsed = await edaParseExpression(expr, outputName);
      inputs = parsed.inputs;
      outputs = parsed.outputs;
    } else {
      inputs =
        Array.isArray(args.inputs) && args.inputs.length > 0
          ? args.inputs.map(String).slice(0, 6)
          : ['A', 'B', 'C'];
      const rows = 1 << inputs.length;
      const minSet = new Set(asNumArray(args.minterms, []));
      const dcSet = new Set(asNumArray(args.dontCares, []));
      outputs = [
        {
          name: outputName,
          cells: Array.from({ length: rows }, (_, i) =>
            minSet.has(i) ? 'one' : dcSet.has(i) ? 'dontcare' : 'zero',
          ),
        },
      ];
    }

    const project = await edaSynthesizeCircuit({
      name: optionalString(args, 'name', 48) ?? outputName,
      inputs,
      outputs,
      mode,
    });
    const exportedCode = exportFormat
      ? await edaExportHdl(project, exportFormat)
      : undefined;

    const pushed = args.pushToCanvas !== false;
    if (pushed) {
      pushEdaProjectToCanvas(project as unknown as Record<string, unknown>);
    }

    const mainCirc = project.circuits[0];
    return okResult(
      'cs408_eda_synthesize_circuit',
      'EDA 自动综合电路',
      `已生成 ${mode === 'purenand' ? '纯 NAND' : '标准门'} 电路（${mainCirc?.nodes.length ?? 0} 器件 / ${mainCirc?.wires.length ?? 0} 连线）${pushed ? '并推送至 Rust EDA 画布' : ''}`,
      {
        projectName: project.name,
        description: mainCirc?.description ?? '',
        nodeCount: mainCirc?.nodes.length ?? 0,
        wireCount: mainCirc?.wires.length ?? 0,
        pushedToCanvas: pushed,
        ...(exportedCode ? { exportedCode, exportFormat } : {}),
      },
    );
  },

  async cs408_net_run_mini_internet(args) {
    assertOnlyKeys(args, [
      'presetId',
      'dslScript',
      'linkId',
      'mtu',
      'lossRate',
      'latencyMs',
      'linkUp',
      'nodeId',
      'command',
      'inspectNodeId',
      'pushToCanvas',
      'openPcap',
    ]);
    const sessionId = `agent-net-${Date.now().toString(36)}`;
    const dslScript = optionalString(args, 'dslScript', 4000);
    let topo;
    if (dslScript) {
      topo = parseMininetDsl(dslScript);
    } else {
      const presets = await netGetPresets();
      const pid =
        optionalString(args, 'presetId', 64) ?? 'mini-internet-two-lan';
      topo = presets.find((p) => p.id === pid) ?? presets[0];
    }
    let snap = await netResetSession(sessionId, topo);

    const linkId = optionalString(args, 'linkId', 64);
    if (linkId) {
      snap = await netUpdateLink(sessionId, linkId, {
        mtu: args.mtu !== undefined ? Number(args.mtu) : null,
        lossRate: args.lossRate !== undefined ? Number(args.lossRate) : null,
        latencyMs: args.latencyMs !== undefined ? Number(args.latencyMs) : null,
        up: typeof args.linkUp === 'boolean' ? args.linkUp : null,
      });
    }

    const command = optionalString(args, 'command', 240);
    const defaultHost =
      snap.topology.nodes.find((n) => n.kind === 'HOST')?.id ??
      snap.topology.nodes[0]?.id ??
      '';
    const nodeId = optionalString(args, 'nodeId', 64) ?? defaultHost;

    let cmdResult;
    if (command && nodeId) {
      cmdResult = await netRunCommand(sessionId, nodeId, command);
      snap = cmdResult.snapshot;
    }

    const inspectId = optionalString(args, 'inspectNodeId', 64) ?? nodeId;
    const inspected = inspectId
      ? await netInspectNode(sessionId, inspectId)
      : null;

    if (args.openPcap === true) {
      const b64 = await netExportPcap(sessionId, linkId);
      pushPcapToCaptureLab(b64, `Agent 实验 · ${snap.topology.name}`);
    } else if (args.pushToCanvas !== false) {
      pushNetLabToCanvas({
        topology: snap.topology as unknown as Record<string, unknown>,
        commandResult: cmdResult as unknown as
          Record<string, unknown> | undefined,
      });
    }

    return okResult(
      'cs408_net_run_mini_internet',
      'Rust 微型互联网协议栈仿真',
      cmdResult
        ? `${nodeId}$ ${cmdResult.command} -> ${cmdResult.ok ? '成功' : '失败'}（捕获 ${cmdResult.newTraces.length} 帧真实以太网包）`
        : `已加载微型互联网拓扑：${snap.topology.name}`,
      {
        topologyName: snap.topology.name,
        simTimeMs: snap.simTimeUs / 1000,
        totalFrames: snap.totalFrames,
        commandOutput: cmdResult?.stdout ?? null,
        ok: cmdResult?.ok ?? true,
        sampleHops: (cmdResult?.newTraces ?? snap.traces)
          .slice(0, 24)
          .map((t) => ({
            id: t.id,
            proto: t.protocol,
            from: t.fromNodeId,
            to: t.toNodeId,
            srcMac: t.srcMac,
            dstMac: t.dstMac,
            srcIp: t.srcIp,
            dstIp: t.dstIp,
            ttl: t.ttl,
            status: t.status,
            info: t.info,
          })),
        inspectedNode: inspected,
      },
    );
  },
};
