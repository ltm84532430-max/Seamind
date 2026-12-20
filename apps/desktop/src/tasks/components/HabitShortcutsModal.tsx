import { useEffect } from 'react';

export default function HabitShortcutsModal({ onClose }: { onClose(): void }) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div
      className="t-modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="t-modal t-modal-sm"
        role="dialog"
        aria-modal="true"
        aria-label="习惯快捷键"
      >
        <div className="t-modal-head">
          <strong>习惯快捷键</strong>
          <button type="button" className="t-btn-ghost" onClick={onClose}>
            关闭
          </button>
        </div>
        <div className="t-modal-body">
          <div className="t-shortcuts-grid">
            <kbd className="t-kbd">Shift + A</kbd>
            <span>展开 / 收起行内快速添加栏</span>
            <kbd className="t-kbd">j / k 或 ↑ / ↓</kbd>
            <span>上下移动习惯焦点</span>
            <kbd className="t-kbd">d</kbd>
            <span>切换已打卡 / 撤销打卡</span>
            <kbd className="t-kbd">x</kbd>
            <span>跳过当前选中习惯</span>
            <kbd className="t-kbd">p</kbd>
            <span>暂停 / 启用当前选中习惯</span>
            <kbd className="t-kbd">Enter / e</kbd>
            <span>编辑选中习惯</span>
            <kbd className="t-kbd">双击标题</kbd>
            <span>行内快速重命名习惯</span>
            <kbd className="t-kbd">?</kbd>
            <span>打开 / 关闭此速查表</span>
          </div>
        </div>
      </div>
    </div>
  );
}
