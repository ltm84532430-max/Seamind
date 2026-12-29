use crate::topology::{
    DeviceKind, DnsRecord, NetLink, NetNode, NetTopology, NicConfig, RouteEntry, ServiceConfig,
};

fn nic(id: &str, name: &str, mac: &str, ip: Option<&str>, mask: &str, is_wan: bool) -> NicConfig {
    NicConfig {
        id: id.into(),
        name: name.into(),
        mac: mac.into(),
        ip: ip.map(String::from),
        netmask: mask.into(),
        is_wan,
    }
}

fn link(
    id: &str,
    a_node: &str,
    a_nic: &str,
    b_node: &str,
    b_nic: &str,
    latency_ms: u32,
    loss_rate: f32,
    mtu: u16,
) -> NetLink {
    NetLink {
        id: id.into(),
        a_node_id: a_node.into(),
        a_nic_id: a_nic.into(),
        b_node_id: b_node.into(),
        b_nic_id: b_nic.into(),
        latency_ms,
        bandwidth_mbps: 100,
        loss_rate,
        mtu,
        up: true,
    }
}

/// 1. Classic Filius Two-LAN Mini-Internet (exact topology: PC-A/B/C <-> SW-A <-> Router <-> SW-B <-> Web:80 / DNS:53 / Echo:55555)
pub fn preset_mini_internet_two_lan() -> NetTopology {
    NetTopology {
        id: "mini-internet-two-lan".into(),
        name: "双网段微型互联网 (Web + DNS + Echo:55555)".into(),
        description: "经典 Filius 拓扑：在 PC-A 终端运行 curl http://www.seamind.lab 或 echo 192.168.2.4 55555 hello，亲眼观察 ARP、交换机 MAC 自学习、路由器换头 TTL-1、DNS 查询与 TCP 握手。".into(),
        nodes: vec![
            NetNode {
                id: "pc_a".into(),
                name: "PC-A".into(),
                kind: DeviceKind::Host,
                x: 60,
                y: 60,
                nics: vec![nic("eth0", "eth0", "02:00:01:00:00:02", Some("192.168.1.2"), "255.255.255.0", false)],
                default_gateway: Some("192.168.1.1".into()),
                dns_server: Some("192.168.2.3".into()),
                routes: vec![],
                firewall_rules: vec![],
                services: ServiceConfig::default(),
            },
            NetNode {
                id: "pc_b".into(),
                name: "PC-B".into(),
                kind: DeviceKind::Host,
                x: 60,
                y: 185,
                nics: vec![nic("eth0", "eth0", "02:00:01:00:00:03", Some("192.168.1.3"), "255.255.255.0", false)],
                default_gateway: Some("192.168.1.1".into()),
                dns_server: Some("192.168.2.3".into()),
                routes: vec![],
                firewall_rules: vec![],
                services: ServiceConfig::default(),
            },
            NetNode {
                id: "pc_c".into(),
                name: "PC-C".into(),
                kind: DeviceKind::Host,
                x: 60,
                y: 310,
                nics: vec![nic("eth0", "eth0", "02:00:01:00:00:04", Some("192.168.1.4"), "255.255.255.0", false)],
                default_gateway: Some("192.168.1.1".into()),
                dns_server: Some("192.168.2.3".into()),
                routes: vec![],
                firewall_rules: vec![],
                services: ServiceConfig::default(),
            },
            NetNode {
                id: "sw_a".into(),
                name: "交换机 A".into(),
                kind: DeviceKind::Switch,
                x: 235,
                y: 185,
                nics: vec![
                    nic("p1", "Port 1", "02:aa:00:00:00:01", None, "255.255.255.0", false),
                    nic("p2", "Port 2", "02:aa:00:00:00:02", None, "255.255.255.0", false),
                    nic("p3", "Port 3", "02:aa:00:00:00:03", None, "255.255.255.0", false),
                    nic("p4", "Port 4", "02:aa:00:00:00:04", None, "255.255.255.0", false),
                ],
                default_gateway: None,
                dns_server: None,
                routes: vec![],
                firewall_rules: vec![],
                services: ServiceConfig::default(),
            },
            NetNode {
                id: "r1".into(),
                name: "路由器 R1".into(),
                kind: DeviceKind::Router,
                x: 410,
                y: 185,
                nics: vec![
                    nic("eth0", "eth0 (LAN-A)", "02:11:00:00:01:01", Some("192.168.1.1"), "255.255.255.0", false),
                    nic("eth1", "eth1 (LAN-B)", "02:11:00:00:02:01", Some("192.168.2.1"), "255.255.255.0", false),
                ],
                default_gateway: None,
                dns_server: None,
                routes: vec![],
                firewall_rules: vec![],
                services: ServiceConfig::default(),
            },
            NetNode {
                id: "sw_b".into(),
                name: "交换机 B".into(),
                kind: DeviceKind::Switch,
                x: 585,
                y: 185,
                nics: vec![
                    nic("p1", "Port 1", "02:bb:00:00:00:01", None, "255.255.255.0", false),
                    nic("p2", "Port 2", "02:bb:00:00:00:02", None, "255.255.255.0", false),
                    nic("p3", "Port 3", "02:bb:00:00:00:03", None, "255.255.255.0", false),
                    nic("p4", "Port 4", "02:bb:00:00:00:04", None, "255.255.255.0", false),
                ],
                default_gateway: None,
                dns_server: None,
                routes: vec![],
                firewall_rules: vec![],
                services: ServiceConfig::default(),
            },
            NetNode {
                id: "srv_web".into(),
                name: "Web 服务器".into(),
                kind: DeviceKind::Server,
                x: 755,
                y: 60,
                nics: vec![nic("eth0", "eth0", "02:00:02:00:00:02", Some("192.168.2.2"), "255.255.255.0", false)],
                default_gateway: Some("192.168.2.1".into()),
                dns_server: Some("192.168.2.3".into()),
                routes: vec![],
                firewall_rules: vec![],
                services: ServiceConfig {
                    http_enabled: true,
                    http_port: 80,
                    http_body: "<h1>Seamind Mini-Internet</h1><p>Served via real Rust TCP/IP stack!</p>".into(),
                    ..Default::default()
                },
            },
            NetNode {
                id: "srv_dns".into(),
                name: "DNS 服务器".into(),
                kind: DeviceKind::Server,
                x: 755,
                y: 185,
                nics: vec![nic("eth0", "eth0", "02:00:02:00:00:03", Some("192.168.2.3"), "255.255.255.0", false)],
                default_gateway: Some("192.168.2.1".into()),
                dns_server: None,
                routes: vec![],
                firewall_rules: vec![],
                services: ServiceConfig {
                    dns_enabled: true,
                    dns_records: vec![
                        DnsRecord { domain: "www.seamind.lab".into(), ip: "192.168.2.2".into() },
                        DnsRecord { domain: "web.lab".into(), ip: "192.168.2.2".into() },
                        DnsRecord { domain: "echo.seamind.lab".into(), ip: "192.168.2.4".into() },
                    ],
                    ..Default::default()
                },
            },
            NetNode {
                id: "srv_echo".into(),
                name: "Echo 服务器 :55555".into(),
                kind: DeviceKind::Server,
                x: 755,
                y: 310,
                nics: vec![nic("eth0", "eth0", "02:00:02:00:00:04", Some("192.168.2.4"), "255.255.255.0", false)],
                default_gateway: Some("192.168.2.1".into()),
                dns_server: Some("192.168.2.3".into()),
                routes: vec![],
                firewall_rules: vec![],
                services: ServiceConfig {
                    echo_enabled: true,
                    echo_port: 55555,
                    ..Default::default()
                },
            },
        ],
        links: vec![
            link("l_pca", "pc_a", "eth0", "sw_a", "p1", 2, 0.0, 1500),
            link("l_pcb", "pc_b", "eth0", "sw_a", "p2", 2, 0.0, 1500),
            link("l_pcc", "pc_c", "eth0", "sw_a", "p3", 2, 0.0, 1500),
            link("l_swa_r1", "sw_a", "p4", "r1", "eth0", 3, 0.0, 1500),
            link("l_r1_swb", "r1", "eth1", "sw_b", "p1", 3, 0.0, 1500),
            link("l_web", "sw_b", "p2", "srv_web", "eth0", 2, 0.0, 1500),
            link("l_dns", "sw_b", "p3", "srv_dns", "eth0", 2, 0.0, 1500),
            link("l_echo", "sw_b", "p4", "srv_echo", "eth0", 2, 0.0, 1500),
        ],
    }
}

/// 2. Home NAT/PAT Gateway (Private 192.168.10.0/24 <-> NAT-GW 203.0.113.10 <-> Public Web 198.51.100.80)
pub fn preset_home_nat_gateway() -> NetTopology {
    NetTopology {
        id: "home-nat-gateway".into(),
        name: "家庭 NAT/PAT 网关与公私网转换".into(),
        description: "私网主机 192.168.10.2 访问公网 Web 198.51.100.80，观察 NAT 网关如何动态重写源 IP 与源端口并建立 PAT 映射表。".into(),
        nodes: vec![
            NetNode {
                id: "lan_pc1".into(),
                name: "私网主机 A".into(),
                kind: DeviceKind::Host,
                x: 60,
                y: 120,
                nics: vec![nic("eth0", "eth0", "02:10:00:00:00:02", Some("192.168.10.2"), "255.255.255.0", false)],
                default_gateway: Some("192.168.10.1".into()),
                dns_server: None,
                routes: vec![],
                firewall_rules: vec![],
                services: ServiceConfig::default(),
            },
            NetNode {
                id: "nat_gw".into(),
                name: "家庭 NAT 网关".into(),
                kind: DeviceKind::NatGateway,
                x: 280,
                y: 120,
                nics: vec![
                    nic("lan0", "lan0", "02:10:00:00:00:01", Some("192.168.10.1"), "255.255.255.0", false),
                    nic("wan0", "wan0", "02:20:00:00:00:10", Some("203.0.113.10"), "255.255.255.0", true),
                ],
                default_gateway: Some("203.0.113.1".into()),
                dns_server: None,
                routes: vec![],
                firewall_rules: vec![],
                services: ServiceConfig::default(),
            },
            NetNode {
                id: "isp_r".into(),
                name: "ISP 核心路由器".into(),
                kind: DeviceKind::Router,
                x: 500,
                y: 120,
                nics: vec![
                    nic("eth0", "eth0", "02:20:00:00:00:01", Some("203.0.113.1"), "255.255.255.0", false),
                    nic("eth1", "eth1", "02:30:00:00:00:01", Some("198.51.100.1"), "255.255.255.0", false),
                ],
                default_gateway: None,
                dns_server: None,
                routes: vec![],
                firewall_rules: vec![],
                services: ServiceConfig::default(),
            },
            NetNode {
                id: "pub_web".into(),
                name: "公网 Web 服务器".into(),
                kind: DeviceKind::Server,
                x: 720,
                y: 120,
                nics: vec![nic("eth0", "eth0", "02:30:00:00:00:80", Some("198.51.100.80"), "255.255.255.0", false)],
                default_gateway: Some("198.51.100.1".into()),
                dns_server: None,
                routes: vec![],
                firewall_rules: vec![],
                services: ServiceConfig {
                    http_enabled: true,
                    http_port: 80,
                    http_body: "<h1>Public Cloud Server</h1><p>NAT PAT Traversal OK!</p>".into(),
                    ..Default::default()
                },
            },
        ],
        links: vec![
            link("l_lan", "lan_pc1", "eth0", "nat_gw", "lan0", 2, 0.0, 1500),
            link("l_wan", "nat_gw", "wan0", "isp_r", "eth0", 8, 0.0, 1500),
            link("l_pub", "isp_r", "eth1", "pub_web", "eth0", 6, 0.0, 1500),
        ],
    }
}

/// 3. Multi-Hop Traceroute & Real IPv4 MTU=576 Fragmentation / Reassembly Lab
pub fn preset_multihop_traceroute_mtu() -> NetTopology {
    NetTopology {
        id: "multihop-traceroute-mtu".into(),
        name: "三跳路由 Traceroute 与 MTU=576 分片重组".into(),
        description: "R1↔R2 链路 MTU=576B：运行 traceroute 10.0.4.2 观察三跳 ICMP Time Exceeded，运行 ping -s 1200 10.0.4.2 观察真实 IPv4 分片与目的主机重组！".into(),
        nodes: vec![
            NetNode {
                id: "src_pc".into(),
                name: "源主机 PC".into(),
                kind: DeviceKind::Host,
                x: 40,
                y: 140,
                nics: vec![nic("eth0", "eth0", "02:a1:00:00:00:02", Some("10.0.1.2"), "255.255.255.0", false)],
                default_gateway: Some("10.0.1.1".into()),
                dns_server: None,
                routes: vec![],
                firewall_rules: vec![],
                services: ServiceConfig::default(),
            },
            NetNode {
                id: "r1".into(),
                name: "路由器 R1".into(),
                kind: DeviceKind::Router,
                x: 210,
                y: 140,
                nics: vec![
                    nic("eth0", "eth0", "02:a1:00:00:00:01", Some("10.0.1.1"), "255.255.255.0", false),
                    nic("eth1", "eth1", "02:a2:00:00:00:01", Some("10.0.2.1"), "255.255.255.0", false),
                ],
                default_gateway: None,
                dns_server: None,
                routes: vec![
                    RouteEntry { dest: "10.0.3.0".into(), mask: "255.255.255.0".into(), next_hop: Some("10.0.2.2".into()), nic_id: "eth1".into(), metric: 1 },
                    RouteEntry { dest: "10.0.4.0".into(), mask: "255.255.255.0".into(), next_hop: Some("10.0.2.2".into()), nic_id: "eth1".into(), metric: 2 },
                ],
                firewall_rules: vec![],
                services: ServiceConfig::default(),
            },
            NetNode {
                id: "r2".into(),
                name: "路由器 R2".into(),
                kind: DeviceKind::Router,
                x: 390,
                y: 140,
                nics: vec![
                    nic("eth0", "eth0", "02:a2:00:00:00:02", Some("10.0.2.2"), "255.255.255.0", false),
                    nic("eth1", "eth1", "02:a3:00:00:00:01", Some("10.0.3.1"), "255.255.255.0", false),
                ],
                default_gateway: None,
                dns_server: None,
                routes: vec![
                    RouteEntry { dest: "10.0.1.0".into(), mask: "255.255.255.0".into(), next_hop: Some("10.0.2.1".into()), nic_id: "eth0".into(), metric: 1 },
                    RouteEntry { dest: "10.0.4.0".into(), mask: "255.255.255.0".into(), next_hop: Some("10.0.3.2".into()), nic_id: "eth1".into(), metric: 1 },
                ],
                firewall_rules: vec![],
                services: ServiceConfig::default(),
            },
            NetNode {
                id: "r3".into(),
                name: "路由器 R3".into(),
                kind: DeviceKind::Router,
                x: 570,
                y: 140,
                nics: vec![
                    nic("eth0", "eth0", "02:a3:00:00:00:02", Some("10.0.3.2"), "255.255.255.0", false),
                    nic("eth1", "eth1", "02:a4:00:00:00:01", Some("10.0.4.1"), "255.255.255.0", false),
                ],
                default_gateway: None,
                dns_server: None,
                routes: vec![
                    RouteEntry { dest: "10.0.1.0".into(), mask: "255.255.255.0".into(), next_hop: Some("10.0.3.1".into()), nic_id: "eth0".into(), metric: 2 },
                    RouteEntry { dest: "10.0.2.0".into(), mask: "255.255.255.0".into(), next_hop: Some("10.0.3.1".into()), nic_id: "eth0".into(), metric: 1 },
                ],
                firewall_rules: vec![],
                services: ServiceConfig::default(),
            },
            NetNode {
                id: "dst_srv".into(),
                name: "目标服务器".into(),
                kind: DeviceKind::Server,
                x: 740,
                y: 140,
                nics: vec![nic("eth0", "eth0", "02:a4:00:00:00:02", Some("10.0.4.2"), "255.255.255.0", false)],
                default_gateway: Some("10.0.4.1".into()),
                dns_server: None,
                routes: vec![],
                firewall_rules: vec![],
                services: ServiceConfig {
                    http_enabled: true,
                    http_port: 80,
                    http_body: "<h1>3-Hop Reached!</h1>".into(),
                    ..Default::default()
                },
            },
        ],
        links: vec![
            link("l_1", "src_pc", "eth0", "r1", "eth0", 3, 0.0, 1500),
            link("l_mtu576", "r1", "eth1", "r2", "eth0", 8, 0.0, 576),
            link("l_3", "r2", "eth1", "r3", "eth0", 8, 0.0, 1500),
            link("l_4", "r3", "eth1", "dst_srv", "eth0", 3, 0.0, 1500),
        ],
    }
}

/// 4. Lossy WAN Link TCP RTO Exponential Backoff Retransmission Lab
pub fn preset_lossy_tcp_retransmit() -> NetTopology {
    NetTopology {
        id: "lossy-tcp-retransmit".into(),
        name: "高丢包广域网 TCP 超时重传 (RTO)".into(),
        description: "广域网链路设置了 30% 随机丢包率：运行 curl http://10.2.0.2 观察 TCP 指数退避 RTO 重传与 Reno 拥塞窗口退让后仍可靠交付。".into(),
        nodes: vec![
            NetNode {
                id: "cli".into(),
                name: "客户端主机".into(),
                kind: DeviceKind::Host,
                x: 80,
                y: 140,
                nics: vec![nic("eth0", "eth0", "02:c1:00:00:00:02", Some("10.1.0.2"), "255.255.255.0", false)],
                default_gateway: Some("10.1.0.1".into()),
                dns_server: None,
                routes: vec![],
                firewall_rules: vec![],
                services: ServiceConfig::default(),
            },
            NetNode {
                id: "wan_r".into(),
                name: "广域网路由器".into(),
                kind: DeviceKind::Router,
                x: 360,
                y: 140,
                nics: vec![
                    nic("eth0", "eth0", "02:c1:00:00:00:01", Some("10.1.0.1"), "255.255.255.0", false),
                    nic("eth1", "eth1", "02:c2:00:00:00:01", Some("10.2.0.1"), "255.255.255.0", false),
                ],
                default_gateway: None,
                dns_server: None,
                routes: vec![],
                firewall_rules: vec![],
                services: ServiceConfig::default(),
            },
            NetNode {
                id: "srv".into(),
                name: "远程 Web/Echo".into(),
                kind: DeviceKind::Server,
                x: 640,
                y: 140,
                nics: vec![nic("eth0", "eth0", "02:c2:00:00:00:02", Some("10.2.0.2"), "255.255.255.0", false)],
                default_gateway: Some("10.2.0.1".into()),
                dns_server: None,
                routes: vec![],
                firewall_rules: vec![],
                services: ServiceConfig {
                    http_enabled: true,
                    http_port: 80,
                    http_body: "<h1>Reliable TCP Over Lossy WAN</h1>".into(),
                    echo_enabled: true,
                    echo_port: 55555,
                    ..Default::default()
                },
            },
        ],
        links: vec![
            link("l_cli", "cli", "eth0", "wan_r", "eth0", 5, 0.0, 1500),
            link("l_lossy", "wan_r", "eth1", "srv", "eth0", 20, 0.30, 1500),
        ],
    }
}

/// 5. L2 Switch MAC Learning (SAT) + ARP Broadcast + DHCP DORA Auto-Lease Lab
pub fn preset_switch_arp_dhcp() -> NetTopology {
    NetTopology {
        id: "switch-arp-dhcp".into(),
        name: "交换机 MAC 自学习与 DHCP 自动租约".into(),
        description: "PC-New 初始无 IP：运行 dhcp renew 观察 DORA 四步广播拿地址，再 ping 192.168.50.2 观察交换机 SAT 从未知泛洪到精准单播转发。".into(),
        nodes: vec![
            NetNode {
                id: "pc_new".into(),
                name: "PC-New (无IP)".into(),
                kind: DeviceKind::Host,
                x: 70,
                y: 80,
                nics: vec![nic("eth0", "eth0", "02:50:00:00:00:99", None, "255.255.255.0", false)],
                default_gateway: None,
                dns_server: None,
                routes: vec![],
                firewall_rules: vec![],
                services: ServiceConfig::default(),
            },
            NetNode {
                id: "pc_2".into(),
                name: "PC-2".into(),
                kind: DeviceKind::Host,
                x: 70,
                y: 230,
                nics: vec![nic("eth0", "eth0", "02:50:00:00:00:02", Some("192.168.50.2"), "255.255.255.0", false)],
                default_gateway: Some("192.168.50.1".into()),
                dns_server: None,
                routes: vec![],
                firewall_rules: vec![],
                services: ServiceConfig::default(),
            },
            NetNode {
                id: "sw_1".into(),
                name: "二层交换机 SW1".into(),
                kind: DeviceKind::Switch,
                x: 340,
                y: 155,
                nics: vec![
                    nic("p1", "Port 1", "02:50:aa:00:00:01", None, "255.255.255.0", false),
                    nic("p2", "Port 2", "02:50:aa:00:00:02", None, "255.255.255.0", false),
                    nic("p3", "Port 3", "02:50:aa:00:00:03", None, "255.255.255.0", false),
                ],
                default_gateway: None,
                dns_server: None,
                routes: vec![],
                firewall_rules: vec![],
                services: ServiceConfig::default(),
            },
            NetNode {
                id: "srv_dhcp".into(),
                name: "DHCP 服务器".into(),
                kind: DeviceKind::Server,
                x: 610,
                y: 155,
                nics: vec![nic("eth0", "eth0", "02:50:00:00:00:10", Some("192.168.50.10"), "255.255.255.0", false)],
                default_gateway: Some("192.168.50.1".into()),
                dns_server: None,
                routes: vec![],
                firewall_rules: vec![],
                services: ServiceConfig {
                    dhcp_enabled: true,
                    dhcp_pool_start: "192.168.50.100".into(),
                    dhcp_pool_end: "192.168.50.120".into(),
                    dhcp_mask: "255.255.255.0".into(),
                    dhcp_gateway: "192.168.50.1".into(),
                    dhcp_dns: "192.168.50.10".into(),
                    ..Default::default()
                },
            },
        ],
        links: vec![
            link("l_new", "pc_new", "eth0", "sw_1", "p1", 2, 0.0, 1500),
            link("l_pc2", "pc_2", "eth0", "sw_1", "p2", 2, 0.0, 1500),
            link("l_dhcp", "srv_dhcp", "eth0", "sw_1", "p3", 2, 0.0, 1500),
        ],
    }
}

pub fn builtin_net_presets() -> Vec<NetTopology> {
    vec![
        preset_mini_internet_two_lan(),
        preset_home_nat_gateway(),
        preset_multihop_traceroute_mtu(),
        preset_lossy_tcp_retransmit(),
        preset_switch_arp_dhcp(),
    ]
}
