import { useEffect, useMemo, useState } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { open as openFileDialog } from '@tauri-apps/plugin-dialog';
import { CodeLanguageIcon } from '../development/DevelopmentFileIcon';
import type { LibrarySnapshot, MapDocument } from '../library/library';
import { ideApi } from '../terminal/ide/ide-api';
import {
  IdeCloseGlyph,
  IdeFileIcon,
  IdeFolderIcon,
} from '../terminal/ide/IdeFileIcons';
import {
  detectIdeLanguage,
  loadRecentIdeProjects,
  projectFolderName,
} from '../terminal/ide/ide-model';
import {
  loadCodeLabCollection,
  type CodeLabSavedFile,
} from '../terminal/terminal-codelab-model';
import {
  buildPublishFolderTree,
  detectCustomFileLanguage,
  flattenPublishFolderTree,
  formatPublishFolderOptionLabel,
  isRootConventionFilename,
  joinLocalFsPath,
  makePublishItemId,
  normalizePublishFolderPath,
  PUBLISH_CUSTOM_FILE_TEMPLATES,
  sanitizeCustomRepoPath,
  slugifyPublishName,
  type PublishCustomFileTemplate,
} from './publish-model';
import type { PublishManifestItem, PublishSourceKind } from './publish-types';

export interface PublishPickerModalProps {
  open: boolean;
  initialTab?: PublishSourceKind;
  folders: readonly string[];
  defaultFolder: string;
  defaultProjectRoot?: string;
  projectName?: string;
  projectDescription?: string;
  authorName?: string;
  existingItems: readonly PublishManifestItem[];
  librarySnapshot: LibrarySnapshot | null;
  onClose: () => void;
  onAddItems: (items: PublishManifestItem[]) => void;
}

export function PublishPickerModal({
  open,
  initialTab = 'knowledge',
  folders,
  defaultFolder,
  defaultProjectRoot,
  projectName = '',
  projectDescription = '',
  authorName = '',
  existingItems,
  librarySnapshot,
  onClose,
  onAddItems,
}: PublishPickerModalProps) {
  const [sourceTab, setSourceTab] = useState<PublishSourceKind>(initialTab);
  const [targetFolder, setTargetFolder] = useState(
    defaultFolder || folders[0] || '知识笔记',
  );
  const [query, setQuery] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());

  // Custom standalone file draft state (README.md, CHANGELOG.md, LICENSE, custom docs/scripts)
  const [customTplId, setCustomTplId] =
    useState<PublishCustomFileTemplate['id']>('readme');
  const [customFilename, setCustomFilename] = useState('README.md');
  const [customToRepoRoot, setCustomToRepoRoot] = useState(true);
  const [customRootTouched, setCustomRootTouched] = useState(false);
  const [customContent, setCustomContent] = useState('');
  const [customError, setCustomError] = useState('');

  // Jupyter notebooks snapshot
  const [notebooks, setNotebooks] = useState<CodeLabSavedFile[]>([]);

  // IDE projects & files
  const [recentProjects, setRecentProjects] = useState<string[]>([]);
  const [selectedProject, setSelectedProject] = useState('');
  const [projectFiles, setProjectFiles] = useState<string[]>([]);
  const [projectLoading, setProjectLoading] = useState(false);

  const applyCustomTemplate = (tpl: PublishCustomFileTemplate) => {
    setCustomTplId(tpl.id);
    setCustomFilename(tpl.defaultFilename);
    setCustomToRepoRoot(tpl.defaultToRepoRoot);
    setCustomRootTouched(false);
    setCustomContent(
      tpl.buildContent({
        projectName,
        projectDescription,
        authorName,
      }),
    );
    setCustomError('');
  };

  useEffect(() => {
    if (!open) return;
    setSourceTab(initialTab);
    setTargetFolder(defaultFolder || folders[0] || '知识笔记');
    setQuery('');
    setSelectedIds(new Set());
    const hasRootReadme = existingItems.some(
      (it) =>
        it.sourceKind === 'custom' &&
        it.customTargetPath?.trim().toLowerCase() === 'readme.md',
    );
    const defaultTpl =
      PUBLISH_CUSTOM_FILE_TEMPLATES.find(
        (t) => t.id === (hasRootReadme ? 'markdown' : 'readme'),
      ) ?? PUBLISH_CUSTOM_FILE_TEMPLATES[0];
    setCustomTplId(defaultTpl.id);
    setCustomFilename(defaultTpl.defaultFilename);
    setCustomToRepoRoot(defaultTpl.defaultToRepoRoot);
    setCustomRootTouched(false);
    setCustomContent(
      defaultTpl.buildContent({
        projectName,
        projectDescription,
        authorName,
      }),
    );
    setCustomError('');
    setNotebooks(loadCodeLabCollection());
    const projects = loadRecentIdeProjects();
    const mergedProjects =
      defaultProjectRoot && !projects.includes(defaultProjectRoot)
        ? [defaultProjectRoot, ...projects]
        : projects;
    setRecentProjects(mergedProjects);
    setSelectedProject(
      (prev) => defaultProjectRoot || prev || mergedProjects[0] || '',
    );
  }, [
    open,
    initialTab,
    defaultFolder,
    defaultProjectRoot,
    folders,
    existingItems,
    projectName,
    projectDescription,
    authorName,
  ]);

  useEffect(() => {
    if (!open || sourceTab !== 'code' || !selectedProject || !isTauri()) return;
    let cancelled = false;
    setProjectLoading(true);
    void ideApi
      .listAllFiles(selectedProject, 2500)
      .then((res) => {
        if (!cancelled) setProjectFiles(res.files);
      })
      .catch(() => {
        if (!cancelled) setProjectFiles([]);
      })
      .finally(() => {
        if (!cancelled) setProjectLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, sourceTab, selectedProject]);

  const folderOptions = useMemo(() => {
    const tree = buildPublishFolderTree(folders, new Map());
    return flattenPublishFolderTree(tree);
  }, [folders]);

  const existingKeys = useMemo(() => {
    const set = new Set<string>();
    for (const item of existingItems) {
      if (item.sourceKind === 'jupyter' && item.notebookId) {
        set.add(`jupyter::${item.notebookId}`);
      } else if (item.sourcePath) {
        set.add(`${item.sourceKind}::${item.sourcePath.toLowerCase()}`);
      }
    }
    return set;
  }, [existingItems]);

  const q = query.trim().toLowerCase();

  // Grouped knowledge notes
  const knowledgeGroups = useMemo(() => {
    const docs = librarySnapshot?.documents ?? [];
    const byCat = new Map<string, MapDocument[]>();
    for (const doc of docs) {
      if (q) {
        const hay =
          `${doc.title} ${doc.category} ${doc.relativePath} ${doc.tags.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }
      const cat = doc.category?.trim() || '未分类';
      const arr = byCat.get(cat) ?? [];
      arr.push(doc);
      byCat.set(cat, arr);
    }
    return Array.from(byCat.entries()).sort(([a], [b]) => a.localeCompare(b));
  }, [librarySnapshot, q]);

  // Grouped Jupyter notebooks
  const jupyterGroups = useMemo(() => {
    const byFolder = new Map<string, CodeLabSavedFile[]>();
    for (const nb of notebooks) {
      if (q) {
        const hay = `${nb.title} ${nb.folder} ${nb.language}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }
      const folder = nb.folder?.trim() || '未分组';
      const arr = byFolder.get(folder) ?? [];
      arr.push(nb);
      byFolder.set(folder, arr);
    }
    return Array.from(byFolder.entries()).sort(([a], [b]) =>
      a.localeCompare(b),
    );
  }, [notebooks, q]);

  // Filtered IDE project files
  const filteredCodeFiles = useMemo(() => {
    const list = q
      ? projectFiles.filter((p) => p.toLowerCase().includes(q))
      : projectFiles;
    return list.slice(0, 300);
  }, [projectFiles, q]);

  if (!open) return null;

  const toggleKey = (key: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const selectAllKeys = (keys: string[]) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      const allSelected = keys.every((k) => next.has(k));
      for (const k of keys) {
        if (allSelected) next.delete(k);
        else next.add(k);
      }
      return next;
    });
  };

  const handleBrowseCodeFolder = async () => {
    if (!isTauri()) return;
    const picked = await openFileDialog({
      directory: true,
      multiple: false,
      title: '选择要挑选代码的本地项目文件夹',
    });
    if (typeof picked === 'string' && picked.trim()) {
      const clean = picked.trim();
      setSelectedProject(clean);
      setRecentProjects((prev) =>
        prev.includes(clean) ? prev : [clean, ...prev],
      );
    }
  };

  const handlePickStandaloneCodeFiles = async () => {
    if (!isTauri()) return;
    const picked = await openFileDialog({
      directory: false,
      multiple: true,
      title: '直接选择本地代码文件加入同步',
    });
    const list = Array.isArray(picked)
      ? picked
      : typeof picked === 'string'
        ? [picked]
        : [];
    if (list.length === 0) return;
    const now = Date.now();
    const newItems: PublishManifestItem[] = [];
    for (const fullPath of list) {
      if (existingKeys.has(`code::${fullPath.toLowerCase()}`)) continue;
      const name = fullPath.split(/[\\/]/).pop() ?? fullPath;
      newItems.push({
        id: makePublishItemId('code', fullPath),
        sourceKind: 'code',
        folder: targetFolder,
        title: name,
        slug: slugifyPublishName(name),
        sourcePath: fullPath,
        language: detectIdeLanguage(name),
        addedAt: now,
      });
    }
    if (newItems.length > 0) {
      onAddItems(newItems);
      onClose();
    }
  };

  const handleConfirmAdd = () => {
    const now = Date.now();
    const rootPath = librarySnapshot?.rootPath ?? '';
    const toAdd: PublishManifestItem[] = [];

    for (const doc of librarySnapshot?.documents ?? []) {
      const key = `k:${doc.id}`;
      if (!selectedIds.has(key)) continue;
      const fullPath = rootPath
        ? joinLocalFsPath(rootPath, doc.relativePath)
        : doc.relativePath;
      if (existingKeys.has(`knowledge::${fullPath.toLowerCase()}`)) continue;
      toAdd.push({
        id: makePublishItemId('knowledge', fullPath),
        sourceKind: 'knowledge',
        folder: targetFolder,
        title: doc.title || doc.relativePath.split('/').pop() || '未命名文档',
        slug: slugifyPublishName(doc.title || doc.relativePath),
        sourcePath: fullPath,
        sourceRoot: rootPath || undefined,
        addedAt: now,
      });
    }

    for (const nb of notebooks) {
      const key = `j:${nb.id}`;
      if (!selectedIds.has(key)) continue;
      if (existingKeys.has(`jupyter::${nb.id}`)) continue;
      toAdd.push({
        id: makePublishItemId('jupyter', nb.id),
        sourceKind: 'jupyter',
        folder: targetFolder,
        title: nb.title || 'Jupyter 实验本',
        slug: slugifyPublishName(nb.title || nb.id),
        notebookId: nb.id,
        language: nb.language,
        addedAt: now,
      });
    }

    if (selectedProject) {
      for (const relPath of projectFiles) {
        const key = `c:${selectedProject}::${relPath}`;
        if (!selectedIds.has(key)) continue;
        const fullPath = joinLocalFsPath(selectedProject, relPath);
        if (existingKeys.has(`code::${fullPath.toLowerCase()}`)) continue;
        const fileName = relPath.split('/').pop() ?? relPath;
        toAdd.push({
          id: makePublishItemId('code', fullPath),
          sourceKind: 'code',
          folder: targetFolder,
          title: fileName,
          slug: slugifyPublishName(relPath.replace(/\//g, '-')),
          sourcePath: fullPath,
          sourceRoot: selectedProject,
          language: detectIdeLanguage(relPath),
          addedAt: now,
        });
      }
    }

    if (toAdd.length > 0) {
      onAddItems(toAdd);
    }
    onClose();
  };

  const handleConfirmCreateCustom = () => {
    const cleanName = customFilename.trim();
    if (!cleanName) {
      setCustomError(
        '请输入文件名，例如 README.md、学习路线.md 或 requirements.txt',
      );
      return;
    }
    const sanitizedPath = sanitizeCustomRepoPath(cleanName);
    if (!sanitizedPath) {
      setCustomError('文件名包含非法路径片段，请重新输入。');
      return;
    }
    const baseTitle = sanitizedPath.split('/').pop() || cleanName;
    const targetRepoPath = customToRepoRoot ? sanitizedPath : undefined;
    if (
      targetRepoPath &&
      existingItems.some(
        (it) =>
          it.sourceKind === 'custom' &&
          it.customTargetPath?.trim().toLowerCase() ===
            targetRepoPath.toLowerCase(),
      )
    ) {
      setCustomError(
        `同步清单中已存在目标路径「${targetRepoPath}」，请更换文件名或直接编辑现有文件。`,
      );
      return;
    }
    const now = Date.now();
    const uniqueKey = `${targetRepoPath ?? `${targetFolder}/${baseTitle}`}::${now}-${Math.random().toString(36).slice(2, 6)}`;
    const newItem: PublishManifestItem = {
      id: makePublishItemId('custom', uniqueKey),
      sourceKind: 'custom',
      folder: targetFolder,
      title: baseTitle,
      slug: slugifyPublishName(baseTitle),
      language: detectCustomFileLanguage(baseTitle),
      inlineContent: customContent,
      customTargetPath: targetRepoPath,
      addedAt: now,
    };
    onAddItems([newItem]);
    onClose();
  };

  const customResolvedPreviewPath = customToRepoRoot
    ? sanitizeCustomRepoPath(customFilename) || 'README.md'
    : `docs/${targetFolder}/${slugifyPublishName(customFilename || 'untitled')}.md`;

  return (
    <div className="pub-modal-backdrop" onMouseDown={onClose}>
      <div
        className="pub-picker-modal"
        role="dialog"
        aria-label="添加同步文件"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="pub-picker-head">
          <div className="pub-picker-head-title">
            <strong>添加同步文件</strong>
            <span>
              选择文档知识库、Jupyter 实验本、编辑器代码，或直接新建独立 README
              / 文档 / 配置文件
            </span>
          </div>
          <button
            type="button"
            className="pub-icon-btn"
            onClick={onClose}
            aria-label="关闭添加弹窗"
          >
            <IdeCloseGlyph size={12} />
          </button>
        </div>

        <div className="pub-picker-controls">
          <div className="pub-picker-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={sourceTab === 'knowledge'}
              className={`pub-picker-tab${sourceTab === 'knowledge' ? ' is-active' : ''}`}
              onClick={() => setSourceTab('knowledge')}
            >
              文档知识库
              <em>{librarySnapshot?.documents.length ?? 0}</em>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={sourceTab === 'jupyter'}
              className={`pub-picker-tab${sourceTab === 'jupyter' ? ' is-active' : ''}`}
              onClick={() => setSourceTab('jupyter')}
            >
              Jupyter 实验本
              <em>{notebooks.length}</em>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={sourceTab === 'code'}
              className={`pub-picker-tab${sourceTab === 'code' ? ' is-active' : ''}`}
              onClick={() => setSourceTab('code')}
            >
              编辑器代码
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={sourceTab === 'custom'}
              className={`pub-picker-tab${sourceTab === 'custom' ? ' is-active' : ''}`}
              onClick={() => setSourceTab('custom')}
            >
              新建自建文件
            </button>
          </div>

          <div className="pub-picker-target-row">
            <label className="pub-picker-folder-label">
              <span>存入分类</span>
              <select
                className="pub-select"
                value={normalizePublishFolderPath(targetFolder) || targetFolder}
                onChange={(e) => setTargetFolder(e.target.value)}
              >
                {folderOptions.map((opt) => (
                  <option key={opt.path} value={opt.path}>
                    {formatPublishFolderOptionLabel(opt)}
                  </option>
                ))}
              </select>
            </label>
            {sourceTab !== 'custom' ? (
              <input
                type="search"
                className="pub-input pub-picker-search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={
                  sourceTab === 'knowledge'
                    ? '搜索知识库笔记标题、分类或标签…'
                    : sourceTab === 'jupyter'
                      ? '搜索 Jupyter 实验本名称或分组…'
                      : '按文件名或路径筛选工程代码…'
                }
              />
            ) : (
              <span className="pub-custom-path-hint">
                无需依赖知识库或磁盘文件，创建后可随时在线编辑并同步推送
              </span>
            )}
          </div>
        </div>

        <div className="pub-picker-body">
          {sourceTab === 'knowledge' && (
            <>
              {knowledgeGroups.length === 0 ? (
                <div className="pub-picker-empty">
                  {librarySnapshot?.documents.length
                    ? '没有匹配的知识库文档'
                    : '当前知识库尚未加载文档，请先在「知识库」中配置本地文件夹。'}
                </div>
              ) : (
                knowledgeGroups.map(([cat, docs]) => {
                  const rootPath = librarySnapshot?.rootPath ?? '';
                  const selectableKeys = docs
                    .filter((d) => {
                      const fp = rootPath
                        ? joinLocalFsPath(rootPath, d.relativePath)
                        : d.relativePath;
                      return !existingKeys.has(
                        `knowledge::${fp.toLowerCase()}`,
                      );
                    })
                    .map((d) => `k:${d.id}`);
                  return (
                    <div key={cat} className="pub-picker-group">
                      <div className="pub-picker-group-head">
                        <IdeFolderIcon size={14} />
                        <strong>{cat}</strong>
                        <span>{docs.length}</span>
                        {selectableKeys.length > 0 && (
                          <button
                            type="button"
                            className="pub-link-btn"
                            onClick={() => selectAllKeys(selectableKeys)}
                          >
                            {selectableKeys.every((k) => selectedIds.has(k))
                              ? '取消全选'
                              : '全选此目录'}
                          </button>
                        )}
                      </div>
                      <div className="pub-picker-list">
                        {docs.map((doc) => {
                          const fullPath = rootPath
                            ? joinLocalFsPath(rootPath, doc.relativePath)
                            : doc.relativePath;
                          const alreadyAdded = existingKeys.has(
                            `knowledge::${fullPath.toLowerCase()}`,
                          );
                          const key = `k:${doc.id}`;
                          const checked = selectedIds.has(key);
                          return (
                            <label
                              key={doc.id}
                              className={`pub-picker-row${alreadyAdded ? ' is-disabled' : ''}${checked ? ' is-selected' : ''}`}
                            >
                              <input
                                type="checkbox"
                                disabled={alreadyAdded}
                                checked={alreadyAdded || checked}
                                onChange={() => toggleKey(key)}
                              />
                              <IdeFileIcon path={doc.relativePath} size={15} />
                              <span className="pub-picker-row-title">
                                {doc.title}
                              </span>
                              <span className="pub-picker-row-meta">
                                {alreadyAdded
                                  ? '已在同步清单'
                                  : doc.kind === 'mindmap'
                                    ? '导图文档'
                                    : doc.relativePath}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  );
                })
              )}
            </>
          )}

          {sourceTab === 'jupyter' && (
            <>
              {jupyterGroups.length === 0 ? (
                <div className="pub-picker-empty">
                  {notebooks.length
                    ? '没有匹配的 Jupyter 实验本'
                    : '暂未发现已保存的 Jupyter 实验本。'}
                </div>
              ) : (
                jupyterGroups.map(([folder, nbs]) => {
                  const selectableKeys = nbs
                    .filter((nb) => !existingKeys.has(`jupyter::${nb.id}`))
                    .map((nb) => `j:${nb.id}`);
                  return (
                    <div key={folder} className="pub-picker-group">
                      <div className="pub-picker-group-head">
                        <IdeFolderIcon size={14} />
                        <strong>{folder}</strong>
                        <span>{nbs.length}</span>
                        {selectableKeys.length > 0 && (
                          <button
                            type="button"
                            className="pub-link-btn"
                            onClick={() => selectAllKeys(selectableKeys)}
                          >
                            {selectableKeys.every((k) => selectedIds.has(k))
                              ? '取消全选'
                              : '全选此笔记本'}
                          </button>
                        )}
                      </div>
                      <div className="pub-picker-list">
                        {nbs.map((nb) => {
                          const alreadyAdded = existingKeys.has(
                            `jupyter::${nb.id}`,
                          );
                          const key = `j:${nb.id}`;
                          const checked = selectedIds.has(key);
                          return (
                            <label
                              key={nb.id}
                              className={`pub-picker-row${alreadyAdded ? ' is-disabled' : ''}${checked ? ' is-selected' : ''}`}
                            >
                              <input
                                type="checkbox"
                                disabled={alreadyAdded}
                                checked={alreadyAdded || checked}
                                onChange={() => toggleKey(key)}
                              />
                              <CodeLanguageIcon
                                language={nb.language}
                                size={15}
                              />
                              <span className="pub-picker-row-title">
                                {nb.title}
                              </span>
                              <span className="pub-picker-row-meta">
                                {alreadyAdded
                                  ? '已在同步清单'
                                  : `${nb.language.toUpperCase()} · ${nb.cells.length} 格`}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  );
                })
              )}
            </>
          )}

          {sourceTab === 'code' && (
            <div className="pub-picker-code-wrap">
              <div className="pub-picker-project-bar">
                <select
                  className="pub-select pub-picker-project-select"
                  value={selectedProject}
                  onChange={(e) => setSelectedProject(e.target.value)}
                >
                  {recentProjects.length === 0 && (
                    <option value="">请选择本地代码工程…</option>
                  )}
                  {recentProjects.map((dir) => (
                    <option key={dir} value={dir}>
                      {projectFolderName(dir)} — {dir}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="pub-btn"
                  onClick={() => void handleBrowseCodeFolder()}
                >
                  选择工程目录…
                </button>
                <button
                  type="button"
                  className="pub-btn"
                  onClick={() => void handlePickStandaloneCodeFiles()}
                >
                  直接选文件…
                </button>
              </div>

              {projectLoading ? (
                <div className="pub-picker-empty">正在读取工程文件索引…</div>
              ) : !selectedProject ? (
                <div className="pub-picker-empty">
                  请选择一个编辑器工程目录，或点击「直接选文件」添加任意代码文件。
                </div>
              ) : filteredCodeFiles.length === 0 ? (
                <div className="pub-picker-empty">
                  当前筛选条件下无匹配代码文件
                </div>
              ) : (
                <div className="pub-picker-list">
                  {filteredCodeFiles.map((relPath) => {
                    const fullPath = joinLocalFsPath(selectedProject, relPath);
                    const alreadyAdded = existingKeys.has(
                      `code::${fullPath.toLowerCase()}`,
                    );
                    const key = `c:${selectedProject}::${relPath}`;
                    const checked = selectedIds.has(key);
                    return (
                      <label
                        key={relPath}
                        className={`pub-picker-row${alreadyAdded ? ' is-disabled' : ''}${checked ? ' is-selected' : ''}`}
                      >
                        <input
                          type="checkbox"
                          disabled={alreadyAdded}
                          checked={alreadyAdded || checked}
                          onChange={() => toggleKey(key)}
                        />
                        <IdeFileIcon path={relPath} size={15} />
                        <span className="pub-picker-row-title">
                          {relPath.split('/').pop()}
                        </span>
                        <span className="pub-picker-row-meta">
                          {alreadyAdded ? '已在同步清单' : relPath}
                        </span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {sourceTab === 'custom' && (
            <div className="pub-custom-create-wrap">
              <div className="pub-custom-tpl-row">
                {PUBLISH_CUSTOM_FILE_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    className={`pub-custom-tpl-chip${customTplId === tpl.id ? ' is-active' : ''}`}
                    title={tpl.summary}
                    onClick={() => applyCustomTemplate(tpl)}
                  >
                    {tpl.label}
                  </button>
                ))}
              </div>

              <div className="pub-custom-field-grid">
                <label className="pub-custom-field">
                  <span>文件名（支持相对路径）</span>
                  <input
                    type="text"
                    className="pub-input"
                    value={customFilename}
                    autoFocus
                    placeholder="如 README.md、学习路线.md、requirements.txt"
                    onChange={(e) => {
                      const val = e.target.value;
                      setCustomFilename(val);
                      setCustomError('');
                      if (!customRootTouched) {
                        setCustomToRepoRoot(isRootConventionFilename(val));
                      }
                    }}
                  />
                </label>

                <div className="pub-custom-field">
                  <span>发布位置</span>
                  <div className="pub-custom-loc-toggle" role="radiogroup">
                    <button
                      type="button"
                      className={`pub-custom-loc-btn${customToRepoRoot ? ' is-active' : ''}`}
                      onClick={() => {
                        setCustomRootTouched(true);
                        setCustomToRepoRoot(true);
                        setCustomError('');
                      }}
                    >
                      仓库路径
                    </button>
                    <button
                      type="button"
                      className={`pub-custom-loc-btn${!customToRepoRoot ? ' is-active' : ''}`}
                      onClick={() => {
                        setCustomRootTouched(true);
                        setCustomToRepoRoot(false);
                        setCustomError('');
                      }}
                    >
                      分类文档
                    </button>
                  </div>
                </div>
              </div>

              <div className="pub-custom-path-bar">
                <span>目标路径</span>
                <code>{customResolvedPreviewPath}</code>
                {customToRepoRoot &&
                  customResolvedPreviewPath.toLowerCase() === 'readme.md' && (
                    <em>将作为 GitHub 仓库主页 README.md（替代自动索引页）</em>
                  )}
              </div>

              <label className="pub-custom-field is-grow">
                <span>初始内容（创建后仍可在工作区继续实时编辑）</span>
                <textarea
                  className="pub-custom-modal-editor"
                  value={customContent}
                  placeholder="在此编写 README、说明文档或配置文件内容…"
                  onChange={(e) => setCustomContent(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Tab') {
                      e.preventDefault();
                      const el = e.currentTarget;
                      const start = el.selectionStart;
                      const end = el.selectionEnd;
                      const next = `${customContent.slice(0, start)}  ${customContent.slice(end)}`;
                      setCustomContent(next);
                      requestAnimationFrame(() => {
                        el.selectionStart = start + 2;
                        el.selectionEnd = start + 2;
                      });
                    }
                  }}
                />
              </label>

              {customError && (
                <div className="pub-modal-error" role="alert">
                  {customError}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="pub-picker-foot">
          {sourceTab === 'custom' ? (
            <>
              <span className="pub-picker-count">
                将新建自建文件并归入「<strong>{targetFolder}</strong>」·{' '}
                <code>{customResolvedPreviewPath}</code>
              </span>
              <div className="pub-picker-foot-actions">
                <button type="button" className="pub-btn" onClick={onClose}>
                  取消
                </button>
                <button
                  type="button"
                  className="pub-btn is-primary"
                  disabled={!customFilename.trim()}
                  onClick={handleConfirmCreateCustom}
                >
                  创建并加入同步清单
                </button>
              </div>
            </>
          ) : (
            <>
              <span className="pub-picker-count">
                已勾选 <strong>{selectedIds.size}</strong> 项，将加入「
                {targetFolder}」
              </span>
              <div className="pub-picker-foot-actions">
                <button type="button" className="pub-btn" onClick={onClose}>
                  取消
                </button>
                <button
                  type="button"
                  className="pub-btn is-primary"
                  disabled={selectedIds.size === 0}
                  onClick={handleConfirmAdd}
                >
                  加入同步清单 ({selectedIds.size})
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
