import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import type { ProviderSettings } from '../../../../app/app-storage';
import { askTutor, type Turn, type TutorContext } from '../agent/tutor-agent';
import { focusTitle } from '../domain/inspection';

export const explainQuestion =
  '结合当前选择解释执行过程和背后的原理，指出一个容易误解的细节。';

export function useTutorSession(
  context: TutorContext | null,
  provider: ProviderSettings | undefined,
  enabled: boolean,
  automatic: boolean,
) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [question, setQuestion] = useState('');
  const [pending, setPending] = useState('');
  const [error, setError] = useState('');
  const [retry, setRetry] = useState('');
  const [answers, setAnswers] = useState(() => new Map<string, string>());
  const controller = useRef<AbortController | null>(null);
  const lastAuto = useRef('');
  const trace = context?.trace;
  const key = JSON.stringify([
    provider?.baseUrl,
    provider?.model,
    context?.index,
    context?.focus,
    context?.level,
  ]);
  const answer = answers.get(key);
  const available = !!(provider?.baseUrl?.trim() && provider.model?.trim());
  const stop = useCallback(() => {
    controller.current?.abort();
    controller.current = null;
    setPending('');
  }, []);
  useLayoutEffect(() => {
    setPending('');
    setError('');
    setRetry('');
    return () => {
      controller.current?.abort();
      controller.current = null;
    };
  }, [key, enabled, trace]);
  useLayoutEffect(() => {
    setTurns([]);
    setAnswers(new Map());
    lastAuto.current = '';
    setQuestion('');
  }, [trace, provider?.baseUrl, provider?.model]);

  const ask = useCallback(
    async (text: string, mode: 'explain' | 'chat' = 'chat') => {
      const q = text.trim();
      if (
        !enabled ||
        !context ||
        !provider ||
        !available ||
        !q ||
        controller.current
      )
        return;
      const next = new AbortController();
      controller.current = next;
      lastAuto.current = key;
      setPending(mode);
      setError('');
      setRetry('');
      try {
        const reply = await askTutor(
          context,
          provider,
          q,
          mode === 'chat' ? turns : [],
          next.signal,
        );
        if (next.signal.aborted) return;
        if (mode === 'explain') {
          setAnswers((old) => {
            const updated = new Map(old);
            updated.set(key, reply);
            if (updated.size > 40) updated.delete(updated.keys().next().value!);
            return updated;
          });
        } else {
          const turn: Turn = {
            question: q,
            answer: reply,
            index: context.index,
            subject: focusTitle(context.focus),
            model: provider.model,
            level: context.level,
          };
          setTurns((old) => [...old.slice(-39), turn]);
          setQuestion((old) => (old.trim() === q ? '' : old));
        }
      } catch (e) {
        if (!next.signal.aborted) {
          setError(
            e instanceof Error ? e.message : '请求失败，请检查模型设置。',
          );
          setRetry(mode === 'chat' ? q : '');
        }
      } finally {
        if (controller.current === next) {
          controller.current = null;
          setPending('');
        }
      }
    },
    [enabled, context, provider, available, key, turns],
  );

  useEffect(() => {
    if (
      !enabled ||
      !available ||
      !automatic ||
      answer ||
      pending ||
      lastAuto.current === key
    )
      return;
    const timer = window.setTimeout(
      () => void ask(explainQuestion, 'explain'),
      600,
    );
    return () => window.clearTimeout(timer);
  }, [enabled, available, automatic, answer, pending, key, ask]);
  return {
    answer,
    turns,
    pending,
    question,
    setQuestion,
    ask,
    available,
    stop,
    error,
    retry,
    clear: () => {
      stop();
      setTurns([]);
      setQuestion('');
      setError('');
      setRetry('');
    },
  };
}
