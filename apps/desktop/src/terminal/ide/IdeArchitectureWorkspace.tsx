import { useCallback, useEffect, useState } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import {
  architectureApi,
  type ArchitectureMeta,
  type ArchitectureNode,
  type IndexProgress,
} from '../../development/architecture/architecture-api';
import { ArchitectureConstellation } from '../../development/architecture/ArchitectureConstellation';
import { ArchitectureInspector } from '../../development/architecture/ArchitectureInspector';

export interface IdeArchitectureWorkspaceProps {
  active: boolean;
  projectRoot: string;
  activeFilePath: string | null;
  onOpenFileAtLine: (relativePath: string, line?: number) => void;
  onFlashNotice?: (msg: string) => void;
  onClose: () => void;
}

const PHASE_LABEL: Record<IndexProgress['phase'], string> = {
  scan: '读取与解析源码',
  resolve: '解析跨文件依赖与调用',
  save: '写入本地索引',
};

function folderName(root: string): string {
  return root.split(/[/\\]/).filter(Boolean).at(-1) ?? root;
}

export function IdeArchitectureWorkspace({
  active,
  projectRoot,
  activeFilePath,
  onOpenFileAtLine,
  onFlashNotice,
  onClose,
}: IdeArchitectureWorkspaceProps) {
  const [meta, setMeta] = useState<ArchitectureMeta | null | undefined>(
    undefined,
  );
  const [job, setJob] = useState<{
    id: string;
    progress: IndexProgress;
  } | null>(null);
  const [selectedNode, setSelectedNode] = useState<ArchitectureNode | null>(
    null,
  );
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadStatus = useCallback(async () => {
    if (!projectRoot || !isTauri()) {
      setMeta(null);
      return;
    }
    try {
      const next = await architectureApi.status(projectRoot);
      setMeta(next);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setMeta(null);
    }
  }, [projectRoot]);

  useEffect(() => {
    setSelectedNode(null);
    void loadStatus();
  }, [loadStatus]);

  const handleBuildIndex = useCallback(async () => {
    if (!projectRoot || job) return;
    const id =
      globalThis.crypto?.randomUUID?.() ??
      `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    setError(null);
    setJob({ id, progress: { phase: 'scan', files: 0 } });
    try {
      const next = await architectureApi.index(projectRoot, id, (progress) => {
        setJob((cur) => (cur?.id === id ? { id, progress } : cur));
      });
      setMeta(next);
      onFlashNotice?.(
        `架构索引完成 · ${next.fileCount.toLocaleString()} 文件 / ${next.symbolCount.toLocaleString()} 符号`,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!msg.includes('取消')) setError(msg);
    } finally {
      setJob((cur) => (cur?.id === id ? null : cur));
    }
  }, [job, onFlashNotice, projectRoot]);

  const handleCancelIndex = useCallback(async () => {
    if (!job) return;
    await architectureApi.cancel(job.id).catch(() => undefined);
  }, [job]);

  const version = meta?.indexedAt ?? 0;

  return (
    <div className="iarch-host">
      <div className="iarch-header">
        <div className="iarch-header-left">
          <strong>架构星系</strong>
          {projectRoot && (
            <span className="iarch-header-meta" title={projectRoot}>
              {folderName(projectRoot)}
              {meta
                ? ` · ${meta.fileCount.toLocaleString()} 文件 · ${meta.symbolCount.toLocaleString()} 符号 · ${meta.importCount.toLocaleString()} 导入 · ${meta.callCount.toLocaleString()} 调用`
                : ' · 未索引'}
            </span>
          )}
        </div>
        <div className="iarch-header-actions">
          {job ? (
            <button
              type="button"
              className="aconst-pill-btn"
              onClick={() => void handleCancelIndex()}
            >
              取消索引
            </button>
          ) : (
            <button
              type="button"
              className="aconst-pill-btn"
              disabled={!projectRoot}
              onClick={() => void handleBuildIndex()}
            >
              {meta ? '更新索引' : '构建索引'}
            </button>
          )}
          <button
            type="button"
            className={`aconst-pill-btn${inspectorOpen ? ' is-primary' : ''}`}
            disabled={!meta}
            onClick={() => setInspectorOpen((v) => !v)}
          >
            节点详情
          </button>
          <button type="button" className="aconst-pill-btn" onClick={onClose}>
            返回代码
          </button>
        </div>
      </div>

      {job && (
        <div className="iarch-progress-bar" role="status">
          <progress />
          <span>
            {PHASE_LABEL[job.progress.phase]} ·{' '}
            {job.progress.files.toLocaleString()} 个文件
          </span>
        </div>
      )}

      {error && (
        <div className="iarch-progress-bar" role="alert">
          <span className="aconst-ai-error">{error}</span>
          <button
            type="button"
            className="aconst-text-btn"
            onClick={() => setError(null)}
          >
            ×
          </button>
        </div>
      )}

      <div className="iarch-body">
        <div className="iarch-main">
          {!projectRoot ? (
            <div className="aconst-stage">
              <div className="aconst-stage-overlay">
                <h3>请先打开本地项目目录</h3>
                <p>
                  打开本地工程后，Rust
                  架构引擎将解析全仓依赖图与循环依赖，在编辑器中实时绘制全景代码星系。
                </p>
              </div>
            </div>
          ) : meta === null ? (
            <div className="aconst-stage">
              <div className="aconst-stage-overlay">
                <h3>为「{folderName(projectRoot)}」构建 Rust 架构星系</h3>
                <p>
                  使用原生 Rust Tree-sitter + Tarjan SCC + Barnes-Hut
                  四叉树力学引擎解析全部文件、符号、跨模块依赖与 Git 热力。
                </p>
                <button
                  type="button"
                  className="aconst-primary-btn"
                  disabled={Boolean(job)}
                  onClick={() => void handleBuildIndex()}
                >
                  {job ? '正在索引…' : '立即构建架构索引'}
                </button>
              </div>
            </div>
          ) : (
            <ArchitectureConstellation
              root={projectRoot}
              active={active}
              version={version}
              embedded
              activeEditorPath={activeFilePath}
              selectedId={selectedNode?.id ?? null}
              onSelectNode={(node) => {
                setSelectedNode(node);
              }}
              onOpenFile={(relPath, line) => {
                onOpenFileAtLine(relPath, line ?? undefined);
              }}
              onAiOpenChange={(open) => {
                if (open) setInspectorOpen(false);
              }}
              onRequestIndex={() => void handleBuildIndex()}
              indexing={Boolean(job)}
            />
          )}
        </div>

        {inspectorOpen && projectRoot && meta && (
          <aside className="iarch-inspector-rail" aria-label="架构节点详情">
            {selectedNode ? (
              <ArchitectureInspector
                key={`${version}:${selectedNode.id}`}
                root={projectRoot}
                node={selectedNode}
                version={version}
                link={null}
                onEnter={(target) => {
                  if (target.path) {
                    onOpenFileAtLine(target.path, target.line ?? undefined);
                  } else {
                    setSelectedNode(target);
                  }
                }}
                onCloseLink={() => undefined}
              />
            ) : (
              <div className="aconst-stage-overlay">
                <p>
                  在星系中单击任意文件或符号节点，即可在此查看导入证据、上游调用方与源码预览。
                </p>
              </div>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}
