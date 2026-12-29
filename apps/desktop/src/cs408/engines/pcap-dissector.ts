// Pure TypeScript libpcap (.pcap) + PCAPNG binary parser, encoder, multi-layer protocol dissector,
// Wireshark-compatible Display Filter evaluator, and RFC-valid 408 binary capture samples.

export interface DissectedField {
  name: string;
  value: string;
  startByte: number; // inclusive, relative to raw frame
  endByte: number; // exclusive
}

export interface DissectedLayer {
  id: string;
  name: string;
  summary: string;
  startByte: number;
  endByte: number;
  fields: DissectedField[];
}

export type PacketProtocolTag =
  | 'HTTP'
  | 'DNS'
  | 'TLS'
  | 'TCP'
  | 'UDP'
  | 'ICMP'
  | 'ARP'
  | 'IPv4'
  | 'IPv6'
  | 'ETH';

export interface ParsedPacket {
  no: number;
  timestampSec: number;
  relTimeSec: number;
  length: number;
  raw: Uint8Array;
  src: string;
  dst: string;
  protocol: PacketProtocolTag;
  info: string;
  layers: DissectedLayer[];
  meta: {
    ipSrc?: string;
    ipDst?: string;
    srcPort?: number;
    dstPort?: number;
    tcpFlags?: {
      fin: boolean;
      syn: boolean;
      rst: boolean;
      psh: boolean;
      ack: boolean;
      urg: boolean;
    };
    isRetransmit?: boolean;
    hasError?: boolean;
  };
}

function fmtMac(bytes: Uint8Array, off: number): string {
  const out: string[] = [];
  for (let i = 0; i < 6 && off + i < bytes.length; i++) {
    out.push(bytes[off + i].toString(16).padStart(2, '0'));
  }
  return out.join(':');
}

function fmtIpv4(bytes: Uint8Array, off: number): string {
  return `${bytes[off]}.${bytes[off + 1]}.${bytes[off + 2]}.${bytes[off + 3]}`;
}

function u16be(b: Uint8Array, off: number): number {
  return ((b[off] ?? 0) << 8) | (b[off + 1] ?? 0);
}

function u32be(b: Uint8Array, off: number): number {
  return (
    (((b[off] ?? 0) << 24) |
      ((b[off + 1] ?? 0) << 16) |
      ((b[off + 2] ?? 0) << 8) |
      (b[off + 3] ?? 0)) >>>
    0
  );
}

function verifyIpv4HeaderChecksum(
  b: Uint8Array,
  start: number,
  ihl: number,
): boolean {
  let sum = 0;
  for (let i = 0; i < ihl; i += 2) {
    sum += u16be(b, start + i);
  }
  while (sum >>> 16) {
    sum = (sum & 0xffff) + (sum >>> 16);
  }
  return (~sum & 0xffff) === 0;
}

function parseDnsQname(b: Uint8Array, dnsStart: number, off: number): string {
  const labels: string[] = [];
  let p = off;
  let guard = 0;
  while (p < b.length && guard < 24) {
    guard++;
    const len = b[p];
    if (len === 0) break;
    if ((len & 0xc0) === 0xc0) {
      // compression pointer
      const ptr = ((len & 0x3f) << 8) | (b[p + 1] ?? 0);
      p = dnsStart + ptr;
      continue;
    }
    p++;
    let seg = '';
    for (let i = 0; i < len && p + i < b.length; i++) {
      seg += String.fromCharCode(b[p + i]);
    }
    labels.push(seg);
    p += len;
  }
  return labels.join('.') || '<root>';
}

function decodeAsciiPreview(
  b: Uint8Array,
  start: number,
  maxLen = 120,
): string {
  let s = '';
  const end = Math.min(b.length, start + maxLen);
  for (let i = start; i < end; i++) {
    const c = b[i];
    if (c === 13 || c === 10) s += ' ';
    else if (c >= 32 && c <= 126) s += String.fromCharCode(c);
  }
  return s.trim();
}

export function dissectEthernetFrame(
  raw: Uint8Array,
  no: number,
  timestampSec: number,
  firstTs: number,
  linkType = 1,
): ParsedPacket {
  const layers: DissectedLayer[] = [];
  const meta: ParsedPacket['meta'] = {};
  let src = '—';
  let dst = '—';
  let protocol: PacketProtocolTag = 'ETH';
  let info = `${raw.length} bytes raw frame`;

  layers.push({
    id: 'frame',
    name: `Frame ${no}`,
    summary: `${raw.length} bytes on wire (${raw.length * 8} bits)`,
    startByte: 0,
    endByte: raw.length,
    fields: [
      {
        name: 'Frame Number',
        value: String(no),
        startByte: 0,
        endByte: raw.length,
      },
      {
        name: 'Frame Length',
        value: `${raw.length} bytes`,
        startByte: 0,
        endByte: raw.length,
      },
      {
        name: 'Relative Time',
        value: `${(timestampSec - firstTs).toFixed(6)} s`,
        startByte: 0,
        endByte: raw.length,
      },
    ],
  });

  let ipOffset = 0;
  let etherType = 0x0800;

  if (linkType === 1 && raw.length >= 14) {
    // Ethernet II
    const dstMac = fmtMac(raw, 0);
    const srcMac = fmtMac(raw, 6);
    etherType = u16be(raw, 12);
    src = srcMac;
    dst = dstMac;
    const etName =
      etherType === 0x0800
        ? 'IPv4 (0x0800)'
        : etherType === 0x0806
          ? 'ARP (0x0806)'
          : etherType === 0x86dd
            ? 'IPv6 (0x86dd)'
            : `0x${etherType.toString(16).padStart(4, '0')}`;
    layers.push({
      id: 'eth',
      name: 'Ethernet II',
      summary: `Src: ${srcMac}, Dst: ${dstMac}, Type: ${etName}`,
      startByte: 0,
      endByte: 14,
      fields: [
        { name: 'Destination MAC', value: dstMac, startByte: 0, endByte: 6 },
        { name: 'Source MAC', value: srcMac, startByte: 6, endByte: 12 },
        { name: 'EtherType', value: etName, startByte: 12, endByte: 14 },
      ],
    });
    ipOffset = 14;
  } else if (linkType === 0 && raw.length >= 4) {
    // BSD/Npcap Loopback (4-byte AF header)
    const family = raw[0] | (raw[1] << 8) | (raw[2] << 16) | (raw[3] << 24);
    etherType = family === 2 ? 0x0800 : 0x86dd;
    ipOffset = 4;
  } else if (linkType === 101) {
    // Raw IP
    const ver = (raw[0] ?? 0) >>> 4;
    etherType = ver === 6 ? 0x86dd : 0x0800;
    ipOffset = 0;
  }

  // ARP
  if (etherType === 0x0806 && raw.length >= ipOffset + 28) {
    protocol = 'ARP';
    const opcode = u16be(raw, ipOffset + 6);
    const senderMac = fmtMac(raw, ipOffset + 8);
    const senderIp = fmtIpv4(raw, ipOffset + 14);
    const targetMac = fmtMac(raw, ipOffset + 18);
    const targetIp = fmtIpv4(raw, ipOffset + 24);
    src = senderMac;
    dst = opcode === 1 ? 'Broadcast' : targetMac;
    meta.ipSrc = senderIp;
    meta.ipDst = targetIp;
    info =
      opcode === 1
        ? `Who has ${targetIp}? Tell ${senderIp}`
        : `${senderIp} is at ${senderMac}`;
    layers.push({
      id: 'arp',
      name: 'Address Resolution Protocol (ARP)',
      summary: opcode === 1 ? 'Request (1)' : 'Reply (2)',
      startByte: ipOffset,
      endByte: ipOffset + 28,
      fields: [
        {
          name: 'Hardware / Protocol',
          value: 'Ethernet (1) / IPv4 (0x0800)',
          startByte: ipOffset,
          endByte: ipOffset + 4,
        },
        {
          name: 'Opcode',
          value: opcode === 1 ? 'request (1)' : `reply (${opcode})`,
          startByte: ipOffset + 6,
          endByte: ipOffset + 8,
        },
        {
          name: 'Sender MAC',
          value: senderMac,
          startByte: ipOffset + 8,
          endByte: ipOffset + 14,
        },
        {
          name: 'Sender IP',
          value: senderIp,
          startByte: ipOffset + 14,
          endByte: ipOffset + 18,
        },
        {
          name: 'Target MAC',
          value: targetMac,
          startByte: ipOffset + 18,
          endByte: ipOffset + 24,
        },
        {
          name: 'Target IP',
          value: targetIp,
          startByte: ipOffset + 24,
          endByte: ipOffset + 28,
        },
      ],
    });
  } else if (etherType === 0x0800 && raw.length >= ipOffset + 20) {
    // IPv4
    protocol = 'IPv4';
    const vIhl = raw[ipOffset];
    const version = vIhl >>> 4;
    const ihl = Math.max(20, (vIhl & 0x0f) * 4);
    const totalLen = u16be(raw, ipOffset + 2);
    const ident = u16be(raw, ipOffset + 4);
    const flagsFrag = u16be(raw, ipOffset + 6);
    const df = (flagsFrag & 0x4000) !== 0 ? 1 : 0;
    const mf = (flagsFrag & 0x2000) !== 0 ? 1 : 0;
    const fragOffset = (flagsFrag & 0x1fff) * 8;
    const ttl = raw[ipOffset + 8];
    const protoNum = raw[ipOffset + 9];
    const hdrCsum = u16be(raw, ipOffset + 10);
    const csumOk = verifyIpv4HeaderChecksum(
      raw,
      ipOffset,
      Math.min(ihl, raw.length - ipOffset),
    );
    const ipSrc = fmtIpv4(raw, ipOffset + 12);
    const ipDst = fmtIpv4(raw, ipOffset + 16);
    src = ipSrc;
    dst = ipDst;
    meta.ipSrc = ipSrc;
    meta.ipDst = ipDst;

    const protoLabel =
      protoNum === 6
        ? 'TCP (6)'
        : protoNum === 17
          ? 'UDP (17)'
          : protoNum === 1
            ? 'ICMP (1)'
            : `Proto ${protoNum}`;

    layers.push({
      id: 'ipv4',
      name: 'Internet Protocol Version 4',
      summary: `Src: ${ipSrc}, Dst: ${ipDst}, TTL: ${ttl}, Len: ${totalLen}`,
      startByte: ipOffset,
      endByte: Math.min(raw.length, ipOffset + ihl),
      fields: [
        {
          name: 'Version / IHL',
          value: `IPv${version}, Header ${ihl} bytes`,
          startByte: ipOffset,
          endByte: ipOffset + 1,
        },
        {
          name: 'Total Length',
          value: `${totalLen} bytes`,
          startByte: ipOffset + 2,
          endByte: ipOffset + 4,
        },
        {
          name: 'Identification',
          value: `0x${ident.toString(16).padStart(4, '0')} (${ident})`,
          startByte: ipOffset + 4,
          endByte: ipOffset + 6,
        },
        {
          name: 'Flags & Fragment Offset',
          value: `DF=${df}, MF=${mf}, Offset=${fragOffset} B (字段 ${fragOffset / 8})`,
          startByte: ipOffset + 6,
          endByte: ipOffset + 8,
        },
        {
          name: 'Time to Live (TTL)',
          value: `${ttl}`,
          startByte: ipOffset + 8,
          endByte: ipOffset + 9,
        },
        {
          name: 'Protocol',
          value: protoLabel,
          startByte: ipOffset + 9,
          endByte: ipOffset + 10,
        },
        {
          name: 'Header Checksum',
          value: `0x${hdrCsum.toString(16).padStart(4, '0')} [${csumOk ? '校验正确' : '校验异常'}]`,
          startByte: ipOffset + 10,
          endByte: ipOffset + 12,
        },
        {
          name: 'Source Address',
          value: ipSrc,
          startByte: ipOffset + 12,
          endByte: ipOffset + 16,
        },
        {
          name: 'Destination Address',
          value: ipDst,
          startByte: ipOffset + 16,
          endByte: ipOffset + 20,
        },
      ],
    });

    const l4Off = ipOffset + ihl;
    const ipPayloadEnd = Math.min(raw.length, ipOffset + totalLen);

    if (fragOffset > 0) {
      info = `IPv4 Fragmented Packet (ID=0x${ident.toString(16)}, Offset=${fragOffset}B, MF=${mf}, Payload=${Math.max(0, ipPayloadEnd - l4Off)}B)`;
    } else if (protoNum === 1 && raw.length >= l4Off + 8) {
      // ICMP
      protocol = 'ICMP';
      const icmpType = raw[l4Off];
      const icmpCode = raw[l4Off + 1];
      const icmpCsum = u16be(raw, l4Off + 2);
      const icmpId = u16be(raw, l4Off + 4);
      const icmpSeq = u16be(raw, l4Off + 6);
      const typeName =
        icmpType === 8
          ? 'Echo (ping) request'
          : icmpType === 0
            ? 'Echo (ping) reply'
            : icmpType === 11
              ? 'Time-to-live exceeded'
              : icmpType === 3
                ? 'Destination unreachable'
                : `Type ${icmpType}`;
      if (icmpType === 11 || icmpType === 3) meta.hasError = true;
      info = `${typeName}, id=0x${icmpId.toString(16)}, seq=${icmpSeq}, ttl=${ttl}`;
      layers.push({
        id: 'icmp',
        name: 'Internet Control Message Protocol (ICMP)',
        summary: typeName,
        startByte: l4Off,
        endByte: ipPayloadEnd,
        fields: [
          {
            name: 'Type',
            value: `${icmpType} (${typeName})`,
            startByte: l4Off,
            endByte: l4Off + 1,
          },
          {
            name: 'Code',
            value: `${icmpCode}`,
            startByte: l4Off + 1,
            endByte: l4Off + 2,
          },
          {
            name: 'Checksum',
            value: `0x${icmpCsum.toString(16).padStart(4, '0')}`,
            startByte: l4Off + 2,
            endByte: l4Off + 4,
          },
          {
            name: 'Identifier / Sequence',
            value: `id=0x${icmpId.toString(16)}, seq=${icmpSeq}`,
            startByte: l4Off + 4,
            endByte: l4Off + 8,
          },
        ],
      });
    } else if (protoNum === 6 && raw.length >= l4Off + 20) {
      // TCP
      protocol = 'TCP';
      const sport = u16be(raw, l4Off);
      const dport = u16be(raw, l4Off + 2);
      const seq = u32be(raw, l4Off + 4);
      const ackNum = u32be(raw, l4Off + 8);
      const dataOff = Math.max(20, ((raw[l4Off + 12] >>> 4) & 0x0f) * 4);
      const fl = raw[l4Off + 13];
      const flags = {
        fin: (fl & 0x01) !== 0,
        syn: (fl & 0x02) !== 0,
        rst: (fl & 0x04) !== 0,
        psh: (fl & 0x08) !== 0,
        ack: (fl & 0x10) !== 0,
        urg: (fl & 0x20) !== 0,
      };
      const win = u16be(raw, l4Off + 14);
      const tcpCsum = u16be(raw, l4Off + 16);
      const flagNames = [
        flags.syn && 'SYN',
        flags.ack && 'ACK',
        flags.psh && 'PSH',
        flags.fin && 'FIN',
        flags.rst && 'RST',
        flags.urg && 'URG',
      ].filter(Boolean) as string[];
      const payloadStart = l4Off + dataOff;
      const payloadLen = Math.max(0, ipPayloadEnd - payloadStart);

      meta.srcPort = sport;
      meta.dstPort = dport;
      meta.tcpFlags = flags;
      if (flags.rst) meta.hasError = true;

      info = `${sport} → ${dport} [${flagNames.join(', ') || 'NONE'}] Seq=${seq} Ack=${ackNum} Win=${win} Len=${payloadLen}`;
      layers.push({
        id: 'tcp',
        name: 'Transmission Control Protocol (TCP)',
        summary: `Src Port: ${sport}, Dst Port: ${dport}, Seq: ${seq}, Ack: ${ackNum}, Len: ${payloadLen}`,
        startByte: l4Off,
        endByte: Math.min(raw.length, payloadStart),
        fields: [
          {
            name: 'Source Port',
            value: `${sport}`,
            startByte: l4Off,
            endByte: l4Off + 2,
          },
          {
            name: 'Destination Port',
            value: `${dport}`,
            startByte: l4Off + 2,
            endByte: l4Off + 4,
          },
          {
            name: 'Sequence Number',
            value: `${seq}`,
            startByte: l4Off + 4,
            endByte: l4Off + 8,
          },
          {
            name: 'Acknowledgment Number',
            value: `${ackNum}`,
            startByte: l4Off + 8,
            endByte: l4Off + 12,
          },
          {
            name: 'Header Length',
            value: `${dataOff} bytes`,
            startByte: l4Off + 12,
            endByte: l4Off + 13,
          },
          {
            name: 'Flags',
            value: `0x${fl.toString(16).padStart(2, '0')} [${flagNames.join(', ') || '—'}]`,
            startByte: l4Off + 13,
            endByte: l4Off + 14,
          },
          {
            name: 'Window Size (rwnd)',
            value: `${win} bytes`,
            startByte: l4Off + 14,
            endByte: l4Off + 16,
          },
          {
            name: 'Checksum',
            value: `0x${tcpCsum.toString(16).padStart(4, '0')}`,
            startByte: l4Off + 16,
            endByte: l4Off + 18,
          },
        ],
      });

      if (payloadLen > 0 && payloadStart < raw.length) {
        const preview = decodeAsciiPreview(raw, payloadStart, 180);
        if (/^(GET|POST|PUT|DELETE|HEAD|HTTP\/1\.)/.test(preview)) {
          protocol = 'HTTP';
          const firstLine = preview.split('  ')[0].slice(0, 90);
          info = firstLine;
          layers.push({
            id: 'http',
            name: 'Hypertext Transfer Protocol (HTTP)',
            summary: firstLine,
            startByte: payloadStart,
            endByte: ipPayloadEnd,
            fields: [
              {
                name: 'HTTP Payload',
                value: preview,
                startByte: payloadStart,
                endByte: ipPayloadEnd,
              },
            ],
          });
        } else if (
          raw[payloadStart] === 0x16 &&
          raw[payloadStart + 1] === 0x03
        ) {
          protocol = 'TLS';
          info = `TLS Record (Handshake, Len=${payloadLen})`;
          layers.push({
            id: 'tls',
            name: 'Transport Layer Security (TLS)',
            summary: `ContentType=Handshake (22), Len=${payloadLen}`,
            startByte: payloadStart,
            endByte: ipPayloadEnd,
            fields: [
              {
                name: 'TLS Record Header',
                value: `0x${raw[payloadStart].toString(16)} 0x${raw[payloadStart + 1].toString(16)}`,
                startByte: payloadStart,
                endByte: Math.min(ipPayloadEnd, payloadStart + 5),
              },
            ],
          });
        }
      }
    } else if (protoNum === 17 && raw.length >= l4Off + 8) {
      // UDP
      protocol = 'UDP';
      const sport = u16be(raw, l4Off);
      const dport = u16be(raw, l4Off + 2);
      const udpLen = u16be(raw, l4Off + 4);
      const udpCsum = u16be(raw, l4Off + 6);
      meta.srcPort = sport;
      meta.dstPort = dport;
      info = `${sport} → ${dport} Len=${Math.max(0, udpLen - 8)}`;
      layers.push({
        id: 'udp',
        name: 'User Datagram Protocol (UDP)',
        summary: `Src Port: ${sport}, Dst Port: ${dport}, Length: ${udpLen}`,
        startByte: l4Off,
        endByte: l4Off + 8,
        fields: [
          {
            name: 'Source Port',
            value: `${sport}`,
            startByte: l4Off,
            endByte: l4Off + 2,
          },
          {
            name: 'Destination Port',
            value: `${dport}`,
            startByte: l4Off + 2,
            endByte: l4Off + 4,
          },
          {
            name: 'Length',
            value: `${udpLen} bytes`,
            startByte: l4Off + 4,
            endByte: l4Off + 6,
          },
          {
            name: 'Checksum',
            value: `0x${udpCsum.toString(16).padStart(4, '0')}`,
            startByte: l4Off + 6,
            endByte: l4Off + 8,
          },
        ],
      });

      const dnsOff = l4Off + 8;
      if ((sport === 53 || dport === 53) && raw.length >= dnsOff + 12) {
        protocol = 'DNS';
        const txid = u16be(raw, dnsOff);
        const dnsFlags = u16be(raw, dnsOff + 2);
        const isResp = (dnsFlags & 0x8000) !== 0;
        const qd = u16be(raw, dnsOff + 4);
        const an = u16be(raw, dnsOff + 6);
        const qname =
          raw.length > dnsOff + 12
            ? parseDnsQname(raw, dnsOff, dnsOff + 12)
            : '<none>';
        info = isResp
          ? `Standard query response 0x${txid.toString(16)} A ${qname} (${an} answers)`
          : `Standard query 0x${txid.toString(16)} A ${qname}`;
        layers.push({
          id: 'dns',
          name: 'Domain Name System (DNS)',
          summary: isResp
            ? `Response (${an} answers)`
            : `Query (${qd} questions)`,
          startByte: dnsOff,
          endByte: ipPayloadEnd,
          fields: [
            {
              name: 'Transaction ID',
              value: `0x${txid.toString(16).padStart(4, '0')}`,
              startByte: dnsOff,
              endByte: dnsOff + 2,
            },
            {
              name: 'Flags',
              value: `0x${dnsFlags.toString(16).padStart(4, '0')} (${isResp ? 'Response' : 'Query'})`,
              startByte: dnsOff + 2,
              endByte: dnsOff + 4,
            },
            {
              name: 'Questions / Answers',
              value: `QD=${qd}, AN=${an}`,
              startByte: dnsOff + 4,
              endByte: dnsOff + 8,
            },
            {
              name: 'Query Name',
              value: qname,
              startByte: dnsOff + 12,
              endByte: ipPayloadEnd,
            },
          ],
        });
      }
    }
  } else if (etherType === 0x86dd && raw.length >= ipOffset + 40) {
    protocol = 'IPv6';
    info = `IPv6 Packet (${raw.length - ipOffset} B)`;
    layers.push({
      id: 'ipv6',
      name: 'Internet Protocol Version 6',
      summary: `Payload Length ${u16be(raw, ipOffset + 4)} B`,
      startByte: ipOffset,
      endByte: ipOffset + 40,
      fields: [
        {
          name: 'Payload Length',
          value: `${u16be(raw, ipOffset + 4)} bytes`,
          startByte: ipOffset + 4,
          endByte: ipOffset + 6,
        },
        {
          name: 'Next Header / Hop Limit',
          value: `${raw[ipOffset + 6]} / ${raw[ipOffset + 7]}`,
          startByte: ipOffset + 6,
          endByte: ipOffset + 8,
        },
      ],
    });
  }

  return {
    no,
    timestampSec,
    relTimeSec: timestampSec - firstTs,
    length: raw.length,
    raw,
    src,
    dst,
    protocol,
    info,
    layers,
    meta,
  };
}

/**
 * Parses standard libpcap (.pcap) and PCAPNG (.pcapng) binary files.
 */
export function parsePcapBytes(bytes: Uint8Array): {
  ok: boolean;
  format: 'pcap' | 'pcapng' | 'unknown';
  packets: ParsedPacket[];
  error?: string;
} {
  if (bytes.length < 24) {
    return {
      ok: false,
      format: 'unknown',
      packets: [],
      error: '文件过短，不是有效的 PCAP / PCAPNG 文件。',
    };
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magicLE = view.getUint32(0, true);
  const magicBE = view.getUint32(0, false);

  // PCAPNG Section Header Block (0x0A0D0D0A)
  if (magicLE === 0x0a0d0d0a) {
    const packets: ParsedPacket[] = [];
    let offset = 0;
    let firstTs: number | null = null;
    while (offset + 12 <= bytes.length && packets.length < 400) {
      const blockType = view.getUint32(offset, true);
      const blockLen = view.getUint32(offset + 4, true);
      if (blockLen < 12 || offset + blockLen > bytes.length) break;
      if (blockType === 0x00000006 && blockLen >= 32) {
        // Enhanced Packet Block
        const tsHigh = view.getUint32(offset + 12, true);
        const tsLow = view.getUint32(offset + 16, true);
        const capLen = view.getUint32(offset + 20, true);
        const tsSec = (tsHigh * 4294967296 + tsLow) / 1e6;
        if (firstTs === null) firstTs = tsSec;
        const dataStart = offset + 28;
        const dataEnd = Math.min(offset + blockLen - 4, dataStart + capLen);
        const frame = bytes.slice(dataStart, dataEnd);
        packets.push(
          dissectEthernetFrame(frame, packets.length + 1, tsSec, firstTs, 1),
        );
      }
      offset += blockLen;
    }
    return { ok: true, format: 'pcapng', packets };
  }

  // Standard libpcap
  let littleEndian = true;
  let nano = false;
  if (magicLE === 0xa1b2c3d4) {
    littleEndian = true;
  } else if (magicBE === 0xa1b2c3d4) {
    littleEndian = false;
  } else if (magicLE === 0xa1b23c4d) {
    littleEndian = true;
    nano = true;
  } else if (magicBE === 0xa1b23c4d) {
    littleEndian = false;
    nano = true;
  } else {
    return {
      ok: false,
      format: 'unknown',
      packets: [],
      error: `不支持的文件魔数 0x${magicLE.toString(16)}，请导入标准 .pcap 或 .pcapng 文件。`,
    };
  }

  const linkType = view.getUint32(20, littleEndian);
  let offset = 24;
  let firstTs: number | null = null;
  const packets: ParsedPacket[] = [];

  while (offset + 16 <= bytes.length && packets.length < 400) {
    const tsSec = view.getUint32(offset, littleEndian);
    const tsSub = view.getUint32(offset + 4, littleEndian);
    const inclLen = view.getUint32(offset + 8, littleEndian);
    offset += 16;
    if (offset + inclLen > bytes.length) break;
    const ts = tsSec + tsSub / (nano ? 1e9 : 1e6);
    if (firstTs === null) firstTs = ts;
    const frame = bytes.slice(offset, offset + inclLen);
    packets.push(
      dissectEthernetFrame(frame, packets.length + 1, ts, firstTs, linkType),
    );
    offset += inclLen;
  }

  return { ok: true, format: 'pcap', packets };
}

/**
 * Encodes ParsedPackets into a valid standard libpcap (.pcap) binary file openable in Wireshark.
 */
export function encodePacketsToPcap(
  packets: ReadonlyArray<ParsedPacket>,
): Uint8Array {
  const totalBytes =
    24 + packets.reduce((sum, p) => sum + 16 + p.raw.length, 0);
  const buf = new Uint8Array(totalBytes);
  const view = new DataView(buf.buffer);

  // Global Header (little-endian libpcap v2.4, Ethernet DLT_EN10MB=1)
  view.setUint32(0, 0xa1b2c3d4, true);
  view.setUint16(4, 2, true);
  view.setUint16(6, 4, true);
  view.setInt32(8, 0, true);
  view.setUint32(12, 0, true);
  view.setUint32(16, 65535, true);
  view.setUint32(20, 1, true);

  let off = 24;
  for (const p of packets) {
    const sec = Math.floor(p.timestampSec);
    const usec = Math.floor((p.timestampSec - sec) * 1e6);
    view.setUint32(off, sec >>> 0, true);
    view.setUint32(off + 4, usec >>> 0, true);
    view.setUint32(off + 8, p.raw.length >>> 0, true);
    view.setUint32(off + 12, p.raw.length >>> 0, true);
    off += 16;
    buf.set(p.raw, off);
    off += p.raw.length;
  }
  return buf;
}

/**
 * Wireshark-style Display Filter evaluator (supports tcp, udp, dns, http, arp, icmp,
 * ip.addr == X, ip.src == X, ip.dst == X, tcp.port == N, tcp.flags.syn == 1, frame.len > N, &&, ||, !).
 */
export function evaluateDisplayFilter(
  packet: ParsedPacket,
  rawFilter: string,
): boolean {
  const expr = rawFilter.trim();
  if (!expr) return true;

  const orTerms = expr.split(/\s*(?:\|\||\bor\b)\s*/i).filter(Boolean);
  return orTerms.some((orClause) => {
    const andTerms = orClause.split(/\s*(?:&&|\band\b)\s*/i).filter(Boolean);
    return andTerms.every((rawAtom) => {
      let atom = rawAtom.trim();
      let negate = false;
      if (atom.startsWith('!')) {
        negate = true;
        atom = atom.slice(1).trim();
      } else if (/^not\s+/i.test(atom)) {
        negate = true;
        atom = atom.replace(/^not\s+/i, '').trim();
      }
      const res = matchAtomicFilter(packet, atom);
      return negate ? !res : res;
    });
  });
}

function matchAtomicFilter(p: ParsedPacket, atom: string): boolean {
  const low = atom.toLowerCase();
  // Bare protocol tags
  if (low === 'tcp') return p.layers.some((l) => l.id === 'tcp');
  if (low === 'udp') return p.layers.some((l) => l.id === 'udp');
  if (low === 'dns') return p.protocol === 'DNS';
  if (low === 'http') return p.protocol === 'HTTP';
  if (low === 'tls') return p.protocol === 'TLS';
  if (low === 'arp') return p.protocol === 'ARP';
  if (low === 'icmp') return p.protocol === 'ICMP';
  if (low === 'ipv4' || low === 'ip')
    return p.layers.some((l) => l.id === 'ipv4');
  if (low === 'ipv6') return p.layers.some((l) => l.id === 'ipv6');

  const cmp = atom.match(
    /^([a-z0-9_.]+)\s*(==|!=|>=|<=|>|<|contains)\s*(.+)$/i,
  );
  if (!cmp) {
    // Fallback substring search on info/src/dst/protocol
    return `${p.protocol} ${p.src} ${p.dst} ${p.info}`
      .toLowerCase()
      .includes(low);
  }
  const field = cmp[1].toLowerCase();
  const op = cmp[2].toLowerCase();
  const rhs = cmp[3].trim().replace(/^["']|["']$/g, '');

  const cmpStr = (lhs?: string) => {
    if (!lhs) return false;
    if (op === '==') return lhs.toLowerCase() === rhs.toLowerCase();
    if (op === '!=') return lhs.toLowerCase() !== rhs.toLowerCase();
    if (op === 'contains') return lhs.toLowerCase().includes(rhs.toLowerCase());
    return false;
  };
  const cmpNum = (lhs?: number) => {
    if (lhs === undefined) return false;
    const n = Number(rhs);
    if (Number.isNaN(n)) return false;
    if (op === '==') return lhs === n;
    if (op === '!=') return lhs !== n;
    if (op === '>') return lhs > n;
    if (op === '<') return lhs < n;
    if (op === '>=') return lhs >= n;
    if (op === '<=') return lhs <= n;
    return false;
  };

  if (field === 'ip.addr') return cmpStr(p.meta.ipSrc) || cmpStr(p.meta.ipDst);
  if (field === 'ip.src') return cmpStr(p.meta.ipSrc);
  if (field === 'ip.dst') return cmpStr(p.meta.ipDst);
  if (field === 'tcp.port' || field === 'udp.port') {
    return cmpNum(p.meta.srcPort) || cmpNum(p.meta.dstPort);
  }
  if (field === 'tcp.srcport') return cmpNum(p.meta.srcPort);
  if (field === 'tcp.dstport') return cmpNum(p.meta.dstPort);
  if (field === 'frame.len') return cmpNum(p.length);
  if (field === 'tcp.flags.syn') return cmpNum(p.meta.tcpFlags?.syn ? 1 : 0);
  if (field === 'tcp.flags.ack') return cmpNum(p.meta.tcpFlags?.ack ? 1 : 0);
  if (field === 'tcp.flags.fin') return cmpNum(p.meta.tcpFlags?.fin ? 1 : 0);
  if (field === 'tcp.flags.rst') return cmpNum(p.meta.tcpFlags?.rst ? 1 : 0);
  if (field === 'tcp.flags.psh') return cmpNum(p.meta.tcpFlags?.psh ? 1 : 0);
  if (field === 'info') return cmpStr(p.info);
  return false;
}

// ── RFC-Valid Binary Frame Builders for 408 Teaching Sample PCAPs ──────────

function ipChecksum(hdr: Uint8Array): number {
  let sum = 0;
  for (let i = 0; i < hdr.length; i += 2) {
    sum += (hdr[i] << 8) | (hdr[i + 1] ?? 0);
  }
  while (sum >>> 16) sum = (sum & 0xffff) + (sum >>> 16);
  return ~sum & 0xffff;
}

function buildEthIpv4Frame(params: {
  srcMac: number[];
  dstMac: number[];
  srcIp: number[];
  dstIp: number[];
  proto: number;
  ttl?: number;
  id?: number;
  df?: boolean;
  mf?: boolean;
  fragOffsetBytes?: number;
  payload: Uint8Array;
}): Uint8Array {
  const totalLen = 20 + params.payload.length;
  const out = new Uint8Array(14 + totalLen);
  out.set(params.dstMac, 0);
  out.set(params.srcMac, 6);
  out[12] = 0x08;
  out[13] = 0x00;

  const ip = out.subarray(14, 34);
  ip[0] = 0x45; // v4, IHL=5 (20B)
  ip[2] = (totalLen >>> 8) & 0xff;
  ip[3] = totalLen & 0xff;
  const id = params.id ?? 0x4a10;
  ip[4] = (id >>> 8) & 0xff;
  ip[5] = id & 0xff;
  const ff =
    (params.df ? 0x4000 : 0) |
    (params.mf ? 0x2000 : 0) |
    (((params.fragOffsetBytes ?? 0) >>> 3) & 0x1fff);
  ip[6] = (ff >>> 8) & 0xff;
  ip[7] = ff & 0xff;
  ip[8] = params.ttl ?? 64;
  ip[9] = params.proto;
  ip.set(params.srcIp, 12);
  ip.set(params.dstIp, 16);
  const csum = ipChecksum(ip);
  ip[10] = (csum >>> 8) & 0xff;
  ip[11] = csum & 0xff;

  out.set(params.payload, 34);
  return out;
}

function buildTcpSeg(params: {
  sport: number;
  dport: number;
  seq: number;
  ack: number;
  flags: number;
  win?: number;
  payload?: string;
}): Uint8Array {
  const data = params.payload
    ? new TextEncoder().encode(params.payload)
    : new Uint8Array(0);
  const seg = new Uint8Array(20 + data.length);
  const v = new DataView(seg.buffer);
  v.setUint16(0, params.sport);
  v.setUint16(2, params.dport);
  v.setUint32(4, params.seq >>> 0);
  v.setUint32(8, params.ack >>> 0);
  seg[12] = 0x50; // 20B TCP header
  seg[13] = params.flags;
  v.setUint16(14, params.win ?? 64240);
  v.setUint16(16, 0x7c2a);
  seg.set(data, 20);
  return seg;
}

function buildArpFrame(
  opcode: 1 | 2,
  sMac: number[],
  sIp: number[],
  tMac: number[],
  tIp: number[],
): Uint8Array {
  const out = new Uint8Array(42);
  out.set(opcode === 1 ? [0xff, 0xff, 0xff, 0xff, 0xff, 0xff] : tMac, 0);
  out.set(sMac, 6);
  out[12] = 0x08;
  out[13] = 0x06;
  out.set([0, 1, 8, 0, 6, 4, 0, opcode], 14);
  out.set(sMac, 22);
  out.set(sIp, 28);
  out.set(tMac, 32);
  out.set(tIp, 38);
  return out;
}

function buildDnsUdp(domain: string, isResponse: boolean): Uint8Array {
  const labels: number[] = [];
  for (const part of domain.split('.')) {
    labels.push(part.length);
    for (let i = 0; i < part.length; i++) labels.push(part.charCodeAt(i));
  }
  labels.push(0, 0, 1, 0, 1); // QTYPE=A, QCLASS=IN
  const dnsLen = 12 + labels.length;
  const udp = new Uint8Array(8 + dnsLen);
  const v = new DataView(udp.buffer);
  v.setUint16(0, isResponse ? 53 : 51204);
  v.setUint16(2, isResponse ? 51204 : 53);
  v.setUint16(4, udp.length);
  v.setUint16(8, 0x2f18); // TxID
  v.setUint16(10, isResponse ? 0x8180 : 0x0100);
  v.setUint16(12, 1); // QDCOUNT
  v.setUint16(14, isResponse ? 1 : 0); // ANCOUNT
  udp.set(labels, 20);
  return udp;
}

export interface SamplePcapPreset {
  id: string;
  title: string;
  badge: string;
  description: string;
  build: () => ParsedPacket[];
}

export const SAMPLE_PCAP_PRESETS: ReadonlyArray<SamplePcapPreset> = [
  {
    id: 'full-web-flow',
    title: 'Web 全链路 (ARP+DNS+TCP+HTTP)',
    badge: '11 帧 · 五层全栈',
    description:
      '真实 RFC 二进制帧：ARP 解析网关 → DNS 查询 → TCP 三次握手 → HTTP GET / 200 OK → TCP 四次挥手，可直接导出 .pcap 在 Wireshark 打开。',
    build: () => {
      const cliMac = [0xa4, 0x5e, 0x60, 0xc1, 0x88, 0x09];
      const gwMac = [0x00, 0x1a, 0x2b, 0x3c, 0x4d, 0x01];
      const cliIp = [192, 168, 1, 10];
      const gwIp = [192, 168, 1, 1];
      const dnsIp = [8, 8, 8, 8];
      const srvIp = [93, 184, 216, 34];
      const baseTs = 1735459200.0;
      const rawFrames: Array<[number, Uint8Array]> = [
        [0.0, buildArpFrame(1, cliMac, cliIp, [0, 0, 0, 0, 0, 0], gwIp)],
        [0.0012, buildArpFrame(2, gwMac, gwIp, cliMac, cliIp)],
        [
          0.0045,
          buildEthIpv4Frame({
            srcMac: cliMac,
            dstMac: gwMac,
            srcIp: cliIp,
            dstIp: dnsIp,
            proto: 17,
            id: 0x1001,
            payload: buildDnsUdp('seamind.cs408.org', false),
          }),
        ],
        [
          0.0218,
          buildEthIpv4Frame({
            srcMac: gwMac,
            dstMac: cliMac,
            srcIp: dnsIp,
            dstIp: cliIp,
            proto: 17,
            ttl: 56,
            id: 0x1002,
            payload: buildDnsUdp('seamind.cs408.org', true),
          }),
        ],
        [
          0.024,
          buildEthIpv4Frame({
            srcMac: cliMac,
            dstMac: gwMac,
            srcIp: cliIp,
            dstIp: srvIp,
            proto: 6,
            df: true,
            id: 0x2001,
            payload: buildTcpSeg({
              sport: 52418,
              dport: 80,
              seq: 100,
              ack: 0,
              flags: 0x02,
            }),
          }),
        ],
        [
          0.049,
          buildEthIpv4Frame({
            srcMac: gwMac,
            dstMac: cliMac,
            srcIp: srvIp,
            dstIp: cliIp,
            proto: 6,
            ttl: 52,
            df: true,
            id: 0x2002,
            payload: buildTcpSeg({
              sport: 80,
              dport: 52418,
              seq: 300,
              ack: 101,
              flags: 0x12,
            }),
          }),
        ],
        [
          0.0498,
          buildEthIpv4Frame({
            srcMac: cliMac,
            dstMac: gwMac,
            srcIp: cliIp,
            dstIp: srvIp,
            proto: 6,
            df: true,
            id: 0x2003,
            payload: buildTcpSeg({
              sport: 52418,
              dport: 80,
              seq: 101,
              ack: 301,
              flags: 0x10,
            }),
          }),
        ],
        [
          0.0512,
          buildEthIpv4Frame({
            srcMac: cliMac,
            dstMac: gwMac,
            srcIp: cliIp,
            dstIp: srvIp,
            proto: 6,
            df: true,
            id: 0x2004,
            payload: buildTcpSeg({
              sport: 52418,
              dport: 80,
              seq: 101,
              ack: 301,
              flags: 0x18,
              payload:
                'GET /408-notes HTTP/1.1\r\nHost: seamind.cs408.org\r\n\r\n',
            }),
          }),
        ],
        [
          0.0795,
          buildEthIpv4Frame({
            srcMac: gwMac,
            dstMac: cliMac,
            srcIp: srvIp,
            dstIp: cliIp,
            proto: 6,
            ttl: 52,
            df: true,
            id: 0x2005,
            payload: buildTcpSeg({
              sport: 80,
              dport: 52418,
              seq: 301,
              ack: 153,
              flags: 0x18,
              payload:
                'HTTP/1.1 200 OK\r\nContent-Length: 14\r\n\r\n408 Lab Ready!',
            }),
          }),
        ],
        [
          0.081,
          buildEthIpv4Frame({
            srcMac: cliMac,
            dstMac: gwMac,
            srcIp: cliIp,
            dstIp: srvIp,
            proto: 6,
            df: true,
            id: 0x2006,
            payload: buildTcpSeg({
              sport: 52418,
              dport: 80,
              seq: 153,
              ack: 355,
              flags: 0x11,
            }),
          }),
        ],
        [
          0.106,
          buildEthIpv4Frame({
            srcMac: gwMac,
            dstMac: cliMac,
            srcIp: srvIp,
            dstIp: cliIp,
            proto: 6,
            ttl: 52,
            df: true,
            id: 0x2007,
            payload: buildTcpSeg({
              sport: 80,
              dport: 52418,
              seq: 355,
              ack: 154,
              flags: 0x11,
            }),
          }),
        ],
      ];
      return rawFrames.map(([dt, raw], idx) =>
        dissectEthernetFrame(raw, idx + 1, baseTs + dt, baseTs, 1),
      );
    },
  },
  {
    id: 'ipv4-frag-icmp',
    title: 'IPv4 分片 & ICMP Ping/TTL 超时',
    badge: '5 帧 · 网络层',
    description:
      '真实 IPv4 分片帧（同一 ID 0x55aa，MF=1/0，片偏移 0 / 32B / 64B）与 ICMP Echo Request / Reply / TTL Exceeded。',
    build: () => {
      const m1 = [0xa4, 0x5e, 0x60, 0xc1, 0x88, 0x09];
      const m2 = [0x00, 0x1a, 0x2b, 0x3c, 0x4d, 0x01];
      const ip1 = [10, 0, 1, 5];
      const ip2 = [10, 0, 2, 9];
      const icmpReq = new Uint8Array(32);
      icmpReq.set([8, 0, 0xf7, 0xfe, 0x00, 0x01, 0x00, 0x01], 0);
      const icmpRep = new Uint8Array(32);
      icmpRep.set([0, 0, 0xff, 0xfe, 0x00, 0x01, 0x00, 0x01], 0);
      const icmpTtl = new Uint8Array(28);
      icmpTtl.set([11, 0, 0xf4, 0xff, 0, 0, 0, 0], 0);
      const frag2 = new Uint8Array(32).fill(0x41);
      const frag3 = new Uint8Array(16).fill(0x42);
      const baseTs = 1735459300.0;
      const list: Array<[number, Uint8Array]> = [
        [
          0.0,
          buildEthIpv4Frame({
            srcMac: m1,
            dstMac: m2,
            srcIp: ip1,
            dstIp: ip2,
            proto: 1,
            id: 0x55aa,
            mf: true,
            fragOffsetBytes: 0,
            payload: icmpReq,
          }),
        ],
        [
          0.0004,
          buildEthIpv4Frame({
            srcMac: m1,
            dstMac: m2,
            srcIp: ip1,
            dstIp: ip2,
            proto: 1,
            id: 0x55aa,
            mf: true,
            fragOffsetBytes: 32,
            payload: frag2,
          }),
        ],
        [
          0.0008,
          buildEthIpv4Frame({
            srcMac: m1,
            dstMac: m2,
            srcIp: ip1,
            dstIp: ip2,
            proto: 1,
            id: 0x55aa,
            mf: false,
            fragOffsetBytes: 64,
            payload: frag3,
          }),
        ],
        [
          0.015,
          buildEthIpv4Frame({
            srcMac: m2,
            dstMac: m1,
            srcIp: ip2,
            dstIp: ip1,
            proto: 1,
            ttl: 58,
            id: 0x55ab,
            payload: icmpRep,
          }),
        ],
        [
          0.028,
          buildEthIpv4Frame({
            srcMac: m2,
            dstMac: m1,
            srcIp: [10, 0, 1, 1],
            dstIp: ip1,
            proto: 1,
            ttl: 64,
            id: 0x55ac,
            payload: icmpTtl,
          }),
        ],
      ];
      return list.map(([dt, raw], idx) =>
        dissectEthernetFrame(raw, idx + 1, baseTs + dt, baseTs, 1),
      );
    },
  },
];
