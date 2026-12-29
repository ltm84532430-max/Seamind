use std::fmt;

pub const ETH_HDR_LEN: usize = 14;
pub const ARP_LEN: usize = 28;
pub const IPV4_MIN_HDR_LEN: usize = 20;
pub const ICMP_HDR_LEN: usize = 8;
pub const UDP_HDR_LEN: usize = 8;
pub const TCP_MIN_HDR_LEN: usize = 20;

pub const ETHERTYPE_IPV4: u16 = 0x0800;
pub const ETHERTYPE_ARP: u16 = 0x0806;

pub const IP_PROTO_ICMP: u8 = 1;
pub const IP_PROTO_TCP: u8 = 6;
pub const IP_PROTO_UDP: u8 = 17;

pub const ARP_OP_REQUEST: u16 = 1;
pub const ARP_OP_REPLY: u16 = 2;

pub const ICMP_ECHO_REPLY: u8 = 0;
pub const ICMP_DEST_UNREACHABLE: u8 = 3;
pub const ICMP_ECHO_REQUEST: u8 = 8;
pub const ICMP_TIME_EXCEEDED: u8 = 11;

pub const TCP_FIN: u8 = 0x01;
pub const TCP_SYN: u8 = 0x02;
pub const TCP_RST: u8 = 0x04;
pub const TCP_PSH: u8 = 0x08;
pub const TCP_ACK: u8 = 0x10;
pub const TCP_URG: u8 = 0x20;

pub const BROADCAST_MAC: [u8; 6] = [0xff; 6];
pub const BROADCAST_IP: [u8; 4] = [255, 255, 255, 255];
pub const ZERO_IP: [u8; 4] = [0, 0, 0, 0];

pub fn parse_mac(s: &str) -> Option<[u8; 6]> {
    let parts: Vec<&str> = s.trim().split(':').collect();
    if parts.len() != 6 {
        return None;
    }
    let mut out = [0u8; 6];
    for (i, p) in parts.iter().enumerate() {
        out[i] = u8::from_str_radix(p, 16).ok()?;
    }
    Some(out)
}

pub fn format_mac(mac: [u8; 6]) -> String {
    format!(
        "{:02x}:{:02x}:{:02x}:{:02x}:{:02x}:{:02x}",
        mac[0], mac[1], mac[2], mac[3], mac[4], mac[5]
    )
}

pub fn parse_ipv4(s: &str) -> Option<[u8; 4]> {
    let parts: Vec<&str> = s.trim().split('.').collect();
    if parts.len() != 4 {
        return None;
    }
    let mut out = [0u8; 4];
    for (i, p) in parts.iter().enumerate() {
        out[i] = p.parse::<u8>().ok()?;
    }
    Some(out)
}

pub fn format_ipv4(ip: [u8; 4]) -> String {
    format!("{}.{}.{}.{}", ip[0], ip[1], ip[2], ip[3])
}

pub fn ipv4_to_u32(ip: [u8; 4]) -> u32 {
    u32::from_be_bytes(ip)
}

pub fn u32_to_ipv4(v: u32) -> [u8; 4] {
    v.to_be_bytes()
}

pub fn same_subnet(a: [u8; 4], b: [u8; 4], mask: [u8; 4]) -> bool {
    let m = ipv4_to_u32(mask);
    (ipv4_to_u32(a) & m) == (ipv4_to_u32(b) & m)
}

/// RFC 1071 16-bit one's-complement Internet Checksum.
pub fn internet_checksum(data: &[u8]) -> u16 {
    let mut sum: u32 = 0;
    let mut chunks = data.chunks_exact(2);
    for chunk in &mut chunks {
        sum += u16::from_be_bytes([chunk[0], chunk[1]]) as u32;
    }
    if let Some(&rem) = chunks.remainder().first() {
        sum += (rem as u32) << 8;
    }
    while (sum >> 16) != 0 {
        sum = (sum & 0xffff) + (sum >> 16);
    }
    !(sum as u16)
}

/// RFC 768 / RFC 793 IPv4 pseudo-header transport checksum (raw RFC 1071 result: 0 means valid on verify).
pub fn transport_checksum_raw(src_ip: [u8; 4], dst_ip: [u8; 4], proto: u8, segment: &[u8]) -> u16 {
    let mut pseudo = Vec::with_capacity(12 + segment.len());
    pseudo.extend_from_slice(&src_ip);
    pseudo.extend_from_slice(&dst_ip);
    pseudo.push(0);
    pseudo.push(proto);
    pseudo.extend_from_slice(&(segment.len() as u16).to_be_bytes());
    pseudo.extend_from_slice(segment);
    internet_checksum(&pseudo)
}

/// Computes RFC 768 / RFC 793 transport checksum for encoding (maps UDP 0 -> 0xffff per RFC 768).
pub fn transport_checksum(src_ip: [u8; 4], dst_ip: [u8; 4], proto: u8, segment: &[u8]) -> u16 {
    let c = transport_checksum_raw(src_ip, dst_ip, proto, segment);
    if proto == IP_PROTO_UDP && c == 0 {
        0xffff
    } else {
        c
    }
}

// =============================================================================
// Ethernet II (14 bytes)
// =============================================================================

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EthFrame {
    pub dst_mac: [u8; 6],
    pub src_mac: [u8; 6],
    pub ethertype: u16,
    pub payload: Vec<u8>,
}

impl EthFrame {
    pub fn encode(&self) -> Vec<u8> {
        let mut buf = Vec::with_capacity(ETH_HDR_LEN + self.payload.len());
        buf.extend_from_slice(&self.dst_mac);
        buf.extend_from_slice(&self.src_mac);
        buf.extend_from_slice(&self.ethertype.to_be_bytes());
        buf.extend_from_slice(&self.payload);
        buf
    }

    pub fn decode(raw: &[u8]) -> Option<Self> {
        if raw.len() < ETH_HDR_LEN {
            return None;
        }
        let mut dst_mac = [0u8; 6];
        let mut src_mac = [0u8; 6];
        dst_mac.copy_from_slice(&raw[0..6]);
        src_mac.copy_from_slice(&raw[6..12]);
        let ethertype = u16::from_be_bytes([raw[12], raw[13]]);
        Some(Self {
            dst_mac,
            src_mac,
            ethertype,
            payload: raw[ETH_HDR_LEN..].to_vec(),
        })
    }
}

// =============================================================================
// ARP (RFC 826, 28 bytes)
// =============================================================================

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ArpPacket {
    pub oper: u16,
    pub sha: [u8; 6],
    pub spa: [u8; 4],
    pub tha: [u8; 6],
    pub tpa: [u8; 4],
}

impl ArpPacket {
    pub fn encode(&self) -> Vec<u8> {
        let mut b = Vec::with_capacity(ARP_LEN);
        b.extend_from_slice(&1u16.to_be_bytes()); // HTYPE = Ethernet
        b.extend_from_slice(&ETHERTYPE_IPV4.to_be_bytes()); // PTYPE = IPv4
        b.push(6); // HLEN
        b.push(4); // PLEN
        b.extend_from_slice(&self.oper.to_be_bytes());
        b.extend_from_slice(&self.sha);
        b.extend_from_slice(&self.spa);
        b.extend_from_slice(&self.tha);
        b.extend_from_slice(&self.tpa);
        b
    }

    pub fn decode(raw: &[u8]) -> Option<Self> {
        if raw.len() < ARP_LEN {
            return None;
        }
        let htype = u16::from_be_bytes([raw[0], raw[1]]);
        let ptype = u16::from_be_bytes([raw[2], raw[3]]);
        if htype != 1 || ptype != ETHERTYPE_IPV4 || raw[4] != 6 || raw[5] != 4 {
            return None;
        }
        let oper = u16::from_be_bytes([raw[6], raw[7]]);
        let mut sha = [0u8; 6];
        let mut spa = [0u8; 4];
        let mut tha = [0u8; 6];
        let mut tpa = [0u8; 4];
        sha.copy_from_slice(&raw[8..14]);
        spa.copy_from_slice(&raw[14..18]);
        tha.copy_from_slice(&raw[18..24]);
        tpa.copy_from_slice(&raw[24..28]);
        Some(Self {
            oper,
            sha,
            spa,
            tha,
            tpa,
        })
    }
}

// =============================================================================
// IPv4 (RFC 791, 20 bytes + MTU Fragmentation)
// =============================================================================

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Ipv4Packet {
    pub id: u16,
    pub df: bool,
    pub mf: bool,
    /// Fragment offset in 8-byte blocks (0..8191)
    pub frag_offset: u16,
    pub ttl: u8,
    pub proto: u8,
    pub src_ip: [u8; 4],
    pub dst_ip: [u8; 4],
    pub payload: Vec<u8>,
}

impl Ipv4Packet {
    pub fn total_len(&self) -> usize {
        IPV4_MIN_HDR_LEN + self.payload.len()
    }

    pub fn encode(&self) -> Vec<u8> {
        let total = (IPV4_MIN_HDR_LEN + self.payload.len()) as u16;
        let mut flags_frag: u16 = self.frag_offset & 0x1fff;
        if self.df {
            flags_frag |= 0x4000;
        }
        if self.mf {
            flags_frag |= 0x2000;
        }
        let mut b = Vec::with_capacity(total as usize);
        b.push(0x45); // Version=4, IHL=5 (20 bytes)
        b.push(0x00); // DSCP/ECN
        b.extend_from_slice(&total.to_be_bytes());
        b.extend_from_slice(&self.id.to_be_bytes());
        b.extend_from_slice(&flags_frag.to_be_bytes());
        b.push(self.ttl);
        b.push(self.proto);
        b.extend_from_slice(&[0, 0]); // checksum placeholder
        b.extend_from_slice(&self.src_ip);
        b.extend_from_slice(&self.dst_ip);
        let csum = internet_checksum(&b[0..IPV4_MIN_HDR_LEN]);
        b[10..12].copy_from_slice(&csum.to_be_bytes());
        b.extend_from_slice(&self.payload);
        b
    }

    pub fn decode(raw: &[u8]) -> Option<Self> {
        if raw.len() < IPV4_MIN_HDR_LEN {
            return None;
        }
        let ver = raw[0] >> 4;
        let ihl = ((raw[0] & 0x0f) as usize) * 4;
        if ver != 4 || ihl < IPV4_MIN_HDR_LEN || raw.len() < ihl {
            return None;
        }
        if internet_checksum(&raw[0..ihl]) != 0 {
            return None;
        }
        let total_len = u16::from_be_bytes([raw[2], raw[3]]) as usize;
        if total_len < ihl || total_len > raw.len() {
            return None;
        }
        let id = u16::from_be_bytes([raw[4], raw[5]]);
        let flags_frag = u16::from_be_bytes([raw[6], raw[7]]);
        let df = (flags_frag & 0x4000) != 0;
        let mf = (flags_frag & 0x2000) != 0;
        let frag_offset = flags_frag & 0x1fff;
        let ttl = raw[8];
        let proto = raw[9];
        let mut src_ip = [0u8; 4];
        let mut dst_ip = [0u8; 4];
        src_ip.copy_from_slice(&raw[12..16]);
        dst_ip.copy_from_slice(&raw[16..20]);
        Some(Self {
            id,
            df,
            mf,
            frag_offset,
            ttl,
            proto,
            src_ip,
            dst_ip,
            payload: raw[ihl..total_len].to_vec(),
        })
    }
}

/// RFC 791 IPv4 Fragmentation: splits payload on 8-byte boundaries to fit `mtu`.
pub fn fragment_ipv4_packet(pkt: &Ipv4Packet, mtu: u16) -> Result<Vec<Ipv4Packet>, &'static str> {
    if pkt.total_len() <= mtu as usize {
        return Ok(vec![pkt.clone()]);
    }
    if pkt.df {
        return Err("DF bit set, fragmentation needed");
    }
    let max_payload = ((mtu as usize).saturating_sub(IPV4_MIN_HDR_LEN)) & !7usize;
    if max_payload < 8 {
        return Err("MTU too small for IPv4 fragmentation");
    }
    let mut frags = Vec::new();
    let base_offset_bytes = (pkt.frag_offset as usize) * 8;
    let mut pos = 0usize;
    while pos < pkt.payload.len() {
        let end = (pos + max_payload).min(pkt.payload.len());
        let more = end < pkt.payload.len() || pkt.mf;
        frags.push(Ipv4Packet {
            id: pkt.id,
            df: false,
            mf: more,
            frag_offset: ((base_offset_bytes + pos) / 8) as u16,
            ttl: pkt.ttl,
            proto: pkt.proto,
            src_ip: pkt.src_ip,
            dst_ip: pkt.dst_ip,
            payload: pkt.payload[pos..end].to_vec(),
        });
        pos = end;
    }
    Ok(frags)
}

// =============================================================================
// ICMPv4 (RFC 792)
// =============================================================================

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct IcmpPacket {
    pub icmp_type: u8,
    pub code: u8,
    pub id: u16,
    pub seq: u16,
    pub payload: Vec<u8>,
}

impl IcmpPacket {
    pub fn echo_request(id: u16, seq: u16, payload: Vec<u8>) -> Self {
        Self {
            icmp_type: ICMP_ECHO_REQUEST,
            code: 0,
            id,
            seq,
            payload,
        }
    }

    pub fn echo_reply(id: u16, seq: u16, payload: Vec<u8>) -> Self {
        Self {
            icmp_type: ICMP_ECHO_REPLY,
            code: 0,
            id,
            seq,
            payload,
        }
    }

    pub fn time_exceeded(orig_ip_bytes: &[u8]) -> Self {
        let keep = orig_ip_bytes.len().min(28);
        Self {
            icmp_type: ICMP_TIME_EXCEEDED,
            code: 0,
            id: 0,
            seq: 0,
            payload: orig_ip_bytes[..keep].to_vec(),
        }
    }

    pub fn dest_unreachable(code: u8, orig_ip_bytes: &[u8]) -> Self {
        let keep = orig_ip_bytes.len().min(28);
        Self {
            icmp_type: ICMP_DEST_UNREACHABLE,
            code,
            id: 0,
            seq: 0,
            payload: orig_ip_bytes[..keep].to_vec(),
        }
    }

    pub fn encode(&self) -> Vec<u8> {
        let mut b = Vec::with_capacity(ICMP_HDR_LEN + self.payload.len());
        b.push(self.icmp_type);
        b.push(self.code);
        b.extend_from_slice(&[0, 0]);
        b.extend_from_slice(&self.id.to_be_bytes());
        b.extend_from_slice(&self.seq.to_be_bytes());
        b.extend_from_slice(&self.payload);
        let csum = internet_checksum(&b);
        b[2..4].copy_from_slice(&csum.to_be_bytes());
        b
    }

    pub fn decode(raw: &[u8]) -> Option<Self> {
        if raw.len() < ICMP_HDR_LEN {
            return None;
        }
        if internet_checksum(raw) != 0 {
            return None;
        }
        Some(Self {
            icmp_type: raw[0],
            code: raw[1],
            id: u16::from_be_bytes([raw[4], raw[5]]),
            seq: u16::from_be_bytes([raw[6], raw[7]]),
            payload: raw[ICMP_HDR_LEN..].to_vec(),
        })
    }
}

// =============================================================================
// UDP (RFC 768)
// =============================================================================

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UdpPacket {
    pub src_port: u16,
    pub dst_port: u16,
    pub payload: Vec<u8>,
}

impl UdpPacket {
    pub fn encode(&self, src_ip: [u8; 4], dst_ip: [u8; 4]) -> Vec<u8> {
        let len = (UDP_HDR_LEN + self.payload.len()) as u16;
        let mut b = Vec::with_capacity(len as usize);
        b.extend_from_slice(&self.src_port.to_be_bytes());
        b.extend_from_slice(&self.dst_port.to_be_bytes());
        b.extend_from_slice(&len.to_be_bytes());
        b.extend_from_slice(&[0, 0]);
        b.extend_from_slice(&self.payload);
        let csum = transport_checksum(src_ip, dst_ip, IP_PROTO_UDP, &b);
        b[6..8].copy_from_slice(&csum.to_be_bytes());
        b
    }

    pub fn decode(raw: &[u8], src_ip: [u8; 4], dst_ip: [u8; 4]) -> Option<Self> {
        if raw.len() < UDP_HDR_LEN {
            return None;
        }
        let len = u16::from_be_bytes([raw[4], raw[5]]) as usize;
        if len < UDP_HDR_LEN || len > raw.len() {
            return None;
        }
        let raw_csum = u16::from_be_bytes([raw[6], raw[7]]);
        if raw_csum != 0 && transport_checksum_raw(src_ip, dst_ip, IP_PROTO_UDP, &raw[..len]) != 0 {
            return None;
        }
        Some(Self {
            src_port: u16::from_be_bytes([raw[0], raw[1]]),
            dst_port: u16::from_be_bytes([raw[2], raw[3]]),
            payload: raw[UDP_HDR_LEN..len].to_vec(),
        })
    }
}

// =============================================================================
// TCP (RFC 793, 20 bytes + optional MSS option)
// =============================================================================

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TcpSegment {
    pub src_port: u16,
    pub dst_port: u16,
    pub seq: u32,
    pub ack: u32,
    pub flags: u8,
    pub window: u16,
    pub mss: Option<u16>,
    pub payload: Vec<u8>,
}

impl TcpSegment {
    pub fn encode(&self, src_ip: [u8; 4], dst_ip: [u8; 4]) -> Vec<u8> {
        let opt_len = if self.mss.is_some() { 4 } else { 0 };
        let hdr_len = TCP_MIN_HDR_LEN + opt_len;
        let data_offset = ((hdr_len / 4) as u8) << 4;
        let mut b = Vec::with_capacity(hdr_len + self.payload.len());
        b.extend_from_slice(&self.src_port.to_be_bytes());
        b.extend_from_slice(&self.dst_port.to_be_bytes());
        b.extend_from_slice(&self.seq.to_be_bytes());
        b.extend_from_slice(&self.ack.to_be_bytes());
        b.push(data_offset);
        b.push(self.flags);
        b.extend_from_slice(&self.window.to_be_bytes());
        b.extend_from_slice(&[0, 0]); // checksum
        b.extend_from_slice(&[0, 0]); // urgent ptr
        if let Some(mss) = self.mss {
            b.push(2); // Kind = MSS
            b.push(4); // Length = 4
            b.extend_from_slice(&mss.to_be_bytes());
        }
        b.extend_from_slice(&self.payload);
        let csum = transport_checksum(src_ip, dst_ip, IP_PROTO_TCP, &b);
        b[16..18].copy_from_slice(&csum.to_be_bytes());
        b
    }

    pub fn decode(raw: &[u8], src_ip: [u8; 4], dst_ip: [u8; 4]) -> Option<Self> {
        if raw.len() < TCP_MIN_HDR_LEN {
            return None;
        }
        let hdr_len = ((raw[12] >> 4) as usize) * 4;
        if hdr_len < TCP_MIN_HDR_LEN || raw.len() < hdr_len {
            return None;
        }
        if transport_checksum(src_ip, dst_ip, IP_PROTO_TCP, raw) != 0 {
            return None;
        }
        let mut mss = None;
        let mut p = TCP_MIN_HDR_LEN;
        while p < hdr_len {
            match raw[p] {
                0 => break,
                1 => p += 1,
                2 if p + 4 <= hdr_len && raw[p + 1] == 4 => {
                    mss = Some(u16::from_be_bytes([raw[p + 2], raw[p + 3]]));
                    p += 4;
                }
                _ => {
                    if p + 1 >= hdr_len {
                        break;
                    }
                    let l = raw[p + 1] as usize;
                    if l < 2 {
                        break;
                    }
                    p += l;
                }
            }
        }
        Some(Self {
            src_port: u16::from_be_bytes([raw[0], raw[1]]),
            dst_port: u16::from_be_bytes([raw[2], raw[3]]),
            seq: u32::from_be_bytes([raw[4], raw[5], raw[6], raw[7]]),
            ack: u32::from_be_bytes([raw[8], raw[9], raw[10], raw[11]]),
            flags: raw[13],
            window: u16::from_be_bytes([raw[14], raw[15]]),
            mss,
            payload: raw[hdr_len..].to_vec(),
        })
    }

    pub fn flags_string(&self) -> String {
        let mut parts = Vec::new();
        if (self.flags & TCP_SYN) != 0 {
            parts.push("SYN");
        }
        if (self.flags & TCP_ACK) != 0 {
            parts.push("ACK");
        }
        if (self.flags & TCP_PSH) != 0 {
            parts.push("PSH");
        }
        if (self.flags & TCP_FIN) != 0 {
            parts.push("FIN");
        }
        if (self.flags & TCP_RST) != 0 {
            parts.push("RST");
        }
        parts.join(",")
    }
}

// =============================================================================
// DNS (RFC 1035) — 100% compatible with pcap-dissector.ts & Wireshark
// =============================================================================

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DnsMessage {
    pub id: u16,
    pub is_response: bool,
    pub rcode: u8,
    pub qname: String,
    pub answer_ip: Option<[u8; 4]>,
}

impl DnsMessage {
    pub fn encode(&self) -> Vec<u8> {
        let mut b = Vec::with_capacity(64);
        b.extend_from_slice(&self.id.to_be_bytes());
        let flags: u16 = if self.is_response {
            0x8180 | (self.rcode as u16 & 0x0f)
        } else {
            0x0100 // standard query, recursion desired
        };
        b.extend_from_slice(&flags.to_be_bytes());
        b.extend_from_slice(&1u16.to_be_bytes()); // QDCOUNT = 1
        let ancount: u16 = if self.is_response && self.answer_ip.is_some() {
            1
        } else {
            0
        };
        b.extend_from_slice(&ancount.to_be_bytes());
        b.extend_from_slice(&0u16.to_be_bytes()); // NSCOUNT
        b.extend_from_slice(&0u16.to_be_bytes()); // ARCOUNT

        for label in self.qname.trim_matches('.').split('.') {
            if label.is_empty() {
                continue;
            }
            let bytes = label.as_bytes();
            let len = bytes.len().min(63);
            b.push(len as u8);
            b.extend_from_slice(&bytes[..len]);
        }
        b.push(0);
        b.extend_from_slice(&1u16.to_be_bytes()); // QTYPE = A
        b.extend_from_slice(&1u16.to_be_bytes()); // QCLASS = IN

        if let (true, Some(ip)) = (self.is_response, self.answer_ip) {
            b.extend_from_slice(&[0xc0, 0x0c]); // Name pointer -> offset 12
            b.extend_from_slice(&1u16.to_be_bytes()); // TYPE A
            b.extend_from_slice(&1u16.to_be_bytes()); // CLASS IN
            b.extend_from_slice(&300u32.to_be_bytes()); // TTL = 300s
            b.extend_from_slice(&4u16.to_be_bytes()); // RDLENGTH = 4
            b.extend_from_slice(&ip);
        }
        b
    }

    pub fn decode(raw: &[u8]) -> Option<Self> {
        if raw.len() < 12 {
            return None;
        }
        let id = u16::from_be_bytes([raw[0], raw[1]]);
        let flags = u16::from_be_bytes([raw[2], raw[3]]);
        let is_response = (flags & 0x8000) != 0;
        let rcode = (flags & 0x000f) as u8;
        let ancount = u16::from_be_bytes([raw[6], raw[7]]);

        let mut p = 12usize;
        let mut labels = Vec::new();
        while p < raw.len() {
            let l = raw[p] as usize;
            p += 1;
            if l == 0 {
                break;
            }
            if p + l > raw.len() {
                return None;
            }
            labels.push(String::from_utf8_lossy(&raw[p..p + l]).to_string());
            p += l;
        }
        // Skip QTYPE + QCLASS
        if p + 4 > raw.len() {
            return None;
        }
        p += 4;

        let mut answer_ip = None;
        if is_response && ancount > 0 && p + 12 <= raw.len() {
            // Skip compressed pointer (2 bytes) or labels
            if (raw[p] & 0xc0) == 0xc0 {
                p += 2;
            } else {
                while p < raw.len() && raw[p] != 0 {
                    p += 1 + raw[p] as usize;
                }
                p += 1;
            }
            if p + 10 <= raw.len() {
                let rdlen = u16::from_be_bytes([raw[p + 8], raw[p + 9]]) as usize;
                p += 10;
                if rdlen == 4 && p + 4 <= raw.len() {
                    answer_ip = Some([raw[p], raw[p + 1], raw[p + 2], raw[p + 3]]);
                }
            }
        }
        Some(Self {
            id,
            is_response,
            rcode,
            qname: labels.join("."),
            answer_ip,
        })
    }
}

// =============================================================================
// DHCP (RFC 2131, UDP 68 <-> 67)
// =============================================================================

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DhcpMsgType {
    Discover = 1,
    Offer = 2,
    Request = 3,
    Ack = 5,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DhcpMessage {
    pub msg_type: DhcpMsgType,
    pub xid: u32,
    pub client_mac: [u8; 6],
    pub yiaddr: [u8; 4],
    pub siaddr: [u8; 4],
    pub subnet_mask: [u8; 4],
    pub gateway: [u8; 4],
    pub dns_server: [u8; 4],
}

impl DhcpMessage {
    pub fn encode(&self) -> Vec<u8> {
        let mut b = vec![0u8; 240];
        b[0] = match self.msg_type {
            DhcpMsgType::Discover | DhcpMsgType::Request => 1, // BOOTREQUEST
            DhcpMsgType::Offer | DhcpMsgType::Ack => 2,        // BOOTREPLY
        };
        b[1] = 1; // Ethernet
        b[2] = 6; // HLEN
        b[4..8].copy_from_slice(&self.xid.to_be_bytes());
        b[16..20].copy_from_slice(&self.yiaddr);
        b[20..24].copy_from_slice(&self.siaddr);
        b[28..34].copy_from_slice(&self.client_mac);
        // Magic cookie 99.130.83.99
        b[236..240].copy_from_slice(&[99, 130, 83, 99]);
        // Option 53: DHCP Message Type
        b.extend_from_slice(&[53, 1, self.msg_type as u8]);
        // Option 1: Subnet Mask
        if self.subnet_mask != ZERO_IP {
            b.extend_from_slice(&[1, 4]);
            b.extend_from_slice(&self.subnet_mask);
        }
        // Option 3: Router / Gateway
        if self.gateway != ZERO_IP {
            b.extend_from_slice(&[3, 4]);
            b.extend_from_slice(&self.gateway);
        }
        // Option 6: DNS Server
        if self.dns_server != ZERO_IP {
            b.extend_from_slice(&[6, 4]);
            b.extend_from_slice(&self.dns_server);
        }
        // Option 54: Server Identifier
        if self.siaddr != ZERO_IP {
            b.extend_from_slice(&[54, 4]);
            b.extend_from_slice(&self.siaddr);
        }
        b.push(255); // End option
        b
    }

    pub fn decode(raw: &[u8]) -> Option<Self> {
        if raw.len() < 244 || raw[236..240] != [99, 130, 83, 99] {
            return None;
        }
        let xid = u32::from_be_bytes([raw[4], raw[5], raw[6], raw[7]]);
        let mut yiaddr = [0u8; 4];
        let mut siaddr = [0u8; 4];
        let mut client_mac = [0u8; 6];
        yiaddr.copy_from_slice(&raw[16..20]);
        siaddr.copy_from_slice(&raw[20..24]);
        client_mac.copy_from_slice(&raw[28..34]);

        let mut msg_type = None;
        let mut subnet_mask = ZERO_IP;
        let mut gateway = ZERO_IP;
        let mut dns_server = ZERO_IP;

        let mut p = 240usize;
        while p < raw.len() {
            let opt = raw[p];
            if opt == 255 {
                break;
            }
            if opt == 0 {
                p += 1;
                continue;
            }
            if p + 1 >= raw.len() {
                break;
            }
            let len = raw[p + 1] as usize;
            p += 2;
            if p + len > raw.len() {
                break;
            }
            match opt {
                53 if len == 1 => {
                    msg_type = match raw[p] {
                        1 => Some(DhcpMsgType::Discover),
                        2 => Some(DhcpMsgType::Offer),
                        3 => Some(DhcpMsgType::Request),
                        5 => Some(DhcpMsgType::Ack),
                        _ => None,
                    };
                }
                1 if len == 4 => subnet_mask.copy_from_slice(&raw[p..p + 4]),
                3 if len == 4 => gateway.copy_from_slice(&raw[p..p + 4]),
                6 if len >= 4 => dns_server.copy_from_slice(&raw[p..p + 4]),
                54 if len == 4 => siaddr.copy_from_slice(&raw[p..p + 4]),
                _ => {}
            }
            p += len;
        }

        Some(Self {
            msg_type: msg_type?,
            xid,
            client_mac,
            yiaddr,
            siaddr,
            subnet_mask,
            gateway,
            dns_server,
        })
    }
}

// =============================================================================
// Standard libpcap (.pcap) Binary Encoder (LINKTYPE_ETHERNET = 1)
// =============================================================================

/// Encodes `(timestamp_us, raw_ethernet_frame)` pairs into a standard Wireshark-compatible `.pcap` file.
pub fn encode_libpcap(frames: &[(u64, &[u8])]) -> Vec<u8> {
    let total_payload: usize = frames.iter().map(|(_, b)| 16 + b.len()).sum();
    let mut out = Vec::with_capacity(24 + total_payload);
    // Global header (little-endian magic 0xa1b2c3d4)
    out.extend_from_slice(&0xa1b2c3d4u32.to_le_bytes());
    out.extend_from_slice(&2u16.to_le_bytes()); // major version
    out.extend_from_slice(&4u16.to_le_bytes()); // minor version
    out.extend_from_slice(&0i32.to_le_bytes()); // thiszone
    out.extend_from_slice(&0u32.to_le_bytes()); // sigfigs
    out.extend_from_slice(&65535u32.to_le_bytes()); // snaplen
    out.extend_from_slice(&1u32.to_le_bytes()); // LINKTYPE_ETHERNET

    let base_sec: u32 = 1_760_000_000;
    for &(ts_us, raw) in frames {
        let ts_sec = base_sec + (ts_us / 1_000_000) as u32;
        let ts_usec = (ts_us % 1_000_000) as u32;
        let len = raw.len() as u32;
        out.extend_from_slice(&ts_sec.to_le_bytes());
        out.extend_from_slice(&ts_usec.to_le_bytes());
        out.extend_from_slice(&len.to_le_bytes());
        out.extend_from_slice(&len.to_le_bytes());
        out.extend_from_slice(raw);
    }
    out
}

// =============================================================================
// Human-Readable Frame Summary (for Hop Inspection & Timeline UI)
// =============================================================================

#[derive(Debug, Clone)]
pub struct FrameSummary {
    pub protocol: String,
    pub src_mac: String,
    pub dst_mac: String,
    pub src_ip: Option<String>,
    pub dst_ip: Option<String>,
    pub ttl: Option<u8>,
    pub src_port: Option<u16>,
    pub dst_port: Option<u16>,
    pub info: String,
}

impl fmt::Display for FrameSummary {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "[{}] {}", self.protocol, self.info)
    }
}

pub fn summarize_eth_frame(raw: &[u8]) -> FrameSummary {
    let Some(eth) = EthFrame::decode(raw) else {
        return FrameSummary {
            protocol: "ETH".into(),
            src_mac: "?".into(),
            dst_mac: "?".into(),
            src_ip: None,
            dst_ip: None,
            ttl: None,
            src_port: None,
            dst_port: None,
            info: format!("Truncated frame ({}B)", raw.len()),
        };
    };
    let src_mac = format_mac(eth.src_mac);
    let dst_mac = format_mac(eth.dst_mac);

    if eth.ethertype == ETHERTYPE_ARP {
        if let Some(arp) = ArpPacket::decode(&eth.payload) {
            let info = if arp.oper == ARP_OP_REQUEST {
                format!("Who has {}? Tell {}", format_ipv4(arp.tpa), format_ipv4(arp.spa))
            } else {
                format!("{} is at {}", format_ipv4(arp.spa), format_mac(arp.sha))
            };
            return FrameSummary {
                protocol: "ARP".into(),
                src_mac,
                dst_mac,
                src_ip: Some(format_ipv4(arp.spa)),
                dst_ip: Some(format_ipv4(arp.tpa)),
                ttl: None,
                src_port: None,
                dst_port: None,
                info,
            };
        }
    }

    if eth.ethertype == ETHERTYPE_IPV4 {
        if let Some(ip) = Ipv4Packet::decode(&eth.payload) {
            let sip = format_ipv4(ip.src_ip);
            let dip = format_ipv4(ip.dst_ip);
            if ip.frag_offset > 0 || ip.mf {
                return FrameSummary {
                    protocol: "IPv4".into(),
                    src_mac,
                    dst_mac,
                    src_ip: Some(sip),
                    dst_ip: Some(dip),
                    ttl: Some(ip.ttl),
                    src_port: None,
                    dst_port: None,
                    info: format!(
                        "Fragment id=0x{:04x} off={} MF={} len={}",
                        ip.id,
                        ip.frag_offset * 8,
                        if ip.mf { 1 } else { 0 },
                        ip.payload.len()
                    ),
                };
            }
            match ip.proto {
                IP_PROTO_ICMP => {
                    if let Some(icmp) = IcmpPacket::decode(&ip.payload) {
                        let info = match icmp.icmp_type {
                            ICMP_ECHO_REQUEST => {
                                format!("Echo Request id={} seq={} ({}B)", icmp.id, icmp.seq, icmp.payload.len())
                            }
                            ICMP_ECHO_REPLY => {
                                format!("Echo Reply id={} seq={} ttl={}", icmp.id, icmp.seq, ip.ttl)
                            }
                            ICMP_TIME_EXCEEDED => "Time-to-live Exceeded (Type 11)".into(),
                            ICMP_DEST_UNREACHABLE => format!("Destination Unreachable (Code {})", icmp.code),
                            t => format!("ICMP Type {t} Code {}", icmp.code),
                        };
                        return FrameSummary {
                            protocol: "ICMP".into(),
                            src_mac,
                            dst_mac,
                            src_ip: Some(sip),
                            dst_ip: Some(dip),
                            ttl: Some(ip.ttl),
                            src_port: None,
                            dst_port: None,
                            info,
                        };
                    }
                }
                IP_PROTO_UDP => {
                    if let Some(udp) = UdpPacket::decode(&ip.payload, ip.src_ip, ip.dst_ip) {
                        if udp.src_port == 53 || udp.dst_port == 53 {
                            if let Some(dns) = DnsMessage::decode(&udp.payload) {
                                let info = if dns.is_response {
                                    match dns.answer_ip {
                                        Some(ans) => format!("Response A {} -> {}", dns.qname, format_ipv4(ans)),
                                        None => format!("Response NXDOMAIN {}", dns.qname),
                                    }
                                } else {
                                    format!("Standard query A {}", dns.qname)
                                };
                                return FrameSummary {
                                    protocol: "DNS".into(),
                                    src_mac,
                                    dst_mac,
                                    src_ip: Some(sip),
                                    dst_ip: Some(dip),
                                    ttl: Some(ip.ttl),
                                    src_port: Some(udp.src_port),
                                    dst_port: Some(udp.dst_port),
                                    info,
                                };
                            }
                        }
                        if udp.src_port == 67 || udp.dst_port == 67 || udp.src_port == 68 || udp.dst_port == 68 {
                            if let Some(dhcp) = DhcpMessage::decode(&udp.payload) {
                                let kind = match dhcp.msg_type {
                                    DhcpMsgType::Discover => "DISCOVER",
                                    DhcpMsgType::Offer => "OFFER",
                                    DhcpMsgType::Request => "REQUEST",
                                    DhcpMsgType::Ack => "ACK",
                                };
                                return FrameSummary {
                                    protocol: "DHCP".into(),
                                    src_mac,
                                    dst_mac,
                                    src_ip: Some(sip),
                                    dst_ip: Some(dip),
                                    ttl: Some(ip.ttl),
                                    src_port: Some(udp.src_port),
                                    dst_port: Some(udp.dst_port),
                                    info: format!("DHCP {kind} yiaddr={}", format_ipv4(dhcp.yiaddr)),
                                };
                            }
                        }
                        return FrameSummary {
                            protocol: "UDP".into(),
                            src_mac,
                            dst_mac,
                            src_ip: Some(sip),
                            dst_ip: Some(dip),
                            ttl: Some(ip.ttl),
                            src_port: Some(udp.src_port),
                            dst_port: Some(udp.dst_port),
                            info: format!("{} -> {} len={}", udp.src_port, udp.dst_port, udp.payload.len()),
                        };
                    }
                }
                IP_PROTO_TCP => {
                    if let Some(tcp) = TcpSegment::decode(&ip.payload, ip.src_ip, ip.dst_ip) {
                        let is_http = !tcp.payload.is_empty()
                            && (tcp.payload.starts_with(b"GET ")
                                || tcp.payload.starts_with(b"POST ")
                                || tcp.payload.starts_with(b"HTTP/1."));
                        let proto = if is_http { "HTTP" } else { "TCP" };
                        let info = if is_http {
                            let first_line = String::from_utf8_lossy(&tcp.payload)
                                .lines()
                                .next()
                                .unwrap_or("HTTP")
                                .to_string();
                            format!("{first_line} ({}->{})", tcp.src_port, tcp.dst_port)
                        } else {
                            format!(
                                "{} -> {} [{}] seq={} ack={} win={} len={}",
                                tcp.src_port,
                                tcp.dst_port,
                                tcp.flags_string(),
                                tcp.seq,
                                tcp.ack,
                                tcp.window,
                                tcp.payload.len()
                            )
                        };
                        return FrameSummary {
                            protocol: proto.into(),
                            src_mac,
                            dst_mac,
                            src_ip: Some(sip),
                            dst_ip: Some(dip),
                            ttl: Some(ip.ttl),
                            src_port: Some(tcp.src_port),
                            dst_port: Some(tcp.dst_port),
                            info,
                        };
                    }
                }
                _ => {}
            }
            return FrameSummary {
                protocol: "IPv4".into(),
                src_mac,
                dst_mac,
                src_ip: Some(sip),
                dst_ip: Some(dip),
                ttl: Some(ip.ttl),
                src_port: None,
                dst_port: None,
                info: format!("IPv4 proto={} len={}", ip.proto, ip.payload.len()),
            };
        }
    }

    FrameSummary {
        protocol: "ETH".into(),
        src_mac,
        dst_mac,
        src_ip: None,
        dst_ip: None,
        ttl: None,
        src_port: None,
        dst_port: None,
        info: format!("EtherType 0x{:04x} ({}B)", eth.ethertype, raw.len()),
    }
}
