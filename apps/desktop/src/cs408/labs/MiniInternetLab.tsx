import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as PE,
} from 'react';
import {
  netExportPcap,
  netGetPresets,
  netInspectNode,
  netResetSession,
  netRunCommand,
  netSyncTopology,
  netUpdateLink,
  type CommandRunResult,
  type DeviceKind,
  type FrameTraceEvent,
  type NetLink,
  type NetNode,
  type NetSessionSnapshot,
  type NetTopology,
  type NodeInspectSnapshot,
} from '../engines/net-lab-client';
import { parseMininetDsl, serializeTopologyToDsl } from '../engines/net-dsl';
import { pushPcapToCaptureLab, registerNetLabListener } from '../cs408-runtime';
import {
  LabDivider,
  LabPaneHeader,
  LabPresetSelect,
  LabToolGroup,
} from '../components/LabChrome';

const DEVICE_PALETTE: ReadonlyArray<{
  kind: DeviceKind;
  name: string;
  code: string;
  hint: string;
}> = [
  {
    kind: 'HOST',
    name: '主机 PC',
    code: 'HOST',
    hint: '配备独立协议栈与虚拟终端 (ping / curl / traceroute / dhcp)',
  },
  {
    kind: 'SERVER',
    name: '应用服务器',
    code: 'SRV',
    hint: '支持 HTTP :80 / DNS :53 / Echo :55555 / DHCP :67',
  },
  {
    kind: 'SWITCH',
    name: '二层交换机',
    code: 'SW',
    hint: 'MAC 自学习表 (SAT) + 广播/未知单播泛洪 + 环路抑制',
  },
  {
    kind: 'ROUTER',
    name: '三层路由器',
    code: 'RTR',
    hint: 'LPM 路由转发 + MAC 换头 + TTL-1 + MTU 分片 + ACL',
  },
  {
    kind: 'NAT_GATEWAY',
    name: 'NAT 网关',
    code: 'NAT',
    hint: '私网/公网 PAT 地址端口动态映射与双向改写',
  },
];

const GUIDED_SCENARIOS: Record<
  string,
  ReadonlyArray<{ label: string; nodeId: string; cmd: string; note: string }>
> = {
  'mini-internet-two-lan': [
    {
      label: 'curl Web (DNS+TCP+HTTP)',
      nodeId: 'pc_a',
      cmd: 'curl http://www.seamind.lab/',
      note: '全链路 ARP→DNS→路由换头→TCP握手→HTTP',
    },
    {
      label: 'Echo :55555 回显',
      nodeId: 'pc_a',
      cmd: 'echo echo.seamind.lab 55555 hello_filius',
      note: '官方 55555 端口回显实验',
    },
    {
      label: 'nslookup 域名解析',
      nodeId: 'pc_a',
      cmd: 'nslookup www.seamind.lab',
      note: 'UDP :53 RFC 1035 查询',
    },
    {
      label: '跨网段 Ping Web',
      nodeId: 'pc_a',
      cmd: 'ping -c 2 192.168.2.2',
      note: '观察 MAC 换头与 TTL 64→63',
    },
  ],
  'home-nat-gateway': [
    {
      label: '私网 curl 公网 Web',
      nodeId: 'lan_pc1',
      cmd: 'curl http://198.51.100.80/',
      note: '观察 NAT 改写源 IP/端口与映射表',
    },
    {
      label: '私网 Ping 公网',
      nodeId: 'lan_pc1',
      cmd: 'ping -c 2 198.51.100.80',
      note: 'ICMP ID PAT 转换',
    },
  ],
  'multihop-traceroute-mtu': [
    {
      label: 'Traceroute 三跳探测',
      nodeId: 'src_pc',
      cmd: 'traceroute 10.0.4.2',
      note: '逐跳 TTL=1,2,3 触发 ICMP Time Exceeded',
    },
    {
      label: 'MTU=576 大包分片 Ping',
      nodeId: 'src_pc',
      cmd: 'ping -c 1 -s 1200 10.0.4.2',
      note: '触发真实 3 分片 IPv4 与目的重组',
    },
  ],
  'lossy-tcp-retransmit': [
    {
      label: '30% 丢包 curl (触发 RTO)',
      nodeId: 'cli',
      cmd: 'curl http://10.2.0.2/',
      note: '观察 TCP 指数退避 RTO 重传与可靠交付',
    },
    {
      label: '丢包 Echo :55555',
      nodeId: 'cli',
      cmd: 'echo 10.2.0.2 55555 reliable_tcp',
      note: '重传后完整收到回显',
    },
  ],
  'switch-arp-dhcp': [
    {
      label: 'DHCP DORA 自动拿 IP',
      nodeId: 'pc_new',
      cmd: 'dhcp renew',
      note: 'DISCOVER→OFFER→REQUEST→ACK',
    },
    {
      label: 'Ping PC-2 (学 SAT)',
      nodeId: 'pc_new',
      cmd: 'ping -c 1 192.168.50.2',
      note: '观察交换机从泛洪变为单播',
    },
  ],
};

const QUICK_CLI_CHIPS = [
  'ipconfig',
  'arp -a',
  'route',
  'netstat',
  'ping -c 2 ',
  'traceroute ',
  'nslookup ',
  'curl http://',
  'dhcp renew',
  'help',
];

function protoColor(proto: string, status: FrameTraceEvent['status']): string {
  if (
    status === 'droppedLoss' ||
    status === 'droppedLinkDown' ||
    status === 'droppedAcl' ||
    status === 'droppedMtu'
  ) {
    return '#dc2626';
  }
  switch (proto.toUpperCase()) {
    case 'ARP':
      return '#d97706';
    case 'ICMP':
      return '#16a34a';
    case 'DNS':
      return '#2563eb';
    case 'DHCP':
      return '#0d9488';
    case 'TCP':
      return '#7c3aed';
    case 'HTTP':
      return '#0891b2';
    case 'IPv4':
      return '#ea580c';
    default:
      return '#475569';
  }
}

const NET_CARD_W = 128;
const NET_CARD_H = 82;
const NET_TOP_OFFSET = 46;

function nodeCenter(n: NetNode): { x: number; y: number } {
  return { x: n.x + NET_CARD_W / 2, y: n.y + NET_CARD_H / 2 };
}

function deviceAccentClass(kind: DeviceKind): string {
  switch (kind) {
    case 'ROUTER':
      return 'is-router';
    case 'NAT_GATEWAY':
      return 'is-nat';
    case 'SWITCH':
      return 'is-switch';
    case 'SERVER':
      return 'is-server';
    default:
      return 'is-host';
  }
}

/** Crisp 24×24 vector hardware iconography shared across SVG canvas nodes, left palette & inspector */
function NetDeviceVectorPaths({
  kind,
  hasDns,
  hasHttp,
  hasEcho,
  hasDhcp,
}: {
  kind: DeviceKind;
  hasDns?: boolean;
  hasHttp?: boolean;
  hasEcho?: boolean;
  hasDhcp?: boolean;
}) {
  switch (kind) {
    case 'SWITCH':
      return (
        <>
          {/* 1U Switch Chassis + Opposing L2 Forwarding Arrows + RJ45 Port Row */}
          <rect
            x="2"
            y="4.5"
            width="20"
            height="12.5"
            rx="2.2"
            fill="currentColor"
            fillOpacity="0.1"
          />
          <path d="M5.5 8.5h11.5M14.5 6.5l2.5 2-2.5 2" />
          <path d="M18.5 13H7M9.5 11l-2.5 2 2.5 2" />
          <rect
            x="4.5"
            y="19"
            width="2.4"
            height="2"
            rx="0.5"
            fill="currentColor"
            stroke="none"
          />
          <rect
            x="8.8"
            y="19"
            width="2.4"
            height="2"
            rx="0.5"
            fill="currentColor"
            stroke="none"
          />
          <rect
            x="13"
            y="19"
            width="2.4"
            height="2"
            rx="0.5"
            fill="currentColor"
            stroke="none"
          />
          <rect
            x="17.2"
            y="19"
            width="2.4"
            height="2"
            rx="0.5"
            fill="currentColor"
            stroke="none"
          />
        </>
      );
    case 'ROUTER':
      return (
        <>
          {/* Classic IEEE / Cisco 4-Way L3 Router Symbol */}
          <circle
            cx="12"
            cy="12"
            r="9.2"
            fill="currentColor"
            fillOpacity="0.1"
          />
          <path d="M12 5.2v4.6M10.2 7l1.8-1.8L13.8 7" />
          <path d="M12 18.8v-4.6M10.2 17l1.8 1.8 1.8-1.8" />
          <path d="M5.2 12h4.6M7.6 10.2L9.8 12l-2.2 1.8" />
          <path d="M18.8 12h-4.6M16.4 10.2L14.2 12l2.2 1.8" />
          <circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none" />
        </>
      );
    case 'NAT_GATEWAY':
      return (
        <>
          {/* Security Shield + Bidirectional PAT Translation Arrows */}
          <path
            d="M12 2.4L4 5.4v5.2c0 5 3.4 8.5 8 10.2 4.6-1.7 8-5.2 8-10.2V5.4L12 2.4z"
            fill="currentColor"
            fillOpacity="0.1"
          />
          <path d="M7.5 10h7.8M13.2 8.1l2.1 1.9-2.1 1.9" />
          <path d="M16.5 14H8.7M10.8 12.1L8.7 14l2.1 1.9" />
        </>
      );
    case 'SERVER':
      return (
        <>
          {/* Dual-U Rackmount Server Blades + Status LEDs + Optional L7 Overlay Badge */}
          <rect
            x="3"
            y="3"
            width="18"
            height="7.5"
            rx="1.6"
            fill="currentColor"
            fillOpacity="0.1"
          />
          <rect
            x="3"
            y="13"
            width="18"
            height="7.5"
            rx="1.6"
            fill="currentColor"
            fillOpacity="0.1"
          />
          <circle
            cx="6.8"
            cy="6.8"
            r="1.15"
            fill="currentColor"
            stroke="none"
          />
          <circle
            cx="6.8"
            cy="16.8"
            r="1.15"
            fill="currentColor"
            stroke="none"
          />
          <path d="M10.5 6.8h7M10.5 16.8h5" />
          {hasHttp && <circle cx="18.2" cy="16.8" r="1.3" />}
          {hasDns && !hasHttp && (
            <path d="M16.8 15.6l2.4 2.4M19.2 15.6l-2.4 2.4" />
          )}
          {hasEcho && !hasHttp && !hasDns && <path d="M16.5 16.8h2.8" />}
          {hasDhcp && !hasHttp && !hasDns && !hasEcho && (
            <rect x="16.8" y="15.6" width="2.4" height="2.4" rx="0.4" />
          )}
        </>
      );
    default:
      return (
        <>
          {/* Desktop Workstation Monitor + Terminal Prompt >_ + Stand */}
          <rect
            x="2.5"
            y="3.2"
            width="19"
            height="13"
            rx="2"
            fill="currentColor"
            fillOpacity="0.1"
          />
          <path d="M6.8 8l2.5 2-2.5 2M11 12h4.2" />
          <path d="M12 16.2v3.3M8 19.8h8" />
        </>
      );
  }
}

function DeviceSvgGlyph({ kind }: { kind: DeviceKind }) {
  const accent = deviceAccentClass(kind);
  return (
    <span className={`cs-net-palette-chip ${accent}`} aria-hidden="true">
      <svg
        width={14}
        height={14}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.7}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <NetDeviceVectorPaths kind={kind} />
      </svg>
    </span>
  );
}

function DeviceCardSvg({
  node,
  selected,
  connectSource,
  connectedNics,
}: {
  node: NetNode;
  selected: boolean;
  connectSource: boolean;
  connectedNics: Set<string>;
}) {
  const assignedIps = node.nics.filter((n) => n.ip).map((n) => n.ip!);
  const primaryIp =
    node.kind === 'SWITCH'
      ? `L2 · ${node.nics.length} 端口`
      : (assignedIps[0] ?? '未分配 IP');
  const secondaryInfo =
    node.kind === 'SWITCH'
      ? `${node.nics.filter((n) => connectedNics.has(`${node.id}:${n.id}`)).length}/${node.nics.length} UP`
      : (assignedIps[1] ?? (node.nics[0]?.name || 'eth0'));

  const svcTags: string[] = [];
  if (node.services.httpEnabled) svcTags.push(`:${node.services.httpPort}`);
  if (node.services.dnsEnabled) svcTags.push('DNS');
  if (node.services.echoEnabled) svcTags.push(`:${node.services.echoPort}`);
  if (node.services.dhcpEnabled) svcTags.push('DHCP');
  if (node.kind === 'NAT_GATEWAY') svcTags.push('PAT');

  const accentClass = deviceAccentClass(node.kind);
  const anyUp = node.nics.some((n) => connectedNics.has(`${node.id}:${n.id}`));
  const visibleNics = node.nics.slice(0, 6);
  const displayName =
    node.name.length > 10 ? `${node.name.slice(0, 9)}…` : node.name;

  return (
    <g>
      <title>
        {node.name} ({node.kind}) — {assignedIps.join(' / ') || 'L2'}
      </title>
      <rect
        x={0}
        y={0}
        width={NET_CARD_W}
        height={NET_CARD_H}
        rx={8}
        className={`cs-net-node-card ${accentClass}${selected ? ' is-selected' : ''}${connectSource ? ' is-linking' : ''}`}
      />
      {/* Top Category & Service Port Header Strip */}
      <rect
        x={1}
        y={1}
        width={NET_CARD_W - 2}
        height={20}
        rx={7}
        className={`cs-net-node-head ${accentClass}`}
      />
      <circle
        cx={9.5}
        cy={11}
        r={2.5}
        className={`cs-net-port-led${anyUp ? ' is-up' : ''}`}
      />
      <text x={16} y={14.5} className="cs-net-node-kind cs-mono">
        {node.kind === 'NAT_GATEWAY' ? 'NAT-GW' : node.kind}
      </text>
      {svcTags.length > 0 && (
        <text
          x={NET_CARD_W - 7}
          y={14.5}
          textAnchor="end"
          className="cs-net-node-svc cs-mono"
        >
          {svcTags.join(' ')}
        </text>
      )}

      {/* Left Hardware Vector Icon Well */}
      <rect
        x={8}
        y={27}
        width={32}
        height={32}
        rx={7}
        className={`cs-net-icon-well ${accentClass}`}
      />
      <g
        transform="translate(13, 32) scale(0.92)"
        className={`cs-net-icon-color ${accentClass}`}
        fill="none"
        stroke="currentColor"
        strokeWidth={1.7}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <NetDeviceVectorPaths
          kind={node.kind}
          hasDns={node.services.dnsEnabled}
          hasHttp={node.services.httpEnabled}
          hasEcho={node.services.echoEnabled}
          hasDhcp={node.services.dhcpEnabled}
        />
      </g>

      {/* Right Name + Primary IP Typography */}
      <text x={46} y={40} className="cs-net-node-title">
        {displayName}
      </text>
      <text x={46} y={54} className="cs-net-node-ip cs-mono">
        {primaryIp.length > 13 ? `${primaryIp.slice(0, 12)}…` : primaryIp}
      </text>

      {/* Bottom Hardware RJ-45 Port LEDs + Secondary Interface Label */}
      <line
        x1={8}
        y1={65}
        x2={NET_CARD_W - 8}
        y2={65}
        className="cs-net-node-divider"
      />
      {visibleNics.map((nic, idx) => {
        const linked = connectedNics.has(`${node.id}:${nic.id}`);
        return (
          <rect
            key={nic.id}
            x={9 + idx * 8.5}
            y={70}
            width={5.5}
            height={5.5}
            rx={1.4}
            className={`cs-net-port-led${nic.isWan ? ' is-wan' : linked ? ' is-up' : ''}`}
          >
            <title>
              {nic.name} ({nic.mac}){nic.ip ? ` · ${nic.ip}` : ''}
            </title>
          </rect>
        );
      })}
      <text
        x={NET_CARD_W - 8}
        y={75.5}
        textAnchor="end"
        className="cs-net-node-subip cs-mono"
      >
        {secondaryInfo.length > 13
          ? `${secondaryInfo.slice(0, 12)}…`
          : secondaryInfo}
      </text>
    </g>
  );
}

interface TermEntry {
  nodeId: string;
  nodeName: string;
  cmd: string;
  stdout: string;
  ok: boolean;
  frameCount: number;
}

export function MiniInternetLab() {
  const sessionIdRef = useRef(`net-${Math.random().toString(36).slice(2, 9)}`);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const [presets, setPresets] = useState<NetTopology[]>([]);
  const [topology, setTopology] = useState<NetTopology | null>(null);
  const [snapshot, setSnapshot] = useState<NetSessionSnapshot | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>('pc_a');
  const [selectedLinkId, setSelectedLinkId] = useState<string | null>(null);
  const [inspected, setInspected] = useState<NodeInspectSnapshot | null>(null);
  const [rightTab, setRightTab] = useState<'terminal' | 'tables'>('terminal');

  const [paletteOpen, setPaletteOpen] = useState(true);
  const [connectMode, setConnectMode] = useState(false);
  const [connectFromNodeId, setConnectFromNodeId] = useState<string | null>(
    null,
  );

  // Canvas Zoom & Space/Middle-Click Pan State
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [spacePressed, setSpacePressed] = useState(false);
  const [panDrag, setPanDrag] = useState<{
    startClientX: number;
    startClientY: number;
    origPanX: number;
    origPanY: number;
  } | null>(null);

  // Playback / Time-Travel Scrubber State
  const [playIdx, setPlayIdx] = useState<number>(-1);
  const [playing, setPlaying] = useState(false);
  const [playSpeed, setPlaySpeed] = useState<number>(1);
  const [hopProgress, setHopProgress] = useState<number>(0.5);

  // Virtual Terminal State
  const [cmdInput, setCmdInput] = useState('');
  const [termHistory, setTermHistory] = useState<TermEntry[]>([]);
  const [cmdBusy, setCmdBusy] = useState(false);

  // Mininet DSL Modal
  const [dslModal, setDslModal] = useState<{
    tab: 'dsl' | 'json';
    text: string;
    err: string | null;
  } | null>(null);

  // Drag Node State
  const [dragState, setDragState] = useState<{
    nodeId: string;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    moved: boolean;
  } | null>(null);

  const refreshInspection = useCallback(async (nodeId: string | null) => {
    if (!nodeId) {
      setInspected(null);
      return;
    }
    try {
      const info = await netInspectNode(sessionIdRef.current, nodeId);
      setInspected(info);
    } catch {
      setInspected(null);
    }
  }, []);

  const loadTopology = useCallback(
    async (topo: NetTopology, initialResult?: CommandRunResult) => {
      const copy = structuredClone(topo);
      setPlaying(false);
      setConnectMode(false);
      setConnectFromNodeId(null);
      setSelectedLinkId(null);
      setTopology(copy);
      const firstHost =
        copy.nodes.find((n) => n.kind === 'HOST')?.id ??
        copy.nodes[0]?.id ??
        null;
      setSelectedNodeId(firstHost);
      setTermHistory([]);
      try {
        const snap = initialResult
          ? initialResult.snapshot
          : await netResetSession(sessionIdRef.current, copy);
        setSnapshot(snap);
        setPlayIdx(snap.traces.length > 0 ? 0 : -1);
        setErrorMsg(null);
        if (initialResult) {
          const nName =
            copy.nodes.find((n) => n.id === initialResult.nodeId)?.name ??
            initialResult.nodeId;
          setTermHistory([
            {
              nodeId: initialResult.nodeId,
              nodeName: nName,
              cmd: initialResult.command,
              stdout: initialResult.stdout,
              ok: initialResult.ok,
              frameCount: initialResult.newTraces.length,
            },
          ]);
          if (initialResult.newTraces.length > 0) {
            setPlaying(true);
          }
        }
        await refreshInspection(firstHost);
      } catch (err) {
        setErrorMsg(`Rust 网络仿真内核初始化失败：${String(err)}`);
      }
    },
    [refreshInspection],
  );

  // Initial load from Rust `seamind-net` presets
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const list = await netGetPresets();
        if (cancelled || list.length === 0) return;
        setPresets(list);
        await loadTopology(list[0]);
      } catch (err) {
        if (!cancelled) setErrorMsg(`无法连接 Rust 网络内核：${String(err)}`);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadTopology]);

  // Listen for Spacebar pan shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.code === 'Space') {
        e.preventDefault();
        setSpacePressed(true);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpacePressed(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, []);

  // Listen for Agent-pushed topologies / experiment runs!
  useEffect(() => {
    return registerNetLabListener((payload) => {
      const incoming = payload.topology as unknown as NetTopology;
      const cmdRes = payload.commandResult as unknown as
        CommandRunResult | undefined;
      if (incoming && Array.isArray(incoming.nodes)) {
        void loadTopology(incoming, cmdRes);
      }
    });
  }, [loadTopology]);

  // Refresh selected node's live kernel tables whenever selection or snapshot changes
  useEffect(() => {
    void refreshInspection(selectedNodeId);
  }, [selectedNodeId, snapshot?.totalFrames, refreshInspection]);

  const traces = snapshot?.traces ?? [];
  const activeFrame =
    playIdx >= 0 && playIdx < traces.length ? traces[playIdx] : null;

  // Smooth hop-by-hop packet animation loop during playback
  useEffect(() => {
    if (!playing || traces.length === 0) return;
    let frameReq = 0;
    let lastTs = performance.now();
    let prog = 0;
    const durationMs = 680 / playSpeed;

    const tick = (now: number) => {
      const dt = now - lastTs;
      lastTs = now;
      prog += dt / durationMs;
      if (prog >= 1) {
        prog = 0;
        setPlayIdx((cur) => {
          if (cur + 1 >= traces.length) {
            setPlaying(false);
            return cur;
          }
          return cur + 1;
        });
      }
      setHopProgress(prog);
      frameReq = window.requestAnimationFrame(tick);
    };
    frameReq = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frameReq);
  }, [playing, playSpeed, traces.length]);

  const syncTopologyMutation = useCallback(
    async (updater: (draft: NetTopology) => void) => {
      if (!topology) return;
      const next = structuredClone(topology);
      updater(next);
      setTopology(next);
      try {
        const snap = await netSyncTopology(sessionIdRef.current, next);
        setSnapshot(snap);
        setErrorMsg(null);
      } catch (err) {
        setErrorMsg(String(err));
      }
    },
    [topology],
  );

  const executeHostCommand = async (nodeId: string, command: string) => {
    if (!topology || !command.trim()) return;
    const prevCount = snapshot?.traces.length ?? 0;
    setCmdBusy(true);
    setSelectedNodeId(nodeId);
    setSelectedLinkId(null);
    setRightTab('terminal');
    try {
      const res = await netRunCommand(
        sessionIdRef.current,
        nodeId,
        command.trim(),
      );
      setTopology(res.snapshot.topology);
      setSnapshot(res.snapshot);
      const nName =
        res.snapshot.topology.nodes.find((n) => n.id === nodeId)?.name ??
        nodeId;
      setTermHistory((h) => [
        ...h.slice(-15),
        {
          nodeId,
          nodeName: nName,
          cmd: res.command,
          stdout: res.stdout,
          ok: res.ok,
          frameCount: res.newTraces.length,
        },
      ]);
      if (res.newTraces.length > 0) {
        setPlayIdx(Math.min(prevCount, res.snapshot.traces.length - 1));
        setHopProgress(0);
        setPlaying(true);
      }
      await refreshInspection(nodeId);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setCmdBusy(false);
    }
  };

  const handleOpenInPcapLab = async (linkId?: string, labelSuffix?: string) => {
    if (!topology) return;
    try {
      const b64 = await netExportPcap(sessionIdRef.current, linkId, undefined);
      const label = labelSuffix
        ? `${topology.name} · ${labelSuffix}`
        : `${topology.name} (全网抓包)`;
      pushPcapToCaptureLab(b64, label);
    } catch (err) {
      setErrorMsg(`导出 PCAP 失败：${String(err)}`);
    }
  };

  const handleDownloadPcap = async () => {
    if (!topology) return;
    try {
      const b64 = await netExportPcap(
        sessionIdRef.current,
        selectedLinkId ?? undefined,
        undefined,
      );
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const blob = new Blob([bytes], { type: 'application/vnd.tcpdump.pcap' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${topology.id || 'seamind-net'}.pcap`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setErrorMsg(`下载 .pcap 失败：${String(err)}`);
    }
  };

  const addDeviceNode = (kind: DeviceKind, pos?: { x: number; y: number }) => {
    if (!topology) return;
    const count = topology.nodes.length + 1;
    const id = `${kind.toLowerCase()}_${Date.now().toString(36).slice(-4)}`;
    const x = pos
      ? Math.max(20, Math.round(pos.x / 10) * 10)
      : 120 + ((count * 90) % 580);
    const y = pos
      ? Math.max(24, Math.round(pos.y / 10) * 10)
      : 70 + Math.floor(count / 4) * 110;
    const oct = (count + 10) & 0xff;
    const hex = oct.toString(16).padStart(2, '0');

    const nics =
      kind === 'SWITCH'
        ? [1, 2, 3, 4, 5, 6].map((p) => ({
            id: `p${p}`,
            name: `Port ${p}`,
            mac: `02:${hex}:00:00:00:0${p}`,
            ip: null,
            netmask: '255.255.255.0',
            isWan: false,
          }))
        : kind === 'ROUTER'
          ? [
              {
                id: 'eth0',
                name: 'eth0',
                mac: `02:${hex}:00:00:01:01`,
                ip: `192.168.${count}.1`,
                netmask: '255.255.255.0',
                isWan: false,
              },
              {
                id: 'eth1',
                name: 'eth1',
                mac: `02:${hex}:00:00:02:01`,
                ip: `192.168.${count + 1}.1`,
                netmask: '255.255.255.0',
                isWan: false,
              },
            ]
          : kind === 'NAT_GATEWAY'
            ? [
                {
                  id: 'lan0',
                  name: 'lan0',
                  mac: `02:${hex}:00:00:01:01`,
                  ip: '192.168.10.1',
                  netmask: '255.255.255.0',
                  isWan: false,
                },
                {
                  id: 'wan0',
                  name: 'wan0',
                  mac: `02:${hex}:00:00:02:01`,
                  ip: '203.0.113.10',
                  netmask: '255.255.255.0',
                  isWan: true,
                },
              ]
            : [
                {
                  id: 'eth0',
                  name: 'eth0',
                  mac: `02:${hex}:00:00:00:01`,
                  ip: `192.168.1.${10 + count}`,
                  netmask: '255.255.255.0',
                  isWan: false,
                },
              ];

    const newNode: NetNode = {
      id,
      name: `${DEVICE_PALETTE.find((d) => d.kind === kind)?.code ?? kind}-${count}`,
      kind,
      x,
      y,
      nics,
      defaultGateway:
        kind === 'HOST' || kind === 'SERVER' ? '192.168.1.1' : null,
      dnsServer: null,
      routes: [],
      firewallRules: [],
      services: {
        dnsEnabled: false,
        dnsRecords: [],
        httpEnabled: kind === 'SERVER',
        httpPort: 80,
        httpBody: '<h1>Custom Seamind Server</h1>',
        echoEnabled: kind === 'SERVER',
        echoPort: 55555,
        dhcpEnabled: false,
        dhcpPoolStart: '',
        dhcpPoolEnd: '',
        dhcpMask: '255.255.255.0',
        dhcpGateway: '',
        dhcpDns: '',
      },
    };
    void syncTopologyMutation((t) => {
      t.nodes.push(newNode);
    });
    setSelectedNodeId(id);
    setSelectedLinkId(null);
  };

  const connectTwoNodes = (aId: string, bId: string) => {
    if (!topology || aId === bId) return;
    void syncTopologyMutation((t) => {
      const na = t.nodes.find((n) => n.id === aId);
      const nb = t.nodes.find((n) => n.id === bId);
      if (!na || !nb) return;
      const used = new Set<string>();
      for (const l of t.links) {
        used.add(`${l.aNodeId}:${l.aNicId}`);
        used.add(`${l.bNodeId}:${l.bNicId}`);
      }
      const freeNic = (n: NetNode): string => {
        const free = n.nics.find((x) => !used.has(`${n.id}:${x.id}`));
        if (free) return free.id;
        const nid =
          n.kind === 'SWITCH' ? `p${n.nics.length + 1}` : `eth${n.nics.length}`;
        n.nics.push({
          id: nid,
          name: nid,
          mac: `02:ee:00:00:00:${(n.nics.length + 10).toString(16).padStart(2, '0')}`,
          ip: null,
          netmask: '255.255.255.0',
          isWan: false,
        });
        return nid;
      };
      const newLink: NetLink = {
        id: `l_${Date.now().toString(36).slice(-5)}`,
        aNodeId: aId,
        aNicId: freeNic(na),
        bNodeId: bId,
        bNicId: freeNic(nb),
        latencyMs: 3,
        bandwidthMbps: 100,
        lossRate: 0,
        mtu: 1500,
        up: true,
      };
      t.links.push(newLink);
      setSelectedLinkId(newLink.id);
      setSelectedNodeId(null);
    });
  };

  const clientToSvg = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return { x: 200, y: 150 };
    const rect = svg.getBoundingClientRect();
    return {
      x: (clientX - rect.left - pan.x) / zoom,
      y: (clientY - rect.top - NET_TOP_OFFSET - pan.y) / zoom,
    };
  };

  const handleSvgPointerMove = (e: PE<SVGSVGElement>) => {
    if (panDrag) {
      setPan({
        x: panDrag.origPanX + (e.clientX - panDrag.startClientX),
        y: panDrag.origPanY + (e.clientY - panDrag.startClientY),
      });
      return;
    }
    if (!dragState || !topology) return;
    const pt = clientToSvg(e.clientX, e.clientY);
    const dx = pt.x - dragState.startX;
    const dy = pt.y - dragState.startY;
    const moved = dragState.moved || Math.hypot(dx, dy) > 4;
    setDragState({ ...dragState, moved });
    if (moved) {
      const nx = Math.max(12, Math.round((dragState.origX + dx) / 10) * 10);
      const ny = Math.max(12, Math.round((dragState.origY + dy) / 10) * 10);
      setTopology((prev) =>
        prev
          ? {
              ...prev,
              nodes: prev.nodes.map((n) =>
                n.id === dragState.nodeId ? { ...n, x: nx, y: ny } : n,
              ),
            }
          : prev,
      );
    }
  };

  const handleSvgPointerUp = () => {
    if (panDrag) {
      setPanDrag(null);
      return;
    }
    if (dragState?.moved && topology) {
      void netSyncTopology(sessionIdRef.current, topology).then(setSnapshot);
    }
    setDragState(null);
  };

  const connectedNics = useMemo(() => {
    const set = new Set<string>();
    if (!topology) return set;
    for (const l of topology.links) {
      if (!l.up) continue;
      set.add(`${l.aNodeId}:${l.aNicId}`);
      set.add(`${l.bNodeId}:${l.bNicId}`);
    }
    return set;
  }, [topology]);

  const canvasBounds = useMemo(() => {
    if (!topology || topology.nodes.length === 0) {
      return { width: 960, height: 460 };
    }
    let maxX = 820;
    let maxY = 380;
    for (const n of topology.nodes) {
      maxX = Math.max(maxX, n.x + NET_CARD_W);
      maxY = Math.max(maxY, n.y + NET_CARD_H);
    }
    return {
      width: Math.ceil((maxX + 180) * zoom + Math.max(0, pan.x)),
      height: Math.ceil(
        (maxY + 130) * zoom + NET_TOP_OFFSET + Math.max(0, pan.y),
      ),
    };
  }, [topology, zoom, pan.x, pan.y]);

  const selectedNode = useMemo(
    () => topology?.nodes.find((n) => n.id === selectedNodeId) ?? null,
    [topology, selectedNodeId],
  );
  const selectedLink = useMemo(
    () => topology?.links.find((l) => l.id === selectedLinkId) ?? null,
    [topology, selectedLinkId],
  );

  const presetOptions = useMemo(() => {
    const base = presets.map((p) => ({ id: p.id, label: p.name }));
    if (topology && !presets.some((p) => p.id === topology.id)) {
      return [{ id: topology.id, label: topology.name }, ...base];
    }
    return base;
  }, [presets, topology]);

  const scenarios = useMemo(
    () => (topology ? (GUIDED_SCENARIOS[topology.id] ?? []) : []),
    [topology],
  );

  if (!topology) {
    return (
      <div className="cs-mode-shell" style={{ padding: 20 }}>
        <p className="cs-muted">
          {errorMsg ?? '正在启动 Rust 原生微型互联网协议栈内核…'}
        </p>
      </div>
    );
  }

  return (
    <div className="cs-mode-shell">
      {/* Unified 36px Command Bar */}
      <div className="cs-cmdbar">
        <div className="cs-cmdbar-left">
          <LabPresetSelect
            label="拓扑"
            value={topology.id}
            options={presetOptions}
            onChange={(id) => {
              const found = presets.find((p) => p.id === id);
              if (found) void loadTopology(found);
            }}
          />

          <LabDivider />

          <LabToolGroup title="逐帧时间轴回放控制">
            <button
              type="button"
              disabled={traces.length === 0 || playIdx <= 0}
              onClick={() => {
                setPlaying(false);
                setHopProgress(0.5);
                setPlayIdx((i) => Math.max(0, i - 1));
              }}
            >
              ◀ 上帧
            </button>
            <button
              type="button"
              className={playing ? 'is-on' : ''}
              disabled={traces.length === 0}
              onClick={() => {
                if (!playing && playIdx >= traces.length - 1) setPlayIdx(0);
                setPlaying((v) => !v);
              }}
            >
              {playing ? '暂停' : '播放'}
            </button>
            <button
              type="button"
              disabled={traces.length === 0 || playIdx >= traces.length - 1}
              onClick={() => {
                setPlaying(false);
                setHopProgress(0.5);
                setPlayIdx((i) => Math.min(traces.length - 1, i + 1));
              }}
            >
              下帧 ▶
            </button>
            <button
              type="button"
              onClick={() =>
                setPlaySpeed((s) => (s === 0.5 ? 1 : s === 1 ? 2.5 : 0.5))
              }
              title="切换帧流回放倍速"
            >
              {playSpeed}×
            </button>
          </LabToolGroup>

          <button
            type="button"
            className="cs-pill-btn"
            onClick={() => void loadTopology(topology)}
            title="重置全网状态（清空 SAT/ARP/NAT/TCP 与抓包缓存）"
          >
            复位网络
          </button>
        </div>

        <div className="cs-cmdbar-right">
          <LabToolGroup title="画布缩放 (或 Ctrl+滚轮，空格平移)">
            <button
              type="button"
              disabled={zoom <= 0.65}
              onClick={() =>
                setZoom((z) =>
                  Math.max(0.65, Math.round((z - 0.15) * 100) / 100),
                )
              }
            >
              −
            </button>
            <button
              type="button"
              onClick={() => {
                setZoom(1);
                setPan({ x: 0, y: 0 });
              }}
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              disabled={zoom >= 1.4}
              onClick={() =>
                setZoom((z) =>
                  Math.min(1.4, Math.round((z + 0.15) * 100) / 100),
                )
              }
            >
              +
            </button>
          </LabToolGroup>

          <LabToolGroup>
            <button
              type="button"
              className={connectMode ? 'is-on' : ''}
              onClick={() => {
                setConnectMode((v) => !v);
                setConnectFromNodeId(null);
              }}
              title="依次点击两台设备铺设以太网线"
            >
              {connectMode ? '连线中…' : '连线'}
            </button>
            <button
              type="button"
              onClick={() =>
                setDslModal({
                  tab: 'dsl',
                  text: serializeTopologyToDsl(topology),
                  err: null,
                })
              }
              title="使用 Mininet 风格脚本或 JSON 快速编排拓扑"
            >
              拓扑脚本
            </button>
            <button
              type="button"
              disabled={traces.length === 0}
              onClick={() => void handleDownloadPcap()}
              title="导出标准 Wireshark .pcap 二进制文件"
            >
              下载 .pcap
            </button>
          </LabToolGroup>

          <button
            type="button"
            className="cs-primary-btn"
            disabled={traces.length === 0}
            onClick={() =>
              void handleOpenInPcapLab(
                selectedLinkId ?? undefined,
                selectedLinkId ? `链路 ${selectedLinkId}` : undefined,
              )
            }
            title="将真实二进制以太网帧直接送入 Wireshark / PCAP 抓包分析仪解剖"
          >
            送入 PCAP 抓包台 ({traces.length}) →
          </button>
        </div>
      </div>

      {/* 3-Column Docked Stage */}
      <div
        className={`cs-lab-layout is-structured-logic${paletteOpen ? '' : ' is-palette-collapsed'}`}
      >
        {/* Left Collapsible Tree Sidebar: Devices + Guided Experiments */}
        {paletteOpen ? (
          <aside className="cs-side-palette is-docked is-tree-sidebar">
            <LabPaneHeader
              title="网络器件与剧本"
              meta="Rust"
              actions={
                <button
                  type="button"
                  className="cs-sidebar-icon-btn"
                  onClick={() => setPaletteOpen(false)}
                  title="收起侧栏"
                >
                  <svg
                    width="13"
                    height="13"
                    viewBox="0 0 16 16"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                  >
                    <path d="M10 3.5L5.5 8L10 12.5" />
                  </svg>
                </button>
              }
            />

            <div className="cs-tree-scroll">
              {/* Guided One-Click Experiment Scenarios */}
              {scenarios.length > 0 && (
                <div className="cs-tree-group">
                  <div className="cs-tree-folder" style={{ cursor: 'default' }}>
                    <span className="cs-tree-chevron">▾</span>
                    <span className="cs-tree-folder-lbl">一键演练剧本</span>
                    <span className="cs-tree-count cs-mono">
                      {scenarios.length}
                    </span>
                  </div>
                  <div className="cs-tree-children">
                    {scenarios.map((sc) => (
                      <button
                        key={sc.label}
                        type="button"
                        className="cs-tree-preset-row"
                        disabled={cmdBusy}
                        title={`${sc.cmd} — ${sc.note}`}
                        onClick={() =>
                          void executeHostCommand(sc.nodeId, sc.cmd)
                        }
                      >
                        <span
                          className="cs-tree-dot"
                          style={{ background: '#16a34a' }}
                        />
                        <span className="cs-tree-item-name">{sc.label}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Draggable Network Hardware Devices */}
              <div className="cs-tree-group">
                <div className="cs-tree-folder" style={{ cursor: 'default' }}>
                  <span className="cs-tree-chevron">▾</span>
                  <span className="cs-tree-folder-lbl">拖拽添加设备</span>
                  <span className="cs-tree-count cs-mono">
                    {DEVICE_PALETTE.length}
                  </span>
                </div>
                <div className="cs-tree-children">
                  {DEVICE_PALETTE.map((dev) => (
                    <div
                      key={dev.kind}
                      className="cs-tree-item"
                      draggable
                      title={`${dev.name} — ${dev.hint}`}
                      onDragStart={(e) => {
                        e.dataTransfer.setData(
                          'application/x-cs408-net-kind',
                          dev.kind,
                        );
                        e.dataTransfer.effectAllowed = 'copy';
                      }}
                      onClick={() => addDeviceNode(dev.kind)}
                    >
                      <span className="cs-tree-grip">⋮⋮</span>
                      <DeviceSvgGlyph kind={dev.kind} />
                      <span className="cs-tree-item-name">{dev.name}</span>
                      <span className="cs-tree-item-code cs-mono">
                        {dev.code}
                      </span>
                      <button
                        type="button"
                        className="cs-tree-add-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          addDeviceNode(dev.kind);
                        }}
                      >
                        +
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* Active Links Quick List */}
              <div className="cs-tree-group">
                <div className="cs-tree-folder" style={{ cursor: 'default' }}>
                  <span className="cs-tree-chevron">▾</span>
                  <span className="cs-tree-folder-lbl">
                    链路与线损 ({topology.links.length})
                  </span>
                </div>
                <div className="cs-tree-children">
                  {topology.links.map((l) => {
                    const aName =
                      topology.nodes.find((n) => n.id === l.aNodeId)?.name ??
                      l.aNodeId;
                    const bName =
                      topology.nodes.find((n) => n.id === l.bNodeId)?.name ??
                      l.bNodeId;
                    const badge = !l.up
                      ? 'DOWN'
                      : l.lossRate > 0
                        ? `${Math.round(l.lossRate * 100)}%丢`
                        : l.mtu < 1500
                          ? `MTU${l.mtu}`
                          : `${l.latencyMs}ms`;
                    return (
                      <button
                        key={l.id}
                        type="button"
                        className={`cs-tree-preset-row${selectedLinkId === l.id ? ' is-active' : ''}`}
                        onClick={() => {
                          setSelectedLinkId(l.id);
                          setSelectedNodeId(null);
                        }}
                      >
                        <span
                          className="cs-tree-dot"
                          style={{
                            background: !l.up
                              ? '#dc2626'
                              : l.lossRate > 0 || l.mtu < 1500
                                ? '#d97706'
                                : '#0f766e',
                          }}
                        />
                        <span className="cs-tree-item-name">
                          {aName}↔{bName}
                        </span>
                        <span className="cs-tree-item-code cs-mono">
                          {badge}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="cs-palette-footer">
              点击主机敲终端命令 · 点击网线调 MTU/丢包/时延
            </div>
          </aside>
        ) : (
          <div className="cs-sidebar-rail">
            <button
              type="button"
              className="cs-sidebar-icon-btn"
              onClick={() => setPaletteOpen(true)}
            >
              <svg
                width="13"
                height="13"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
              >
                <path d="M6 3.5L10.5 8L6 12.5" />
              </svg>
            </button>
            <span className="cs-sidebar-rail-label">器件</span>
          </div>
        )}

        {/* Center Interactive Blueprint Topology + Live Frame Scrubber */}
        <section className="cs-main-stage">
          <div className="cs-canvas-viewport">
            {/* Floating Titleplate + Active Frame Hop Header Diff Bar (Pinned inside Viewport) */}
            <div
              className="cs-canvas-titleplate"
              title={`${topology.name} — ${topology.description}`}
            >
              <strong>{topology.name}</strong>
              <span>{topology.description}</span>
              {connectMode && (
                <span className="cs-badge is-warn">
                  {connectFromNodeId
                    ? `已选起点 ${connectFromNodeId}，请点击目标设备完成连线`
                    : '连线模式：请先点击第一台设备'}
                </span>
              )}
              {errorMsg && (
                <span className="cs-badge is-danger">{errorMsg}</span>
              )}
            </div>

            {activeFrame && (
              <div className="cs-net-hop-banner cs-mono">
                <span
                  className="cs-net-proto-pill"
                  style={{
                    background: protoColor(
                      activeFrame.protocol,
                      activeFrame.status,
                    ),
                  }}
                >
                  #{activeFrame.id} {activeFrame.protocol}
                </span>
                <span>
                  L2 MAC: <strong>{activeFrame.srcMac}</strong> →{' '}
                  <strong>{activeFrame.dstMac}</strong>
                </span>
                {activeFrame.srcIp && (
                  <span>
                    L3 IP: <strong>{activeFrame.srcIp}</strong> →{' '}
                    <strong>{activeFrame.dstIp}</strong>
                    {activeFrame.ttl !== null && (
                      <>
                        {' '}
                        · TTL=<strong>{activeFrame.ttl}</strong>
                      </>
                    )}
                  </span>
                )}
                {activeFrame.srcPort !== null && (
                  <span>
                    L4 Port:{' '}
                    <strong>
                      {activeFrame.srcPort}→{activeFrame.dstPort}
                    </strong>
                  </span>
                )}
                <span className="cs-muted">{activeFrame.info}</span>
              </div>
            )}

            <div
              className="cs-circuit-wrap is-blueprint"
              style={{ cursor: spacePressed || panDrag ? 'grab' : undefined }}
              onWheel={(e) => {
                if (e.ctrlKey || e.metaKey) {
                  e.preventDefault();
                  setZoom((z) =>
                    Math.max(
                      0.65,
                      Math.min(
                        1.4,
                        Math.round((z + (e.deltaY < 0 ? 0.1 : -0.1)) * 100) /
                          100,
                      ),
                    ),
                  );
                }
              }}
              onDragOver={(e) => {
                if (
                  e.dataTransfer.types.includes('application/x-cs408-net-kind')
                ) {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'copy';
                }
              }}
              onDrop={(e) => {
                const kind = e.dataTransfer.getData(
                  'application/x-cs408-net-kind',
                ) as DeviceKind;
                if (!kind) return;
                e.preventDefault();
                const pt = clientToSvg(e.clientX, e.clientY);
                addDeviceNode(kind, {
                  x: pt.x - NET_CARD_W / 2,
                  y: pt.y - NET_CARD_H / 2,
                });
              }}
            >
              <svg
                ref={svgRef}
                className="cs-circuit-svg"
                style={{
                  width: `max(100%, ${canvasBounds.width}px)`,
                  height: `max(100%, ${canvasBounds.height}px)`,
                }}
                onPointerMove={handleSvgPointerMove}
                onPointerUp={handleSvgPointerUp}
                onPointerDown={(e) => {
                  if (spacePressed || e.button === 1) {
                    e.preventDefault();
                    setPanDrag({
                      startClientX: e.clientX,
                      startClientY: e.clientY,
                      origPanX: pan.x,
                      origPanY: pan.y,
                    });
                    return;
                  }
                  if (e.target === svgRef.current) {
                    setSelectedLinkId(null);
                    setConnectFromNodeId(null);
                  }
                }}
              >
                <g
                  transform={`translate(${pan.x}, ${NET_TOP_OFFSET + pan.y}) scale(${zoom})`}
                >
                  {/* Virtual Ethernet Cables */}
                  {topology.links.map((l) => {
                    const aNode = topology.nodes.find(
                      (n) => n.id === l.aNodeId,
                    );
                    const bNode = topology.nodes.find(
                      (n) => n.id === l.bNodeId,
                    );
                    if (!aNode || !bNode) return null;
                    const ca = nodeCenter(aNode);
                    const cb = nodeCenter(bNode);
                    const midX = (ca.x + cb.x) / 2;
                    const midY = (ca.y + cb.y) / 2;
                    const isSel = selectedLinkId === l.id;
                    const isHot = activeFrame?.linkId === l.id;
                    const tagText = !l.up
                      ? 'DOWN'
                      : l.lossRate > 0
                        ? `${Math.round(l.lossRate * 100)}%丢 · ${l.latencyMs}ms`
                        : l.mtu < 1500
                          ? `MTU ${l.mtu}B`
                          : `${l.latencyMs}ms`;

                    return (
                      <g
                        key={l.id}
                        className="cs-wire-group"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedLinkId(l.id);
                          setSelectedNodeId(null);
                        }}
                      >
                        <line
                          x1={ca.x}
                          y1={ca.y}
                          x2={cb.x}
                          y2={cb.y}
                          className="cs-wire-hit"
                        />
                        <line
                          x1={ca.x}
                          y1={ca.y}
                          x2={cb.x}
                          y2={cb.y}
                          className={`cs-net-cable${!l.up ? ' is-down' : ''}${isSel ? ' is-selected' : ''}${isHot ? ' is-active' : ''}`}
                        />
                        <g transform={`translate(${midX}, ${midY})`}>
                          <rect
                            x={-28}
                            y={-9}
                            width={56}
                            height={18}
                            rx={4}
                            className={`cs-net-link-pill${!l.up ? ' is-down' : l.lossRate > 0 || l.mtu < 1500 ? ' is-warn' : ''}`}
                          />
                          <text
                            x={0}
                            y={3.5}
                            textAnchor="middle"
                            className="cs-net-link-txt cs-mono"
                          >
                            {tagText}
                          </text>
                        </g>
                      </g>
                    );
                  })}

                  {/* Topology Device Nodes */}
                  {topology.nodes.map((node) => (
                    <g
                      key={node.id}
                      transform={`translate(${node.x}, ${node.y})`}
                      className="cs-gate-node"
                      onPointerDown={(e) => {
                        if (spacePressed) return;
                        e.stopPropagation();
                        if (connectMode) {
                          if (!connectFromNodeId) {
                            setConnectFromNodeId(node.id);
                          } else if (connectFromNodeId !== node.id) {
                            connectTwoNodes(connectFromNodeId, node.id);
                            setConnectFromNodeId(null);
                            setConnectMode(false);
                          }
                          return;
                        }
                        setSelectedNodeId(node.id);
                        setSelectedLinkId(null);
                        const pt = clientToSvg(e.clientX, e.clientY);
                        setDragState({
                          nodeId: node.id,
                          startX: pt.x,
                          startY: pt.y,
                          origX: node.x,
                          origY: node.y,
                          moved: false,
                        });
                      }}
                    >
                      <DeviceCardSvg
                        node={node}
                        selected={selectedNodeId === node.id}
                        connectSource={connectFromNodeId === node.id}
                        connectedNics={connectedNics}
                      />
                    </g>
                  ))}

                  {/* Live Animated Packet Capsule moving along the active link */}
                  {activeFrame &&
                    (() => {
                      const fn = topology.nodes.find(
                        (n) => n.id === activeFrame.fromNodeId,
                      );
                      const tn = topology.nodes.find(
                        (n) => n.id === activeFrame.toNodeId,
                      );
                      if (!fn || !tn) return null;
                      const a = nodeCenter(fn);
                      const b = nodeCenter(tn);
                      const t = playing ? hopProgress : 0.5;
                      const px = a.x + (b.x - a.x) * t;
                      const py = a.y + (b.y - a.y) * t;
                      const color = protoColor(
                        activeFrame.protocol,
                        activeFrame.status,
                      );
                      const isDropped =
                        activeFrame.status.startsWith('dropped');
                      return (
                        <g
                          transform={`translate(${px}, ${py})`}
                          style={{ pointerEvents: 'none' }}
                        >
                          <rect
                            x={-30}
                            y={-11}
                            width={60}
                            height={22}
                            rx={11}
                            fill={color}
                            stroke="#ffffff"
                            strokeWidth={1.6}
                          />
                          {!isDropped && (
                            <g
                              transform="translate(-23, -5)"
                              fill="none"
                              stroke="#ffffff"
                              strokeWidth={1.2}
                            >
                              <rect
                                x={0}
                                y={1}
                                width={10}
                                height={8}
                                rx={1.2}
                              />
                              <path d="M0.5 2L5 5.5L9.5 2" />
                            </g>
                          )}
                          <text
                            x={isDropped ? 0 : 6}
                            y={3.8}
                            textAnchor="middle"
                            fill="#ffffff"
                            className="cs-mono"
                            style={{ fontSize: 10, fontWeight: 700 }}
                          >
                            {isDropped
                              ? `✕ ${activeFrame.protocol}`
                              : activeFrame.protocol}
                          </text>
                        </g>
                      );
                    })()}
                </g>
              </svg>
            </div>
          </div>

          {/* Docked Bottom Frame Timeline Scrubber & Live Hop Trace Table */}
          <div className="cs-net-timeline">
            <LabPaneHeader
              title="逐跳字节帧时间轴 (Time-Travel)"
              meta={
                <span className="cs-mono">
                  {traces.length > 0
                    ? `帧 ${Math.max(1, playIdx + 1)} / ${traces.length} · 虚拟时钟 ${(snapshot?.simTimeUs ?? 0) / 1000} ms`
                    : '点击左侧一键剧本或在右侧终端输入 ping / curl / traceroute'}
                </span>
              }
              actions={
                traces.length > 1 && (
                  <input
                    type="range"
                    min={0}
                    max={traces.length - 1}
                    value={Math.max(0, playIdx)}
                    onChange={(e) => {
                      setPlaying(false);
                      setHopProgress(0.5);
                      setPlayIdx(Number(e.target.value));
                    }}
                    style={{ width: 180 }}
                    aria-label="帧时间轴滑块"
                  />
                )
              }
            />
            <div className="cs-table-scroll" style={{ maxHeight: 145 }}>
              {traces.length === 0 ? (
                <p className="cs-empty-hint" style={{ padding: '10px 12px' }}>
                  尚无网络帧记录。推荐直接点击左侧「一键演练剧本」体验全协议栈字节通信。
                </p>
              ) : (
                <table className="cs-truth-table cs-net-trace-tbl">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>时间</th>
                      <th>协议</th>
                      <th>跳径</th>
                      <th>源/目的 MAC</th>
                      <th>IP / TTL</th>
                      <th>摘要</th>
                    </tr>
                  </thead>
                  <tbody>
                    {traces.map((tr, idx) => {
                      const fn =
                        topology.nodes.find((n) => n.id === tr.fromNodeId)
                          ?.name ?? tr.fromNodeId;
                      const tn =
                        topology.nodes.find((n) => n.id === tr.toNodeId)
                          ?.name ?? tr.toNodeId;
                      return (
                        <tr
                          key={tr.id}
                          className={idx === playIdx ? 'is-current' : ''}
                          onClick={() => {
                            setPlaying(false);
                            setHopProgress(0.5);
                            setPlayIdx(idx);
                          }}
                        >
                          <td className="cs-mono">{tr.id}</td>
                          <td className="cs-mono">
                            {(tr.departUs / 1000).toFixed(1)}ms
                          </td>
                          <td>
                            <span
                              className="cs-net-proto-pill"
                              style={{
                                background: protoColor(tr.protocol, tr.status),
                              }}
                            >
                              {tr.protocol}
                            </span>
                          </td>
                          <td>
                            {fn} → {tn}
                          </td>
                          <td className="cs-mono">
                            {tr.srcMac.slice(-8)}→{tr.dstMac.slice(-8)}
                          </td>
                          <td className="cs-mono">
                            {tr.srcIp
                              ? `${tr.srcIp}→${tr.dstIp}${tr.ttl !== null ? ` (${tr.ttl})` : ''}`
                              : '—'}
                          </td>
                          <td style={{ textAlign: 'left' }}>
                            {tr.status !== 'delivered' && (
                              <strong
                                style={{ color: '#dc2626', marginRight: 4 }}
                              >
                                [{tr.status}]
                              </strong>
                            )}
                            {tr.info}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </section>

        {/* Right Docked Inspector: Virtual Terminal / Link Impairment / Live Kernel Tables */}
        <aside className="cs-inspector is-docked" style={{ width: 325 }}>
          {selectedLink ? (
            <div className="cs-dock-section is-grow">
              <LabPaneHeader
                title={`链路损伤 · ${selectedLink.id}`}
                meta="Mininet"
                actions={
                  <button
                    type="button"
                    className="cs-mini-btn"
                    style={{ color: 'var(--ui-danger)' }}
                    onClick={() => {
                      const delId = selectedLink.id;
                      void syncTopologyMutation((t) => {
                        t.links = t.links.filter((l) => l.id !== delId);
                      });
                      setSelectedLinkId(null);
                    }}
                  >
                    断开删除
                  </button>
                }
              />
              <div className="cs-dock-body cs-eda-attr-grid">
                <div className="cs-eda-attr-row">
                  <span>链路开关</span>
                  <button
                    type="button"
                    className={`cs-pill-btn${selectedLink.up ? ' is-on' : ''}`}
                    onClick={() =>
                      void netUpdateLink(
                        sessionIdRef.current,
                        selectedLink.id,
                        {
                          up: !selectedLink.up,
                        },
                      ).then((snap) => {
                        setSnapshot(snap);
                        setTopology(snap.topology);
                      })
                    }
                  >
                    {selectedLink.up ? 'UP (连通)' : 'DOWN (已断链)'}
                  </button>
                </div>

                <div className="cs-eda-attr-row">
                  <span>单向时延 ({selectedLink.latencyMs} ms)</span>
                  <input
                    type="range"
                    min={1}
                    max={200}
                    value={selectedLink.latencyMs}
                    onChange={(e) =>
                      void netUpdateLink(
                        sessionIdRef.current,
                        selectedLink.id,
                        {
                          latencyMs: Number(e.target.value),
                        },
                      ).then((snap) => {
                        setSnapshot(snap);
                        setTopology(snap.topology);
                      })
                    }
                  />
                </div>

                <div className="cs-eda-attr-row">
                  <span>
                    随机丢包 ({Math.round(selectedLink.lossRate * 100)}%)
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={60}
                    value={Math.round(selectedLink.lossRate * 100)}
                    onChange={(e) =>
                      void netUpdateLink(
                        sessionIdRef.current,
                        selectedLink.id,
                        {
                          lossRate: Number(e.target.value) / 100,
                        },
                      ).then((snap) => {
                        setSnapshot(snap);
                        setTopology(snap.topology);
                      })
                    }
                  />
                </div>

                <div className="cs-eda-attr-row">
                  <span>链路 MTU</span>
                  <select
                    value={selectedLink.mtu}
                    onChange={(e) =>
                      void netUpdateLink(
                        sessionIdRef.current,
                        selectedLink.id,
                        {
                          mtu: Number(e.target.value),
                        },
                      ).then((snap) => {
                        setSnapshot(snap);
                        setTopology(snap.topology);
                      })
                    }
                  >
                    <option value={256}>256 B (极限分片)</option>
                    <option value={576}>576 B (IPv4 最小重组 MTU)</option>
                    <option value={1280}>1280 B</option>
                    <option value={1500}>1500 B (标准以太网)</option>
                  </select>
                </div>

                <button
                  type="button"
                  className="cs-primary-btn"
                  style={{ marginTop: 8 }}
                  onClick={() =>
                    void handleOpenInPcapLab(
                      selectedLink.id,
                      `链路 ${selectedLink.id}`,
                    )
                  }
                >
                  仅抓取此链路送入 PCAP 抓包台 →
                </button>
              </div>
            </div>
          ) : selectedNode ? (
            <>
              <div className="cs-dock-section" style={{ flex: 'none' }}>
                <LabPaneHeader
                  title={
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                      }}
                    >
                      <DeviceSvgGlyph kind={selectedNode.kind} />
                      <span>{selectedNode.name}</span>
                    </span>
                  }
                  meta={selectedNode.kind}
                  actions={
                    <div className="cs-inline-actions">
                      <button
                        type="button"
                        className={`cs-mini-btn${rightTab === 'terminal' ? ' is-on' : ''}`}
                        onClick={() => setRightTab('terminal')}
                      >
                        终端/配置
                      </button>
                      <button
                        type="button"
                        className={`cs-mini-btn${rightTab === 'tables' ? ' is-on' : ''}`}
                        onClick={() => setRightTab('tables')}
                      >
                        内核表
                      </button>
                    </div>
                  }
                />
              </div>

              {rightTab === 'terminal' ? (
                <>
                  {/* Virtual Host Terminal */}
                  {selectedNode.kind !== 'SWITCH' && (
                    <div className="cs-dock-section is-grow">
                      <LabPaneHeader
                        title="虚拟主机终端 (OS Shell)"
                        meta={selectedNode.nics[0]?.ip ?? '未配置IP'}
                      />
                      <div className="cs-net-term-wrap">
                        <div className="cs-net-term-chips">
                          {QUICK_CLI_CHIPS.map((c) => (
                            <button
                              key={c}
                              type="button"
                              className="cs-mini-btn cs-mono"
                              onClick={() => {
                                if (c.endsWith(' ')) {
                                  setCmdInput(c);
                                } else {
                                  void executeHostCommand(selectedNode.id, c);
                                }
                              }}
                            >
                              {c.trim()}
                            </button>
                          ))}
                        </div>

                        <div className="cs-net-term-out cs-mono">
                          {termHistory.length === 0 ? (
                            <div className="cs-muted">
                              $ 在此输入 ping / traceroute / curl / echo /
                              nslookup / arp -a / dhcp renew…
                            </div>
                          ) : (
                            termHistory.map((h, i) => (
                              <div key={i} className="cs-net-term-block">
                                <div className="cs-net-term-cmd">
                                  <span>{h.nodeName}$</span> {h.cmd}
                                  {h.frameCount > 0 && (
                                    <span className="cs-muted">
                                      {' '}
                                      ({h.frameCount} 帧)
                                    </span>
                                  )}
                                </div>
                                <pre className={h.ok ? '' : 'is-err'}>
                                  {h.stdout}
                                </pre>
                              </div>
                            ))
                          )}
                        </div>

                        <form
                          className="cs-net-term-form"
                          onSubmit={(e) => {
                            e.preventDefault();
                            const c = cmdInput.trim();
                            if (!c) return;
                            setCmdInput('');
                            void executeHostCommand(selectedNode.id, c);
                          }}
                        >
                          <span className="cs-mono">{selectedNode.name}$</span>
                          <input
                            className="cs-mono"
                            placeholder="如 curl http://www.seamind.lab"
                            value={cmdInput}
                            onChange={(e) => setCmdInput(e.target.value)}
                          />
                          <button
                            type="submit"
                            className="cs-mini-btn"
                            disabled={cmdBusy}
                          >
                            运行
                          </button>
                        </form>
                      </div>
                    </div>
                  )}

                  {/* Compact Device NIC / Gateway / DNS Editor */}
                  <div className="cs-dock-section">
                    <LabPaneHeader
                      title="网卡与参数配置"
                      actions={
                        <button
                          type="button"
                          className="cs-mini-btn"
                          style={{ color: 'var(--ui-danger)' }}
                          onClick={() => {
                            const delId = selectedNode.id;
                            void syncTopologyMutation((t) => {
                              t.nodes = t.nodes.filter((n) => n.id !== delId);
                              t.links = t.links.filter(
                                (l) =>
                                  l.aNodeId !== delId && l.bNodeId !== delId,
                              );
                            });
                            setSelectedNodeId(null);
                          }}
                        >
                          删除设备
                        </button>
                      }
                    />
                    <div className="cs-dock-body cs-eda-attr-grid">
                      <div className="cs-eda-attr-row">
                        <span>设备名</span>
                        <input
                          value={selectedNode.name}
                          onChange={(e) =>
                            void syncTopologyMutation((t) => {
                              const n = t.nodes.find(
                                (x) => x.id === selectedNode.id,
                              );
                              if (n) n.name = e.target.value;
                            })
                          }
                        />
                      </div>
                      {selectedNode.kind !== 'SWITCH' &&
                        selectedNode.nics.map((nic) => (
                          <div key={nic.id} className="cs-eda-attr-row">
                            <span className="cs-mono">{nic.name} IP</span>
                            <input
                              className="cs-mono"
                              value={nic.ip ?? ''}
                              placeholder="如 192.168.1.2"
                              onChange={(e) =>
                                void syncTopologyMutation((t) => {
                                  const n = t.nodes.find(
                                    (x) => x.id === selectedNode.id,
                                  );
                                  const targetNic = n?.nics.find(
                                    (x) => x.id === nic.id,
                                  );
                                  if (targetNic)
                                    targetNic.ip =
                                      e.target.value.trim() || null;
                                })
                              }
                            />
                          </div>
                        ))}
                      {(selectedNode.kind === 'HOST' ||
                        selectedNode.kind === 'SERVER' ||
                        selectedNode.kind === 'NAT_GATEWAY') && (
                        <>
                          <div className="cs-eda-attr-row">
                            <span>默认网关</span>
                            <input
                              className="cs-mono"
                              value={selectedNode.defaultGateway ?? ''}
                              placeholder="如 192.168.1.1"
                              onChange={(e) =>
                                void syncTopologyMutation((t) => {
                                  const n = t.nodes.find(
                                    (x) => x.id === selectedNode.id,
                                  );
                                  if (n)
                                    n.defaultGateway =
                                      e.target.value.trim() || null;
                                })
                              }
                            />
                          </div>
                          <div className="cs-eda-attr-row">
                            <span>DNS 服务器</span>
                            <input
                              className="cs-mono"
                              value={selectedNode.dnsServer ?? ''}
                              placeholder="如 192.168.2.3"
                              onChange={(e) =>
                                void syncTopologyMutation((t) => {
                                  const n = t.nodes.find(
                                    (x) => x.id === selectedNode.id,
                                  );
                                  if (n)
                                    n.dnsServer = e.target.value.trim() || null;
                                })
                              }
                            />
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                </>
              ) : (
                /* Tab 2: Live Kernel Tables (SAT / ARP / Routes / NAT / TCP TCB) */
                <div className="cs-dock-section is-grow">
                  <div className="cs-dock-body cs-eda-probe-scroll">
                    {selectedNode.kind === 'SWITCH' && (
                      <>
                        <span className="cs-panel-kicker">
                          交换机 MAC 自学习表 (SAT)
                        </span>
                        {(inspected?.satTable.length ?? 0) === 0 ? (
                          <p className="cs-muted">
                            尚无学习记录（发包后自动填充）。
                          </p>
                        ) : (
                          <table className="cs-truth-table">
                            <thead>
                              <tr>
                                <th>MAC 地址</th>
                                <th>端口</th>
                                <th>时刻</th>
                              </tr>
                            </thead>
                            <tbody>
                              {inspected!.satTable.map((e) => (
                                <tr key={e.mac}>
                                  <td className="cs-mono">{e.mac}</td>
                                  <td className="cs-mono">{e.nicId}</td>
                                  <td className="cs-mono">{e.learnedAtMs}ms</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        )}
                      </>
                    )}

                    {selectedNode.kind !== 'SWITCH' && (
                      <>
                        <span className="cs-panel-kicker">ARP 缓存表</span>
                        {(inspected?.arpTable.length ?? 0) === 0 ? (
                          <p className="cs-muted">ARP 表为空。</p>
                        ) : (
                          <table className="cs-truth-table">
                            <thead>
                              <tr>
                                <th>IP</th>
                                <th>MAC</th>
                              </tr>
                            </thead>
                            <tbody>
                              {inspected!.arpTable.map((e) => (
                                <tr key={e.ip}>
                                  <td className="cs-mono">{e.ip}</td>
                                  <td className="cs-mono">{e.mac}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        )}

                        {selectedNode.kind === 'NAT_GATEWAY' && (
                          <>
                            <span
                              className="cs-panel-kicker"
                              style={{ marginTop: 8 }}
                            >
                              NAT / PAT 转换表
                            </span>
                            {(inspected?.natTable.length ?? 0) === 0 ? (
                              <p className="cs-muted">尚无 NAT 映射条目。</p>
                            ) : (
                              <table className="cs-truth-table">
                                <thead>
                                  <tr>
                                    <th>协议</th>
                                    <th>内网</th>
                                    <th>公网端口</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {inspected!.natTable.map((e, i) => (
                                    <tr key={i}>
                                      <td className="cs-mono">{e.proto}</td>
                                      <td className="cs-mono">
                                        {e.lanIp}:{e.lanPort}
                                      </td>
                                      <td className="cs-mono">
                                        {e.wanIp}:{e.wanPort}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            )}
                          </>
                        )}

                        <span
                          className="cs-panel-kicker"
                          style={{ marginTop: 8 }}
                        >
                          TCP 套接字状态机 (TCB)
                        </span>
                        {(inspected?.tcpSockets.length ?? 0) === 0 ? (
                          <p className="cs-muted">当前无活跃/历史 TCP 连接。</p>
                        ) : (
                          <table className="cs-truth-table">
                            <thead>
                              <tr>
                                <th>对端</th>
                                <th>状态</th>
                                <th>cwnd/重传</th>
                              </tr>
                            </thead>
                            <tbody>
                              {inspected!.tcpSockets.map((s, i) => (
                                <tr key={i}>
                                  <td className="cs-mono">
                                    {s.remoteIp}:{s.remotePort}
                                  </td>
                                  <td className="cs-mono">{s.state}</td>
                                  <td className="cs-mono">
                                    {s.cwnd}B / {s.retransmits}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        )}
                      </>
                    )}

                    {(inspected?.logLines.length ?? 0) > 0 && (
                      <>
                        <span
                          className="cs-panel-kicker"
                          style={{ marginTop: 8 }}
                        >
                          协议栈事件日志
                        </span>
                        <pre className="cs-net-log-pre cs-mono">
                          {inspected!.logLines.join('\n')}
                        </pre>
                      </>
                    )}
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="cs-dock-body">
              <p className="cs-muted">
                点击画布中的主机、交换机、路由器或网线查看并交互。
              </p>
            </div>
          )}
        </aside>
      </div>

      {/* Mininet-Style Topology DSL & JSON Import/Export Modal */}
      {dslModal && (
        <div
          className="cs-eda-modal-backdrop"
          onClick={() => setDslModal(null)}
        >
          <div
            className="cs-eda-export-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="cs-eda-modal-head">
              <strong>Mininet 风格拓扑脚本 / JSON 编排</strong>
              <div className="cs-inline-actions">
                <LabToolGroup>
                  <button
                    type="button"
                    className={dslModal.tab === 'dsl' ? 'is-on' : ''}
                    onClick={() =>
                      setDslModal({
                        tab: 'dsl',
                        text: serializeTopologyToDsl(topology),
                        err: null,
                      })
                    }
                  >
                    Mininet DSL
                  </button>
                  <button
                    type="button"
                    className={dslModal.tab === 'json' ? 'is-on' : ''}
                    onClick={() =>
                      setDslModal({
                        tab: 'json',
                        text: JSON.stringify(topology, null, 2),
                        err: null,
                      })
                    }
                  >
                    工程 JSON
                  </button>
                </LabToolGroup>
                <button
                  type="button"
                  className="cs-primary-btn"
                  onClick={() => {
                    try {
                      const nextTopo =
                        dslModal.tab === 'dsl'
                          ? parseMininetDsl(dslModal.text)
                          : (JSON.parse(dslModal.text) as NetTopology);
                      void loadTopology(nextTopo);
                      setDslModal(null);
                    } catch (err) {
                      setDslModal({ ...dslModal, err: String(err) });
                    }
                  }}
                >
                  应用到画布
                </button>
                <button
                  type="button"
                  className="cs-ghost-btn"
                  onClick={() => setDslModal(null)}
                >
                  ×
                </button>
              </div>
            </div>
            {dslModal.err && (
              <div className="cs-eda-modal-notice" style={{ color: '#dc2626' }}>
                {dslModal.err}
              </div>
            )}
            <textarea
              className="cs-eda-export-pre cs-mono"
              style={{ border: 0, resize: 'none', outline: 'none' }}
              value={dslModal.text}
              onChange={(e) =>
                setDslModal({ ...dslModal, text: e.target.value, err: null })
              }
            />
          </div>
        </div>
      )}
    </div>
  );
}
