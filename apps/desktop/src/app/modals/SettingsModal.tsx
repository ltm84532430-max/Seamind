import { useEffect, useState, type FormEvent } from 'react';
import { notebookLmApi } from '../../notebooklm/notebooklm-api';
import { useNotebookLmStore } from '../../notebooklm/notebooklm-store';
import type { NotebookEnvironment } from '../../notebooklm/types';
import { browserApi, isTauriDesktopRuntime } from '../../browser/browser-api';
import { PET_SIZE_OPTIONS, type PetSizePreset } from '../../pet/cat-pet-types';
import { usePreferencesStore } from '../../stores/use-preferences-store';
import UpdateManager from '../../system/UpdateManager';
import { openStandaloneTerminalWindow } from '../../terminal/terminal-window';
import { ThemePalettePopover } from '../../ui/ThemePalettePopover';
import {
  getAccentPalette,
  getSurfaceBase,
  getThemePreset,
} from '../../ui/theme-engine';
import type { ProviderSettings } from '../app-storage';
import {
  RailPopoutIcon,
  RailSettingsIcon,
  RailSplitIcon,
  RailTerminalDockIcon,
} from '../PrimaryNavIcons';

export type SettingsSectionId = 'workspace' | 'pets' | 'theme' | 'model';

export interface SettingsModalProps {
  open: boolean;
  providerSettings: ProviderSettings;
  apiKeySaved: boolean;
  apiKeyDraft: string;
  settingsMessage: string;
  terminalOpen: boolean;
  libraryRootPath: string;
  onToggleTerminal: () => void;
  onClose: () => void;
  onChangeProviderSettings: (next: ProviderSettings) => void;
  onChangeApiKeyDraft: (next: string) => void;
  onSaveApiKey: (event: FormEvent<HTMLFormElement>) => Promise<void> | void;
  onRemoveApiKey: () => Promise<void> | void;
}

function PawGlyph() {
  return (
    <svg
      viewBox="0 0 20 20"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="5.2" cy="7.2" r="1.35" fill="currentColor" stroke="none" />
      <circle cx="8.6" cy="5.0" r="1.35" fill="currentColor" stroke="none" />
      <circle cx="12.2" cy="5.2" r="1.35" fill="currentColor" stroke="none" />
      <circle cx="15.0" cy="7.6" r="1.3" fill="currentColor" stroke="none" />
      <path d="M 6.2 13.8 C 5.8 11.4, 7.6 9.6, 10.0 9.6 C 12.4 9.6, 14.2 11.4, 13.8 13.8 C 13.5 15.2, 12.0 15.4, 10.0 15.0 C 8.0 15.4, 6.5 15.2, 6.2 13.8 Z" />
    </svg>
  );
}

function PaletteGlyph() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 18 18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M9 2.6a6.4 6.4 0 1 0 0 12.8h1.1a1.5 1.5 0 0 0 1.4-2.1 1.4 1.4 0 0 1 1.3-2h.9a1.7 1.7 0 0 0 1.7-1.7A6.4 6.4 0 0 0 9 2.6Z" />
      <circle cx="6.2" cy="7.5" r="0.8" fill="currentColor" stroke="none" />
      <circle cx="9" cy="5.8" r="0.8" fill="currentColor" stroke="none" />
      <circle cx="11.8" cy="7.5" r="0.8" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function SettingsModal({
  open,
  providerSettings,
  apiKeySaved,
  apiKeyDraft,
  settingsMessage,
  terminalOpen,
  libraryRootPath,
  onToggleTerminal,
  onClose,
  onChangeProviderSettings,
  onChangeApiKeyDraft,
  onSaveApiKey,
  onRemoveApiKey,
}: SettingsModalProps) {
  const [activeSection, setActiveSection] =
    useState<SettingsSectionId>('workspace');
  const [nlmEnv, setNlmEnv] = useState<NotebookEnvironment | null>(null);
  const [nlmBusy, setNlmBusy] = useState(false);
  const [nlmNotice, setNlmNotice] = useState('');
  const nlmProfile = useNotebookLmStore((s) => s.profile);
  const setNlmProfile = useNotebookLmStore((s) => s.setProfile);

  useEffect(() => {
    if (!open || activeSection !== 'workspace') return;
    void notebookLmApi
      .getEnvironment()
      .then(setNlmEnv)
      .catch(() => undefined);
  }, [open, activeSection]);

  // Theme & Pets controls
  const theme = usePreferencesStore((s) => s.theme);
  const themePalette = usePreferencesStore((s) => s.themePalette);
  const applyThemePaletteConfig = usePreferencesStore(
    (s) => s.applyThemePaletteConfig,
  );
  const catPetPrefs = usePreferencesStore((s) => s.catPetPrefs);
  const dogPetPrefs = usePreferencesStore((s) => s.dogPetPrefs);
  const updateCatPetPrefs = usePreferencesStore((s) => s.updateCatPetPrefs);
  const updateDogPetPrefs = usePreferencesStore((s) => s.updateDogPetPrefs);
  const triggerPetChase = usePreferencesStore((s) => s.triggerPetChase);
  const hasDogAlert = usePreferencesStore((s) => s.hasDogAlert);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const activePetCount =
    (catPetPrefs.enabled ? 1 : 0) + (dogPetPrefs.enabled ? 1 : 0);
  const bothPetsEnabled = catPetPrefs.enabled && dogPetPrefs.enabled;
  const activePetSize: PetSizePreset =
    catPetPrefs.sizePreset ?? dogPetPrefs.sizePreset ?? 'mini';
  const activePreset =
    themePalette.presetId !== 'custom'
      ? getThemePreset(themePalette.presetId)
      : null;
  const activeThemeShort = activePreset
    ? activePreset.label
    : `${getSurfaceBase(themePalette.baseId).shortLabel} · ${getAccentPalette(themePalette.accentId).label}`;
  const activeToolCount = terminalOpen ? 1 : 0;

  return (
    <div
      className="settings-backdrop settings-center-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="settings-dialog settings-center-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
      >
        {/* Left Category Rail */}
        <aside className="settings-center-nav" aria-label="设置分类导航">
          <div className="settings-center-brand">
            <span className="pane-kicker">SEAMIND</span>
            <h2 id="settings-title">设置中心</h2>
          </div>

          <div
            className="settings-center-tab-list"
            role="tablist"
            aria-orientation="vertical"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeSection === 'workspace'}
              className={`settings-center-tab${activeSection === 'workspace' ? ' is-active' : ''}`}
              onClick={() => setActiveSection('workspace')}
            >
              <span className="settings-center-tab-icon">
                <RailSplitIcon />
              </span>
              <span className="settings-center-tab-copy">
                <strong>工作区与工具</strong>
                <small>终端抽屉</small>
              </span>
              {activeToolCount > 0 && (
                <span className="settings-center-tab-badge is-accent">
                  {activeToolCount}
                </span>
              )}
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeSection === 'pets'}
              className={`settings-center-tab${activeSection === 'pets' ? ' is-active' : ''}`}
              onClick={() => setActiveSection('pets')}
            >
              <span className="settings-center-tab-icon">
                <PawGlyph />
              </span>
              <span className="settings-center-tab-copy">
                <strong>应用内双宠</strong>
                <small>哈吉米 · 哈吉汪</small>
              </span>
              {activePetCount > 0 && (
                <span className="settings-center-tab-badge">
                  {activePetCount}/2
                </span>
              )}
              {hasDogAlert && dogPetPrefs.enabled && (
                <span
                  className="settings-center-alert-dot"
                  aria-label="哈吉汪有新提醒"
                />
              )}
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeSection === 'theme'}
              className={`settings-center-tab${activeSection === 'theme' ? ' is-active' : ''}`}
              onClick={() => setActiveSection('theme')}
            >
              <span className="settings-center-tab-icon">
                <PaletteGlyph />
              </span>
              <span className="settings-center-tab-copy">
                <strong>主题配色</strong>
                <small>{activeThemeShort}</small>
              </span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeSection === 'model'}
              className={`settings-center-tab${activeSection === 'model' ? ' is-active' : ''}`}
              onClick={() => setActiveSection('model')}
            >
              <span className="settings-center-tab-icon">
                <RailSettingsIcon />
              </span>
              <span className="settings-center-tab-copy">
                <strong>模型与更新</strong>
                <small>API 密钥 · 版本更新</small>
              </span>
              <span
                className={`settings-center-key-pill${apiKeySaved ? ' is-saved' : ''}`}
                aria-hidden="true"
              />
            </button>
          </div>
        </aside>

        {/* Right Active Section Stage */}
        <div className="settings-center-main">
          <header className="settings-center-head">
            <div>
              <h3>
                {activeSection === 'workspace'
                  ? '工作区与工具'
                  : activeSection === 'pets'
                    ? '应用内双宠'
                    : activeSection === 'theme'
                      ? '主题配色工坊'
                      : '模型连接与软件更新'}
              </h3>
              <p>
                {activeSection === 'workspace'
                  ? '管理全局 CLI 终端抽屉（左右双栏分屏已移至左侧导航栏底部）'
                  : activeSection === 'pets'
                    ? '独立控制灵猫与代码老师开关、体型及场景互动'
                    : activeSection === 'theme'
                      ? '悬停预览，点击应用。可单独调整组件、阅读与图表配色。'
                      : '配置 OpenAI 兼容接口密钥并管理桌面端版本更新'}
              </p>
            </div>
            <button
              type="button"
              className="dialog-close"
              aria-label="关闭设置"
              onClick={onClose}
            >
              ×
            </button>
          </header>

          {activeSection === 'workspace' && (
            <div className="settings-center-body">
              {/* Split View Relocated Notice */}
              <div className="settings-center-card">
                <div className="settings-center-card-row">
                  <div className="settings-center-card-icon">
                    <RailSplitIcon />
                  </div>
                  <div className="settings-center-card-info">
                    <strong>左右双栏分屏</strong>
                    <span>
                      已移至左侧导航栏底部「左右分屏」，也可右键或
                      Ctrl+点击任意导航项直接开启右侧分屏。
                    </span>
                  </div>
                </div>
              </div>

              {/* CLI Terminal Drawer Card */}
              <div className="settings-center-card">
                <div className="settings-center-card-row">
                  <div className="settings-center-card-icon">
                    <RailTerminalDockIcon />
                  </div>
                  <div className="settings-center-card-info">
                    <strong>CLI 终端抽屉</strong>
                    <span>
                      在当前页面底部或右侧快速展开常驻命令行终端，与当前知识库目录同步。
                    </span>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={terminalOpen}
                    aria-label="终端抽屉"
                    className={`settings-switch${terminalOpen ? ' is-on' : ''}`}
                    onClick={onToggleTerminal}
                  >
                    <span className="settings-switch-thumb" />
                  </button>
                </div>

                <div className="settings-center-subpanel">
                  <div className="settings-center-inline-actions">
                    <button
                      type="button"
                      className="settings-center-btn"
                      onClick={() => {
                        void openStandaloneTerminalWindow({
                          cwd: libraryRootPath,
                          shell: 'powershell',
                          theme,
                        });
                      }}
                    >
                      <RailPopoutIcon size={13} />
                      <span>多开独立终端窗口</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* NotebookLM Optional CLI Bridge Card */}
              <div className="settings-center-card">
                <div className="settings-center-card-row">
                  <div className="settings-center-card-info">
                    <div className="settings-center-title-line">
                      <strong>NotebookLM 研究笔记本</strong>
                      <span className="settings-center-status-tag">
                        {nlmEnv?.installed
                          ? nlmEnv.hasLogin
                            ? '已就绪'
                            : '未登录'
                          : '未安装'}
                      </span>
                    </div>
                    <span>
                      可选调用本机 <code>nlm</code> CLI（非官方社区接口，Cookie
                      由系统密钥环托管）。支持在电子书、论文、播放器与知识库一键发送来源。
                    </span>
                  </div>
                </div>
                <div className="settings-center-subpanel">
                  {nlmEnv && !nlmEnv.installed && (
                    <span className="settings-field-hint">
                      安装命令：<code>{nlmEnv.installCommand}</code>
                    </span>
                  )}
                  <div className="settings-center-inline-actions">
                    <button
                      type="button"
                      className="settings-center-btn"
                      onClick={() => {
                        onClose();
                        useNotebookLmStore.getState().openHub('notebooks');
                      }}
                    >
                      打开研究笔记本
                    </button>
                    <button
                      type="button"
                      className="settings-center-btn"
                      disabled={nlmBusy}
                      onClick={() => {
                        setNlmBusy(true);
                        void notebookLmApi
                          .getEnvironment()
                          .then(setNlmEnv)
                          .finally(() => setNlmBusy(false));
                      }}
                    >
                      {nlmBusy ? '检测中…' : '重新检测'}
                    </button>
                    {nlmEnv?.installed && !nlmEnv.hasLogin && (
                      <>
                        <button
                          type="button"
                          className="settings-center-btn"
                          disabled={nlmBusy}
                          onClick={() => {
                            setNlmBusy(true);
                            setNlmNotice('');
                            void notebookLmApi
                              .pickCookieFile()
                              .then(async (filePath) => {
                                if (!filePath) return;
                                const msg = await notebookLmApi.importCookies(
                                  filePath,
                                  nlmProfile,
                                );
                                setNlmNotice(msg);
                                setNlmEnv(await notebookLmApi.getEnvironment());
                              })
                              .catch((err: unknown) => {
                                setNlmNotice(
                                  err instanceof Error
                                    ? err.message
                                    : String(err),
                                );
                              })
                              .finally(() => setNlmBusy(false));
                          }}
                        >
                          导入 Cookie 文件
                        </button>
                        <button
                          type="button"
                          className="settings-center-btn"
                          disabled={nlmBusy}
                          onClick={() => {
                            setNlmNotice('');
                            void notebookLmApi
                              .launchLogin(nlmProfile)
                              .then(setNlmNotice)
                              .catch((err: unknown) => {
                                setNlmNotice(
                                  err instanceof Error
                                    ? err.message
                                    : String(err),
                                );
                              });
                          }}
                        >
                          独立 Chrome 登录
                        </button>
                      </>
                    )}
                    {nlmEnv && nlmEnv.profiles.length > 0 && (
                      <select
                        className="settings-center-select"
                        aria-label="NotebookLM 账号 Profile"
                        value={nlmProfile}
                        onChange={(e) => setNlmProfile(e.target.value)}
                      >
                        <option value="">默认账号</option>
                        {nlmEnv.profiles.map((p) => (
                          <option key={p} value={p}>
                            {p}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                  {nlmNotice && (
                    <span className="settings-field-hint">{nlmNotice}</span>
                  )}
                </div>
              </div>
            </div>
          )}

          {activeSection === 'pets' && (
            <div className="settings-center-body">
              <div className="settings-center-card">
                <div className="settings-center-card-row">
                  <div className="settings-center-card-info">
                    <div className="settings-center-title-line">
                      <strong>哈吉米（灵猫）</strong>
                      <kbd>Ctrl+Shift+K</kbd>
                    </div>
                    <span>主页面优先随身 Agent · 翻越边界与高台巡逻</span>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={catPetPrefs.enabled}
                    aria-label="开关哈吉米灵猫"
                    className={`settings-switch${catPetPrefs.enabled ? ' is-on' : ''}`}
                    onClick={() =>
                      updateCatPetPrefs((prev) => ({
                        ...prev,
                        enabled: !prev.enabled,
                      }))
                    }
                  >
                    <span className="settings-switch-thumb" />
                  </button>
                </div>
              </div>

              <div className="settings-center-card">
                <div className="settings-center-card-row">
                  <div className="settings-center-card-info">
                    <div className="settings-center-title-line">
                      <strong>哈吉汪（代码老师）</strong>
                      <kbd>Ctrl+Shift+D</kbd>
                      {hasDogAlert && dogPetPrefs.enabled && (
                        <span className="settings-center-status-tag">
                          有待办提醒
                        </span>
                      )}
                    </div>
                    <span>监控未完成任务与沉浸时长 · 抽查提问与追猫互动</span>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={dogPetPrefs.enabled}
                    aria-label="开关哈吉汪代码老师"
                    className={`settings-switch${dogPetPrefs.enabled ? ' is-on' : ''}`}
                    onClick={() =>
                      updateDogPetPrefs((prev) => ({
                        ...prev,
                        enabled: !prev.enabled,
                      }))
                    }
                  >
                    <span className="settings-switch-thumb" />
                  </button>
                </div>
              </div>

              <div className="settings-center-card">
                <div className="settings-center-card-row">
                  <div className="settings-center-card-info">
                    <strong>双宠体型尺寸</strong>
                    <span>同步调节哈吉米与哈吉汪在屏幕上的显示比例</span>
                  </div>
                  <div
                    className="settings-center-seg"
                    role="group"
                    aria-label="双宠体型尺寸"
                  >
                    {PET_SIZE_OPTIONS.map((opt) => {
                      const isSelected = activePetSize === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          className={`settings-center-seg-btn${isSelected ? ' is-active' : ''}`}
                          title={opt.desc}
                          aria-pressed={isSelected}
                          onClick={() => {
                            updateCatPetPrefs((prev) => ({
                              ...prev,
                              sizePreset: opt.id,
                            }));
                            updateDogPetPrefs((prev) => ({
                              ...prev,
                              sizePreset: opt.id,
                            }));
                          }}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="settings-center-subpanel">
                  <div className="settings-center-inline-actions">
                    <button
                      type="button"
                      className="settings-center-btn"
                      onClick={() => {
                        const target = activePetCount < 2;
                        updateCatPetPrefs((prev) => ({
                          ...prev,
                          enabled: target,
                        }));
                        updateDogPetPrefs((prev) => ({
                          ...prev,
                          enabled: target,
                        }));
                      }}
                    >
                      {activePetCount < 2 ? '全部召唤双宠' : '全部收起双宠'}
                    </button>
                    {bothPetsEnabled && (
                      <button
                        type="button"
                        className="settings-center-btn is-accent"
                        onClick={() => {
                          triggerPetChase();
                          onClose();
                        }}
                      >
                        让哈吉汪追哈吉米
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeSection === 'theme' && (
            <div className="settings-center-body is-theme">
              <ThemePalettePopover
                embedded
                palette={themePalette}
                expanded
                onApplyConfig={applyThemePaletteConfig}
                onSaveFontBookmarks={
                  isTauriDesktopRuntime()
                    ? async (sites) => {
                        const domain = (url: string) => {
                          try {
                            return new URL(url).hostname.replace(/^www\./, '');
                          } catch {
                            return '';
                          }
                        };
                        const saved = new Set(
                          (await browserApi.listBookmarks()).map((b) =>
                            domain(b.url),
                          ),
                        );
                        let count = 0;
                        for (const site of sites) {
                          if (saved.has(domain(site.url))) continue;
                          await browserApi.saveBookmark(
                            site.url,
                            site.title,
                            '字体库',
                          );
                          count += 1;
                        }
                        return count;
                      }
                    : undefined
                }
                onOpenExternalUrl={
                  isTauriDesktopRuntime()
                    ? (url) => browserApi.openExternal(url)
                    : undefined
                }
              />
            </div>
          )}

          {activeSection === 'model' && (
            <div className="settings-center-body">
              <div className="settings-center-card">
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
                  <span
                    className={apiKeySaved ? 'key-dot is-saved' : 'key-dot'}
                  />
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
                      onChange={(event) =>
                        onChangeApiKeyDraft(event.target.value)
                      }
                      placeholder={
                        apiKeySaved ? '输入新密钥以替换' : '粘贴 API 密钥'
                      }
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
              </div>

              <div className="settings-center-card">
                <UpdateManager />
              </div>
            </div>
          )}

          <div className="settings-center-footer">
            <span>
              {activeSection === 'model'
                ? '支持 OpenAI Chat Completions 兼容接口'
                : activeSection === 'theme'
                  ? '配色自动保存，离开此页前可还原'
                  : '所有设置均实时生效并自动保存'}
            </span>
            <button type="button" className="done-button" onClick={onClose}>
              完成
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
