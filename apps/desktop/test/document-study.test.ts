import { describe, expect, it, vi } from 'vitest';
import { createDocumentStudyCapabilities } from '../src/agent/document-study-session';
import {
  documentVideoMarkdown,
  moveDocumentVideo,
  parseDocumentVideo,
  prependDocumentVideo,
} from '../src/knowledge/document-video';
import { documentStudyScope } from '../src/knowledge/document-study';
import type { MapDocument } from '../src/library/library';

function note(
  id: string,
  relativePath: string,
  tags: string[] = [],
): MapDocument {
  return {
    id,
    relativePath,
    tags,
    title: id,
    category: '',
    mapType: '文档',
    kind: 'doc',
    createdAt: 1,
    updatedAt: 1,
  };
}

describe('document study scope', () => {
  const plan = note('路径', '笔记\\代数\\路径.md', ['学习路径']);
  const peer = note('向量', '笔记/代数/向量.md');
  const nested = note('子目录', '笔记/代数/扩展/额外.md');
  const elsewhere = note('其他', '笔记/几何/角度.md');
  const docs = [plan, peer, nested, elsewhere];

  it('binds to a marked document and tracks only its direct Markdown siblings', () => {
    expect(
      documentStudyScope(docs, '路径')?.materials.map((item) => item.id),
    ).toEqual(['向量']);
    expect(documentStudyScope(docs, '向量')).toBeNull();
    expect(documentStudyScope([plan], '路径')?.materials).toEqual([plan]);
  });

  it('checks scope before letting the agent read or record progress', async () => {
    const readDocument = vi
      .fn()
      .mockResolvedValue({ document: peer, markdown: '线性空间' });
    const study = createDocumentStudyCapabilities({
      workspace: 'fixture',
      pathId: plan.id,
      conversationId: 'session',
      documents: docs,
      readDocument,
    });
    await expect(study.read(nested.id)).rejects.toThrow('同级');
    await expect(
      study.record({
        documentId: elsewhere.id,
        status: 'completed',
        note: '掌握',
      }),
    ).rejects.toThrow('当前路径');
    await expect(study.read(peer.id)).resolves.toMatchObject({
      markdown: '线性空间',
    });
    expect(readDocument).toHaveBeenCalledExactlyOnceWith(peer.relativePath);
  });
});

describe('document video destinations', () => {
  const url = 'https://example.test/lesson.webm?v=1';
  const video = documentVideoMarkdown(url, '视频 [01]');

  it('inserts at the beginning of the body after YAML frontmatter', () => {
    const markdown = '---\r\ntitle: Lesson\r\n---\r\n\r\n# Chapter\r\n';
    expect(prependDocumentVideo(markdown, video)).toBe(
      '---\r\ntitle: Lesson\r\n---\r\n\r\n' + video + '\r\n\r\n# Chapter\r\n',
    );
  });

  it('moves a legacy video after a paragraph by its source range', () => {
    const markdown =
      '---\ntitle: Lesson\n---\n\n# Chapter\n\nFirst[^a]\n\n[^a]: Note\n\nSecond\n\n![Old](<' +
      url +
      '>)\n';
    const moved = moveDocumentVideo(markdown, 10, 5, url, 'Old');
    expect(moved).toContain(
      'First[^a]\n\n' + documentVideoMarkdown(url, 'Old') + '\n\n[^a]: Note',
    );
    expect(moved).toMatch(/Second\s*$/);
    expect(moveDocumentVideo(moved, 6, 2, url, 'Old')).toMatch(
      /^---\ntitle: Lesson\n---\n\n!\[Old\]/,
    );
  });
  it('supports approved playback targets and rejects executable or credentialed URLs', () => {
    expect(parseDocumentVideo('https://youtu.be/GxZr6csFYZA?t=1m30s')).toEqual({
      kind: 'youtube',
      id: 'GxZr6csFYZA',
      startSeconds: 90,
    });
    expect(parseDocumentVideo('https://example.test/lesson.webm?v=1')).toEqual({
      kind: 'file',
      src: 'https://example.test/lesson.webm?v=1',
    });
    for (const input of [
      'javascript:alert(1)',
      'file:///C:/lesson.mp4',
      'https://user:pass@example.test/lesson.mp4',
      'https://example.test/page',
    ]) {
      expect(parseDocumentVideo(input)).toBeNull();
    }
  });
});
