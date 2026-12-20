import { STEP_THROUGH_EXAMPLES } from '../../tracers/examples';
import type { StepThroughLanguage } from '../../domain/types';

type Algorithm = {
  name: string;
  pattern: RegExp;
  idea: string;
  time: string;
  space: string;
  formula: string;
  why: string;
  caveat: string;
};

// Bounds describe a standard implementation, never a timing estimate from the recording.
const algorithms: Record<string, Algorithm> = {
  'direct-count': {
    name: '数组计数',
    pattern: /\bfreq\s*\[/,
    idea: '将数值本身作为数组下标，直接定位计数器。',
    time: 'O(n + U)',
    space: 'O(U)',
    formula: 'f[v] \\leftarrow f[v]+1',
    why: '先初始化 U 个槽位，再逐项扫描 n 个值。',
    caveat: '键必须是可作为合法下标的整数，空间取决于值域。',
  },
  chained: {
    name: '链地址哈希表',
    pattern: /buckets?\s*\[|simple_hash/i,
    idea: '先对键求哈希，再按容量取余。落入同一桶的键还要逐个比较。',
    time: '期望查找 O(1 + α)',
    space: 'O(m + n)',
    formula: 'i=h(k) \\bmod m,\\quad \\alpha=n/m',
    why: 'n 个键均匀分布到 m 个桶时，期望扫描 α 个元素。所有键挤入同一桶时最坏 O(n)。',
    caveat:
      '假设哈希与比较是常数代价。逐字符计算还要计入键长，固定容量会使 α 增大。',
  },
  'word-count': {
    name: '映射计数',
    pattern: /\b(?:freq|counts?|counter)\s*[[.]|\.get\(.+,\s*0\)/i,
    idea: '遇到一个键就把计数加一。',
    time: '期望 O(n)',
    space: 'O(u)',
    formula: 'c[x] \\leftarrow c[x]+1',
    why: '扫描 n 个元素，只需为 u 个不同的键存储计数。',
    caveat: '假设映射操作期望常数时间，顺序查找或树映射需要另算。',
  },
  factorial: {
    name: '递归阶乘',
    pattern: /\bfact(?:orial)?\s*\(/i,
    idea: '每层保留一个乘数，直到基本情况，再逐层返回。',
    time: 'O(n)',
    space: 'O(n)',
    formula: 'T(n)=T(n-1)+O(1)',
    why: '问题规模每次减一，最多同时保留 n 层调用。',
    caveat: '适用于朴素递归，忽略大整数位数增长。',
  },
  fibonacci: {
    name: '递归斐波那契',
    pattern: /\bfib(?:onacci)?\s*\(/i,
    idea: '同一子问题可能被左右分支反复计算。',
    time: 'O(φⁿ)',
    space: 'O(n)',
    formula: 'T(n)=T(n-1)+T(n-2)+O(1)',
    why: '调用总数随分支增长，最深路径每次只减一。',
    caveat: '只适用于无记忆化的双分支递归，缓存后可降到 O(n) 时间。',
  },
  'binary-search': {
    name: '二分查找',
    pattern: /\b(?:mid|middle|binary_?search)\b/i,
    idea: '每次比较排除一半候选区间。',
    time: 'O(log n)',
    space: 'O(1)',
    formula: 'n/2^k \\le 1',
    why: '至多对半缩小约 log₂ n 次。',
    caveat: '要求有序或单调判定，空间按迭代实现估计。',
  },
  'sliding-window': {
    name: '定长滑动窗口',
    pattern: /window(?:sum|_sum)?\b/i,
    idea: '窗口滑动一次，移除左端元素并加入新元素。',
    time: 'O(n)',
    space: 'O(1)',
    formula: 'S_{i+1}=S_i-a_i+a_{i+k}',
    why: '初始化 k 项，此后每次移动只更新两项。',
    caveat: '仅适用于可常数更新的聚合，逐窗重算会达 O(nk)。',
  },
  'two-pointers': {
    name: '双指针',
    pattern: /\b(?:left|right|palindrome)\b/i,
    idea: '让两个端点单调靠近，逐步排除已经处理的位置。',
    time: 'O(n)',
    space: 'O(1)',
    formula: 'd=r-l',
    why: '区间宽度在每轮都缩小，指针总共移动至多线性次。',
    caveat: '假设每轮常数开销且没有额外拷贝。',
  },
  'reverse-linked-list': {
    name: '链表反转',
    pattern: /reverse_?list|(?:\.|->)next\s*=\s*prev/i,
    idea: '先保存后继，再把当前节点指向前驱，最后向前移动。',
    time: 'O(n)',
    space: 'O(1)',
    formula: 'next(cur) \\leftarrow prev',
    why: '迭代版本每个节点访问一次，只保留几个引用。',
    caveat: '假设链表无环。递归版本还需调用栈。',
  },
  'tree-max-depth': {
    name: '二叉树深度',
    pattern: /max_?depth/i,
    idea: '比较左右子树高度，取较大值加一。',
    time: 'O(n)',
    space: 'O(h)',
    formula: 'h=1+\\max(h_L,h_R)',
    why: '每个节点计算一次，最深栈帧数与树高 h 成正比。',
    caveat: '树退化为链时 h 可达 n。',
  },
  'count-islands': {
    name: '网格连通分量',
    pattern: /islands?|\bsink\s*\(/i,
    idea: '从尚未访问的陆地出发，标记所有连通格。',
    time: 'O(RC)',
    space: 'O(RC)',
    formula: 'V=R\\cdot C',
    why: '每个格子标记一次，只检查固定个数的相邻格。',
    caveat: '深度优先遍历的递归栈最坏可达网格大小。',
  },
  'bfs-graph': {
    name: '广度优先搜索',
    pattern: /\bbfs\b|popleft\s*\(|\.dequeue\s*\(/i,
    idea: '用队列按距离逐层访问邻居，在入队时标记。',
    time: 'O(V + E)',
    space: 'O(V)',
    formula: '\\sum_v \\deg(v)=2E',
    why: '邻接表中每个顶点入队一次，无向边被查看两次。',
    caveat: '假设出队常数时间，数组头删可能更慢。',
  },
  'valid-parens': {
    name: '括号匹配',
    pattern: /bracket|parens?|parenthes/i,
    idea: '用后进先出的栈保存尚未匹配的左括号。',
    time: 'O(n)',
    space: 'O(n)',
    formula: '0 \\le |S| \\le n',
    why: '每个字符至多入栈和出栈各一次。',
    caveat: '先判断空栈，再检查括号类型，结束时栈应为空。',
  },
  'min-heap': {
    name: '二叉堆上浮',
    pattern: /heap_?push|sift_?up/i,
    idea: '插入末尾后，沿父节点方向反复比较并交换。',
    time: '单次 O(log n)',
    space: 'O(1)',
    formula: 'p(i)=\\lfloor(i-1)/2\\rfloor',
    why: '数组从 0 编号，每轮上升一层，树高为对数级。',
    caveat: '按原地迭代、容量足够估计，不含堆本身。',
  },
  aliasing: {
    name: '引用与拷贝',
    pattern: /\.copy\(|\.slice\(\)|\[:\]/,
    idea: '比较两条引用是否指向同一目标，再观察修改传播。',
    time: '浅拷贝 O(n)',
    space: 'O(n)',
    formula: 'T(n)=n\\cdot O(1)',
    why: '复制 n 个槽位需要读取并写入 n 个值。',
    caveat: '只绑定一个引用通常是 O(1)，深拷贝需考虑嵌套对象。',
  },
  dp: {
    name: '动态规划',
    pattern: /\b(?:dp|memo)\s*[[.]/,
    idea: '为每个子问题定义状态，从已知状态推到目标。',
    time: 'O(S · K)',
    space: 'O(S)',
    formula: 'T=\\sum_{s=1}^{S} K_s',
    why: '共有 S 种状态，每种最多检查 K 个转移。',
    caveat: '假设每个状态只求解一次，滚动数组可进一步节省空间。',
  },
  returns: {
    name: '相邻期收益率',
    pattern: /\.pct_change\(\s*\)/,
    idea: '以相邻两期的数值计算相对变化。',
    time: '单列 O(n)',
    space: '含输出 O(n)',
    formula: 'r_t=P_t/P_{t-1}-1',
    why: '每个结果只访问当前值和前一个值。',
    caveat: '按时间顺序排列，检查前值为零和首行缺失。',
  },
  covariance: {
    name: '样本协方差矩阵',
    pattern: /\.cov\(\s*\)/,
    idea: '先对各列去均值，再累计每对列的乘积。',
    time: '常规 O(np²)',
    space: '输出 O(p²)',
    formula: 'C=X_c^{\\mathsf{T}}X_c/(n-1)',
    why: 'n 个观测、p 列变量，每对变量需 n 次量级的乘加。',
    caveat:
      '按完整样本、列为变量及常规矩阵乘法估算，缺失值策略可能改变有效样本数。',
  },
  sort: {
    name: '比较排序',
    pattern: /\.sort\(|\bsorted\(|merge_?sort|quick_?sort/i,
    idea: '比较并重排元素，关注稳定性及临时存储。',
    time: '比较下界 Ω(n log n)',
    space: '依实现而定',
    formula: '2^h \\ge n!',
    why: '区分 n 个不同元素的所有排列，比较决策树至少有 n! 个叶子。',
    caveat: '这是最坏情况比较次数的下界，具体实现应单独推导。',
  },
};

export function recognize(source: string, lang: StepThroughLanguage) {
  const sample = STEP_THROUGH_EXAMPLES.find(
    (item) => item[lang].code === source,
  );
  const clean = source
    .slice(0, 60000)
    .replace(lang === 'python' ? /#[^\n]*/g : /\/\/[^\n]*/g, '');
  const matched = sample
    ? algorithms[
        sample.id === 'word-count' && lang === 'c' ? 'direct-count' : sample.id
      ]
    : Object.entries(algorithms).find(([key, a]) => {
        if (key === 'direct-count' && lang !== 'c') return false;
        if (
          key === 'two-pointers' &&
          !(/\bleft\b/.test(clean) && /\bright\b/.test(clean))
        )
          return false;
        if (key === 'binary-search' && !/(?:while|binary_?search)/i.test(clean))
          return false;
        return a.pattern.test(clean);
      })?.[1];
  if (!matched) return null;
  const line = clean.split('\n').findIndex((l) => matched.pattern.test(l));
  const slowQueue =
    matched === algorithms['bfs-graph'] &&
    /(?:\.pop\(\s*0\s*\)|\.shift\(\s*\))/.test(clean);
  return {
    ...matched,
    ...(slowQueue
      ? {
          time: '最坏 O(V² + E)',
          formula: 'T=O(V+E)+\\sum_i O(|Q_i|)',
          why: '本段从顺序表头部出队，若每次都要移动剩余元素，累计开销最坏为二次。每条边仍只需扫描常数次。',
          caveat:
            lang === 'python'
              ? '可使用 deque.popleft()，让邻接表的 BFS 恢复 O(V + E)。'
              : '可用读下标推进队头，避免反复移动元素。',
        }
      : {}),
    line: line >= 0 ? line + 1 : 1,
    exact: !!sample,
  };
}
