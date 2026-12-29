import type { SVGProps } from 'react';

type IconProps = SVGProps<SVGSVGElement> & { size?: number };

function Svg({ size = 14, children, ...props }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.55"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      {children}
    </svg>
  );
}

/** Engineering Studio brand emblem — architectural diamond blueprint */
export function IconStudioLogo(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M8 1.8L13.8 5.2v5.6L8 14.2 2.2 10.8V5.2L8 1.8z" />
      <path d="M2.2 5.2L8 8.6l5.8-3.4M8 8.6v5.6" />
      <circle cx="8" cy="5.2" r="0.9" fill="currentColor" stroke="none" />
    </Svg>
  );
}

/** Crisp 6-dot drag grip handle */
export function IconGrip(props: IconProps) {
  return (
    <Svg {...props} stroke="none" fill="currentColor">
      <circle cx="5.75" cy="4" r="1.05" />
      <circle cx="10.25" cy="4" r="1.05" />
      <circle cx="5.75" cy="8" r="1.05" />
      <circle cx="10.25" cy="8" r="1.05" />
      <circle cx="5.75" cy="12" r="1.05" />
      <circle cx="10.25" cy="12" r="1.05" />
    </Svg>
  );
}

export function IconPlan(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="2.6" y="2.2" width="10.8" height="11.6" rx="1.6" />
      <path d="M5.2 5.6h5.6M5.2 8.2h5.6M5.2 10.8h3.4" />
    </Svg>
  );
}

export function IconBlocks(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="2.2" y="2.4" width="4.8" height="4.8" rx="1" />
      <rect x="9" y="2.4" width="4.8" height="4.8" rx="1" />
      <rect x="2.2" y="9" width="4.8" height="4.8" rx="1" />
      <path d="M11.4 9.2v4.4M9.2 11.4h4.4" />
    </Svg>
  );
}

export function IconUndo(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M4.5 6.4H10a3.4 3.4 0 1 1 0 6.8H7.4" />
      <path d="M6.5 4L4 6.4 6.5 8.8" />
    </Svg>
  );
}

export function IconRedo(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M11.5 6.4H6a3.4 3.4 0 1 0 0 6.8h2.6" />
      <path d="M9.5 4L12 6.4 9.5 8.8" />
    </Svg>
  );
}

export function IconMore(props: IconProps) {
  return (
    <Svg {...props} stroke="none" fill="currentColor">
      <circle cx="3.5" cy="8" r="1.15" />
      <circle cx="8" cy="8" r="1.15" />
      <circle cx="12.5" cy="8" r="1.15" />
    </Svg>
  );
}

export function IconClose(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M4.2 4.2l7.6 7.6M11.8 4.2l-7.6 7.6" />
    </Svg>
  );
}

export function IconPlus(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M8 3.2v9.6M3.2 8h9.6" />
    </Svg>
  );
}

export function IconMinus(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M3.4 8h9.2" />
    </Svg>
  );
}

export function IconSpark(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M8 2.1l1.35 3.9 3.9 1.35-3.9 1.35L8 12.6l-1.35-3.9-3.9-1.35 3.9-1.35L8 2.1z" />
    </Svg>
  );
}

export function IconCanvas(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="2.1" y="2.4" width="4.6" height="3.8" rx="0.9" />
      <rect x="9.3" y="9.8" width="4.6" height="3.8" rx="0.9" />
      <path d="M6.7 4.3h2.1a1.4 1.4 0 0 1 1.4 1.4v2.3M8.9 6.7l1.3 1.3 1.3-1.3" />
    </Svg>
  );
}

export function IconStar({
  filled,
  ...props
}: IconProps & { filled?: boolean }) {
  return (
    <Svg {...props}>
      <path
        d="M8 2.3l1.75 3.55 3.92.57-2.84 2.76.67 3.9L8 11.24 4.5 13.08l.67-3.9-2.84-2.76 3.92-.57L8 2.3z"
        fill={filled ? 'currentColor' : 'none'}
      />
    </Svg>
  );
}

export function IconSearch(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="7.1" cy="7.1" r="4.2" />
      <path d="M10.4 10.4l3.1 3.1" />
    </Svg>
  );
}

export function IconCheck(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M3.2 8.4l3 3.1 6.6-6.8" />
    </Svg>
  );
}

export function IconChevron(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M6 3.8L10.2 8 6 12.2" />
    </Svg>
  );
}

export function IconAlert(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M8 2.4L14 13H2L8 2.4z" />
      <path d="M8 6.4v3M8 11.2h.01" />
    </Svg>
  );
}

export function IconSplit(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="2.1" y="2.8" width="11.8" height="10.4" rx="1.4" />
      <path d="M8 2.8v10.4" />
    </Svg>
  );
}

export function IconLink(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M6.4 9.6l3.2-3.2" />
      <path d="M5.4 6.6L3.9 8.1a2.3 2.3 0 0 0 3.25 3.25l1.5-1.5M10.6 9.4l1.5-1.5A2.3 2.3 0 0 0 8.85 4.65l-1.5 1.5" />
    </Svg>
  );
}

export function IconLayout(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="2.2" y="2.4" width="4.4" height="4.4" rx="0.9" />
      <rect x="9.4" y="2.4" width="4.4" height="4.4" rx="0.9" />
      <rect x="2.2" y="9.2" width="4.4" height="4.4" rx="0.9" />
      <rect x="9.4" y="9.2" width="4.4" height="4.4" rx="0.9" />
    </Svg>
  );
}

export function IconFit(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M2.5 5.6V3.3a.8.8 0 0 1 .8-.8h2.3M13.5 5.6V3.3a.8.8 0 0 0-.8-.8h-2.3M2.5 10.4v2.3a.8.8 0 0 0 .8.8h2.3M13.5 10.4v2.3a.8.8 0 0 1-.8.8h-2.3" />
    </Svg>
  );
}

export function IconArrowUpRight(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M4.8 11.2l6.4-6.4M6.4 4.8h4.8v4.8" />
    </Svg>
  );
}

export function IconCopy(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="5.5" y="5.5" width="7.8" height="7.8" rx="1.2" />
      <path d="M3.2 10.5V3.9a1.2 1.2 0 0 1 1.2-1.2h6.6" />
    </Svg>
  );
}

export function IconTrash(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M3 4.5h10M6.2 4.5V3.1a.9.9 0 0 1 .9-.9h1.8a.9.9 0 0 1 .9.9v1.4" />
      <path d="M4.5 4.5l.6 8.3a1.1 1.1 0 0 0 1.1 1h3.6a1.1 1.1 0 0 0 1.1-1l.6-8.3" />
    </Svg>
  );
}

export function IconNest(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M4.2 3.2v6a1.4 1.4 0 0 0 1.4 1.4h6.2" />
      <path d="M9.4 8.2L11.8 10.6 9.4 13" />
    </Svg>
  );
}

export function IconTable(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="2.2" y="2.8" width="11.6" height="10.4" rx="1.2" />
      <path d="M2.2 6.3h11.6M6.5 6.3v6.9" />
    </Svg>
  );
}

export function IconSend(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M2.6 8h10.8M8.8 3.6L13.4 8l-4.6 4.4" />
    </Svg>
  );
}

export function IconDownload(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M8 2.5v7.4M5.2 7.3L8 10.1l2.8-2.8M2.8 12.8h10.4" />
    </Svg>
  );
}

export function IconUpload(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M8 10.2V2.8M5.2 5.4L8 2.6l2.8 2.8M2.8 12.8h10.4" />
    </Svg>
  );
}

export function IconFileCode(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M4 2.2h5.2L12.6 5.6v8.2H4V2.2z" />
      <path d="M9 2.2v3.6h3.6M6.7 8.4L5.6 9.5l1.1 1.1M9.3 8.4l1.1 1.1-1.1 1.1" />
    </Svg>
  );
}

export function IconTarget(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="8" cy="8" r="5.5" />
      <circle cx="8" cy="8" r="2.6" />
      <circle cx="8" cy="8" r="0.7" fill="currentColor" stroke="none" />
    </Svg>
  );
}

export function IconCode(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M5.4 4.8L2.4 8l3 3.2M10.6 4.8L13.6 8l-3 3.2M8.9 3.6L7.1 12.4" />
    </Svg>
  );
}

export function IconLayers(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M8 2.3L13.6 5.4 8 8.5 2.4 5.4 8 2.3z" />
      <path d="M2.4 8.2L8 11.3l5.6-3.1M2.4 10.9L8 14l5.6-3.1" />
    </Svg>
  );
}

export function IconDatabase(props: IconProps) {
  return (
    <Svg {...props}>
      <ellipse cx="8" cy="4.2" rx="4.8" ry="1.8" />
      <path d="M3.2 4.2v7.6c0 1 2.15 1.8 4.8 1.8s4.8-.8 4.8-1.8V4.2" />
      <path d="M3.2 8c0 1 2.15 1.8 4.8 1.8s4.8-.8 4.8-1.8" />
    </Svg>
  );
}

export function IconServer(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="2.4" y="2.6" width="11.2" height="4.4" rx="1.1" />
      <rect x="2.4" y="9" width="11.2" height="4.4" rx="1.1" />
      <circle cx="4.8" cy="4.8" r="0.65" fill="currentColor" stroke="none" />
      <circle cx="4.8" cy="11.2" r="0.65" fill="currentColor" stroke="none" />
    </Svg>
  );
}

export function IconBrowser(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="2.2" y="2.6" width="11.6" height="10.8" rx="1.5" />
      <path d="M2.2 5.8h11.6M4.4 4.2h.01M6.4 4.2h.01" />
    </Svg>
  );
}

export function IconBraces(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M5.8 3c-1.1 0-1.6.6-1.6 1.6v1.9c0 .8-.5 1.3-1.2 1.5.7.2 1.2.7 1.2 1.5v1.9c0 1 .5 1.6 1.6 1.6" />
      <path d="M10.2 3c1.1 0 1.6.6 1.6 1.6v1.9c0 .8.5 1.3 1.2 1.5-.7.2-1.2.7-1.2 1.5v1.9c0 1-.5 1.6-1.6 1.6" />
    </Svg>
  );
}

export function IconBranch(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="4.5" cy="3.8" r="1.4" />
      <circle cx="4.5" cy="12.2" r="1.4" />
      <circle cx="11.5" cy="6.2" r="1.4" />
      <path d="M4.5 5.2v5.6M11.5 7.6c0 2.3-1.6 3.2-5.6 3.2" />
    </Svg>
  );
}

export function IconPuzzle(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M3 6.2h2.2a1.3 1.3 0 1 1 2.6 0H10v2.2a1.3 1.3 0 1 1 0 2.6v2H3V6.2z" />
      <path d="M10 3h3v3.2" />
    </Svg>
  );
}

export function IconTree(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="8" cy="3.6" r="1.4" />
      <circle cx="4.2" cy="11.8" r="1.4" />
      <circle cx="11.8" cy="11.8" r="1.4" />
      <path d="M7.2 4.8L4.9 10.5M8.8 4.8l2.3 5.7" />
    </Svg>
  );
}

export function IconChart(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M2.5 13h11M3.6 10.6l3-3.2 2.4 2.1 3.6-4.5" />
      <path d="M10.5 5h2.1v2.1" />
    </Svg>
  );
}

export function IconShieldCheck(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M8 2.2l5 2v3.7c0 3-2.1 5-5 5.9-2.9-.9-5-2.9-5-5.9V4.2l5-2z" />
      <path d="M5.7 8.1l1.6 1.6 3.1-3.3" />
    </Svg>
  );
}

export function IconStepForward(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="8" cy="8" r="5.6" />
      <path d="M6.8 5.6L9.8 8l-3 2.4" />
    </Svg>
  );
}

export function IconCube(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M8 2.2l5.2 2.8v6L8 13.8 2.8 11V5L8 2.2z" />
      <path d="M2.8 5L8 7.8 13.2 5M8 7.8v6" />
    </Svg>
  );
}

export function IconFunction(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M9.8 3.2c-1.4 0-2 .8-2.2 2.3l-.9 5.5c-.2 1.2-.8 1.8-1.9 1.8" />
      <path d="M4.8 7.4h4.4M10.6 9l2.4 2.4M13 9l-2.4 2.4" />
    </Svg>
  );
}

export function IconStore(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M2.6 6.2L3.8 2.8h8.4l1.2 3.4" />
      <path d="M2.6 6.2a1.8 1.8 0 0 0 3.6 0 1.8 1.8 0 0 0 3.6 0 1.8 1.8 0 0 0 3.6 0" />
      <path d="M3.6 8v5.2h8.8V8M6.6 13.2v-2.8h2.8v2.8" />
    </Svg>
  );
}

export function IconBookStack(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M3.2 3.2h4.2c.8 0 1.4.6 1.4 1.4v8.2c0-.6-.6-1.1-1.4-1.1H3.2V3.2z" />
      <path d="M12.8 3.2H8.8c-.8 0-1.4.6-1.4 1.4v8.2c0-.6.6-1.1 1.4-1.1h4V3.2z" />
    </Svg>
  );
}

/** Whiteboard-aligned Canvas Interaction Dock Icons */
export function IconCursor(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M3.4 2.4l8.8 5.2-3.8 1.2-1.9 3.6-3.1-10z" />
    </Svg>
  );
}

export function IconMarquee(props: IconProps) {
  return (
    <Svg {...props}>
      <rect
        x="2.6"
        y="2.6"
        width="10.8"
        height="10.8"
        rx="1.6"
        strokeDasharray="2.4 2"
      />
    </Svg>
  );
}

export function IconHand(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M5.4 8.5V4.6a.9.9 0 0 1 1.8 0v2.9" />
      <path d="M7.2 7.2V3.6a.9.9 0 0 1 1.8 0v3.9" />
      <path d="M9 7.5V4.4a.9.9 0 0 1 1.8 0v3.5" />
      <path d="M10.8 7.8V5.9a.9.9 0 0 1 1.8 0v4.1a3.6 3.6 0 0 1-3.6 3.6H7.6a3.2 3.2 0 0 1-2.8-1.6L3.4 9.2a.95.95 0 0 1 1.5-1.1l.5.4" />
    </Svg>
  );
}

export function IconGroupBox(props: IconProps) {
  return (
    <Svg {...props}>
      <rect
        x="2.2"
        y="2.4"
        width="11.6"
        height="11.2"
        rx="1.8"
        strokeDasharray="3 2"
      />
      <path d="M4.6 5.4h3.8" />
    </Svg>
  );
}

export function IconOperator(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M3.2 5.4h3.6M5 3.6v3.6M9.6 5.4h3.2M9.4 10.6h3.4M9.4 12.8h3.4M3.5 12.6l3.2-3.2" />
    </Svg>
  );
}

export function IconRepeat(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M11.6 3.2l1.8 1.8-1.8 1.8" />
      <path d="M3.2 7.4V6.2A1.2 1.2 0 0 1 4.4 5h9" />
      <path d="M4.4 12.8L2.6 11l1.8-1.8" />
      <path d="M12.8 8.6v1.2a1.2 1.2 0 0 1-1.2 1.2h-9" />
    </Svg>
  );
}

export function CategoryIcon({
  name,
  size = 13,
}: {
  name: string;
  size?: number;
}) {
  switch (name) {
    case '需求分析':
      return <IconTarget size={size} className="es-cat-icon" />;
    case '语言选型':
      return <IconCode size={size} className="es-cat-icon" />;
    case '软件架构':
      return <IconLayers size={size} className="es-cat-icon" />;
    case '数据库':
      return <IconDatabase size={size} className="es-cat-icon" />;
    case '后端开发':
      return <IconServer size={size} className="es-cat-icon" />;
    case '前端开发':
      return <IconBrowser size={size} className="es-cat-icon" />;
    case '语言基础':
      return <IconBraces size={size} className="es-cat-icon" />;
    case '编程范式':
      return <IconBranch size={size} className="es-cat-icon" />;
    case '设计模式':
      return <IconPuzzle size={size} className="es-cat-icon" />;
    case '数据结构与算法':
      return <IconTree size={size} className="es-cat-icon" />;
    case '数据与机器学习':
      return <IconChart size={size} className="es-cat-icon" />;
    case '工程交付':
      return <IconShieldCheck size={size} className="es-cat-icon" />;
    default:
      return <IconLayers size={size} className="es-cat-icon" />;
  }
}

export function SectionIcon({
  name,
  size = 13,
}: {
  name: string;
  size?: number;
}) {
  if (name.includes('数据类型') || name.includes('集合')) {
    return <IconBraces size={size} className="es-cat-icon" />;
  }
  if (name.includes('运算符') || name.includes('表达式')) {
    return <IconOperator size={size} className="es-cat-icon" />;
  }
  if (name.includes('分支') || name.includes('循环')) {
    return <IconRepeat size={size} className="es-cat-icon" />;
  }
  if (name.includes('函数')) {
    return <IconFunction size={size} className="es-cat-icon" />;
  }
  if (
    name.includes('面向对象') ||
    name.includes('结构体') ||
    name.includes('类')
  ) {
    return <IconCube size={size} className="es-cat-icon" />;
  }
  return <IconDatabase size={size} className="es-cat-icon" />;
}
