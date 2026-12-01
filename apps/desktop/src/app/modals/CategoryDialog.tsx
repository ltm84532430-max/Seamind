import type { FormEvent } from 'react';

export interface CategoryDialogProps {
  open: boolean;
  value: string;
  onChange: (value: string) => void;
  onClose: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => Promise<void> | void;
}

export function CategoryDialog({
  open,
  value,
  onChange,
  onClose,
  onSubmit,
}: CategoryDialogProps) {
  if (!open) return null;

  return (
    <div
      className="settings-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <form
        className="settings-dialog category-dialog"
        onSubmit={(event) => void onSubmit(event)}
      >
        <div className="settings-heading">
          <div>
            <span className="pane-kicker">FOLDER</span>
            <h2>新建分类文件夹</h2>
          </div>
          <button
            type="button"
            className="dialog-close"
            aria-label="关闭"
            onClick={onClose}
          >
            ×
          </button>
        </div>
        <label className="settings-field">
          分类名称
          <input
            autoFocus
            value={value}
            onChange={(event) => onChange(event.target.value)}
            placeholder="例如：学习/人工智能"
          />
        </label>
        <p className="settings-note">
          使用斜杠可以一次创建多级分类，例如“工作/产品规划”。
        </p>
        <div className="settings-footer">
          <span>分类会对应文件库中的文件夹</span>
          <button
            type="submit"
            className="done-button"
            disabled={!value.trim()}
          >
            创建
          </button>
        </div>
      </form>
    </div>
  );
}
