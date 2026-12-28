import { listen } from '@tauri-apps/api/event';
import { agentApi } from '../../agent/agent-api';
import { readProviderSettings } from '../../app/app-storage';
import {
  terminalApi,
  type CliAgentStreamEvent,
} from '../../terminal/terminal-api';
import {
  buildDocVisualPrompts,
  validateAndExtractGeneratedHtml,
} from './doc-visual-prompts';
import type {
  DocVisualPresetId,
  DocVisualProviderKind,
} from './doc-visual-types';

export interface RunDocVisualGenerationInput {
  docTitle: string;
  corpus: string;
  preset: DocVisualPresetId;
  instruction: string;
  providerKind: DocVisualProviderKind;
  cliEngine: string;
  cliModel: string;
  apiPresetId: string;
  apiBaseUrl: string;
  apiModel: string;
  previousHtml?: string | null;
  runtimeError?: string | null;
  onProgress?: (status: string) => void;
}

export interface DocVisualGenerationHandle {
  promise: Promise<{
    html: string;
    title: string;
    providerId: string;
    modelId: string;
  }>;
  cancel: () => void;
}

function makeRunId(): string {
  return `docvis-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function startDocVisualGeneration(
  input: RunDocVisualGenerationInput,
): DocVisualGenerationHandle {
  let activeRunId = makeRunId();
  let cancelled = false;
  let unlistenCli: (() => void) | null = null;

  const cancel = () => {
    if (cancelled) return;
    cancelled = true;
    unlistenCli?.();
    unlistenCli = null;
    if (input.providerKind === 'cli') {
      void terminalApi
        .cancelCliAgent({ runId: activeRunId })
        .catch(() => undefined);
    } else {
      void agentApi
        .cancelCompletion({ requestId: activeRunId })
        .catch(() => undefined);
    }
  };

  const invokeModelOnce = async (
    systemPrompt: string,
    userPrompt: string,
    attemptLabel: string,
  ): Promise<{ rawReply: string; providerId: string; modelId: string }> => {
    activeRunId = makeRunId();
    const runId = activeRunId;

    if (input.providerKind === 'cli') {
      const engine = input.cliEngine.trim() || 'agy';
      const model = input.cliModel.trim() || null;
      input.onProgress?.(`${attemptLabel}（${engine.toUpperCase()}）…`);

      try {
        unlistenCli = await listen<CliAgentStreamEvent>(
          'seamind-cli-agent-event',
          (event) => {
            if (cancelled || event.payload.runId !== runId) return;
            const kind = event.payload.kind;
            if (kind === 'thinking' || kind === 'reasoning') {
              input.onProgress?.(`${engine.toUpperCase()} 正在规划交互结构…`);
            } else if (kind === 'text' || kind === 'delta') {
              input.onProgress?.(`${engine.toUpperCase()} 正在生成交互工作台…`);
            }
          },
        );
      } catch {
        unlistenCli = null;
      }

      try {
        const res = await terminalApi.runCliAgent({
          runId,
          engine,
          prompt: userPrompt,
          systemPrompt,
          cwd: null,
          attachMcp: false,
          mcpTools: [],
          model,
        });
        if (cancelled) {
          throw new Error('已取消生成');
        }
        if (!res.success && !res.reply.trim()) {
          throw new Error(
            res.stderr.trim() ||
              `${engine} 执行失败（退出码 ${res.exitCode ?? '?'}）`,
          );
        }
        return {
          rawReply: res.reply,
          providerId: engine,
          modelId: model || 'default',
        };
      } finally {
        unlistenCli?.();
        unlistenCli = null;
      }
    }

    const globalSettings = readProviderSettings();
    const baseUrl = input.apiBaseUrl.trim() || globalSettings.baseUrl.trim();
    const model = input.apiModel.trim() || globalSettings.model.trim();
    const providerId =
      input.apiPresetId && input.apiPresetId !== 'custom'
        ? input.apiPresetId
        : null;

    if (!baseUrl || !model) {
      throw new Error('请先选择或填写有效的 API 地址与模型名称');
    }
    input.onProgress?.(`${attemptLabel}（${model}）…`);

    const response = await agentApi.complete({
      baseUrl,
      model,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      tools: [],
      providerId,
      requestId: runId,
    });

    if (cancelled) {
      throw new Error('已取消生成');
    }
    return {
      rawReply: typeof response.content === 'string' ? response.content : '',
      providerId: providerId || 'global-api',
      modelId: model,
    };
  };

  const promise = (async () => {
    const firstPrompts = buildDocVisualPrompts({
      docTitle: input.docTitle,
      corpus: input.corpus,
      preset: input.preset,
      instruction: input.instruction,
      previousHtml: input.previousHtml,
      runtimeError: input.runtimeError,
    });

    const first = await invokeModelOnce(
      firstPrompts.systemPrompt,
      firstPrompts.userPrompt,
      '正在构建交互工作台',
    );
    const firstCheck = validateAndExtractGeneratedHtml(
      first.rawReply,
      input.docTitle,
    );
    if (firstCheck.ok) {
      return {
        html: firstCheck.html,
        title: firstCheck.title,
        providerId: first.providerId,
        modelId: first.modelId,
      };
    }

    // Automatic single compact retry if truncated, missing script, or JS syntax error
    if (
      !cancelled &&
      (firstCheck.reason === 'truncated' ||
        firstCheck.reason === 'js-syntax' ||
        firstCheck.reason === 'no-script')
    ) {
      const retryPrompts = buildDocVisualPrompts({
        docTitle: input.docTitle,
        corpus: input.corpus,
        preset: input.preset,
        instruction: input.instruction,
        previousHtml: null,
        runtimeError: input.runtimeError,
        compactRetryReason: firstCheck.message,
      });
      const retry = await invokeModelOnce(
        retryPrompts.systemPrompt,
        retryPrompts.userPrompt,
        '检测到输出不完整，正在自动精简重生成',
      );
      const retryCheck = validateAndExtractGeneratedHtml(
        retry.rawReply,
        input.docTitle,
      );
      if (retryCheck.ok) {
        return {
          html: retryCheck.html,
          title: retryCheck.title,
          providerId: retry.providerId,
          modelId: retry.modelId,
        };
      }
      throw new Error(retryCheck.message);
    }

    throw new Error(firstCheck.message);
  })();

  return { promise, cancel };
}
