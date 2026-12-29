import { useMemo, useState } from 'react';
import {
  analyzeCidrRoute,
  DEFAULT_ROUTER_LINKS,
  DEFAULT_ROUTER_NODES,
  fragmentIpv4Packet,
  runOspfDijkstra,
  runRipBellmanFord,
  type NetRouterLink,
  type RouteTableEntry,
} from '../engines/net-sim';

type SubTab = 'routing' | 'cidr-frag';

const DEFAULT_ROUTES: RouteTableEntry[] = [
  { id: 'r1', cidr: '202.114.18.0/24', nextHop: '10.0.0.1', iface: 'eth0' },
  { id: 'r2', cidr: '202.114.18.128/25', nextHop: '10.0.0.2', iface: 'eth1' },
  { id: 'r3', cidr: '202.114.18.192/26', nextHop: '直连交付', iface: 'eth2' },
  { id: 'r4', cidr: '202.114.0.0/16', nextHop: '10.0.0.9', iface: 'eth3' },
  {
    id: 'r5',
    cidr: '0.0.0.0/0',
    nextHop: '10.0.0.254 (默认路由)',
    iface: 'wan0',
  },
];

export function NetRoutingLab() {
  const [subTab, setSubTab] = useState<SubTab>('routing');

  // Dynamic routing state (OSPF / RIP)
  const [algo, setAlgo] = useState<'ospf' | 'rip'>('ospf');
  const [links, setLinks] = useState<NetRouterLink[]>(() =>
    DEFAULT_ROUTER_LINKS.map((l) => ({ ...l })),
  );
  const [ripRoundIdx, setRipRoundIdx] = useState(0);
  const [ospfStepIdx, setOspfStepIdx] = useState(0);

  // CIDR & IPv4 fragmentation state
  const [destIp, setDestIp] = useState('202.114.18.210');
  const [packetLen, setPacketLen] = useState(3820);
  const [mtu, setMtu] = useState(1420);

  const ospf = useMemo(
    () => runOspfDijkstra(DEFAULT_ROUTER_NODES, links, 'R1'),
    [links],
  );
  const ripRounds = useMemo(
    () => runRipBellmanFord(DEFAULT_ROUTER_NODES, links),
    [links],
  );

  const clampedOspfIdx = Math.min(
    ospfStepIdx,
    Math.max(0, ospf.steps.length - 1),
  );
  const curOspf = ospf.steps[clampedOspfIdx] ?? null;

  const clampedRipIdx = Math.min(
    ripRoundIdx,
    Math.max(0, ripRounds.length - 1),
  );
  const curRip = ripRounds[clampedRipIdx] ?? null;

  const cidrRes = useMemo(
    () => analyzeCidrRoute(destIp, DEFAULT_ROUTES),
    [destIp],
  );
  const fragRes = useMemo(
    () => fragmentIpv4Packet(packetLen, mtu, 20),
    [packetLen, mtu],
  );

  function toggleLinkUp(id: string) {
    setLinks((prev) =>
      prev.map((l) => (l.id === id ? { ...l, up: !l.up } : l)),
    );
  }

  function updateLinkCost(id: string, cost: number) {
    const safe = Math.max(1, Math.min(20, cost || 1));
    setLinks((prev) =>
      prev.map((l) => (l.id === id ? { ...l, cost: safe } : l)),
    );
  }

  const spfSet = useMemo(() => {
    const set = new Set<string>();
    for (const [a, b] of ospf.spfEdges) {
      set.add(`${a}-${b}`);
      set.add(`${b}-${a}`);
    }
    return set;
  }, [ospf.spfEdges]);

  return (
    <div className="cs-scroll-stage">
      <div className="cs-subbar">
        <div className="cs-segmented">
          <button
            type="button"
            className={subTab === 'routing' ? 'is-on' : ''}
            onClick={() => setSubTab('routing')}
          >
            OSPF (Dijkstra) & RIP (距离向量) 动态拓扑
          </button>
          <button
            type="button"
            className={subTab === 'cidr-frag' ? 'is-on' : ''}
            onClick={() => setSubTab('cidr-frag')}
          >
            CIDR 最长前缀匹配 & IPv4 分片计算
          </button>
        </div>

        {subTab === 'routing' && (
          <div className="cs-toolbar-right">
            <div className="cs-segmented">
              <button
                type="button"
                className={algo === 'ospf' ? 'is-on' : ''}
                onClick={() => setAlgo('ospf')}
              >
                OSPF 链路状态 (SPF)
              </button>
              <button
                type="button"
                className={algo === 'rip' ? 'is-on' : ''}
                onClick={() => setAlgo('rip')}
              >
                RIP 距离向量 (跳数)
              </button>
            </div>
            <button
              type="button"
              className="cs-pill-btn"
              onClick={() =>
                setLinks(DEFAULT_ROUTER_LINKS.map((l) => ({ ...l })))
              }
            >
              恢复默认拓扑
            </button>
          </div>
        )}
      </div>

      {subTab === 'routing' ? (
        <div className="cs-alu-grid">
          <div className="cs-card-pair">
            {/* Interactive Router Topology SVG */}
            <section className="cs-card">
              <div className="cs-line-between">
                <strong>可交互路由拓扑（点击任意链路模拟断网/恢复）</strong>
                <span className="cs-muted">
                  {algo === 'ospf'
                    ? '高亮绿线 = R1 最短路径生成树 (SPF)'
                    : `RIP 跳数上限 16，共收敛 ${ripRounds.length - 1} 轮`}
                </span>
              </div>
              <svg viewBox="0 0 584 240" className="cs-topo-svg">
                {links.map((l) => {
                  const na = DEFAULT_ROUTER_NODES.find((n) => n.id === l.a)!;
                  const nb = DEFAULT_ROUTER_NODES.find((n) => n.id === l.b)!;
                  const inSpf =
                    algo === 'ospf' && l.up && spfSet.has(`${l.a}-${l.b}`);
                  const mx = (na.x + nb.x) / 2;
                  const my = (na.y + nb.y) / 2;
                  return (
                    <g
                      key={l.id}
                      className="cs-topo-link"
                      onClick={() => toggleLinkUp(l.id)}
                    >
                      <line
                        x1={na.x}
                        y1={na.y}
                        x2={nb.x}
                        y2={nb.y}
                        className={`cs-topo-line${!l.up ? ' is-down' : inSpf ? ' is-spf' : ''}`}
                      />
                      <rect
                        x={mx - 14}
                        y={my - 10}
                        width={28}
                        height={20}
                        rx={5}
                        className={`cs-topo-cost-bg${!l.up ? ' is-down' : inSpf ? ' is-spf' : ''}`}
                      />
                      <text
                        x={mx}
                        y={my + 4}
                        textAnchor="middle"
                        className="cs-topo-cost"
                      >
                        {l.up ? (algo === 'rip' ? '1' : l.cost) : '✕'}
                      </text>
                    </g>
                  );
                })}
                {DEFAULT_ROUTER_NODES.map((n) => {
                  const d = ospf.finalDist[n.id];
                  const visited =
                    algo === 'ospf' && curOspf?.visited.includes(n.id);
                  return (
                    <g key={n.id} transform={`translate(${n.x}, ${n.y})`}>
                      {/* Cisco/IEEE 4-Way L3 Router Visual Badge */}
                      <circle
                        r={24}
                        className={`cs-topo-node${visited ? ' is-visited' : ''}`}
                      />
                      <path
                        d="M0 -20v5.5M-2.4 -17.5L0 -20l2.4 2.5M0 20v-5.5M-2.4 17.5L0 20l2.4 -2.5M-20 0h5.5M-17.5 -2.4L-14.5 0l-3 2.4M20 0h-5.5M17.5 -2.4L14.5 0l3 2.4"
                        className="cs-router-arrows"
                      />
                      <rect
                        x={-13}
                        y={-11}
                        width={26}
                        height={22}
                        rx={5}
                        fill="var(--ui-surface-card)"
                        fillOpacity={0.92}
                      />
                      <text y={-1} textAnchor="middle" className="cs-dp-title">
                        {n.id}
                      </text>
                      <text
                        y={9.5}
                        textAnchor="middle"
                        className="cs-dp-sub cs-mono"
                      >
                        {algo === 'ospf'
                          ? d >= 9999
                            ? '∞'
                            : `d=${d}`
                          : `h=${curRip?.tables.R1[n.id].dist ?? 16}`}
                      </text>
                    </g>
                  );
                })}
              </svg>

              {/* Editable link weights */}
              <div className="cs-link-cost-grid">
                {links.map((l) => (
                  <div key={l.id} className="cs-link-cost-item">
                    <button
                      type="button"
                      className={`cs-mini-btn${!l.up ? ' cs-danger-btn' : ''}`}
                      onClick={() => toggleLinkUp(l.id)}
                    >
                      {l.a}-{l.b} {l.up ? '通' : '断'}
                    </button>
                    {algo === 'ospf' && (
                      <input
                        type="number"
                        min={1}
                        max={20}
                        value={l.cost}
                        disabled={!l.up}
                        onChange={(e) =>
                          updateLinkCost(l.id, Number(e.target.value))
                        }
                      />
                    )}
                  </div>
                ))}
              </div>
            </section>

            {/* Step-by-step Table (Dijkstra or RIP Distance Vector) */}
            <section className="cs-card">
              {algo === 'ospf' ? (
                <>
                  <div className="cs-line-between">
                    <strong>OSPF Dijkstra 逐步松弛表 (源 R1)</strong>
                    <div className="cs-inline-actions">
                      <button
                        type="button"
                        className="cs-mini-btn"
                        disabled={clampedOspfIdx <= 0}
                        onClick={() =>
                          setOspfStepIdx((v) => Math.max(0, v - 1))
                        }
                      >
                        上一步
                      </button>
                      <span className="cs-mono cs-muted">
                        {clampedOspfIdx + 1}/{ospf.steps.length}
                      </span>
                      <button
                        type="button"
                        className="cs-mini-btn"
                        disabled={clampedOspfIdx >= ospf.steps.length - 1}
                        onClick={() =>
                          setOspfStepIdx((v) =>
                            Math.min(ospf.steps.length - 1, v + 1),
                          )
                        }
                      >
                        下一步
                      </button>
                    </div>
                  </div>
                  {curOspf && <p className="cs-explain-box">{curOspf.note}</p>}
                  <table className="cs-data-table">
                    <thead>
                      <tr>
                        <th>步</th>
                        <th>选定 S</th>
                        {DEFAULT_ROUTER_NODES.map((n) => (
                          <th key={n.id}>{n.id}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {ospf.steps.map((st, idx) => (
                        <tr
                          key={st.step}
                          className={idx === clampedOspfIdx ? 'is-current' : ''}
                          onClick={() => setOspfStepIdx(idx)}
                        >
                          <td className="cs-mono">{st.step}</td>
                          <td className="cs-mono">
                            <strong>{st.picked}</strong>
                          </td>
                          {DEFAULT_ROUTER_NODES.map((n) => (
                            <td key={n.id} className="cs-mono">
                              {st.dist[n.id] >= 9999 ? '∞' : st.dist[n.id]}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </>
              ) : (
                <>
                  <div className="cs-line-between">
                    <strong>RIP 距离向量收敛轮次 (R1 路由表)</strong>
                    <div className="cs-inline-actions">
                      {ripRounds.map((r, idx) => (
                        <button
                          key={r.round}
                          type="button"
                          className={`cs-mini-btn${idx === clampedRipIdx ? ' cs-primary-btn' : ''}`}
                          onClick={() => setRipRoundIdx(idx)}
                        >
                          第{r.round}轮
                        </button>
                      ))}
                    </div>
                  </div>
                  <p className="cs-explain-box">
                    RIP 以跳数为度量（最大 15 跳，16
                    表示不可达），每轮与相邻路由器交换整个距离向量表并执行
                    Bellman-Ford 更新。
                  </p>
                  {curRip && (
                    <table className="cs-data-table">
                      <thead>
                        <tr>
                          <th>目的网络</th>
                          <th>跳数距离</th>
                          <th>下一跳</th>
                        </tr>
                      </thead>
                      <tbody>
                        {DEFAULT_ROUTER_NODES.map((dst) => {
                          const row = curRip.tables.R1[dst.id];
                          return (
                            <tr key={dst.id}>
                              <td className="cs-mono">{dst.label}</td>
                              <td className="cs-mono">
                                {row.dist >= 16
                                  ? '16 (不可达)'
                                  : `${row.dist} 跳`}
                              </td>
                              <td className="cs-mono">{row.nextHop}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                </>
              )}
            </section>
          </div>
        </div>
      ) : (
        <div className="cs-alu-grid">
          {/* CIDR Longest-Prefix Match */}
          <section className="cs-card">
            <div className="cs-line-between">
              <div className="cs-inline-field">
                <strong>目的 IP 地址</strong>
                <input
                  value={destIp}
                  onChange={(e) => setDestIp(e.target.value)}
                />
              </div>
              <div className="cs-inline-actions">
                {[
                  '202.114.18.210',
                  '202.114.18.140',
                  '202.114.18.55',
                  '8.8.8.8',
                ].map((ip) => (
                  <button
                    key={ip}
                    type="button"
                    className={`cs-mini-btn${destIp === ip ? ' cs-primary-btn' : ''}`}
                    onClick={() => setDestIp(ip)}
                  >
                    {ip}
                  </button>
                ))}
              </div>
            </div>

            {cidrRes.valid ? (
              <>
                <div className="cs-explain-box cs-mono">
                  二进制：{cidrRes.destBinary} → 命中最高前缀：
                  <strong>
                    {cidrRes.winner
                      ? `${cidrRes.winner.entry.cidr} → 下一跳 ${cidrRes.winner.entry.nextHop} (${cidrRes.winner.entry.iface})`
                      : '无匹配'}
                  </strong>
                </div>
                <table className="cs-data-table">
                  <thead>
                    <tr>
                      <th>路由表前缀</th>
                      <th>子网掩码</th>
                      <th>目的 IP & 掩码</th>
                      <th>匹配结果</th>
                      <th>下一跳 / 接口</th>
                    </tr>
                  </thead>
                  <tbody>
                    {cidrRes.rows.map((r) => (
                      <tr
                        key={r.entry.id}
                        className={r.isWinner ? 'is-current' : ''}
                      >
                        <td className="cs-mono">{r.entry.cidr}</td>
                        <td className="cs-mono">{r.maskIp}</td>
                        <td className="cs-mono">{r.destMaskedIp}</td>
                        <td>
                          {r.isWinner ? (
                            <span className="cs-verdict is-hit">
                              ✓ 最长前缀胜出 (/{r.prefixLen})
                            </span>
                          ) : r.matched ? (
                            <span className="cs-badge">
                              匹配 (/{r.prefixLen})
                            </span>
                          ) : (
                            <span className="cs-muted">不匹配</span>
                          )}
                        </td>
                        <td className="cs-mono">
                          {r.entry.nextHop} · {r.entry.iface}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            ) : (
              <div className="cs-error-banner">
                请输入合法 IPv4 地址（如 202.114.18.210）
              </div>
            )}
          </section>

          {/* IPv4 Fragmentation */}
          <section className="cs-card">
            <div className="cs-line-between">
              <strong>
                IPv4 数据报分片计算器（首部固定 20B，数据 8B 对齐）
              </strong>
              <div className="cs-inline-actions">
                <label className="cs-inline-field">
                  <span>原总长度 (B)</span>
                  <input
                    type="number"
                    className="cs-short-input"
                    value={packetLen}
                    min={20}
                    max={65535}
                    onChange={(e) => setPacketLen(Number(e.target.value) || 20)}
                  />
                </label>
                <label className="cs-inline-field">
                  <span>链路 MTU (B)</span>
                  <input
                    type="number"
                    className="cs-short-input"
                    value={mtu}
                    min={28}
                    max={9000}
                    onChange={(e) => setMtu(Number(e.target.value) || 1500)}
                  />
                </label>
                <button
                  type="button"
                  className="cs-pill-btn"
                  onClick={() => {
                    setPacketLen(3820);
                    setMtu(1420);
                  }}
                >
                  408 真题 (3820 / 1420)
                </button>
              </div>
            </div>

            {fragRes.ok ? (
              <>
                <p className="cs-explain-box">
                  原载荷 = {fragRes.originalPayload} B；每片最大载荷 = ⌊({mtu} −
                  20) / 8⌋ × 8 = <strong>{fragRes.maxDataPerFrag} B</strong>
                  ，共切分为 <strong>{fragRes.fragments.length}</strong> 片。
                </p>
                <table className="cs-data-table">
                  <thead>
                    <tr>
                      <th>分片</th>
                      <th>总长度</th>
                      <th>载荷字节</th>
                      <th>DF / MF</th>
                      <th>片偏移字段 (÷8)</th>
                      <th>原数据字节区间</th>
                    </tr>
                  </thead>
                  <tbody>
                    {fragRes.fragments.map((f) => (
                      <tr key={f.index}>
                        <td className="cs-mono">#{f.index}</td>
                        <td className="cs-mono">{f.totalLength} B</td>
                        <td className="cs-mono">{f.payloadLength} B</td>
                        <td className="cs-mono">
                          DF={f.df}, <strong>MF={f.mf}</strong>
                        </td>
                        <td className="cs-mono">
                          <strong>{f.offsetField}</strong> ({f.offsetBytes} B)
                        </td>
                        <td className="cs-mono cs-muted">{f.byteRange}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            ) : (
              <div className="cs-error-banner">{fragRes.error}</div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
