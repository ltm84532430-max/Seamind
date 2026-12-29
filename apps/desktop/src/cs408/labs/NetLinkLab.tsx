import { useEffect, useMemo, useState } from 'react';
import {
  computeCrcMod2,
  encodeLineSignals,
  simulateSlidingWindow,
  type LineCodingScheme,
  type SlidingProtocol,
} from '../engines/net-sim';

type SubTab = 'sliding' | 'crc-wave';

function WaveformSvg({
  bits,
  scheme,
  title,
}: {
  bits: string;
  scheme: LineCodingScheme;
  title: string;
}) {
  const segs = useMemo(() => encodeLineSignals(bits, scheme), [bits, scheme]);
  const cellW = 54;
  const w = Math.max(220, segs.length * cellW + 24);
  const yHigh = 24;
  const yLow = 64;

  const points: string[] = [];
  segs.forEach((s, idx) => {
    const x0 = 12 + idx * cellW;
    const xm = x0 + cellW / 2;
    const x1 = x0 + cellW;
    const y1 = s.firstHalf === 1 ? yHigh : yLow;
    const y2 = s.secondHalf === 1 ? yHigh : yLow;
    if (idx === 0) points.push(`M ${x0} ${y1}`);
    else points.push(`L ${x0} ${y1}`);
    points.push(`L ${xm} ${y1} L ${xm} ${y2} L ${x1} ${y2}`);
  });

  return (
    <div className="cs-wave-card">
      <div className="cs-line-between">
        <strong>{title}</strong>
        <span className="cs-muted cs-mono">
          {scheme === 'nrz'
            ? '1 波特 = 1 bit'
            : '每比特中点跳变（自带时钟同步）'}
        </span>
      </div>
      <svg viewBox={`0 0 ${w} 84`} className="cs-wave-svg">
        <line x1={12} y1={44} x2={w - 12} y2={44} className="cs-wave-axis" />
        {segs.map((s, idx) => (
          <g key={idx}>
            <line
              x1={12 + idx * cellW}
              y1={14}
              x2={12 + idx * cellW}
              y2={74}
              className="cs-wave-grid"
            />
            <text
              x={12 + idx * cellW + cellW / 2}
              y={12}
              textAnchor="middle"
              className="cs-wave-bit"
            >
              {s.bit}
            </text>
          </g>
        ))}
        <path d={points.join(' ')} className="cs-wave-path" />
      </svg>
    </div>
  );
}

export function NetLinkLab() {
  const [subTab, setSubTab] = useState<SubTab>('sliding');

  // Sliding window state
  const [protocol, setProtocol] = useState<SlidingProtocol>('gbn');
  const [windowSize, setWindowSize] = useState(4);
  const [seqBits, setSeqBits] = useState(3);
  const [totalFrames, setTotalFrames] = useState(7);
  const [lostDataSeqs, setLostDataSeqs] = useState<number[]>([2]);
  const [lostAckSeqs, setLostAckSeqs] = useState<number[]>([]);
  const [eventIdx, setEventIdx] = useState(0);
  const [playing, setPlaying] = useState(false);

  // Waveform & CRC state
  const [bitStream, setBitStream] = useState('10110010');
  const [crcData, setCrcData] = useState('101001');
  const [crcGen, setCrcGen] = useState('1101');
  const [flippedBits, setFlippedBits] = useState<number[]>([]);

  const sw = useMemo(
    () =>
      simulateSlidingWindow({
        protocol,
        totalFrames,
        windowSize,
        seqBits,
        lostDataSeqs,
        lostAckSeqs,
      }),
    [protocol, totalFrames, windowSize, seqBits, lostDataSeqs, lostAckSeqs],
  );

  const maxIdx = Math.max(0, sw.events.length - 1);
  const curIdx = Math.min(eventIdx, maxIdx);
  const curEv = sw.events[curIdx] ?? null;

  useEffect(() => {
    if (!playing) return;
    if (curIdx >= maxIdx) {
      setPlaying(false);
      return;
    }
    const id = window.setInterval(() => {
      setEventIdx((v) => (v < maxIdx ? v + 1 : v));
    }, 640);
    return () => window.clearInterval(id);
  }, [playing, curIdx, maxIdx]);

  const crc = useMemo(
    () => computeCrcMod2(crcData, crcGen, flippedBits),
    [crcData, crcGen, flippedBits],
  );

  function toggleLoss(
    list: number[],
    setList: (next: number[]) => void,
    seq: number,
  ) {
    setPlaying(false);
    setEventIdx(0);
    setList(
      list.includes(seq) ? list.filter((x) => x !== seq) : [...list, seq],
    );
  }

  return (
    <div className="cs-scroll-stage">
      <div className="cs-subbar">
        <div className="cs-segmented">
          <button
            type="button"
            className={subTab === 'sliding' ? 'is-on' : ''}
            onClick={() => setSubTab('sliding')}
          >
            可靠传输滑动窗口 (停等 / GBN / SR)
          </button>
          <button
            type="button"
            className={subTab === 'crc-wave' ? 'is-on' : ''}
            onClick={() => setSubTab('crc-wave')}
          >
            物理层波形编码 & CRC 模 2 校验
          </button>
        </div>

        {subTab === 'sliding' && (
          <div className="cs-toolbar-right">
            <div className="cs-segmented">
              {(
                [
                  ['stop-wait', '停等'],
                  ['gbn', 'GBN 后退 N 帧'],
                  ['sr', 'SR 选择重传'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={protocol === id ? 'is-on' : ''}
                  onClick={() => {
                    setPlaying(false);
                    setProtocol(id);
                    setEventIdx(0);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="cs-pill-btn"
              onClick={() => {
                setPlaying(false);
                setEventIdx(0);
              }}
            >
              重置
            </button>
            <button
              type="button"
              className="cs-pill-btn"
              disabled={curIdx <= 0}
              onClick={() => {
                setPlaying(false);
                setEventIdx((v) => Math.max(0, v - 1));
              }}
            >
              上一步
            </button>
            <button
              type="button"
              className="cs-primary-btn"
              onClick={() => {
                if (curIdx >= maxIdx) setEventIdx(0);
                setPlaying((v) => !v);
              }}
            >
              {playing ? '暂停' : '播放'}
            </button>
            <button
              type="button"
              className="cs-pill-btn"
              disabled={curIdx >= maxIdx}
              onClick={() => {
                setPlaying(false);
                setEventIdx((v) => Math.min(maxIdx, v + 1));
              }}
            >
              下一步
            </button>
          </div>
        )}
      </div>

      {subTab === 'sliding' ? (
        <div className="cs-alu-grid">
          {/* Config + Fault Injection Strip */}
          <section className="cs-card">
            <div className="cs-line-between">
              <div className="cs-inline-actions">
                <label className="cs-inline-field">
                  <span>发送窗口 Ws</span>
                  <input
                    className="cs-short-input"
                    type="number"
                    min={1}
                    max={7}
                    disabled={protocol === 'stop-wait'}
                    value={protocol === 'stop-wait' ? 1 : windowSize}
                    onChange={(e) => {
                      setWindowSize(
                        Math.max(1, Math.min(7, Number(e.target.value) || 1)),
                      );
                      setEventIdx(0);
                    }}
                  />
                </label>
                <label className="cs-inline-field">
                  <span>序号比特 k</span>
                  <input
                    className="cs-short-input"
                    type="number"
                    min={1}
                    max={4}
                    value={seqBits}
                    onChange={(e) => {
                      setSeqBits(
                        Math.max(1, Math.min(4, Number(e.target.value) || 2)),
                      );
                      setEventIdx(0);
                    }}
                  />
                </label>
                <label className="cs-inline-field">
                  <span>总帧数</span>
                  <input
                    className="cs-short-input"
                    type="number"
                    min={3}
                    max={10}
                    value={totalFrames}
                    onChange={(e) => {
                      setTotalFrames(
                        Math.max(3, Math.min(10, Number(e.target.value) || 6)),
                      );
                      setEventIdx(0);
                    }}
                  />
                </label>
              </div>
              <span
                className={`cs-verdict ${sw.windowInvariantOk ? 'is-hit' : 'is-miss'}`}
              >
                {sw.windowInvariantOk
                  ? '✓ 序号空间合法'
                  : '⚠ 窗口超界（可能新旧帧混淆）'}
              </span>
            </div>
            <p className="cs-explain-box">{sw.invariantNote}</p>

            {/* Interactive Per-Frame Loss Injection */}
            <div className="cs-line-between">
              <div className="cs-inline-actions">
                <span className="cs-panel-kicker">
                  点击注入「数据帧丢包」：
                </span>
                {Array.from({ length: totalFrames }, (_, s) => (
                  <button
                    key={s}
                    type="button"
                    className={`cs-mini-btn${lostDataSeqs.includes(s) ? ' cs-danger-btn' : ''}`}
                    onClick={() => toggleLoss(lostDataSeqs, setLostDataSeqs, s)}
                  >
                    F{s} {lostDataSeqs.includes(s) ? '✕丢' : ''}
                  </button>
                ))}
              </div>
              <div className="cs-inline-actions">
                <span className="cs-panel-kicker">注入「ACK 丢包」：</span>
                {Array.from({ length: totalFrames }, (_, s) => (
                  <button
                    key={s}
                    type="button"
                    className={`cs-mini-btn${lostAckSeqs.includes(s) ? ' cs-danger-btn' : ''}`}
                    onClick={() => toggleLoss(lostAckSeqs, setLostAckSeqs, s)}
                  >
                    ACK{s} {lostAckSeqs.includes(s) ? '✕丢' : ''}
                  </button>
                ))}
              </div>
            </div>
          </section>

          {/* KPIs */}
          <div className="cs-kv-grid is-4">
            <div className="cs-kv cs-card">
              <span>总发送帧次</span>
              <strong>{sw.totalTransmissions} 次</strong>
            </div>
            <div className="cs-kv cs-card">
              <span>重传帧数</span>
              <strong>{sw.retransmissions} 帧</strong>
            </div>
            <div className="cs-kv cs-card">
              <span>有效信道利用率</span>
              <strong>{sw.efficiencyPercent.toFixed(1)}%</strong>
            </div>
            <div className="cs-kv cs-card">
              <span>当前步进事件</span>
              <strong>
                {curIdx + 1} / {sw.events.length}
              </strong>
            </div>
          </div>

          {/* Sender & Receiver Window Visual Bars */}
          {curEv && (
            <section className="cs-card">
              <div className="cs-line-between">
                <strong>发送端 & 接收端实时窗口状态</strong>
                <span className="cs-badge">{curEv.detail}</span>
              </div>
              <div className="cs-win-track">
                <span className="cs-win-lbl">发送端 (Ws={sw.effectiveWs})</span>
                <div className="cs-win-cells">
                  {Array.from({ length: totalFrames }, (_, seq) => {
                    const isAcked = curEv.ackedSeqs.includes(seq);
                    const inWin =
                      seq >= curEv.senderBase && seq <= curEv.senderWindowEnd;
                    const isSent = seq < curEv.senderNext;
                    return (
                      <div
                        key={seq}
                        className={`cs-win-cell${isAcked ? ' is-acked' : inWin && isSent ? ' is-flight' : inWin ? ' is-win' : ''}`}
                      >
                        <strong>F{seq}</strong>
                        <small>
                          {isAcked
                            ? '已确认'
                            : inWin && isSent
                              ? '在途'
                              : inWin
                                ? '窗内'
                                : '待发'}
                        </small>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="cs-win-track">
                <span className="cs-win-lbl">接收端 (Wr={sw.effectiveWr})</span>
                <div className="cs-win-cells">
                  {Array.from({ length: totalFrames }, (_, seq) => {
                    const delivered = seq < curEv.receiverBase;
                    const buffered = curEv.receiverBuffered.includes(seq);
                    const inRcv =
                      seq >= curEv.receiverBase &&
                      seq < curEv.receiverBase + sw.effectiveWr;
                    return (
                      <div
                        key={seq}
                        className={`cs-win-cell${delivered ? ' is-acked' : buffered ? ' is-buf' : inRcv ? ' is-win' : ''}`}
                      >
                        <strong>F{seq}</strong>
                        <small>
                          {delivered
                            ? '已交付'
                            : buffered
                              ? '失序缓存'
                              : inRcv
                                ? '期望'
                                : '窗外'}
                        </small>
                      </div>
                    );
                  })}
                </div>
              </div>
            </section>
          )}

          {/* Event Timeline */}
          <section className="cs-card">
            <div className="cs-panel-kicker">
              传输时序事件流（点击任意事件跳转）
            </div>
            <div className="cs-step-list">
              {sw.events.map((ev, i) => (
                <button
                  key={ev.tick}
                  type="button"
                  className={`cs-event-row is-${ev.kind}${i === curIdx ? ' is-current' : ''}`}
                  onClick={() => {
                    setPlaying(false);
                    setEventIdx(i);
                  }}
                >
                  <span className="cs-mono">T{ev.tick}</span>
                  <strong>F{ev.seq}</strong>
                  <span>{ev.detail}</span>
                </button>
              ))}
            </div>
          </section>
        </div>
      ) : (
        <div className="cs-alu-grid">
          {/* Line Coding Waveforms */}
          <section className="cs-card">
            <div className="cs-line-between">
              <div className="cs-inline-field">
                <strong>物理层比特流</strong>
                <input
                  value={bitStream}
                  maxLength={16}
                  onChange={(e) =>
                    setBitStream(e.target.value.replace(/[^01]/g, ''))
                  }
                />
              </div>
              <span className="cs-muted">
                输入 0/1 序列，同步观察三种经典 408 编码波形
              </span>
            </div>
            <WaveformSvg
              bits={bitStream}
              scheme="nrz"
              title="不归零编码 (NRZ)"
            />
            <WaveformSvg
              bits={bitStream}
              scheme="manchester"
              title="曼彻斯特编码 (IEEE 802.3：1=低→高，0=高→低)"
            />
            <WaveformSvg
              bits={bitStream}
              scheme="diff-manchester"
              title="差分曼彻斯特编码 (0=起点跳变，1=起点不跳变)"
            />
          </section>

          {/* CRC Modulo-2 Calculator */}
          <section className="cs-card">
            <div className="cs-line-between">
              <strong>CRC 循环冗余校验（模 2 除法 + 信道翻位验错）</strong>
              <div className="cs-inline-actions">
                <label className="cs-inline-field">
                  <span>数据 M</span>
                  <input
                    className="cs-short-input"
                    value={crcData}
                    onChange={(e) => {
                      setCrcData(e.target.value.replace(/[^01]/g, ''));
                      setFlippedBits([]);
                    }}
                  />
                </label>
                <label className="cs-inline-field">
                  <span>生成多项式 G</span>
                  <input
                    className="cs-short-input"
                    value={crcGen}
                    onChange={(e) => {
                      setCrcGen(e.target.value.replace(/[^01]/g, ''));
                      setFlippedBits([]);
                    }}
                  />
                </label>
                <button
                  type="button"
                  className="cs-pill-btn"
                  onClick={() => setFlippedBits([])}
                >
                  清除翻位
                </button>
              </div>
            </div>

            <div className="cs-kv-grid is-4">
              <div className="cs-kv">
                <span>补零后被除数</span>
                <strong className="cs-mono">{crc.paddedData}</strong>
              </div>
              <div className="cs-kv">
                <span>校验码 FCS ({crc.degree}b)</span>
                <strong className="cs-mono">{crc.fcs}</strong>
              </div>
              <div className="cs-kv">
                <span>发送帧 M + FCS</span>
                <strong className="cs-mono">{crc.transmittedFrame}</strong>
              </div>
              <div className="cs-kv">
                <span>接收端余数校验</span>
                <strong
                  className={crc.errorDetected ? 'cs-err-text' : 'cs-ok-text'}
                >
                  {crc.syndrome}（{crc.errorDetected ? '检出误码!' : '无错通过'}
                  ）
                </strong>
              </div>
            </div>

            <div className="cs-stack">
              <span className="cs-panel-kicker">
                点击下方发送帧任意比特模拟信道干扰翻位：
              </span>
              <div className="cs-bit-row">
                {crc.receivedFrame.split('').map((b, idx) => {
                  const isFcs = idx >= crc.dataBits.length;
                  const isFlipped = crc.flippedIndices.includes(idx);
                  return (
                    <button
                      key={idx}
                      type="button"
                      className={`cs-bit-cell${isFcs ? ' is-exp' : ''}${isFlipped ? ' is-sign is-one' : b === '1' ? ' is-one' : ''}`}
                      onClick={() =>
                        setFlippedBits((prev) =>
                          prev.includes(idx)
                            ? prev.filter((x) => x !== idx)
                            : [...prev, idx],
                        )
                      }
                    >
                      <span className="cs-bit-idx">
                        {isFcs ? `R${idx - crc.dataBits.length}` : `D${idx}`}
                      </span>
                      <strong>{b}</strong>
                    </button>
                  );
                })}
              </div>
            </div>

            <table className="cs-data-table">
              <thead>
                <tr>
                  <th>位序</th>
                  <th>商位</th>
                  <th>当前窗口</th>
                  <th>异或多项式</th>
                  <th>步余数</th>
                </tr>
              </thead>
              <tbody>
                {crc.steps.map((st) => (
                  <tr key={st.pos}>
                    <td className="cs-mono">{st.pos}</td>
                    <td className="cs-mono">{st.quotientBit}</td>
                    <td className="cs-mono">{st.windowBefore}</td>
                    <td className="cs-mono">{st.xorWith}</td>
                    <td className="cs-mono">{st.remainderAfter}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </div>
      )}
    </div>
  );
}
