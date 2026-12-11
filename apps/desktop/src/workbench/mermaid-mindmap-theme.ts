import {
  contrastRatio,
  isLightHex,
  mixHex,
  normalizeHex,
  pickReadableOnColor,
} from '../ui/theme-engine';

const branchColors = [
  '#80ADD8',
  '#83B8A5',
  '#D1A06E',
  '#B5A3DE',
  '#D19CAE',
  '#9CB99A',
];
const branchCount = 12;

/** Mermaid's base theme darkens its section colors even when the input palette is already dark. */
export function applyMermaidMindmapTheme(
  svg: SVGSVGElement,
  palette: {
    background: string;
    surface: string;
    text: string;
    accent: string;
  },
  darkTheme: boolean,
): void {
  if (!svg.classList.contains('mindmapDiagram')) return;
  const background = normalizeHex(palette.background);
  if (background ? isLightHex(background) : !darkTheme) return;

  const surface = normalizeHex(palette.surface) ?? '#262622';
  const text = normalizeHex(palette.text) ?? '#EDEBE6';
  const accent = normalizeHex(palette.accent) ?? '#D7AB6F';
  const canvas = background ?? surface;
  const readableLine = (color: string) => {
    if (contrastRatio(color, canvas) >= 3) return color;
    const ink = pickReadableOnColor(canvas);
    const mixed = mixHex(color, ink, 0.5);
    return contrastRatio(mixed, canvas) >= 3 ? mixed : ink;
  };
  const readableText = (fill: string) =>
    contrastRatio(text, fill) >= 4.5 ? text : pickReadableOnColor(fill);
  const rootFill = mixHex(surface, accent, 0.27);
  const id = `#${svg.id}`;
  const nodeShape = ':is(.node-bkg,.label-container)';
  const style = svg.ownerDocument.createElementNS(
    'http://www.w3.org/2000/svg',
    'style',
  );
  const rules = [
    `${id} .mindmap-node ${nodeShape}{fill:${surface};stroke:${readableLine(accent)};stroke-width:1.15px}`,
    `${id} .mindmap-node line{stroke:none}`,
    `${id} .mindmap-node :is(text,tspan){fill:${readableText(surface)}}`,
    `${id} .mindmap-node span{color:${readableText(surface)}}`,
    `${id} .edge{stroke:${readableLine(accent)};stroke-width:2.5px}`,
    `${id} .mindmap-node.section-root ${nodeShape}{fill:${rootFill};stroke:${readableLine(accent)};stroke-width:1.5px}`,
    `${id} .mindmap-node.section-root :is(text,tspan){fill:${readableText(rootFill)}}`,
    `${id} .mindmap-node.section-root span{color:${readableText(rootFill)}}`,
  ];
  for (let index = 0; index < branchCount; index += 1) {
    const line = readableLine(branchColors[index % branchColors.length]);
    const fill = mixHex(surface, line, 0.19);
    const section = `${id} .mindmap-node.section-${index}`;
    rules.push(
      `${section} ${nodeShape}{fill:${fill};stroke:${mixHex(surface, line, 0.64)};stroke-width:1.15px}`,
      `${section} :is(text,tspan){fill:${readableText(fill)}}`,
      `${section} span{color:${readableText(fill)}}`,
      `${id} .edge.section-edge-${index}{stroke:${line};stroke-width:2.5px}`,
    );
  }
  style.textContent = rules.join('\n');
  svg.append(style);
}
