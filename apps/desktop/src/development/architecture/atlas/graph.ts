// Adapted to Understand-Anything's KnowledgeGraph interchange format.
// Original upstream types and MIT notice are referenced in THIRD_PARTY.md.
export interface AtlasSnapshot {
  indexedAt: number | null;
  files: {
    path: string;
    lines: number;
    symbols: [string, number][];
    imports?: [string, number][];
    description: string;
  }[];
  edges: {
    from: number;
    to: number;
    kind: string;
    inferred: boolean;
    line: number;
    label: string;
    count: number;
  }[];
  graphs: [string, string][];
  warnings: string[];
}

export interface Concept {
  id: string;
  name: string;
  type: string;
  summary: string;
  filePath?: string;
  lineRange?: [number, number];
  tags: string[];
  complexity: 'simple' | 'moderate' | 'complex';
  languageNotes?: string;
  knowledgeMeta?: {
    category?: string;
    content?: string;
    wikilinks?: string[];
    backlinks?: string[];
  };
  domainMeta?: {
    entities?: string[];
    businessRules?: string[];
    entryPoint?: string;
    entryType?: string;
    crossDomainInteractions?: string[];
  };
  symbols?: [string, number][];
}
export interface Relation {
  source: string;
  target: string;
  type: string;
  direction: 'forward' | 'backward' | 'bidirectional';
  weight: number;
  description?: string;
  count?: number;
  inferred?: boolean;
  line?: number;
}
export interface ContainerLabel {
  name: string;
  nodeIds: string[];
  summary?: string;
}
export interface Layer extends ContainerLabel {
  id: string;
  description: string;
  containerLabels?: ContainerLabel[];
}
export interface TourStep {
  order: number;
  title: string;
  description: string;
  nodeIds: string[];
  languageLesson?: string;
}
export interface KnowledgeGraph {
  kind?: 'codebase' | 'knowledge';
  version: string;
  project: {
    name: string;
    description: string;
    frameworks: string[];
    languages: string[];
    gitCommitHash: string;
    analyzedAt: string;
  };
  nodes: Concept[];
  edges: Relation[];
  layers: Layer[];
  tour: TourStep[];
}
export type GraphSource = 'index' | 'knowledge' | 'domain' | 'model';
export interface GraphInput {
  source: GraphSource;
  origin: string;
  graph: KnowledgeGraph;
  warnings: string[];
}

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
const str = (v: unknown, max = 1200) =>
  typeof v === 'string' ? v.trim().slice(0, max) : '';
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const strings = (v: unknown) =>
  list(v)
    .map((x) => str(x, 320))
    .filter(Boolean);
const positive = (n: unknown) =>
  typeof n === 'number' && Number.isSafeInteger(n) && n > 0 ? n : undefined;

export function safeSource(value: unknown) {
  if (typeof value !== 'string' || value.length > 2048) return;
  const path = value.replaceAll('\\', '/').replace(/^(\.\/)+/, '');
  if (
    !path ||
    path.includes(':') ||
    path.includes('\0') ||
    path.split('/').some((s) => !s || s === '..' || s === '.')
  )
    return;
  return path;
}

export function parseKnowledge(text: string, origin: string): GraphInput {
  if (text.length > 32 * 1024 * 1024) throw Error('图谱超过 32 MiB');
  const doc = object(JSON.parse(text.replace(/^\uFEFF/, '')));
  if (
    doc.kind &&
    !['codebase', 'domain', 'knowledge'].includes(String(doc.kind))
  )
    throw Error('请选择代码或业务领域图谱');
  if (
    !Array.isArray(doc.nodes) ||
    !Array.isArray(doc.edges) ||
    !doc.nodes.length
  )
    throw Error('需要包含 nodes 和 edges 的有效图谱');
  if (doc.nodes.length > 120000 || doc.edges.length > 400000)
    throw Error('图谱超出本地节点或关系上限');
  const ids = new Set<string>();
  const warnings: string[] = [];
  let invalidPaths = 0;
  const nodes: Concept[] = [];
  for (const raw of doc.nodes) {
    const n = object(raw),
      id = str(n.id, 2048),
      name = str(n.name, 240),
      meta = object(n.domainMeta),
      knowledge = object(n.knowledgeMeta);
    if (!id || !name || ids.has(id))
      throw Error('存在重名 ID 或缺少名称的节点');
    ids.add(id);
    const filePath = safeSource(n.filePath);
    if (n.filePath && !filePath) invalidPaths++;
    const range = list(n.lineRange),
      start = positive(range[0]);
    nodes.push({
      id,
      name,
      type: str(n.type, 64) || 'concept',
      filePath,
      summary: str(n.summary, 2800),
      tags: strings(n.tags).slice(0, 32),
      symbols: list(n.symbols)
        .slice(0, 12)
        .flatMap((pair) => {
          const [name, line] = list(pair);
          return str(name) && positive(line)
            ? [[str(name, 120), positive(line)!] as [string, number]]
            : [];
        }),
      lineRange: start
        ? [start, Math.max(start, positive(range[1]) ?? start)]
        : undefined,
      complexity:
        n.complexity === 'complex' || n.complexity === 'simple'
          ? n.complexity
          : 'moderate',
      languageNotes: str(n.languageNotes) || undefined,
      knowledgeMeta: n.knowledgeMeta
        ? {
            category: str(knowledge.category),
            content: str(knowledge.content, 48000),
            wikilinks: strings(knowledge.wikilinks),
            backlinks: strings(knowledge.backlinks),
          }
        : undefined,
      domainMeta: n.domainMeta
        ? {
            entities: strings(meta.entities),
            businessRules: strings(meta.businessRules),
            entryPoint: str(meta.entryPoint),
            entryType: str(meta.entryType, 30) || undefined,
            crossDomainInteractions: strings(meta.crossDomainInteractions),
          }
        : undefined,
    });
  }
  const domain = nodes.some((n) => n.type === 'domain' || n.type === 'flow');
  const edges: Relation[] = [];
  for (const raw of doc.edges) {
    const e = object(raw),
      source = str(e.source, 2048),
      target = str(e.target, 2048);
    if (!ids.has(source) || !ids.has(target)) continue;
    edges.push({
      source,
      target,
      type: str(e.type, 80) || 'related',
      description: str(e.description),
      direction:
        e.direction === 'backward' || e.direction === 'bidirectional'
          ? e.direction
          : 'forward',
      weight:
        typeof e.weight === 'number' ? Math.min(1, Math.max(0, e.weight)) : 0.5,
      count: positive(e.count),
      line: positive(e.line),
      inferred: e.inferred === true,
    });
  }
  if (invalidPaths)
    warnings.push(invalidPaths + ' 个路径不属于项目相对路径，已禁用跳转');
  if (edges.length < doc.edges.length)
    warnings.push(
      '忽略 ' + (doc.edges.length - edges.length) + ' 条指向缺失节点的关系',
    );
  if (object(doc.analysis).status === 'partial')
    warnings.push('上游分析尚未覆盖全部文件');
  const members = (v: unknown) => [
    ...new Set(
      list(v)
        .map((x) => str(x, 2048))
        .filter((x) => ids.has(x)),
    ),
  ];
  const layers: Layer[] = list(doc.layers).map((entry, i) => {
    const l = object(entry);
    return {
      id: str(l.id) || 'layer-' + i,
      name: str(l.name) || '架构层 ' + (i + 1),
      description: str(l.description),
      nodeIds: members(l.nodeIds),
      containerLabels: list(l.containerLabels).map((x) => ({
        name: str(object(x).name),
        summary: str(object(x).summary),
        nodeIds: members(object(x).nodeIds),
      })),
    };
  });
  const tour: TourStep[] = list(doc.tour)
    .map((entry, i) => {
      const step = object(entry);
      return {
        order: positive(step.order) ?? i + 1,
        title: str(step.title) || '步骤 ' + (i + 1),
        description: str(step.description),
        languageLesson: str(step.languageLesson),
        nodeIds: members(step.nodeIds),
      };
    })
    .filter((step) => step.nodeIds.length)
    .sort((a, b) => a.order - b.order);
  const p = object(doc.project);
  return {
    source: domain ? 'domain' : 'knowledge',
    origin,
    warnings,
    graph: {
      kind:
        doc.kind === 'knowledge' || doc.kind === 'codebase'
          ? doc.kind
          : undefined,
      version: str(doc.version) || '1.0',
      project: {
        name: str(p.name) || '导入的项目',
        description: str(p.description),
        frameworks: strings(p.frameworks),
        languages: strings(p.languages),
        gitCommitHash: str(p.gitCommitHash, 64),
        analyzedAt: str(p.analyzedAt, 80),
      },
      nodes,
      edges,
      layers,
      tour,
    },
  };
}
