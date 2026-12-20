import {
  parseKnowledge,
  type AtlasSnapshot,
  type Concept,
  type GraphInput,
  type Relation,
  type Layer,
} from './graph';
import { localGraph } from './local-graph';
import {
  groupTechnologies,
  nodeTechnologies,
  type TechnologyUse,
} from './technologies';

export interface Topic {
  key: string;
  name: string;
  summary: string;
  kind: string;
  parent: string;
  children: string[];
  members: string[];
  files: number;
  technologies: TechnologyUse[];
  concept?: Concept;
  search: string;
}
export interface Connection {
  from: string;
  to: string;
  count: number;
  inferred: number;
  kinds: string[];
  examples: Relation[];
}
export interface Atlas extends GraphInput {
  topics: Map<string, Topic>;
  roots: string[];
  inbound: Map<string, Connection[]>;
  outbound: Map<string, Connection[]>;
}

export const relationNames: Record<string, string> = {
  imports: '导入',
  calls: '调用',
  triggers: '触发',
  exports: '导出',
  depends_on: '依赖',
  contains: '包含',
  reads_from: '读取',
  writes_to: '写入',
  related: '关联',
  tested_by: '验证',
  implements: '实现',
  inherits: '继承',
  routes: '路由',
  contains_flow: '业务流程',
  flow_step: '操作步骤',
  cross_domain: '跨域协作',
  configures: '配置',
  publishes: '发布',
  subscribes: '订阅',
  serves: '服务',
  documents: '文档',
  validates: '校验',
};

function domainLayers(doc: GraphInput): Layer[] {
  const { nodes, edges } = doc.graph;
  const children = new Map<string, string[]>();
  const lookup = new Map(nodes.map((n) => [n.id, n]));
  // A flow may be shared by domains. Expand it once and keep every
  // additional association in the relationship inspector.
  const assigned = new Set<string>();
  for (const edge of edges) {
    if (!['contains_flow', 'flow_step', 'contains'].includes(edge.type))
      continue;
    const [from, to] =
      edge.direction === 'backward'
        ? [edge.target, edge.source]
        : [edge.source, edge.target];
    const parent = lookup.get(from)?.type;
    const child = lookup.get(to)?.type;
    if (
      !(
        (parent === 'domain' && child === 'flow') ||
        (parent === 'flow' && child === 'step')
      ) ||
      assigned.has(to)
    )
      continue;
    assigned.add(to);
    if (!children.has(from)) children.set(from, []);
    children.get(from)!.push(to);
  }
  return nodes
    .filter((n) => n.type === 'domain')
    .map((d) => {
      const flows = (children.get(d.id) ?? []).map((id) => ({
        name: lookup.get(id)?.name ?? id,
        nodeIds: [id, ...(children.get(id) ?? [])],
      }));
      return {
        id: d.id,
        name: d.name,
        description: d.summary,
        containerLabels: flows,
        nodeIds: [d.id, ...flows.flatMap((f) => f.nodeIds)],
      };
    });
}

export function buildAtlas(
  input: GraphInput,
  detect: (node: Concept) => TechnologyUse[] = nodeTechnologies,
): Atlas {
  const { nodes, edges } = input.graph;
  const topics = new Map<string, Topic>(),
    roots: string[] = [];
  const owners = new Map<string, string[]>();
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const technologyByNode = new Map(nodes.map((n) => [n.id, detect(n)]));
  const layers =
    input.source === 'domain'
      ? domainLayers(input)
      : input.graph.layers.map((l) => ({ ...l, nodeIds: [...l.nodeIds] }));
  const covered = new Set(layers.flatMap((l) => l.nodeIds));
  // Upstream layers often list files only. Attach their definitions by exact
  // relative path without changing the imported document or counting twice.
  if (input.source === 'knowledge') {
    const paths = new Map<string, Layer>();
    for (const layer of layers)
      for (const id of layer.nodeIds) {
        const node = byId.get(id);
        if (node?.filePath && node.type === 'file')
          paths.set(node.filePath, layer);
      }
    for (const n of nodes) {
      const layer = n.filePath && paths.get(n.filePath);
      if (!layer || covered.has(n.id)) continue;
      layer.nodeIds.push(n.id);
      covered.add(n.id);
    }
  }
  const rest = nodes.filter((n) => !covered.has(n.id));
  if (rest.length) {
    const buckets = new Map<string, string[]>();
    for (const node of rest) {
      const name =
        node.filePath?.split('/').slice(0, -1)[0] ||
        (layers.length ? '未分层' : '项目节点');
      if (!buckets.has(name)) buckets.set(name, []);
      buckets.get(name)!.push(node.id);
    }
    for (const [name, nodeIds] of buckets)
      layers.push({ id: name, name, description: '', nodeIds });
  }
  function add(
    name: string,
    summary: string,
    kind: string,
    parent: string,
    members: string[],
    concept?: Concept,
  ) {
    const key = concept ? 'n:' + concept.id : 'g:' + topics.size;
    const paths = new Set<string>();
    for (const id of members) {
      const path = byId.get(id)?.filePath;
      if (path) paths.add(path);
      if (!owners.has(id)) owners.set(id, []);
      owners.get(id)!.push(key);
    }
    const technologies = groupTechnologies(members, technologyByNode);
    const topic: Topic = {
      key,
      name,
      kind,
      parent,
      summary,
      children: [],
      members,
      files: paths.size,
      technologies,
      concept,
      search: [
        name,
        summary,
        concept?.filePath,
        concept?.domainMeta?.entryPoint,
        ...(concept?.domainMeta?.businessRules ?? []),
        ...(concept?.domainMeta?.entities ?? []),
        ...(concept?.tags ?? []),
        ...technologies.map((t) => t.name),
        ...(concept?.symbols?.map((s) => s[0]) ?? []),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase(),
    };
    topics.set(key, topic);
    (topics.get(parent)?.children ?? roots).push(key);
    return topic;
  }
  const claimed = new Set<string>();
  for (const layer of layers) {
    const ids = layer.nodeIds.filter((id) => byId.has(id) && !claimed.has(id));
    if (!ids.length) continue;
    ids.forEach((id) => claimed.add(id));
    const domain =
      input.source === 'domain' && byId.get(ids[0])?.type === 'domain'
        ? byId.get(ids[0])
        : undefined;
    const root = add(
      layer.name,
      layer.description ||
        ids
          .slice(0, 3)
          .map((id) => byId.get(id)!.name)
          .join(' · '),
      domain ? '领域' : '板块',
      '',
      ids,
      domain,
    );
    const available = new Set(ids);
    const containers = layer.containerLabels?.slice() ?? [];
    if (
      input.source === 'knowledge' &&
      !containers.length &&
      ids.some(
        (id) =>
          byId.get(id)?.type === 'function' || byId.get(id)?.type === 'class',
      )
    ) {
      const files = new Map<string, string[]>();
      for (const id of ids) {
        const n = byId.get(id)!;
        if (!n.filePath) continue;
        if (!files.has(n.filePath)) files.set(n.filePath, []);
        if (n.type === 'file') files.get(n.filePath)!.unshift(id);
        else files.get(n.filePath)!.push(id);
      }
      for (const [key, nodeIds] of files)
        containers.push({ name: key.split('/').at(-1)!, nodeIds });
    }
    if (!containers.length && ids.length > 12) {
      const folders = new Map<string, string[]>();
      for (const id of ids) {
        const n = byId.get(id)!;
        const folder = n.filePath?.split('/').slice(0, -1).join('/') || n.type;
        if (!folders.has(folder)) folders.set(folder, []);
        folders.get(folder)!.push(id);
      }
      for (const [name, nodeIds] of folders) containers.push({ name, nodeIds });
    }
    for (const section of containers) {
      const members = section.nodeIds.filter((id) => available.delete(id));
      if (!members.length) continue;
      const first = byId.get(members[0])!;
      const readme = members.find(
        (id) =>
          /^(package\.json|readme\.md|cargo\.toml|pyproject\.toml)$/i.test(
            byId.get(id)!.name,
          ) && !byId.get(id)!.summary.startsWith('提供'),
      );
      const summary =
        section.summary ||
        (input.source === 'index' && readme
          ? byId.get(readme)!.summary
          : first.summary);
      add(
        section.name || first.name,
        summary || layer.description,
        domain ? '流程' : '模块',
        root.key,
        members,
        domain && first.type === 'flow' ? first : undefined,
      );
    }
    for (const id of ids) {
      if (topics.has('n:' + id)) continue;
      const node = byId.get(id)!;
      const parent = owners.get(id)!.at(-1)!;
      add(node.name, node.summary, node.type, parent, [id], node);
    }
  }
  const outbound = new Map<string, Connection[]>(),
    inbound = new Map<string, Connection[]>();
  const pairs = new Map<string, Map<string, Connection>>();
  function connect(source: string, target: string, edge: Relation) {
    const a = owners.get(source),
      b = owners.get(target);
    if (!a || !b || source === target) return;
    // Always connect leaf to leaf, even if just one layer has containers.
    const pairsByLevel = [[a.at(-1)!, b.at(-1)!]];
    if (a.length > 1 || b.length > 1) pairsByLevel.push([a[0], b[0]]);
    if (
      a.length >= 2 &&
      b.length >= 2 &&
      (a.length === 3 || b.length === 3) &&
      (a[0] === b[0] || (a.length === 3 && b.length === 3))
    )
      pairsByLevel.push([a[1], b[1]]);
    for (const [from, to] of pairsByLevel) {
      if (from === to) continue;
      if (!pairs.has(from)) pairs.set(from, new Map());
      let pair = pairs.get(from)!.get(to);
      if (!pair) {
        pair = { from, to, count: 0, inferred: 0, kinds: [], examples: [] };
        pairs.get(from)!.set(to, pair);
        if (!outbound.has(from)) outbound.set(from, []);
        if (!inbound.has(to)) inbound.set(to, []);
        outbound.get(from)!.push(pair);
        inbound.get(to)!.push(pair);
      }
      const count = edge.count ?? 1;
      pair.count += count;
      if (edge.inferred) pair.inferred += count;
      const newKind = !pair.kinds.includes(edge.type);
      if (newKind) pair.kinds.push(edge.type);
      if (pair.examples.length < 6 || newKind) {
        if (newKind) pair.examples.unshift(edge);
        else pair.examples.push(edge);
      }
    }
  }
  for (const edge of edges) {
    if (edge.direction !== 'backward') connect(edge.source, edge.target, edge);
    if (edge.direction !== 'forward') connect(edge.target, edge.source, edge);
  }
  for (const index of [outbound, inbound])
    for (const list of index.values()) list.sort((a, b) => b.count - a.count);
  return { ...input, roots, topics, inbound, outbound };
}

export function buildProject(snapshot: AtlasSnapshot, name: string) {
  const maps: Atlas[] = [];
  const warnings = snapshot.warnings.slice();
  for (const [origin, text] of snapshot.graphs) {
    try {
      const input = parseKnowledge(text, origin);
      maps.push(buildAtlas(input));
    } catch (e) {
      warnings.push(origin + ' · ' + String(e).slice(0, 150));
    }
  }
  if (snapshot.files.length) {
    const imports = new Map(
      snapshot.files.map((file) => [file.path, file.imports]),
    );
    maps.push(
      buildAtlas(localGraph(snapshot, name), (node) =>
        nodeTechnologies(node, imports.get(node.filePath!) ?? []),
      ),
    );
  }
  return { maps, warnings };
}

export function searchTopics(atlas: Atlas, query: string) {
  const terms = query.toLowerCase().trim().split(/\s+/);
  const hits: Topic[] = [];
  for (const topic of atlas.topics.values()) {
    if (terms.every((term) => topic.search.includes(term))) hits.push(topic);
  }
  const score = (t: Topic) =>
    (t.name.toLowerCase().includes(terms[0]) ? 5 : 0) + (t.concept ? 0 : 2);
  return hits.sort((a, b) => score(b) - score(a)).slice(0, 50);
}

// Shortest upstream path for each reachable consumer, without enumerating cycles.
export function affectedTopics(atlas: Atlas, key: string) {
  const queue = [key],
    via = new Map<string, string>();
  for (let head = 0; head < queue.length; head++) {
    const current = queue[head];
    for (const edge of atlas.inbound.get(current) ?? []) {
      if (edge.from === key || via.has(edge.from)) continue;
      via.set(edge.from, current);
      queue.push(edge.from);
    }
  }
  return via;
}

export const topicLabels = new Map(
  Object.entries({
    file: '文件',
    function: '函数',
    class: '类',
    module: '模块',
    concept: '概念',
    database: '数据库',
    table: '数据表',
    domain: '领域',
    flow: '业务流程',
    step: '步骤',
    component: '组件',
    config: '配置',
    service: '服务',
    endpoint: '接口',
    document: '文档',
    method: '方法',
    type: '类型',
    article: '文章',
    topic: '主题',
    claim: '论点',
    source: '来源',
    entity: '实体',
    pipeline: '管道',
    resource: '资源',
    schema: '数据结构',
  }),
);
