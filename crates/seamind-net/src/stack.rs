use std::collections::{BTreeMap, HashMap};

use crate::topology::{ArpEntryView, TcpSocketView};
use crate::wire::{format_ipv4, format_mac, Ipv4Packet, TcpSegment};

/// RFC 793 full 11-state TCP state machine.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TcpState {
    Closed,
    Listen,
    SynSent,
    SynReceived,
    Established,
    FinWait1,
    FinWait2,
    CloseWait,
    Closing,
    LastAck,
    TimeWait,
}

impl TcpState {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Closed => "CLOSED",
            Self::Listen => "LISTEN",
            Self::SynSent => "SYN_SENT",
            Self::SynReceived => "SYN_RECEIVED",
            Self::Established => "ESTABLISHED",
            Self::FinWait1 => "FIN_WAIT_1",
            Self::FinWait2 => "FIN_WAIT_2",
            Self::CloseWait => "CLOSE_WAIT",
            Self::Closing => "CLOSING",
            Self::LastAck => "LAST_ACK",
            Self::TimeWait => "TIME_WAIT",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TcpAppRole {
    HttpClient {
        host: String,
        path: String,
        request_sent: bool,
    },
    EchoClient {
        message: String,
        request_sent: bool,
    },
    HttpServer,
    EchoServer,
}

#[derive(Debug, Clone)]
pub struct UnackedSeg {
    pub seq: u32,
    pub end_seq: u32,
    pub seg: TcpSegment,
    pub rto_us: u64,
    pub retries: u8,
}

#[derive(Debug, Clone)]
pub struct TcpSocket {
    pub id: u64,
    pub local_ip: [u8; 4],
    pub local_port: u16,
    pub remote_ip: [u8; 4],
    pub remote_port: u16,
    pub state: TcpState,
    pub iss: u32,
    pub irs: u32,
    pub snd_una: u32,
    pub snd_nxt: u32,
    pub snd_wnd: u32,
    pub rcv_nxt: u32,
    pub rcv_wnd: u32,
    /// TCP Reno congestion window (bytes)
    pub cwnd: u32,
    pub ssthresh: u32,
    pub retransmits: u32,
    pub unacked: Vec<UnackedSeg>,
    pub rx_buf: Vec<u8>,
    pub role: TcpAppRole,
    pub app_done: bool,
}

impl TcpSocket {
    pub fn to_view(&self) -> TcpSocketView {
        TcpSocketView {
            local_ip: format_ipv4(self.local_ip),
            local_port: self.local_port,
            remote_ip: format_ipv4(self.remote_ip),
            remote_port: self.remote_port,
            state: self.state.as_str().to_string(),
            snd_una: self.snd_una,
            snd_nxt: self.snd_nxt,
            rcv_nxt: self.rcv_nxt,
            cwnd: self.cwnd,
            ssthresh: self.ssthresh,
            retransmits: self.retransmits,
        }
    }
}

#[derive(Debug, Clone)]
pub struct ArpEntry {
    pub mac: [u8; 6],
    pub updated_at_us: u64,
}

#[derive(Debug, Clone)]
pub struct PendingIpPacket {
    pub out_nic_id: String,
    pub pkt: Ipv4Packet,
    pub queued_at_us: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct ReassemblyKey {
    pub src_ip: [u8; 4],
    pub dst_ip: [u8; 4],
    pub id: u16,
    pub proto: u8,
}

#[derive(Debug, Clone, Default)]
pub struct ReassemblyBuf {
    /// Byte offset -> fragment payload bytes
    pub chunks: BTreeMap<usize, Vec<u8>>,
    pub total_len: Option<usize>,
    pub ttl: u8,
}

impl ReassemblyBuf {
    /// Inserts one IPv4 fragment and returns the reassembled complete payload once all bytes `[0..total_len]` arrive.
    pub fn insert_fragment(&mut self, pkt: &Ipv4Packet) -> Option<Vec<u8>> {
        let offset = (pkt.frag_offset as usize) * 8;
        self.ttl = pkt.ttl;
        if !pkt.mf {
            self.total_len = Some(offset + pkt.payload.len());
        }
        self.chunks.insert(offset, pkt.payload.clone());

        let expected = self.total_len?;
        let mut cursor = 0usize;
        let mut assembled = Vec::with_capacity(expected);
        for (&off, data) in &self.chunks {
            if off > cursor {
                return None; // gap still missing
            }
            let skip = cursor - off;
            if skip < data.len() {
                assembled.extend_from_slice(&data[skip..]);
                cursor = off + data.len();
            }
        }
        if assembled.len() >= expected {
            assembled.truncate(expected);
            Some(assembled)
        } else {
            None
        }
    }
}

#[derive(Debug, Clone)]
pub struct HostStackState {
    pub arp_cache: HashMap<[u8; 4], ArpEntry>,
    pub arp_pending: HashMap<[u8; 4], Vec<PendingIpPacket>>,
    pub reassembly: HashMap<ReassemblyKey, ReassemblyBuf>,
    pub tcp_sockets: Vec<TcpSocket>,
    pub dhcp_leases: HashMap<[u8; 6], [u8; 4]>,
    pub next_ephemeral_port: u16,
    pub next_ip_id: u16,
    pub next_sock_id: u64,
    pub logs: Vec<String>,
}

impl Default for HostStackState {
    fn default() -> Self {
        Self {
            arp_cache: HashMap::new(),
            arp_pending: HashMap::new(),
            reassembly: HashMap::new(),
            tcp_sockets: Vec::new(),
            dhcp_leases: HashMap::new(),
            next_ephemeral_port: 49152,
            next_ip_id: 1000,
            next_sock_id: 1,
            logs: Vec::new(),
        }
    }
}

impl HostStackState {
    pub fn alloc_ip_id(&mut self) -> u16 {
        let id = self.next_ip_id;
        self.next_ip_id = self.next_ip_id.wrapping_add(1).max(1);
        id
    }

    pub fn alloc_port(&mut self) -> u16 {
        let p = self.next_ephemeral_port;
        self.next_ephemeral_port = if p >= 65000 { 49152 } else { p + 1 };
        p
    }

    pub fn alloc_sock_id(&mut self) -> u64 {
        let id = self.next_sock_id;
        self.next_sock_id += 1;
        id
    }

    pub fn insert_arp(&mut self, ip: [u8; 4], mac: [u8; 6], now_us: u64) -> Vec<PendingIpPacket> {
        self.arp_cache.insert(
            ip,
            ArpEntry {
                mac,
                updated_at_us: now_us,
            },
        );
        self.arp_pending.remove(&ip).unwrap_or_default()
    }

    pub fn arp_views(&self) -> Vec<ArpEntryView> {
        let mut v: Vec<ArpEntryView> = self
            .arp_cache
            .iter()
            .map(|(&ip, e)| ArpEntryView {
                ip: format_ipv4(ip),
                mac: format_mac(e.mac),
                updated_at_ms: e.updated_at_us / 1000,
            })
            .collect();
        v.sort_by(|a, b| a.ip.cmp(&b.ip));
        v
    }

    pub fn push_log(&mut self, msg: String) {
        if self.logs.len() >= 100 {
            self.logs.remove(0);
        }
        self.logs.push(msg);
    }
}
