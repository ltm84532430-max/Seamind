import type {
  DeviceKind,
  NetLink,
  NetNode,
  NetTopology,
  NicConfig,
  ServiceConfig,
} from './net-lab-client';

function defaultServices(): ServiceConfig {
  return {
    dnsEnabled: false,
    dnsRecords: [],
    httpEnabled: false,
    httpPort: 80,
    httpBody: '',
    echoEnabled: false,
    echoPort: 55555,
    dhcpEnabled: false,
    dhcpPoolStart: '',
    dhcpPoolEnd: '',
    dhcpMask: '255.255.255.0',
    dhcpGateway: '',
    dhcpDns: '',
  };
}

function prefixToMask(plen: number): string {
  const bits = Math.max(0, Math.min(32, plen));
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return [
    (mask >>> 24) & 255,
    (mask >>> 16) & 255,
    (mask >>> 8) & 255,
    mask & 255,
  ].join('.');
}

function maskToPrefix(mask: string): number {
  const parts = mask.split('.').map(Number);
  if (parts.length !== 4 || parts.some((p) => Number.isNaN(p))) return 24;
  let bits = 0;
  for (const p of parts) {
    let v = p & 0xff;
    while (v) {
      bits += v & 1;
      v >>>= 1;
    }
  }
  return bits;
}

function splitCidr(raw: string): { ip: string; mask: string } {
  const trimmed = raw.trim();
  const [ip, plenStr] = trimmed.split('/');
  if (plenStr) {
    return { ip: ip.trim(), mask: prefixToMask(Number(plenStr)) };
  }
  return { ip: trimmed, mask: '255.255.255.0' };
}

function makeMac(idx: number, sub = 1): string {
  const a = ((idx >> 8) & 0xff).toString(16).padStart(2, '0');
  const b = (idx & 0xff).toString(16).padStart(2, '0');
  const c = (sub & 0xff).toString(16).padStart(2, '0');
  return `02:${a}:00:00:${b}:${c}`;
}

function parseKwargs(rawArgs: string): {
  positional: string[];
  kwargs: Record<string, string>;
} {
  const positional: string[] = [];
  const kwargs: Record<string, string> = {};
  const tokens: string[] = [];
  let cur = '';
  let inQuote: '"' | "'" | null = null;
  for (let i = 0; i < rawArgs.length; i++) {
    const ch = rawArgs[i];
    if (inQuote) {
      if (ch === inQuote) {
        inQuote = null;
      } else {
        cur += ch;
      }
    } else if (ch === '"' || ch === "'") {
      inQuote = ch;
    } else if (ch === ',') {
      if (cur.trim()) tokens.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) tokens.push(cur.trim());

  for (const tok of tokens) {
    const eq = tok.indexOf('=');
    if (eq > 0) {
      const k = tok.slice(0, eq).trim();
      const v = tok.slice(eq + 1).trim();
      kwargs[k] = v;
    } else {
      positional.push(tok);
    }
  }
  return { positional, kwargs };
}

/**
 * Parses a Mininet-style Python/DSL script into a complete `NetTopology` with deterministic auto-layout.
 *
 * Supported calls:
 *   h1 = addHost("PC-1", ip="10.0.1.2/24", gw="10.0.1.1", dns="10.0.2.3")
 *   s1 = addSwitch("SW-1")
 *   r1 = addRouter("R1", eth0="10.0.1.1/24", eth1="10.0.2.1/24")
 *   g1 = addNatGateway("NAT", lan="192.168.10.1/24", wan="203.0.113.10/24", gw="203.0.113.1")
 *   srv = addServer("Web", ip="10.0.2.2/24", gw="10.0.2.1", http=80, echo=55555, dns="web.lab=10.0.2.2")
 *   addLink(h1, r1, delay=5, loss=0.0, mtu=1500, bw=100)
 */
export function parseMininetDsl(
  script: string,
  name = 'Mininet DSL 自定义拓扑',
): NetTopology {
  const nodes: NetNode[] = [];
  const links: NetLink[] = [];
  const varToId = new Map<string, string>();
  const usedNics = new Set<string>(); // `${nodeId}:${nicId}`
  let macSeq = 1;

  const lines = script.split(/\r?\n/);
  for (let lineNo = 0; lineNo < lines.length; lineNo++) {
    const line = lines[lineNo].replace(/#.*$/, '').trim();
    if (!line) continue;

    // Assignment: var = addHost(...) / addSwitch(...) / addRouter(...) / addNatGateway(...) / addServer(...)
    const assignMatch = line.match(
      /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(addHost|addServer|addSwitch|addRouter|addNatGateway)\s*\((.*)\)\s*;?$/,
    );
    if (assignMatch) {
      const [, varName, fnName, rawArgs] = assignMatch;
      const { positional, kwargs } = parseKwargs(rawArgs);
      const label = positional[0] || varName;
      const kindMap: Record<string, DeviceKind> = {
        addHost: 'HOST',
        addServer: 'SERVER',
        addSwitch: 'SWITCH',
        addRouter: 'ROUTER',
        addNatGateway: 'NAT_GATEWAY',
      };
      const kind = kindMap[fnName];
      const nics: NicConfig[] = [];
      const services = defaultServices();
      const idx = macSeq++;

      if (kind === 'SWITCH') {
        for (let p = 1; p <= 6; p++) {
          nics.push({
            id: `p${p}`,
            name: `Port ${p}`,
            mac: makeMac(idx, p),
            ip: null,
            netmask: '255.255.255.0',
            isWan: false,
          });
        }
      } else if (kind === 'ROUTER') {
        const ethKeys = Object.keys(kwargs)
          .filter((k) => /^eth\d+$/i.test(k))
          .sort();
        if (ethKeys.length === 0) {
          nics.push(
            {
              id: 'eth0',
              name: 'eth0',
              mac: makeMac(idx, 1),
              ip: '10.0.1.1',
              netmask: '255.255.255.0',
              isWan: false,
            },
            {
              id: 'eth1',
              name: 'eth1',
              mac: makeMac(idx, 2),
              ip: '10.0.2.1',
              netmask: '255.255.255.0',
              isWan: false,
            },
          );
        } else {
          ethKeys.forEach((ek, ei) => {
            const { ip, mask } = splitCidr(kwargs[ek]);
            nics.push({
              id: ek.toLowerCase(),
              name: ek.toLowerCase(),
              mac: makeMac(idx, ei + 1),
              ip,
              netmask: mask,
              isWan: false,
            });
          });
        }
      } else if (kind === 'NAT_GATEWAY') {
        const lan = splitCidr(kwargs.lan ?? kwargs.eth0 ?? '192.168.10.1/24');
        const wan = splitCidr(kwargs.wan ?? kwargs.eth1 ?? '203.0.113.10/24');
        nics.push(
          {
            id: 'lan0',
            name: 'lan0',
            mac: makeMac(idx, 1),
            ip: lan.ip,
            netmask: lan.mask,
            isWan: false,
          },
          {
            id: 'wan0',
            name: 'wan0',
            mac: makeMac(idx, 2),
            ip: wan.ip,
            netmask: wan.mask,
            isWan: true,
          },
        );
      } else {
        const cidr = kwargs.ip ? splitCidr(kwargs.ip) : null;
        nics.push({
          id: 'eth0',
          name: 'eth0',
          mac: kwargs.mac ?? makeMac(idx, 1),
          ip: cidr ? cidr.ip : null,
          netmask: cidr ? cidr.mask : '255.255.255.0',
          isWan: false,
        });
        if (kwargs.http) {
          services.httpEnabled = true;
          services.httpPort = Number(kwargs.http) || 80;
          services.httpBody =
            kwargs.body ??
            `<h1>${label}</h1><p>Mininet DSL Web Server 200 OK</p>`;
        }
        if (kwargs.echo) {
          services.echoEnabled = true;
          services.echoPort = Number(kwargs.echo) || 55555;
        }
        if (kwargs.dns && kwargs.dns.includes('=')) {
          services.dnsEnabled = true;
          services.dnsRecords = kwargs.dns.split(';').map((pair) => {
            const [d, ip] = pair.split('=');
            return { domain: (d ?? '').trim(), ip: (ip ?? '').trim() };
          });
        }
      }

      nodes.push({
        id: varName,
        name: label,
        kind,
        x: 80,
        y: 80,
        nics,
        defaultGateway: kwargs.gw ?? kwargs.gateway ?? null,
        dnsServer:
          kwargs.dns && !kwargs.dns.includes('=')
            ? kwargs.dns
            : (kwargs.dnsServer ?? null),
        routes: [],
        firewallRules: [],
        services,
      });
      varToId.set(varName, varName);
      continue;
    }

    // Link: addLink(a, b, delay=5, loss=0.0, mtu=1500, bw=100)
    const linkMatch = line.match(/^addLink\s*\((.*)\)\s*;?$/);
    if (linkMatch) {
      const { positional, kwargs } = parseKwargs(linkMatch[1]);
      if (positional.length < 2) {
        throw new Error(`第 ${lineNo + 1} 行 addLink 至少需要两个节点名`);
      }
      const aId = varToId.get(positional[0]);
      const bId = varToId.get(positional[1]);
      if (!aId || !bId) {
        throw new Error(
          `第 ${lineNo + 1} 行引用了未定义节点: ${positional[0]}, ${positional[1]}`,
        );
      }
      const nodeA = nodes.find((n) => n.id === aId)!;
      const nodeB = nodes.find((n) => n.id === bId)!;

      const pickFreeNic = (n: NetNode, preferred?: string): string => {
        if (preferred && n.nics.some((x) => x.id === preferred)) {
          usedNics.add(`${n.id}:${preferred}`);
          return preferred;
        }
        const free = n.nics.find((x) => !usedNics.has(`${n.id}:${x.id}`));
        if (free) {
          usedNics.add(`${n.id}:${free.id}`);
          return free.id;
        }
        const newId =
          n.kind === 'SWITCH' ? `p${n.nics.length + 1}` : `eth${n.nics.length}`;
        n.nics.push({
          id: newId,
          name: newId,
          mac: makeMac(macSeq++, n.nics.length + 1),
          ip: null,
          netmask: '255.255.255.0',
          isWan: false,
        });
        usedNics.add(`${n.id}:${newId}`);
        return newId;
      };

      const aNicId = pickFreeNic(nodeA, kwargs.aNic);
      const bNicId = pickFreeNic(nodeB, kwargs.bNic);

      links.push({
        id: `dsl_l_${links.length + 1}`,
        aNodeId: aId,
        aNicId,
        bNodeId: bId,
        bNicId,
        latencyMs: Math.max(
          1,
          Number(kwargs.delay ?? kwargs.latency ?? 5) || 5,
        ),
        bandwidthMbps: Math.max(
          1,
          Number(kwargs.bw ?? kwargs.bandwidth ?? 100) || 100,
        ),
        lossRate: Math.max(0, Math.min(1, Number(kwargs.loss ?? 0) || 0)),
        mtu: Math.max(128, Math.min(9000, Number(kwargs.mtu ?? 1500) || 1500)),
        up: kwargs.up !== 'false',
      });
      continue;
    }

    throw new Error(`第 ${lineNo + 1} 行无法解析的 DSL 语句: ${line}`);
  }

  if (nodes.length === 0) {
    throw new Error(
      '脚本中未定义任何网络节点（请使用 addHost / addSwitch / addRouter / addServer）',
    );
  }

  // Deterministic BFS horizontal layering layout
  const adj = new Map<string, string[]>();
  nodes.forEach((n) => adj.set(n.id, []));
  for (const l of links) {
    adj.get(l.aNodeId)?.push(l.bNodeId);
    adj.get(l.bNodeId)?.push(l.aNodeId);
  }

  const layer = new Map<string, number>();
  const roots = nodes.filter((n) => n.kind === 'HOST');
  const queue: string[] = (roots.length > 0 ? roots : [nodes[0]]).map(
    (n) => n.id,
  );
  queue.forEach((id) => layer.set(id, 0));

  while (queue.length > 0) {
    const cur = queue.shift()!;
    const lv = layer.get(cur) ?? 0;
    for (const nxt of adj.get(cur) ?? []) {
      if (!layer.has(nxt)) {
        layer.set(nxt, lv + 1);
        queue.push(nxt);
      }
    }
  }
  nodes.forEach((n) => {
    if (!layer.has(n.id)) layer.set(n.id, 0);
  });

  const colBuckets = new Map<number, NetNode[]>();
  for (const n of nodes) {
    const col = layer.get(n.id) ?? 0;
    const arr = colBuckets.get(col) ?? [];
    arr.push(n);
    colBuckets.set(col, arr);
  }
  for (const [col, bucket] of colBuckets.entries()) {
    const x = 60 + col * 185;
    const totalH = (bucket.length - 1) * 120;
    const startY = Math.max(55, Math.round(185 - totalH / 2));
    bucket.forEach((n, idx) => {
      n.x = x;
      n.y = startY + idx * 120;
    });
  }

  return {
    id: `dsl-${Date.now().toString(36)}`,
    name,
    description: `由 Mininet 风格拓扑脚本生成（${nodes.length} 台设备，${links.length} 条链路）`,
    nodes,
    links,
  };
}

/** Exports any `NetTopology` back to an editable Mininet-style topology DSL script. */
export function serializeTopologyToDsl(topo: NetTopology): string {
  const lines: string[] = [
    `# ${topo.name}`,
    `# Seamind Mininet-Style Topology Script (支持 delay / loss / mtu / bw 参数)`,
    '',
  ];
  for (const n of topo.nodes) {
    const safeId = n.id.replace(/[^A-Za-z0-9_]/g, '_');
    if (n.kind === 'SWITCH') {
      lines.push(`${safeId} = addSwitch("${n.name}")`);
    } else if (n.kind === 'ROUTER') {
      const nicArgs = n.nics
        .filter((x) => x.ip)
        .map((x) => `${x.id}="${x.ip}/${maskToPrefix(x.netmask)}"`)
        .join(', ');
      lines.push(
        `${safeId} = addRouter("${n.name}"${nicArgs ? `, ${nicArgs}` : ''})`,
      );
    } else if (n.kind === 'NAT_GATEWAY') {
      const lan = n.nics.find((x) => !x.isWan);
      const wan = n.nics.find((x) => x.isWan);
      const parts = [
        `"${n.name}"`,
        lan?.ip ? `lan="${lan.ip}/${maskToPrefix(lan.netmask)}"` : '',
        wan?.ip ? `wan="${wan.ip}/${maskToPrefix(wan.netmask)}"` : '',
        n.defaultGateway ? `gw="${n.defaultGateway}"` : '',
      ].filter(Boolean);
      lines.push(`${safeId} = addNatGateway(${parts.join(', ')})`);
    } else {
      const fn = n.kind === 'SERVER' ? 'addServer' : 'addHost';
      const nic0 = n.nics[0];
      const parts = [
        `"${n.name}"`,
        nic0?.ip ? `ip="${nic0.ip}/${maskToPrefix(nic0.netmask)}"` : '',
        n.defaultGateway ? `gw="${n.defaultGateway}"` : '',
        n.dnsServer ? `dnsServer="${n.dnsServer}"` : '',
        n.services.httpEnabled ? `http=${n.services.httpPort}` : '',
        n.services.echoEnabled ? `echo=${n.services.echoPort}` : '',
        n.services.dnsEnabled && n.services.dnsRecords.length > 0
          ? `dns="${n.services.dnsRecords.map((r) => `${r.domain}=${r.ip}`).join(';')}"`
          : '',
      ].filter(Boolean);
      lines.push(`${safeId} = ${fn}(${parts.join(', ')})`);
    }
  }
  lines.push('');
  for (const l of topo.links) {
    const a = l.aNodeId.replace(/[^A-Za-z0-9_]/g, '_');
    const b = l.bNodeId.replace(/[^A-Za-z0-9_]/g, '_');
    lines.push(
      `addLink(${a}, ${b}, aNic="${l.aNicId}", bNic="${l.bNicId}", delay=${l.latencyMs}, loss=${l.lossRate}, mtu=${l.mtu}, bw=${l.bandwidthMbps})`,
    );
  }
  return lines.join('\n');
}
