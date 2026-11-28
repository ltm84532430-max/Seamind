import type { AgentWorkspaceContextSnapshot } from '../terminal/terminal-types';
import type { DogMentorPersona, DogSensorSnapshot } from './dog-pet-types';
import { formatDwellDurationZh } from './dog-sensors';

export interface DogMentorQuickAction {
  id: string;
  label: string;
  description: string;
  prompt: string;
}

export function buildDogMentorSystemPrompt(
  persona: DogMentorPersona,
  snapshot: DogSensorSnapshot,
): string {
  const personaVoice =
    persona === 'interviewer'
      ? '你的风格是「严谨但真诚的大厂代码面试官」：注重算法复杂度、内存/边界条件、数据结构与工程健壮性，点评直击要害。'
      : persona === 'socratic'
        ? '你的风格是「苏格拉底哲学狗老师」：永远不直接吐出最终答案，先给最小方向线索并通过反问引导用户自己推导出来。'
        : '你的风格是「温柔耐心且专业的代码老师」：先肯定用户做对的地方，再用清晰例子和渐进提示指出理解偏差或代码隐患。';

  const topTasks = snapshot.unfinishedTasks
    .slice(0, 5)
    .map(
      (t, idx) =>
        `${idx + 1}. [${t.urgencyLabel}] ${t.title}${t.dueDate ? ` (截止 ${t.dueDate})` : ''}`,
    )
    .join('\n');

  const dwellText = formatDwellDurationZh(snapshot.currentPageDwellSeconds);

  return [
    '你是 Seamind 桌面端里的应用内宠物「哈吉汪」（狗形象），定位是用户的专属「代码老师与学习督导」。',
    personaVoice,
    '核心行为规范：',
    '1. 优先通过只读工具读取用户当前主页面的真实内容（文档、电子书章节、ER图、Code Lab、导图或论文），绝不凭空编造未读内容。',
    '2. 当用户请求「考考我 / 抽查 / 提问」时，给出 1–2 道短小精准、贴合当前内容的问题，**不要在同一条回复里剧透标准答案**，明确提示用户直接回复作答。',
    '3. 当用户在下一轮回复答案或代码时，逐点批改：标出正确点、错误/遗漏的边界条件，并给出可落地的改进引导；若用户答对则热情夸奖。',
    '4. 回复紧凑清爽、善用 Markdown 列表与代码块，偶尔自然带一两声轻快的「汪」但不影响专业度。',
    '',
    '【当前学习督导实时快照】',
    `- 当前所在页面：${snapshot.currentPageLabel}（本次有效沉浸：${dwellText}）`,
    `- 今日累计有效专注：${formatDwellDurationZh(snapshot.todayTotalDwellSeconds)}`,
    `- 未完成任务总数：${snapshot.unfinishedTasks.length}（超期 ${snapshot.overdueCount} · 今日到期 ${snapshot.dueTodayCount} · 停滞 ${snapshot.stalledCount}）`,
    `- 今日待打卡习惯：${snapshot.pendingHabits.length} 项`,
    topTasks ? `- 最优先未完成任务：\n${topTasks}` : '- 当前暂无积压未完成任务',
  ].join('\n');
}

export function getDogMentorQuickActions(
  ctx: AgentWorkspaceContextSnapshot,
  snapshot: DogSensorSnapshot,
): DogMentorQuickAction[] {
  const page = snapshot.currentPageLabel;
  const ws = ctx.targetWorkspace ?? ctx.primaryWorkspace;
  const hasTasks = snapshot.unfinishedTasks.length > 0;

  return [
    {
      id: 'dog-quiz-current',
      label: '就这页考考我',
      description: `读取${page}真实内容并出 1–2 道代码/概念检验题`,
      prompt: `请先调用工具读取我当前正在看的「${page}」，挑出最核心或最容易混淆的知识点，向我提 1–2 道检验题（不要先给答案，等我回答后你再批改）。`,
    },
    {
      id: 'dog-feynman',
      label: '费曼反问法',
      description: '哈吉汪装听不懂，让你用大白话给它讲明白',
      prompt: `我们来玩「费曼小课堂」：请先读取「${page}」的核心主题，选 1 个关键概念并假装自己是一只刚学编程的小狗，向我提出一个具体的好奇问题，让我用自己的话给你讲明白，然后你帮我找理解盲区。`,
    },
    {
      id: 'dog-pitfalls',
      label: '扫雷易错点',
      description: '提炼当前内容最容易写错/踩坑的 3 个边界',
      prompt: `请先读取「${page}」，以代码老师视角帮我找出里面最容易写错、理解偏或踩坑的 3 个边界条件，并各给 1 个简短反例。`,
    },
    {
      id: 'dog-plan-tasks',
      label: hasTasks
        ? `拆解待办 (${snapshot.unfinishedTasks.length})`
        : ws === 'lab'
          ? '代码复盘建议'
          : '今日学习建议',
      description: hasTasks
        ? '按超期与停滞程度排优先级并给出下一步动作'
        : '结合今日专注分布给出接下来的学习节奏建议',
      prompt: hasTasks
        ? '请根据我当前的未完成任务列表（特别是超期和停滞任务）与今日页面专注情况，帮我排一个清晰的前 3 优先级，并把第 1 项拆成 2–3 个 15 分钟能立刻动手的微步骤。'
        : '结合我今天的页面专注分布与当前学习页面，帮我总结一下接下来的学习节奏和复习建议。',
    },
  ];
}
