export type WhiteboardTool =
  | 'select'
  | 'lasso'
  | 'pan'
  | 'field'
  | 'note'
  | 'memo'
  | 'group'
  | 'edge'
  | 'pen'
  | 'highlighter'
  | 'eraser'
  | 'text'
  | WhiteboardShape;

export type WhiteboardShape = 'rectangle' | 'diamond' | 'ellipse' | 'line';

export type WhiteboardNodeType =
  | 'field'
  | 'note'
  | 'memo'
  | 'ref'
  | 'group'
  | 'shape'
  | 'text'
  | 'image'
  | 'web';

export type WhiteboardNodeVisual = 'branch' | 'box' | 'root';

export type WhiteboardSide = 'top' | 'right' | 'bottom' | 'left';

export type WhiteboardEdgeStyle = 'curved' | 'orthogonal' | 'straight';

export type WhiteboardColorTone =
  'neutral' | 'sapphire' | 'emerald' | 'amber' | 'violet' | 'rose';

export type WhiteboardEntityKind =
  'doc' | 'mindmap' | 'ebook' | 'paper' | 'video';

export interface WhiteboardFieldRow {
  id: string;
  key: string;
  value: string;
}

export interface WhiteboardEntityRef {
  kind: WhiteboardEntityKind;
  /** File relativePath (for doc/mindmap/ebook), paper id, or YouTube videoId */
  targetRef: string;
  label: string;
  subtitle?: string;
  /** Optional cover/thumbnail image URL (e.g., YouTube video cover) */
  thumbnailUrl?: string;
  /** Optional timestamp in seconds for player video links */
  startSeconds?: number;
}

export interface WhiteboardNode {
  id: string;
  type: WhiteboardNodeType;
  x: number;
  y: number;
  width: number;
  height: number;
  title: string;
  tone: WhiteboardColorTone;
  zIndex: number;
  locked?: boolean;
  memberIds?: string[];
  shape?: WhiteboardShape;
  reverseLine?: boolean;
  imageData?: string;
  /** Embedded interactive webpage URL (used when type === 'web') */
  url?: string;
  /** Visual presentation: bordered topic, field box, or solid root topic */
  visual?: WhiteboardNodeVisual;
  /** Proportional zoom scale for card content (default 1, range 0.45..3.0) */
  scale?: number;
  /** Content-sized by default; explicit width dragging opts out. */
  autoSize?: boolean;
  collapsed?: boolean;
  /** Structured key-value fields (used when type === 'field') */
  fields?: WhiteboardFieldRow[];
  /** Markdown or freeform body (used on note/field memo/ref memo) */
  markdown?: string;
  /** Linked Seamind entity (used when type === 'ref') */
  entityRef?: WhiteboardEntityRef;
  /** Optional attached backlinks on any card */
  links?: WhiteboardEntityRef[];
  childCanvas?: WhiteboardChildCanvas;
}

export interface WhiteboardEdge {
  id: string;
  fromNode: string;
  fromSide: WhiteboardSide;
  toNode: string;
  toSide: WhiteboardSide;
  label: string;
  style: WhiteboardEdgeStyle;
  dashed?: boolean;
  /** Show directional arrowhead (defaults to false for clean organic mindmap branches) */
  arrow?: boolean;
  /** Hierarchical branch managed by the mindmap layout, rather than a free relation. */
  mindmap?: boolean;
  bends?: Array<{ x: number; y: number }>;
  tone: WhiteboardColorTone;
}

export type WhiteboardPaperPattern = 'dots' | 'ruled' | 'grid' | 'blank';

export type WhiteboardPenNib = 'fountain' | 'monoline';

export type WhiteboardCanvasMode = 'diagram' | 'manuscript';

export type WhiteboardEraserMode = 'stroke' | 'partial';

export interface WhiteboardStrokePoint {
  x: number;
  y: number;
  pressure?: number;
}

export interface WhiteboardStroke {
  id: string;
  tool: 'pen' | 'highlighter';
  nib?: WhiteboardPenNib;
  color: string;
  width: number;
  opacity: number;
  points: WhiteboardStrokePoint[];
}

export interface WhiteboardViewport {
  x: number;
  y: number;
  zoom: number;
}

export interface WhiteboardCanvas {
  viewport: WhiteboardViewport;
  paperPattern?: WhiteboardPaperPattern;
  nodes: WhiteboardNode[];
  edges: WhiteboardEdge[];
  strokes: WhiteboardStroke[];
}

export interface WhiteboardChildCanvas extends WhiteboardCanvas {
  entryNodeId?: string;
}

export interface WhiteboardDocument extends WhiteboardCanvas {
  version: 1 | 2;
  id: string;
  title: string;
  category: string;
  updatedAt: number;
}

export interface WhiteboardSummary {
  id: string;
  title: string;
  category: string;
  filePath: string;
  nodeCount: number;
  edgeCount: number;
  strokeCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface WhiteboardRecord {
  summary: WhiteboardSummary;
  contentJson: string;
}

export interface WhiteboardLinkInput {
  nodeId: string;
  nodeTitle: string;
  fieldKey: string;
  targetKind: string;
  targetRef: string;
  snippet: string;
}

export interface WhiteboardBacklink {
  id: string;
  boardId: string;
  boardTitle: string;
  nodeId: string;
  nodeTitle: string;
  fieldKey: string;
  targetKind: string;
  targetRef: string;
  snippet: string;
  updatedAt: number;
}

export interface WhiteboardFocusRequest {
  id: number;
  boardId: string;
  nodeId: string;
}

export interface WhiteboardFieldTemplate {
  id: string;
  label: string;
  defaultTitle: string;
  tone: WhiteboardColorTone;
  fields: Array<{ key: string; value: string }>;
}

export const WHITEBOARD_FIELD_TEMPLATES: readonly WhiteboardFieldTemplate[] = [
  {
    id: 'concept',
    label: '概念定义',
    defaultTitle: '核心概念',
    tone: 'sapphire',
    fields: [
      { key: '定义', value: '' },
      { key: '关键公式/机制', value: '' },
      { key: '典型案例', value: '' },
      { key: '关联笔记', value: '' },
    ],
  },
  {
    id: 'paper',
    label: '论文拆解',
    defaultTitle: '论文结构卡',
    tone: 'violet',
    fields: [
      { key: '研究问题', value: '' },
      { key: '核心方法', value: '' },
      { key: '关键结论', value: '' },
      { key: '局限与延伸', value: '' },
    ],
  },
  {
    id: 'analysis',
    label: '分析模型',
    defaultTitle: '分析框架',
    tone: 'emerald',
    fields: [
      { key: '假设前提', value: '' },
      { key: '核心指标', value: '' },
      { key: '推导路径', value: '' },
      { key: '风险约束', value: '' },
    ],
  },
  {
    id: 'blank',
    label: '自定义字段',
    defaultTitle: '字段卡片',
    tone: 'neutral',
    fields: [
      { key: '字段 1', value: '' },
      { key: '字段 2', value: '' },
    ],
  },
];

export const WHITEBOARD_TONE_OPTIONS: ReadonlyArray<{
  id: WhiteboardColorTone;
  label: string;
  swatch: string;
}> = [
  { id: 'neutral', label: '冷灰', swatch: '#64748b' },
  { id: 'sapphire', label: '蓝宝石', swatch: '#2563eb' },
  { id: 'emerald', label: '松石绿', swatch: '#059669' },
  { id: 'amber', label: '琥珀金', swatch: '#d97706' },
  { id: 'violet', label: '靛青紫', swatch: '#7c3aed' },
  { id: 'rose', label: '砖红', swatch: '#dc2626' },
];

export const WHITEBOARD_PEN_COLORS = [
  { id: 'ink', label: '墨黑/主色', value: '#1e293b' },
  { id: 'sapphire', label: '蓝宝石', value: '#2563eb' },
  { id: 'emerald', label: '深青绿', value: '#059669' },
  { id: 'amber', label: '琥珀橙', value: '#d97706' },
  { id: 'rose', label: '朱红', value: '#dc2626' },
] as const;

export const ENTITY_KIND_LABEL_ZH: Record<WhiteboardEntityKind, string> = {
  doc: '笔记',
  mindmap: '导图',
  ebook: '电子书',
  paper: '论文',
  video: '视频',
};
