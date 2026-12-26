import type {
  NotebookArtifactKind,
  NotebookCitation,
  PendingNotebookSource,
} from './types';

export const ARTIFACT_KIND_LABELS: Record<string, string> = {
  audio: '音频概览（播客）',
  mind_map: '思维导图',
  quiz: '测验题',
  flashcards: '复习闪卡',
  study_guide: '学习指南',
  report: '综合报告',
  slides: '演示文稿',
  video: '视频概览',
  infographic: '信息图',
  site: '网站',
  comic: '漫画',
};

export const STUDIO_SHORT_LABELS: Record<string, string> = {
  audio: '音频概览',
  slides: '演示文稿',
  video: '视频概览',
  mind_map: '思维导图',
  report: '报告',
  flashcards: '闪卡',
  quiz: '测验',
  infographic: '信息图',
  site: '网站',
  comic: '漫画',
  study_guide: '学习指南',
};

export function studioTileLabel(kind: NotebookArtifactKind): string {
  return STUDIO_SHORT_LABELS[kind] ?? artifactKindLabel(kind);
}

export function sourceKindBadge(kind: string, url?: string | null): string {
  const lower = (kind || '').trim().toLowerCase();
  const lowerUrl = (url || '').toLowerCase();
  if (
    lowerUrl.includes('youtube.com') ||
    lowerUrl.includes('youtube-nocookie.com') ||
    lowerUrl.includes('youtu.be') ||
    lower === 'yt' ||
    lower.includes('youtube')
  ) {
    return 'YT';
  }
  if (lower.includes('pdf')) return 'PDF';
  if (lower.includes('audio') || lower.includes('mp3') || lower.includes('m4a'))
    return 'AUD';
  if (lower.includes('web') || lower.includes('url') || lower.includes('link'))
    return 'WEB';
  if (
    lower.includes('note') ||
    lower.includes('text') ||
    lower.includes('copied')
  )
    return 'TXT';
  if (lower.includes('doc')) return 'DOC';
  if (lower.includes('drive') || lower.includes('slide')) return 'GD';
  return 'MD';
}

export function artifactKindLabel(kind: NotebookArtifactKind): string {
  return ARTIFACT_KIND_LABELS[kind] ?? kind;
}

export function artifactStatusLabel(status: string): string {
  const lower = status.toLowerCase();
  if (isArtifactReady(status)) return '已完成';
  if (lower.includes('fail') || lower.includes('error')) return '生成失败';
  if (
    lower.includes('pend') ||
    lower.includes('queue') ||
    lower.includes('run')
  )
    return '生成中';
  return status || '未知';
}

export function isArtifactReady(status: string): boolean {
  return /^(?:complete[d]?|ready|done)$/i.test(status.trim());
}

export function describePendingSource(source: PendingNotebookSource): string {
  if (source.kind === 'epub') {
    return source.subtitle || source.relativePath || source.title;
  }
  if (source.kind === 'url') {
    return source.url || source.title;
  }
  if (source.kind === 'markdown') {
    const chars = source.markdown?.length ?? 0;
    return `Markdown 笔记（约 ${chars.toLocaleString('zh-CN')} 字符）`;
  }
  return (
    source.subtitle || source.filePath || source.relativePath || source.title
  );
}

export function sourceOriginLabel(
  origin: PendingNotebookSource['sourceOrigin'],
): string {
  switch (origin) {
    case 'ebook':
      return '电子书';
    case 'literature':
      return '论文';
    case 'player':
      return '播放器';
    case 'knowledge':
      return '知识库';
    default:
      return '手动添加';
  }
}

function renderMindMapNode(node: unknown, depth: number): string[] {
  if (typeof node === 'string' && node.trim()) {
    return [`${'#'.repeat(Math.min(6, depth))} ${node.trim()}`];
  }
  if (!node || typeof node !== 'object') return [];
  const obj = node as Record<string, unknown>;
  const label =
    (typeof obj.title === 'string' && obj.title.trim()) ||
    (typeof obj.name === 'string' && obj.name.trim()) ||
    (typeof obj.label === 'string' && obj.label.trim()) ||
    (typeof obj.text === 'string' && obj.text.trim()) ||
    '';
  const children = Array.isArray(obj.children)
    ? obj.children
    : Array.isArray(obj.nodes)
      ? obj.nodes
      : [];
  const lines: string[] = [];
  if (label) {
    lines.push(
      depth <= 6
        ? `${'#'.repeat(Math.max(1, depth))} ${label}`
        : `${'  '.repeat(depth - 7)}- ${label}`,
    );
  }
  for (const child of children) {
    lines.push(...renderMindMapNode(child, label ? depth + 1 : depth));
  }
  return lines;
}

export function convertMindMapArtifactToMarkdown(
  raw: string | null | undefined,
  fallbackTitle: string,
): string {
  const title = fallbackTitle.trim() || 'NotebookLM 思维导图';
  const text = raw?.trim() ?? '';
  if (!text) return `# ${title}\n\n## 暂无节点内容\n`;
  try {
    const parsed: unknown = JSON.parse(text);
    const root =
      parsed &&
      typeof parsed === 'object' &&
      !Array.isArray(parsed) &&
      'root' in parsed
        ? (parsed as { root: unknown }).root
        : parsed;
    const lines = Array.isArray(root)
      ? [`# ${title}`, ...root.flatMap((item) => renderMindMapNode(item, 2))]
      : renderMindMapNode(root, 1);
    const merged = lines.join('\n\n').trim();
    if (merged) {
      return merged.startsWith('#')
        ? `${merged}\n`
        : `# ${title}\n\n${merged}\n`;
    }
  } catch {
    // Plain markdown/text outline fallback
  }
  return text.startsWith('#') ? `${text}\n` : `# ${title}\n\n${text}\n`;
}

export function convertQuizOrFlashcardsToMarkdown(
  kind: NotebookArtifactKind,
  raw: string | null | undefined,
  fallbackTitle: string,
): string {
  const title =
    fallbackTitle.trim() ||
    (kind === 'flashcards' ? 'NotebookLM 复习闪卡' : 'NotebookLM 测验题');
  const text = raw?.trim() ?? '';
  if (!text) return `# ${title}\n\n暂无题目内容。\n`;
  try {
    const parsed: unknown = JSON.parse(text);
    const items = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object'
        ? ((parsed as Record<string, unknown>).questions ??
          (parsed as Record<string, unknown>).cards ??
          (parsed as Record<string, unknown>).flashcards ??
          (parsed as Record<string, unknown>).items)
        : null;
    if (Array.isArray(items) && items.length > 0) {
      const blocks = items.map((item, idx) => {
        if (!item || typeof item !== 'object') {
          return `## ${idx + 1}. ${String(item)}`;
        }
        const obj = item as Record<string, unknown>;
        if (kind === 'flashcards') {
          const front = String(
            obj.front ?? obj.f ?? obj.question ?? obj.term ?? '',
          ).trim();
          const back = String(
            obj.back ?? obj.b ?? obj.answer ?? obj.definition ?? '',
          ).trim();
          return `## 卡片 ${idx + 1}\n\n**正面**：${front || '—'}\n\n**背面**：${back || '—'}`;
        }
        const prompt = String(
          obj.question ?? obj.prompt ?? obj.stem ?? '',
        ).trim();
        const choices = obj.answerOptions ?? obj.options ?? obj.choices;
        const correct: string[] = [];
        const options = Array.isArray(choices)
          ? choices.map((value, i) => {
              const label = String.fromCharCode(65 + i);
              const item = value && typeof value === 'object' ? value : null;
              if (item?.isCorrect) correct.push(label);
              const option = item
                ? (item.text ?? item.label ?? JSON.stringify(item))
                : String(value);
              return (
                '- ' +
                label +
                '. ' +
                option +
                (item?.rationale ? ' — ' + item.rationale : '')
              );
            })
          : [];
        const answer = String(
          obj.answer ?? obj.correctAnswer ?? correct.join('、'),
        ).trim();
        const explanation = String(
          obj.explanation ?? obj.rationale ?? '',
        ).trim();
        return [
          `## ${idx + 1}. ${prompt || '题目'}`,
          options.join('\n'),
          obj.hint ? '> 提示　' + String(obj.hint) : '',
          answer ? `**参考答案**：${answer}` : '',
          explanation ? `> ${explanation}` : '',
        ]
          .filter(Boolean)
          .join('\n\n');
      });
      return `# ${title}\n\n${blocks.join('\n\n---\n\n')}\n`;
    }
  } catch {
    // Non-JSON payload fallback
  }
  return text.startsWith('#') ? `${text}\n` : `# ${title}\n\n${text}\n`;
}

export function formatQueryAnswerAsMarkdown(
  question: string,
  answer: string,
  citations: NotebookCitation[],
): string {
  const cleanQ = question.trim() || 'NotebookLM 问答记录';
  const parts = [`# ${cleanQ}`, '', answer.trim()];
  if (citations.length > 0) {
    parts.push('', '## 引用来源');
    for (const c of citations) {
      parts.push(`- **${c.label}** ${c.text?.trim() ?? c.sourceId ?? ''}`);
    }
  }
  return `${parts.join('\n')}\n`;
}
