// ── 1. CPU Process Scheduling (FCFS / SJF / SRTF / RR / Priority) ──────────

export type SchedAlgo = 'FCFS' | 'SJF' | 'SRTF' | 'RR' | 'PRIORITY';

export interface ProcessSpec {
  pid: string;
  arrival: number;
  burst: number;
  priority: number; // smaller number = higher priority
}

export interface GanttSlice {
  pid: string; // 'IDLE' for CPU idle
  start: number;
  end: number;
}

export interface ProcessMetrics {
  pid: string;
  arrival: number;
  burst: number;
  priority: number;
  firstRun: number;
  finish: number;
  turnaround: number;
  weightedTurnaround: number;
  waiting: number;
  response: number;
}

export interface SchedulingResult {
  algo: SchedAlgo;
  quantum: number;
  slices: GanttSlice[];
  metrics: ProcessMetrics[];
  avgTurnaround: number;
  avgWeightedTurnaround: number;
  avgWaiting: number;
  avgResponse: number;
  totalTime: number;
}

export const DEFAULT_OS_PROCESSES: ReadonlyArray<ProcessSpec> = [
  { pid: 'P1', arrival: 0, burst: 7, priority: 2 },
  { pid: 'P2', arrival: 2, burst: 4, priority: 1 },
  { pid: 'P3', arrival: 4, burst: 1, priority: 3 },
  { pid: 'P4', arrival: 5, burst: 4, priority: 2 },
];

export function simulateCpuScheduling(
  specs: ReadonlyArray<ProcessSpec>,
  algo: SchedAlgo,
  quantum = 2,
): SchedulingResult {
  const procs = specs
    .filter((p) => p.burst > 0)
    .map((p, idx) => ({
      ...p,
      idx,
      rem: p.burst,
      firstRun: -1,
      finish: 0,
    }));

  if (procs.length === 0) {
    return {
      algo,
      quantum,
      slices: [],
      metrics: [],
      avgTurnaround: 0,
      avgWeightedTurnaround: 0,
      avgWaiting: 0,
      avgResponse: 0,
      totalTime: 0,
    };
  }

  const slices: GanttSlice[] = [];
  const pushSlice = (pid: string, start: number, end: number) => {
    if (end <= start) return;
    const last = slices[slices.length - 1];
    if (last && last.pid === pid && last.end === start) {
      last.end = end;
    } else {
      slices.push({ pid, start, end });
    }
  };

  let time = 0;
  let completed = 0;
  const q = Math.max(1, Math.trunc(quantum));

  if (algo === 'RR') {
    const queue: typeof procs = [];
    const enqueued = new Set<string>();
    const enqueueArrivals = (upTo: number) => {
      const incoming = procs
        .filter((p) => p.rem > 0 && p.arrival <= upTo && !enqueued.has(p.pid))
        .sort((a, b) => a.arrival - b.arrival || a.idx - b.idx);
      for (const p of incoming) {
        queue.push(p);
        enqueued.add(p.pid);
      }
    };

    enqueueArrivals(0);
    while (completed < procs.length) {
      if (queue.length === 0) {
        const nextArrival = Math.min(
          ...procs.filter((p) => p.rem > 0).map((p) => p.arrival),
        );
        pushSlice('IDLE', time, nextArrival);
        time = nextArrival;
        enqueueArrivals(time);
        continue;
      }
      const cur = queue.shift()!;
      if (cur.firstRun < 0) cur.firstRun = time;
      const runFor = Math.min(q, cur.rem);
      pushSlice(cur.pid, time, time + runFor);
      time += runFor;
      cur.rem -= runFor;
      enqueueArrivals(time);
      if (cur.rem === 0) {
        cur.finish = time;
        completed++;
      } else {
        queue.push(cur);
      }
    }
  } else if (algo === 'FCFS' || algo === 'SJF') {
    while (completed < procs.length) {
      const ready = procs.filter((p) => p.rem > 0 && p.arrival <= time);
      if (ready.length === 0) {
        const nextArrival = Math.min(
          ...procs.filter((p) => p.rem > 0).map((p) => p.arrival),
        );
        pushSlice('IDLE', time, nextArrival);
        time = nextArrival;
        continue;
      }
      ready.sort((a, b) =>
        algo === 'FCFS'
          ? a.arrival - b.arrival || a.idx - b.idx
          : a.burst - b.burst || a.arrival - b.arrival || a.idx - b.idx,
      );
      const cur = ready[0];
      cur.firstRun = time;
      pushSlice(cur.pid, time, time + cur.rem);
      time += cur.rem;
      cur.rem = 0;
      cur.finish = time;
      completed++;
    }
  } else {
    // Preemptive tick-by-tick: SRTF or PRIORITY
    while (completed < procs.length && time < 500) {
      const ready = procs.filter((p) => p.rem > 0 && p.arrival <= time);
      if (ready.length === 0) {
        const nextArrival = Math.min(
          ...procs.filter((p) => p.rem > 0).map((p) => p.arrival),
        );
        pushSlice('IDLE', time, nextArrival);
        time = nextArrival;
        continue;
      }
      ready.sort((a, b) =>
        algo === 'SRTF'
          ? a.rem - b.rem || a.arrival - b.arrival || a.idx - b.idx
          : a.priority - b.priority || a.arrival - b.arrival || a.idx - b.idx,
      );
      const cur = ready[0];
      if (cur.firstRun < 0) cur.firstRun = time;
      pushSlice(cur.pid, time, time + 1);
      time += 1;
      cur.rem -= 1;
      if (cur.rem === 0) {
        cur.finish = time;
        completed++;
      }
    }
  }

  const metrics: ProcessMetrics[] = procs.map((p) => {
    const turnaround = p.finish - p.arrival;
    return {
      pid: p.pid,
      arrival: p.arrival,
      burst: p.burst,
      priority: p.priority,
      firstRun: p.firstRun,
      finish: p.finish,
      turnaround,
      weightedTurnaround: turnaround / p.burst,
      waiting: turnaround - p.burst,
      response: p.firstRun - p.arrival,
    };
  });

  const n = metrics.length;
  return {
    algo,
    quantum: q,
    slices,
    metrics,
    avgTurnaround: metrics.reduce((s, m) => s + m.turnaround, 0) / n,
    avgWeightedTurnaround:
      metrics.reduce((s, m) => s + m.weightedTurnaround, 0) / n,
    avgWaiting: metrics.reduce((s, m) => s + m.waiting, 0) / n,
    avgResponse: metrics.reduce((s, m) => s + m.response, 0) / n,
    totalTime: time,
  };
}

// ── 2. Interactive PV Semaphore Concurrency / Deadlock Sandbox ─────────────

export interface SyncThreadState {
  id: string;
  name: string;
  pc: number;
  status: 'ready' | 'blocked' | 'done';
  waitingOn?: string;
  instructions: ReadonlyArray<string>;
}

export interface SyncSandboxState {
  mode: 'safe' | 'deadlock-bug';
  buffer: number[];
  capacity: number;
  semaphores: Record<string, number>;
  threads: SyncThreadState[];
  deadlocked: boolean;
  log: string[];
}

export function createProducerConsumerState(
  mode: 'safe' | 'deadlock-bug',
): SyncSandboxState {
  const prodSafe = [
    'P(empty)  // 申请空槽',
    'P(mutex)  // 进入临界区',
    'PUT(item) // 写入缓冲区',
    'V(mutex)  // 退出临界区',
    'V(full)   // 唤醒消费者',
  ];
  const prodBug = [
    'P(mutex)  // ⚠ 错误：先加锁再判满！',
    'P(empty)  // 若缓冲满将持锁阻塞→死锁',
    'PUT(item) // 写入缓冲区',
    'V(mutex)  // 退出临界区',
    'V(full)   // 唤醒消费者',
  ];
  const consInsts = [
    'P(full)   // 等待产品',
    'P(mutex)  // 进入临界区',
    'GET(item) // 取出产品',
    'V(mutex)  // 退出临界区',
    'V(empty)  // 释放空槽',
  ];

  // In deadlock-bug mode start with buffer full (empty=0, full=2) so stepping Producer then Consumer triggers classic 408 deadlock!
  const isBug = mode === 'deadlock-bug';
  return {
    mode,
    buffer: isBug ? [101, 102] : [],
    capacity: 2,
    semaphores: {
      mutex: 1,
      empty: isBug ? 0 : 2,
      full: isBug ? 2 : 0,
    },
    threads: [
      {
        id: 'P',
        name: '生产者线程',
        pc: 0,
        status: 'ready',
        instructions: isBug ? prodBug : prodSafe,
      },
      {
        id: 'C',
        name: '消费者线程',
        pc: 0,
        status: 'ready',
        instructions: consInsts,
      },
    ],
    deadlocked: false,
    log: [
      isBug
        ? '已加载「错误 P 顺序」场景（缓冲区已满）：依次点击执行 生产者×2、消费者×2 即可亲手复现循环等待死锁！'
        : '已加载「正确 PV 同步」场景：自由交替单步执行生产者与消费者，观察信号量阻塞与唤醒。',
    ],
  };
}

export function stepSyncThread(
  state: SyncSandboxState,
  threadId: string,
): SyncSandboxState {
  const semaphores = { ...state.semaphores };
  const buffer = [...state.buffer];
  const threads = state.threads.map((t) => ({ ...t }));
  const log = [...state.log];

  const t = threads.find((x) => x.id === threadId);
  if (!t || t.status === 'blocked') return state;

  const line = t.instructions[t.pc];
  const pMatch = line.match(/^P\((\w+)\)/);
  const vMatch = line.match(/^V\((\w+)\)/);

  if (pMatch) {
    const s = pMatch[1];
    semaphores[s] = (semaphores[s] ?? 0) - 1;
    if (semaphores[s] < 0) {
      t.status = 'blocked';
      t.waitingOn = s;
      log.push(
        `${t.name} 执行 P(${s}) → ${s}=${semaphores[s]} < 0，阻塞等待！`,
      );
    } else {
      t.pc = (t.pc + 1) % t.instructions.length;
      log.push(`${t.name} 执行 P(${s}) 成功，${s}=${semaphores[s]}`);
    }
  } else if (vMatch) {
    const s = vMatch[1];
    semaphores[s] = (semaphores[s] ?? 0) + 1;
    t.pc = (t.pc + 1) % t.instructions.length;
    const waiter = threads.find(
      (other) => other.status === 'blocked' && other.waitingOn === s,
    );
    if (waiter) {
      waiter.status = 'ready';
      waiter.waitingOn = undefined;
      waiter.pc = (waiter.pc + 1) % waiter.instructions.length;
      log.push(
        `${t.name} 执行 V(${s}) → ${s}=${semaphores[s]}，唤醒阻塞中的 ${waiter.name}！`,
      );
    } else {
      log.push(`${t.name} 执行 V(${s}) → ${s}=${semaphores[s]}`);
    }
  } else if (line.startsWith('PUT')) {
    const item = 100 + log.length;
    buffer.push(item);
    t.pc = (t.pc + 1) % t.instructions.length;
    log.push(
      `${t.name} 放入产品 #${item}（当前缓冲 ${buffer.length}/${state.capacity}）`,
    );
  } else if (line.startsWith('GET')) {
    const item = buffer.shift();
    t.pc = (t.pc + 1) % t.instructions.length;
    log.push(
      `${t.name} 取出产品 #${item ?? '—'}（当前缓冲 ${buffer.length}/${state.capacity}）`,
    );
  }

  const deadlocked = threads.every((th) => th.status === 'blocked');
  if (deadlocked) {
    log.push(
      '🔴 发生死锁！生产者持有 mutex 等待 empty，消费者等待 mutex 释放，构成循环等待。',
    );
  }

  return {
    ...state,
    buffer,
    semaphores,
    threads,
    deadlocked,
    log: log.slice(-16),
  };
}

// ── 3. Banker's Algorithm ──────────────────────────────────────────────────

export interface BankersInput {
  processes: string[];
  resources: string[];
  available: number[];
  max: number[][];
  allocation: number[][];
}

export interface BankersStep {
  pid: string;
  need: number[];
  workBefore: number[];
  workAfter: number[];
}

export interface BankersResult {
  need: number[][];
  safe: boolean;
  safeSequence: string[];
  steps: BankersStep[];
  reason: string;
}

export const DEFAULT_BANKERS_INPUT: BankersInput = {
  processes: ['P0', 'P1', 'P2', 'P3', 'P4'],
  resources: ['A', 'B', 'C'],
  available: [3, 3, 2],
  max: [
    [7, 5, 3],
    [3, 2, 2],
    [9, 0, 2],
    [2, 2, 2],
    [4, 3, 3],
  ],
  allocation: [
    [0, 1, 0],
    [2, 0, 0],
    [3, 0, 2],
    [2, 1, 1],
    [0, 0, 2],
  ],
};

export function runBankersSafety(input: BankersInput): BankersResult {
  const n = input.processes.length;
  const m = input.resources.length;
  const need = input.max.map((row, i) =>
    row.map((val, j) => Math.max(0, val - (input.allocation[i]?.[j] ?? 0))),
  );
  const work = [...input.available];
  const finish = new Array<boolean>(n).fill(false);
  const safeSequence: string[] = [];
  const steps: BankersStep[] = [];

  for (let round = 0; round < n; round++) {
    let picked = -1;
    for (let i = 0; i < n; i++) {
      if (finish[i]) continue;
      let ok = true;
      for (let j = 0; j < m; j++) {
        if (need[i][j] > work[j]) {
          ok = false;
          break;
        }
      }
      if (ok) {
        picked = i;
        break;
      }
    }
    if (picked < 0) break;

    const workBefore = [...work];
    for (let j = 0; j < m; j++) {
      work[j] += input.allocation[picked][j];
    }
    finish[picked] = true;
    safeSequence.push(input.processes[picked]);
    steps.push({
      pid: input.processes[picked],
      need: [...need[picked]],
      workBefore,
      workAfter: [...work],
    });
  }

  const safe = finish.every(Boolean);
  return {
    need,
    safe,
    safeSequence,
    steps,
    reason: safe
      ? `系统处于安全状态！找到安全序列：${safeSequence.join(' → ')}`
      : `系统不安全！仅能完成 ${safeSequence.length}/${n} 个进程，剩余进程 Need 均超过当前 Work=[${work.join(', ')}]。`,
  };
}

export function tryBankersRequest(
  input: BankersInput,
  procIdx: number,
  request: number[],
): { granted: boolean; message: string; safety?: BankersResult } {
  const pid = input.processes[procIdx];
  const m = input.resources.length;
  for (let j = 0; j < m; j++) {
    const needVal = input.max[procIdx][j] - input.allocation[procIdx][j];
    if (request[j] > needVal) {
      return {
        granted: false,
        message: `拒绝：${pid} 请求资源 ${input.resources[j]}=${request[j]} 超过其声明需求 Need=${needVal}。`,
      };
    }
    if (request[j] > input.available[j]) {
      return {
        granted: false,
        message: `阻塞等待：${pid} 请求 ${input.resources[j]}=${request[j]} 超过系统当前可用 Available=${input.available[j]}。`,
      };
    }
  }

  const next: BankersInput = {
    ...input,
    available: input.available.map((v, j) => v - request[j]),
    allocation: input.allocation.map((row, i) =>
      i === procIdx ? row.map((v, j) => v + request[j]) : [...row],
    ),
  };
  const safety = runBankersSafety(next);
  return {
    granted: safety.safe,
    message: safety.safe
      ? `允许分配！试探分配后系统安全，安全序列：${safety.safeSequence.join(' → ')}`
      : `拒绝试探分配：若分配给 ${pid} 将导致系统进入不安全状态，已回滚。`,
    safety,
  };
}

// ── 4. Page Replacement (OPT / FIFO / LRU / CLOCK) & Belady Anomaly ───────

export type PageReplacementAlgo = 'OPT' | 'FIFO' | 'LRU' | 'CLOCK';

export interface PageFrameSlot {
  page: number | null;
  refBit: 0 | 1;
}

export interface PageReplacementStep {
  step: number;
  page: number;
  hit: boolean;
  evicted: number | null;
  pointer: number;
  frames: PageFrameSlot[];
}

export interface PageReplacementResult {
  algo: PageReplacementAlgo;
  frameCount: number;
  sequence: number[];
  steps: PageReplacementStep[];
  faults: number;
  hits: number;
  faultRate: number;
}

export function simulatePageReplacement(
  sequence: ReadonlyArray<number>,
  frameCount: number,
  algo: PageReplacementAlgo,
): PageReplacementResult {
  const cap = Math.max(1, Math.min(8, Math.trunc(frameCount)));
  const frames: PageFrameSlot[] = Array.from({ length: cap }, () => ({
    page: null,
    refBit: 0,
  }));
  const insertedAt = new Array<number>(cap).fill(-1);
  const lastUsedAt = new Array<number>(cap).fill(-1);
  let pointer = 0;
  let faults = 0;
  let hits = 0;
  const steps: PageReplacementStep[] = [];

  for (let i = 0; i < sequence.length; i++) {
    const page = sequence[i];
    const hitIdx = frames.findIndex((f) => f.page === page);
    let evicted: number | null = null;

    if (hitIdx >= 0) {
      hits++;
      lastUsedAt[hitIdx] = i;
      frames[hitIdx].refBit = 1;
    } else {
      faults++;
      let victim = frames.findIndex((f) => f.page === null);
      if (victim >= 0) {
        if (algo === 'CLOCK') pointer = (victim + 1) % cap;
      } else if (algo === 'FIFO') {
        victim = 0;
        for (let k = 1; k < cap; k++) {
          if (insertedAt[k] < insertedAt[victim]) victim = k;
        }
      } else if (algo === 'LRU') {
        victim = 0;
        for (let k = 1; k < cap; k++) {
          if (lastUsedAt[k] < lastUsedAt[victim]) victim = k;
        }
      } else if (algo === 'OPT') {
        victim = 0;
        let farthest = -1;
        for (let k = 0; k < cap; k++) {
          const nextUse = sequence.indexOf(frames[k].page!, i + 1);
          if (nextUse === -1) {
            victim = k;
            break;
          }
          if (nextUse > farthest) {
            farthest = nextUse;
            victim = k;
          }
        }
      } else {
        // CLOCK (Second-Chance)
        while (frames[pointer].refBit === 1) {
          frames[pointer].refBit = 0;
          pointer = (pointer + 1) % cap;
        }
        victim = pointer;
        pointer = (pointer + 1) % cap;
      }

      evicted = frames[victim].page;
      frames[victim] = { page, refBit: 1 };
      insertedAt[victim] = i;
      lastUsedAt[victim] = i;
    }

    steps.push({
      step: i + 1,
      page,
      hit: hitIdx >= 0,
      evicted,
      pointer,
      frames: frames.map((f) => ({ ...f })),
    });
  }

  return {
    algo,
    frameCount: cap,
    sequence: [...sequence],
    steps,
    faults,
    hits,
    faultRate: sequence.length > 0 ? (faults / sequence.length) * 100 : 0,
  };
}

// ── 5. Disk Arm Scheduling & Unix Mixed-Index Inode Calculator ─────────────

export type DiskSchedAlgo = 'FCFS' | 'SSTF' | 'SCAN' | 'C-SCAN' | 'LOOK';

export interface DiskScheduleResult {
  algo: DiskSchedAlgo;
  startHead: number;
  order: number[]; // includes startHead at index 0
  totalSeek: number;
  avgSeek: number;
}

export function simulateDiskScheduling(
  requests: ReadonlyArray<number>,
  startHead: number,
  algo: DiskSchedAlgo,
  maxTrack = 199,
  direction: 'up' | 'down' = 'up',
): DiskScheduleResult {
  const reqs = requests.filter((r) => r >= 0 && r <= maxTrack);
  const order: number[] = [startHead];

  if (algo === 'FCFS') {
    order.push(...reqs);
  } else if (algo === 'SSTF') {
    const left = [...reqs];
    let cur = startHead;
    while (left.length > 0) {
      let bestIdx = 0;
      for (let i = 1; i < left.length; i++) {
        if (Math.abs(left[i] - cur) < Math.abs(left[bestIdx] - cur)) {
          bestIdx = i;
        }
      }
      cur = left.splice(bestIdx, 1)[0];
      order.push(cur);
    }
  } else {
    const up = reqs.filter((r) => r >= startHead).sort((a, b) => a - b);
    const down = reqs.filter((r) => r < startHead).sort((a, b) => b - a);
    if (algo === 'SCAN') {
      if (direction === 'up') {
        order.push(...up);
        if (down.length > 0) {
          if (order[order.length - 1] !== maxTrack) order.push(maxTrack);
          order.push(...down);
        }
      } else {
        order.push(...down);
        if (up.length > 0) {
          if (order[order.length - 1] !== 0) order.push(0);
          order.push(...up);
        }
      }
    } else if (algo === 'LOOK') {
      if (direction === 'up') order.push(...up, ...down);
      else order.push(...down, ...up);
    } else {
      // C-SCAN
      const downAsc = [...down].reverse();
      if (direction === 'up') {
        order.push(...up);
        if (downAsc.length > 0) {
          if (order[order.length - 1] !== maxTrack) order.push(maxTrack);
          order.push(0, ...downAsc);
        }
      } else {
        order.push(...down);
        if (up.length > 0) {
          if (order[order.length - 1] !== 0) order.push(0);
          order.push(maxTrack, ...[...up].reverse());
        }
      }
    }
  }

  let totalSeek = 0;
  for (let i = 1; i < order.length; i++) {
    totalSeek += Math.abs(order[i] - order[i - 1]);
  }
  const avgSeek = reqs.length > 0 ? totalSeek / reqs.length : 0;

  return { algo, startHead, order, totalSeek, avgSeek };
}

export function computeUnixInodeCapacity(params: {
  blockSizeBytes: number;
  addrBytes: number;
  directCount: number;
  singleIndirect: number;
  doubleIndirect: number;
  tripleIndirect: number;
}) {
  const ptrsPerBlock = Math.floor(params.blockSizeBytes / params.addrBytes);
  const directBlocks = params.directCount;
  const singleBlocks = params.singleIndirect * ptrsPerBlock;
  const doubleBlocks = params.doubleIndirect * ptrsPerBlock * ptrsPerBlock;
  const tripleBlocks =
    params.tripleIndirect * ptrsPerBlock * ptrsPerBlock * ptrsPerBlock;
  const totalBlocks = directBlocks + singleBlocks + doubleBlocks + tripleBlocks;
  const totalBytes = totalBlocks * params.blockSizeBytes;
  return {
    ptrsPerBlock,
    directBlocks,
    singleBlocks,
    doubleBlocks,
    tripleBlocks,
    totalBlocks,
    totalBytes,
  };
}
