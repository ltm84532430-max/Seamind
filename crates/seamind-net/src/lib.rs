pub mod presets;
pub mod router;
pub mod sim;
pub mod stack;
pub mod switch;
pub mod topology;
pub mod wire;

pub use presets::builtin_net_presets;
pub use sim::NetSession;
pub use topology::*;

#[cfg(test)]
mod tests {
    use super::*;
    use crate::wire::*;

    #[test]
    fn rfc_wire_codecs_and_checksums_roundtrip() {
        let sip = [192, 168, 1, 2];
        let dip = [192, 168, 2, 2];
        let tcp = TcpSegment {
            src_port: 51023,
            dst_port: 80,
            seq: 1001,
            ack: 2002,
            flags: TCP_SYN | TCP_ACK,
            window: 65535,
            mss: Some(1460),
            payload: b"GET / HTTP/1.1\r\n\r\n".to_vec(),
        };
        let tcp_bytes = tcp.encode(sip, dip);
        assert_eq!(transport_checksum(sip, dip, IP_PROTO_TCP, &tcp_bytes), 0);
        let decoded_tcp = TcpSegment::decode(&tcp_bytes, sip, dip).unwrap();
        assert_eq!(decoded_tcp, tcp);

        let ip = Ipv4Packet {
            id: 42,
            df: false,
            mf: false,
            frag_offset: 0,
            ttl: 64,
            proto: IP_PROTO_TCP,
            src_ip: sip,
            dst_ip: dip,
            payload: tcp_bytes,
        };
        let ip_bytes = ip.encode();
        assert_eq!(internet_checksum(&ip_bytes[..20]), 0);
        let decoded_ip = Ipv4Packet::decode(&ip_bytes).unwrap();
        assert_eq!(decoded_ip, ip);

        let dns = DnsMessage {
            id: 0x1234,
            is_response: true,
            rcode: 0,
            qname: "www.seamind.lab".into(),
            answer_ip: Some([192, 168, 2, 2]),
        };
        let dns_bytes = dns.encode();
        let decoded_dns = DnsMessage::decode(&dns_bytes).unwrap();
        assert_eq!(decoded_dns, dns);
    }

    #[test]
    fn two_lan_mini_internet_dns_arp_router_mac_rewrite_ttl_and_http_echo() {
        let mut sess = NetSession::new(presets::preset_mini_internet_two_lan());

        // 1. Full end-to-end curl by domain name: ARP -> DNS:53 -> Router L3 -> TCP 3-way -> HTTP 200 -> 4-way FIN!
        let res = sess.run_command("pc_a", "curl http://www.seamind.lab/").unwrap();
        assert!(res.ok, "curl failed: {}", res.stdout);
        assert!(res.stdout.contains("HTTP/1.1 200 OK"));
        assert!(res.stdout.contains("Seamind Mini-Internet"));

        // Verify DNS query & response occurred on the wire
        assert!(res.new_traces.iter().any(|t| t.protocol == "DNS" && t.info.contains("www.seamind.lab")));
        // Verify ARP resolved gateway MAC
        assert!(res.new_traces.iter().any(|t| t.protocol == "ARP"));
        // Verify Router MAC rewrite & TTL decrement (64 -> 63) while keeping IP end-to-end unchanged!
        let in_r1 = res
            .new_traces
            .iter()
            .find(|t| {
                t.protocol == "HTTP"
                    && t.to_node_id == "r1"
                    && t.src_ip.as_deref() == Some("192.168.1.2")
                    && t.dst_ip.as_deref() == Some("192.168.2.2")
            })
            .expect("HTTP GET entering R1");
        let out_r1 = res
            .new_traces
            .iter()
            .find(|t| {
                t.protocol == "HTTP"
                    && t.from_node_id == "r1"
                    && t.src_ip.as_deref() == Some("192.168.1.2")
                    && t.dst_ip.as_deref() == Some("192.168.2.2")
            })
            .expect("HTTP GET leaving R1");
        assert_eq!(in_r1.ttl, Some(64));
        assert_eq!(out_r1.ttl, Some(63));
        assert_ne!(in_r1.src_mac, out_r1.src_mac);
        assert_ne!(in_r1.dst_mac, out_r1.dst_mac);

        // 2. Echo server on port 55555 via domain name
        let echo_res = sess
            .run_command("pc_a", "echo echo.seamind.lab 55555 hello_filius")
            .unwrap();
        assert!(echo_res.ok, "echo failed: {}", echo_res.stdout);
        assert!(echo_res.stdout.contains("hello_filius"));

        // 3. Switch A must have learned both PC-A and Router eth0 MACs in its SAT
        let sw_a = sess.inspect_node("sw_a").unwrap();
        assert!(sw_a.sat_table.iter().any(|e| e.mac == "02:00:01:00:00:02"));
        assert!(sw_a.sat_table.iter().any(|e| e.mac == "02:11:00:00:01:01"));
    }

    #[test]
    fn multihop_traceroute_and_real_ipv4_mtu_fragmentation_reassembly() {
        let mut sess = NetSession::new(presets::preset_multihop_traceroute_mtu());

        // 1. Real 3-router traceroute (TTL 1 -> R1, TTL 2 -> R2, TTL 3 -> R3, TTL 4 -> dst_srv)
        let tr = sess.run_command("src_pc", "traceroute 10.0.4.2").unwrap();
        assert!(tr.ok, "traceroute failed: {}", tr.stdout);
        assert!(tr.stdout.contains("10.0.1.1"));
        assert!(tr.stdout.contains("10.0.2.2"));
        assert!(tr.stdout.contains("10.0.3.2"));
        assert!(tr.stdout.contains("10.0.4.2"));

        // 2. Real IPv4 fragmentation across R1->R2 MTU=576 link and full reassembly at dst_srv!
        let ping_big = sess.run_command("src_pc", "ping -c 1 -s 1200 10.0.4.2").unwrap();
        assert!(ping_big.ok, "fragmented ping failed: {}", ping_big.stdout);
        assert!(ping_big.stdout.contains("1 received, 0% packet loss"));
        let frags_on_576: Vec<_> = ping_big
            .new_traces
            .iter()
            .filter(|t| t.link_id == "l_mtu576" && t.status == FrameStatus::Fragmented)
            .collect();
        // 1208B ICMP payload / 552B max fragment payload = 3 fragments each way (6 total)!
        assert!(frags_on_576.len() >= 6, "expected >=6 fragments on MTU=576 link, got {}", frags_on_576.len());
    }

    #[test]
    fn home_nat_gateway_translates_private_to_public_and_back() {
        let mut sess = NetSession::new(presets::preset_home_nat_gateway());
        let res = sess.run_command("lan_pc1", "curl http://198.51.100.80/").unwrap();
        assert!(res.ok, "NAT curl failed: {}", res.stdout);
        assert!(res.stdout.contains("NAT PAT Traversal OK"));

        // WAN trace must carry NAT WAN public IP 203.0.113.10 instead of private 192.168.10.2!
        let wan_http = res
            .new_traces
            .iter()
            .find(|t| t.link_id == "l_wan" && t.protocol == "HTTP")
            .expect("HTTP on WAN link");
        assert_eq!(wan_http.src_ip.as_deref(), Some("203.0.113.10"));
        let gw_info = sess.inspect_node("nat_gw").unwrap();
        assert!(!gw_info.nat_table.is_empty());
        assert_eq!(gw_info.nat_table[0].lan_ip, "192.168.10.2");
        assert_eq!(gw_info.nat_table[0].wan_ip, "203.0.113.10");
    }

    #[test]
    fn lossy_wan_triggers_tcp_rto_retransmission_and_still_delivers() {
        let mut sess = NetSession::new(presets::preset_lossy_tcp_retransmit());
        let res = sess.run_command("cli", "curl http://10.2.0.2/").unwrap();
        assert!(res.ok, "lossy curl failed: {}", res.stdout);
        assert!(res.stdout.contains("Reliable TCP Over Lossy WAN"));

        let drops = res
            .new_traces
            .iter()
            .filter(|t| t.status == FrameStatus::DroppedLoss)
            .count();
        assert!(drops > 0, "expected packet drops on 30% lossy link");
        let cli_info = sess.inspect_node("cli").unwrap();
        let srv_info = sess.inspect_node("srv").unwrap();
        let total_retx: u32 = cli_info
            .tcp_sockets
            .iter()
            .chain(srv_info.tcp_sockets.iter())
            .map(|s| s.retransmits)
            .sum();
        assert!(total_retx > 0, "expected TCP RTO retransmission on dropped packets");
    }

    #[test]
    fn dhcp_dora_leases_ip_and_switch_learns_macs() {
        let mut sess = NetSession::new(presets::preset_switch_arp_dhcp());
        let dhcp = sess.run_command("pc_new", "dhcp renew").unwrap();
        assert!(dhcp.ok, "dhcp renew failed: {}", dhcp.stdout);
        assert!(dhcp.stdout.contains("192.168.50.100"));

        // Now PC-New can ping PC-2!
        let p = sess.run_command("pc_new", "ping -c 1 192.168.50.2").unwrap();
        assert!(p.ok, "ping after DHCP failed: {}", p.stdout);
        assert!(p.stdout.contains("1 received"));

        let sw = sess.inspect_node("sw_1").unwrap();
        assert_eq!(sw.sat_table.len(), 3); // pc_new + pc_2 + srv_dhcp
    }

    #[test]
    fn libpcap_export_produces_valid_wireshark_pcap_binary() {
        let mut sess = NetSession::new(presets::preset_mini_internet_two_lan());
        let res = sess.run_command("pc_a", "ping -c 1 192.168.2.2").unwrap();
        assert!(res.ok);

        let pcap = sess.export_pcap(None, None);
        assert!(pcap.len() > 24);
        // Verify libpcap little-endian magic 0xa1b2c3d4 and LINKTYPE_ETHERNET (1)
        assert_eq!(u32::from_le_bytes([pcap[0], pcap[1], pcap[2], pcap[3]]), 0xa1b2c3d4);
        assert_eq!(u32::from_le_bytes([pcap[20], pcap[21], pcap[22], pcap[23]]), 1);

        // Parse packet records out of the PCAP and verify every single one decodes as a valid Ethernet II frame!
        let mut off = 24usize;
        let mut count = 0usize;
        while off + 16 <= pcap.len() {
            let incl_len = u32::from_le_bytes([
                pcap[off + 8],
                pcap[off + 9],
                pcap[off + 10],
                pcap[off + 11],
            ]) as usize;
            off += 16;
            assert!(off + incl_len <= pcap.len());
            let eth = EthFrame::decode(&pcap[off..off + incl_len]).expect("valid Ethernet II frame");
            assert!(eth.ethertype == ETHERTYPE_ARP || eth.ethertype == ETHERTYPE_IPV4);
            off += incl_len;
            count += 1;
        }
        assert!(count >= 4, "expected at least 4 frames in PCAP, got {count}");
    }
}
