import { useMemo, useState } from 'react';
import {
  FULL_STACK_ENCAPSULATION,
  simulateTcpCongestion,
  TCP_HANDSHAKE_STEPS,
  TCP_TEARDOWN_STEPS,
  type TcpCongestionVariant,
  type TcpFaultKind,
} from '../engines/net-sim';

type SubTab = 'congestion' | 'handshake' | 'encap';

export function NetTcpLab() {
  const [subTab, setSubTab] = useState<SubTab>('congestion');

  // Congestion control state
  const [variant, setVariant] = useState<TcpCongestionVariant>('reno');
  const [initialSsthresh, setInitialSsthresh] = useState(16);
  const [rwnd, setRwnd] = useState(28);
  const [maxRtt] = useState(20);
  const [faults, setFaults] = useState<Record<number, TcpFaultKind>>({
    8: 'triple-dup-ack',
    14: 'timeout',
  });
  const [selectedRtt, setSelectedRtt] = useState(8);

  // Handshake / teardown state
  const [connMode, setConnMode] = useState<'handshake' | 'teardown'>(
    'handshake',
  );
  const [hsStep, setHsStep] = useState(3);

  // Encapsulation active layer
  const [activeLayer, setActiveLayer] = useState(0);

  const renoPts = useMemo(
    () =>
      simulateTcpCongestion({
        variant: 'reno',
        initialSsthresh,
        rwnd,
        maxRtt,
        faults,
      }),
    [initialSsthresh, rwnd, maxRtt, faults],
  );
  const tahoePts = useMemo(
    () =>
      simulateTcpCongestion({
        variant: 'tahoe',
        initialSsthresh,
        rwnd,
        maxRtt,
        faults,
      }),
    [initialSsthresh, rwnd, maxRtt, faults],
  );

  const activePts = variant === 'reno' ? renoPts : tahoePts;
  const maxY = Math.max(
    24,
    rwnd + 2,
    ...renoPts.map((p) => Math.max(p.cwnd, p.ssthresh)),
    ...tahoePts.map((p) => Math.max(p.cwnd, p.ssthresh)),
  );

  const chartW = 700;
  const chartH = 220;
  const padL = 38;
  const padR = 16;
  const padT = 16;
  const padB = 28;
  const xOf = (rtt: number) =>
    padL + ((rtt - 1) / Math.max(1, maxRtt - 1)) * (chartW - padL - padR);
  const yOf = (val: number) =>
    chartH - padB - (val / maxY) * (chartH - padT - padB);

  const polylineOf = (pts: typeof renoPts) =>
    pts
      .map((p) => `${xOf(p.rtt).toFixed(1)},${yOf(p.cwnd).toFixed(1)}`)
      .join(' ');

  const ssthreshPath = activePts
    .map((p) => `${xOf(p.rtt).toFixed(1)},${yOf(p.ssthresh).toFixed(1)}`)
    .join(' ');

  function setFaultAt(rtt: number, kind: TcpFaultKind | null) {
    setFaults((prev) => {
      const next = { ...prev };
      if (!kind) delete next[rtt];
      else next[rtt] = kind;
      return next;
    });
  }

  const currentPt = activePts[selectedRtt - 1] ?? activePts[0];
  const connSteps =
    connMode === 'handshake' ? TCP_HANDSHAKE_STEPS : TCP_TEARDOWN_STEPS;

  return (
    <div className="cs-scroll-stage">
      <div className="cs-subbar">
        <div className="cs-segmented">
          <button
            type="button"
            className={subTab === 'congestion' ? 'is-on' : ''}
            onClick={() => setSubTab('congestion')}
          >
            TCP 拥塞控制曲线 (Reno vs Tahoe)
          </button>
          <button
            type="button"
            className={subTab === 'handshake' ? 'is-on' : ''}
            onClick={() => setSubTab('handshake')}
          >
            三次握手 & 四次挥手状态机
          </button>
          <button
            type="button"
            className={subTab === 'encap' ? 'is-on' : ''}
            onClick={() => setSubTab('encap')}
          >
            五层协议栈封装剥壳
          </button>
        </div>

        {subTab === 'congestion' && (
          <div className="cs-toolbar-right">
            <div className="cs-segmented">
              <button
                type="button"
                className={variant === 'reno' ? 'is-on' : ''}
                onClick={() => setVariant('reno')}
              >
                TCP Reno (快恢复)
              </button>
              <button
                type="button"
                className={variant === 'tahoe' ? 'is-on' : ''}
                onClick={() => setVariant('tahoe')}
              >
                TCP Tahoe
              </button>
            </div>
            <label className="cs-inline-field">
              <span>初始 ssthresh</span>
              <input
                type="number"
                className="cs-short-input"
                min={4}
                max={32}
                value={initialSsthresh}
                onChange={(e) =>
                  setInitialSsthresh(Math.max(4, Number(e.target.value) || 16))
                }
              />
            </label>
            <label className="cs-inline-field">
              <span>rwnd</span>
              <input
                type="number"
                className="cs-short-input"
                min={4}
                max={64}
                value={rwnd}
                onChange={(e) =>
                  setRwnd(Math.max(4, Number(e.target.value) || 24))
                }
              />
            </label>
          </div>
        )}
      </div>

      {subTab === 'congestion' && (
        <div className="cs-alu-grid">
          <section className="cs-card">
            <div className="cs-line-between">
              <strong>
                拥塞窗口 cwnd 随传输轮次 (RTT)
                演化（点击任意圆点选中轮次并注入事件）
              </strong>
              <div className="cs-inline-actions">
                <span className="cs-badge">
                  实线 = 当前 {variant.toUpperCase()}
                </span>
                <span className="cs-badge">虚线 = ssthresh 门限</span>
                <span className="cs-badge">淡线 = 对比算法</span>
              </div>
            </div>

            <svg viewBox={`0 0 ${chartW} ${chartH}`} className="cs-tcp-svg">
              {/* Grid lines */}
              {[0, 0.25, 0.5, 0.75, 1].map((t) => {
                const val = Math.round(maxY * t);
                const y = yOf(val);
                return (
                  <g key={t}>
                    <line
                      x1={padL}
                      y1={y}
                      x2={chartW - padR}
                      y2={y}
                      className="cs-wave-grid"
                    />
                    <text
                      x={padL - 6}
                      y={y + 4}
                      textAnchor="end"
                      className="cs-dp-sub"
                    >
                      {val}
                    </text>
                  </g>
                );
              })}

              {/* rwnd cap line */}
              <line
                x1={padL}
                y1={yOf(rwnd)}
                x2={chartW - padR}
                y2={yOf(rwnd)}
                className="cs-tcp-rwnd"
              />
              {/* Comparison variant ghost curve */}
              <polyline
                points={polylineOf(variant === 'reno' ? tahoePts : renoPts)}
                className="cs-tcp-ghost"
              />
              {/* ssthresh */}
              <polyline points={ssthreshPath} className="cs-tcp-thresh" />
              {/* Main cwnd */}
              <polyline
                points={polylineOf(activePts)}
                className="cs-tcp-main"
              />

              {activePts.map((p) => {
                const cx = xOf(p.rtt);
                const cy = yOf(p.cwnd);
                const fault = faults[p.rtt];
                return (
                  <g
                    key={p.rtt}
                    className="cs-tcp-dot-group"
                    onClick={() => setSelectedRtt(p.rtt)}
                  >
                    <circle
                      cx={cx}
                      cy={cy}
                      r={selectedRtt === p.rtt ? 6 : fault ? 5.2 : 3.8}
                      className={`cs-tcp-dot${fault === 'timeout' ? ' is-timeout' : fault === 'triple-dup-ack' ? ' is-dup' : ''}${selectedRtt === p.rtt ? ' is-selected' : ''}`}
                    />
                    <text
                      x={cx}
                      y={chartH - 8}
                      textAnchor="middle"
                      className="cs-dp-sub"
                    >
                      {p.rtt}
                    </text>
                  </g>
                );
              })}
            </svg>

            {currentPt && (
              <div className="cs-line-between cs-explain-box">
                <div>
                  <strong>
                    第 {currentPt.rtt} 轮 RTT · cwnd={currentPt.cwnd} MSS ·
                    ssthresh={currentPt.ssthresh} · 实际发送窗 min(cwnd, rwnd)=
                    {currentPt.effectiveWin}
                  </strong>
                  <div>{currentPt.event}</div>
                </div>
                <div className="cs-inline-actions">
                  <button
                    type="button"
                    className={`cs-pill-btn${faults[currentPt.rtt] === 'triple-dup-ack' ? ' is-on' : ''}`}
                    onClick={() =>
                      setFaultAt(
                        currentPt.rtt,
                        faults[currentPt.rtt] === 'triple-dup-ack'
                          ? null
                          : 'triple-dup-ack',
                      )
                    }
                  >
                    注入 3-Dup-ACK
                  </button>
                  <button
                    type="button"
                    className={`cs-pill-btn${faults[currentPt.rtt] === 'timeout' ? ' cs-danger-btn' : ''}`}
                    onClick={() =>
                      setFaultAt(
                        currentPt.rtt,
                        faults[currentPt.rtt] === 'timeout' ? null : 'timeout',
                      )
                    }
                  >
                    注入 RTO 超时
                  </button>
                </div>
              </div>
            )}
          </section>
        </div>
      )}

      {subTab === 'handshake' && (
        <div className="cs-alu-grid">
          <section className="cs-card">
            <div className="cs-line-between">
              <div className="cs-segmented">
                <button
                  type="button"
                  className={connMode === 'handshake' ? 'is-on' : ''}
                  onClick={() => {
                    setConnMode('handshake');
                    setHsStep(3);
                  }}
                >
                  三次握手 (建立连接)
                </button>
                <button
                  type="button"
                  className={connMode === 'teardown' ? 'is-on' : ''}
                  onClick={() => {
                    setConnMode('teardown');
                    setHsStep(4);
                  }}
                >
                  四次挥手 (释放连接)
                </button>
              </div>
              <div className="cs-inline-actions">
                <button
                  type="button"
                  className="cs-pill-btn"
                  disabled={hsStep <= 1}
                  onClick={() => setHsStep((s) => Math.max(1, s - 1))}
                >
                  上一步
                </button>
                <span className="cs-mono cs-muted">
                  第 {Math.min(hsStep, connSteps.length)} / {connSteps.length}{' '}
                  次报文
                </span>
                <button
                  type="button"
                  className="cs-primary-btn"
                  disabled={hsStep >= connSteps.length}
                  onClick={() =>
                    setHsStep((s) => Math.min(connSteps.length, s + 1))
                  }
                >
                  下一步
                </button>
              </div>
            </div>

            <div className="cs-hs-list">
              {connSteps.slice(0, hsStep).map((st) => (
                <div key={st.step} className="cs-hs-row">
                  <span className="cs-badge">{st.clientState}</span>
                  <div
                    className={`cs-hs-arrow ${st.dir === 'C->S' ? 'is-right' : 'is-left'}`}
                  >
                    <div className="cs-hs-meta">
                      <strong>{st.flags}</strong>
                      <code>
                        {st.seq} · {st.ack}
                      </code>
                    </div>
                    <div className="cs-hs-line">
                      {st.dir === 'C->S'
                        ? '───────────────▶'
                        : '◀───────────────'}
                    </div>
                    <small className="cs-muted">{st.note}</small>
                  </div>
                  <span className="cs-badge">{st.serverState}</span>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {subTab === 'encap' && (
        <div className="cs-alu-grid">
          <div className="cs-card-pair">
            <section className="cs-card">
              <strong>发送端自顶向下逐层封装（点击任意协议层剥壳解剖）</strong>
              <div className="cs-stack">
                {FULL_STACK_ENCAPSULATION.map((layer, idx) => (
                  <button
                    key={layer.layer}
                    type="button"
                    className={`cs-encap-bar${activeLayer === idx ? ' is-on' : ''}`}
                    style={{ marginLeft: idx * 8 }}
                    onClick={() => setActiveLayer(idx)}
                  >
                    <strong>{layer.layer}</strong>
                    <span>{layer.pdu}</span>
                    <code className="cs-muted">{layer.headerSize}</code>
                  </button>
                ))}
              </div>
            </section>

            <section className="cs-card">
              <strong>
                {FULL_STACK_ENCAPSULATION[activeLayer].layer} ·{' '}
                {FULL_STACK_ENCAPSULATION[activeLayer].pdu} 首部字段
              </strong>
              <div className="cs-step-list">
                {FULL_STACK_ENCAPSULATION[activeLayer].fields.map((f) => (
                  <div key={f.name} className="cs-step-item">
                    <strong>{f.name}</strong>
                    <code className="cs-mono">{f.value}</code>
                  </div>
                ))}
              </div>
              <p className="cs-explain-box">
                408 重点：数据包经路由器转发时，
                <strong>源/目的 IP 地址保持不变</strong>（无 NAT
                场景），但每一跳数据链路层的{' '}
                <strong>源/目的 MAC 地址都会重新封装改写</strong>，且 IPv4 的
                TTL 减 1 并重算首部校验和。
              </p>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
