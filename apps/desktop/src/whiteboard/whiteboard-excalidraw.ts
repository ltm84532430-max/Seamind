import {
  findGroupChildIds,
  getNodeAnchorPoint,
  pickNearestSide,
  type Point2D,
} from './whiteboard-geometry';
import {
  isWhiteboardShape,
  validWhiteboardImage,
} from './whiteboard-primitives';
import type {
  WhiteboardColorTone,
  WhiteboardDocument,
  WhiteboardEdge,
  WhiteboardNode,
  WhiteboardSide,
  WhiteboardStroke,
} from './whiteboard-types';

type JsonObject = Record<string, unknown>;
type DrawPoint = [number, number];
const COLORS: Record<WhiteboardColorTone, string> = {
  neutral: '#1e1e1e',
  sapphire: '#1971c2',
  emerald: '#2f9e44',
  amber: '#f08c00',
  violet: '#6741d9',
  rose: '#e03131',
};
const SIDES: Record<WhiteboardSide, DrawPoint> = {
  top: [0.5, 0],
  right: [1, 0.5],
  bottom: [0.5, 1],
  left: [0, 0.5],
};
const asObject = (value: unknown): JsonObject =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as JsonObject)
    : {};
const asString = (value: unknown) => (typeof value === 'string' ? value : '');
const finite = (value: unknown, fallback = 0) =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback;
const toneOf = (value: unknown) =>
  (Object.keys(COLORS) as WhiteboardColorTone[]).find(
    (tone) => COLORS[tone] === value,
  ) ?? 'neutral';
const positions = (value: unknown): DrawPoint[] =>
  Array.isArray(value)
    ? value.filter(
        (point): point is DrawPoint =>
          Array.isArray(point) &&
          point.length >= 2 &&
          Number.isFinite(point[0]) &&
          Number.isFinite(point[1]),
      )
    : [];

function worldPoints(element: JsonObject): Point2D[] {
  const x = finite(element.x);
  const y = finite(element.y);
  const angle = finite(element.angle);
  const cx = finite(element.width) / 2;
  const cy = finite(element.height) / 2;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return positions(element.points).map(([px, py]) => ({
    x: x + cx + (px - cx) * cos - (py - cy) * sin,
    y: y + cy + (px - cx) * sin + (py - cy) * cos,
  }));
}

function bindingSide(
  node: WhiteboardNode,
  binding: JsonObject,
  point: Point2D,
) {
  const fixed = positions([binding.fixedPoint])[0];
  return fixed
    ? pickNearestSide(node, {
        x: node.x + fixed[0] * node.width,
        y: node.y + fixed[1] * node.height,
      })
    : pickNearestSide(node, point);
}

export function readExcalidraw(
  data: unknown,
  title: string,
): { scene: WhiteboardDocument; notices: string[] } {
  const input = asObject(data);
  if (input.type !== 'excalidraw' || !Array.isArray(input.elements)) {
    throw new Error('文件不是有效的 Excalidraw 场景。');
  }
  const warnings = new Set<string>();
  const elements = new Map<string, JsonObject>();
  for (const item of input.elements) {
    const raw = asObject(item);
    const id = asString(raw.id);
    if (!id || raw.isDeleted === true) continue;
    if (elements.has(id)) throw new Error('Excalidraw 文件包含重复元素标识。');
    elements.set(id, raw);
  }
  const files = asObject(input.files);
  const labels = new Map<string, string>();
  for (const element of elements.values()) {
    const container = asString(element.containerId);
    if (element.type === 'text' && elements.has(container))
      labels.set(container, asString(element.text));
  }
  const nodes = new Map<string, WhiteboardNode>();
  const frames = new Map<string, string>();
  const edges: WhiteboardEdge[] = [];
  const strokes: WhiteboardStroke[] = [];
  for (const [id, raw] of elements) {
    const type = asString(raw.type);
    if (['arrow', 'freedraw', 'line'].includes(type)) continue;
    if (type === 'text' && labels.has(asString(raw.containerId))) continue;
    const common = {
      id,
      x: finite(raw.x),
      y: finite(raw.y),
      width: Math.max(1, Math.abs(finite(raw.width, 160))),
      height: Math.max(1, Math.abs(finite(raw.height, 54))),
      zIndex: nodes.size,
      tone: toneOf(raw.strokeColor),
      locked: raw.locked === true || undefined,
      title: labels.get(id) ?? '',
    };
    let node: WhiteboardNode | undefined;
    if (isWhiteboardShape(type)) {
      node = { ...common, type: 'shape', shape: type };
    } else if (type === 'text') {
      node = { ...common, type: 'text', title: asString(raw.text) };
    } else if (type === 'image') {
      const imageData = asObject(files[asString(raw.fileId)]).dataURL;
      if (validWhiteboardImage(imageData))
        node = { ...common, type: 'image', imageData };
      else warnings.add('缺失或格式不支持的图片已跳过。');
      if (
        raw.crop ||
        (Array.isArray(raw.scale) && raw.scale.some((v) => v === -1))
      )
        warnings.add('图片裁剪和翻转未转换。');
    } else if (type === 'frame' || type === 'magicframe') {
      node = {
        ...common,
        type: 'group',
        title: asString(raw.name),
        memberIds: [],
      };
      if (type === 'magicframe') warnings.add('智能画框已转换为普通画框。');
    } else if (type === 'stickyNote' || type === 'sticky') {
      node = {
        ...common,
        type: 'memo',
        title: '',
        markdown: common.title || asString(raw.text),
      };
    } else {
      warnings.add(`已跳过不支持的元素：${type || '未知类型'}。`);
    }
    if (node) {
      if (finite(raw.angle))
        warnings.add('已将旋转图形、图片和文本转换为轴对齐对象。');
      if (Array.isArray(raw.groupIds) && raw.groupIds.length)
        warnings.add('普通群组关系未转换，画框成员会保留。');
      nodes.set(id, node);
      if (typeof raw.frameId === 'string') frames.set(id, raw.frameId);
    }
  }

  for (const [id, raw] of elements) {
    const type = asString(raw.type);
    if (type !== 'arrow' && type !== 'freedraw' && type !== 'line') continue;
    const points = worldPoints(raw);
    if (points.length < 2) {
      warnings.add('已跳过坐标不完整的线条。');
      continue;
    }
    const first = points[0];
    const last = points[points.length - 1];
    const begin = asObject(raw.startBinding);
    const end = asObject(raw.endBinding);
    const from = nodes.get(asString(begin.elementId));
    const to = nodes.get(asString(end.elementId));
    if (
      type === 'arrow' &&
      from &&
      to &&
      from.id !== to.id &&
      from.type !== 'group' &&
      to.type !== 'group'
    ) {
      edges.push({
        id,
        fromNode: from.id,
        fromSide: bindingSide(from, begin, first),
        toNode: to.id,
        toSide: bindingSide(to, end, last),
        label: labels.get(id) ?? '',
        style: raw.elbowed ? 'orthogonal' : 'straight',
        tone: toneOf(raw.strokeColor),
        arrow: raw.endArrowhead !== null,
        dashed: raw.strokeStyle === 'dashed' || raw.strokeStyle === 'dotted',
        bends: points.slice(1, -1),
      });
      if (
        raw.startArrowhead ||
        (raw.endArrowhead && raw.endArrowhead !== 'arrow')
      )
        warnings.add('特殊箭头端点已转换为标准箭头。');
    } else if (type === 'line' && points.length === 2) {
      nodes.set(id, {
        id,
        type: 'shape',
        shape: 'line',
        title: '',
        x: Math.min(first.x, last.x),
        y: Math.min(first.y, last.y),
        width: Math.max(1, Math.abs(last.x - first.x)),
        height: Math.max(1, Math.abs(last.y - first.y)),
        reverseLine: last.x < first.x !== last.y < first.y,
        zIndex: nodes.size,
        tone: toneOf(raw.strokeColor),
        locked: raw.locked === true || undefined,
      });
      if (typeof raw.frameId === 'string') frames.set(id, raw.frameId);
    } else {
      const pressures = Array.isArray(raw.pressures) ? raw.pressures : [];
      strokes.push({
        id,
        tool: 'pen',
        color: /^#[\da-f]{6}$/i.test(asString(raw.strokeColor))
          ? asString(raw.strokeColor)
          : COLORS.neutral,
        width: Math.max(1, finite(raw.strokeWidth, 2)),
        opacity: Math.min(1, Math.max(0, finite(raw.opacity, 100) / 100)),
        points: points.map((point, i) => ({
          ...point,
          pressure: finite(pressures[i], 0.5),
        })),
      });
      if (type === 'arrow') warnings.add('未绑定两端的箭头按可擦除笔迹导入。');
      if (raw.frameId) warnings.add('画框内笔迹单独放置。');
    }
  }
  for (const [id, frameId] of frames) {
    const node = nodes.get(id);
    const frame = nodes.get(frameId);
    if (node?.type !== 'group' && frame?.type === 'group')
      frame.memberIds?.push(id);
    if (node?.type === 'group') warnings.add('嵌套画框已展平。');
  }
  if (!nodes.size && !strokes.length)
    warnings.add('此文件没有可导入的画布内容。');
  return {
    scene: {
      id: globalThis.crypto.randomUUID(),
      version: 1,
      title,
      category: '默认白板',
      viewport: { x: 0, y: 0, zoom: 1 },
      updatedAt: Date.now(),
      nodes: [...nodes.values()],
      edges,
      strokes,
    },
    notices: [...warnings],
  };
}

export function writeExcalidraw(scene: WhiteboardDocument) {
  type Element = JsonObject & {
    id: string;
    boundElements: { id: string; type: string }[] | null;
  };
  const elements: Element[] = [];
  const files: Record<string, JsonObject> = {};
  const notices = new Set<string>();
  const byId = new Map(scene.nodes.map((node) => [node.id, node]));
  const frameFor = new Map<string, string>();
  for (const frame of scene.nodes.filter((node) => node.type === 'group')) {
    for (const member of findGroupChildIds(frame, scene.nodes))
      frameFor.set(member, frame.id);
  }
  const elementById = new Map<string, Element>();
  function elementBase(
    id: string,
    type: string,
    x: number,
    y: number,
    width: number,
    height: number,
    color: string,
  ): Element {
    return {
      id,
      type,
      x,
      y,
      width,
      height,
      angle: 0,
      strokeColor: color,
      backgroundColor: 'transparent',
      fillStyle: 'solid',
      strokeWidth: 2,
      strokeStyle: 'solid',
      roughness: 0,
      opacity: 100,
      groupIds: [],
      frameId: frameFor.get(id) ?? null,
      roundness: null,
      seed: elements.length + 1,
      version: 1,
      versionNonce: elements.length + 1,
      isDeleted: false,
      boundElements: null,
      updated: scene.updatedAt,
      link: null,
      locked: false,
    };
  }
  const add = (element: Element) => {
    elements.push(element);
    elementById.set(element.id, element);
  };
  function label(element: Element, text: string, container: Element | null) {
    Object.assign(element, {
      text,
      originalText: text,
      fontSize: 16,
      fontFamily: 2,
      baseFontSize: null,
      textAlign: 'center',
      verticalAlign: 'middle',
      lineHeight: 1.25,
      autoResize: false,
      containerId: container?.id ?? null,
    });
    if (container)
      (container.boundElements ??= []).push({ type: 'text', id: element.id });
    add(element);
  }
  const nodes = [...scene.nodes].sort((a, b) => a.zIndex - b.zIndex);
  for (const node of nodes) {
    const type =
      node.type === 'group'
        ? 'frame'
        : node.type === 'text' || node.type === 'image'
          ? node.type
          : node.type === 'shape'
            ? (node.shape ?? 'rectangle')
            : 'rectangle';
    const element = elementBase(
      node.id,
      type,
      node.x,
      node.y,
      node.width,
      node.height,
      COLORS[node.tone] ?? COLORS.neutral,
    );
    element.locked = Boolean(node.locked);
    if (type === 'text') {
      label(element, node.title, null);
      continue;
    }
    if (type === 'frame') element.name = node.title;
    if (type === 'line') {
      if (node.reverseLine) element.y = node.y + node.height;
      Object.assign(element, {
        points: [
          [0, 0],
          [node.width, node.reverseLine ? -node.height : node.height],
        ],
        startBinding: null,
        endBinding: null,
        startArrowhead: null,
        endArrowhead: null,
        polygon: false,
      });
    }
    if (type === 'image') {
      if (!validWhiteboardImage(node.imageData)) {
        notices.add('无效图片已跳过。');
        continue;
      }
      const fileId = `file-${node.id}`;
      files[fileId] = {
        id: fileId,
        mimeType: node.imageData.slice(5, node.imageData.indexOf(';')),
        dataURL: node.imageData,
        created: scene.updatedAt,
      };
      Object.assign(element, {
        fileId,
        status: 'saved',
        scale: [1, 1],
        crop: null,
      });
    }
    add(element);
    if (['note', 'memo', 'field', 'ref'].includes(node.type)) {
      notices.add('主题、备注卡、字段卡和资料引用导出为普通形状及文字。');
    }
    if (node.links?.length || node.entityRef)
      notices.add('Seamind 的资料链接与反链语义仅保存在原生文件。');
    if (['rectangle', 'ellipse', 'diamond'].includes(type)) {
      const text = [
        node.title,
        ...(node.fields ?? []).map(({ key, value }) =>
          [key, value].filter(Boolean).join('：'),
        ),
        node.markdown,
      ]
        .filter(Boolean)
        .join('\n');
      if (text)
        label(
          elementBase(
            `label-${node.id}`,
            'text',
            node.x + 4,
            node.y + 4,
            Math.max(1, node.width - 8),
            Math.max(1, node.height - 8),
            COLORS.neutral,
          ),
          text,
          element,
        );
    }
  }
  for (const edge of scene.edges) {
    const from = byId.get(edge.fromNode);
    const to = byId.get(edge.toNode);
    if (!from || !to || !elementById.has(from.id) || !elementById.has(to.id))
      continue;
    const a = getNodeAnchorPoint(from, edge.fromSide);
    const b = getNodeAnchorPoint(to, edge.toSide);
    const points = [a, ...(edge.bends ?? []), b];
    const arrow = elementBase(
      edge.id,
      'arrow',
      a.x,
      a.y,
      Math.abs(a.x - b.x),
      Math.abs(a.y - b.y),
      COLORS[edge.tone] ?? COLORS.neutral,
    );
    Object.assign(arrow, {
      points: points.map(({ x, y }) => [x - a.x, y - a.y]),
      startBinding: {
        elementId: from.id,
        fixedPoint: SIDES[edge.fromSide],
        mode: 'orbit',
      },
      endBinding: {
        elementId: to.id,
        fixedPoint: SIDES[edge.toSide],
        mode: 'orbit',
      },
      startArrowhead: null,
      endArrowhead: edge.arrow ? 'arrow' : null,
      elbowed: false,
      strokeStyle: edge.dashed ? 'dashed' : 'solid',
    });
    add(arrow);
    for (const id of new Set([from.id, to.id]))
      (elementById.get(id)!.boundElements ??= []).push({
        type: 'arrow',
        id: arrow.id,
      });
    if (edge.label)
      label(
        elementBase(
          `label-${edge.id}`,
          'text',
          (a.x + b.x) / 2,
          (a.y + b.y) / 2,
          100,
          20,
          COLORS.neutral,
        ),
        edge.label,
        arrow,
      );
    if (edge.mindmap) notices.add('导图分支导出为普通绑定连线。');
    if (edge.style !== 'straight')
      notices.add('自动曲线和折线路由导出为直线或显式折点。');
  }
  for (const stroke of scene.strokes) {
    const first = stroke.points[0];
    if (!first) continue;
    const width =
      Math.max(...stroke.points.map((point) => point.x)) -
      Math.min(...stroke.points.map((point) => point.x));
    const height =
      Math.max(...stroke.points.map((point) => point.y)) -
      Math.min(...stroke.points.map((point) => point.y));
    const element = elementBase(
      stroke.id,
      'freedraw',
      first.x,
      first.y,
      width,
      height,
      stroke.color,
    );
    Object.assign(element, {
      opacity: stroke.opacity * 100,
      strokeWidth: stroke.width,
      points: stroke.points.map(({ x, y }) => [x - first.x, y - first.y]),
      pressures: stroke.points.map((point) => point.pressure ?? 0.5),
      simulatePressure: false,
    });
    add(element);
  }
  return {
    json: JSON.stringify(
      {
        type: 'excalidraw',
        version: 2,
        source: 'seamind',
        elements,
        files,
        appState: { viewBackgroundColor: '#ffffff' },
      },
      null,
      2,
    ),
    notices: [...notices],
  };
}
