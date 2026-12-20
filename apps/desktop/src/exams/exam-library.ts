import type { EpubBookDocument } from '../library/library';
import { epubProgressKey } from '../ebook/ebook-storage';
import type { EpubExamSummary } from './epub-exams';

export type ExamBook = EpubBookDocument & { kind: 'pdf' | 'epub' };
export interface ExamLink {
  key: string;
  path: string;
  title: string;
  kind: ExamBook['kind'];
  version: string;
}
export interface ExamGroup {
  key: string;
  book?: ExamBook;
  title: string;
  kind: ExamBook['kind'];
  exams: EpubExamSummary[];
}

const linkKey = (root: string) => 'seamind.exams.books.v1:' + root;
const legacyOwner = (key: string) => 'seamind.exams.legacy-owner:' + key;
const prefix = (root: string) => 'shelf:' + encodeURIComponent(root) + ':';
export const examLibraryEvent = 'seamind:exam-library-change';

export function examLinks(root: string): ExamLink[] {
  try {
    const data: unknown = JSON.parse(
      localStorage.getItem(linkKey(root)) || '[]',
    );
    return Array.isArray(data)
      ? data.filter(
          (item) =>
            item &&
            typeof item.key === 'string' &&
            typeof item.path === 'string',
        )
      : [];
  } catch {
    return [];
  }
}
export function storeLinks(root: string, links: ExamLink[]) {
  localStorage.setItem(linkKey(root), JSON.stringify(links));
  for (const link of links) {
    if (!link.key.startsWith('shelf:'))
      localStorage.setItem(legacyOwner(link.key), root);
  }
  window.dispatchEvent(new Event(examLibraryEvent));
}
export const bookVersion = (book: EpubBookDocument) =>
  book.fileSize + ':' + book.updatedAt;
export function linkedKey(
  root: string,
  book: EpubBookDocument,
  links: ExamLink[] = examLinks(root),
) {
  return links.find(
    (l) => l.path === book.relativePath && l.version === bookVersion(book),
  )?.key;
}

export function examBelongsHere(root: string, exam: EpubExamSummary) {
  if (exam.bookKey.startsWith('shelf:'))
    return exam.bookKey.startsWith(prefix(root));
  try {
    const owner = localStorage.getItem(legacyOwner(exam.bookKey));
    return !owner || owner === root;
  } catch {
    return true;
  }
}

export function makeExamGroups(
  root: string,
  books: ExamBook[],
  exams: EpubExamSummary[],
  links: ExamLink[],
) {
  const byPath = new Map(books.map((b) => [b.relativePath, b]));
  const groups = new Map<string, ExamGroup>();
  for (const link of links) {
    const book = byPath.get(link.path);
    const found = book && bookVersion(book) === link.version ? book : undefined;
    groups.set(link.key, {
      key: link.key,
      title: found?.title || link.title,
      kind: link.kind,
      book: found,
      exams: [],
    });
  }
  for (const exam of exams) {
    if (!examBelongsHere(root, exam)) continue;
    const key = exam.bookKey;
    if (!groups.has(key)) {
      const candidate = byPath.get(key);
      const book =
        candidate &&
        (!exam.sourceFileFingerprint ||
          exam.sourceFileFingerprint === epubProgressKey(candidate))
          ? candidate
          : undefined;
      groups.set(key, {
        key,
        title: book?.title || exam.bookTitle,
        kind: book?.kind ?? (/\.pdf$/i.test(key) ? 'pdf' : 'epub'),
        book,
        exams: [],
      });
    }
    groups.get(key)!.exams.push(exam);
  }
  for (const group of groups.values())
    group.exams.sort((a, b) => b.createdAt - a.createdAt);
  return [...groups.values()].sort((a, b) =>
    a.title.localeCompare(b.title, 'zh-CN'),
  );
}

export function registerExamBook(
  root: string,
  book: ExamBook,
  existing?: string,
) {
  if (!root) throw new Error('请先选择文件库');
  const links = examLinks(root);
  const match = linkedKey(root, book, links);
  if (match && existing && existing !== match)
    throw new Error('该书已经关联其他试卷文件夹。');
  const key =
    existing || match || prefix(root) + crypto.randomUUID() + '.' + book.kind;
  const link: ExamLink = {
    key,
    kind: book.kind,
    title: book.title,
    path: book.relativePath,
    version: bookVersion(book),
  };
  storeLinks(root, [...links.filter((l) => l.key !== key), link]);
  return key;
}

export async function keyForReader(
  root: string | undefined,
  path: string,
  version: string,
  title: string,
) {
  if (!root) return path;
  const stamp = version.slice(('library:' + path + ':').length);
  const links = examLinks(root);
  const known = links.find((l) => l.path === path && l.version === stamp);
  if (known) return known.key;
  const { listEpubExams } = await import('./epub-exams');
  const old = await listEpubExams(path);
  const legacy =
    old.some(
      (e) =>
        examBelongsHere(root, e) &&
        (!e.sourceFileFingerprint || e.sourceFileFingerprint === version),
    ) && !links.some((l) => l.key === path);
  const key = legacy ? path : prefix(root) + crypto.randomUUID() + '.epub';
  storeLinks(root, [
    ...links,
    { key, path, title, kind: 'epub', version: stamp },
  ]);
  return key;
}
