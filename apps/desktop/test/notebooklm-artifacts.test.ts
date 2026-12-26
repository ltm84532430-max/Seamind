import { describe, expect, it } from 'vitest';
import {
  artifactKindLabel,
  artifactStatusLabel,
  convertMindMapArtifactToMarkdown,
  convertQuizOrFlashcardsToMarkdown,
  describePendingSource,
  formatQueryAnswerAsMarkdown,
  isArtifactReady,
  sourceKindBadge,
} from '../src/notebooklm/notebooklm-artifacts';

describe('notebooklm-artifacts', () => {
  it('uses the YouTube glyph for abbreviated and embedded video sources', () => {
    expect(sourceKindBadge(' YT ')).toBe('YT');
    expect(
      sourceKindBadge('web', 'https://www.youtube-nocookie.com/embed/video'),
    ).toBe('YT');
  });

  it('converts mind map JSON payloads into Markmap Markdown hierarchy', () => {
    const json = JSON.stringify({
      title: 'Linear Algebra',
      children: [
        {
          title: 'Matrices',
          children: [{ title: 'Eigenvalues' }, { title: 'SVD' }],
        },
        { title: 'Vector Spaces' },
      ],
    });
    const md = convertMindMapArtifactToMarkdown(json, 'Fallback');
    expect(md).toContain('# Linear Algebra');
    expect(md).toContain('## Matrices');
    expect(md).toContain('### Eigenvalues');
    expect(md).toContain('### SVD');
    expect(md).toContain('## Vector Spaces');
  });

  it('converts quiz and flashcard JSON payloads into structured Markdown notes', () => {
    const quizJson = JSON.stringify({
      questions: [
        {
          question: 'What is det(I)?',
          options: ['0', '1', '-1'],
          answer: '1',
          explanation: 'Identity preserves volume.',
        },
      ],
    });
    const quizMd = convertQuizOrFlashcardsToMarkdown('quiz', quizJson, 'Quiz');
    expect(quizMd).toContain('# Quiz');
    expect(quizMd).toContain('## 1. What is det(I)?');
    expect(quizMd).toContain('- B. 1');
    expect(quizMd).toContain('**参考答案**：1');

    const cardJson = JSON.stringify([
      { front: 'Rank-Nullity', back: 'rank(A) + nullity(A) = n' },
    ]);
    const cardMd = convertQuizOrFlashcardsToMarkdown(
      'flashcards',
      cardJson,
      'Cards',
    );
    expect(cardMd).toContain('**正面**：Rank-Nullity');
    expect(cardMd).toContain('**背面**：rank(A) + nullity(A) = n');
  });

  it('renders native Studio answer options, hints and compact flashcards', () => {
    const quiz = convertQuizOrFlashcardsToMarkdown(
      'quiz',
      JSON.stringify({
        questions: [
          {
            question: 'Which?',
            hint: 'Look again',
            answerOptions: [
              { text: 'One', isCorrect: false },
              { text: 'Two', isCorrect: true, rationale: 'Because' },
            ],
          },
        ],
      }),
      'Quiz',
    );
    expect(quiz).toContain('B. Two');
    expect(quiz).toContain('Because');
    expect(quiz).toContain('Look again');
    expect(quiz).toContain('**参考答案**：B');
    const cards = convertQuizOrFlashcardsToMarkdown(
      'flashcards',
      '{"flashcards":[{"f":"Term","b":"Definition"}]}',
      'Cards',
    );
    expect(cards).toContain('**正面**：Term');
    expect(cards).toContain('**背面**：Definition');
  });

  it('formats labels, statuses, citations, and pending source summaries', () => {
    expect(artifactKindLabel('audio')).toBe('音频概览（播客）');
    expect(artifactStatusLabel('completed')).toBe('已完成');
    expect(isArtifactReady('ready')).toBe(true);
    expect(isArtifactReady('pending')).toBe(false);
    expect(isArtifactReady('incomplete')).toBe(false);
    expect(isArtifactReady('not_ready')).toBe(false);

    const qa = formatQueryAnswerAsMarkdown(
      'What is PCA?',
      'Variance directions.',
      [{ label: '[1]', text: 'Chapter 4', sourceId: 's1' }],
    );
    expect(qa).toContain('# What is PCA?');
    expect(qa).toContain('## 引用来源');
    expect(qa).toContain('- **[1]** Chapter 4');

    expect(
      describePendingSource({
        kind: 'url',
        title: 'Lecture',
        url: 'https://www.youtube.com/watch?v=abc',
        sourceOrigin: 'player',
      }),
    ).toBe('https://www.youtube.com/watch?v=abc');
  });
});
