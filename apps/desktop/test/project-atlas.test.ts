import {
  connections,
  positions,
  route,
  wire,
  width,
  height,
} from '../src/development/architecture/atlas/atlas-layout';
import { describe, expect, it, vi } from 'vitest';
import { agentApi } from '../src/agent/agent-api';
import {
  buildProject,
  buildAtlas,
  affectedTopics,
  searchTopics,
} from '../src/development/architecture/atlas/atlas-model';
import {
  parseKnowledge,
  type AtlasSnapshot,
} from '../src/development/architecture/atlas/graph';
import {
  applyExplanations,
  readExplanations,
  explainArchitecture,
} from '../src/development/architecture/atlas/semantic';

function snapshot(): AtlasSnapshot {
  return {
    indexedAt: 1000,
    graphs: [],
    warnings: [],
    files: [
      'src/main.ts',
      'src/orders/OrderService.ts',
      'src/storage/Store.ts',
      'tests/orders.test.ts',
    ].map((path, i) => ({
      path,
      lines: 100,
      description: '',
      symbols: [['entry' + i, 7]],
    })),
    edges: [
      [0, 1],
      [1, 2],
      [2, 1],
      [3, 1],
    ].map(([from, to], i) => ({
      from,
      to,
      line: 4 + i,
      count: 2,
      label: 'load',
      kind: i === 1 ? 'ipc' : 'import',
      inferred: i === 1,
    })),
  };
}

describe('project architecture map', () => {
  it('retains paths, evidence, inferred relations and shortest impact paths through cycles', () => {
    const atlas = buildProject(snapshot(), 'shop').maps[0];
    const source = searchTopics(atlas, 'entry1')[0],
      db = searchTopics(atlas, 'entry2')[0];
    expect(source.concept?.filePath).toContain('OrderService');
    expect(atlas.outbound.get(source.key)?.[0]).toMatchObject({
      to: db.key,
      count: 2,
      inferred: 2,
      examples: [{ type: 'triggers', line: 5 }],
    });
    const via = affectedTopics(atlas, db.key);
    expect(via.get('n:file:src/main.ts')).toBe(source.key);
    expect(via.get(source.key)).toBe(db.key);
    expect(via.has(db.key)).toBe(false);
    expect(atlas.roots.map((k) => atlas.topics.get(k)?.name)).toContain(
      '数据与存储',
    );
  });
  it('handles a 12,000-file index independently of the slice limit', () => {
    const snap = snapshot();
    snap.files = Array.from({ length: 12000 }, (_, i) => ({
      ...snap.files[0],
      path: 'src/accounts/account' + i + '.ts',
      symbols: [],
    }));
    snap.edges = [{ ...snap.edges[0], from: 11999, to: 0 }];
    const atlas = buildProject(snap, 'shop').maps[0];
    expect(atlas.graph.nodes).toHaveLength(12000);
    const end = searchTopics(atlas, 'account11999.ts')[0];
    expect(atlas.outbound.get(end.key)?.[0].to).toBe(
      'n:file:src/accounts/account0.ts',
    );
  });
  it('round trips an offline graph including mixed source symbols', () => {
    const atlas = buildProject(snapshot(), 'shop').maps[0];
    const other = buildAtlas(
      parseKnowledge(JSON.stringify(atlas.graph), 'knowledge-graph.json'),
    );
    expect(other.roots.length).toBe(atlas.roots.length);
    expect(searchTopics(other, 'entry1')[0].concept?.lineRange).toEqual([
      1, 100,
    ]);
    expect(other.graph.edges[1].inferred).toBe(true);
  });
  it('keeps local and readable graphs available if an adjacent graph is invalid', () => {
    const snap = snapshot();
    snap.graphs = [
      ['.ua/knowledge-graph.json', '{}'],
      [
        '.ua/domain-graph.json',
        JSON.stringify({
          nodes: [{ id: 'd', name: '订单', type: 'domain' }],
          edges: [],
        }),
      ],
    ];
    const result = buildProject(snap, 'shop');
    expect(result.warnings[0]).toContain('knowledge-graph.json');
    expect(result.maps.map((m) => m.source)).toEqual(['domain', 'index']);
  });
});

describe('Understand-Anything adapters', () => {
  const doc = {
    project: { name: 'billing' },
    nodes: [
      {
        id: 'a',
        type: 'file',
        filePath: 'app/pay.ts',
        name: 'pay',
        summary: '支付确认',
      },
      {
        id: 'f',
        type: 'function',
        filePath: 'app/pay.ts',
        lineRange: [12, 30],
        name: 'confirm',
        summary: '确认付款',
      },
      { id: 'b', type: 'file', filePath: '../external.ts', name: 'unsafe' },
    ],
    edges: [
      { source: 'b', target: 'f', direction: 'backward', type: 'calls' },
      { source: 'b', target: 'missing' },
    ],
    layers: [
      { name: '结账', nodeIds: ['a'] },
      { name: '接口', nodeIds: ['b'] },
    ],
    tour: [
      { order: 2, title: '验证', nodeIds: ['f'] },
      { order: 1, title: '入口', nodeIds: ['a'] },
      { order: 3, title: '过期', nodeIds: ['missing'] },
    ],
  };
  it('assigns unlisted symbols to their file layer, respects direction and filters unsafe paths', () => {
    const atlas = buildAtlas(parseKnowledge(JSON.stringify(doc), 'test'));
    expect(atlas.roots).toHaveLength(2);
    const [a, b] = atlas.roots;
    expect(atlas.topics.get(a)?.members).toEqual(['a', 'f']);
    expect(atlas.outbound.get(a)?.[0].to).toBe(b);
    expect(atlas.topics.get('n:b')?.concept?.filePath).toBeUndefined();
    expect(atlas.graph.tour.map((t) => t.title)).toEqual(['入口', '验证']);
    expect(atlas.warnings.length).toBe(2);
  });
  it('keeps declared relationship direction and readable domain steps', () => {
    const atlas = buildAtlas(
      parseKnowledge(
        JSON.stringify({
          nodes: [
            { id: 'd', type: 'domain', name: '订单' },
            {
              id: 'f',
              type: 'flow',
              name: '下单',
              domainMeta: { entryPoint: 'POST /orders' },
            },
            { id: 's', type: 'step', name: '校验' },
          ],
          edges: [
            { source: 'd', target: 'f', type: 'contains_flow' },
            { source: 'f', target: 's', type: 'flow_step' },
            { source: 's', target: 'd', direction: 'bidirectional' },
          ],
        }),
        'domain-graph.json',
      ),
    );
    const layer = atlas.topics.get(atlas.roots[0])!;
    expect(atlas.topics.get(layer.children[0])?.members).toEqual(['f', 's']);
    expect(layer.children).toEqual(['n:f']);
    expect(atlas.topics.get('n:f')?.children).toEqual(['n:s']);
    expect(searchTopics(atlas, 'POST /orders')[0]?.key).toBe('n:f');
    expect(atlas.outbound.get('n:d')?.find((e) => e.to === 'n:f')?.count).toBe(
      1,
    );
    expect(atlas.topics.get('n:f')?.concept?.domainMeta?.entryPoint).toBe(
      'POST /orders',
    );
    expect(atlas.outbound.get('n:s')?.some((e) => e.to === 'n:d')).toBe(true);
    expect(atlas.outbound.get('n:d')?.some((e) => e.to === 'n:s')).toBe(true);
  });
  it('expands shared flows once and keeps cross domain links without double counting', () => {
    const atlas = buildAtlas(
      parseKnowledge(
        JSON.stringify({
          nodes: ['d1', 'd2', 'f', 's'].map((id, i) => ({
            id,
            type: ['domain', 'domain', 'flow', 'step'][i],
            name: id,
          })),
          edges: [
            { source: 'd1', target: 'f', type: 'contains_flow' },
            { source: 'd2', target: 'f', type: 'contains_flow' },
            { source: 'f', target: 's', type: 'flow_step' },
            { source: 'd1', target: 'd2', type: 'cross_domain' },
          ],
        }),
        'domain-graph.json',
      ),
    );
    expect(atlas.topics.size).toBe(4);
    expect(
      atlas.outbound.get('n:d1')?.find((e) => e.to === 'n:d2')?.count,
    ).toBe(1);
    expect(atlas.outbound.get('n:d2')?.some((e) => e.to === 'n:f')).toBe(true);
  });
  it('retains upstream knowledge node metadata when exporting', () => {
    const graph = parseKnowledge(
      JSON.stringify({
        kind: 'knowledge',
        nodes: [
          {
            id: 'a',
            type: 'article',
            name: '概念',
            knowledgeMeta: {
              category: '类目',
              content: '正文',
              wikilinks: ['概念'],
            },
          },
        ],
        edges: [],
      }),
      'knowledge-graph.json',
    ).graph;
    expect(graph.kind).toBe('knowledge');
    expect(graph.nodes[0].knowledgeMeta?.content).toBe('正文');
  });
  it('rejects ambiguous IDs and malformed graph data', () => {
    expect(() =>
      parseKnowledge(
        JSON.stringify({ ...doc, nodes: [doc.nodes[0], doc.nodes[0]] }),
        'test',
      ),
    ).toThrow();
    expect(() => parseKnowledge('{"nodes":[],"edges":{}}', 'test')).toThrow();
  });
});

describe('opt-in local architecture explanations', () => {
  const answer = {
    id: 0,
    layer: '收银',
    name: '收银入口',
    summary: '处理收银请求。',
  };
  it('only accepts matched IDs, preserving all files and exact relationships', () => {
    const base = buildProject(snapshot(), 'shop').maps[0];
    const rows = readExplanations(
      JSON.stringify([answer, { ...answer, id: 100 }, { ...answer, id: 0 }]),
      0,
      4,
    );
    expect(rows).toHaveLength(1);
    const explained = applyExplanations(base, rows, 'test');
    expect(explained.graph.edges).toEqual(base.graph.edges);
    expect(explained.graph.layers.flatMap((l) => l.nodeIds).sort()).toEqual(
      base.graph.nodes.map((n) => n.id).sort(),
    );
    expect(searchTopics(explained, '收银入口').length).toBeGreaterThan(0);
    expect(explained.warnings).toHaveLength(1);
  });
  it('limits model access to local, tool-free requests with explicit cancellation', async () => {
    const base = buildProject(snapshot(), 'shop').maps[0];
    const ctrl = new AbortController();
    const api = vi.spyOn(agentApi, 'complete').mockResolvedValue({
      role: 'assistant',
      content: JSON.stringify([answer]),
    });
    try {
      const run = (baseUrl: string) =>
        explainArchitecture(
          base,
          { baseUrl, model: 'test' },
          ctrl.signal,
          () => {},
        );
      await expect(run('https://example.com')).rejects.toThrow();
      expect(api).not.toHaveBeenCalled();
      await expect(run('http://127.0.0.1:11434/v1')).resolves.toEqual([answer]);
      expect(api).toHaveBeenCalledWith(
        expect.objectContaining({ localOnly: true, tools: [] }),
      );
      ctrl.abort();
      await expect(run('http://127.0.0.1:11434/v1')).rejects.toThrow();
      expect(api).toHaveBeenCalledTimes(1);
    } finally {
      api.mockRestore();
    }
  });
});

describe('architecture diagram layout', () => {
  it('keeps the local entry point in the center without rewriting unrelated projects', () => {
    const names = [
      '应用入口',
      '阅读与媒体',
      '知识与创作',
      '智能与开发',
      '数据与存储',
      '共享能力',
      '界面与交互',
      '运行与集成',
      '工程与验证',
    ];
    const topics = names.map((name) => ({ name, key: name }));
    const { places, headers } = positions(topics, false);
    expect(headers.map((h) => h.text)).toEqual([
      '产品工作区',
      '应用与集成',
      '基础与保障',
    ]);
    const center = places.get('应用入口')!;
    expect(center.x).toBe(places.get('界面与交互')!.x);
    expect(center.y).toBe(places.get('共享能力')!.y);
    expect(positions([...topics].reverse(), false).places).toEqual(places);
    expect(positions(topics.slice(1), false).headers).toEqual([]);
  });
  it('routes each ordered pair along card boundaries without entering other cards', () => {
    for (const narrow of [false, true])
      for (const count of [2, 4, 7, 9, 12]) {
        const { places, w, h } = positions(
          Array.from({ length: count }, (_, i) => ({
            name: 'Module ' + i,
            key: String(i),
          })),
          narrow,
        );
        const points = [...places.values()];
        const failures: string[] = [];
        for (const a of points)
          for (const b of points) {
            if (a === b) continue;
            const path = route(a, b);
            const start = path[0],
              end = path.at(-1)!;
            const onEdge = (card: typeof a, p: typeof a) =>
              ((card.x === p.x || card.x + width === p.x) &&
                p.y >= card.y &&
                p.y <= card.y + height) ||
              ((card.y === p.y || card.y + height === p.y) &&
                p.x >= card.x &&
                p.x <= card.x + width);
            if (!onEdge(a, start) || !onEdge(b, end))
              failures.push('invalid port ' + wire(path));
            for (let i = 1; i < path.length; i++) {
              const p = path[i - 1],
                q = path[i];
              if (
                q.x < 0 ||
                q.x > w ||
                q.y < 0 ||
                q.y > h ||
                (p.x !== q.x && p.y !== q.y)
              )
                failures.push('invalid bend ' + wire(path));
              for (const card of points) {
                if (
                  Math.min(p.x, q.x) < card.x + width &&
                  Math.max(p.x, q.x) > card.x &&
                  Math.min(p.y, q.y) < card.y + height &&
                  Math.max(p.y, q.y) > card.y
                )
                  failures.push('intersection ' + wire(path));
              }
            }
          }
        expect(failures).toEqual([]);
      }
  });
  it('collapses a reciprocal pair while preserving the exact evidence on each direction', () => {
    const incoming = {
      from: 'b',
      to: 'a',
      count: 23,
      inferred: 0,
      kinds: ['imports'],
      examples: [],
    };
    const outgoing = { ...incoming, from: 'a', to: 'b', count: 7, inferred: 7 };
    const extra = { ...incoming, to: 'c' };
    for (const edges of [
      [incoming, outgoing, extra],
      [outgoing, extra, incoming],
    ]) {
      expect(connections(edges, 'a', 'both')).toEqual([
        { edge: outgoing, reverse: incoming },
      ]);
      expect(connections(edges, 'a', 'in')).toEqual([{ edge: incoming }]);
      expect(connections(edges, 'a', 'out')).toEqual([{ edge: outgoing }]);
    }
  });
});
