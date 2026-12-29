// ── 1. Physical Layer Line Coding & CRC Modulo-2 Checksum ──────────────────

export type LineCodingScheme = 'nrz' | 'manchester' | 'diff-manchester';

export interface LineCodeSegment {
  bitIndex: number;
  bit: 0 | 1;
  /** Two half-bit voltage levels: -1 (low) or +1 (high) */
  firstHalf: -1 | 1;
  secondHalf: -1 | 1;
}

export function encodeLineSignals(
  rawBits: string,
  scheme: LineCodingScheme,
): LineCodeSegment[] {
  const bits = rawBits
    .replace(/[^01]/g, '')
    .slice(0, 16)
    .split('')
    .map((c) => (c === '1' ? 1 : 0) as 0 | 1);

  const segments: LineCodeSegment[] = [];
  let prevLevel: -1 | 1 = 1;

  for (let i = 0; i < bits.length; i++) {
    const bit = bits[i];
    if (scheme === 'nrz') {
      const lvl: -1 | 1 = bit === 1 ? 1 : -1;
      segments.push({ bitIndex: i, bit, firstHalf: lvl, secondHalf: lvl });
      prevLevel = lvl;
    } else if (scheme === 'manchester') {
      // IEEE 802.3 Ethernet convention: 1 = Low->High, 0 = High->Low
      const firstHalf: -1 | 1 = bit === 1 ? -1 : 1;
      const secondHalf: -1 | 1 = bit === 1 ? 1 : -1;
      segments.push({ bitIndex: i, bit, firstHalf, secondHalf });
      prevLevel = secondHalf;
    } else {
      // Differential Manchester: 0 = transition at start of bit, 1 = no transition at start; always transition at mid-bit
      const firstHalf: -1 | 1 =
        bit === 0 ? (prevLevel === 1 ? -1 : 1) : prevLevel;
      const secondHalf: -1 | 1 = firstHalf === 1 ? -1 : 1;
      segments.push({ bitIndex: i, bit, firstHalf, secondHalf });
      prevLevel = secondHalf;
    }
  }
  return segments;
}

export interface CrcStep {
  pos: number;
  quotientBit: '0' | '1';
  windowBefore: string;
  xorWith: string;
  remainderAfter: string;
}

export interface CrcResult {
  dataBits: string;
  generator: string;
  degree: number;
  paddedData: string;
  fcs: string;
  transmittedFrame: string;
  steps: CrcStep[];
  receivedFrame: string;
  syndrome: string;
  errorDetected: boolean;
  flippedIndices: number[];
}

function mod2Divide(
  dividend: string,
  generator: string,
): {
  remainder: string;
  steps: CrcStep[];
} {
  const gLen = generator.length;
  const buf = dividend.split('');
  const steps: CrcStep[] = [];

  for (let i = 0; i <= buf.length - gLen; i++) {
    const windowBefore = buf.slice(i, i + gLen).join('');
    const qBit: '0' | '1' = buf[i] === '1' ? '1' : '0';
    const xorWith = qBit === '1' ? generator : '0'.repeat(gLen);
    if (qBit === '1') {
      for (let j = 0; j < gLen; j++) {
        buf[i + j] = buf[i + j] === generator[j] ? '0' : '1';
      }
    }
    steps.push({
      pos: i,
      quotientBit: qBit,
      windowBefore,
      xorWith,
      remainderAfter: buf.slice(i + 1, i + gLen).join(''),
    });
  }

  return {
    remainder: buf.slice(buf.length - (gLen - 1)).join(''),
    steps,
  };
}

export function computeCrcMod2(
  rawData: string,
  rawGenerator: string,
  flippedIndices: readonly number[] = [],
): CrcResult {
  const dataBits = rawData.replace(/[^01]/g, '') || '101001';
  let generator = rawGenerator.replace(/[^01]/g, '').replace(/^0+/, '');
  if (generator.length < 2) generator = '1101';
  const degree = generator.length - 1;
  const paddedData = dataBits + '0'.repeat(degree);
  const { remainder: fcs, steps } = mod2Divide(paddedData, generator);
  const transmittedFrame = dataBits + fcs;

  const rxChars = transmittedFrame.split('');
  const validFlips: number[] = [];
  for (const idx of flippedIndices) {
    if (idx >= 0 && idx < rxChars.length) {
      rxChars[idx] = rxChars[idx] === '1' ? '0' : '1';
      validFlips.push(idx);
    }
  }
  const receivedFrame = rxChars.join('');
  const rxCheck = mod2Divide(receivedFrame, generator);
  const errorDetected = rxCheck.remainder.includes('1');

  return {
    dataBits,
    generator,
    degree,
    paddedData,
    fcs,
    transmittedFrame,
    steps,
    receivedFrame,
    syndrome: rxCheck.remainder,
    errorDetected,
    flippedIndices: validFlips,
  };
}

// ── 2. Data Link Layer Sliding Window (Stop-and-Wait / GBN / SR) ───────────

export type SlidingProtocol = 'stop-wait' | 'gbn' | 'sr';

export interface SlidingWindowConfig {
  protocol: SlidingProtocol;
  totalFrames: number;
  windowSize: number; // Ws (for stop-wait forced to 1)
  seqBits: number; // k => mod 2^k
  /** 1-based send attempt numbers to drop as lost DATA frames */
  lostDataSeqs: number[];
  /** 1-based frame seqs whose first ACK is lost */
  lostAckSeqs: number[];
}

export interface SlidingWindowEvent {
  tick: number;
  kind:
    | 'send'
    | 'drop-data'
    | 'deliver'
    | 'buffer-ooo'
    | 'discard-ooo'
    | 'ack'
    | 'drop-ack'
    | 'timeout'
    | 'retransmit';
  seq: number;
  detail: string;
  senderBase: number;
  senderNext: number;
  senderWindowEnd: number;
  receiverBase: number;
  receiverBuffered: number[];
  ackedSeqs: number[];
}

export interface SlidingWindowResult {
  config: SlidingWindowConfig;
  effectiveWs: number;
  effectiveWr: number;
  seqSpace: number;
  windowInvariantOk: boolean;
  invariantNote: string;
  events: SlidingWindowEvent[];
  totalTransmissions: number;
  retransmissions: number;
  efficiencyPercent: number;
}

export function simulateSlidingWindow(
  config: SlidingWindowConfig,
): SlidingWindowResult {
  const seqSpace = 1 << Math.max(1, Math.min(5, config.seqBits));
  const totalFrames = Math.max(1, Math.min(12, config.totalFrames));
  const effectiveWs =
    config.protocol === 'stop-wait'
      ? 1
      : Math.max(1, Math.min(8, config.windowSize));
  const effectiveWr = config.protocol === 'sr' ? effectiveWs : 1;

  const windowInvariantOk =
    config.protocol === 'stop-wait'
      ? seqSpace >= 2
      : config.protocol === 'gbn'
        ? effectiveWs <= seqSpace - 1
        : effectiveWs + effectiveWr <= seqSpace;

  const invariantNote =
    config.protocol === 'stop-wait'
      ? `停等协议：Ws = Wr = 1，序号空间 2^${config.seqBits} = ${seqSpace} ≥ 2。`
      : config.protocol === 'gbn'
        ? `GBN 条件：Ws ≤ 2^k - 1（当前 ${effectiveWs} ${windowInvariantOk ? '≤' : '>'} ${seqSpace - 1}），接收窗口 Wr = 1。`
        : `SR 条件：Ws + Wr ≤ 2^k（当前 ${effectiveWs} + ${effectiveWr} ${windowInvariantOk ? '≤' : '>'} ${seqSpace}）。`;

  const dropDataOnce = new Set(config.lostDataSeqs);
  const dropAckOnce = new Set(config.lostAckSeqs);

  const events: SlidingWindowEvent[] = [];
  let senderBase = 0;
  let senderNext = 0;
  let receiverBase = 0;
  const receiverBuf = new Set<number>();
  const acked = new Set<number>();
  let tick = 0;
  let totalTransmissions = 0;
  let retransmissions = 0;

  const snap = (
    kind: SlidingWindowEvent['kind'],
    seq: number,
    detail: string,
  ) => {
    tick++;
    events.push({
      tick,
      kind,
      seq,
      detail,
      senderBase,
      senderNext,
      senderWindowEnd: Math.min(totalFrames - 1, senderBase + effectiveWs - 1),
      receiverBase,
      receiverBuffered: [...receiverBuf].sort((a, b) => a - b),
      ackedSeqs: [...acked].sort((a, b) => a - b),
    });
  };

  let guard = 0;
  while (senderBase < totalFrames && guard < 60) {
    guard++;
    // Fill sender window
    const batch: number[] = [];
    while (senderNext < totalFrames && senderNext - senderBase < effectiveWs) {
      const seq = senderNext;
      senderNext++;
      totalTransmissions++;
      batch.push(seq);
      snap(
        'send',
        seq,
        `发送数据帧 F${seq}（序号 ${seq % seqSpace}），发送窗口 [${senderBase}..${Math.min(totalFrames - 1, senderBase + effectiveWs - 1)}]`,
      );
    }

    // Deliver frames in this round
    const timedOutSeqs: number[] = [];
    for (const seq of batch) {
      if (dropDataOnce.has(seq)) {
        dropDataOnce.delete(seq);
        timedOutSeqs.push(seq);
        snap('drop-data', seq, `信道注入故障：数据帧 F${seq} 丢失！`);
        continue;
      }

      if (seq === receiverBase) {
        receiverBase++;
        if (config.protocol === 'sr') {
          while (receiverBuf.has(receiverBase)) {
            receiverBuf.delete(receiverBase);
            receiverBase++;
          }
        }
        snap(
          'deliver',
          seq,
          `接收端按序交付 F${seq}，接收窗口前沿推进至 ${receiverBase}`,
        );
        if (dropAckOnce.has(seq)) {
          dropAckOnce.delete(seq);
          timedOutSeqs.push(seq);
          snap('drop-ack', seq, `信道注入故障：ACK(${seq}) 确认帧丢失！`);
        } else {
          acked.add(seq);
          if (config.protocol === 'gbn') {
            for (let k = senderBase; k < receiverBase; k++) acked.add(k);
            senderBase = receiverBase;
            snap(
              'ack',
              seq,
              `收到累计确认 ACK(${receiverBase - 1})，发送窗口滑至基址 ${senderBase}`,
            );
          } else {
            while (acked.has(senderBase)) senderBase++;
            snap(
              'ack',
              seq,
              `收到独立确认 ACK(${seq})，发送窗口基址推进至 ${senderBase}`,
            );
          }
        }
      } else if (seq > receiverBase) {
        if (config.protocol === 'sr' && seq < receiverBase + effectiveWr) {
          receiverBuf.add(seq);
          snap(
            'buffer-ooo',
            seq,
            `SR 接收端缓存失序帧 F${seq}，发送选择确认 ACK(${seq})`,
          );
          if (dropAckOnce.has(seq)) {
            dropAckOnce.delete(seq);
            timedOutSeqs.push(seq);
            snap('drop-ack', seq, `信道注入故障：SR ACK(${seq}) 丢失！`);
          } else {
            acked.add(seq);
            snap(
              'ack',
              seq,
              `发送端标记 F${seq} 已确认（等待基址 F${senderBase}）`,
            );
          }
        } else {
          snap(
            'discard-ooo',
            seq,
            `GBN 接收端期望 F${receiverBase}，丢弃失序帧 F${seq}，重发重复 ACK(${Math.max(0, receiverBase - 1)})`,
          );
        }
      }
    }

    // Handle timeouts / retransmissions if window stalled
    if (
      senderBase < totalFrames &&
      (timedOutSeqs.length > 0 ||
        senderNext - senderBase >= effectiveWs ||
        senderNext >= totalFrames)
    ) {
      if (config.protocol === 'gbn') {
        const lostBase = senderBase;
        snap(
          'timeout',
          lostBase,
          `定时器超时：F${lostBase} 未被确认，GBN 回退 N 帧（重传 F${lostBase}..F${senderNext - 1}）`,
        );
        const oldNext = senderNext;
        senderNext = lostBase;
        retransmissions += oldNext - lostBase;
      } else if (config.protocol === 'sr') {
        const unacked = [];
        for (let k = senderBase; k < senderNext; k++) {
          if (!acked.has(k)) unacked.push(k);
        }
        for (const u of unacked) {
          snap(
            'timeout',
            u,
            `SR 独立定时器超时：仅选择重传 F${u}（已缓存帧无需重传）`,
          );
          totalTransmissions++;
          retransmissions++;
          snap('retransmit', u, `选择重传 F${u}`);
          if (u === receiverBase) {
            receiverBase++;
            while (receiverBuf.has(receiverBase)) {
              receiverBuf.delete(receiverBase);
              receiverBase++;
            }
          } else if (u > receiverBase) {
            receiverBuf.add(u);
          }
          acked.add(u);
          while (acked.has(senderBase)) senderBase++;
          snap(
            'ack',
            u,
            `重传 F${u} 成功确认，发送基址滑至 ${senderBase}，接收前沿 ${receiverBase}`,
          );
        }
      } else {
        // stop-wait
        const retrySeq = senderBase;
        snap('timeout', retrySeq, `停等超时：重传 F${retrySeq}`);
        senderNext = retrySeq;
        retransmissions++;
      }
    }
  }

  const efficiencyPercent =
    totalTransmissions > 0 ? (totalFrames / totalTransmissions) * 100 : 100;

  return {
    config,
    effectiveWs,
    effectiveWr,
    seqSpace,
    windowInvariantOk,
    invariantNote,
    events,
    totalTransmissions,
    retransmissions,
    efficiencyPercent,
  };
}

// ── 3. Network Layer: CIDR Longest-Prefix Match, IPv4 Fragmentation, RIP/OSPF

export function ipToUint32(ip: string): number | null {
  const parts = ip.trim().split('.');
  if (parts.length !== 4) return null;
  let out = 0;
  for (const p of parts) {
    if (!/^\d+$/.test(p)) return null;
    const n = Number(p);
    if (n < 0 || n > 255) return null;
    out = ((out << 8) | n) >>> 0;
  }
  return out;
}

export function uint32ToIp(val: number): string {
  const u = val >>> 0;
  return `${(u >>> 24) & 255}.${(u >>> 16) & 255}.${(u >>> 8) & 255}.${u & 255}`;
}

export function maskFromPrefix(prefixLen: number): number {
  if (prefixLen <= 0) return 0;
  if (prefixLen >= 32) return 0xffffffff;
  return (0xffffffff << (32 - prefixLen)) >>> 0;
}

export interface RouteTableEntry {
  id: string;
  cidr: string; // e.g. "202.114.18.0/24"
  nextHop: string;
  iface: string;
}

export interface CidrMatchRow {
  entry: RouteTableEntry;
  prefixLen: number;
  maskIp: string;
  networkIp: string;
  destMaskedIp: string;
  matched: boolean;
  isWinner: boolean;
}

export interface CidrLookupResult {
  destIp: string;
  destBinary: string;
  valid: boolean;
  rows: CidrMatchRow[];
  winner: CidrMatchRow | null;
}

export function analyzeCidrRoute(
  destIp: string,
  routes: ReadonlyArray<RouteTableEntry>,
): CidrLookupResult {
  const destNum = ipToUint32(destIp);
  if (destNum === null) {
    return { destIp, destBinary: '', valid: false, rows: [], winner: null };
  }
  const destBinary = [24, 16, 8, 0]
    .map((s) => ((destNum >>> s) & 255).toString(2).padStart(8, '0'))
    .join('.');

  const rows: CidrMatchRow[] = routes.map((entry) => {
    const [netStr, lenStr] = entry.cidr.split('/');
    const prefixLen = Math.max(0, Math.min(32, Number(lenStr ?? 0)));
    const netNum = ipToUint32(netStr ?? '0.0.0.0') ?? 0;
    const mask = maskFromPrefix(prefixLen);
    const maskedNet = (netNum & mask) >>> 0;
    const maskedDest = (destNum & mask) >>> 0;
    return {
      entry,
      prefixLen,
      maskIp: uint32ToIp(mask),
      networkIp: uint32ToIp(maskedNet),
      destMaskedIp: uint32ToIp(maskedDest),
      matched: maskedDest === maskedNet,
      isWinner: false,
    };
  });

  let best: CidrMatchRow | null = null;
  for (const r of rows) {
    if (!r.matched) continue;
    if (!best || r.prefixLen > best.prefixLen) {
      best = r;
    }
  }
  if (best) best.isWinner = true;

  return { destIp, destBinary, valid: true, rows, winner: best };
}

export interface Ipv4Fragment {
  index: number;
  totalLength: number;
  headerLength: number;
  payloadLength: number;
  mf: 0 | 1;
  df: 0 | 1;
  offsetBytes: number;
  offsetField: number; // offsetBytes / 8
  byteRange: string;
}

export function fragmentIpv4Packet(
  totalLength: number,
  mtu: number,
  headerLength = 20,
): {
  ok: boolean;
  error?: string;
  originalPayload: number;
  maxDataPerFrag: number;
  fragments: Ipv4Fragment[];
} {
  const hdr = Math.max(20, Math.floor(headerLength / 4) * 4);
  const originalPayload = Math.max(0, totalLength - hdr);
  const rawMax = mtu - hdr;
  if (rawMax < 8) {
    return {
      ok: false,
      error: `MTU (${mtu}B) 过小，减去首部 ${hdr}B 后不足 8B 对齐单位。`,
      originalPayload,
      maxDataPerFrag: 0,
      fragments: [],
    };
  }
  const maxDataPerFrag = Math.floor(rawMax / 8) * 8;
  const fragments: Ipv4Fragment[] = [];

  if (originalPayload === 0 || totalLength <= mtu) {
    fragments.push({
      index: 1,
      totalLength,
      headerLength: hdr,
      payloadLength: originalPayload,
      mf: 0,
      df: 0,
      offsetBytes: 0,
      offsetField: 0,
      byteRange: `0..${Math.max(0, originalPayload - 1)}`,
    });
  } else {
    let offset = 0;
    let idx = 1;
    while (offset < originalPayload) {
      const remaining = originalPayload - offset;
      const chunk = remaining > maxDataPerFrag ? maxDataPerFrag : remaining;
      const mf: 0 | 1 = offset + chunk < originalPayload ? 1 : 0;
      fragments.push({
        index: idx++,
        totalLength: hdr + chunk,
        headerLength: hdr,
        payloadLength: chunk,
        mf,
        df: 0,
        offsetBytes: offset,
        offsetField: offset / 8,
        byteRange: `${offset}..${offset + chunk - 1}`,
      });
      offset += chunk;
    }
  }

  return { ok: true, originalPayload, maxDataPerFrag, fragments };
}

export interface NetRouterNode {
  id: string;
  label: string;
  x: number;
  y: number;
}

export interface NetRouterLink {
  id: string;
  a: string;
  b: string;
  cost: number;
  up: boolean;
}

export interface OspfStep {
  step: number;
  picked: string;
  dist: Record<string, number>;
  prev: Record<string, string | null>;
  visited: string[];
  note: string;
}

export interface RipRound {
  round: number;
  tables: Record<string, Record<string, { dist: number; nextHop: string }>>;
  changed: boolean;
}

export const DEFAULT_ROUTER_NODES: ReadonlyArray<NetRouterNode> = [
  { id: 'R1', label: 'R1 (源)', x: 64, y: 120 },
  { id: 'R2', label: 'R2', x: 210, y: 44 },
  { id: 'R3', label: 'R3', x: 210, y: 196 },
  { id: 'R4', label: 'R4', x: 376, y: 44 },
  { id: 'R5', label: 'R5', x: 376, y: 196 },
  { id: 'R6', label: 'R6 (目的)', x: 520, y: 120 },
];

export const DEFAULT_ROUTER_LINKS: ReadonlyArray<NetRouterLink> = [
  { id: 'l12', a: 'R1', b: 'R2', cost: 2, up: true },
  { id: 'l13', a: 'R1', b: 'R3', cost: 5, up: true },
  { id: 'l23', a: 'R2', b: 'R3', cost: 2, up: true },
  { id: 'l24', a: 'R2', b: 'R4', cost: 6, up: true },
  { id: 'l35', a: 'R3', b: 'R5', cost: 3, up: true },
  { id: 'l45', a: 'R4', b: 'R5', cost: 1, up: true },
  { id: 'l46', a: 'R4', b: 'R6', cost: 4, up: true },
  { id: 'l56', a: 'R5', b: 'R6', cost: 5, up: true },
];

export function runOspfDijkstra(
  nodes: ReadonlyArray<NetRouterNode>,
  links: ReadonlyArray<NetRouterLink>,
  sourceId = 'R1',
): {
  steps: OspfStep[];
  finalDist: Record<string, number>;
  finalPrev: Record<string, string | null>;
  spfEdges: Array<[string, string]>;
} {
  const INF = 9999;
  const dist: Record<string, number> = {};
  const prev: Record<string, string | null> = {};
  for (const n of nodes) {
    dist[n.id] = n.id === sourceId ? 0 : INF;
    prev[n.id] = null;
  }

  const visited = new Set<string>();
  const steps: OspfStep[] = [];

  for (let iter = 0; iter < nodes.length; iter++) {
    let best: string | null = null;
    for (const n of nodes) {
      if (visited.has(n.id)) continue;
      if (best === null || dist[n.id] < dist[best]) {
        best = n.id;
      }
    }
    if (!best || dist[best] >= INF) break;
    visited.add(best);

    const relaxed: string[] = [];
    for (const l of links) {
      if (!l.up) continue;
      const nb = l.a === best ? l.b : l.b === best ? l.a : null;
      if (!nb || visited.has(nb)) continue;
      const cand = dist[best] + l.cost;
      if (cand < dist[nb]) {
        dist[nb] = cand;
        prev[nb] = best;
        relaxed.push(`${nb}=${cand}`);
      }
    }

    steps.push({
      step: iter + 1,
      picked: best,
      dist: { ...dist },
      prev: { ...prev },
      visited: [...visited],
      note:
        relaxed.length > 0
          ? `选定最小代价节点 ${best} (d=${dist[best]})，松弛更新：${relaxed.join('，')}`
          : `选定最小代价节点 ${best} (d=${dist[best]})，无更短路径更新`,
    });
  }

  const spfEdges: Array<[string, string]> = [];
  for (const [node, parent] of Object.entries(prev)) {
    if (parent) spfEdges.push([parent, node]);
  }

  return { steps, finalDist: dist, finalPrev: prev, spfEdges };
}

export function runRipBellmanFord(
  nodes: ReadonlyArray<NetRouterNode>,
  links: ReadonlyArray<NetRouterLink>,
): RipRound[] {
  const MAX_HOPS = 16; // RIP infinity
  const tables: Record<
    string,
    Record<string, { dist: number; nextHop: string }>
  > = {};

  for (const n of nodes) {
    tables[n.id] = {};
    for (const dst of nodes) {
      tables[n.id][dst.id] = {
        dist: n.id === dst.id ? 0 : MAX_HOPS,
        nextHop: n.id === dst.id ? '直连' : '—',
      };
    }
  }
  for (const l of links) {
    if (!l.up) continue;
    tables[l.a][l.b] = { dist: 1, nextHop: l.b };
    tables[l.b][l.a] = { dist: 1, nextHop: l.a };
  }

  const cloneTables = () =>
    Object.fromEntries(
      Object.entries(tables).map(([r, t]) => [
        r,
        Object.fromEntries(Object.entries(t).map(([d, v]) => [d, { ...v }])),
      ]),
    );

  const rounds: RipRound[] = [
    { round: 0, tables: cloneTables(), changed: true },
  ];

  for (let round = 1; round <= 8; round++) {
    let changed = false;
    const prevSnap = cloneTables();

    for (const l of links) {
      if (!l.up) continue;
      for (const [u, v] of [
        [l.a, l.b],
        [l.b, l.a],
      ]) {
        for (const dst of nodes) {
          const adv = prevSnap[v][dst.id].dist;
          const cand = Math.min(MAX_HOPS, adv + 1);
          if (cand < tables[u][dst.id].dist) {
            tables[u][dst.id] = { dist: cand, nextHop: v };
            changed = true;
          }
        }
      }
    }

    rounds.push({ round, tables: cloneTables(), changed });
    if (!changed) break;
  }

  return rounds;
}

// ── 4. Transport Layer: TCP Congestion Control (Reno vs Tahoe) & Handshake ─

export type TcpCongestionVariant = 'reno' | 'tahoe';
export type TcpFaultKind = 'timeout' | 'triple-dup-ack';

export interface TcpCongestionPoint {
  rtt: number;
  cwnd: number;
  ssthresh: number;
  effectiveWin: number;
  phase: '慢开始' | '拥塞避免' | '快恢复 (Reno)' | '超时重置';
  event: string;
}

export function simulateTcpCongestion(params: {
  variant: TcpCongestionVariant;
  initialSsthresh: number;
  rwnd: number;
  maxRtt: number;
  faults: Record<number, TcpFaultKind>;
}): TcpCongestionPoint[] {
  const { variant, rwnd, maxRtt, faults } = params;
  let cwnd = 1;
  let ssthresh = Math.max(2, params.initialSsthresh);
  const points: TcpCongestionPoint[] = [];

  for (let rtt = 1; rtt <= maxRtt; rtt++) {
    const fault = faults[rtt];
    const phase: TcpCongestionPoint['phase'] =
      cwnd < ssthresh ? '慢开始' : '拥塞避免';
    const event =
      cwnd < ssthresh
        ? `cwnd (${cwnd}) < ssthresh (${ssthresh})，指数增长`
        : `cwnd (${cwnd}) ≥ ssthresh (${ssthresh})，线性 +1 拥塞避免`;

    points.push({
      rtt,
      cwnd,
      ssthresh,
      effectiveWin: Math.min(cwnd, rwnd),
      phase,
      event:
        fault === 'timeout'
          ? `发生 RTO 超时！下一轮 ssthresh = ⌊${cwnd}/2⌋ = ${Math.max(2, Math.floor(cwnd / 2))}，cwnd 归 1`
          : fault === 'triple-dup-ack'
            ? variant === 'reno'
              ? `收到 3 个重复 ACK！Reno 快重传 + 快恢复：ssthresh = cwnd = ${Math.max(2, Math.floor(cwnd / 2))}`
              : `收到 3 个重复 ACK！Tahoe 无快恢复：ssthresh = ${Math.max(2, Math.floor(cwnd / 2))}，cwnd 归 1`
            : event,
    });

    // Advance state for next RTT
    if (fault === 'timeout') {
      ssthresh = Math.max(2, Math.floor(cwnd / 2));
      cwnd = 1;
    } else if (fault === 'triple-dup-ack') {
      ssthresh = Math.max(2, Math.floor(cwnd / 2));
      cwnd = variant === 'reno' ? ssthresh : 1;
    } else if (cwnd < ssthresh) {
      cwnd = Math.min(ssthresh, cwnd * 2);
    } else {
      cwnd = cwnd + 1;
    }
  }

  return points;
}

export interface TcpHandshakeStep {
  step: number;
  dir: 'C->S' | 'S->C';
  flags: string;
  seq: string;
  ack: string;
  clientState: string;
  serverState: string;
  note: string;
}

export const TCP_HANDSHAKE_STEPS: ReadonlyArray<TcpHandshakeStep> = [
  {
    step: 1,
    dir: 'C->S',
    flags: 'SYN=1',
    seq: 'seq = x (100)',
    ack: '—',
    clientState: 'SYN-SENT',
    serverState: 'LISTEN',
    note: '客户端发送同步报文，消耗 1 个序号，不携带应用层数据。',
  },
  {
    step: 2,
    dir: 'S->C',
    flags: 'SYN=1, ACK=1',
    seq: 'seq = y (300)',
    ack: 'ack = x+1 (101)',
    clientState: 'SYN-SENT',
    serverState: 'SYN-RCVD',
    note: '服务端同意连接并分配内核缓存与变量，同样消耗 1 个序号。',
  },
  {
    step: 3,
    dir: 'C->S',
    flags: 'ACK=1',
    seq: 'seq = x+1 (101)',
    ack: 'ack = y+1 (301)',
    clientState: 'ESTABLISHED',
    serverState: 'ESTABLISHED',
    note: '第三次握手可携带数据；防止已失效的旧 SYN 报文突然到达服务端造成资源浪费。',
  },
];

export const TCP_TEARDOWN_STEPS: ReadonlyArray<TcpHandshakeStep> = [
  {
    step: 1,
    dir: 'C->S',
    flags: 'FIN=1, ACK=1',
    seq: 'seq = u (500)',
    ack: 'ack = v (800)',
    clientState: 'FIN-WAIT-1',
    serverState: 'ESTABLISHED',
    note: '客户端主动关闭发送通道（FIN 消耗 1 个序号），仍可继续接收服务端数据。',
  },
  {
    step: 2,
    dir: 'S->C',
    flags: 'ACK=1',
    seq: 'seq = v (800)',
    ack: 'ack = u+1 (501)',
    clientState: 'FIN-WAIT-2',
    serverState: 'CLOSE-WAIT',
    note: '进入半关闭状态：服务端确认收到 FIN，但仍可把剩余数据发完。',
  },
  {
    step: 3,
    dir: 'S->C',
    flags: 'FIN=1, ACK=1',
    seq: 'seq = w (860)',
    ack: 'ack = u+1 (501)',
    clientState: 'FIN-WAIT-2',
    serverState: 'LAST-ACK',
    note: '服务端发完最后 60B 数据后，发送 FIN 请求关闭反向通道。',
  },
  {
    step: 4,
    dir: 'C->S',
    flags: 'ACK=1',
    seq: 'seq = u+1 (501)',
    ack: 'ack = w+1 (861)',
    clientState: 'TIME-WAIT (2MSL)',
    serverState: 'CLOSED',
    note: '客户端等待 2MSL（确保最后 ACK 丢失时能重传，且让本连接旧报文段从网络中消逝）后进入 CLOSED。',
  },
];

export interface EncapsulationLayer {
  layer: string;
  pdu: string;
  headerSize: string;
  fields: Array<{ name: string; value: string }>;
}

export const FULL_STACK_ENCAPSULATION: ReadonlyArray<EncapsulationLayer> = [
  {
    layer: 'L5 应用层',
    pdu: 'HTTP 请求报文',
    headerSize: '可变',
    fields: [
      { name: 'Method', value: 'GET /408-lab HTTP/1.1' },
      { name: 'Host', value: 'seamind.local' },
      { name: 'Connection', value: 'keep-alive' },
    ],
  },
  {
    layer: 'L4 传输层',
    pdu: 'TCP 报文段',
    headerSize: '20 B (固定)',
    fields: [
      { name: '源/目的端口', value: '52418 → 443' },
      { name: 'Seq / Ack', value: 'seq=101, ack=301' },
      { name: '标志位', value: 'PSH=1, ACK=1' },
      { name: '接收窗口 rwnd', value: '64240 B' },
    ],
  },
  {
    layer: 'L3 网络层',
    pdu: 'IPv4 数据报',
    headerSize: '20 B (IHL=5)',
    fields: [
      { name: '源/目的 IP', value: '192.168.1.10 → 93.184.216.34' },
      { name: 'TTL / 协议', value: 'TTL=64, Proto=6 (TCP)' },
      { name: '标识 / 分片', value: 'ID=0x4A12, DF=1, Offset=0' },
    ],
  },
  {
    layer: 'L2 数据链路层',
    pdu: 'Ethernet II 帧',
    headerSize: '14 B 头 + 4 B FCS',
    fields: [
      { name: '目的 MAC (下一跳网关)', value: '00:1A:2B:3C:4D:01 (逐跳改写)' },
      { name: '源 MAC', value: 'A4:5E:60:C1:88:09' },
      { name: 'EtherType / FCS', value: '0x0800 (IPv4) + CRC-32' },
    ],
  },
  {
    layer: 'L1 物理层',
    pdu: '比特流 + 前导码',
    headerSize: '8 B 前导/SFD',
    fields: [
      { name: '前导码', value: '7B 10101010 + 1B 10101011' },
      { name: '编码调制', value: '曼彻斯特 / 4B5B / PAM-5 电信号' },
    ],
  },
];
