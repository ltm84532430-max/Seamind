const PROMPT_SUGGESTIONS = [
  '机器学习核心知识体系',
  'Web 全栈架构全景图',
  '微积分核心概念推导脉络',
  '敏捷项目研发与交付流程',
  '用户增长模型与生命周期',
];

export interface AiCreateMapDialogProps {
  open: boolean;
  prompt: string;
  isGenerating: boolean;
  error: string;
  onChangePrompt: (value: string) => void;
  onClose: () => void;
  onGenerate: () => Promise<void> | void;
}

export function AiCreateMapDialog({
  open,
  prompt,
  isGenerating,
  error,
  onChangePrompt,
  onClose,
  onGenerate,
}: AiCreateMapDialogProps) {
  if (!open) return null;

  return (
    <div
      className="settings-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !isGenerating) onClose();
      }}
    >
      <form
        className="settings-dialog ai-create-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ai-create-title"
        onSubmit={(event) => {
          event.preventDefault();
          void onGenerate();
        }}
      >
        <div className="settings-heading">
          <div>
            <span className="pane-kicker">AI · NEW MAP</span>
            <h2 id="ai-create-title">AI 新建思维导图</h2>
          </div>
          <button
            type="button"
            className="dialog-close"
            aria-label="关闭 AI 新建窗口"
            disabled={isGenerating}
            onClick={onClose}
          >
            ×
          </button>
        </div>
        <label className="settings-field" htmlFor="ai-prompt">
          构想主题或内容梗概
          <textarea
            id="ai-prompt"
            className="ai-prompt-textarea"
            value={prompt}
            onChange={(event) => onChangePrompt(event.target.value)}
            onKeyDown={(event) => {
              if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
                event.preventDefault();
                void onGenerate();
              }
            }}
            rows={5}
            maxLength={4000}
            autoFocus
            placeholder="例如：梳理大语言模型的预训练、指令微调、对齐与推理优化全流程…"
          />
        </label>
        <div className="ai-suggestions">
          <span className="suggestions-title">快速灵感主题</span>
          <div className="suggestion-tags">
            {PROMPT_SUGGESTIONS.map((suggestion) => (
              <button
                type="button"
                key={suggestion}
                onClick={() => onChangePrompt(suggestion)}
              >
                {suggestion}
              </button>
            ))}
          </div>
        </div>
        {error && (
          <p className="generation-error" role="alert">
            {error}
          </p>
        )}
        <div className="settings-footer">
          <span>生成结果将创建为新的思维导图文件</span>
          <button
            type="button"
            className="text-button"
            disabled={isGenerating}
            onClick={onClose}
          >
            取消
          </button>
          <button
            className="done-button"
            type="submit"
            disabled={isGenerating || !prompt.trim()}
          >
            {isGenerating ? '正在生成…' : '生成并保存'}
          </button>
        </div>
      </form>
    </div>
  );
}
