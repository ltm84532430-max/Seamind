export type CacheMappingMode = 'direct' | 'set-assoc' | 'fully-assoc';
export type CacheReplacementPolicy = 'LRU' | 'FIFO';
export type CacheWritePolicy = 'write-back' | 'write-through';

export interface CacheConfig {
  addressBits: 8 | 12 | 16 | 32;
  blockSizeBytes: 4 | 8 | 16 | 32 | 64;
  totalLines: 4 | 8 | 16 | 32;
  mapping: CacheMappingMode;
  associativity: 1 | 2 | 4 | 8; // effective ways per set
  replacement: CacheReplacementPolicy;
  writePolicy: CacheWritePolicy;
  hitLatency: number;
  missPenalty: number;
}

export interface CacheAccessOp {
  kind: 'R' | 'W';
  address: number;
  raw: string;
}

export interface CacheLineSnapshot {
  setIndex: number;
  wayIndex: number;
  valid: boolean;
  dirty: boolean;
  tag: number;
  tagHex: string;
  insertedAt: number;
  lastUsedAt: number;
  blockBaseHex: string;
}

export interface CacheAccessStep {
  step: number;
  op: CacheAccessOp;
  addressHex: string;
  addressBin: string;
  tag: number;
  tagBits: string;
  index: number;
  indexBits: string;
  offset: number;
  offsetBits: string;
  hit: boolean;
  missKind?:
    '冷启动缺失 (Compulsory)' | '冲突缺失 (Conflict)' | '容量缺失 (Capacity)';
  wayUsed: number;
  evictedTagHex?: string;
  writeBackTriggered: boolean;
  setsSnapshot: CacheLineSnapshot[][];
  hitsSoFar: number;
  missesSoFar: number;
  hitRate: number;
}

export interface CacheGeometry {
  effectiveWays: number;
  numSets: number;
  offsetBits: number;
  indexBits: number;
  tagBits: number;
  dataBytes: number;
  metadataBitsPerLine: number;
  totalCacheBits: number;
}

export interface CacheSimulationResult {
  config: CacheConfig;
  geometry: CacheGeometry;
  steps: CacheAccessStep[];
  hits: number;
  misses: number;
  writeBacks: number;
  hitRate: number;
  amat: number;
}

export function computeCacheGeometry(config: CacheConfig): CacheGeometry {
  const effectiveWays =
    config.mapping === 'direct'
      ? 1
      : config.mapping === 'fully-assoc'
        ? config.totalLines
        : Math.min(config.associativity, config.totalLines);
  const numSets = Math.max(1, Math.floor(config.totalLines / effectiveWays));
  const offsetBits = Math.round(Math.log2(config.blockSizeBytes));
  const indexBits = numSets > 1 ? Math.round(Math.log2(numSets)) : 0;
  const tagBits = Math.max(1, config.addressBits - offsetBits - indexBits);
  const dataBytes = config.totalLines * config.blockSizeBytes;
  const dirtyBit = config.writePolicy === 'write-back' ? 1 : 0;
  const lruBits = effectiveWays > 1 ? Math.ceil(Math.log2(effectiveWays)) : 0;
  const metadataBitsPerLine = 1 + dirtyBit + lruBits + tagBits;
  const totalCacheBits =
    config.totalLines * (metadataBitsPerLine + config.blockSizeBytes * 8);

  return {
    effectiveWays,
    numSets,
    offsetBits,
    indexBits,
    tagBits,
    dataBytes,
    metadataBitsPerLine,
    totalCacheBits,
  };
}

export function parseCacheAccessTrace(rawTrace: string): CacheAccessOp[] {
  const tokens = rawTrace
    .split(/[\n,;]+/)
    .map((t) => t.trim())
    .filter(Boolean);
  const ops: CacheAccessOp[] = [];
  for (const tok of tokens) {
    const m = tok.match(/^([RWrw])?\s*:?\s*(0x[0-9a-fA-F]+|\d+)$/);
    if (!m) continue;
    const kind = (m[1]?.toUpperCase() === 'W' ? 'W' : 'R') as 'R' | 'W';
    const addr =
      m[2].startsWith('0x') || m[2].startsWith('0X')
        ? parseInt(m[2], 16)
        : parseInt(m[2], 10);
    if (!Number.isNaN(addr) && addr >= 0) {
      ops.push({ kind, address: addr >>> 0, raw: tok });
    }
  }
  return ops;
}

export function simulateCache(
  config: CacheConfig,
  ops: ReadonlyArray<CacheAccessOp>,
): CacheSimulationResult {
  const geometry = computeCacheGeometry(config);
  const sets: CacheLineSnapshot[][] = Array.from(
    { length: geometry.numSets },
    (_, setIndex) =>
      Array.from({ length: geometry.effectiveWays }, (_, wayIndex) => ({
        setIndex,
        wayIndex,
        valid: false,
        dirty: false,
        tag: 0,
        tagHex: '—',
        insertedAt: -1,
        lastUsedAt: -1,
        blockBaseHex: '—',
      })),
  );

  const seenBlocks = new Set<number>();
  const steps: CacheAccessStep[] = [];
  let hits = 0;
  let misses = 0;
  let writeBacks = 0;

  const addrMask =
    config.addressBits === 32 ? 0xffffffff : (1 << config.addressBits) - 1;
  const offsetMask = (1 << geometry.offsetBits) - 1;
  const indexMask = geometry.indexBits > 0 ? (1 << geometry.indexBits) - 1 : 0;

  for (let i = 0; i < ops.length; i++) {
    const op = ops[i];
    const addr = (op.address & addrMask) >>> 0;
    const blockNum = addr >>> geometry.offsetBits;
    const offset = addr & offsetMask;
    const index = geometry.indexBits > 0 ? (blockNum & indexMask) >>> 0 : 0;
    const tag = blockNum >>> geometry.indexBits;

    const addrBin = addr.toString(2).padStart(config.addressBits, '0');
    const tagBits = addrBin.slice(0, geometry.tagBits);
    const indexBits =
      geometry.indexBits > 0
        ? addrBin.slice(geometry.tagBits, geometry.tagBits + geometry.indexBits)
        : '';
    const offsetBits = addrBin.slice(geometry.tagBits + geometry.indexBits);
    const tagHex = '0x' + tag.toString(16).toUpperCase();
    const blockBaseHex =
      '0x' +
      ((blockNum << geometry.offsetBits) >>> 0)
        .toString(16)
        .toUpperCase()
        .padStart(Math.ceil(config.addressBits / 4), '0');

    const targetSet = sets[index];
    const hitWay = targetSet.findIndex(
      (line) => line.valid && line.tag === tag,
    );
    let hit = false;
    let wayUsed = 0;
    let evictedTagHex: string | undefined;
    let writeBackTriggered = false;
    let missKind: CacheAccessStep['missKind'];

    if (hitWay >= 0) {
      hit = true;
      hits++;
      wayUsed = hitWay;
      targetSet[hitWay].lastUsedAt = i;
      if (op.kind === 'W' && config.writePolicy === 'write-back') {
        targetSet[hitWay].dirty = true;
      }
    } else {
      misses++;
      const totalValidLines = sets.reduce(
        (acc, s) => acc + s.filter((l) => l.valid).length,
        0,
      );
      if (!seenBlocks.has(blockNum)) {
        missKind = '冷启动缺失 (Compulsory)';
      } else if (totalValidLines >= config.totalLines) {
        missKind = '容量缺失 (Capacity)';
      } else {
        missKind = '冲突缺失 (Conflict)';
      }

      // Find empty way first, otherwise choose victim by LRU / FIFO
      let victimWay = targetSet.findIndex((line) => !line.valid);
      if (victimWay < 0) {
        victimWay = 0;
        for (let wIdx = 1; wIdx < targetSet.length; wIdx++) {
          const cur = targetSet[wIdx];
          const best = targetSet[victimWay];
          const curScore =
            config.replacement === 'LRU' ? cur.lastUsedAt : cur.insertedAt;
          const bestScore =
            config.replacement === 'LRU' ? best.lastUsedAt : best.insertedAt;
          if (curScore < bestScore) {
            victimWay = wIdx;
          }
        }
        evictedTagHex = targetSet[victimWay].tagHex;
        if (targetSet[victimWay].dirty && config.writePolicy === 'write-back') {
          writeBackTriggered = true;
          writeBacks++;
        }
      }

      wayUsed = victimWay;
      targetSet[victimWay] = {
        setIndex: index,
        wayIndex: victimWay,
        valid: true,
        dirty: op.kind === 'W' && config.writePolicy === 'write-back',
        tag,
        tagHex,
        insertedAt: i,
        lastUsedAt: i,
        blockBaseHex,
      };
    }

    seenBlocks.add(blockNum);

    steps.push({
      step: i + 1,
      op,
      addressHex:
        '0x' +
        addr
          .toString(16)
          .toUpperCase()
          .padStart(Math.ceil(config.addressBits / 4), '0'),
      addressBin: addrBin,
      tag,
      tagBits,
      index,
      indexBits,
      offset,
      offsetBits,
      hit,
      missKind,
      wayUsed,
      evictedTagHex,
      writeBackTriggered,
      setsSnapshot: sets.map((s) => s.map((l) => ({ ...l }))),
      hitsSoFar: hits,
      missesSoFar: misses,
      hitRate: (hits / (i + 1)) * 100,
    });
  }

  const total = ops.length;
  const hitRate = total > 0 ? (hits / total) * 100 : 0;
  const missRate = total > 0 ? misses / total : 0;
  const amat = config.hitLatency + missRate * config.missPenalty;

  return {
    config,
    geometry,
    steps,
    hits,
    misses,
    writeBacks,
    hitRate,
    amat,
  };
}

export interface CachePreset {
  id: string;
  title: string;
  badge: string;
  description: string;
  config: CacheConfig;
  trace: string;
}

export const CACHE_PRESETS: ReadonlyArray<CachePreset> = [
  {
    id: '2way-lru-wb',
    title: '2 路组相联 LRU + 写回脏位',
    badge: '408 高频',
    description:
      '12 位地址、块大小 16B、共 8 行（4 组 × 2 路），演示写入置脏位与 LRU 淘汰触发写回主存。',
    config: {
      addressBits: 12,
      blockSizeBytes: 16,
      totalLines: 8,
      mapping: 'set-assoc',
      associativity: 2,
      replacement: 'LRU',
      writePolicy: 'write-back',
      hitLatency: 1,
      missPenalty: 20,
    },
    trace:
      'R 0x000, W 0x004, R 0x040, R 0x008, R 0x080, R 0x044, W 0x0C0, R 0x000',
  },
  {
    id: 'direct-thrashing',
    title: '直接映射冲突抖动 (Thrashing)',
    badge: '冲突缺失',
    description:
      '0x000 与 0x080 映射到同一组 (Index=0)，在直接映射下命中率为 0%；一键切为 2 路组相联立即升至 75%！',
    config: {
      addressBits: 12,
      blockSizeBytes: 16,
      totalLines: 8,
      mapping: 'direct',
      associativity: 1,
      replacement: 'LRU',
      writePolicy: 'write-back',
      hitLatency: 1,
      missPenalty: 20,
    },
    trace:
      'R 0x000, R 0x080, R 0x000, R 0x080, R 0x004, R 0x084, R 0x008, R 0x088',
  },
  {
    id: 'spatial-locality',
    title: '数组步长与空间局部性对比',
    badge: '局部性',
    description:
      '连续步长 4B 顺序访问同一 16B Cache 块，一次冷缺失后连续 3 次空间局部性命中（命中率 75%）。',
    config: {
      addressBits: 12,
      blockSizeBytes: 16,
      totalLines: 8,
      mapping: 'direct',
      associativity: 1,
      replacement: 'LRU',
      writePolicy: 'write-through',
      hitLatency: 1,
      missPenalty: 15,
    },
    trace:
      'R 0x100, R 0x104, R 0x108, R 0x10C, R 0x110, R 0x114, R 0x118, R 0x11C',
  },
];
