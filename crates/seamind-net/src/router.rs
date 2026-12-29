use crate::topology::{DeviceKind, FirewallAction, NatEntryView, NetNode};
use crate::wire::{
    format_ipv4, fragment_ipv4_packet, ipv4_to_u32, parse_ipv4, same_subnet, IcmpPacket,
    Ipv4Packet, TcpSegment, UdpPacket, IP_PROTO_ICMP, IP_PROTO_TCP, IP_PROTO_UDP,
};

#[derive(Debug, Clone)]
pub struct RouteMatch {
    pub out_nic_id: String,
    pub out_src_ip: [u8; 4],
    pub next_hop_ip: Option<[u8; 4]>,
}

#[derive(Debug, Clone)]
pub struct NatEntry {
    pub proto: u8,
    pub lan_ip: [u8; 4],
    pub lan_port: u16,
    pub wan_ip: [u8; 4],
    pub wan_port: u16,
    pub remote_ip: [u8; 4],
    pub remote_port: u16,
    pub last_active_us: u64,
}

#[derive(Debug, Clone)]
pub struct NatState {
    pub entries: Vec<NatEntry>,
    pub next_port: u16,
}

impl Default for NatState {
    fn default() -> Self {
        Self {
            entries: Vec::new(),
            next_port: 40000,
        }
    }
}

impl NatState {
    pub fn views(&self) -> Vec<NatEntryView> {
        self.entries
            .iter()
            .map(|e| NatEntryView {
                proto: match e.proto {
                    IP_PROTO_TCP => "TCP".into(),
                    IP_PROTO_UDP => "UDP".into(),
                    IP_PROTO_ICMP => "ICMP".into(),
                    p => format!("{p}"),
                },
                lan_ip: format_ipv4(e.lan_ip),
                lan_port: e.lan_port,
                wan_ip: format_ipv4(e.wan_ip),
                wan_port: e.wan_port,
                remote_ip: format_ipv4(e.remote_ip),
                remote_port: e.remote_port,
            })
            .collect()
    }

    pub fn translate_outbound(
        &mut self,
        pkt: &mut Ipv4Packet,
        wan_ip: [u8; 4],
        now_us: u64,
    ) -> bool {
        let (lan_port, remote_port) = match extract_ports(pkt) {
            Some(p) => p,
            None => return false,
        };
        let proto = pkt.proto;
        let lan_ip = pkt.src_ip;
        let remote_ip = pkt.dst_ip;

        let wan_port = if let Some(existing) = self.entries.iter_mut().find(|e| {
            e.proto == proto
                && e.lan_ip == lan_ip
                && e.lan_port == lan_port
                && e.remote_ip == remote_ip
                && e.remote_port == remote_port
        }) {
            existing.last_active_us = now_us;
            existing.wan_port
        } else {
            let allocated = self.next_port;
            self.next_port = self.next_port.wrapping_add(1).max(40000);
            self.entries.push(NatEntry {
                proto,
                lan_ip,
                lan_port,
                wan_ip,
                wan_port: allocated,
                remote_ip,
                remote_port,
                last_active_us: now_us,
            });
            allocated
        };

        rewrite_src_endpoint(pkt, wan_ip, wan_port)
    }

    pub fn translate_inbound(&mut self, pkt: &mut Ipv4Packet, now_us: u64) -> bool {
        let (_, dst_port) = match extract_ports(pkt) {
            Some(p) => p,
            None => return false,
        };
        let proto = pkt.proto;
        let Some(entry) = self
            .entries
            .iter_mut()
            .find(|e| e.proto == proto && e.wan_port == dst_port)
        else {
            return false;
        };
        entry.last_active_us = now_us;
        let lan_ip = entry.lan_ip;
        let lan_port = entry.lan_port;
        rewrite_dst_endpoint(pkt, lan_ip, lan_port)
    }
}

fn extract_ports(pkt: &Ipv4Packet) -> Option<(u16, u16)> {
    match pkt.proto {
        IP_PROTO_TCP => {
            let tcp = TcpSegment::decode(&pkt.payload, pkt.src_ip, pkt.dst_ip)?;
            Some((tcp.src_port, tcp.dst_port))
        }
        IP_PROTO_UDP => {
            let udp = UdpPacket::decode(&pkt.payload, pkt.src_ip, pkt.dst_ip)?;
            Some((udp.src_port, udp.dst_port))
        }
        IP_PROTO_ICMP => {
            let icmp = IcmpPacket::decode(&pkt.payload)?;
            Some((icmp.id, icmp.id))
        }
        _ => None,
    }
}

fn rewrite_src_endpoint(pkt: &mut Ipv4Packet, new_ip: [u8; 4], new_port: u16) -> bool {
    match pkt.proto {
        IP_PROTO_TCP => {
            let Some(mut tcp) = TcpSegment::decode(&pkt.payload, pkt.src_ip, pkt.dst_ip) else {
                return false;
            };
            pkt.src_ip = new_ip;
            tcp.src_port = new_port;
            pkt.payload = tcp.encode(pkt.src_ip, pkt.dst_ip);
            true
        }
        IP_PROTO_UDP => {
            let Some(mut udp) = UdpPacket::decode(&pkt.payload, pkt.src_ip, pkt.dst_ip) else {
                return false;
            };
            pkt.src_ip = new_ip;
            udp.src_port = new_port;
            pkt.payload = udp.encode(pkt.src_ip, pkt.dst_ip);
            true
        }
        IP_PROTO_ICMP => {
            let Some(mut icmp) = IcmpPacket::decode(&pkt.payload) else {
                return false;
            };
            pkt.src_ip = new_ip;
            icmp.id = new_port;
            pkt.payload = icmp.encode();
            true
        }
        _ => false,
    }
}

fn rewrite_dst_endpoint(pkt: &mut Ipv4Packet, new_ip: [u8; 4], new_port: u16) -> bool {
    match pkt.proto {
        IP_PROTO_TCP => {
            let Some(mut tcp) = TcpSegment::decode(&pkt.payload, pkt.src_ip, pkt.dst_ip) else {
                return false;
            };
            pkt.dst_ip = new_ip;
            tcp.dst_port = new_port;
            pkt.payload = tcp.encode(pkt.src_ip, pkt.dst_ip);
            true
        }
        IP_PROTO_UDP => {
            let Some(mut udp) = UdpPacket::decode(&pkt.payload, pkt.src_ip, pkt.dst_ip) else {
                return false;
            };
            pkt.dst_ip = new_ip;
            udp.dst_port = new_port;
            pkt.payload = udp.encode(pkt.src_ip, pkt.dst_ip);
            true
        }
        IP_PROTO_ICMP => {
            let Some(mut icmp) = IcmpPacket::decode(&pkt.payload) else {
                return false;
            };
            pkt.dst_ip = new_ip;
            icmp.id = new_port;
            pkt.payload = icmp.encode();
            true
        }
        _ => false,
    }
}

/// Evaluates stateless Firewall ACL rules (first match wins; default Allow).
pub fn firewall_allows(node: &NetNode, pkt: &Ipv4Packet) -> bool {
    if node.firewall_rules.is_empty() {
        return true;
    }
    let dst_port = extract_ports(pkt).map(|(_, dp)| dp);
    for rule in &node.firewall_rules {
        let proto_match = match rule.proto.to_ascii_lowercase().as_str() {
            "any" | "*" => true,
            "tcp" => pkt.proto == IP_PROTO_TCP,
            "udp" => pkt.proto == IP_PROTO_UDP,
            "icmp" => pkt.proto == IP_PROTO_ICMP,
            _ => false,
        };
        if !proto_match {
            continue;
        }
        if !cidr_matches(&rule.src_cidr, pkt.src_ip) {
            continue;
        }
        if let Some(rp) = rule.dst_port {
            if dst_port != Some(rp) {
                continue;
            }
        }
        return rule.action == FirewallAction::Allow;
    }
    true
}

fn cidr_matches(cidr: &str, ip: [u8; 4]) -> bool {
    let trimmed = cidr.trim();
    if trimmed.is_empty() || trimmed == "*" || trimmed == "0.0.0.0/0" {
        return true;
    }
    if let Some((ip_s, plen_s)) = trimmed.split_once('/') {
        let Some(net) = parse_ipv4(ip_s) else {
            return false;
        };
        let Ok(plen) = plen_s.parse::<u32>() else {
            return false;
        };
        let mask: u32 = if plen == 0 {
            0
        } else if plen >= 32 {
            u32::MAX
        } else {
            !0u32 << (32 - plen)
        };
        (ipv4_to_u32(ip) & mask) == (ipv4_to_u32(net) & mask)
    } else {
        parse_ipv4(trimmed).map(|t| t == ip).unwrap_or(false)
    }
}

/// Longest-Prefix-Match (LPM) lookup across directly connected interfaces, static routes, and default gateway.
pub fn lookup_route(node: &NetNode, dst_ip: [u8; 4]) -> Option<RouteMatch> {
    let dst_u = ipv4_to_u32(dst_ip);
    let mut best: Option<(u32, u8, RouteMatch)> = None; // (prefix_len, metric, match)

    // 1. Directly connected NIC subnets
    for nic in &node.nics {
        let Some(ip) = nic.ip.as_deref().and_then(parse_ipv4) else {
            continue;
        };
        let mask = parse_ipv4(&nic.netmask).unwrap_or([255, 255, 255, 0]);
        if same_subnet(ip, dst_ip, mask) {
            let plen = ipv4_to_u32(mask).count_ones();
            let candidate = RouteMatch {
                out_nic_id: nic.id.clone(),
                out_src_ip: ip,
                next_hop_ip: None,
            };
            if best.as_ref().map(|(bp, bm, _)| (plen, 0u8) > (*bp, u8::MAX - *bm)).unwrap_or(true) {
                best = Some((plen, 0, candidate));
            }
        }
    }

    // 2. Explicit static / default routes on routers/hosts
    for rt in &node.routes {
        let Some(dest) = parse_ipv4(&rt.dest) else {
            continue;
        };
        let Some(mask) = parse_ipv4(&rt.mask) else {
            continue;
        };
        let mask_u = ipv4_to_u32(mask);
        if (dst_u & mask_u) != (ipv4_to_u32(dest) & mask_u) {
            continue;
        }
        let Some(nic) = node.nics.iter().find(|n| n.id == rt.nic_id) else {
            continue;
        };
        let Some(src_ip) = nic.ip.as_deref().and_then(parse_ipv4) else {
            continue;
        };
        let plen = mask_u.count_ones();
        let next_hop = rt.next_hop.as_deref().and_then(parse_ipv4);
        let better = match &best {
            None => true,
            Some((bp, bm, _)) => plen > *bp || (plen == *bp && rt.metric < *bm),
        };
        if better {
            best = Some((
                plen,
                rt.metric,
                RouteMatch {
                    out_nic_id: nic.id.clone(),
                    out_src_ip: src_ip,
                    next_hop_ip: next_hop,
                },
            ));
        }
    }

    // 3. Fallback default gateway (typical for Host / Server / NatGateway)
    if best.is_none() {
        if let Some(gw) = node.default_gateway.as_deref().and_then(parse_ipv4) {
            for nic in &node.nics {
                let Some(ip) = nic.ip.as_deref().and_then(parse_ipv4) else {
                    continue;
                };
                let mask = parse_ipv4(&nic.netmask).unwrap_or([255, 255, 255, 0]);
                if same_subnet(ip, gw, mask) {
                    best = Some((
                        0,
                        10,
                        RouteMatch {
                            out_nic_id: nic.id.clone(),
                            out_src_ip: ip,
                            next_hop_ip: Some(gw),
                        },
                    ));
                    break;
                }
            }
        }
    }

    best.map(|(_, _, m)| m)
}

#[derive(Debug, Clone)]
pub enum RouterOutcome {
    DeliverLocal(Ipv4Packet),
    Forward {
        out_nic_id: String,
        next_hop_ip: [u8; 4],
        packets: Vec<Ipv4Packet>,
        fragmented: bool,
        nat_applied: bool,
    },
    DropAcl,
    DropTtl {
        reply_nic_id: String,
        icmp_reply: Ipv4Packet,
    },
    DropNoRoute {
        reply_nic_id: String,
        icmp_reply: Ipv4Packet,
    },
    DropMtu {
        reply_nic_id: String,
        icmp_reply: Ipv4Packet,
    },
}

/// Executes L3 forwarding on a `Router` or `NatGateway`, including NAT/PAT, ACL, TTL-1, ICMP errors, and MTU fragmentation.
pub fn process_router_forwarding<F>(
    node: &NetNode,
    in_nic_id: &str,
    mut pkt: Ipv4Packet,
    get_out_mtu: F,
    nat_state: Option<&mut NatState>,
    now_us: u64,
) -> RouterOutcome
where
    F: Fn(&str) -> u16,
{
    let in_nic = node.nics.iter().find(|n| n.id == in_nic_id);
    let in_nic_ip = in_nic
        .and_then(|n| n.ip.as_deref())
        .and_then(parse_ipv4)
        .unwrap_or([0, 0, 0, 0]);
    let in_is_wan = in_nic.map(|n| n.is_wan).unwrap_or(false);

    // 1. Check inbound NAT reverse translation (WAN -> LAN) BEFORE local delivery check
    let mut nat_applied = false;
    let mut nat_ref = nat_state;
    if node.kind == DeviceKind::NatGateway && in_is_wan {
        if let Some(ns) = nat_ref.as_deref_mut() {
            if ns.translate_inbound(&mut pkt, now_us) {
                nat_applied = true;
            }
        }
    }

    // 2. If addressed directly to one of our own NIC IPs (and not NAT-translated to LAN), deliver locally
    if !nat_applied
        && node
            .nics
            .iter()
            .filter_map(|n| n.ip.as_deref().and_then(parse_ipv4))
            .any(|ip| ip == pkt.dst_ip)
    {
        return RouterOutcome::DeliverLocal(pkt);
    }

    // 3. Firewall ACL filter
    if !firewall_allows(node, &pkt) {
        return RouterOutcome::DropAcl;
    }

    // 4. TTL check (RFC 792 Type 11 Code 0 Time Exceeded -> real traceroute!)
    if pkt.ttl <= 1 {
        let orig_bytes = pkt.encode();
        let icmp = IcmpPacket::time_exceeded(&orig_bytes);
        let reply = Ipv4Packet {
            id: pkt.id.wrapping_add(1),
            df: false,
            mf: false,
            frag_offset: 0,
            ttl: 64,
            proto: IP_PROTO_ICMP,
            src_ip: in_nic_ip,
            dst_ip: pkt.src_ip,
            payload: icmp.encode(),
        };
        return RouterOutcome::DropTtl {
            reply_nic_id: in_nic_id.to_string(),
            icmp_reply: reply,
        };
    }

    pkt.ttl -= 1;

    // 5. Longest-Prefix-Match route lookup
    let Some(route) = lookup_route(node, pkt.dst_ip) else {
        let orig_bytes = pkt.encode();
        let icmp = IcmpPacket::dest_unreachable(0, &orig_bytes);
        let reply = Ipv4Packet {
            id: pkt.id.wrapping_add(1),
            df: false,
            mf: false,
            frag_offset: 0,
            ttl: 64,
            proto: IP_PROTO_ICMP,
            src_ip: in_nic_ip,
            dst_ip: pkt.src_ip,
            payload: icmp.encode(),
        };
        return RouterOutcome::DropNoRoute {
            reply_nic_id: in_nic_id.to_string(),
            icmp_reply: reply,
        };
    };

    // 6. Outbound NAT translation (LAN -> WAN)
    let out_is_wan = node
        .nics
        .iter()
        .find(|n| n.id == route.out_nic_id)
        .map(|n| n.is_wan)
        .unwrap_or(false);
    if node.kind == DeviceKind::NatGateway && !in_is_wan && out_is_wan {
        if let Some(ns) = nat_ref {
            if ns.translate_outbound(&mut pkt, route.out_src_ip, now_us) {
                nat_applied = true;
            }
        }
    }

    // 7. Outgoing link MTU check -> real RFC 791 IPv4 fragmentation!
    let mtu = get_out_mtu(&route.out_nic_id);
    let next_hop_ip = route.next_hop_ip.unwrap_or(pkt.dst_ip);
    if pkt.total_len() > mtu as usize {
        match fragment_ipv4_packet(&pkt, mtu) {
            Ok(frags) => RouterOutcome::Forward {
                out_nic_id: route.out_nic_id,
                next_hop_ip,
                packets: frags,
                fragmented: true,
                nat_applied,
            },
            Err(_) => {
                let orig_bytes = pkt.encode();
                let icmp = IcmpPacket::dest_unreachable(4, &orig_bytes); // Frag needed
                let reply = Ipv4Packet {
                    id: pkt.id.wrapping_add(1),
                    df: false,
                    mf: false,
                    frag_offset: 0,
                    ttl: 64,
                    proto: IP_PROTO_ICMP,
                    src_ip: in_nic_ip,
                    dst_ip: pkt.src_ip,
                    payload: icmp.encode(),
                };
                RouterOutcome::DropMtu {
                    reply_nic_id: in_nic_id.to_string(),
                    icmp_reply: reply,
                }
            }
        }
    } else {
        RouterOutcome::Forward {
            out_nic_id: route.out_nic_id,
            next_hop_ip,
            packets: vec![pkt],
            fragmented: false,
            nat_applied,
        }
    }
}
