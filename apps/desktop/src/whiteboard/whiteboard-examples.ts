import type {
  WhiteboardDocument,
  WhiteboardEdge,
  WhiteboardNode,
  WhiteboardShape,
} from './whiteboard-types';

export interface WhiteboardExample {
  title: string;
  description: string;
  scene: WhiteboardDocument;
}

type NodeInput = [
  id: string,
  title: string,
  shape: WhiteboardShape | 'text',
  x: number,
  y: number,
  width: number,
  height: number,
  tone?: WhiteboardNode['tone'],
];
type EdgeInput = [
  from: string,
  to: string,
  label?: string,
  fromSide?: WhiteboardEdge['fromSide'],
  toSide?: WhiteboardEdge['toSide'],
];

function example(
  id: string,
  title: string,
  description: string,
  nodes: NodeInput[],
  edges: EdgeInput[] = [],
): WhiteboardExample {
  return {
    title,
    description,
    scene: {
      id,
      title,
      category: '默认白板',
      version: 1,
      updatedAt: 0,
      viewport: { x: 0, y: 0, zoom: 1 },
      nodes: nodes.map(
        ([nodeId, text, shape, x, y, width, height, tone], zIndex) => ({
          id: nodeId,
          title: text,
          type: shape === 'text' ? 'text' : 'shape',
          shape: shape === 'text' ? undefined : shape,
          x,
          y,
          width,
          height,
          zIndex,
          tone: tone ?? 'neutral',
        }),
      ),
      edges: edges.map(
        ([fromNode, toNode, label, fromSide, toSide], index) => ({
          id: `${id}-edge-${index}`,
          fromNode,
          toNode,
          fromSide: fromSide ?? 'right',
          toSide: toSide ?? 'left',
          label: label ?? '',
          tone: 'neutral',
          style: 'straight',
          arrow: true,
        }),
      ),
      strokes: [],
    },
  };
}

export const WHITEBOARD_EXAMPLES = [
  example(
    'decision-flow',
    '判断流程',
    '用菱形表示条件，区分两条处理路径。',
    [
      ['start', '收到请求', 'ellipse', 0, 52, 82, 38, 'sapphire'],
      ['check', '校验通过？', 'diamond', 121, 35, 106, 72, 'amber'],
      ['ok', '执行处理', 'rectangle', 270, 52, 85, 38, 'emerald'],
      ['fail', '返回错误', 'rectangle', 131, 150, 86, 34, 'rose'],
    ],
    [
      ['start', 'check'],
      ['check', 'ok', '是'],
      ['check', 'fail', '否', 'bottom', 'top'],
    ],
  ),
  example(
    'data-flow',
    '系统数据流',
    '把入口、处理与存储串成一条数据链。',
    [
      ['client', '客户端', 'rectangle', 0, 25, 76, 42, 'sapphire'],
      ['service', '业务服务', 'rectangle', 111, 25, 88, 42, 'violet'],
      ['storage', '数据存储', 'ellipse', 245, 25, 90, 42, 'emerald'],
      ['log', '日志记录', 'rectangle', 111, 105, 88, 36, 'neutral'],
    ],
    [
      ['client', 'service'],
      ['service', 'storage'],
      ['service', 'log', '', 'bottom', 'top'],
    ],
  ),
  example(
    'concept-map',
    '概念关系',
    '把一个主题、两项依据和结论联系起来。',
    [
      ['question', '研究问题', 'ellipse', 0, 51, 84, 40, 'sapphire'],
      ['data', '观察数据', 'rectangle', 125, 10, 85, 36, 'emerald'],
      ['source', '参考资料', 'rectangle', 125, 96, 85, 36, 'amber'],
      ['insight', '初步结论', 'rectangle', 254, 51, 90, 40, 'violet'],
    ],
    [
      ['question', 'data'],
      ['question', 'source'],
      ['data', 'insight'],
      ['source', 'insight'],
    ],
  ),
  example(
    'shape-legend',
    '基础图例',
    '给白板注明形状和箭头各代表什么。',
    [
      ['step', '', 'rectangle', 0, 0, 56, 30, 'sapphire'],
      ['step-label', '步骤或操作', 'text', 65, 0, 94, 30],
      ['decision', '', 'diamond', 188, 0, 56, 30, 'amber'],
      ['decision-label', '条件判断', 'text', 253, 0, 92, 30],
      ['endpoint', '', 'ellipse', 0, 51, 56, 30, 'emerald'],
      ['endpoint-label', '开始或结束', 'text', 65, 51, 94, 30],
      ['arrow-start', '', 'ellipse', 188, 63, 4, 4],
      ['arrow-end', '', 'ellipse', 243, 63, 4, 4],
      ['arrow-label', '流向或依赖', 'text', 253, 51, 92, 30],
    ],
    [['arrow-start', 'arrow-end']],
  ),
] as const;
