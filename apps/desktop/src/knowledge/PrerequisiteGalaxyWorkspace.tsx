import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MapDocument } from '../library/library';
import type { OpenKnowledgeDocuments } from './document-backlinks';
import {
  addFreePrereqNode,
  addPrereqChildNode,
  addPrereqEdge,
  addUpperTheoryForFoundation,
  applyAutoLayoutToGalaxy,
  bindDocToPrereqNode,
  changePrereqNodeKind,
  createPrereqFolder,
  createPrereqGalaxy,
  deletePrereqFolder,
  deletePrereqGalaxy,
  deletePrereqNode,
  duplicatePrereqGalaxy,
  exportPrereqGalaxyVaultJson,
  importPrereqGalaxyVaultJson,
  linkFoundationSupportsNode,
  movePrereqGalaxy,
  movePrereqNodePosition,
  removePrereqEdge,
  renamePrereqFolder,
  renamePrereqGalaxy,
  setActivePrereqGalaxy,
  unbindDocFromPrereqNode,
  updatePrereqNode,
  usePrereqGalaxyVault,
} from './prerequisite-galaxy-store';
import type {
  PrereqEdgeRelation,
  PrereqNodeKind,
} from './prerequisite-galaxy-types';
import { PrereqGalaxyCanvas } from './PrereqGalaxyCanvas';
import { PrereqGalaxySidebar } from './PrereqGalaxySidebar';
import { PrereqNodeDrawer } from './PrereqNodeDrawer';
import { useVaultGraph } from './vault-graph-store';
import './prerequisite-galaxy.css';

export interface PrerequisiteGalaxyWorkspaceProps {
  active: boolean;
  rootPath: string | null;
  documents: readonly MapDocument[];
  openDocuments?: OpenKnowledgeDocuments;
  renderMarkdownPreview: (markdown: string) => { html: string; source: string };
  onOpenDocument: (docPath: string) => void;
  /** When mounted inside a narrow split pane, collapse the inner galaxy sidebar by default for canvas space */
  compactDefault?: boolean;
}

export function PrerequisiteGalaxyWorkspace({
  active,
  rootPath,
  documents,
  openDocuments,
  renderMarkdownPreview,
  onOpenDocument,
  compactDefault = false,
}: PrerequisiteGalaxyWorkspaceProps) {
  const vault = usePrereqGalaxyVault();
  const { sources: vaultSources } = useVaultGraph(active);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(compactDefault);
  const prevCompactRef = useRef(compactDefault);
  useEffect(() => {
    if (prevCompactRef.current !== compactDefault) {
      prevCompactRef.current = compactDefault;
      setSidebarCollapsed(compactDefault);
    }
  }, [compactDefault]);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [focusNodeNonce, setFocusNodeNonce] = useState<{
    nodeId: string;
    nonce: number;
  } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const noticeTimerRef = useRef<number | null>(null);

  const flashNotice = useCallback((msg: string) => {
    setNotice(msg);
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      setNotice(null);
      noticeTimerRef.current = null;
    }, 2800);
  }, []);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

  const activeGalaxy = useMemo(
    () =>
      vault.galaxies.find((g) => g.id === vault.activeGalaxyId) ??
      vault.galaxies[0]!,
    [vault],
  );

  // Reset selectedNodeId when switching galaxies or if selected node was removed
  useEffect(() => {
    if (
      selectedNodeId &&
      !activeGalaxy.nodes.some((n) => n.id === selectedNodeId)
    ) {
      setSelectedNodeId(null);
    }
  }, [activeGalaxy, selectedNodeId]);

  const selectedNode = useMemo(
    () =>
      selectedNodeId
        ? (activeGalaxy.nodes.find((n) => n.id === selectedNodeId) ?? null)
        : null,
    [activeGalaxy.nodes, selectedNodeId],
  );

  const handleExpandChild = useCallback(
    (parentId: string, kind: Exclude<PrereqNodeKind, 'root'>) => {
      const res = addPrereqChildNode(activeGalaxy.id, parentId, kind);
      if (!res.ok) {
        if (res.reason) flashNotice(res.reason);
        return;
      }
      if (res.node) {
        setSelectedNodeId(res.node.id);
        setFocusNodeNonce({ nodeId: res.node.id, nonce: Date.now() });
      }
    },
    [activeGalaxy.id, flashNotice],
  );

  const handleAddFreeNode = useCallback(
    (kind: Exclude<PrereqNodeKind, 'root'>, x: number, y: number) => {
      const node = addFreePrereqNode(activeGalaxy.id, { kind, x, y });
      if (node) {
        setSelectedNodeId(node.id);
        flashNotice(`已在画布新增「${node.title}」`);
      }
    },
    [activeGalaxy.id, flashNotice],
  );

  const handleConnectEdge = useCallback(
    (sourceId: string, targetId: string, relation: PrereqEdgeRelation) => {
      const res = addPrereqEdge(activeGalaxy.id, sourceId, targetId, relation);
      if (!res.ok) {
        if (res.reason) flashNotice(res.reason);
        return;
      }
      flashNotice('已建立前置依赖连线');
    },
    [activeGalaxy.id, flashNotice],
  );

  const handleAddUpperTheory = useCallback(
    (supportNodeId: string) => {
      const res = addUpperTheoryForFoundation(activeGalaxy.id, supportNodeId);
      if (!res.ok) {
        if (res.reason) flashNotice(res.reason);
        return;
      }
      if (res.node) {
        setSelectedNodeId(res.node.id);
        setFocusNodeNonce({ nodeId: res.node.id, nonce: Date.now() });
        flashNotice(`已基于底层支撑新增上层理论「${res.node.title}」`);
      }
    },
    [activeGalaxy.id, flashNotice],
  );

  const handleLinkSupportUpper = useCallback(
    (supportNodeId: string, upperNodeId: string) => {
      const res = linkFoundationSupportsNode(
        activeGalaxy.id,
        supportNodeId,
        upperNodeId,
      );
      if (!res.ok) {
        if (res.reason) flashNotice(res.reason);
        return;
      }
      const upperTitle =
        activeGalaxy.nodes.find((n) => n.id === upperNodeId)?.title ??
        '上层节点';
      flashNotice(`已反向支撑「${upperTitle}」`);
    },
    [activeGalaxy.id, activeGalaxy.nodes, flashNotice],
  );

  const handleChangeNodeKind = useCallback(
    (nodeId: string, nextKind: Exclude<PrereqNodeKind, 'root'>) => {
      const res = changePrereqNodeKind(activeGalaxy.id, nodeId, nextKind);
      if (!res.ok) {
        if (res.reason) flashNotice(res.reason);
        return;
      }
      if (res.clearedPrereqEdges > 0) {
        flashNotice(
          `已切换为底层常识（终结前置），自动解除了 ${res.clearedPrereqEdges} 条下级前置连线`,
        );
      }
    },
    [activeGalaxy.id, flashNotice],
  );

  const handleExportJson = useCallback(() => {
    const json = exportPrereqGalaxyVaultJson();
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard
        .writeText(json)
        .then(() => flashNotice('已复制全部知识星系 JSON 备份到剪贴板'))
        .catch(() => flashNotice('剪贴板写入失败'));
    } else {
      flashNotice('当前环境不支持剪贴板复制');
    }
  }, [flashNotice]);

  const handleImportJson = useCallback(
    (raw: string) => {
      const res = importPrereqGalaxyVaultJson(raw);
      if (res.ok) {
        setSelectedNodeId(null);
        flashNotice(`已成功导入 ${res.count} 个知识前置星系`);
      } else {
        flashNotice(res.reason);
      }
    },
    [flashNotice],
  );

  return (
    <div
      className={`pg-workspace${sidebarCollapsed ? ' is-sidebar-collapsed' : ''}`}
      aria-label="知识前置星系工作区"
    >
      <PrereqGalaxySidebar
        active={active}
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed((v) => !v)}
        folders={vault.folders}
        galaxies={vault.galaxies}
        activeGalaxyId={activeGalaxy.id}
        selectedNodeId={selectedNodeId}
        onSelectGalaxy={(id, nodeId) => {
          setActivePrereqGalaxy(id);
          setSelectedNodeId(nodeId ?? null);
          setFocusNodeNonce(nodeId ? { nodeId, nonce: Date.now() } : null);
        }}
        onCreateGalaxy={({ title, folderId }) => {
          const created = createPrereqGalaxy({ title, folderId });
          setSelectedNodeId(created.rootNodeId);
          flashNotice(`已创建知识前置星系「${created.title}」`);
        }}
        onRenameGalaxy={(id, title) => renamePrereqGalaxy(id, title)}
        onDuplicateGalaxy={(id) => {
          const copy = duplicatePrereqGalaxy(id);
          if (copy) {
            setSelectedNodeId(copy.rootNodeId);
            flashNotice(`已复制星系「${copy.title}」`);
          }
        }}
        onDeleteGalaxy={(id) => {
          if (deletePrereqGalaxy(id)) {
            setSelectedNodeId(null);
            flashNotice('已删除知识星系');
          }
        }}
        onMoveGalaxy={(id, targetFolderId) => {
          if (movePrereqGalaxy(id, targetFolderId)) {
            flashNotice('已移动星系至目标分组');
          }
        }}
        onCreateFolder={(name) => createPrereqFolder(name)}
        onRenameFolder={(id, name) => renamePrereqFolder(id, name)}
        onDeleteFolder={(id) => deletePrereqFolder(id)}
        onExportJson={handleExportJson}
        onImportJson={handleImportJson}
      />

      <div className="pg-stage">
        <PrereqGalaxyCanvas
          galaxy={activeGalaxy}
          selectedNodeId={selectedNodeId}
          focusNodeNonce={focusNodeNonce}
          onSelectNode={setSelectedNodeId}
          onMoveNode={(nodeId, x, y) =>
            movePrereqNodePosition(activeGalaxy.id, nodeId, x, y)
          }
          onExpandChild={handleExpandChild}
          onAddUpperTheory={handleAddUpperTheory}
          onAddFreeNode={handleAddFreeNode}
          onConnectEdge={handleConnectEdge}
          onLinkSupportUpper={handleLinkSupportUpper}
          onRemoveEdge={(edgeId) => {
            if (removePrereqEdge(activeGalaxy.id, edgeId)) {
              flashNotice('已断开连线');
            }
          }}
          onDeleteNode={(nodeId) => {
            if (deletePrereqNode(activeGalaxy.id, nodeId)) {
              setSelectedNodeId((curr) => (curr === nodeId ? null : curr));
              flashNotice('已删除节点');
            }
          }}
          onAutoLayout={() => {
            applyAutoLayoutToGalaxy(activeGalaxy.id);
            flashNotice('已按星系轨道自动整理布局');
          }}
        />

        {selectedNode && (
          <PrereqNodeDrawer
            galaxy={activeGalaxy}
            node={selectedNode}
            rootPath={rootPath}
            documents={documents}
            openDocuments={openDocuments}
            vaultSources={vaultSources}
            renderMarkdownPreview={renderMarkdownPreview}
            onClose={() => setSelectedNodeId(null)}
            onFocusNode={(id) => {
              setSelectedNodeId(id);
              setFocusNodeNonce({ nodeId: id, nonce: Date.now() });
            }}
            onUpdateNode={(nodeId, patch) =>
              updatePrereqNode(activeGalaxy.id, nodeId, patch)
            }
            onChangeNodeKind={handleChangeNodeKind}
            onExpandChild={handleExpandChild}
            onAddUpperTheory={handleAddUpperTheory}
            onLinkSupportUpper={handleLinkSupportUpper}
            onRemoveEdge={(edgeId) => {
              if (removePrereqEdge(activeGalaxy.id, edgeId)) {
                flashNotice('已断开连线');
              }
            }}
            onBindDoc={(nodeId, docPath) => {
              if (bindDocToPrereqNode(activeGalaxy.id, nodeId, docPath)) {
                flashNotice('已绑定知识库文档到此节点');
              }
            }}
            onUnbindDoc={(nodeId, docPath) => {
              if (unbindDocFromPrereqNode(activeGalaxy.id, nodeId, docPath)) {
                flashNotice('已解除文档绑定');
              }
            }}
            onOpenDocument={onOpenDocument}
            onDeleteNode={(nodeId) => {
              if (deletePrereqNode(activeGalaxy.id, nodeId)) {
                setSelectedNodeId(null);
                flashNotice('已删除节点');
              }
            }}
          />
        )}

        {notice && (
          <div className="pg-toast" role="status" aria-live="polite">
            {notice}
          </div>
        )}
      </div>
    </div>
  );
}
