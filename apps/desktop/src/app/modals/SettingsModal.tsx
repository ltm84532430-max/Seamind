import type { FormEvent } from 'react';
import UpdateManager from '../../system/UpdateManager';
import type { ProviderSettings } from '../app-storage';

export interface SettingsModalProps {
  open: boolean;
  providerSettings: ProviderSettings;
  apiKeySaved: boolean;
  apiKeyDraft: string;
  settingsMessage: string;
  onClose: () => void;
  onChangeProviderSettings: (next: ProviderSettings) => void;
  onChangeApiKeyDraft: (next: string) => void;
  onSaveApiKey: (event: FormEvent<HTMLFormElement>) => Promise<void> | void;
  onRemoveApiKey: () => Promise<void> | void;
}

export function SettingsModal({
  open,
  providerSettings,
  apiKeySaved,
  apiKeyDraft,
  settingsMessage,
  onClose,
  onChangeProviderSettings,
  onChangeApiKeyDraft,
  onSaveApiKey,
  onRemoveApiKey,
}: SettingsModalProps) {
  if (!open) return null;

  return (
    <div
      className="settings-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="settings-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
      >
        <div className="settings-heading">
          <div>
            <span className="pane-kicker">PROVIDER</span>
            <h2 id="settings-title">模型连接设置</h2>
          </div>
          <button
            type="button"
            className="dialog-close"
            aria-label="关闭设置"
            onClick={onClose}
          >
            ×
          </button>
        </div>
        <label className="settings-field">
          兼容接口地址
          <input
            value={providerSettings.baseUrl}
            onChange={(event) =>
              onChangeProviderSettings({
                ...providerSettings,
                baseUrl: event.target.value,
              })
            }
            placeholder="https://api.openai.com/v1"
          />
        </label>
        <label className="settings-field">
          模型名称
          <input
            value={providerSettings.model}
            onChange={(event) =>
              onChangeProviderSettings({
                ...providerSettings,
                model: event.target.value,
              })
            }
            placeholder="gpt-4o-mini"
          />
        </label>
        <div className="secret-status">
          <span className={apiKeySaved ? 'key-dot is-saved' : 'key-dot'} />
          {apiKeySaved ? 'API 密钥已安全保存' : '尚未保存 API 密钥'}
        </div>
        <form
          className="key-form"
          onSubmit={(event) => {
            void onSaveApiKey(event);
          }}
        >
          <label className="settings-field">
            API 密钥
            <input
              type="password"
              autoComplete="new-password"
              value={apiKeyDraft}
              onChange={(event) => onChangeApiKeyDraft(event.target.value)}
              placeholder={apiKeySaved ? '输入新密钥以替换' : '粘贴 API 密钥'}
            />
          </label>
          <div className="settings-actions">
            {apiKeySaved && (
              <button
                type="button"
                className="text-button danger-text"
                onClick={() => void onRemoveApiKey()}
              >
                删除已保存密钥
              </button>
            )}
            <button
              type="submit"
              className="save-key-button"
              disabled={!apiKeyDraft.trim()}
            >
              保存密钥
            </button>
          </div>
        </form>
        <p className="settings-note">
          密钥只交给桌面端 Rust 后端，并存入 Windows
          凭据管理器；接口地址和模型名保存在本机浏览器存储中。
        </p>
        {settingsMessage && (
          <p className="settings-message" role="status">
            {settingsMessage}
          </p>
        )}
        <UpdateManager />
        <div className="settings-footer">
          <span>支持 OpenAI Chat Completions 兼容接口</span>
          <button type="button" className="done-button" onClick={onClose}>
            完成
          </button>
        </div>
      </section>
    </div>
  );
}
