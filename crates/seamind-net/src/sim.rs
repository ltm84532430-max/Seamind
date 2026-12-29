use std::cmp::Reverse;
use std::collections::{BinaryHeap, HashMap};

use crate::router::{lookup_route, process_router_forwarding, NatState, RouterOutcome};
use crate::stack::{
    HostStackState, PendingIpPacket, ReassemblyKey, TcpAppRole, TcpSocket, TcpState, UnackedSeg,
};
use crate::switch::SwitchState;
use crate::topology::{
    CommandRunResult, DeviceKind, FrameStatus, FrameTraceEvent, LinkPatch, NetLink, NetNode,
    NetSessionSnapshot, NetTopology, NodeInspectSnapshot,
};
use crate::wire::{
    encode_libpcap, format_ipv4, fragment_ipv4_packet, ipv4_to_u32, parse_ipv4,
    parse_mac, summarize_eth_frame, u32_to_ipv4, ArpPacket, DhcpMessage, DhcpMsgType, DnsMessage,
    EthFrame, IcmpPacket, Ipv4Packet, TcpSegment, UdpPacket, ARP_OP_REPLY, ARP_OP_REQUEST,
    BROADCAST_IP, BROADCAST_MAC, ETHERTYPE_ARP, ETHERTYPE_IPV4, ICMP_DEST_UNREACHABLE,
    ICMP_ECHO_REPLY, ICMP_ECHO_REQUEST, ICMP_TIME_EXCEEDED, IP_PROTO_ICMP, IP_PROTO_TCP,
    IP_PROTO_UDP, TCP_ACK, TCP_FIN, TCP_PSH, TCP_RST, TCP_SYN, ZERO_IP,
};

const MAX_TRACES: usize = 1200;
const INITIAL_TCP_RTO_US: u64 = 150_000;
const MAX_TCP_RTO_US: u64 = 1_600_000;

#[derive(Debug, Clone, PartialEq, Eq)]
enum SimEventKind {
    FrameArrive {
        link_id: String,
        to_node_id: String,
        to_nic_id: String,
        raw_frame: Vec<u8>,
    },
    TcpRtoTimeout {
        node_id: String,
        sock_id: u64,
        seq: u32,
    },
}

#[derive(Debug, Clone, Eq, PartialEq)]
struct SimEvent {
    time_us: u64,
    serial: u64,
    kind: SimEventKind,
}

impl Ord for SimEvent {
    fn cmp(&self, other: &Self) -> std::cmp::Ordering {
        self.time_us
            .cmp(&other.time_us)
            .then_with(|| self.serial.cmp(&other.serial))
    }
}

impl PartialOrd for SimEvent {
    fn partial_cmp(&self, other: &Self) -> Option<std::cmp::Ordering> {
        Some(self.cmp(other))
    }
}

#[derive(Debug, Clone, Default)]
struct ActiveCliTracker {
    ping_replies: Vec<(u16, [u8; 4], u8, u64, usize)>, // (seq, from_ip, ttl, rtt_us, bytes)
    ping_sent_at: HashMap<u16, u64>,
    trace_reply: Option<(bool, [u8; 4], u64)>, // (reached_dst, responder_ip, rtt_us)
    trace_sent_at: u64,
    dns_answer: Option<(u16, Option<[u8; 4]>)>,
    dhcp_done: Option<([u8; 4], [u8; 4], [u8; 4], [u8; 4])>, // (ip, mask, gw, dns)
    tcp_client_sock_id: Option<u64>,
    tcp_client_response: Vec<u8>,
    tcp_client_refused: bool,
}

/// Deterministic Discrete-Event Mini-Internet Simulator with real RFC wire-format packets.
#[derive(Debug, Clone)]
pub struct NetSession {
    pub topology: NetTopology,
    pub sim_time_us: u64,
    events: BinaryHeap<Reverse<SimEvent>>,
    event_serial: u64,
    trace_serial: u64,
    pub switches: HashMap<String, SwitchState>,
    pub stacks: HashMap<String, HostStackState>,
    pub nats: HashMap<String, NatState>,
    pub traces: Vec<FrameTraceEvent>,
    rng_state: u64,
    tracker: ActiveCliTracker,
}

impl NetSession {
    pub fn new(topology: NetTopology) -> Self {
        let mut sess = Self {
            topology,
            sim_time_us: 0,
            events: BinaryHeap::new(),
            event_serial: 0,
            trace_serial: 0,
            switches: HashMap::new(),
            stacks: HashMap::new(),
            nats: HashMap::new(),
            traces: Vec::new(),
            rng_state: 0x9e37_79b9_7f4a_7c15,
            tracker: ActiveCliTracker::default(),
        };
        sess.ensure_node_states();
        sess
    }

    pub fn sync_topology(&mut self, next: NetTopology) {
        self.topology = next;
        self.ensure_node_states();
    }

    pub fn update_link(&mut self, link_id: &str, patch: LinkPatch) -> Result<(), String> {
        let link = self
            .topology
            .links
            .iter_mut()
            .find(|l| l.id == link_id)
            .ok_or_else(|| format!("未找到链路: {link_id}"))?;
        if let Some(ms) = patch.latency_ms {
            link.latency_ms = ms.clamp(1, 5000);
        }
        if let Some(bw) = patch.bandwidth_mbps {
            link.bandwidth_mbps = bw.clamp(1, 10_000);
        }
        if let Some(loss) = patch.loss_rate {
            link.loss_rate = loss.clamp(0.0, 1.0);
        }
        if let Some(mtu) = patch.mtu {
            link.mtu = mtu.clamp(128, 9000);
        }
        if let Some(up) = patch.up {
            link.up = up;
        }
        Ok(())
    }

    fn ensure_node_states(&mut self) {
        for n in &self.topology.nodes {
            match n.kind {
                DeviceKind::Switch => {
                    self.switches.entry(n.id.clone()).or_default();
                }
                DeviceKind::NatGateway => {
                    self.stacks.entry(n.id.clone()).or_default();
                    self.nats.entry(n.id.clone()).or_default();
                }
                _ => {
                    self.stacks.entry(n.id.clone()).or_default();
                }
            }
        }
    }

    fn next_rand_f32(&mut self) -> f32 {
        let mut x = self.rng_state;
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        self.rng_state = x;
        ((x & 0x00ff_ffff) as f32) / (0x0100_0000 as f32)
    }

    fn schedule(&mut self, time_us: u64, kind: SimEventKind) {
        self.event_serial += 1;
        self.events.push(Reverse(SimEvent {
            time_us,
            serial: self.event_serial,
            kind,
        }));
    }

    fn find_link_for_nic(&self, node_id: &str, nic_id: &str) -> Option<(NetLink, String, String)> {
        for l in &self.topology.links {
            if l.a_node_id == node_id && l.a_nic_id == nic_id {
                return Some((l.clone(), l.b_node_id.clone(), l.b_nic_id.clone()));
            }
            if l.b_node_id == node_id && l.b_nic_id == nic_id {
                return Some((l.clone(), l.a_node_id.clone(), l.a_nic_id.clone()));
            }
        }
        None
    }

    fn link_mtu_for_nic(&self, node_id: &str, nic_id: &str) -> u16 {
        self.find_link_for_nic(node_id, nic_id)
            .map(|(l, _, _)| l.mtu.max(128))
            .unwrap_or(1500)
    }

    fn node_clone(&self, node_id: &str) -> Option<NetNode> {
        self.topology
            .nodes
            .iter()
            .find(|n| n.id == node_id)
            .cloned()
    }

    fn record_trace(
        &mut self,
        depart_us: u64,
        arrive_us: u64,
        link_id: String,
        from_node_id: String,
        from_nic_id: String,
        to_node_id: String,
        to_nic_id: String,
        raw_bytes: Vec<u8>,
        status: FrameStatus,
    ) {
        let sum = summarize_eth_frame(&raw_bytes);
        self.trace_serial += 1;
        if self.traces.len() >= MAX_TRACES {
            self.traces.remove(0);
        }
        self.traces.push(FrameTraceEvent {
            id: self.trace_serial,
            depart_us,
            arrive_us,
            link_id,
            from_node_id,
            from_nic_id,
            to_node_id,
            to_nic_id,
            protocol: sum.protocol,
            src_mac: sum.src_mac,
            dst_mac: sum.dst_mac,
            src_ip: sum.src_ip,
            dst_ip: sum.dst_ip,
            ttl: sum.ttl,
            src_port: sum.src_port,
            dst_port: sum.dst_port,
            byte_len: raw_bytes.len(),
            info: sum.info,
            status,
            raw_bytes,
        });
    }

    /// Transmits a raw Ethernet II frame out of `(from_node_id, from_nic_id)` onto the connected virtual link.
    fn transmit_eth_frame(
        &mut self,
        from_node_id: &str,
        from_nic_id: &str,
        raw_frame: Vec<u8>,
        forced_status: Option<FrameStatus>,
    ) {
        let Some((link, to_node_id, to_nic_id)) = self.find_link_for_nic(from_node_id, from_nic_id)
        else {
            return;
        };

        let depart_us = self.sim_time_us;
        let prop_us = (link.latency_ms as u64).max(1) * 1_000;
        let ser_us = ((raw_frame.len() as u64) * 8) / (link.bandwidth_mbps.max(1) as u64);
        let arrive_us = depart_us + prop_us + ser_us;

        if !link.up {
            self.record_trace(
                depart_us,
                arrive_us,
                link.id,
                from_node_id.to_string(),
                from_nic_id.to_string(),
                to_node_id,
                to_nic_id,
                raw_frame,
                FrameStatus::DroppedLinkDown,
            );
            return;
        }

        if link.loss_rate > 0.0 && self.next_rand_f32() < link.loss_rate {
            self.record_trace(
                depart_us,
                arrive_us,
                link.id,
                from_node_id.to_string(),
                from_nic_id.to_string(),
                to_node_id,
                to_nic_id,
                raw_frame,
                FrameStatus::DroppedLoss,
            );
            return;
        }

        let status = forced_status.unwrap_or(FrameStatus::Delivered);
        self.record_trace(
            depart_us,
            arrive_us,
            link.id.clone(),
            from_node_id.to_string(),
            from_nic_id.to_string(),
            to_node_id.clone(),
            to_nic_id.clone(),
            raw_frame.clone(),
            status,
        );

        self.schedule(
            arrive_us,
            SimEventKind::FrameArrive {
                link_id: link.id,
                to_node_id,
                to_nic_id,
                raw_frame,
            },
        );
    }

    /// Sends an IPv4 packet out of `out_nic_id` toward `next_hop_ip`, transparently triggering ARP if needed.
    fn send_ipv4_on_nic(
        &mut self,
        node_id: &str,
        out_nic_id: &str,
        next_hop_ip: [u8; 4],
        pkt: Ipv4Packet,
        forced_status: Option<FrameStatus>,
    ) {
        let Some(node) = self.node_clone(node_id) else {
            return;
        };
        let Some(nic) = node.nics.iter().find(|n| n.id == out_nic_id) else {
            return;
        };
        let src_mac = parse_mac(&nic.mac).unwrap_or([0x02, 0, 0, 0, 0, 1]);
        let nic_ip = nic.ip.as_deref().and_then(parse_ipv4).unwrap_or(ZERO_IP);

        // Fragment at originating host if payload exceeds outgoing link MTU (and DF=false)
        let mtu = self.link_mtu_for_nic(node_id, out_nic_id);
        let packets = if pkt.total_len() > mtu as usize {
            match fragment_ipv4_packet(&pkt, mtu) {
                Ok(v) => v,
                Err(_) => return,
            }
        } else {
            vec![pkt]
        };
        let is_frag = packets.len() > 1;

        for p in packets {
            let st = if is_frag {
                Some(FrameStatus::Fragmented)
            } else {
                forced_status
            };
            if next_hop_ip == BROADCAST_IP {
                let eth = EthFrame {
                    dst_mac: BROADCAST_MAC,
                    src_mac,
                    ethertype: ETHERTYPE_IPV4,
                    payload: p.encode(),
                };
                self.transmit_eth_frame(node_id, out_nic_id, eth.encode(), st);
                continue;
            }

            let cached_mac = self
                .stacks
                .get(node_id)
                .and_then(|s| s.arp_cache.get(&next_hop_ip))
                .map(|e| e.mac);

            if let Some(dst_mac) = cached_mac {
                let eth = EthFrame {
                    dst_mac,
                    src_mac,
                    ethertype: ETHERTYPE_IPV4,
                    payload: p.encode(),
                };
                self.transmit_eth_frame(node_id, out_nic_id, eth.encode(), st);
            } else {
                let should_send_arp = {
                    let stack = self.stacks.entry(node_id.to_string()).or_default();
                    let q = stack.arp_pending.entry(next_hop_ip).or_default();
                    let first = q.is_empty();
                    q.push(PendingIpPacket {
                        out_nic_id: out_nic_id.to_string(),
                        pkt: p,
                        queued_at_us: self.sim_time_us,
                    });
                    first
                };
                if should_send_arp {
                    let arp = ArpPacket {
                        oper: ARP_OP_REQUEST,
                        sha: src_mac,
                        spa: nic_ip,
                        tha: [0; 6],
                        tpa: next_hop_ip,
                    };
                    let eth = EthFrame {
                        dst_mac: BROADCAST_MAC,
                        src_mac,
                        ethertype: ETHERTYPE_ARP,
                        payload: arp.encode(),
                    };
                    self.transmit_eth_frame(node_id, out_nic_id, eth.encode(), None);
                }
            }
        }
    }

    /// Routes an outbound IPv4 packet originated locally on `node_id`.
    fn send_local_ipv4(&mut self, node_id: &str, mut pkt: Ipv4Packet) -> Result<(), String> {
        let Some(node) = self.node_clone(node_id) else {
            return Err(format!("设备不存在: {node_id}"));
        };
        if pkt.dst_ip == BROADCAST_IP {
            let nic = node
                .nics
                .first()
                .ok_or_else(|| "设备缺少可用网卡".to_string())?;
            self.send_ipv4_on_nic(node_id, &nic.id, BROADCAST_IP, pkt, None);
            return Ok(());
        }
        let route = lookup_route(&node, pkt.dst_ip)
            .ok_or_else(|| format!("目标网络不可达（缺少路由或默认网关）: {}", format_ipv4(pkt.dst_ip)))?;
        if pkt.src_ip == ZERO_IP {
            pkt.src_ip = route.out_src_ip;
        }
        let next_hop = route.next_hop_ip.unwrap_or(pkt.dst_ip);
        self.send_ipv4_on_nic(node_id, &route.out_nic_id, next_hop, pkt, None);
        Ok(())
    }

    /// Steps at most `max_events` discrete events; returns number of events processed.
    pub fn step_events(&mut self, max_events: usize) -> usize {
        let mut processed = 0usize;
        while processed < max_events {
            let Some(Reverse(ev)) = self.events.pop() else {
                break;
            };
            self.sim_time_us = ev.time_us;
            processed += 1;
            match ev.kind {
                SimEventKind::FrameArrive {
                    to_node_id,
                    to_nic_id,
                    raw_frame,
                    ..
                } => {
                    self.handle_frame_arrive(&to_node_id, &to_nic_id, &raw_frame);
                }
                SimEventKind::TcpRtoTimeout {
                    node_id,
                    sock_id,
                    seq,
                } => {
                    self.handle_tcp_rto(&node_id, sock_id, seq);
                }
            }
        }
        processed
    }

    pub fn run_until_idle(&mut self, max_events: usize) -> usize {
        self.step_events(max_events)
    }

    fn handle_frame_arrive(&mut self, node_id: &str, in_nic_id: &str, raw: &[u8]) {
        let Some(node) = self.node_clone(node_id) else {
            return;
        };

        // L2 Switch handling
        if node.kind == DeviceKind::Switch {
            let outs = {
                let sw = self.switches.entry(node_id.to_string()).or_default();
                sw.forward_frame(&node, in_nic_id, raw, self.sim_time_us)
            };
            for (out_nic, bytes) in outs {
                self.transmit_eth_frame(node_id, &out_nic, bytes, None);
            }
            return;
        }

        // L2 MAC destination filter on Host / Server / Router / NatGateway
        let Some(eth) = EthFrame::decode(raw) else {
            return;
        };
        let Some(in_nic) = node.nics.iter().find(|n| n.id == in_nic_id) else {
            return;
        };
        let my_mac = parse_mac(&in_nic.mac).unwrap_or([0; 6]);
        if eth.dst_mac != BROADCAST_MAC && eth.dst_mac != my_mac {
            return;
        }

        match eth.ethertype {
            ETHERTYPE_ARP => self.handle_arp(&node, in_nic_id, &eth.payload),
            ETHERTYPE_IPV4 => self.handle_ipv4(&node, in_nic_id, &eth.payload),
            _ => {}
        }
    }

    fn handle_arp(&mut self, node: &NetNode, in_nic_id: &str, payload: &[u8]) {
        let Some(arp) = ArpPacket::decode(payload) else {
            return;
        };
        let Some(in_nic) = node.nics.iter().find(|n| n.id == in_nic_id) else {
            return;
        };
        let my_mac = parse_mac(&in_nic.mac).unwrap_or([0; 6]);
        let my_ip = in_nic.ip.as_deref().and_then(parse_ipv4);

        // Learn sender mapping & flush any pending IP packets waiting on sender's MAC!
        let pending = {
            let stack = self.stacks.entry(node.id.clone()).or_default();
            if arp.spa != ZERO_IP {
                stack.insert_arp(arp.spa, arp.sha, self.sim_time_us)
            } else {
                Vec::new()
            }
        };
        for p in pending {
            let eth = EthFrame {
                dst_mac: arp.sha,
                src_mac: my_mac,
                ethertype: ETHERTYPE_IPV4,
                payload: p.pkt.encode(),
            };
            self.transmit_eth_frame(&node.id, &p.out_nic_id, eth.encode(), None);
        }

        if arp.oper == ARP_OP_REQUEST && my_ip == Some(arp.tpa) {
            let reply = ArpPacket {
                oper: ARP_OP_REPLY,
                sha: my_mac,
                spa: arp.tpa,
                tha: arp.sha,
                tpa: arp.spa,
            };
            let eth = EthFrame {
                dst_mac: arp.sha,
                src_mac: my_mac,
                ethertype: ETHERTYPE_ARP,
                payload: reply.encode(),
            };
            self.transmit_eth_frame(&node.id, in_nic_id, eth.encode(), None);
        }
    }

    fn handle_ipv4(&mut self, node: &NetNode, in_nic_id: &str, payload: &[u8]) {
        let Some(pkt) = Ipv4Packet::decode(payload) else {
            return;
        };

        // Router / NAT Gateway forwarding path
        if node.kind == DeviceKind::Router || node.kind == DeviceKind::NatGateway {
            let nid = node.id.clone();
            // Collect outgoing MTUs up front to avoid borrowing `self` inside closure
            let mut mtu_map: HashMap<String, u16> = HashMap::new();
            for nic in &node.nics {
                mtu_map.insert(nic.id.clone(), self.link_mtu_for_nic(&nid, &nic.id));
            }
            let now = self.sim_time_us;
            let outcome = {
                let nat_opt = self.nats.get_mut(&nid);
                process_router_forwarding(
                    node,
                    in_nic_id,
                    pkt.clone(),
                    |nic_id| *mtu_map.get(nic_id).unwrap_or(&1500),
                    nat_opt,
                    now,
                )
            };

            match outcome {
                RouterOutcome::DeliverLocal(local_pkt) => {
                    self.deliver_ipv4_local(node, in_nic_id, local_pkt);
                }
                RouterOutcome::Forward {
                    out_nic_id,
                    next_hop_ip,
                    packets,
                    fragmented,
                    ..
                } => {
                    let st = if fragmented {
                        Some(FrameStatus::Fragmented)
                    } else {
                        None
                    };
                    for p in packets {
                        self.send_ipv4_on_nic(&nid, &out_nic_id, next_hop_ip, p, st);
                    }
                }
                RouterOutcome::DropAcl => {
                    if let Some(st) = self.stacks.get_mut(&nid) {
                        st.push_log(format!(
                            "[{}ms] ACL 拦截: {} -> {}",
                            now / 1000,
                            format_ipv4(pkt.src_ip),
                            format_ipv4(pkt.dst_ip)
                        ));
                    }
                }
                RouterOutcome::DropTtl {
                    reply_nic_id,
                    icmp_reply,
                } => {
                    if let Some(st) = self.stacks.get_mut(&nid) {
                        st.push_log(format!(
                            "[{}ms] TTL 归零，回发 ICMP Time Exceeded 至 {}",
                            now / 1000,
                            format_ipv4(pkt.src_ip)
                        ));
                    }
                    let next_hop = lookup_route(node, icmp_reply.dst_ip)
                        .and_then(|r| r.next_hop_ip)
                        .unwrap_or(icmp_reply.dst_ip);
                    self.send_ipv4_on_nic(
                        &nid,
                        &reply_nic_id,
                        next_hop,
                        icmp_reply,
                        Some(FrameStatus::DroppedTtl),
                    );
                }
                RouterOutcome::DropNoRoute {
                    reply_nic_id,
                    icmp_reply,
                }
                | RouterOutcome::DropMtu {
                    reply_nic_id,
                    icmp_reply,
                } => {
                    let next_hop = lookup_route(node, icmp_reply.dst_ip)
                        .and_then(|r| r.next_hop_ip)
                        .unwrap_or(icmp_reply.dst_ip);
                    self.send_ipv4_on_nic(&nid, &reply_nic_id, next_hop, icmp_reply, None);
                }
            }
            return;
        }

        // Host / Server: check destination IP matches one of our NICs or broadcast
        let for_me = pkt.dst_ip == BROADCAST_IP
            || node
                .nics
                .iter()
                .filter_map(|n| n.ip.as_deref().and_then(parse_ipv4))
                .any(|ip| ip == pkt.dst_ip);
        if !for_me {
            return;
        }
        self.deliver_ipv4_local(node, in_nic_id, pkt);
    }

    fn deliver_ipv4_local(&mut self, node: &NetNode, in_nic_id: &str, mut pkt: Ipv4Packet) {
        // Real RFC 791 IPv4 Fragment Reassembly!
        if pkt.mf || pkt.frag_offset > 0 {
            let key = ReassemblyKey {
                src_ip: pkt.src_ip,
                dst_ip: pkt.dst_ip,
                id: pkt.id,
                proto: pkt.proto,
            };
            let assembled = {
                let stack = self.stacks.entry(node.id.clone()).or_default();
                let entry = stack.reassembly.entry(key.clone()).or_default();
                let res = entry.insert_fragment(&pkt);
                if res.is_some() {
                    stack.reassembly.remove(&key);
                    stack.push_log(format!(
                        "[{}ms] IPv4 分片重组完成 id=0x{:04x} ({}B)",
                        self.sim_time_us / 1000,
                        pkt.id,
                        res.as_ref().unwrap().len()
                    ));
                }
                res
            };
            let Some(full_payload) = assembled else {
                return; // wait for remaining fragments
            };
            pkt.mf = false;
            pkt.frag_offset = 0;
            pkt.payload = full_payload;
        }

        match pkt.proto {
            IP_PROTO_ICMP => self.handle_icmp(node, &pkt),
            IP_PROTO_UDP => self.handle_udp(node, in_nic_id, &pkt),
            IP_PROTO_TCP => self.handle_tcp(node, &pkt),
            _ => {}
        }
    }

    fn handle_icmp(&mut self, node: &NetNode, pkt: &Ipv4Packet) {
        let Some(icmp) = IcmpPacket::decode(&pkt.payload) else {
            return;
        };
        match icmp.icmp_type {
            ICMP_ECHO_REQUEST => {
                let reply_icmp = IcmpPacket::echo_reply(icmp.id, icmp.seq, icmp.payload);
                let ip_id = self
                    .stacks
                    .entry(node.id.clone())
                    .or_default()
                    .alloc_ip_id();
                let reply_ip = Ipv4Packet {
                    id: ip_id,
                    df: false,
                    mf: false,
                    frag_offset: 0,
                    ttl: 64,
                    proto: IP_PROTO_ICMP,
                    src_ip: pkt.dst_ip,
                    dst_ip: pkt.src_ip,
                    payload: reply_icmp.encode(),
                };
                let _ = self.send_local_ipv4(&node.id, reply_ip);
            }
            ICMP_ECHO_REPLY => {
                if let Some(&sent_at) = self.tracker.ping_sent_at.get(&icmp.seq) {
                    let rtt = self.sim_time_us.saturating_sub(sent_at);
                    self.tracker.ping_replies.push((
                        icmp.seq,
                        pkt.src_ip,
                        pkt.ttl,
                        rtt,
                        icmp.payload.len(),
                    ));
                }
                if self.tracker.trace_sent_at > 0 && self.tracker.trace_reply.is_none() {
                    let rtt = self.sim_time_us.saturating_sub(self.tracker.trace_sent_at);
                    self.tracker.trace_reply = Some((true, pkt.src_ip, rtt));
                }
            }
            ICMP_TIME_EXCEEDED | ICMP_DEST_UNREACHABLE => {
                if self.tracker.trace_sent_at > 0 && self.tracker.trace_reply.is_none() {
                    let rtt = self.sim_time_us.saturating_sub(self.tracker.trace_sent_at);
                    self.tracker.trace_reply = Some((false, pkt.src_ip, rtt));
                }
            }
            _ => {}
        }
    }

    fn handle_udp(&mut self, node: &NetNode, in_nic_id: &str, pkt: &Ipv4Packet) {
        let Some(udp) = UdpPacket::decode(&pkt.payload, pkt.src_ip, pkt.dst_ip) else {
            return;
        };

        // 1. DNS Server (:53)
        if udp.dst_port == 53 && node.services.dns_enabled {
            if let Some(q) = DnsMessage::decode(&udp.payload) {
                if !q.is_response {
                    let ans_ip = node
                        .services
                        .dns_records
                        .iter()
                        .find(|r| r.domain.eq_ignore_ascii_case(&q.qname))
                        .and_then(|r| parse_ipv4(&r.ip));
                    let resp = DnsMessage {
                        id: q.id,
                        is_response: true,
                        rcode: if ans_ip.is_some() { 0 } else { 3 }, // NXDOMAIN
                        qname: q.qname.clone(),
                        answer_ip: ans_ip,
                    };
                    let out_udp = UdpPacket {
                        src_port: 53,
                        dst_port: udp.src_port,
                        payload: resp.encode(),
                    };
                    let ip_id = self.stacks.entry(node.id.clone()).or_default().alloc_ip_id();
                    let out_ip = Ipv4Packet {
                        id: ip_id,
                        df: false,
                        mf: false,
                        frag_offset: 0,
                        ttl: 64,
                        proto: IP_PROTO_UDP,
                        src_ip: pkt.dst_ip,
                        dst_ip: pkt.src_ip,
                        payload: out_udp.encode(pkt.dst_ip, pkt.src_ip),
                    };
                    let _ = self.send_local_ipv4(&node.id, out_ip);
                }
            }
            return;
        }

        // 2. DNS Client Response (src_port == 53)
        if udp.src_port == 53 {
            if let Some(resp) = DnsMessage::decode(&udp.payload) {
                if resp.is_response {
                    self.tracker.dns_answer = Some((resp.id, resp.answer_ip));
                }
            }
            return;
        }

        // 3. DHCP Server (:67)
        if udp.dst_port == 67 && node.services.dhcp_enabled {
            if let Some(msg) = DhcpMessage::decode(&udp.payload) {
                let server_ip = node
                    .nics
                    .iter()
                    .find(|n| n.id == in_nic_id)
                    .and_then(|n| n.ip.as_deref())
                    .and_then(parse_ipv4)
                    .unwrap_or([192, 168, 50, 10]);
                let pool_start = parse_ipv4(&node.services.dhcp_pool_start)
                    .map(ipv4_to_u32)
                    .unwrap_or_else(|| ipv4_to_u32([192, 168, 50, 100]));
                let pool_end = parse_ipv4(&node.services.dhcp_pool_end)
                    .map(ipv4_to_u32)
                    .unwrap_or(pool_start + 50);
                let mask = parse_ipv4(&node.services.dhcp_mask).unwrap_or([255, 255, 255, 0]);
                let gw = parse_ipv4(&node.services.dhcp_gateway).unwrap_or(ZERO_IP);
                let dns = parse_ipv4(&node.services.dhcp_dns).unwrap_or(ZERO_IP);

                let leased_ip = {
                    let st = self.stacks.entry(node.id.clone()).or_default();
                    if let Some(&existing) = st.dhcp_leases.get(&msg.client_mac) {
                        existing
                    } else {
                        let used: Vec<u32> = st.dhcp_leases.values().map(|&ip| ipv4_to_u32(ip)).collect();
                        let picked = (pool_start..=pool_end)
                            .find(|ip_u| !used.contains(ip_u))
                            .unwrap_or(pool_start);
                        let ip = u32_to_ipv4(picked);
                        st.dhcp_leases.insert(msg.client_mac, ip);
                        ip
                    }
                };

                let reply_type = match msg.msg_type {
                    DhcpMsgType::Discover => Some(DhcpMsgType::Offer),
                    DhcpMsgType::Request => Some(DhcpMsgType::Ack),
                    _ => None,
                };
                if let Some(rt) = reply_type {
                    let reply = DhcpMessage {
                        msg_type: rt,
                        xid: msg.xid,
                        client_mac: msg.client_mac,
                        yiaddr: leased_ip,
                        siaddr: server_ip,
                        subnet_mask: mask,
                        gateway: gw,
                        dns_server: dns,
                    };
                    let out_udp = UdpPacket {
                        src_port: 67,
                        dst_port: 68,
                        payload: reply.encode(),
                    };
                    let ip_id = self.stacks.entry(node.id.clone()).or_default().alloc_ip_id();
                    let out_ip = Ipv4Packet {
                        id: ip_id,
                        df: false,
                        mf: false,
                        frag_offset: 0,
                        ttl: 64,
                        proto: IP_PROTO_UDP,
                        src_ip: server_ip,
                        dst_ip: BROADCAST_IP,
                        payload: out_udp.encode(server_ip, BROADCAST_IP),
                    };
                    self.send_ipv4_on_nic(&node.id, in_nic_id, BROADCAST_IP, out_ip, None);
                }
            }
            return;
        }

        // 4. DHCP Client (:68)
        if udp.dst_port == 68 {
            if let Some(msg) = DhcpMessage::decode(&udp.payload) {
                let my_mac = node
                    .nics
                    .iter()
                    .find(|n| n.id == in_nic_id)
                    .and_then(|n| parse_mac(&n.mac))
                    .unwrap_or([0; 6]);
                if msg.client_mac != my_mac {
                    return;
                }
                match msg.msg_type {
                    DhcpMsgType::Offer => {
                        let req = DhcpMessage {
                            msg_type: DhcpMsgType::Request,
                            xid: msg.xid,
                            client_mac: my_mac,
                            yiaddr: msg.yiaddr,
                            siaddr: msg.siaddr,
                            subnet_mask: msg.subnet_mask,
                            gateway: msg.gateway,
                            dns_server: msg.dns_server,
                        };
                        let out_udp = UdpPacket {
                            src_port: 68,
                            dst_port: 67,
                            payload: req.encode(),
                        };
                        let ip_id = self.stacks.entry(node.id.clone()).or_default().alloc_ip_id();
                        let out_ip = Ipv4Packet {
                            id: ip_id,
                            df: false,
                            mf: false,
                            frag_offset: 0,
                            ttl: 64,
                            proto: IP_PROTO_UDP,
                            src_ip: ZERO_IP,
                            dst_ip: BROADCAST_IP,
                            payload: out_udp.encode(ZERO_IP, BROADCAST_IP),
                        };
                        self.send_ipv4_on_nic(&node.id, in_nic_id, BROADCAST_IP, out_ip, None);
                    }
                    DhcpMsgType::Ack => {
                        // Apply leased IP/mask/gateway/DNS directly onto topology node!
                        if let Some(n_mut) = self.topology.nodes.iter_mut().find(|n| n.id == node.id) {
                            if let Some(nic) = n_mut.nics.iter_mut().find(|n| n.id == in_nic_id) {
                                nic.ip = Some(format_ipv4(msg.yiaddr));
                                if msg.subnet_mask != ZERO_IP {
                                    nic.netmask = format_ipv4(msg.subnet_mask);
                                }
                            }
                            if msg.gateway != ZERO_IP {
                                n_mut.default_gateway = Some(format_ipv4(msg.gateway));
                            }
                            if msg.dns_server != ZERO_IP {
                                n_mut.dns_server = Some(format_ipv4(msg.dns_server));
                            }
                        }
                        self.tracker.dhcp_done =
                            Some((msg.yiaddr, msg.subnet_mask, msg.gateway, msg.dns_server));
                    }
                    _ => {}
                }
            }
            return;
        }

        // 5. UDP Echo Server (:echo_port)
        if node.services.echo_enabled && udp.dst_port == node.services.echo_port {
            let out_udp = UdpPacket {
                src_port: udp.dst_port,
                dst_port: udp.src_port,
                payload: udp.payload,
            };
            let ip_id = self.stacks.entry(node.id.clone()).or_default().alloc_ip_id();
            let out_ip = Ipv4Packet {
                id: ip_id,
                df: false,
                mf: false,
                frag_offset: 0,
                ttl: 64,
                proto: IP_PROTO_UDP,
                src_ip: pkt.dst_ip,
                dst_ip: pkt.src_ip,
                payload: out_udp.encode(pkt.dst_ip, pkt.src_ip),
            };
            let _ = self.send_local_ipv4(&node.id, out_ip);
        }
    }

    // =========================================================================
    // RFC 793 Full 11-State TCP State Machine + Exponential-Backoff RTO
    // =========================================================================

    fn send_tcp_segment(
        &mut self,
        node_id: &str,
        src_ip: [u8; 4],
        dst_ip: [u8; 4],
        seg: &TcpSegment,
    ) {
        let ip_id = self
            .stacks
            .entry(node_id.to_string())
            .or_default()
            .alloc_ip_id();
        let pkt = Ipv4Packet {
            id: ip_id,
            df: false,
            mf: false,
            frag_offset: 0,
            ttl: 64,
            proto: IP_PROTO_TCP,
            src_ip,
            dst_ip,
            payload: seg.encode(src_ip, dst_ip),
        };
        let _ = self.send_local_ipv4(node_id, pkt);
    }

    fn enqueue_and_send_tcp(
        &mut self,
        node_id: &str,
        sock_id: u64,
        src_ip: [u8; 4],
        dst_ip: [u8; 4],
        seg: TcpSegment,
    ) {
        let mut advance = seg.payload.len() as u32;
        if (seg.flags & TCP_SYN) != 0 {
            advance += 1;
        }
        if (seg.flags & TCP_FIN) != 0 {
            advance += 1;
        }
        let seq = seg.seq;
        let end_seq = seq.wrapping_add(advance);

        if advance > 0 {
            if let Some(stack) = self.stacks.get_mut(node_id) {
                if let Some(sk) = stack.tcp_sockets.iter_mut().find(|s| s.id == sock_id) {
                    sk.snd_nxt = end_seq;
                    sk.unacked.push(UnackedSeg {
                        seq,
                        end_seq,
                        seg: seg.clone(),
                        rto_us: INITIAL_TCP_RTO_US,
                        retries: 0,
                    });
                }
            }
            self.schedule(
                self.sim_time_us + INITIAL_TCP_RTO_US,
                SimEventKind::TcpRtoTimeout {
                    node_id: node_id.to_string(),
                    sock_id,
                    seq,
                },
            );
        }

        self.send_tcp_segment(node_id, src_ip, dst_ip, &seg);
    }

    fn handle_tcp_rto(&mut self, node_id: &str, sock_id: u64, seq: u32) {
        let retransmit = {
            let Some(stack) = self.stacks.get_mut(node_id) else {
                return;
            };
            let Some(sk) = stack.tcp_sockets.iter_mut().find(|s| s.id == sock_id) else {
                return;
            };
            if sk.state == TcpState::Closed || sk.state == TcpState::TimeWait {
                return;
            }
            let Some(u) = sk.unacked.iter_mut().find(|u| u.seq == seq) else {
                return; // already ACKed!
            };
            if u.retries >= 5 {
                sk.state = TcpState::Closed;
                return;
            }
            u.retries += 1;
            sk.retransmits += 1;
            // TCP Reno timeout congestion control
            sk.ssthresh = (sk.cwnd / 2).max(2920);
            sk.cwnd = 1460;
            u.rto_us = (u.rto_us * 2).min(MAX_TCP_RTO_US);
            let next_rto = u.rto_us;
            let seg = u.seg.clone();
            let lip = sk.local_ip;
            let rip = sk.remote_ip;
            let retries = u.retries;
            let cwnd = sk.cwnd;
            let ssthresh = sk.ssthresh;
            stack.push_log(format!(
                "[{}ms] TCP RTO 超时重传 #{}, seq={}, cwnd={}B, ssthresh={}B",
                self.sim_time_us / 1000,
                retries,
                seq,
                cwnd,
                ssthresh
            ));
            Some((lip, rip, seg, next_rto))
        };

        if let Some((lip, rip, seg, next_rto)) = retransmit {
            self.send_tcp_segment(node_id, lip, rip, &seg);
            self.schedule(
                self.sim_time_us + next_rto,
                SimEventKind::TcpRtoTimeout {
                    node_id: node_id.to_string(),
                    sock_id,
                    seq,
                },
            );
        }
    }

    fn handle_tcp(&mut self, node: &NetNode, pkt: &Ipv4Packet) {
        let Some(seg) = TcpSegment::decode(&pkt.payload, pkt.src_ip, pkt.dst_ip) else {
            return;
        };
        let nid = node.id.clone();

        // Find matching existing 4-tuple socket
        let existing_idx = self.stacks.get(&nid).and_then(|st| {
            st.tcp_sockets.iter().position(|s| {
                s.local_port == seg.dst_port
                    && s.remote_ip == pkt.src_ip
                    && s.remote_port == seg.src_port
                    && s.state != TcpState::Closed
            })
        });

        // Passive Open (SYN to a listening service port)
        if existing_idx.is_none() {
            if (seg.flags & TCP_SYN) != 0 && (seg.flags & TCP_ACK) == 0 {
                let role = if node.services.http_enabled && seg.dst_port == node.services.http_port
                {
                    Some(TcpAppRole::HttpServer)
                } else if node.services.echo_enabled && seg.dst_port == node.services.echo_port {
                    Some(TcpAppRole::EchoServer)
                } else {
                    None
                };

                if let Some(app_role) = role {
                    let (sock_id, iss, rcv_nxt) = {
                        let stack = self.stacks.entry(nid.clone()).or_default();
                        let sid = stack.alloc_sock_id();
                        let iss = 5000 + (sid as u32) * 1000;
                        let rcv_nxt = seg.seq.wrapping_add(1);
                        stack.tcp_sockets.push(TcpSocket {
                            id: sid,
                            local_ip: pkt.dst_ip,
                            local_port: seg.dst_port,
                            remote_ip: pkt.src_ip,
                            remote_port: seg.src_port,
                            state: TcpState::SynReceived,
                            iss,
                            irs: seg.seq,
                            snd_una: iss,
                            snd_nxt: iss,
                            snd_wnd: seg.window as u32,
                            rcv_nxt,
                            rcv_wnd: 65535,
                            cwnd: 2920,
                            ssthresh: 65535,
                            retransmits: 0,
                            unacked: Vec::new(),
                            rx_buf: Vec::new(),
                            role: app_role,
                            app_done: false,
                        });
                        (sid, iss, rcv_nxt)
                    };
                    let synack = TcpSegment {
                        src_port: seg.dst_port,
                        dst_port: seg.src_port,
                        seq: iss,
                        ack: rcv_nxt,
                        flags: TCP_SYN | TCP_ACK,
                        window: 65535,
                        mss: Some(1460),
                        payload: Vec::new(),
                    };
                    self.enqueue_and_send_tcp(&nid, sock_id, pkt.dst_ip, pkt.src_ip, synack);
                } else {
                    // Port closed -> send RST+ACK
                    let rst = TcpSegment {
                        src_port: seg.dst_port,
                        dst_port: seg.src_port,
                        seq: 0,
                        ack: seg.seq.wrapping_add(1),
                        flags: TCP_RST | TCP_ACK,
                        window: 0,
                        mss: None,
                        payload: Vec::new(),
                    };
                    self.send_tcp_segment(&nid, pkt.dst_ip, pkt.src_ip, &rst);
                }
            }
            return;
        }

        let idx = existing_idx.unwrap();
        // Process state transition on existing socket and collect follow-up segments to transmit
        enum Action {
            SendPureAck(TcpSegment),
            SendTracked(u64, TcpSegment),
        }
        let mut actions: Vec<Action> = Vec::new();
        let (local_ip, remote_ip) = {
            let sk = &self.stacks[&nid].tcp_sockets[idx];
            (sk.local_ip, sk.remote_ip)
        };

        {
            let stack = self.stacks.get_mut(&nid).unwrap();
            let sk = &mut stack.tcp_sockets[idx];

            if (seg.flags & TCP_RST) != 0 {
                sk.state = TcpState::Closed;
                sk.unacked.clear();
                if self.tracker.tcp_client_sock_id == Some(sk.id) {
                    self.tracker.tcp_client_refused = true;
                }
                return;
            }

            // Clean ACKed segments from retransmission queue + update cwnd (Reno slow start / CA)
            if (seg.flags & TCP_ACK) != 0 && seg.ack > sk.snd_una {
                sk.snd_una = seg.ack;
                sk.unacked.retain(|u| u.end_seq > seg.ack);
                if sk.cwnd < sk.ssthresh {
                    sk.cwnd = sk.cwnd.saturating_add(1460);
                } else {
                    sk.cwnd = sk.cwnd.saturating_add(1460 * 1460 / sk.cwnd.max(1460));
                }
            }

            match sk.state {
                TcpState::SynSent => {
                    if (seg.flags & (TCP_SYN | TCP_ACK)) == (TCP_SYN | TCP_ACK) {
                        sk.irs = seg.seq;
                        sk.rcv_nxt = seg.seq.wrapping_add(1);
                        sk.state = TcpState::Established;
                        // 3rd handshake ACK
                        actions.push(Action::SendPureAck(TcpSegment {
                            src_port: sk.local_port,
                            dst_port: sk.remote_port,
                            seq: sk.snd_nxt,
                            ack: sk.rcv_nxt,
                            flags: TCP_ACK,
                            window: sk.rcv_wnd as u16,
                            mss: None,
                            payload: Vec::new(),
                        }));
                        // Immediately fire queued client HTTP/Echo request once Established!
                        let req_bytes = match &mut sk.role {
                            TcpAppRole::HttpClient {
                                host,
                                path,
                                request_sent,
                            } if !*request_sent => {
                                *request_sent = true;
                                Some(
                                    format!(
                                        "GET {path} HTTP/1.1\r\nHost: {host}\r\nUser-Agent: Seamind-Net/1.0\r\nConnection: close\r\n\r\n"
                                    )
                                    .into_bytes(),
                                )
                            }
                            TcpAppRole::EchoClient {
                                message,
                                request_sent,
                            } if !*request_sent => {
                                *request_sent = true;
                                Some(format!("{message}\n").into_bytes())
                            }
                            _ => None,
                        };
                        if let Some(payload) = req_bytes {
                            actions.push(Action::SendTracked(
                                sk.id,
                                TcpSegment {
                                    src_port: sk.local_port,
                                    dst_port: sk.remote_port,
                                    seq: sk.snd_nxt,
                                    ack: sk.rcv_nxt,
                                    flags: TCP_PSH | TCP_ACK,
                                    window: sk.rcv_wnd as u16,
                                    mss: None,
                                    payload,
                                },
                            ));
                        }
                    }
                }
                TcpState::SynReceived => {
                    // Duplicate SYN while SYN-ACK was lost -> re-send SYN-ACK immediately
                    if (seg.flags & TCP_SYN) != 0 && (seg.flags & TCP_ACK) == 0 {
                        actions.push(Action::SendPureAck(TcpSegment {
                            src_port: sk.local_port,
                            dst_port: sk.remote_port,
                            seq: sk.iss,
                            ack: sk.rcv_nxt,
                            flags: TCP_SYN | TCP_ACK,
                            window: sk.rcv_wnd as u16,
                            mss: Some(1460),
                            payload: Vec::new(),
                        }));
                    } else if (seg.flags & TCP_ACK) != 0 && sk.snd_una >= sk.iss.wrapping_add(1) {
                        sk.state = TcpState::Established;
                    }
                }
                TcpState::Established
                | TcpState::FinWait1
                | TcpState::FinWait2
                | TcpState::CloseWait
                | TcpState::LastAck
                | TcpState::Closing => {
                    // Handle duplicate SYN+ACK (if our 3rd handshake ACK was dropped!)
                    if (seg.flags & (TCP_SYN | TCP_ACK)) == (TCP_SYN | TCP_ACK) {
                        actions.push(Action::SendPureAck(TcpSegment {
                            src_port: sk.local_port,
                            dst_port: sk.remote_port,
                            seq: sk.snd_nxt,
                            ack: sk.rcv_nxt,
                            flags: TCP_ACK,
                            window: sk.rcv_wnd as u16,
                            mss: None,
                            payload: Vec::new(),
                        }));
                    }

                    // Accept in-order payload bytes
                    let mut need_ack = false;
                    let mut newly_received = Vec::new();
                    if !seg.payload.is_empty() {
                        if seg.seq == sk.rcv_nxt {
                            sk.rcv_nxt = sk.rcv_nxt.wrapping_add(seg.payload.len() as u32);
                            sk.rx_buf.extend_from_slice(&seg.payload);
                            newly_received = seg.payload.clone();
                            need_ack = true;
                        } else if seg.seq < sk.rcv_nxt {
                            // Duplicate retransmitted data -> re-ACK cleanly
                            need_ack = true;
                        }
                    }

                    // Application layer delivery
                    if !newly_received.is_empty() && !sk.app_done {
                        match sk.role {
                            TcpAppRole::HttpServer => {
                                if sk.rx_buf.windows(4).any(|w| w == b"\r\n\r\n") {
                                    sk.app_done = true;
                                    let body = if node.services.http_body.is_empty() {
                                        "<h1>Seamind Virtual Web Server</h1><p>200 OK</p>"
                                    } else {
                                        node.services.http_body.as_str()
                                    };
                                    let resp = format!(
                                        "HTTP/1.1 200 OK\r\nServer: Seamind-Net/1.0\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                                        body.len(),
                                        body
                                    )
                                    .into_bytes();
                                    let resp_len = resp.len() as u32;
                                    actions.push(Action::SendTracked(
                                        sk.id,
                                        TcpSegment {
                                            src_port: sk.local_port,
                                            dst_port: sk.remote_port,
                                            seq: sk.snd_nxt,
                                            ack: sk.rcv_nxt,
                                            flags: TCP_PSH | TCP_ACK,
                                            window: sk.rcv_wnd as u16,
                                            mss: None,
                                            payload: resp,
                                        },
                                    ));
                                    actions.push(Action::SendTracked(
                                        sk.id,
                                        TcpSegment {
                                            src_port: sk.local_port,
                                            dst_port: sk.remote_port,
                                            seq: sk.snd_nxt.wrapping_add(resp_len),
                                            ack: sk.rcv_nxt,
                                            flags: TCP_FIN | TCP_ACK,
                                            window: sk.rcv_wnd as u16,
                                            mss: None,
                                            payload: Vec::new(),
                                        },
                                    ));
                                    sk.state = TcpState::FinWait1;
                                    need_ack = false;
                                }
                            }
                            TcpAppRole::EchoServer => {
                                actions.push(Action::SendTracked(
                                    sk.id,
                                    TcpSegment {
                                        src_port: sk.local_port,
                                        dst_port: sk.remote_port,
                                        seq: sk.snd_nxt,
                                        ack: sk.rcv_nxt,
                                        flags: TCP_PSH | TCP_ACK,
                                        window: sk.rcv_wnd as u16,
                                        mss: None,
                                        payload: newly_received.clone(),
                                    },
                                ));
                                need_ack = false;
                            }
                            TcpAppRole::HttpClient { .. } => {
                                if self.tracker.tcp_client_sock_id == Some(sk.id) {
                                    self.tracker
                                        .tcp_client_response
                                        .extend_from_slice(&newly_received);
                                }
                            }
                            TcpAppRole::EchoClient { .. } => {
                                if self.tracker.tcp_client_sock_id == Some(sk.id) {
                                    self.tracker
                                        .tcp_client_response
                                        .extend_from_slice(&newly_received);
                                }
                                sk.app_done = true;
                                // Echo received -> initiate clean 4-way FIN teardown!
                                actions.push(Action::SendTracked(
                                    sk.id,
                                    TcpSegment {
                                        src_port: sk.local_port,
                                        dst_port: sk.remote_port,
                                        seq: sk.snd_nxt,
                                        ack: sk.rcv_nxt,
                                        flags: TCP_FIN | TCP_ACK,
                                        window: sk.rcv_wnd as u16,
                                        mss: None,
                                        payload: Vec::new(),
                                    },
                                ));
                                sk.state = TcpState::FinWait1;
                                need_ack = false;
                            }
                        }
                    }

                    // Advance FinWait1 -> FinWait2 or LastAck -> Closed upon ACK of our FIN
                    if sk.state == TcpState::FinWait1 && sk.unacked.is_empty() {
                        sk.state = TcpState::FinWait2;
                    } else if sk.state == TcpState::LastAck && sk.unacked.is_empty() {
                        sk.state = TcpState::Closed;
                    } else if sk.state == TcpState::Closing && sk.unacked.is_empty() {
                        sk.state = TcpState::TimeWait;
                    }

                    // Handle incoming FIN (4-way teardown!)
                    if (seg.flags & TCP_FIN) != 0 {
                        let expected_fin_seq = sk.rcv_nxt;
                        if seg.seq.wrapping_add(seg.payload.len() as u32) == expected_fin_seq {
                            sk.rcv_nxt = sk.rcv_nxt.wrapping_add(1);
                            match sk.state {
                                TcpState::Established => {
                                    sk.state = TcpState::CloseWait;
                                    // Immediately send ACK + active server/client close FIN -> LastAck
                                    actions.push(Action::SendPureAck(TcpSegment {
                                        src_port: sk.local_port,
                                        dst_port: sk.remote_port,
                                        seq: sk.snd_nxt,
                                        ack: sk.rcv_nxt,
                                        flags: TCP_ACK,
                                        window: sk.rcv_wnd as u16,
                                        mss: None,
                                        payload: Vec::new(),
                                    }));
                                    actions.push(Action::SendTracked(
                                        sk.id,
                                        TcpSegment {
                                            src_port: sk.local_port,
                                            dst_port: sk.remote_port,
                                            seq: sk.snd_nxt,
                                            ack: sk.rcv_nxt,
                                            flags: TCP_FIN | TCP_ACK,
                                            window: sk.rcv_wnd as u16,
                                            mss: None,
                                            payload: Vec::new(),
                                        },
                                    ));
                                    sk.state = TcpState::LastAck;
                                    need_ack = false;
                                }
                                TcpState::FinWait1 => {
                                    sk.state = TcpState::Closing;
                                    need_ack = true;
                                }
                                TcpState::FinWait2 => {
                                    sk.state = TcpState::TimeWait;
                                    need_ack = true;
                                }
                                _ => {
                                    need_ack = true;
                                }
                            }
                        }
                    }

                    if need_ack {
                        actions.push(Action::SendPureAck(TcpSegment {
                            src_port: sk.local_port,
                            dst_port: sk.remote_port,
                            seq: sk.snd_nxt,
                            ack: sk.rcv_nxt,
                            flags: TCP_ACK,
                            window: sk.rcv_wnd as u16,
                            mss: None,
                            payload: Vec::new(),
                        }));
                    }
                }
                _ => {}
            }
        }

        for act in actions {
            match act {
                Action::SendPureAck(s) => self.send_tcp_segment(&nid, local_ip, remote_ip, &s),
                Action::SendTracked(sid, s) => {
                    self.enqueue_and_send_tcp(&nid, sid, local_ip, remote_ip, s)
                }
            }
        }
    }

    // =========================================================================
    // Virtual Host CLI Command Execution (ping, traceroute, nslookup, curl, echo, arp, ipconfig, route, netstat, dhcp)
    // =========================================================================

    fn resolve_target_host(&mut self, node_id: &str, target: &str) -> Result<[u8; 4], String> {
        if let Some(ip) = parse_ipv4(target) {
            return Ok(ip);
        }
        let node = self
            .node_clone(node_id)
            .ok_or_else(|| format!("节点不存在: {node_id}"))?;
        let dns_ip = node
            .dns_server
            .as_deref()
            .and_then(parse_ipv4)
            .ok_or_else(|| format!("无法解析域名 '{target}'：当前主机未配置 DNS 服务器"))?;
        let src_ip = node
            .nics
            .iter()
            .find_map(|n| n.ip.as_deref().and_then(parse_ipv4))
            .ok_or_else(|| "当前主机未配置 IP 地址".to_string())?;

        let (qid, sport, ip_id) = {
            let st = self.stacks.entry(node_id.to_string()).or_default();
            let sp = st.alloc_port();
            let id = st.alloc_ip_id();
            (id, sp, id)
        };
        self.tracker.dns_answer = None;

        let dns = DnsMessage {
            id: qid,
            is_response: false,
            rcode: 0,
            qname: target.to_string(),
            answer_ip: None,
        };
        let udp = UdpPacket {
            src_port: sport,
            dst_port: 53,
            payload: dns.encode(),
        };
        let pkt = Ipv4Packet {
            id: ip_id,
            df: false,
            mf: false,
            frag_offset: 0,
            ttl: 64,
            proto: IP_PROTO_UDP,
            src_ip,
            dst_ip: dns_ip,
            payload: udp.encode(src_ip, dns_ip),
        };
        self.send_local_ipv4(node_id, pkt)?;
        self.run_until_idle(200);

        match self.tracker.dns_answer {
            Some((_, Some(ip))) => Ok(ip),
            Some((_, None)) => Err(format!("DNS NXDOMAIN: 域名 {target} 不存在")),
            None => Err(format!("DNS 查询超时（DNS 服务器 {} 无响应）", format_ipv4(dns_ip))),
        }
    }

    pub fn run_command(&mut self, node_id: &str, command_line: &str) -> Result<CommandRunResult, String> {
        let Some(node) = self.node_clone(node_id) else {
            return Err(format!("设备不存在: {node_id}"));
        };
        let trimmed = command_line.trim();
        let tokens: Vec<&str> = trimmed.split_whitespace().collect();
        if tokens.is_empty() {
            return Err("请输入命令，输入 help 查看支持列表".to_string());
        }

        let start_trace_id = self.traces.last().map(|t| t.id).unwrap_or(0);
        self.tracker = ActiveCliTracker::default();
        let cmd = tokens[0].to_ascii_lowercase();

        let (ok, stdout) = match cmd.as_str() {
            "help" => (
                true,
                [
                    "支持命令列表 (Seamind Virtual Host OS):",
                    "  ipconfig / ifconfig          查看本机网卡 MAC / IP / 掩码 / 网关 / DNS",
                    "  arp -a | arp -d              查看或清空 ARP 缓存表",
                    "  route                        查看本机路由表与默认网关",
                    "  netstat / ss                 查看当前 TCP 套接字状态机 (TCB)",
                    "  nslookup <domain>            发送真实 RFC 1035 DNS A 记录查询",
                    "  ping [-c N] [-s B] <host>    发送真实 ICMP Echo（大包触发 IPv4 分片重组）",
                    "  traceroute <host>            逐跳递增 TTL 探测完整路由路径",
                    "  curl <http://host[:port]/p>  完整 DNS -> TCP 三次握手 -> HTTP GET -> 四次挥手",
                    "  echo <host> <port> <msg>     向 TCP Echo 服务 (如 55555) 建立连接并收发回显",
                    "  dhcp renew                   发起真实 DHCP DORA 四步广播租约分配 IP",
                ]
                .join("\n"),
            ),
            "ipconfig" | "ifconfig" => {
                let mut lines = vec![format!("Host: {} ({:?})", node.name, node.kind)];
                for nic in &node.nics {
                    lines.push(format!(
                        "  {}: MAC={}  IP={}  Mask={}",
                        nic.name,
                        nic.mac,
                        nic.ip.as_deref().unwrap_or("unassigned"),
                        nic.netmask
                    ));
                }
                lines.push(format!(
                    "  Default Gateway: {}",
                    node.default_gateway.as_deref().unwrap_or("none")
                ));
                lines.push(format!(
                    "  DNS Server     : {}",
                    node.dns_server.as_deref().unwrap_or("none")
                ));
                (true, lines.join("\n"))
            }
            "arp" => {
                if tokens.get(1).copied() == Some("-d") {
                    if let Some(st) = self.stacks.get_mut(node_id) {
                        st.arp_cache.clear();
                    }
                    (true, "ARP 缓存已清空。".into())
                } else {
                    let entries = self
                        .stacks
                        .get(node_id)
                        .map(|s| s.arp_views())
                        .unwrap_or_default();
                    if entries.is_empty() {
                        (true, "ARP 缓存表为空（发送跨节点数据包后将自动发起 ARP 广播学习）。".into())
                    } else {
                        let mut lines = vec!["IP Address       MAC Address         Updated".into()];
                        for e in entries {
                            lines.push(format!("{:<16} {:<19} {}ms", e.ip, e.mac, e.updated_at_ms));
                        }
                        (true, lines.join("\n"))
                    }
                }
            }
            "route" => {
                let mut lines = vec!["Destination      Netmask          Gateway          Interface".into()];
                for nic in &node.nics {
                    if let (Some(ip), Some(mask)) = (
                        nic.ip.as_deref().and_then(parse_ipv4),
                        parse_ipv4(&nic.netmask),
                    ) {
                        let net = u32_to_ipv4(ipv4_to_u32(ip) & ipv4_to_u32(mask));
                        lines.push(format!(
                            "{:<16} {:<16} {:<16} {}",
                            format_ipv4(net),
                            nic.netmask,
                            "On-link",
                            nic.name
                        ));
                    }
                }
                for r in &node.routes {
                    lines.push(format!(
                        "{:<16} {:<16} {:<16} {}",
                        r.dest,
                        r.mask,
                        r.next_hop.as_deref().unwrap_or("On-link"),
                        r.nic_id
                    ));
                }
                if let Some(gw) = &node.default_gateway {
                    lines.push(format!("{:<16} {:<16} {:<16} default", "0.0.0.0", "0.0.0.0", gw));
                }
                (true, lines.join("\n"))
            }
            "netstat" | "ss" => {
                let socks = self
                    .stacks
                    .get(node_id)
                    .map(|s| s.tcp_sockets.iter().map(TcpSocket::to_view).collect::<Vec<_>>())
                    .unwrap_or_default();
                let mut lines = vec!["Proto Local Address         Remote Address        State        cwnd  Retx".into()];
                if node.services.http_enabled {
                    lines.push(format!(
                        "TCP   0.0.0.0:{:<13} 0.0.0.0:*             LISTEN       -     0",
                        node.services.http_port
                    ));
                }
                if node.services.echo_enabled {
                    lines.push(format!(
                        "TCP   0.0.0.0:{:<13} 0.0.0.0:*             LISTEN       -     0",
                        node.services.echo_port
                    ));
                }
                if node.services.dns_enabled {
                    lines.push("UDP   0.0.0.0:53            0.0.0.0:*             LISTEN       -     0".into());
                }
                for sk in socks {
                    lines.push(format!(
                        "TCP   {:<21} {:<21} {:<12} {:<5} {}",
                        format!("{}:{}", sk.local_ip, sk.local_port),
                        format!("{}:{}", sk.remote_ip, sk.remote_port),
                        sk.state,
                        sk.cwnd,
                        sk.retransmits
                    ));
                }
                (true, lines.join("\n"))
            }
            "nslookup" => {
                let Some(domain) = tokens.get(1) else {
                    return Err("用法: nslookup <域名>".into());
                };
                match self.resolve_target_host(node_id, domain) {
                    Ok(ip) => (
                        true,
                        format!(
                            "Server: {}\nName:   {}\nAddress: {}",
                            node.dns_server.as_deref().unwrap_or("unknown"),
                            domain,
                            format_ipv4(ip)
                        ),
                    ),
                    Err(e) => (false, e),
                }
            }
            "ping" => self.exec_ping(node_id, &tokens[1..])?,
            "traceroute" | "tracert" => self.exec_traceroute(node_id, &tokens[1..])?,
            "curl" => self.exec_curl(node_id, &tokens[1..])?,
            "echo" | "nc" => self.exec_echo_client(node_id, &tokens[1..])?,
            "dhcp" => self.exec_dhcp_renew(node_id)?,
            other => (
                false,
                format!("未知命令: '{other}'。输入 help 查看可用命令。"),
            ),
        };

        let new_traces: Vec<FrameTraceEvent> = self
            .traces
            .iter()
            .filter(|t| t.id > start_trace_id)
            .cloned()
            .collect();

        Ok(CommandRunResult {
            ok,
            node_id: node_id.to_string(),
            command: trimmed.to_string(),
            stdout,
            new_traces,
            snapshot: self.snapshot(),
        })
    }

    fn exec_ping(&mut self, node_id: &str, args: &[&str]) -> Result<(bool, String), String> {
        let mut count: u16 = 3;
        let mut size: usize = 32;
        let mut target: Option<&str> = None;
        let mut i = 0;
        while i < args.len() {
            match args[i] {
                "-c" if i + 1 < args.len() => {
                    count = args[i + 1].parse::<u16>().unwrap_or(3).clamp(1, 10);
                    i += 2;
                }
                "-s" if i + 1 < args.len() => {
                    size = args[i + 1].parse::<usize>().unwrap_or(32).clamp(8, 4096);
                    i += 2;
                }
                t => {
                    target = Some(t);
                    i += 1;
                }
            }
        }
        let target = target.ok_or_else(|| "用法: ping [-c 次数] [-s 字节数] <IP或域名>".to_string())?;
        let dst_ip = match self.resolve_target_host(node_id, target) {
            Ok(ip) => ip,
            Err(e) => return Ok((false, e)),
        };

        let mut lines = vec![format!(
            "PING {} ({}) {} bytes of data.",
            target,
            format_ipv4(dst_ip),
            size
        )];
        let echo_id = 0x4080u16;
        for seq in 1..=count {
            let sent_time = self.sim_time_us;
            self.tracker.ping_sent_at.insert(seq, sent_time);
            let payload = vec![0x41u8; size];
            let icmp = IcmpPacket::echo_request(echo_id, seq, payload);
            let ip_id = self.stacks.entry(node_id.to_string()).or_default().alloc_ip_id();
            let pkt = Ipv4Packet {
                id: ip_id,
                df: false,
                mf: false,
                frag_offset: 0,
                ttl: 64,
                proto: IP_PROTO_ICMP,
                src_ip: ZERO_IP,
                dst_ip,
                payload: icmp.encode(),
            };
            if let Err(e) = self.send_local_ipv4(node_id, pkt) {
                return Ok((false, e));
            }
            self.run_until_idle(300);
            self.sim_time_us += 50_000;
        }

        let mut recv = 0u16;
        for seq in 1..=count {
            if let Some(&(_, from_ip, ttl, rtt_us, bytes)) =
                self.tracker.ping_replies.iter().find(|r| r.0 == seq)
            {
                recv += 1;
                lines.push(format!(
                    "{} bytes from {}: icmp_seq={} ttl={} time={:.2} ms",
                    bytes + 8,
                    format_ipv4(from_ip),
                    seq,
                    ttl,
                    (rtt_us as f64) / 1000.0
                ));
            } else {
                lines.push(format!("Request timeout for icmp_seq={seq}"));
            }
        }
        let loss_pct = ((count - recv) as f64 / count as f64) * 100.0;
        lines.push(format!(
            "--- {} ping statistics ---\n{} packets transmitted, {} received, {:.0}% packet loss",
            target, count, recv, loss_pct
        ));
        Ok((recv > 0, lines.join("\n")))
    }

    fn exec_traceroute(&mut self, node_id: &str, args: &[&str]) -> Result<(bool, String), String> {
        let target = args
            .first()
            .copied()
            .ok_or_else(|| "用法: traceroute <IP或域名>".to_string())?;
        let dst_ip = match self.resolve_target_host(node_id, target) {
            Ok(ip) => ip,
            Err(e) => return Ok((false, e)),
        };

        let mut lines = vec![format!(
            "traceroute to {} ({}), 12 hops max",
            target,
            format_ipv4(dst_ip)
        )];
        let mut reached = false;

        for ttl in 1u8..=12 {
            self.tracker.trace_reply = None;
            self.tracker.trace_sent_at = self.sim_time_us.max(1);
            let icmp = IcmpPacket::echo_request(0x5555, ttl as u16, b"TRACEROUTE".to_vec());
            let ip_id = self.stacks.entry(node_id.to_string()).or_default().alloc_ip_id();
            let pkt = Ipv4Packet {
                id: ip_id,
                df: false,
                mf: false,
                frag_offset: 0,
                ttl,
                proto: IP_PROTO_ICMP,
                src_ip: ZERO_IP,
                dst_ip,
                payload: icmp.encode(),
            };
            if let Err(e) = self.send_local_ipv4(node_id, pkt) {
                return Ok((false, e));
            }
            self.run_until_idle(250);
            if let Some((is_dst, rip, rtt_us)) = self.tracker.trace_reply {
                lines.push(format!(
                    " {:>2}  {:<16} {:.2} ms{}",
                    ttl,
                    format_ipv4(rip),
                    (rtt_us as f64) / 1000.0,
                    if is_dst { "  [到达目标]" } else { "  (ICMP Time Exceeded)" }
                ));
                if is_dst {
                    reached = true;
                    break;
                }
            } else {
                lines.push(format!(" {:>2}  * * *  (超时)", ttl));
            }
            self.sim_time_us += 20_000;
        }
        Ok((reached, lines.join("\n")))
    }

    fn exec_curl(&mut self, node_id: &str, args: &[&str]) -> Result<(bool, String), String> {
        let raw_url = args
            .first()
            .copied()
            .ok_or_else(|| "用法: curl http://<域名或IP>[:端口][/路径]".to_string())?;
        let stripped = raw_url
            .strip_prefix("http://")
            .or_else(|| raw_url.strip_prefix("https://"))
            .unwrap_or(raw_url);
        let (host_port, path) = match stripped.split_once('/') {
            Some((hp, rest)) => (hp, format!("/{rest}")),
            None => (stripped, "/".to_string()),
        };
        let (host, port) = match host_port.split_once(':') {
            Some((h, p)) => (h, p.parse::<u16>().unwrap_or(80)),
            None => (host_port, 80),
        };

        let dst_ip = match self.resolve_target_host(node_id, host) {
            Ok(ip) => ip,
            Err(e) => return Ok((false, e)),
        };

        self.exec_tcp_client(
            node_id,
            dst_ip,
            port,
            TcpAppRole::HttpClient {
                host: host.to_string(),
                path,
                request_sent: false,
            },
        )
    }

    fn exec_echo_client(&mut self, node_id: &str, args: &[&str]) -> Result<(bool, String), String> {
        if args.len() < 3 {
            return Err("用法: echo <IP或域名> <端口> <发送内容>".into());
        }
        let host = args[0];
        let port = args[1]
            .parse::<u16>()
            .map_err(|_| format!("无效端口: {}", args[1]))?;
        let message = args[2..].join(" ");
        let dst_ip = match self.resolve_target_host(node_id, host) {
            Ok(ip) => ip,
            Err(e) => return Ok((false, e)),
        };

        self.exec_tcp_client(
            node_id,
            dst_ip,
            port,
            TcpAppRole::EchoClient {
                message,
                request_sent: false,
            },
        )
    }

    fn exec_tcp_client(
        &mut self,
        node_id: &str,
        dst_ip: [u8; 4],
        dst_port: u16,
        role: TcpAppRole,
    ) -> Result<(bool, String), String> {
        let node = self
            .node_clone(node_id)
            .ok_or_else(|| format!("节点不存在: {node_id}"))?;
        let route = lookup_route(&node, dst_ip)
            .ok_or_else(|| format!("目标网络不可达: {}", format_ipv4(dst_ip)))?;
        let src_ip = route.out_src_ip;

        let (sock_id, sport, iss) = {
            let stack = self.stacks.entry(node_id.to_string()).or_default();
            let sid = stack.alloc_sock_id();
            let sp = stack.alloc_port();
            let iss = 1000 + (sid as u32) * 1000;
            stack.tcp_sockets.push(TcpSocket {
                id: sid,
                local_ip: src_ip,
                local_port: sp,
                remote_ip: dst_ip,
                remote_port: dst_port,
                state: TcpState::SynSent,
                iss,
                irs: 0,
                snd_una: iss,
                snd_nxt: iss,
                snd_wnd: 65535,
                rcv_nxt: 0,
                rcv_wnd: 65535,
                cwnd: 2920,
                ssthresh: 65535,
                retransmits: 0,
                unacked: Vec::new(),
                rx_buf: Vec::new(),
                role,
                app_done: false,
            });
            (sid, sp, iss)
        };

        self.tracker.tcp_client_sock_id = Some(sock_id);
        self.tracker.tcp_client_response.clear();
        self.tracker.tcp_client_refused = false;

        let syn = TcpSegment {
            src_port: sport,
            dst_port,
            seq: iss,
            ack: 0,
            flags: TCP_SYN,
            window: 65535,
            mss: Some(1460),
            payload: Vec::new(),
        };
        self.enqueue_and_send_tcp(node_id, sock_id, src_ip, dst_ip, syn);
        self.run_until_idle(600);

        if self.tracker.tcp_client_refused {
            return Ok((
                false,
                format!(
                    "TCP Connection Refused (收到 RST): {}:{}",
                    format_ipv4(dst_ip),
                    dst_port
                ),
            ));
        }

        if self.tracker.tcp_client_response.is_empty() {
            return Ok((
                false,
                format!(
                    "TCP 连接超时无响应: {}:{}（请检查目标服务是否开启或链路/防火墙拦截）",
                    format_ipv4(dst_ip),
                    dst_port
                ),
            ));
        }

        let resp_str = String::from_utf8_lossy(&self.tracker.tcp_client_response).to_string();
        Ok((true, resp_str))
    }

    fn exec_dhcp_renew(&mut self, node_id: &str) -> Result<(bool, String), String> {
        let node = self
            .node_clone(node_id)
            .ok_or_else(|| format!("节点不存在: {node_id}"))?;
        let nic = node
            .nics
            .first()
            .ok_or_else(|| "主机缺少网卡".to_string())?;
        let my_mac = parse_mac(&nic.mac).unwrap_or([0x02, 0, 0, 0, 0, 9]);
        let ip_id = self.stacks.entry(node_id.to_string()).or_default().alloc_ip_id();

        let discover = DhcpMessage {
            msg_type: DhcpMsgType::Discover,
            xid: 0x4080_0001 + (ip_id as u32),
            client_mac: my_mac,
            yiaddr: ZERO_IP,
            siaddr: ZERO_IP,
            subnet_mask: ZERO_IP,
            gateway: ZERO_IP,
            dns_server: ZERO_IP,
        };
        let udp = UdpPacket {
            src_port: 68,
            dst_port: 67,
            payload: discover.encode(),
        };
        let pkt = Ipv4Packet {
            id: ip_id,
            df: false,
            mf: false,
            frag_offset: 0,
            ttl: 64,
            proto: IP_PROTO_UDP,
            src_ip: ZERO_IP,
            dst_ip: BROADCAST_IP,
            payload: udp.encode(ZERO_IP, BROADCAST_IP),
        };
        self.send_ipv4_on_nic(node_id, &nic.id, BROADCAST_IP, pkt, None);
        self.run_until_idle(200);

        match self.tracker.dhcp_done {
            Some((ip, mask, gw, dns)) => Ok((
                true,
                format!(
                    "DHCP 租约分配成功 (DISCOVER -> OFFER -> REQUEST -> ACK):\n  IP     : {}\n  Mask   : {}\n  Gateway: {}\n  DNS    : {}",
                    format_ipv4(ip),
                    format_ipv4(mask),
                    format_ipv4(gw),
                    format_ipv4(dns)
                ),
            )),
            None => Ok((false, "DHCP 请求超时：局域网内未检测到 DHCP 服务器。".into())),
        }
    }

    // =========================================================================
    // Inspection, Snapshots & Standard libpcap (.pcap) Export
    // =========================================================================

    pub fn inspect_node(&self, node_id: &str) -> Result<NodeInspectSnapshot, String> {
        let node = self
            .node_clone(node_id)
            .ok_or_else(|| format!("节点不存在: {node_id}"))?;
        let sat_table = self
            .switches
            .get(node_id)
            .map(|s| s.sat_views())
            .unwrap_or_default();
        let arp_table = self
            .stacks
            .get(node_id)
            .map(|s| s.arp_views())
            .unwrap_or_default();
        let nat_table = self
            .nats
            .get(node_id)
            .map(|n| n.views())
            .unwrap_or_default();
        let tcp_sockets = self
            .stacks
            .get(node_id)
            .map(|s| s.tcp_sockets.iter().map(TcpSocket::to_view).collect())
            .unwrap_or_default();
        let mut log_lines = self
            .switches
            .get(node_id)
            .map(|s| s.logs.clone())
            .unwrap_or_default();
        if let Some(st) = self.stacks.get(node_id) {
            log_lines.extend(st.logs.clone());
        }

        Ok(NodeInspectSnapshot {
            node_id: node.id,
            name: node.name,
            kind: node.kind,
            nics: node.nics,
            default_gateway: node.default_gateway,
            dns_server: node.dns_server,
            sat_table,
            arp_table,
            routes: node.routes,
            nat_table,
            tcp_sockets,
            log_lines,
        })
    }

    pub fn snapshot(&self) -> NetSessionSnapshot {
        NetSessionSnapshot {
            topology: self.topology.clone(),
            sim_time_us: self.sim_time_us,
            pending_events: self.events.len(),
            total_frames: self.traces.len(),
            traces: self.traces.clone(),
        }
    }

    /// Exports captured raw Ethernet II frames (all, per-link, or per-node) as a standard `.pcap` binary buffer.
    pub fn export_pcap(&self, link_id: Option<&str>, node_id: Option<&str>) -> Vec<u8> {
        let frames: Vec<(u64, &[u8])> = self
            .traces
            .iter()
            .filter(|t| {
                if let Some(lid) = link_id {
                    if t.link_id != lid {
                        return false;
                    }
                }
                if let Some(nid) = node_id {
                    if t.from_node_id != nid && t.to_node_id != nid {
                        return false;
                    }
                }
                true
            })
            .map(|t| (t.depart_us, t.raw_bytes.as_slice()))
            .collect();
        encode_libpcap(&frames)
    }
}
