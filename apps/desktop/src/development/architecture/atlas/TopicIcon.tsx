import { DevelopmentFileIcon } from '../../DevelopmentFileIcon';
import { AtlasIcon, type AtlasGlyph } from '../ArchitectureIcon';
import type { Topic } from './atlas-model';
import { marks, type TechnologyUse } from './technologies';

const kinds = new Map<string, AtlasGlyph>([
  ['领域', 'flow'],
  ['流程', 'flow'],
  ['step', 'flow'],
  ['pipeline', 'flow'],
  ['database', 'db'],
  ['table', 'table'],
  ['schema', 'table'],
  ['entity', 'box'],
  ['function', 'fn'],
  ['method', 'fn'],
  ['class', 'braces'],
  ['type', 'braces'],
  ['component', 'layout'],
  ['config', 'settings'],
  ['endpoint', 'plug'],
  ['service', 'server'],
  ['document', 'file'],
  ['article', 'file'],
]);

// These pictograms describe responsibilities, independently of the stack.
const roles: [RegExp, AtlasGlyph][] = [
  [/数据与存储|数据库|持久化|缓存|\b(database|db|storage|cache)\b/i, 'db'],
  [/表结构|数据模型|\b(schema|tables?)\b/i, 'table'],
  [/应用入口|启动|桌面入口|\b(entry|bootstrap)\b/i, 'entry'],
  [/应用外壳|桌面|浏览器外壳/, 'screen'],
  [/界面|交互|设计系统|\b(ui|views?|frontend)\b/i, 'layout'],
  [/运行与集成|系统集成|外部集成|接口|\b(api|ipc|rpc|integration)\b/i, 'plug'],
  [/共享能力|基础库|共享状态|\b(shared|core|common)\b/i, 'layers'],
  [/工程与验证|测试|权限|校验|\b(tests?|auth|security)\b/i, 'shield'],
  [/配置|构建|调度|\b(config|build)\b/i, 'settings'],
  [/阅读与媒体|电子书|知识库|\b(library|books?)\b/i, 'book'],
  [/知识与创作|导图|图谱|路由|\b(graph|routes?)\b/i, 'graph'],
  [/文档|论文|试卷/, 'file'],
  [/订阅|RSS/, 'feed'],
  [/播放|媒体/, 'media'],
  [/终端|脚本|\b(shell|cli|terminal)\b/i, 'terminal'],
  [/智能|模型推理|\b(agent|ai|llm)\b/i, 'cpu'],
  [/开发|编程|编辑器|\b(editor|code)\b/i, 'code'],
  [/服务|\b(server|backend|services?)\b/i, 'server'],
  [/网络|浏览器|\b(web|network)\b/i, 'globe'],
  [/异步|流程|管道/, 'flow'],
  [/文件库|目录/, 'folder'],
];

export function TopicIcon({ topic }: { topic: Topic }) {
  const path = topic.concept?.filePath;
  if (topic.kind === 'file' && path) {
    return <DevelopmentFileIcon name={path.split('/').at(-1)!} />;
  }
  const glyph =
    kinds.get(topic.kind) ??
    roles.find(([pattern]) => pattern.test(topic.name))?.[1] ??
    (topic.kind === 'file' ? 'file' : topic.parent ? 'box' : 'layers');
  return <AtlasIcon name={glyph} />;
}

function TechnologyIcon({ use }: { use: TechnologyUse }) {
  const mark = marks[use.name];
  if ('asset' in mark) {
    return (
      <img
        width="14"
        height="14"
        draggable={false}
        alt=""
        src={
          import.meta.env.BASE_URL + 'development-icons/' + mark.asset + '.svg'
        }
      />
    );
  }
  return (
    <span style={{ color: mark.color }}>
      <AtlasIcon name={mark.glyph} />
    </span>
  );
}

function evidence(use: TechnologyUse) {
  return (
    use.source +
    (use.path ? ' · ' + use.path : '') +
    (use.line ? ':' + use.line : '')
  );
}

export function TechnologyStrip({
  topic,
  labels = false,
}: {
  topic: Topic;
  labels?: boolean;
}) {
  if (!topic.technologies.length) return null;
  return (
    <span className="atlas-tech-strip">
      {topic.technologies.slice(0, 3).map((use) => (
        <span
          key={use.name}
          className="atlas-tech"
          title={use.name + ' · ' + evidence(use)}
          role={labels ? undefined : 'img'}
          aria-label={labels ? undefined : use.name}
        >
          <TechnologyIcon use={use} />
          {labels && use.name}
        </span>
      ))}
    </span>
  );
}

export function TechnologyDetails({
  topic,
  viewSource,
}: {
  topic: Topic;
  viewSource: (path: string, line?: number) => void;
}) {
  const uses = topic.technologies;
  if (!uses.length) return null;
  return (
    <details className="atlas-technologies">
      <summary>
        <AtlasIcon name="down" />
        技术栈
        <TechnologyStrip topic={topic} labels />
        {uses.length > 3 && (
          <span className="atlas-tech-more">+{uses.length - 3}</span>
        )}
        <span className="atlas-tech-total">· {uses.length}</span>
      </summary>
      {uses.map((use) => {
        const path = use.path;
        const info = (
          <>
            <span className="atlas-tech">
              <TechnologyIcon use={use} />
            </span>
            <span className="atlas-tech-info">
              <b>{use.name}</b>
              <small>{evidence(use)}</small>
            </span>
          </>
        );
        return path ? (
          <button
            type="button"
            key={use.name}
            className="atlas-row"
            title={evidence(use)}
            onClick={() => viewSource(path, use.line)}
          >
            {info}
            <small aria-hidden="true">↗</small>
          </button>
        ) : (
          <div className="atlas-row" key={use.name}>
            {info}
          </div>
        );
      })}
    </details>
  );
}
