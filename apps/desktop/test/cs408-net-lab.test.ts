import { describe, expect, it } from 'vitest';
import {
  parseMininetDsl,
  serializeTopologyToDsl,
} from '../src/cs408/engines/net-dsl';
import {
  encodePacketsToPcap,
  parsePcapBytes,
  SAMPLE_PCAP_PRESETS,
} from '../src/cs408/engines/pcap-dissector';

describe('Seamind Mini-Internet DSL & PCAP Interop', () => {
  it('parses Mininet-style topology DSL with router, servers, and link impairments into layered layout', () => {
    const script = `
      # Two-LAN Mini-Internet with lossy MTU=576 WAN
      h1 = addHost("PC-A", ip="192.168.1.2/24", gw="192.168.1.1", dnsServer="192.168.2.3")
      s1 = addSwitch("SW-A")
      r1 = addRouter("Router-1", eth0="192.168.1.1/24", eth1="192.168.2.1/24")
      web = addServer("Web", ip="192.168.2.2/24", gw="192.168.2.1", http=80)
      dns = addServer("DNS", ip="192.168.2.3/24", gw="192.168.2.1", dns="www.seamind.lab=192.168.2.2")
      addLink(h1, s1, delay=2)
      addLink(s1, r1, delay=3)
      addLink(r1, web, delay=15, loss=0.25, mtu=576)
      addLink(r1, dns, delay=5)
    `;

    const topo = parseMininetDsl(script, 'Test Net');
    expect(topo.nodes.length).toBe(5);
    expect(topo.links.length).toBe(4);

    const web = topo.nodes.find((n) => n.id === 'web')!;
    expect(web.services.httpEnabled).toBe(true);
    expect(web.services.httpPort).toBe(80);

    const dns = topo.nodes.find((n) => n.id === 'dns')!;
    expect(dns.services.dnsEnabled).toBe(true);
    expect(dns.services.dnsRecords[0]).toEqual({
      domain: 'www.seamind.lab',
      ip: '192.168.2.2',
    });

    const lossyLink = topo.links.find((l) => l.bNodeId === 'web')!;
    expect(lossyLink.mtu).toBe(576);
    expect(lossyLink.lossRate).toBe(0.25);
    expect(lossyLink.latencyMs).toBe(15);

    // Roundtrip serialize -> re-parse preserves device & link counts cleanly
    const roundtripText = serializeTopologyToDsl(topo);
    expect(roundtripText).toContain('addRouter');
    expect(roundtripText).toContain('mtu=576');
    const reparsed = parseMininetDsl(roundtripText);
    expect(reparsed.nodes.length).toBe(5);
    expect(reparsed.links.length).toBe(4);
  });

  it('roundtrips standard libpcap binary format used between Rust seamind-net and NetCaptureLab', () => {
    const sample = SAMPLE_PCAP_PRESETS[0].build();
    const rawPcap = encodePacketsToPcap(sample);
    const parsed = parsePcapBytes(rawPcap);
    expect(parsed.ok).toBe(true);
    expect(parsed.packets.length).toBe(sample.length);
  });
});
