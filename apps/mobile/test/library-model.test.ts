import { expect, test } from 'vitest';
import {
  composeLibraryFile,
  kindFromHeader,
  sanitizeCategory,
  stripLibraryHeader,
  type NoteSummary,
} from '../src/library/library-model';

const note: NoteSummary = {
  id: 'seedmind',
  relativePath: 'seedmind.md',
  title: '海洋之心',
  category: '',
  kind: 'mindmap',
  mapType: '通用',
  tags: ['导图'],
  updatedAt: 2,
};

test('library header roundtrip keeps the markdown body', () => {
  const file = composeLibraryFile(note, '# 海洋之心\r\n\r\n- 分支\r\n');
  expect(file.startsWith('<!-- markmap-desktop: ')).toBe(true);
  expect(stripLibraryHeader(file)).toBe('# 海洋之心\n\n- 分支\n');
  expect(kindFromHeader(file)).toBe('mindmap');
});

test('a document header stays a note', () => {
  const file = composeLibraryFile(
    { ...note, kind: 'doc', mapType: '文档' },
    '# 笔记\n',
  );
  expect(kindFromHeader(file)).toBe('doc');
});

test('category paths reject parent segments', () => {
  expect(() => sanitizeCategory('../秘密')).toThrow('分类路径无效');
  expect(() => sanitizeCategory('笔记/../秘密')).toThrow('分类路径无效');
  expect(sanitizeCategory(' 阅读/论文 ')).toBe('阅读/论文');
  expect(sanitizeCategory('   ')).toBe('');
});
