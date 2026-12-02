import React, { useMemo, useState } from 'react';
import { convertFileSrc } from '@tauri-apps/api/core';
import type {
  MineruContentBlock,
  MineruParsedDocument,
  MineruProgressEvent,
  MineruStatus,
} from './mineru-types';
import {
  htmlTableToCsv,
  htmlTableToMarkdown,
  htmlTableToPythonPandas,
  renderInlineMathText,
  renderLatexToHtml,
  sanitizeMineruTableHtml,
} from './paper-mineru-utils';

type MineruPanelTab = 'full' | 'assets' | 'equations' | 'export';

export interface PaperMineruPanelProps {
  paperTitle: string;
  currentPageNumber: number;
  status: MineruStatus | null;
  parsedDoc: MineruParsedDocument | null;
  parsing: boolean;
  progress: MineruProgressEvent | null;
  parseError: string;
  activeBlockId: number | null;
  importingKnowledge: boolean;
  exportingEpub: boolean;
  exportingFiles: boolean;
  actionNotice: string;
  onStartParse: (force: boolean) => void;
  onCancelParse: () => void;
  onClearCache: () => void;
  onOpenSettings: () => void;
  onFocusBlock: (block: MineruContentBlock) => void;
  onImportToKnowledge: () => void;
  onExportEpubToShelf: () => void;
  onSaveEpubAs: () => void;
  onExportLocalFiles: () => void;
  onGenerateMindmap?: () => void;
  onPushTableToCodeLab?: (code: string, title: string) => void;
}

export const PaperMineruPanel: React.FC<PaperMineruPanelProps> = ({
  paperTitle,
  currentPageNumber,
  status,
  parsedDoc,
  parsing,
  progress,
  parseError,
  activeBlockId,
  importingKnowledge,
  exportingEpub,
  exportingFiles,
  actionNotice,
  onStartParse,
  onCancelParse,
  onClearCache,
  onOpenSettings,
  onFocusBlock,
  onImportToKnowledge,
  onExportEpubToShelf,
  onSaveEpubAs,
  onExportLocalFiles,
  onGenerateMindmap,
  onPushTableToCodeLab,
}) => {
  const [tab, setTab] = useState<MineruPanelTab>('full');
  const [onlyCurrentPage, setOnlyCurrentPage] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [assetKind, setAssetKind] = useState<'all' | 'image' | 'table'>('all');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<{
    src: string;
    caption: string;
  } | null>(null);

  const visibleBlocks = useMemo(() => {
    if (!parsedDoc) return [];
    const q = searchQuery.trim().toLowerCase();
    return parsedDoc.blocks.filter((block) => {
      if (block.type === 'discarded') return false;
      if (onlyCurrentPage && block.pageNumber !== currentPageNumber) {
        return false;
      }
      if (!q) return true;
      return (
        (block.text?.toLowerCase().includes(q) ?? false) ||
        (block.caption?.toLowerCase().includes(q) ?? false) ||
        (block.latex?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [parsedDoc, onlyCurrentPage, currentPageNumber, searchQuery]);

  const assetBlocks = useMemo(() => {
    if (!parsedDoc) return [];
    const q = searchQuery.trim().toLowerCase();
    return parsedDoc.blocks.filter((block) => {
      if (block.type !== 'image' && block.type !== 'table') return false;
      if (assetKind !== 'all' && block.type !== assetKind) return false;
      if (!q) return true;
      return (
        (block.caption?.toLowerCase().includes(q) ?? false) ||
        (block.footnote?.toLowerCase().includes(q) ?? false) ||
        (block.html?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [parsedDoc, assetKind, searchQuery]);

  const equationBlocks = useMemo(() => {
    if (!parsedDoc) return [];
    const q = searchQuery.trim().toLowerCase();
    return parsedDoc.blocks.filter((block) => {
      if (block.type !== 'equation' || !block.latex) return false;
      if (!q) return true;
      return block.latex.toLowerCase().includes(q);
    });
  }, [parsedDoc, searchQuery]);

  const copyText = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(key);
      window.setTimeout(() => setCopiedId(null), 1500);
    } catch {
      // Ignore clipboard failure.
    }
  };

  const renderBlockCard = (block: MineruContentBlock) => {
    const isActive = activeBlockId === block.id;
    const isCurrentPage = block.pageNumber === currentPageNumber;

    if (block.type === 'title') {
      const level = Math.min(4, Math.max(1, block.textLevel ?? 2));
      return (
        <div
          key={block.id}
          className={`mineru-block is-title is-level-${level}${isActive ? ' is-active' : ''}${isCurrentPage ? ' is-current-page' : ''}`}
          onClick={() => onFocusBlock(block)}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onFocusBlock(block);
            }
          }}
        >
          <span className="mineru-page-tag">P.{block.pageNumber}</span>
          <span
            className="mineru-title-text"
            dangerouslySetInnerHTML={{
              __html: renderInlineMathText(block.text ?? ''),
            }}
          />
        </div>
      );
    }

    if (block.type === 'equation' && block.latex) {
      return (
        <div
          key={block.id}
          className={`mineru-block is-equation${isActive ? ' is-active' : ''}`}
          onClick={() => onFocusBlock(block)}
        >
          <div className="mineru-block-meta">
            <span className="mineru-page-tag">公式 · P.{block.pageNumber}</span>
            <button
              type="button"
              className="mineru-mini-btn"
              onClick={(event) => {
                event.stopPropagation();
                void copyText(`eq-${block.id}`, block.latex ?? '');
              }}
            >
              {copiedId === `eq-${block.id}` ? '已复制' : '复制 LaTeX'}
            </button>
          </div>
          <div
            className="mineru-katex-display"
            dangerouslySetInnerHTML={{
              __html: renderLatexToHtml(block.latex, true),
            }}
          />
        </div>
      );
    }

    if (block.type === 'image') {
      const src = block.imageAbsPath ? convertFileSrc(block.imageAbsPath) : '';
      return (
        <figure
          key={block.id}
          className={`mineru-block is-image${isActive ? ' is-active' : ''}`}
          onClick={() => onFocusBlock(block)}
        >
          <div className="mineru-block-meta">
            <span className="mineru-page-tag">图表 · P.{block.pageNumber}</span>
            {src && (
              <button
                type="button"
                className="mineru-mini-btn"
                onClick={(event) => {
                  event.stopPropagation();
                  setLightbox({
                    src,
                    caption: block.caption || `第 ${block.pageNumber} 页插图`,
                  });
                }}
              >
                放大查看
              </button>
            )}
          </div>
          {src ? (
            <img
              src={src}
              alt={block.caption || '论文插图'}
              className="mineru-figure-img"
              loading="lazy"
            />
          ) : (
            <div className="mineru-figure-missing">图片资源未找到</div>
          )}
          {block.caption && (
            <figcaption className="mineru-figure-caption">
              {block.caption}
            </figcaption>
          )}
        </figure>
      );
    }

    if (block.type === 'table') {
      const tableHtml = block.html ? sanitizeMineruTableHtml(block.html) : '';
      const imgSrc =
        !tableHtml && block.imageAbsPath
          ? convertFileSrc(block.imageAbsPath)
          : '';
      return (
        <div
          key={block.id}
          className={`mineru-block is-table${isActive ? ' is-active' : ''}`}
          onClick={() => onFocusBlock(block)}
        >
          <div className="mineru-block-meta">
            <span className="mineru-page-tag">表格 · P.{block.pageNumber}</span>
            {block.html && (
              <div className="mineru-table-actions">
                <button
                  type="button"
                  className="mineru-mini-btn"
                  onClick={(event) => {
                    event.stopPropagation();
                    void copyText(
                      `md-${block.id}`,
                      htmlTableToMarkdown(block.html ?? ''),
                    );
                  }}
                >
                  {copiedId === `md-${block.id}` ? '已复制' : 'MD'}
                </button>
                <button
                  type="button"
                  className="mineru-mini-btn"
                  onClick={(event) => {
                    event.stopPropagation();
                    void copyText(
                      `csv-${block.id}`,
                      htmlTableToCsv(block.html ?? ''),
                    );
                  }}
                >
                  {copiedId === `csv-${block.id}` ? '已复制' : 'CSV'}
                </button>
                {onPushTableToCodeLab && (
                  <button
                    type="button"
                    className="mineru-mini-btn"
                    title="生成 Pandas DataFrame 代码并发送到代码实验室"
                    onClick={(event) => {
                      event.stopPropagation();
                      onPushTableToCodeLab(
                        htmlTableToPythonPandas(
                          block.html ?? '',
                          block.caption,
                        ),
                        block.caption ||
                          `${paperTitle} · 表 P.${block.pageNumber}`,
                      );
                    }}
                  >
                    Python
                  </button>
                )}
              </div>
            )}
          </div>
          {block.caption && (
            <div className="mineru-table-caption">{block.caption}</div>
          )}
          {tableHtml ? (
            <div
              className="mineru-table-scroll"
              dangerouslySetInnerHTML={{ __html: tableHtml }}
            />
          ) : imgSrc ? (
            <img
              src={imgSrc}
              alt={block.caption || '论文表格'}
              className="mineru-figure-img"
              loading="lazy"
            />
          ) : null}
          {block.footnote && (
            <div className="mineru-table-footnote">{block.footnote}</div>
          )}
        </div>
      );
    }

    if (block.type === 'code') {
      return (
        <div
          key={block.id}
          className={`mineru-block is-code${isActive ? ' is-active' : ''}`}
          onClick={() => onFocusBlock(block)}
        >
          <div className="mineru-block-meta">
            <span className="mineru-page-tag">代码 · P.{block.pageNumber}</span>
          </div>
          <pre className="mineru-code-pre">{block.text}</pre>
        </div>
      );
    }

    return (
      <div
        key={block.id}
        className={`mineru-block is-text${isActive ? ' is-active' : ''}${isCurrentPage ? ' is-current-page' : ''}`}
        onClick={() => onFocusBlock(block)}
      >
        <span className="mineru-page-tag">P.{block.pageNumber}</span>
        <div
          className="mineru-para-text"
          dangerouslySetInnerHTML={{
            __html: renderInlineMathText(block.text ?? ''),
          }}
        />
      </div>
    );
  };

  return (
    <div className="mineru-panel">
      {/* 顶部控制栏 */}
      <div className="mineru-panel-head">
        <div className="mineru-panel-status">
          <span
            className={`mineru-status-dot${parsedDoc ? ' is-ready' : status?.ready ? ' is-idle' : ''}`}
          />
          <span className="mineru-panel-title">
            {parsedDoc
              ? `MinerU · ${parsedDoc.backend} (${parsedDoc.device.toUpperCase()})`
              : status?.gpu
                ? `本地 MinerU · ${status.gpu.name}`
                : '本地 MinerU 解析引擎'}
          </span>
        </div>
        <div className="mineru-panel-head-actions">
          {parsing ? (
            <button
              type="button"
              className="mineru-btn-danger"
              onClick={onCancelParse}
            >
              取消
            </button>
          ) : (
            <button
              type="button"
              className="mineru-btn-primary"
              onClick={() => onStartParse(Boolean(parsedDoc))}
              title={
                parsedDoc
                  ? '使用当前本地配置重新解析此论文'
                  : '启动本地 MinerU 解析整篇 PDF'
              }
            >
              {parsedDoc ? '重解' : '开始解析'}
            </button>
          )}
          <button
            type="button"
            className="mineru-btn-ghost"
            onClick={onOpenSettings}
            title="配置本地 GPU / WSL2 / 虚拟环境"
          >
            引擎配置
          </button>
        </div>
      </div>

      {/* 实时解析进度条 */}
      {parsing && (
        <div className="mineru-live-progress" role="status">
          <div className="mineru-progress-row">
            <span>{progress?.message ?? '正在初始化本地 MinerU 引擎…'}</span>
            <em>{progress?.percent ?? 5}%</em>
          </div>
          <div className="mineru-progress-bar">
            <div
              className="mineru-progress-fill"
              style={{ width: `${progress?.percent ?? 8}%` }}
            />
          </div>
          {progress?.logLine && (
            <div className="mineru-log-line" title={progress.logLine}>
              {progress.logLine}
            </div>
          )}
        </div>
      )}

      {parseError && (
        <div className="mineru-inline-error" role="alert">
          <div>{parseError}</div>
          {!status?.ready && (
            <button
              type="button"
              className="mineru-mini-btn"
              onClick={onOpenSettings}
            >
              前往配置 / 一键安装本地环境
            </button>
          )}
        </div>
      )}

      {actionNotice && (
        <div className="mineru-action-notice" role="status">
          {actionNotice}
        </div>
      )}

      {/* 未解析时的引导卡片 */}
      {!parsedDoc && !parsing && (
        <div className="mineru-empty-card">
          <h4>本地高精度学术 PDF 结构化解析</h4>
          <p>
            完全在本机运行开源 MinerU（不上传外部云端
            API），自动还原多栏阅读顺序、LaTeX 数学公式、跨行列 HTML
            表格、独立插图与扫描件 OCR。
          </p>
          <div className="mineru-env-summary">
            <span>
              硬件：
              {status?.gpu
                ? `${status.gpu.name} (${(status.gpu.vramMb / 1024).toFixed(1)} GB VRAM)`
                : '本机 CPU'}
            </span>
            <span>
              引擎：
              {status?.ready
                ? status.message
                : '尚未安装本地 MinerU CLI（点击下方一键创建隔离虚拟环境）'}
            </span>
          </div>
          <div className="mineru-empty-actions">
            {status?.ready ? (
              <button
                type="button"
                className="mineru-btn-primary"
                onClick={() => onStartParse(false)}
              >
                立即本地解析此论文
              </button>
            ) : (
              <button
                type="button"
                className="mineru-btn-primary"
                onClick={onOpenSettings}
              >
                一键安装 / 配置本地 MinerU
              </button>
            )}
          </div>
        </div>
      )}

      {/* 解析完成后的 4 视图工作台 */}
      {parsedDoc && (
        <>
          <div
            className="mineru-subtabs"
            role="tablist"
            aria-label="MinerU 解析视图"
          >
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'full'}
              className={tab === 'full' ? 'is-active' : ''}
              onClick={() => setTab('full')}
            >
              全文 {parsedDoc.stats.titleCount + parsedDoc.stats.paragraphCount}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'assets'}
              className={tab === 'assets' ? 'is-active' : ''}
              onClick={() => setTab('assets')}
            >
              图表 {parsedDoc.stats.imageCount + parsedDoc.stats.tableCount}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'equations'}
              className={tab === 'equations' ? 'is-active' : ''}
              onClick={() => setTab('equations')}
            >
              公式 {parsedDoc.stats.equationCount}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'export'}
              className={tab === 'export' ? 'is-active' : ''}
              onClick={() => setTab('export')}
            >
              导出与联动
            </button>
          </div>

          {tab !== 'export' && (
            <div className="mineru-filter-bar">
              <input
                type="search"
                className="mineru-search-input"
                placeholder={
                  tab === 'equations'
                    ? '筛选 LaTeX 公式…'
                    : tab === 'assets'
                      ? '筛选图注 / 表注…'
                      : '检索解析全文…'
                }
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
              />
              {tab === 'full' && (
                <button
                  type="button"
                  className={`mineru-filter-chip${onlyCurrentPage ? ' is-active' : ''}`}
                  onClick={() => setOnlyCurrentPage((prev) => !prev)}
                  title="仅展示当前 PDF 页的解析内容"
                >
                  仅 P.{currentPageNumber}
                </button>
              )}
              {tab === 'assets' && (
                <div className="mineru-asset-chips">
                  {(['all', 'image', 'table'] as const).map((kind) => (
                    <button
                      key={kind}
                      type="button"
                      className={`mineru-filter-chip${assetKind === kind ? ' is-active' : ''}`}
                      onClick={() => setAssetKind(kind)}
                    >
                      {kind === 'all'
                        ? '全部'
                        : kind === 'image'
                          ? `图 ${parsedDoc.stats.imageCount}`
                          : `表 ${parsedDoc.stats.tableCount}`}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="mineru-scroll-body">
            {tab === 'full' &&
              (visibleBlocks.length > 0 ? (
                <div className="mineru-block-list">
                  {visibleBlocks.map(renderBlockCard)}
                </div>
              ) : (
                <div className="mineru-empty-hint">
                  {onlyCurrentPage
                    ? `第 ${currentPageNumber} 页暂无匹配内容块。`
                    : '未检索到匹配内容。'}
                </div>
              ))}

            {tab === 'assets' &&
              (assetBlocks.length > 0 ? (
                <div className="mineru-block-list">
                  {assetBlocks.map(renderBlockCard)}
                </div>
              ) : (
                <div className="mineru-empty-hint">
                  此论文未提取到匹配的图片或表格资产。
                </div>
              ))}

            {tab === 'equations' &&
              (equationBlocks.length > 0 ? (
                <div className="mineru-block-list">
                  {equationBlocks.map(renderBlockCard)}
                </div>
              ) : (
                <div className="mineru-empty-hint">
                  此论文未识别到独立行间公式。
                </div>
              ))}

            {tab === 'export' && (
              <div className="mineru-export-grid">
                <div className="mineru-export-card">
                  <strong>导入知识库 Markdown 精读笔记</strong>
                  <p>
                    自动附带论文 Frontmatter 元数据，并将全部{' '}
                    {parsedDoc.stats.imageCount} 张独立插图托管为{' '}
                    <code>seamind-media</code> 资产（零断链、完整 KaTeX
                    公式与表格）。
                  </p>
                  <button
                    type="button"
                    className="mineru-btn-primary"
                    disabled={importingKnowledge}
                    onClick={onImportToKnowledge}
                  >
                    {importingKnowledge
                      ? '正在导入图片与文档…'
                      : '一键导入知识库'}
                  </button>
                </div>

                <div className="mineru-export-card">
                  <strong>生成 EPUB 3.0 流式电子书</strong>
                  <p>
                    本地纯 Rust 按论文真实章节树打包为标准
                    EPUB（内嵌图片与表格），直接进入电子书架支持流式排版、划词与出题。
                  </p>
                  <div className="mineru-export-btn-row">
                    <button
                      type="button"
                      className="mineru-btn-primary"
                      disabled={exportingEpub}
                      onClick={onExportEpubToShelf}
                    >
                      {exportingEpub ? '正在打包 EPUB…' : '生成并导入书架'}
                    </button>
                    <button
                      type="button"
                      className="mineru-btn-ghost"
                      disabled={exportingEpub}
                      onClick={onSaveEpubAs}
                    >
                      另存为 .epub
                    </button>
                  </div>
                </div>

                {onGenerateMindmap && (
                  <div className="mineru-export-card">
                    <strong>生成正文级论文思维导图</strong>
                    <p>
                      基于 MinerU
                      提取的真实章节结构、关键论述、图表与核心公式生成可交互
                      Markmap 导图。
                    </p>
                    <button
                      type="button"
                      className="mineru-btn-ghost"
                      onClick={onGenerateMindmap}
                    >
                      打开正文思维导图
                    </button>
                  </div>
                )}

                <div className="mineru-export-card">
                  <strong>导出独立 Markdown + 图片文件夹</strong>
                  <p>
                    导出 <code>paper.md</code>、<code>images/</code> 与归一化{' '}
                    <code>content_list.normalized.json</code>{' '}
                    到任意本地目录，或复制全文 Markdown。
                  </p>
                  <div className="mineru-export-btn-row">
                    <button
                      type="button"
                      className="mineru-btn-ghost"
                      disabled={exportingFiles}
                      onClick={onExportLocalFiles}
                    >
                      {exportingFiles ? '导出中…' : '导出文件夹'}
                    </button>
                    <button
                      type="button"
                      className="mineru-btn-ghost"
                      onClick={() =>
                        void copyText('full-md', parsedDoc.markdown)
                      }
                    >
                      {copiedId === 'full-md' ? '已复制全文' : '复制全文 MD'}
                    </button>
                  </div>
                </div>

                <div className="mineru-export-footer">
                  <span>
                    解析时间：{new Date(parsedDoc.parsedAt).toLocaleString()} ·
                    共 {parsedDoc.pageCount} 页
                  </span>
                  <button
                    type="button"
                    className="mineru-mini-btn"
                    onClick={onClearCache}
                  >
                    清除本地缓存
                  </button>
                </div>
              </div>
            )}
          </div>
        </>
      )}

      {lightbox && (
        <div
          className="mineru-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label="论文图表放大预览"
          onClick={() => setLightbox(null)}
        >
          <div
            className="mineru-lightbox-card"
            onClick={(event) => event.stopPropagation()}
          >
            <img src={lightbox.src} alt={lightbox.caption} />
            <div className="mineru-lightbox-foot">
              <span>{lightbox.caption}</span>
              <button
                type="button"
                className="mineru-btn-ghost"
                onClick={() => setLightbox(null)}
              >
                关闭
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
