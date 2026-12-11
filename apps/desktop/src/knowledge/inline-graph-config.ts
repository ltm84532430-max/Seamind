import { isMap, isScalar, parseDocument } from 'yaml';

export interface InlineGraphConfig {
  scope: 'local' | 'global';
  center: string;
  depth: number;
  height: number;
  showIncoming: boolean;
  showOutgoing: boolean;
  showOrphans: boolean;
}

export const inlineGraphFence = 'knowledge-graph';
export const defaultInlineGraphConfig: InlineGraphConfig = {
  scope: 'local',
  center: 'current',
  depth: 1,
  height: 380,
  showIncoming: true,
  showOutgoing: true,
  showOrphans: false,
};

export const defaultInlineGraphMarkdown =
  '\n\n```knowledge-graph\nscope: local\ncenter: current\ndepth: 1\nheight: 380\nshowIncoming: true\nshowOutgoing: true\nshowOrphans: false\n```\n';

export function parseInlineGraphConfig(
  source: string,
): InlineGraphConfig | null {
  const config = parseDocument(source);
  if (config.errors.length || (config.contents && !isMap(config.contents)))
    return null;
  const value = (name: keyof InlineGraphConfig) => {
    const token = config.get(name, true);
    return isScalar(token) ? token.value : undefined;
  };
  const getNumber = (name: 'depth' | 'height', min: number, max: number) => {
    const input = value(name);
    return typeof input === 'number' && Number.isFinite(input)
      ? Math.max(min, Math.min(max, Math.round(input)))
      : defaultInlineGraphConfig[name];
  };
  const center = value('center');
  return {
    scope: value('scope') === 'global' ? 'global' : 'local',
    center:
      typeof center === 'string' && center.trim() ? center.trim() : 'current',
    depth: getNumber('depth', 1, 5),
    height: getNumber('height', 280, 720),
    showIncoming: value('showIncoming') !== false,
    showOutgoing: value('showOutgoing') !== false,
    showOrphans: value('showOrphans') === true,
  };
}
