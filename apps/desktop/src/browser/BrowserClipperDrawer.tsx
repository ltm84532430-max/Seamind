import { useState, type FormEvent } from 'react';
import type {
  BrowserClipMode,
  BrowserClipPayload,
  BrowserClippedTable,
} from './browser-types';
import {
  tableToCsv,
  tableToMarkdown,
  tableToPythonDataFrameCode,
} from './html-to-markdown';
import { IconClipper, IconClose, IconLink } from './BrowserIcons';

interface BrowserClipperDrawerProps {
  open: boolean;
  busy: boolean;
  pickerActive: boolean;
  canClipActiveTab: boolean;
  activeMode: BrowserClipMode;
  payload: BrowserClipPayload | null;
  markdown: string;
  title: string;
  category: string;
  statusMessage: string;
  errorMessage: string;
  onClose: () => void;
  onRunClip: (mode: BrowserClipMode) => void;
  onStaticClipUrl: (url: string) => void;
  onTogglePicker: () => void;
  onTitleChange: (title: string) => void;
  onCategoryChange: (category: string) => void;
  onMarkdownChange: (markdown: string) => void;
  onOpenLinkInNewTab: (url: string) => void;
  onSaveToKnowledge: (
    title: string,
    markdown: string,
    category: string,
  ) => Promise<boolean>;
  onAppendToCurrentNote: (markdown: string) => Promise<boolean>;
  onOpenMindmap: (markdown: string, title: string) => void;
  onPushToCodeLab: (code: string, language: string, title: string) => void;
  onSendToAgent: (prompt: string, title: string) => void;
}

const MODE_BUTTONS: ReadonlyArray<{
  mode: BrowserClipMode;
  label: string;
  hint: string;
}> = [
  { mode: 'article', label: '正文', hint: '智能提取文章正文、公式与图片外链' },
  { mode: 'selection', label: '选区', hint: '抓取网页中当前高亮选中的内容' },
  {
    mode: 'tables',
    label: '表格',
    hint: '批量提取 HTML 表格，支持 CSV 与 Pandas',
  },
  {
    mode: 'code',
    label: '代码',
    hint: '提取网页中全部代码块，支持一键进实验室',
  },
  { mode: 'links', label: '链接', hint: '汇总页面学术链接与外链图片索引' },
];

function downloadCsvFile(table: BrowserClippedTable, baseName: string): void {
  const csv = '\uFEFF' + tableToCsv(table);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${baseName.replace(/[\\/:*?"<>|]+/g, '_').slice(0, 48) || 'web-table'}-${table.index}.csv`;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function BrowserClipperDrawer({
  open,
  busy,
  pickerActive,
  canClipActiveTab,
  activeMode,
  payload,
  markdown,
  title,
  category,
  statusMessage,
  errorMessage,
  onClose,
  onRunClip,
  onStaticClipUrl,
  onTogglePicker,
  onTitleChange,
  onCategoryChange,
  onMarkdownChange,
  onOpenLinkInNewTab,
  onSaveToKnowledge,
  onAppendToCurrentNote,
  onOpenMindmap,
  onPushToCodeLab,
  onSendToAgent,
}: BrowserClipperDrawerProps) {
  const [viewTab, setViewTab] = useState<'markdown' | 'structured'>('markdown');
  const [saving, setSaving] = useState(false);
  const [copiedFlag, setCopiedFlag] = useState(false);
  const [directUrl, setDirectUrl] = useState('');

  if (!open) return null;

  const hasStructured =
    Boolean(payload) &&
    ((payload?.tables.length ?? 0) > 0 ||
      (payload?.codeBlocks.length ?? 0) > 0 ||
      (payload?.images.length ?? 0) > 0 ||
      (payload?.links.length ?? 0) > 0);

  const handleCopyMarkdown = () => {
    if (!markdown.trim()) return;
    void navigator.clipboard?.writeText(markdown).then(() => {
      setCopiedFlag(true);
      window.setTimeout(() => setCopiedFlag(false), 1600);
    });
  };

  const handleDirectUrlSubmit = (event: FormEvent) => {
    event.preventDefault();
    const u = directUrl.trim();
    if (!u || busy) return;
    onStaticClipUrl(u);
  };

  const handleSaveKnowledgeClick = async () => {
    if (!markdown.trim() || saving) return;
    setSaving(true);
    try {
      await onSaveToKnowledge(
        title.trim() || '网页剪藏',
        markdown,
        category.trim() || '网页剪藏',
      );
    } finally {
      setSaving(false);
    }
  };

  const handleAppendClick = async () => {
    if (!markdown.trim() || saving) return;
    setSaving(true);
    try {
      await onAppendToCurrentNote(markdown);
    } finally {
      setSaving(false);
    }
  };

  const handleSendAgentClick = () => {
    if (!markdown.trim()) return;
    const clipped = markdown.slice(0, 12000);
    const prompt = `请阅读以下从内置浏览器抓取的网页内容（标题：${title.trim() || '网页剪藏'}${payload?.url ? `，来源：${payload.url}` : ''}），帮我提炼核心要点、关键结论与可行动清单：\n\n${clipped}`;
    onSendToAgent(prompt, title.trim() || '网页剪藏');
  };

  return (
    <aside className="br-clipper" aria-label="网页内容抓取与入库抽屉">
      <div className="br-clipper-head">
        <div className="br-clipper-head-title">
          <IconClipper size={13} className="br-clipper-head-icon" />
          <span>网页剪藏</span>
        </div>
        <button
          type="button"
          className="br-icon-btn"
          onClick={onClose}
          title="收起剪藏抽屉"
          aria-label="收起剪藏抽屉"
        >
          <IconClose size={12} />
        </button>
      </div>

      <div className="br-clipper-modes" role="toolbar" aria-label="抓取模式">
        {MODE_BUTTONS.map((item) => (
          <button
            key={item.mode}
            type="button"
            className={`br-clipper-mode-btn${activeMode === item.mode && !pickerActive ? ' is-active' : ''}`}
            disabled={busy || !canClipActiveTab}
            title={item.hint}
            onClick={() => onRunClip(item.mode)}
          >
            {item.label}
          </button>
        ))}
        <button
          type="button"
          className={`br-clipper-mode-btn${pickerActive ? ' is-active' : ''}`}
          disabled={busy || !canClipActiveTab}
          title="点击网页中的任意区块精准抓取（按 Esc 取消）"
          onClick={onTogglePicker}
        >
          {pickerActive ? '取消点选' : '点选'}
        </button>
      </div>

      <form className="br-clipper-url-form" onSubmit={handleDirectUrlSubmit}>
        <span className="br-clipper-url-icon" aria-hidden="true">
          <IconLink size={12} />
        </span>
        <input
          type="text"
          className="br-clipper-url-input"
          value={directUrl}
          onChange={(event) => setDirectUrl(event.target.value)}
          placeholder="输入公开文章 URL 直接抓取…"
          aria-label="输入 URL 直接抓取"
        />
        <button
          type="submit"
          className="br-clipper-url-btn"
          disabled={busy || !directUrl.trim()}
        >
          直抓
        </button>
      </form>

      {pickerActive && (
        <div className="br-clipper-banner is-info">
          等待点选：移至左侧网页任意区块高亮后单击即抓（按 Esc 退出）。
        </div>
      )}

      {errorMessage && (
        <div className="br-clipper-banner is-error" role="alert">
          {errorMessage}
        </div>
      )}

      {statusMessage && !errorMessage && (
        <div className="br-clipper-banner is-ok">{statusMessage}</div>
      )}

      <div className="br-clipper-meta">
        <label className="br-clipper-field">
          <span>文档标题</span>
          <input
            type="text"
            value={title}
            onChange={(event) => onTitleChange(event.target.value)}
            placeholder="抓取后自动填入标题…"
          />
        </label>
        <label className="br-clipper-field is-compact">
          <span>分类</span>
          <input
            type="text"
            value={category}
            onChange={(event) => onCategoryChange(event.target.value)}
            placeholder="网页剪藏"
          />
        </label>
      </div>

      <div className="br-clipper-subtabs">
        <button
          type="button"
          className={`br-clipper-subtab${viewTab === 'markdown' ? ' is-active' : ''}`}
          onClick={() => setViewTab('markdown')}
        >
          Markdown
        </button>
        <button
          type="button"
          className={`br-clipper-subtab${viewTab === 'structured' ? ' is-active' : ''}`}
          disabled={!hasStructured}
          onClick={() => setViewTab('structured')}
        >
          结构化提取
          {payload
            ? ` (${payload.tables.length + payload.codeBlocks.length + payload.images.length})`
            : ''}
        </button>
        <button
          type="button"
          className="br-clipper-copy-btn"
          disabled={!markdown.trim()}
          onClick={handleCopyMarkdown}
        >
          {copiedFlag ? '已复制' : '复制'}
        </button>
      </div>

      <div className="br-clipper-body">
        {busy ? (
          <div className="br-clipper-empty">正在解析页面内容…</div>
        ) : viewTab === 'markdown' ? (
          <textarea
            className="br-clipper-textarea"
            value={markdown}
            onChange={(event) => onMarkdownChange(event.target.value)}
            placeholder="在网页点击工具栏「抓取正文 / 选区 / 表格 / 代码 / 点选」，或粘贴公开文章 URL 直抓。图片保留原始外链，打开笔记自动快速解析防盗链。"
            spellCheck={false}
          />
        ) : (
          <div className="br-clipper-structured">
            {payload && payload.tables.length > 0 && (
              <div className="br-struct-group">
                <div className="br-struct-group-head">
                  数据表格 ({payload.tables.length})
                </div>
                {payload.tables.map((tbl) => (
                  <div key={tbl.index} className="br-struct-card">
                    <div className="br-struct-card-title">
                      表格 {tbl.index}
                      {tbl.caption ? ` · ${tbl.caption}` : ''} (
                      {tbl.rows.length} 行 × {Math.max(tbl.headers.length, 1)}{' '}
                      列)
                    </div>
                    <div className="br-struct-actions">
                      <button
                        type="button"
                        className="br-mini-btn"
                        onClick={() => onMarkdownChange(tableToMarkdown(tbl))}
                      >
                        载入 MD
                      </button>
                      <button
                        type="button"
                        className="br-mini-btn"
                        onClick={() => downloadCsvFile(tbl, title)}
                      >
                        导出 CSV
                      </button>
                      <button
                        type="button"
                        className="br-mini-btn is-accent"
                        onClick={() =>
                          onPushToCodeLab(
                            tableToPythonDataFrameCode(tbl, payload.url),
                            'python',
                            `${title || '网页表格'} · 表${tbl.index}`,
                          )
                        }
                      >
                        推入 CodeLab
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {payload && payload.codeBlocks.length > 0 && (
              <div className="br-struct-group">
                <div className="br-struct-group-head">
                  代码块 ({payload.codeBlocks.length})
                </div>
                {payload.codeBlocks.map((block) => (
                  <div key={block.index} className="br-struct-card">
                    <div className="br-struct-card-title">
                      代码 #{block.index}
                      {block.language ? ` · ${block.language}` : ''} (
                      {block.code.split('\n').length} 行)
                    </div>
                    <pre className="br-struct-code-preview">
                      {block.code.slice(0, 260)}
                    </pre>
                    <div className="br-struct-actions">
                      <button
                        type="button"
                        className="br-mini-btn is-accent"
                        onClick={() =>
                          onPushToCodeLab(
                            block.code,
                            block.language || 'python',
                            `${title || '网页代码'} #${block.index}`,
                          )
                        }
                      >
                        推入 CodeLab
                      </button>
                      <button
                        type="button"
                        className="br-mini-btn"
                        onClick={() =>
                          void navigator.clipboard?.writeText(block.code)
                        }
                      >
                        复制代码
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {payload && payload.images.length > 0 && (
              <div className="br-struct-group">
                <div className="br-struct-group-head">
                  外链图片 ({payload.images.length})
                </div>
                <div className="br-struct-image-grid">
                  {payload.images.slice(0, 16).map((img, idx) => (
                    <a
                      key={`${img.src}-${idx}`}
                      className="br-struct-img-card"
                      href={img.src}
                      onClick={(event) => {
                        event.preventDefault();
                        onOpenLinkInNewTab(img.src);
                      }}
                      title={img.alt || img.src}
                    >
                      <img
                        src={img.src}
                        alt={img.alt || '网页图片'}
                        referrerPolicy="no-referrer"
                        loading="lazy"
                      />
                      <span>{img.alt || `图片 ${idx + 1}`}</span>
                    </a>
                  ))}
                </div>
              </div>
            )}

            {payload && payload.links.length > 0 && (
              <div className="br-struct-group">
                <div className="br-struct-group-head">
                  页面链接 ({payload.links.length})
                </div>
                <ul className="br-struct-links">
                  {payload.links.slice(0, 30).map((link, idx) => (
                    <li key={`${link.href}-${idx}`}>
                      <button
                        type="button"
                        className="br-struct-link-btn"
                        onClick={() => onOpenLinkInNewTab(link.href)}
                        title={link.href}
                      >
                        {link.isScholarly && (
                          <span className="br-scholarly-badge">学术</span>
                        )}
                        <span>{link.text}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>

      <footer className="br-clipper-footer">
        <button
          type="button"
          className="br-clipper-primary-btn"
          disabled={!markdown.trim() || saving}
          onClick={() => void handleSaveKnowledgeClick()}
        >
          {saving ? '保存中…' : '存入知识库'}
        </button>
        <div className="br-clipper-secondary-row">
          <button
            type="button"
            className="br-clipper-sec-btn"
            disabled={!markdown.trim() || saving}
            onClick={() => void handleAppendClick()}
            title="追加到当前知识库打开的笔记末尾"
          >
            追加笔记
          </button>
          <button
            type="button"
            className="br-clipper-sec-btn"
            disabled={!markdown.trim()}
            onClick={() => onOpenMindmap(markdown, title.trim() || '网页导图')}
            title="将抓取的 Markdown 结构转为思维导图草稿"
          >
            生成导图
          </button>
          <button
            type="button"
            className="br-clipper-sec-btn"
            disabled={!markdown.trim()}
            onClick={handleSendAgentClick}
            title="打开分屏 Agent 并发送抓取内容进行总结分析"
          >
            发给 Agent
          </button>
        </div>
      </footer>
    </aside>
  );
}
