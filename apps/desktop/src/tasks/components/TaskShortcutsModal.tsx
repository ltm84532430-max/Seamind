export default function TaskShortcutsModal({ onClose }: { onClose(): void }) {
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
        aria-label="键盘快捷键"
      >
        <div className="t-modal-head">
          <strong>键盘快捷键</strong>
          <button type="button" className="t-btn-ghost" onClick={onClose}>
            关闭
          </button>
        </div>
        <div className="t-modal-body">
          <div className="t-shortcuts-grid">
            <kbd className="t-kbd">Shift + A</kbd>
            <span>展开短语法快速添加栏</span>
            <kbd className="t-kbd">j / k 或 ↑ / ↓</kbd>
            <span>上下移动任务焦点</span>
            <kbd className="t-kbd">Enter</kbd>
            <span>打开选中任务详情</span>
            <kbd className="t-kbd">d</kbd>
            <span>切换完成 / 重开</span>
            <kbd className="t-kbd">s</kbd>
            <span>开始 / 暂停计时</span>
            <kbd className="t-kbd">a</kbd>
            <span>快速添加子任务</span>
            <kbd className="t-kbd">t</kbd>
            <span>行内修改预估分钟数</span>
            <kbd className="t-kbd">f</kbd>
            <span>进入沉浸专注模式</span>
            <kbd className="t-kbd">Shift + T / L / S</kbd>
            <span>切换 今日 / 规划 / 日历</span>
            <kbd className="t-kbd">?</kbd>
            <span>打开 / 关闭此速查表</span>
          </div>
        </div>
      </div>
    </div>
  );
}
