import type { Connection, Topic } from './atlas-model';

export type Direction = 'both' | 'in' | 'out';
export const width = 240,
  height = 104;
const column = 298,
  row = 144,
  marginX = 16;
const lanes = [
  { title: '产品工作区', names: ['阅读与媒体', '知识与创作', '智能与开发'] },
  { title: '应用与集成', names: ['界面与交互', '应用入口', '运行与集成'] },
  { title: '基础与保障', names: ['数据与存储', '共享能力', '工程与验证'] },
];
type Point = { x: number; y: number };

// Only use curated lanes for an unambiguous, complete set of local topics.
export function positions(
  topics: Pick<Topic, 'name' | 'key'>[],
  narrow: boolean,
) {
  const names = new Map(topics.map((t) => [t.name, t]));
  const order = lanes.flatMap((l) => l.names);
  const grouped =
    topics.length === order.length && order.every((n) => names.has(n));
  const sorted = grouped ? order.map((n) => names.get(n)!) : topics;
  const cols = grouped
    ? 3
    : topics.length < 2
      ? 1
      : topics.length < 5 || narrow
        ? 2
        : 3;
  const rows = Math.ceil(topics.length / cols);
  const places = new Map<string, Point>();
  const top = grouped ? 44 : 22;
  sorted.forEach((t, i) =>
    places.set(t.key, {
      x: marginX + column * Math.floor(i / rows),
      y: top + row * (i % rows),
    }),
  );
  return {
    places,
    headers: grouped
      ? lanes.map((l, i) => ({ text: l.title, x: marginX + column * i }))
      : [],
    w: marginX * 2 + width + column * (cols - 1),
    h: top + height + row * (rows - 1) + 18,
  };
}

export function connections(
  edges: Connection[],
  focus: string,
  direction: Direction,
) {
  const byNeighbour = new Map<
    string,
    { edge: Connection; reverse?: Connection }
  >();
  for (const edge of edges) {
    const outgoing = edge.from === focus;
    if (!outgoing && edge.to !== focus) continue;
    if ((direction === 'in' && outgoing) || (direction === 'out' && !outgoing))
      continue;
    const id = outgoing ? edge.to : edge.from;
    const other = byNeighbour.get(id);
    if (!other) byNeighbour.set(id, { edge });
    else if (outgoing) byNeighbour.set(id, { edge, reverse: other.edge });
    else other.reverse = edge;
  }
  return [...byNeighbour.values()];
}

// Keep every turn in a gutter. The source port depends on the target row,
// never on hover or relation order, so filtering leaves surviving wires still.
export function route(a: Point, b: Point): Point[] {
  const dx = Math.sign(b.x - a.x),
    dy = Math.sign(b.y - a.y);
  const delta = (b.y - a.y) / row;
  if (dx === 0 && Math.abs(delta) === 1) {
    const x = a.x + width / 2;
    return [
      { x, y: a.y + (dy > 0 ? height : 0) },
      { x, y: b.y + (dy < 0 ? height : 0) },
    ];
  }
  const long = Math.abs(b.x - a.x) > column;
  const side = dx || (a.x === marginX ? 1 : -1);
  const distance = Math.abs(delta);
  const track = long
    ? (dy || -1) * (distance === 0 ? 13 : distance === 1 ? 24 : 35)
    : dx === 0
      ? 40 * dy
      : Math.max(-32, Math.min(32, delta * 9));
  const start = {
    x: a.x + (side > 0 ? width : 0),
    y: a.y + height / 2 + track,
  };
  const end = {
    x: b.x + ((dx ? -side : side) > 0 ? width : 0),
    y: b.y + height / 2,
  };
  if (!dx) end.y -= dy * 30;
  if (!long && !dy) return [start, end];
  const lane = !dx
    ? 10
    : long
      ? Math.max(10, 28 - 4 * distance)
      : Math.max(12, 48 - distance * 7);
  const x = start.x + side * lane;
  if (!long) return [start, { x, y: start.y }, { x, y: end.y }, end];
  // Cross immediately above the target when descending, below it when ascending.
  const y = dy === 0 ? b.y - 11 : b.y + height / 2 - dy * (row / 2);
  const x2 = end.x - side * (16 + Math.min(distance, 4) * 6);
  return [
    start,
    { x, y: start.y },
    { x, y },
    { x: x2, y },
    { x: x2, y: end.y },
    end,
  ];
}
export function wire(points: Point[]) {
  const xy = ({ x, y }: Point) => x + ' ' + y;
  let path = 'M' + xy(points[0]);
  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i];
    const trim = (q: Point) => ({
      x: p.x + Math.sign(q.x - p.x) * Math.min(5, Math.abs(q.x - p.x) / 2),
      y: p.y + Math.sign(q.y - p.y) * Math.min(5, Math.abs(q.y - p.y) / 2),
    });
    path +=
      ' L' +
      xy(trim(points[i - 1])) +
      ' Q' +
      xy(p) +
      ' ' +
      xy(trim(points[i + 1]));
  }
  return path + ' L' + xy(points[points.length - 1]);
}
