import { useEffect, useRef, useState } from 'react';
import {
  PET_SIZE_OPTIONS,
  type CatPetPrefs,
  type PetSizePreset,
} from './cat-pet-types';
import type { DogPetPrefs } from './dog-pet-types';
import './dog-pet.css';

export interface PetTopbarMenuProps {
  catPrefs: CatPetPrefs;
  dogPrefs: DogPetPrefs;
  onUpdateCatPrefs: (updater: (prev: CatPetPrefs) => CatPetPrefs) => void;
  onUpdateDogPrefs: (updater: (prev: DogPetPrefs) => DogPetPrefs) => void;
  onTriggerChase: () => void;
  hasDogAlert?: boolean;
}

/**
 * Unified topbar control for the Dual-Pet Companions ("哈吉米" Cat + "哈吉汪" Dog).
 * Lets the user toggle each pet independently, toggle both at once, or spark a playful chase.
 */
export function PetTopbarMenu({
  catPrefs,
  dogPrefs,
  onUpdateCatPrefs,
  onUpdateDogPrefs,
  onTriggerChase,
  hasDogAlert = false,
}: PetTopbarMenuProps) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  const activeCount = (catPrefs.enabled ? 1 : 0) + (dogPrefs.enabled ? 1 : 0);
  const bothEnabled = catPrefs.enabled && dogPrefs.enabled;

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (wrapRef.current?.contains(event.target as Node)) return;
      setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={wrapRef} className="pet-topbar-wrap">
      <button
        type="button"
        className={`pet-topbar-btn${activeCount > 0 ? ' is-active' : ''}${open ? ' is-open' : ''}`}
        aria-expanded={open}
        aria-haspopup="menu"
        data-tooltip="双宠"
        title={`应用内双宠（哈吉米 + 哈吉汪 · 当前开启 ${activeCount}/2）`}
        aria-label="应用内双宠开关菜单"
        onClick={() => setOpen((v) => !v)}
      >
        <span className="primary-nav-icon" aria-hidden="true">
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
            {/* Cute paw print icon representing both companions */}
            <circle
              cx="5.2"
              cy="7.2"
              r="1.35"
              fill="currentColor"
              stroke="none"
            />
            <circle
              cx="8.6"
              cy="5.0"
              r="1.35"
              fill="currentColor"
              stroke="none"
            />
            <circle
              cx="12.2"
              cy="5.2"
              r="1.35"
              fill="currentColor"
              stroke="none"
            />
            <circle
              cx="15.0"
              cy="7.6"
              r="1.3"
              fill="currentColor"
              stroke="none"
            />
            <path d="M 6.2 13.8 C 5.8 11.4, 7.6 9.6, 10.0 9.6 C 12.4 9.6, 14.2 11.4, 13.8 13.8 C 13.5 15.2, 12.0 15.4, 10.0 15.0 C 8.0 15.4, 6.5 15.2, 6.2 13.8 Z" />
          </svg>
        </span>
        <span className="pet-topbar-label">双宠</span>
        {activeCount > 0 && (
          <span className="pet-topbar-count" aria-hidden="true">
            {activeCount}
          </span>
        )}
        {hasDogAlert && dogPrefs.enabled && (
          <span className="pet-topbar-alert-dot" aria-hidden="true" />
        )}
      </button>

      {open && (
        <div className="pet-topbar-menu" role="menu" aria-label="双宠控制面板">
          <div className="pet-topbar-menu-head">
            <strong>Seamind 应用内双宠</strong>
            <span>独立开关 · 共享物理场景</span>
          </div>

          <div className="pet-topbar-item">
            <div className="pet-topbar-item-info">
              <div className="pet-topbar-item-title">
                <span>哈吉米（灵猫）</span>
                <kbd>Ctrl+Shift+K</kbd>
              </div>
              <div className="pet-topbar-item-desc">
                主页面优先随身 Agent · 翻越边界与高台巡逻
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={catPrefs.enabled}
              aria-label="开关哈吉米灵猫"
              className={`pet-switch${catPrefs.enabled ? ' is-on' : ''}`}
              onClick={() =>
                onUpdateCatPrefs((prev) => ({
                  ...prev,
                  enabled: !prev.enabled,
                }))
              }
            >
              <span className="pet-switch-thumb" />
            </button>
          </div>

          <div className="pet-topbar-item">
            <div className="pet-topbar-item-info">
              <div className="pet-topbar-item-title">
                <span>哈吉汪（代码老师）</span>
                <kbd>Ctrl+Shift+D</kbd>
              </div>
              <div className="pet-topbar-item-desc">
                监控未完成任务与沉浸时长 · 抽查提问与追猫互动
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={dogPrefs.enabled}
              aria-label="开关哈吉汪代码老师"
              className={`pet-switch${dogPrefs.enabled ? ' is-on' : ''}`}
              onClick={() =>
                onUpdateDogPrefs((prev) => ({
                  ...prev,
                  enabled: !prev.enabled,
                }))
              }
            >
              <span className="pet-switch-thumb" />
            </button>
          </div>

          <div
            className="pet-topbar-size-row"
            role="group"
            aria-label="双宠体型尺寸"
          >
            <span className="pet-topbar-size-label">体型</span>
            <div className="pet-topbar-size-seg">
              {PET_SIZE_OPTIONS.map((opt) => {
                const activeSize: PetSizePreset =
                  catPrefs.sizePreset ?? dogPrefs.sizePreset ?? 'mini';
                const isSelected = activeSize === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    className={`pet-topbar-size-btn${isSelected ? ' is-active' : ''}`}
                    title={opt.desc}
                    aria-pressed={isSelected}
                    onClick={() => {
                      onUpdateCatPrefs((prev) => ({
                        ...prev,
                        sizePreset: opt.id,
                      }));
                      onUpdateDogPrefs((prev) => ({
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

          <div className="pet-topbar-menu-footer">
            {bothEnabled && (
              <button
                type="button"
                className="pet-topbar-foot-btn is-accent"
                onClick={() => {
                  onTriggerChase();
                  setOpen(false);
                }}
              >
                让哈吉汪追哈吉米
              </button>
            )}
            <button
              type="button"
              className="pet-topbar-foot-btn"
              onClick={() => {
                const target = activeCount < 2;
                onUpdateCatPrefs((prev) => ({ ...prev, enabled: target }));
                onUpdateDogPrefs((prev) => ({ ...prev, enabled: target }));
              }}
            >
              {activeCount < 2 ? '全部召唤' : '全部收起'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
