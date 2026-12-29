import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  cs408DetectCaptureTools,
  cs408RunPacketCapture,
  type CaptureEnvironmentReport,
} from '../engines/pcap-capture-client';
import {
  encodePacketsToPcap,
  evaluateDisplayFilter,
  parsePcapBytes,
  SAMPLE_PCAP_PRESETS,
  type DissectedField,
  type DissectedLayer,
  type PacketProtocolTag,
  type ParsedPacket,
} from '../engines/pcap-dissector';
import {
  LabDivider,
  LabPaneHeader,
  LabPresetSelect,
  LabToolGroup,
} from '../components/LabChrome';
import { registerPcapListener } from '../cs408-runtime';

const QUICK_FILTERS: ReadonlyArray<{ label: string; expr: string }> = [
  { label: '全部', expr: '' },
  { label: 'TCP', expr: 'tcp' },
  { label: 'HTTP', expr: 'http' },
  { label: 'DNS', expr: 'dns' },
  { label: 'ARP', expr: 'arp' },
  { label: 'ICMP', expr: 'icmp' },
  { label: 'SYN', expr: 'tcp.flags.syn == 1' },
];

function protoClass(proto: PacketProtocolTag): string {
  switch (proto) {
    case 'HTTP':
      return 'is-http';
    case 'DNS':
      return 'is-dns';
    case 'TLS':
      return 'is-tls';
    case 'TCP':
      return 'is-tcp';
    case 'UDP':
      return 'is-udp';
    case 'ARP':
      return 'is-arp';
    case 'ICMP':
      return 'is-icmp';
    default:
      return 'is-eth';
  }
}

function base64ToUint8Array(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function findDeepestFieldAtByte(
  layers: ReadonlyArray<DissectedLayer>,
  byteIndex: number,
): { layerId: string; field: DissectedField | null } | null {
  for (let i = layers.length - 1; i >= 0; i--) {
    const layer = layers[i];
    if (byteIndex >= layer.startByte && byteIndex < layer.endByte) {
      for (const f of layer.fields) {
        if (byteIndex >= f.startByte && byteIndex < f.endByte) {
          return { layerId: layer.id, field: f };
        }
      }
      return { layerId: layer.id, field: null };
    }
  }
  return null;
}

export function NetCaptureLab() {
  const [presetId, setPresetId] = useState<string>(SAMPLE_PCAP_PRESETS[0].id);
  const [sourceLabel, setSourceLabel] = useState<string>(
    SAMPLE_PCAP_PRESETS[0].title,
  );
  const [packets, setPackets] = useState<ParsedPacket[]>(() =>
    SAMPLE_PCAP_PRESETS[0].build(),
  );
  const [displayFilter, setDisplayFilter] = useState<string>('');
  const [selectedNo, setSelectedNo] = useState<number>(1);
  const [expandedLayers, setExpandedLayers] = useState<Record<string, boolean>>(
    {
      eth: true,
      ipv4: true,
      tcp: true,
      udp: true,
      arp: true,
      icmp: true,
      dns: true,
      http: true,
    },
  );
  const [highlightRange, setHighlightRange] = useState<{
    start: number;
    end: number;
    label: string;
  } | null>(null);

  const [envReport, setEnvReport] = useState<CaptureEnvironmentReport | null>(
    null,
  );
  const [envLoading, setEnvLoading] = useState(false);
  const [showEngineDrawer, setShowEngineDrawer] = useState(false);
  const [selectedIface, setSelectedIface] = useState<string>('');
  const [durationSecs, setDurationSecs] = useState<number>(5);
  const [maxPackets] = useState<number>(60);
  const [bpfFilter, setBpfFilter] = useState<string>('');
  const [capturing, setCapturing] = useState(false);
  const [statusNotice, setStatusNotice] = useState<{
    kind: 'info' | 'ok' | 'err';
    text: string;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const detectCaptureTools = useCallback(async () => {
    setEnvLoading(true);
    try {
      const report = await cs408DetectCaptureTools();
      setEnvReport(report);
      if (report.interfaces.length > 0) {
        setSelectedIface((prev) => prev || report.interfaces[0].index);
      }
    } catch {
      setEnvReport({
        engines: [
          {
            id: 'tshark',
            name: 'Wireshark tshark',
            available: false,
            path: null,
            version: null,
            note: '仅在桌面端原生运行时探测本机开源抓包引擎；当前可使用内置二进制抓包样本与本地 .pcap/.pcapng 解剖。',
          },
        ],
        preferredEngine: null,
        interfaces: [],
        hint: '当前处于离线解析模式，可直接使用内置 408 二进制帧与本地 .pcap/.pcapng 导入分析。',
      });
    } finally {
      setEnvLoading(false);
    }
  }, []);

  useEffect(() => {
    void detectCaptureTools();
  }, [detectCaptureTools]);

  useEffect(() => {
    return registerPcapListener(({ pcapBase64, label }) => {
      const parsed = parsePcapBytes(base64ToUint8Array(pcapBase64));
      if (!parsed.ok || parsed.packets.length === 0) {
        setStatusNotice({
          kind: 'err',
          text: parsed.error ?? '微型互联网导出的 PCAP 暂无可解析数据帧。',
        });
        return;
      }
      setPresetId('mini-internet');
      setSourceLabel(label);
      setPackets(parsed.packets);
      setSelectedNo(parsed.packets[0].no);
      setDisplayFilter('');
      setHighlightRange(null);
      setStatusNotice({
        kind: 'ok',
        text: `已从微型互联网沙盒载入 ${parsed.packets.length} 帧真实二进制以太网抓包（${label}），可直接点击任意帧逐字节查看 MAC / IP / TTL / 校验和与载荷。`,
      });
    });
  }, []);

  const filteredPackets = useMemo(
    () => packets.filter((p) => evaluateDisplayFilter(p, displayFilter)),
    [packets, displayFilter],
  );

  const selectedPacket = useMemo(
    () =>
      filteredPackets.find((p) => p.no === selectedNo) ??
      filteredPackets[0] ??
      null,
    [filteredPackets, selectedNo],
  );

  function loadPreset(id: string) {
    const found = SAMPLE_PCAP_PRESETS.find((s) => s.id === id);
    if (!found) return;
    const built = found.build();
    setPresetId(found.id);
    setSourceLabel(found.title);
    setPackets(built);
    setSelectedNo(built[0]?.no ?? 1);
    setHighlightRange(null);
    setStatusNotice(null);
  }

  async function handleLiveCapture() {
    if (!selectedIface) {
      setShowEngineDrawer(true);
      setStatusNotice({
        kind: 'err',
        text: '请先安装 Wireshark + Npcap 并选择有效网卡，或导入本地 .pcap 文件。',
      });
      return;
    }
    setCapturing(true);
    setStatusNotice({
      kind: 'info',
      text: `正在通过 ${envReport?.preferredEngine ?? '开源引擎'} 抓包（最长 ${durationSecs}s / ${maxPackets} 帧）…`,
    });
    try {
      const res = await cs408RunPacketCapture({
        interfaceId: selectedIface,
        durationSecs,
        maxPackets,
        bpfFilter: bpfFilter.trim() || null,
      });
      if (!res.ok || !res.pcapBase64) {
        setStatusNotice({ kind: 'err', text: res.message });
        return;
      }
      const parsed = parsePcapBytes(base64ToUint8Array(res.pcapBase64));
      if (!parsed.ok || parsed.packets.length === 0) {
        setStatusNotice({
          kind: 'err',
          text: parsed.error ?? '捕获数据解析为空。',
        });
        return;
      }
      setPresetId('live');
      setSourceLabel(`实时抓包 (${res.engine} · #${selectedIface})`);
      setPackets(parsed.packets);
      setSelectedNo(parsed.packets[0].no);
      setHighlightRange(null);
      setStatusNotice({
        kind: 'ok',
        text: `已抓取并解剖 ${parsed.packets.length} 帧（${res.byteLength} 字节）。`,
      });
    } catch (err) {
      setStatusNotice({ kind: 'err', text: `实时抓包失败：${String(err)}` });
    } finally {
      setCapturing(false);
    }
  }

  async function handleFileImport(file: File) {
    try {
      const parsed = parsePcapBytes(new Uint8Array(await file.arrayBuffer()));
      if (!parsed.ok || parsed.packets.length === 0) {
        setStatusNotice({
          kind: 'err',
          text: parsed.error ?? '文件中未发现有效数据包。',
        });
        return;
      }
      setPresetId('file');
      setSourceLabel(`${file.name}`);
      setPackets(parsed.packets);
      setSelectedNo(parsed.packets[0].no);
      setHighlightRange(null);
      setStatusNotice({
        kind: 'ok',
        text: `已导入 ${file.name}（${parsed.format.toUpperCase()}），共 ${parsed.packets.length} 帧。`,
      });
    } catch (err) {
      setStatusNotice({ kind: 'err', text: `读取文件失败：${String(err)}` });
    }
  }

  function handleExportPcap() {
    if (filteredPackets.length === 0) return;
    const bin = encodePacketsToPcap(filteredPackets);
    const blob = new Blob([bin.buffer as ArrayBuffer], {
      type: 'application/vnd.tcpdump.pcap',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `seamind-408-capture-${filteredPackets.length}pkts.pcap`;
    a.click();
    URL.revokeObjectURL(url);
    setStatusNotice({
      kind: 'ok',
      text: `已导出标准 libpcap（${filteredPackets.length} 帧，${bin.length} B）。`,
    });
  }

  const hexRows = useMemo(() => {
    if (!selectedPacket) return [];
    const raw = selectedPacket.raw;
    const rows: Array<{
      offset: number;
      bytes: Array<{ idx: number; hex: string; ascii: string }>;
    }> = [];
    for (let off = 0; off < raw.length; off += 16) {
      const bytes: Array<{ idx: number; hex: string; ascii: string }> = [];
      for (let i = 0; i < 16 && off + i < raw.length; i++) {
        const b = raw[off + i];
        bytes.push({
          idx: off + i,
          hex: b.toString(16).padStart(2, '0'),
          ascii: b >= 32 && b <= 126 ? String.fromCharCode(b) : '.',
        });
      }
      rows.push({ offset: off, bytes });
    }
    return rows;
  }, [selectedPacket]);

  const canLiveCapture = Boolean(
    envReport?.preferredEngine && envReport.interfaces.length > 0,
  );

  const presetOptions = useMemo(() => {
    const base = SAMPLE_PCAP_PRESETS.map((s) => ({
      id: s.id,
      label: s.title,
      meta: s.badge,
      title: s.description,
    }));
    if (presetId === 'live' || presetId === 'file') {
      return [{ id: presetId, label: sourceLabel }, ...base];
    }
    return base;
  }, [presetId, sourceLabel]);

  return (
    <div className="cs-pcap-root">
      {/* Row 1: Unified Capture & PCAP I/O Command Bar */}
      <div className="cs-cmdbar">
        <div className="cs-cmdbar-left">
          <LabPresetSelect
            label="抓包源"
            value={presetId}
            options={presetOptions}
            onChange={(id) => loadPreset(id)}
          />
          <LabDivider />
          <select
            className="cs-pcap-select"
            aria-label="选择本机抓包网卡"
            value={selectedIface}
            disabled={!canLiveCapture || capturing}
            onChange={(e) => setSelectedIface(e.target.value)}
          >
            {envReport && envReport.interfaces.length > 0 ? (
              envReport.interfaces.map((iface) => (
                <option key={iface.index} value={iface.index}>
                  #{iface.index} {iface.description || iface.name}
                </option>
              ))
            ) : (
              <option value="">离线解析（安装 Wireshark 解锁网卡抓包）</option>
            )}
          </select>
          <input
            className="cs-pcap-bpf-input"
            placeholder="BPF（例：tcp port 80 or dns）"
            aria-label="BPF 抓包过滤器"
            value={bpfFilter}
            disabled={!canLiveCapture || capturing}
            onChange={(e) => setBpfFilter(e.target.value)}
          />
          <select
            className="cs-pcap-mini-select"
            aria-label="抓包时长"
            value={durationSecs}
            disabled={!canLiveCapture || capturing}
            onChange={(e) => setDurationSecs(Number(e.target.value))}
          >
            <option value={3}>3s</option>
            <option value={5}>5s</option>
            <option value={10}>10s</option>
          </select>
          <button
            type="button"
            className="cs-primary-btn"
            disabled={!canLiveCapture || capturing}
            onClick={() => void handleLiveCapture()}
          >
            {capturing ? '抓取中…' : '实时抓包'}
          </button>
        </div>

        <div className="cs-cmdbar-right">
          <input
            ref={fileInputRef}
            type="file"
            accept=".pcap,.pcapng,.cap"
            style={{ display: 'none' }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleFileImport(f);
              e.target.value = '';
            }}
          />
          <LabToolGroup>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              title="导入 .pcap 或 .pcapng"
            >
              导入 PCAP
            </button>
            <button
              type="button"
              disabled={filteredPackets.length === 0}
              onClick={handleExportPcap}
              title="导出标准 .pcap"
            >
              导出
            </button>
            <button
              type="button"
              className={showEngineDrawer ? 'is-on' : ''}
              onClick={() => setShowEngineDrawer((v) => !v)}
            >
              引擎
              <span
                className={`cs-status-dot${canLiveCapture ? ' is-ready' : ''}`}
                style={{ marginLeft: 4 }}
              />
            </button>
          </LabToolGroup>
        </div>
      </div>

      {/* Collapsible Open-Source Toolchain Drawer */}
      {showEngineDrawer && envReport && (
        <div className="cs-pcap-drawer">
          <div className="cs-line-between">
            <span className="cs-panel-kicker">
              开源抓包工具链探测（Wireshark CLI / tcpdump / PktMon）
            </span>
            <div className="cs-inline-actions">
              <span className="cs-muted">{envReport.hint}</span>
              <button
                type="button"
                className="cs-mini-btn"
                disabled={envLoading}
                onClick={() => void detectCaptureTools()}
              >
                {envLoading ? '探测中' : '重新探测'}
              </button>
            </div>
          </div>
          <div className="cs-pcap-engine-grid">
            {envReport.engines.map((eng) => (
              <div
                key={eng.id}
                className={`cs-pcap-engine-card${eng.available ? ' is-avail' : ''}`}
              >
                <div className="cs-line-between">
                  <strong>{eng.name}</strong>
                  <span
                    className={`cs-verdict ${eng.available ? 'is-hit' : 'is-neutral'}`}
                  >
                    {eng.available ? '已就绪' : '未安装'}
                  </span>
                </div>
                <p className="cs-empty-hint">{eng.note}</p>
                {eng.path && (
                  <code className="cs-pcap-path" title={eng.path}>
                    {eng.path}
                  </code>
                )}
              </div>
            ))}
          </div>
          {!canLiveCapture && (
            <div className="cs-pcap-install-tip">
              <span>Windows 快速安装 Wireshark + Npcap：</span>
              <code>winget install WiresharkFoundation.Wireshark</code>
            </div>
          )}
        </div>
      )}

      {/* Row 2: Wireshark Display Filter Bar */}
      <div className="cs-pcap-filterbar">
        <span className="cs-muted cs-mono">FILTER</span>
        <input
          className="cs-pcap-filter-input"
          placeholder="Wireshark 显示过滤器：tcp && ip.addr == 192.168.1.10 || dns || tcp.flags.syn == 1 || !arp"
          aria-label="Wireshark 显示过滤器"
          value={displayFilter}
          onChange={(e) => setDisplayFilter(e.target.value)}
        />
        {displayFilter && (
          <button
            type="button"
            className="cs-ghost-btn"
            onClick={() => setDisplayFilter('')}
          >
            清除
          </button>
        )}
        <LabToolGroup>
          {QUICK_FILTERS.map((q) => (
            <button
              key={q.label}
              type="button"
              className={displayFilter === q.expr ? 'is-on' : ''}
              onClick={() => setDisplayFilter(q.expr)}
            >
              {q.label}
            </button>
          ))}
        </LabToolGroup>
        <span className="cs-pcap-stats cs-mono">
          {filteredPackets.length}/{packets.length} 帧
        </span>
      </div>

      {statusNotice && (
        <div className={`cs-inline-banner is-${statusNotice.kind}`}>
          <span>{statusNotice.text}</span>
          <button
            type="button"
            className="cs-ghost-btn"
            onClick={() => setStatusNotice(null)}
          >
            关闭
          </button>
        </div>
      )}

      {/* Classic Docked 3-Pane Wireshark Workbench */}
      <div className="cs-pcap-panes">
        <div className="cs-pcap-pane cs-pcap-list-pane">
          <table className="cs-pcap-table">
            <thead>
              <tr>
                <th style={{ width: 46 }}>No.</th>
                <th style={{ width: 82 }}>Time (s)</th>
                <th style={{ width: 136 }}>Source</th>
                <th style={{ width: 136 }}>Destination</th>
                <th style={{ width: 66 }}>Proto</th>
                <th style={{ width: 52 }}>Len</th>
                <th>Info</th>
              </tr>
            </thead>
            <tbody>
              {filteredPackets.length === 0 ? (
                <tr>
                  <td colSpan={7} className="cs-pcap-empty">
                    没有匹配显示过滤器「{displayFilter}」的数据帧。
                  </td>
                </tr>
              ) : (
                filteredPackets.map((pkt) => {
                  const isSel = selectedPacket?.no === pkt.no;
                  return (
                    <tr
                      key={pkt.no}
                      className={`cs-pcap-row ${protoClass(pkt.protocol)}${isSel ? ' is-selected' : ''}`}
                      onClick={() => {
                        setSelectedNo(pkt.no);
                        setHighlightRange(null);
                      }}
                    >
                      <td className="cs-mono">{pkt.no}</td>
                      <td className="cs-mono">{pkt.relTimeSec.toFixed(4)}</td>
                      <td className="cs-mono">{pkt.src}</td>
                      <td className="cs-mono">{pkt.dst}</td>
                      <td>
                        <span
                          className={`cs-proto-tag ${protoClass(pkt.protocol)}`}
                        >
                          {pkt.protocol}
                        </span>
                      </td>
                      <td className="cs-mono">{pkt.length}</td>
                      <td className="cs-pcap-info-cell">{pkt.info}</td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="cs-pcap-bottom-split">
          <div className="cs-pcap-pane cs-pcap-tree-pane">
            <LabPaneHeader
              title="协议逐层解剖树"
              meta={
                selectedPacket
                  ? `Frame #${selectedPacket.no} · ${selectedPacket.length} B`
                  : undefined
              }
            />
            <div className="cs-pcap-tree-body">
              {!selectedPacket ? (
                <p className="cs-empty-hint" style={{ padding: 10 }}>
                  在上方帧列表中选择任意数据包查看各层首部字段。
                </p>
              ) : (
                selectedPacket.layers.map((layer) => {
                  const isOpen = expandedLayers[layer.id] ?? true;
                  const isLayerSelected =
                    highlightRange?.start === layer.startByte &&
                    highlightRange?.end === layer.endByte &&
                    highlightRange?.label === layer.name;
                  return (
                    <div key={layer.id} className="cs-pcap-layer">
                      <button
                        type="button"
                        className={`cs-pcap-layer-head${isLayerSelected ? ' is-hl' : ''}`}
                        onClick={() => {
                          setExpandedLayers((prev) => ({
                            ...prev,
                            [layer.id]: !isOpen,
                          }));
                          setHighlightRange({
                            start: layer.startByte,
                            end: layer.endByte,
                            label: layer.name,
                          });
                        }}
                      >
                        <span className="cs-pcap-caret">
                          {isOpen ? '▾' : '▸'}
                        </span>
                        <strong>{layer.name}</strong>
                        <span className="cs-pcap-layer-sum">
                          {layer.summary}
                        </span>
                        <span className="cs-pcap-span-tag cs-mono">
                          [{layer.startByte}..{layer.endByte}]
                        </span>
                      </button>

                      {isOpen && (
                        <div className="cs-pcap-fields">
                          {layer.fields.map((field, idx) => {
                            const active =
                              highlightRange?.start === field.startByte &&
                              highlightRange?.end === field.endByte &&
                              highlightRange?.label === field.name;
                            return (
                              <button
                                key={`${layer.id}-${idx}`}
                                type="button"
                                className={`cs-pcap-field-row${active ? ' is-hl' : ''}`}
                                onClick={() =>
                                  setHighlightRange({
                                    start: field.startByte,
                                    end: field.endByte,
                                    label: field.name,
                                  })
                                }
                              >
                                <span className="cs-pcap-field-name">
                                  {field.name}:
                                </span>
                                <code className="cs-pcap-field-val">
                                  {field.value}
                                </code>
                                <span className="cs-pcap-span-tag cs-mono">
                                  {field.endByte - field.startByte}B
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>

          <div className="cs-pcap-pane cs-pcap-hex-pane">
            <LabPaneHeader
              title="原始字节流 (Hex / ASCII)"
              meta={
                highlightRange
                  ? `${highlightRange.label} · ${highlightRange.end - highlightRange.start}B`
                  : '点字段或字节双向联动'
              }
            />
            <div className="cs-pcap-hex-body cs-mono">
              {hexRows.map((row) => (
                <div key={row.offset} className="cs-hex-line">
                  <span className="cs-hex-off">
                    {row.offset.toString(16).padStart(4, '0')}
                  </span>
                  <div className="cs-hex-bytes">
                    {row.bytes.map((b, i) => {
                      const inRange =
                        highlightRange !== null &&
                        b.idx >= highlightRange.start &&
                        b.idx < highlightRange.end;
                      return (
                        <span
                          key={b.idx}
                          className={`cs-hex-byte${inRange ? ' is-hl' : ''}${i === 7 ? ' is-mid-gap' : ''}`}
                          onClick={() => {
                            if (!selectedPacket) return;
                            const hit = findDeepestFieldAtByte(
                              selectedPacket.layers,
                              b.idx,
                            );
                            if (hit?.field) {
                              setExpandedLayers((prev) => ({
                                ...prev,
                                [hit.layerId]: true,
                              }));
                              setHighlightRange({
                                start: hit.field.startByte,
                                end: hit.field.endByte,
                                label: hit.field.name,
                              });
                            }
                          }}
                        >
                          {b.hex}
                        </span>
                      );
                    })}
                  </div>
                  <div className="cs-hex-ascii">
                    {row.bytes.map((b) => {
                      const inRange =
                        highlightRange !== null &&
                        b.idx >= highlightRange.start &&
                        b.idx < highlightRange.end;
                      return (
                        <span
                          key={b.idx}
                          className={`cs-ascii-ch${inRange ? ' is-hl' : ''}`}
                        >
                          {b.ascii}
                        </span>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
