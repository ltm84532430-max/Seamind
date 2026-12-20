import type { Concept } from './graph';
import type { AtlasGlyph } from '../ArchitectureIcon';

// Local assets only. Neither imported graph tags nor index labels are URLs.
type Mark = { asset: string } | { glyph: AtlasGlyph; color: string };
export const marks = {
  TypeScript: { asset: 'typescript' },
  JavaScript: { asset: 'javascript' },
  Rust: { asset: 'rust' },
  Python: { asset: 'python' },
  Java: { asset: 'java' },
  Kotlin: { asset: 'kotlin' },
  Swift: { asset: 'swift' },
  Go: { asset: 'go' },
  C: { asset: 'c' },
  'C++': { asset: 'cpp' },
  'C#': { asset: 'csharp' },
  PHP: { asset: 'php' },
  Ruby: { asset: 'ruby' },
  HTML: { asset: 'html' },
  CSS: { asset: 'css' },
  Shell: { asset: 'console' },
  Jupyter: { asset: 'jupyter' },
  React: { asset: 'react' },
  Vue: { asset: 'vue' },
  Svelte: { asset: 'svelte' },
  Tauri: { glyph: 'tauri', color: '#168a9f' },
  'Node.js': { asset: 'nodejs' },
  Docker: { asset: 'docker' },
  Vite: { asset: 'vite' },
  Vitest: { asset: 'vitest' },
  SQL: { asset: 'database' },
  SQLite: { glyph: 'sqlite', color: '#338bc0' },
  PostgreSQL: { glyph: 'db', color: '#397cba' },
  MySQL: { glyph: 'db', color: '#c48428' },
  Redis: { glyph: 'layers', color: '#cd4741' },
  MongoDB: { glyph: 'leaf', color: '#399752' },
} as const satisfies Record<string, Mark>;

type Technology = keyof typeof marks;
export interface TechnologyUse {
  name: Technology;
  source: string;
  path?: string;
  line?: number;
}

function lookup(entries: Record<string, Technology>) {
  return new Map(Object.entries(entries));
}
const extensions = lookup({
  ts: 'TypeScript',
  tsx: 'TypeScript',
  mts: 'TypeScript',
  cts: 'TypeScript',
  js: 'JavaScript',
  jsx: 'JavaScript',
  mjs: 'JavaScript',
  cjs: 'JavaScript',
  rs: 'Rust',
  py: 'Python',
  pyi: 'Python',
  java: 'Java',
  kt: 'Kotlin',
  swift: 'Swift',
  go: 'Go',
  c: 'C',
  cpp: 'C++',
  cc: 'C++',
  cxx: 'C++',
  hpp: 'C++',
  cs: 'C#',
  php: 'PHP',
  rb: 'Ruby',
  html: 'HTML',
  css: 'CSS',
  sh: 'Shell',
  ipynb: 'Jupyter',
  vue: 'Vue',
  svelte: 'Svelte',
  sql: 'SQL',
  sqlite: 'SQLite',
  sqlite3: 'SQLite',
});
const packages = lookup({
  'node:': 'Node.js',
  'node:sqlite': 'SQLite',
  react: 'React',
  'react-dom': 'React',
  vue: 'Vue',
  svelte: 'Svelte',
  '@tauri-apps/api': 'Tauri',
  tauri: 'Tauri',
  vite: 'Vite',
  vitest: 'Vitest',
  rusqlite: 'SQLite',
  sqlite3: 'SQLite',
  'better-sqlite3': 'SQLite',
  aiosqlite: 'SQLite',
  pg: 'PostgreSQL',
  postgres: 'PostgreSQL',
  psycopg: 'PostgreSQL',
  psycopg2: 'PostgreSQL',
  asyncpg: 'PostgreSQL',
  tokio_postgres: 'PostgreSQL',
  mysql: 'MySQL',
  mysql2: 'MySQL',
  pymysql: 'MySQL',
  mysql_async: 'MySQL',
  redis: 'Redis',
  ioredis: 'Redis',
  mongodb: 'MongoDB',
  pymongo: 'MongoDB',
  mongoose: 'MongoDB',
});
const tags = new Map(
  (Object.keys(marks) as Technology[]).map((name) => [
    name.toLowerCase(),
    name,
  ]),
);
const databases = new Set<Technology>([
  'SQLite',
  'PostgreSQL',
  'MySQL',
  'Redis',
  'MongoDB',
]);

export function nodeTechnologies(
  node: Concept,
  imports?: [string, number][],
): TechnologyUse[] {
  const path = node.filePath;
  const uses = new Map<Technology, TechnologyUse>();
  function add(name: Technology | undefined, source: string, line?: number) {
    if (name && !uses.has(name)) uses.set(name, { name, source, path, line });
  }
  for (const [specifier, line] of imports ?? []) {
    add(packages.get(specifier), '导入 ' + specifier, line);
  }
  if (path) {
    const file = path.split('/').at(-1)!.toLowerCase();
    if (file === 'dockerfile') add('Docker', '构建文件');
    if (file === 'tauri.conf.json') add('Tauri', '配置文件');
    if (/^vitest\.config\.[cm]?[jt]s$/.test(file)) add('Vitest', '配置文件');
    if (/^vite\.config\.[cm]?[jt]s$/.test(file)) add('Vite', '配置文件');
    const ext = file.match(/\.([a-z0-9]+)$/)?.[1];
    if (ext) add(extensions.get(ext), '文件类型 .' + ext);
  }
  // Local tags are generated from folder names, not declared dependencies.
  if (!imports) {
    for (const tag of node.tags)
      add(tags.get(tag.toLowerCase()), '图谱标签 ' + tag);
  }
  return [...uses.values()];
}

// Keep one example per technology. Symbols in the same file count only once.
export function groupTechnologies(
  members: string[],
  byNode: Map<string, TechnologyUse[]>,
) {
  if (members.length === 1) return byNode.get(members[0]) ?? [];
  const groups = new Map<
    Technology,
    { example: TechnologyUse; paths: Set<string> }
  >();
  for (const id of members) {
    for (const use of byNode.get(id) ?? []) {
      let group = groups.get(use.name);
      if (!group) {
        group = { example: use, paths: new Set() };
        groups.set(use.name, group);
      }
      if (!group.example.line && use.line) group.example = use;
      group.paths.add(use.path ?? id);
    }
  }
  const sorted = [...groups.values()]
    .sort((a, b) => b.paths.size - a.paths.size)
    .map((g) => g.example);
  // Reserve a visible slot for a database even in a large mixed-language module.
  const db = sorted.findIndex((use) => databases.has(use.name));
  if (db >= 3) sorted.splice(2, 0, ...sorted.splice(db, 1));
  return sorted;
}
