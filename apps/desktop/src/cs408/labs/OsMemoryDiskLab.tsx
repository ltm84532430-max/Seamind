import { useMemo, useState } from 'react';
import {
  computeUnixInodeCapacity,
  simulateDiskScheduling,
  simulatePageReplacement,
  type DiskSchedAlgo,
  type PageReplacementAlgo,
} from '../engines/os-sim';

type SubTab = 'paging' | 'disk-inode';

const PAGE_PRESETS = [
  {
    label: 'Belady 异常经典序列',
    seq: '1, 2, 3, 4, 1, 2, 5, 1, 2, 3, 4, 5',
    frames: 3,
  },
  {
    label: '408 局部性置换序列',
    seq: '7, 0, 1, 2, 0, 3, 0, 4, 2, 3, 0, 3, 2, 1, 2',
    frames: 3,
  },
];

export function OsMemoryDiskLab() {
  const [subTab, setSubTab] = useState<SubTab>('paging');

  // Page replacement state
  const [seqText, setSeqText] = useState(PAGE_PRESETS[0].seq);
  const [frameCount, setFrameCount] = useState(3);
  const [pageAlgo, setPageAlgo] = useState<PageReplacementAlgo>('FIFO');

  // Disk scheduling & inode state
  const [diskAlgo, setDiskAlgo] = useState<DiskSchedAlgo>('SCAN');
  const [startHead, setStartHead] = useState(53);
  const [diskReqText, setDiskReqText] = useState(
    '98, 183, 37, 122, 14, 124, 65, 67',
  );
  const [blockSize, setBlockSize] = useState(4096);
  const [addrBytes, setAddrBytes] = useState(4);

  const pageSeq = useMemo(
    () =>
      seqText
        .split(/[\s,，]+/)
        .map((s) => Number(s))
        .filter((n) => Number.isInteger(n) && n >= 0)
        .slice(0, 24),
    [seqText],
  );

  const pageRes = useMemo(
    () => simulatePageReplacement(pageSeq, frameCount, pageAlgo),
    [pageSeq, frameCount, pageAlgo],
  );

  // Side-by-side comparison across all 4 algorithms + Belady check (frameCount+1 for FIFO)
  const algoCompare = useMemo(
    () =>
      (['OPT', 'FIFO', 'LRU', 'CLOCK'] as PageReplacementAlgo[]).map((a) => ({
        algo: a,
        res: simulatePageReplacement(pageSeq, frameCount, a),
      })),
    [pageSeq, frameCount],
  );
  const fifoPlusOne = useMemo(
    () => simulatePageReplacement(pageSeq, Math.min(8, frameCount + 1), 'FIFO'),
    [pageSeq, frameCount],
  );
  const hasBelady =
    pageAlgo === 'FIFO' &&
    frameCount < 8 &&
    fifoPlusOne.faults > pageRes.faults;

  const diskReqs = useMemo(
    () =>
      diskReqText
        .split(/[\s,，]+/)
        .map((s) => Number(s))
        .filter((n) => Number.isInteger(n) && n >= 0 && n <= 199),
    [diskReqText],
  );
  const diskRes = useMemo(
    () => simulateDiskScheduling(diskReqs, startHead, diskAlgo, 199, 'up'),
    [diskReqs, startHead, diskAlgo],
  );
  const inodeRes = useMemo(
    () =>
      computeUnixInodeCapacity({
        blockSizeBytes: blockSize,
        addrBytes,
        directCount: 10,
        singleIndirect: 1,
        doubleIndirect: 1,
        tripleIndirect: 1,
      }),
    [blockSize, addrBytes],
  );

  return (
    <div className="cs-scroll-stage">
      <div className="cs-subbar">
        <div className="cs-segmented">
          <button
            type="button"
            className={subTab === 'paging' ? 'is-on' : ''}
            onClick={() => setSubTab('paging')}
          >
            页面置换 (OPT / FIFO / LRU / Clock)
          </button>
          <button
            type="button"
            className={subTab === 'disk-inode' ? 'is-on' : ''}
            onClick={() => setSubTab('disk-inode')}
          >
            磁盘移臂调度 & Unix 混合索引 inode
          </button>
        </div>

        {subTab === 'paging' && (
          <div className="cs-toolbar-right">
            <div className="cs-segmented">
              {(['OPT', 'FIFO', 'LRU', 'CLOCK'] as PageReplacementAlgo[]).map(
                (a) => (
                  <button
                    key={a}
                    type="button"
                    className={pageAlgo === a ? 'is-on' : ''}
                    onClick={() => setPageAlgo(a)}
                  >
                    {a}
                  </button>
                ),
              )}
            </div>
            <label className="cs-inline-field">
              <span>物理块数</span>
              <input
                type="number"
                className="cs-short-input"
                min={2}
                max={6}
                value={frameCount}
                onChange={(e) =>
                  setFrameCount(
                    Math.max(2, Math.min(6, Number(e.target.value) || 3)),
                  )
                }
              />
            </label>
          </div>
        )}
      </div>

      {subTab === 'paging' ? (
        <div className="cs-alu-grid">
          <section className="cs-card">
            <div className="cs-line-between">
              <div className="cs-inline-field">
                <strong>页面访问序列</strong>
                <input
                  style={{ width: 300 }}
                  value={seqText}
                  onChange={(e) => setSeqText(e.target.value)}
                />
              </div>
              <div className="cs-inline-actions">
                {PAGE_PRESETS.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    className="cs-pill-btn"
                    onClick={() => {
                      setSeqText(p.seq);
                      setFrameCount(p.frames);
                    }}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            {hasBelady && (
              <div className="cs-error-banner">
                检测到 Belady 异常！当前 FIFO 在 {frameCount} 块时缺页{' '}
                {pageRes.faults} 次，但增至 {frameCount + 1} 块时缺页反而升至{' '}
                {fifoPlusOne.faults} 次！（点击把物理块数调为 {frameCount + 1}{' '}
                亲眼验证）
              </div>
            )}

            {/* Side-by-side 4-algorithm KPI comparison */}
            <div className="cs-kv-grid is-4">
              {algoCompare.map(({ algo, res }) => (
                <div
                  key={algo}
                  className={`cs-kv cs-card${algo === pageAlgo ? ' is-selected-card' : ''}`}
                  onClick={() => setPageAlgo(algo)}
                  style={{ cursor: 'pointer' }}
                >
                  <span>{algo} 缺页率</span>
                  <strong>
                    {res.faults}/{pageSeq.length} ({res.faultRate.toFixed(1)}%)
                  </strong>
                </div>
              ))}
            </div>

            {/* Frame-by-frame evolution table */}
            <div className="cs-table-scroll">
              <table className="cs-pipe-table">
                <thead>
                  <tr>
                    <th className="cs-pipe-sticky">访问页号</th>
                    {pageRes.steps.map((st) => (
                      <th key={st.step} className="cs-mono">
                        {st.page}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {Array.from({ length: frameCount }, (_, fIdx) => (
                    <tr key={fIdx}>
                      <td className="cs-pipe-sticky">物理块 #{fIdx}</td>
                      {pageRes.steps.map((st) => {
                        const slot = st.frames[fIdx];
                        const isPtr =
                          pageAlgo === 'CLOCK' && st.pointer === fIdx;
                        return (
                          <td key={st.step} className="cs-mono">
                            {slot.page ?? '—'}
                            {pageAlgo === 'CLOCK' && slot.page !== null && (
                              <small className="cs-muted">
                                ({slot.refBit}){isPtr ? '◀' : ''}
                              </small>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                  <tr>
                    <td className="cs-pipe-sticky">是否缺页</td>
                    {pageRes.steps.map((st) => (
                      <td key={st.step}>
                        <span
                          className={`cs-pipe-cell ${st.hit ? 'is-wb' : 'is-flush'}`}
                        >
                          {st.hit ? '命中' : '缺页'}
                        </span>
                      </td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
          </section>
        </div>
      ) : (
        <div className="cs-alu-grid">
          {/* Disk Arm Scheduling */}
          <section className="cs-card">
            <div className="cs-line-between">
              <strong>磁盘移臂调度磁头轨迹（柱面 0 – 199）</strong>
              <div className="cs-segmented">
                {(
                  ['FCFS', 'SSTF', 'SCAN', 'C-SCAN', 'LOOK'] as DiskSchedAlgo[]
                ).map((a) => (
                  <button
                    key={a}
                    type="button"
                    className={diskAlgo === a ? 'is-on' : ''}
                    onClick={() => setDiskAlgo(a)}
                  >
                    {a}
                  </button>
                ))}
              </div>
            </div>

            <div className="cs-line-between">
              <div className="cs-inline-actions">
                <label className="cs-inline-field">
                  <span>初始磁头</span>
                  <input
                    type="number"
                    className="cs-short-input"
                    min={0}
                    max={199}
                    value={startHead}
                    onChange={(e) => setStartHead(Number(e.target.value) || 0)}
                  />
                </label>
                <label className="cs-inline-field">
                  <span>柱面请求</span>
                  <input
                    style={{ width: 260 }}
                    value={diskReqText}
                    onChange={(e) => setDiskReqText(e.target.value)}
                  />
                </label>
              </div>
              <div className="cs-kpi-inline">
                <span>
                  总寻道长度 <strong>{diskRes.totalSeek}</strong>
                </span>
                <span>
                  平均寻道 <strong>{diskRes.avgSeek.toFixed(1)}</strong>
                </span>
              </div>
            </div>

            {/* Disk Seek Trajectory SVG */}
            <svg viewBox="0 0 680 190" className="cs-tcp-svg">
              {[0, 50, 100, 150, 199].map((tr) => {
                const x = 24 + (tr / 199) * 632;
                return (
                  <g key={tr}>
                    <line
                      x1={x}
                      y1={16}
                      x2={x}
                      y2={170}
                      className="cs-wave-grid"
                    />
                    <text
                      x={x}
                      y={12}
                      textAnchor="middle"
                      className="cs-dp-sub"
                    >
                      {tr}
                    </text>
                  </g>
                );
              })}
              <polyline
                points={diskRes.order
                  .map((tr, idx) => {
                    const x = 24 + (tr / 199) * 632;
                    const y =
                      26 + (idx / Math.max(1, diskRes.order.length - 1)) * 136;
                    return `${x.toFixed(1)},${y.toFixed(1)}`;
                  })
                  .join(' ')}
                className="cs-tcp-main"
              />
              {diskRes.order.map((tr, idx) => {
                const x = 24 + (tr / 199) * 632;
                const y =
                  26 + (idx / Math.max(1, diskRes.order.length - 1)) * 136;
                return (
                  <g key={idx}>
                    <circle cx={x} cy={y} r={4} className="cs-tcp-dot" />
                    <text x={x + 7} y={y + 4} className="cs-dp-sub">
                      {tr}
                    </text>
                  </g>
                );
              })}
            </svg>
          </section>

          {/* Unix Mixed-Index inode Calculator */}
          <section className="cs-card">
            <div className="cs-line-between">
              <strong>
                Unix 混合索引 inode 最大文件容量计算器（10 直接 + 1/2/3 级间址）
              </strong>
              <div className="cs-inline-actions">
                <label className="cs-inline-field">
                  <span>磁盘块大小</span>
                  <select
                    value={blockSize}
                    onChange={(e) => setBlockSize(Number(e.target.value))}
                  >
                    <option value={1024}>1 KB</option>
                    <option value={2048}>2 KB</option>
                    <option value={4096}>4 KB</option>
                  </select>
                </label>
                <label className="cs-inline-field">
                  <span>块地址指针</span>
                  <select
                    value={addrBytes}
                    onChange={(e) => setAddrBytes(Number(e.target.value))}
                  >
                    <option value={4}>4 B (32-bit)</option>
                    <option value={8}>8 B (64-bit)</option>
                  </select>
                </label>
              </div>
            </div>
            <div className="cs-kv-grid is-4">
              <div className="cs-kv">
                <span>每块索引项数</span>
                <strong className="cs-mono">{inodeRes.ptrsPerBlock} 项</strong>
              </div>
              <div className="cs-kv">
                <span>直接 + 一级间址</span>
                <strong className="cs-mono">
                  {(
                    ((inodeRes.directBlocks + inodeRes.singleBlocks) *
                      blockSize) /
                    1024
                  ).toFixed(0)}{' '}
                  KB
                </strong>
              </div>
              <div className="cs-kv">
                <span>二级间址容量</span>
                <strong className="cs-mono">
                  {(
                    (inodeRes.doubleBlocks * blockSize) /
                    (1024 * 1024)
                  ).toFixed(1)}{' '}
                  MB
                </strong>
              </div>
              <div className="cs-kv">
                <span>单文件理论上限</span>
                <strong className="cs-mono">
                  {(inodeRes.totalBytes / (1024 * 1024 * 1024)).toFixed(2)} GB
                </strong>
              </div>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
