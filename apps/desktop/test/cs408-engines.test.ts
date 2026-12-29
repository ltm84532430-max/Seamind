import { describe, expect, it } from 'vitest';
import {
  create4BitAdderCircuit,
  createDffShiftCircuit,
  createFullAdderCircuit,
  createNandXorCircuit,
  evaluateCircuit,
  generateTruthTable,
  portKey,
  stepLogicCircuit,
} from '../src/cs408/engines/logic-sim';
import {
  dissectIeee754,
  encodeInteger,
  floatToUint32,
  runAlu,
  runBoothMultiplication,
  traceFloatAddition,
} from '../src/cs408/engines/alu-ieee754';
import {
  CPU_PROGRAM_PRESETS,
  simulateRv32Program,
} from '../src/cs408/engines/cpu-sim';
import {
  CACHE_PRESETS,
  parseCacheAccessTrace,
  simulateCache,
} from '../src/cs408/engines/cache-sim';
import { resolveStudioNodeIcon } from '../src/terminal/engineering-studio/node-icons';

describe('CS408 Phase 1 Engines (CO Hardware Stack)', () => {
  it('simulates combinational logic gates, 4-NAND XOR truth table, 4-bit RCA, and rising-edge D-FF', () => {
    // 1. Full adder truth table (8 rows)
    const fa = createFullAdderCircuit();
    const faTable = generateTruthTable(fa);
    expect(faTable.rows).toHaveLength(8);
    // 1 + 1 + 1 => Sum=1, Cout=1
    expect(faTable.rows[7].outputBits).toEqual([1, 1]);
    // 1 + 1 + 0 => Sum=0, Cout=1
    expect(faTable.rows[6].outputBits).toEqual([0, 1]);

    // 2. 4-NAND XOR equivalence
    const nandXor = createNandXorCircuit();
    const xorTable = generateTruthTable(nandXor);
    expect(xorTable.rows.map((r) => r.outputBits[0])).toEqual([0, 1, 1, 0]);

    // 3. 4-bit Ripple Carry Adder: 7 (0111) + 9 (1001) = 16 => S=0000, Cout=1
    const rca = create4BitAdderCircuit();
    const with7Plus9 = {
      ...rca,
      nodes: rca.nodes.map((n) => {
        if (n.id === 'b3') return { ...n, state: 1 as const };
        if (n.id === 'b2') return { ...n, state: 0 as const };
        if (n.id === 'b1') return { ...n, state: 0 as const };
        if (n.id === 'b0') return { ...n, state: 1 as const };
        return n;
      }),
    };
    const ev = evaluateCircuit(with7Plus9);
    expect(ev.converged).toBe(true);
    expect(ev.portValues[portKey('s0', 'in')]).toBe(0);
    expect(ev.portValues[portKey('s1', 'in')]).toBe(0);
    expect(ev.portValues[portKey('s2', 'in')]).toBe(0);
    expect(ev.portValues[portKey('s3', 'in')]).toBe(0);
    expect(ev.portValues[portKey('cout', 'in')]).toBe(1);

    // 4. D-FF 2-bit shift register: D_in=1, tick rising edge -> Q0=1, Q1=0; falling -> hold; next rising -> Q0=1, Q1=1
    let shift = createDffShiftCircuit();
    shift = stepLogicCircuit(shift, true); // CLK 0 -> 1 (rising)
    let evShift = evaluateCircuit(shift);
    expect(evShift.portValues[portKey('outQ0', 'in')]).toBe(1);
    expect(evShift.portValues[portKey('outQ1', 'in')]).toBe(0);
    shift = stepLogicCircuit(shift, true); // CLK 1 -> 0 (falling)
    shift = stepLogicCircuit(shift, true); // CLK 0 -> 1 (rising)
    evShift = evaluateCircuit(shift);
    expect(evShift.portValues[portKey('outQ0', 'in')]).toBe(1);
    expect(evShift.portValues[portKey('outQ1', 'in')]).toBe(1);
  });

  it('computes twos complement, ALU overflow flags, Booth multiplication, and IEEE 754 bit dissection', () => {
    const enc = encodeInteger(-128, 8);
    expect(enc.twosComp).toBe('10000000');
    expect(enc.signMag).toBe('无法表示');
    expect(enc.excessBias).toBe('00000000');

    // Positive overflow: 100 + 50 in 8-bit signed => OF=1, doubleSign=01
    const ovf = runAlu(100, 50, 'ADD', 8);
    expect(ovf.flags.OF).toBe(1);
    expect(ovf.doubleSignResult).toBe('01');
    expect(ovf.resultSigned).toBe(-106);

    // Booth multiplication: -5 * 3 = -15 in 4-bit => 8-bit twos complement 11110001
    const booth = runBoothMultiplication(-5, 3, 4);
    expect(booth.productSigned).toBe(-15);
    expect(booth.productBits).toBe('11110001');

    // IEEE 754: -0.75 => 0xBF400000 (S=1, E=126 (01111110), M=100...0)
    const f = dissectIeee754(floatToUint32(-0.75));
    expect(f.hex).toBe('0xBF400000');
    expect(f.signBit).toBe(1);
    expect(f.rawExp).toBe(126);
    expect(f.unbiasedExp).toBe(-1);
    expect(f.classification).toBe('normal');

    // Subnormal & NaN detection
    expect(dissectIeee754(0x00000001).classification).toBe('subnormal');
    expect(dissectIeee754(0x7fc00001).classification).toBe('nan');

    // Floating-point addition alignment steps
    const addTrace = traceFloatAddition(12.5, -0.375);
    expect(addTrace.sum.value).toBeCloseTo(12.125, 5);
    expect(addTrace.steps).toHaveLength(5);
  });

  it('assembles and runs RV32I presets with accurate 5-stage pipeline forwarding and hazard counts', () => {
    // 1. Array sum preset: 10+20+30+40 = 100 stored in a0 (x10) and mem[0x1010]
    const arraySum = CPU_PROGRAM_PRESETS.find((p) => p.id === 'array-sum')!;
    const sumRes = simulateRv32Program(arraySum.code, {
      forwarding: true,
      branchPredict: 'predict-not-taken',
    });
    expect(sumRes.ok).toBe(true);
    const lastStep = sumRes.steps[sumRes.steps.length - 1];
    expect(lastStep.regs[10]).toBe(100); // a0
    expect(lastStep.memory[0x1010]).toBe(100);
    expect(sumRes.pipeline.flushCount).toBeGreaterThan(0);

    // 2. RAW + Load-Use preset: enabling forwarding reduces stalls & cycles significantly
    const rawPreset = CPU_PROGRAM_PRESETS.find((p) => p.id === 'raw-load-use')!;
    const withFwd = simulateRv32Program(rawPreset.code, { forwarding: true });
    const noFwd = simulateRv32Program(rawPreset.code, { forwarding: false });
    expect(withFwd.ok).toBe(true);
    expect(noFwd.ok).toBe(true);
    expect(withFwd.pipeline.forwardCount).toBeGreaterThan(0);
    expect(withFwd.pipeline.stallCount).toBeLessThan(noFwd.pipeline.stallCount);
    expect(withFwd.pipeline.totalCycles).toBeLessThan(
      noFwd.pipeline.totalCycles,
    );

    // 3. Stack subroutine call: double_plus(9) = 2*9 + 5 = 23
    const stackPreset = CPU_PROGRAM_PRESETS.find((p) => p.id === 'stack-call')!;
    const stackRes = simulateRv32Program(stackPreset.code);
    expect(stackRes.ok).toBe(true);
    const stackEnd = stackRes.steps[stackRes.steps.length - 1];
    expect(stackEnd.regs[10]).toBe(23);
    expect(stackEnd.memory[0x1000]).toBe(23);
    expect(stackEnd.regs[2]).toBe(0x2000); // sp cleanly restored
  });

  it('simulates direct-mapped thrashing vs 2-way LRU cache and dirty write-backs accurately', () => {
    const thrash = CACHE_PRESETS.find((p) => p.id === 'direct-thrashing')!;
    const ops = parseCacheAccessTrace(thrash.trace);

    const directSim = simulateCache(thrash.config, ops);
    expect(directSim.hits).toBe(0);
    expect(directSim.misses).toBe(8);
    expect(directSim.hitRate).toBe(0);

    const twoWaySim = simulateCache(
      { ...thrash.config, mapping: 'set-assoc', associativity: 2 },
      ops,
    );
    expect(twoWaySim.hits).toBe(6);
    expect(twoWaySim.misses).toBe(2);
    expect(twoWaySim.hitRate).toBe(75);

    // 2-way LRU with write-back triggers dirty write-back on eviction
    const wbPreset = CACHE_PRESETS.find((p) => p.id === '2way-lru-wb')!;
    const wbSim = simulateCache(
      wbPreset.config,
      parseCacheAccessTrace(wbPreset.trace),
    );
    expect(wbSim.writeBacks).toBeGreaterThanOrEqual(1);
    expect(wbSim.geometry.tagBits).toBe(6);
    expect(wbSim.geometry.indexBits).toBe(2);
    expect(wbSim.geometry.offsetBits).toBe(4);
  });

  it('resolves new 408 hardware, network, and OS kernel icons in Engineering Studio', () => {
    expect(resolveStudioNodeIcon({ title: '4 位全加器逻辑门' }).id).toBe(
      'logic-gate',
    );
    expect(resolveStudioNodeIcon({ title: '5 级流水线 CPU' }).id).toBe('cpu');
    expect(resolveStudioNodeIcon({ title: 'L1 组相联 Cache' }).id).toBe(
      'cache',
    );
    expect(resolveStudioNodeIcon({ title: 'OSPF 三层路由器' }).id).toBe(
      'router',
    );
    expect(resolveStudioNodeIcon({ title: '二层交换机 MAC 转发' }).id).toBe(
      'switch',
    );
    expect(resolveStudioNodeIcon({ title: 'MMU 多级页表与 TLB' }).id).toBe(
      'mmu',
    );
    expect(resolveStudioNodeIcon({ title: 'PV 信号量互斥锁' }).id).toBe(
      'semaphore',
    );
  });
});

import {
  analyzeCidrRoute,
  computeCrcMod2,
  DEFAULT_ROUTER_LINKS,
  DEFAULT_ROUTER_NODES,
  encodeLineSignals,
  fragmentIpv4Packet,
  runOspfDijkstra,
  runRipBellmanFord,
  simulateSlidingWindow,
  simulateTcpCongestion,
} from '../src/cs408/engines/net-sim';
import {
  computeUnixInodeCapacity,
  createProducerConsumerState,
  DEFAULT_BANKERS_INPUT,
  DEFAULT_OS_PROCESSES,
  runBankersSafety,
  simulateCpuScheduling,
  simulateDiskScheduling,
  simulatePageReplacement,
  stepSyncThread,
  tryBankersRequest,
} from '../src/cs408/engines/os-sim';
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
} from '../src/cs408/engines/ds-sim';
import { executeAgentTool } from '../src/agent/tools/registry';
import { createFallbackTerminalCapabilities } from '../src/agent/tools/terminal-bridge';

describe('CS408 Phase 2-4 Engines (CN, OS, DS) & MCP Tools', () => {
  it('simulates CN line coding, CRC error detection, GBN vs SR loss recovery, CIDR/IPv4, OSPF/RIP, and TCP Reno vs Tahoe', () => {
    const man = encodeLineSignals('101', 'manchester');
    expect(man).toHaveLength(3);
    expect([man[0].firstHalf, man[0].secondHalf]).toEqual([-1, 1]);

    // CRC-3 (G=1101) clean vs 1-bit flip
    const crcClean = computeCrcMod2('101001', '1101', []);
    expect(crcClean.fcs).toBe('001');
    expect(crcClean.errorDetected).toBe(false);
    const crcFlip = computeCrcMod2('101001', '1101', [2]);
    expect(crcFlip.errorDetected).toBe(true);

    // GBN retransmits more frames than SR on single frame loss
    const gbn = simulateSlidingWindow({
      protocol: 'gbn',
      totalFrames: 6,
      windowSize: 4,
      seqBits: 3,
      lostDataSeqs: [1],
      lostAckSeqs: [],
    });
    const sr = simulateSlidingWindow({
      protocol: 'sr',
      totalFrames: 6,
      windowSize: 4,
      seqBits: 3,
      lostDataSeqs: [1],
      lostAckSeqs: [],
    });
    expect(gbn.windowInvariantOk).toBe(true);
    expect(sr.windowInvariantOk).toBe(true);
    expect(sr.retransmissions).toBe(1);
    expect(gbn.retransmissions).toBeGreaterThan(sr.retransmissions);

    // CIDR longest-prefix match
    const cidr = analyzeCidrRoute('202.114.18.210', [
      { id: '1', cidr: '202.114.18.0/24', nextHop: 'A', iface: 'e0' },
      { id: '2', cidr: '202.114.18.192/26', nextHop: 'B', iface: 'e1' },
      { id: '3', cidr: '0.0.0.0/0', nextHop: 'C', iface: 'e2' },
    ]);
    expect(cidr.winner?.entry.cidr).toBe('202.114.18.192/26');

    // IPv4 fragmentation (408 classic 3820B over MTU 1420B -> 1400 + 1400 + 1000 payload)
    const frag = fragmentIpv4Packet(3820, 1420, 20);
    expect(frag.ok).toBe(true);
    expect(frag.fragments).toHaveLength(3);
    expect(frag.fragments.map((f) => f.offsetField)).toEqual([0, 175, 350]);
    expect(frag.fragments.map((f) => f.mf)).toEqual([1, 1, 0]);

    // OSPF & RIP shortest paths
    const ospf = runOspfDijkstra(
      DEFAULT_ROUTER_NODES,
      DEFAULT_ROUTER_LINKS,
      'R1',
    );
    expect(ospf.finalDist.R6).toBe(12); // R1->R2(2)->R3(4)->R5(7)->R4(8)->R6(12)
    const rip = runRipBellmanFord(DEFAULT_ROUTER_NODES, DEFAULT_ROUTER_LINKS);
    expect(rip[rip.length - 1].tables.R1.R6.dist).toBe(3);

    // TCP Reno vs Tahoe on 3-Dup-ACK at RTT=6 (cwnd=16 -> Reno drops to 8, Tahoe resets to 1)
    const reno = simulateTcpCongestion({
      variant: 'reno',
      initialSsthresh: 16,
      rwnd: 32,
      maxRtt: 8,
      faults: { 5: 'triple-dup-ack' },
    });
    const tahoe = simulateTcpCongestion({
      variant: 'tahoe',
      initialSsthresh: 16,
      rwnd: 32,
      maxRtt: 8,
      faults: { 5: 'triple-dup-ack' },
    });
    expect(reno[4].cwnd).toBe(16);
    expect(reno[5].cwnd).toBe(8);
    expect(tahoe[5].cwnd).toBe(1);
  });

  it('simulates OS CPU scheduling, PV deadlock reproduction, Bankers safety, Belady anomaly, disk seek & Unix inode', () => {
    const fcfs = simulateCpuScheduling(DEFAULT_OS_PROCESSES, 'FCFS');
    const srtf = simulateCpuScheduling(DEFAULT_OS_PROCESSES, 'SRTF');
    expect(srtf.avgWaiting).toBeLessThan(fcfs.avgWaiting);

    // PV deadlock bug mode: P takes mutex, then blocks on empty; C takes full, then blocks on mutex -> deadlocked!
    let pv = createProducerConsumerState('deadlock-bug');
    pv = stepSyncThread(pv, 'P'); // P(mutex) ok
    pv = stepSyncThread(pv, 'P'); // P(empty) blocks!
    pv = stepSyncThread(pv, 'C'); // P(full) ok
    pv = stepSyncThread(pv, 'C'); // P(mutex) blocks!
    expect(pv.deadlocked).toBe(true);

    // Banker's algorithm: deterministic scan finds valid safe sequence P1 -> P3 -> P0 -> P2 -> P4
    const safe = runBankersSafety(DEFAULT_BANKERS_INPUT);
    expect(safe.safe).toBe(true);
    expect(safe.safeSequence).toEqual(['P1', 'P3', 'P0', 'P2', 'P4']);
    const reqOk = tryBankersRequest(DEFAULT_BANKERS_INPUT, 1, [1, 0, 2]);
    expect(reqOk.granted).toBe(true);

    // Belady anomaly on FIFO: 3 frames -> 9 faults, 4 frames -> 10 faults!
    const beladySeq = [1, 2, 3, 4, 1, 2, 5, 1, 2, 3, 4, 5];
    const fifo3 = simulatePageReplacement(beladySeq, 3, 'FIFO');
    const fifo4 = simulatePageReplacement(beladySeq, 4, 'FIFO');
    expect(fifo3.faults).toBe(9);
    expect(fifo4.faults).toBe(10);
    expect(fifo4.faults).toBeGreaterThan(fifo3.faults);

    // Disk scheduling SSTF beats FCFS on classic textbook queue
    const queue = [98, 183, 37, 122, 14, 124, 65, 67];
    const dFcfs = simulateDiskScheduling(queue, 53, 'FCFS');
    const dSstf = simulateDiskScheduling(queue, 53, 'SSTF');
    expect(dSstf.totalSeek).toBeLessThan(dFcfs.totalSeek);

    // Unix inode 4KB block + 4B addr => 1024 ptrs/block => > 4TB triple indirect
    const inode = computeUnixInodeCapacity({
      blockSizeBytes: 4096,
      addrBytes: 4,
      directCount: 10,
      singleIndirect: 1,
      doubleIndirect: 1,
      tripleIndirect: 1,
    });
    expect(inode.ptrsPerBlock).toBe(1024);
    expect(inode.totalBlocks).toBe(10 + 1024 + 1024 ** 2 + 1024 ** 3);
  });

  it('simulates DS AVL/RB rotations, B-tree splitting, KMP next/nextval, Hash ASL, AOE critical path, and cs408_* MCP tools', async () => {
    const avl = simulateAvlSequence([30, 20, 10]); // triggers LL right rotation
    expect(avl[2].action).toContain('LL');
    expect(avl[2].nodes.find((n) => n.parentKey === null)?.key).toBe(20);

    const rb = simulateRbSequence([10, 20, 30, 15, 25]);
    const rbRoot = rb[rb.length - 1].nodes.find((n) => n.parentKey === null);
    expect(rbRoot?.color).toBe('black');

    const btree = simulateBTreeSequence([10, 20, 30], 3);
    expect(btree[2].root.keys).toEqual([20]);
    expect(btree[2].root.children.map((c) => c.keys)).toEqual([[10], [30]]);

    // Classic 408 KMP next vs nextval for "ababaa": next = [0,1,1,2,3,4], nextval = [0,1,0,1,0,4]
    const kmp = buildKmpTables('ababaa');
    expect(kmp.next).toEqual([0, 1, 1, 2, 3, 4]);
    expect(kmp.nextval).toEqual([0, 1, 0, 1, 0, 4]);
    const matched = simulateKmpMatch('ababbaababaaababa', 'ababaa', true);
    expect(matched.matchIndex).toBe(6);

    const hash = simulateHashProbing([19, 14, 23, 1, 68, 20], 11, 11);
    expect(hash.linear.aslSuccess).toBeGreaterThanOrEqual(1);
    expect(hash.chaining.aslSuccess).toBeGreaterThanOrEqual(1);

    const aoe = computeAoeCriticalPath(DEFAULT_AOE_NODES, DEFAULT_AOE_EDGES);
    expect(aoe.projectDuration).toBe(8);
    expect(aoe.criticalEdges).toEqual(['a2', 'a5', 'a7']);

    // Verify cs408_* MCP tools execute cleanly through registry
    const caps = createFallbackTerminalCapabilities();
    const tNet = await executeAgentTool(
      'cs408_simulate_network',
      JSON.stringify({ mode: 'fragment', packetLen: 3820, mtu: 1420 }),
      caps,
    );
    expect((tNet.result.fragments as unknown[]).length).toBe(3);

    const tOs = await executeAgentTool(
      'cs408_simulate_os',
      JSON.stringify({ mode: 'banker' }),
      caps,
    );
    expect(tOs.result.safe).toBe(true);

    const tDs = await executeAgentTool(
      'cs408_simulate_ds',
      JSON.stringify({
        mode: 'kmp',
        pattern: 'ababaa',
        text: 'ababbaababaaababa',
      }),
      caps,
    );
    expect(tDs.result.nextval).toEqual([0, 1, 0, 1, 0, 4]);
  });
});

import {
  encodePacketsToPcap,
  evaluateDisplayFilter,
  parsePcapBytes,
  SAMPLE_PCAP_PRESETS,
} from '../src/cs408/engines/pcap-dissector';

describe('CS408 Open-Source PCAP Binary Dissector & Display Filter', () => {
  it('encodes and round-trip parses standard libpcap files with exact multi-layer dissection', () => {
    const webPreset = SAMPLE_PCAP_PRESETS.find(
      (p) => p.id === 'full-web-flow',
    )!;
    const packets = webPreset.build();
    expect(packets).toHaveLength(11);
    expect(packets[0].protocol).toBe('ARP');
    expect(packets[2].protocol).toBe('DNS');
    expect(packets[2].info).toContain('seamind.cs408.org');
    expect(packets[4].protocol).toBe('TCP');
    expect(packets[4].meta.tcpFlags?.syn).toBe(true);
    expect(packets[7].protocol).toBe('HTTP');
    expect(packets[7].info).toContain('GET /408-notes');

    // Encode to real libpcap binary and re-parse from scratch
    const bin = encodePacketsToPcap(packets);
    expect(bin.byteLength).toBeGreaterThan(24);
    const parsed = parsePcapBytes(bin);
    expect(parsed.ok).toBe(true);
    expect(parsed.format).toBe('pcap');
    expect(parsed.packets).toHaveLength(11);
    expect(parsed.packets[7].protocol).toBe('HTTP');
    expect(parsed.packets[7].layers.map((l) => l.id)).toEqual([
      'frame',
      'eth',
      'ipv4',
      'tcp',
      'http',
    ]);
    // Verify IPv4 header checksum verified ok on built frames
    const ipLayer = parsed.packets[7].layers.find((l) => l.id === 'ipv4')!;
    const csumField = ipLayer.fields.find((f) => f.name.includes('Checksum'))!;
    expect(csumField.value).toContain('校验正确');
  });

  it('evaluates Wireshark-style display filter expressions accurately', () => {
    const packets = SAMPLE_PCAP_PRESETS[0].build();
    const synPkts = packets.filter((p) =>
      evaluateDisplayFilter(p, 'tcp.flags.syn == 1'),
    );
    expect(synPkts).toHaveLength(2); // SYN + SYN,ACK

    const dnsOrArp = packets.filter((p) =>
      evaluateDisplayFilter(p, 'dns || arp'),
    );
    expect(dnsOrArp).toHaveLength(4);

    const noArpHttp = packets.filter((p) =>
      evaluateDisplayFilter(p, '!arp && http && ip.addr == 192.168.1.10'),
    );
    expect(noArpHttp).toHaveLength(2);

    const fragPackets = SAMPLE_PCAP_PRESETS[1].build();
    expect(
      fragPackets.filter((p) => evaluateDisplayFilter(p, 'icmp')),
    ).toHaveLength(3);
    expect(
      fragPackets.filter((p) => evaluateDisplayFilter(p, 'ipv4')),
    ).toHaveLength(5);
    expect(fragPackets[1].info).toContain('Offset=32B');
    expect(fragPackets[2].info).toContain('Offset=64B');
  });
});

import {
  HDL_LAB_PRESETS,
  hdlAstToVisualCircuit,
  logicCircuitToHdl,
  parseHdl,
  runHdlTestScript,
} from '../src/cs408/engines/hdl-sim';
import {
  assembleHack,
  createHackMachine,
  HACK_PROGRAM_PRESETS,
  HACK_SCREEN_BASE,
  stepHackMachine,
} from '../src/cs408/engines/hack-cpu';
import {
  compileFullStack,
  FULLSTACK_PRESETS,
  simulateStackVm,
} from '../src/cs408/engines/fullstack-compiler';

describe('Nand2Tetris P0-P2 Engines (HDL Verifier, Hack CPU + MMIO, Full-Stack Compiler & VM)', () => {
  it('P0: passes all built-in HDL presets including 16-bit Hack ALU, Bit DFF tick/tock, custom chips, and bidirectional conversion', () => {
    for (const preset of HDL_LAB_PRESETS) {
      const report = runHdlTestScript(preset.hdl, preset.testScript);
      expect(report.ok, `${preset.id}: ${report.error}`).toBe(true);
      expect(report.allPassed, `${preset.id} failed rows`).toBe(true);
      expect(report.totalChecks).toBeGreaterThanOrEqual(3);
    }

    // Custom chip registration & reuse
    const xorAst = parseHdl(HDL_LAB_PRESETS[0].hdl).ast!;
    const wrapperHdl = `CHIP DoubleXor { IN a, b; OUT out; PARTS: XorFromNand(a=a, b=b, out=w); Not(in=w, out=out); }`;
    const customReport = runHdlTestScript(
      wrapperHdl,
      'set a 1, set b 0, eval, expect out=0; set a 1, set b 1, eval, expect out=1;',
      { XorFromNand: xorAst },
    );
    expect(customReport.allPassed).toBe(true);

    // Bidirectional LogicCircuit <-> HDL conversion
    const faCircuit = createFullAdderCircuit();
    const exportedHdl = logicCircuitToHdl(faCircuit);
    const reparsed = parseHdl(exportedHdl);
    expect(reparsed.ok).toBe(true);
    const synthCircuit = hdlAstToVisualCircuit(xorAst);
    expect(synthCircuit.nodes.length).toBeGreaterThan(4);
    expect(synthCircuit.wires.length).toBeGreaterThan(4);
  });

  it('P1: assembles and runs Hack 16-bit presets including Mult (6*7=42), MMIO Rect screen painting, and Hebrew-Univ Shift', () => {
    // 1. Mult: 6 * 7 = 42 in R2
    const multPreset = HACK_PROGRAM_PRESETS.find((p) => p.id === 'mult-loop')!;
    const asmMult = assembleHack(multPreset.code);
    expect(asmMult.ok).toBe(true);
    const mMult = createHackMachine(asmMult.instructions, { 0: 6, 1: 7 });
    stepHackMachine(mMult, 400);
    expect(mMult.ram[2]).toBe(42);

    // 2. Rect MMIO: paints solid -1 words into Screen RAM at 0x4000
    const rectPreset = HACK_PROGRAM_PRESETS.find((p) => p.id === 'rect-mmio')!;
    const asmRect = assembleHack(rectPreset.code);
    expect(asmRect.ok).toBe(true);
    const mRect = createHackMachine(asmRect.instructions, { 0: 4 });
    stepHackMachine(mRect, 400);
    expect(mRect.ram[HACK_SCREEN_BASE]).toBe(-1);
    expect(mRect.ram[HACK_SCREEN_BASE + 1]).toBe(-1);
    expect(mRect.ram[HACK_SCREEN_BASE + 32]).toBe(-1);

    // 3. Shift extension: D=D<< doubles value
    const asmShift = assembleHack('@5\nD=A\nD=D<<\n@R0\nM=D');
    expect(asmShift.ok).toBe(true);
    expect(asmShift.instructions[2].kind).toBe('SHIFT');
    const mShift = createHackMachine(asmShift.instructions);
    stepHackMachine(mShift, 10);
    expect(mShift.ram[0]).toBe(10);
  });

  it('P2: compiles Jack -> AST -> VM -> Hack ASM/Binary and executes OOP Point(9,5)+Point(3,7)=(12,12) and Fib(5)=5', () => {
    // 1. Point OOP preset (Image 1)
    const pointPreset = FULLSTACK_PRESETS.find((p) => p.id === 'point-oop')!;
    const compPoint = compileFullStack(pointPreset.code);
    expect(compPoint.ok, compPoint.error).toBe(true);
    expect(compPoint.ast?.children).toHaveLength(2); // Main + Point
    expect(compPoint.vmLines.length).toBeGreaterThan(20);
    expect(compPoint.hackInstructions.length).toBeGreaterThan(100);
    const tracePoint = simulateStackVm(compPoint.vmLines, 300);
    const lastPoint = tracePoint[tracePoint.length - 1];
    expect(lastPoint.outputs).toEqual(['12', '12']);
    expect(lastPoint.heap.length).toBeGreaterThanOrEqual(6); // 3 Point objects * 2 fields

    // 2. Fibonacci recursion preset: fib(5) = 5
    const fibPreset = FULLSTACK_PRESETS.find((p) => p.id === 'fib-recursion')!;
    const compFib = compileFullStack(fibPreset.code);
    expect(compFib.ok, compFib.error).toBe(true);
    const traceFib = simulateStackVm(compFib.vmLines, 400);
    expect(traceFib[traceFib.length - 1].outputs).toEqual(['5']);

    // 3. Loop + Shift preset: sum(1..6) = 21, ^sum = 42
    const loopPreset = FULLSTACK_PRESETS.find((p) => p.id === 'while-loop')!;
    const compLoop = compileFullStack(loopPreset.code);
    expect(compLoop.ok, compLoop.error).toBe(true);
    const traceLoop = simulateStackVm(compLoop.vmLines, 300);
    expect(traceLoop[traceLoop.length - 1].outputs).toEqual(['21', '42']);
  });
});
