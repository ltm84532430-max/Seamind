import {
  addConceptNodeToChain,
  addDocNodeToChain,
  addLogicEdge,
  autoLayoutLogicChain,
  createLogicChain,
  removeLogicEdge,
} from '../knowledge/logic-chain-store';
import {
  addPublishFolderPath,
  detectCustomFileLanguage,
  loadPublishStore,
  makePublishItemId,
  movePublishManifestItem,
  normalizePublishFolderPath,
  sanitizeCustomRepoPath,
  savePublishStore,
  slugifyPublishName,
} from '../publish/publish-model';
import type { PublishManifestItem } from '../publish/publish-types';
import { taskApi } from '../tasks/task-api';
import type {
  LogicChainUpdateProposal,
  PublishManifestUpdateProposal,
  TaskUpdateProposal,
} from './types';

export interface ProposalApplyOutcome {
  text: string;
  structuredContent: Record<string, unknown>;
}

export function applyLogicChainUpdateProposal(
  proposal: LogicChainUpdateProposal,
): ProposalApplyOutcome {
  const root = proposal.vaultRoot;
  if (proposal.action === 'create_chain') {
    const created = createLogicChain(
      root,
      proposal.chainTitle || '新建逻辑传导链',
      proposal.direction ?? 'LR',
    );
    return {
      text: `已新建并激活逻辑传导链「${created.title}」。`,
      structuredContent: {
        status: 'applied',
        action: proposal.action,
        chainId: created.id,
        title: created.title,
      },
    };
  }

  const chainId = proposal.chainId;
  if (!chainId) {
    throw new Error('缺少目标逻辑传导链 ID。');
  }

  if (proposal.action === 'add_doc_node') {
    if (!proposal.docPath) throw new Error('缺少 docPath。');
    const added = addDocNodeToChain(root, chainId, {
      docPath: proposal.docPath,
      title: proposal.nodeTitle || proposal.docPath,
      tone: proposal.tone,
      connectFromId: proposal.connectFromId,
    });
    return {
      text: added.alreadyExisted
        ? `节点「${added.node.title}」已在逻辑传导链中。`
        : `已将文档「${added.node.title}」加入逻辑传导链。`,
      structuredContent: {
        status: 'applied',
        action: proposal.action,
        chainId,
        nodeId: added.node.id,
        alreadyExisted: added.alreadyExisted,
      },
    };
  }

  if (proposal.action === 'add_concept_node') {
    const node = addConceptNodeToChain(root, chainId, {
      title: proposal.nodeTitle || '逻辑结论卡',
      takeaway: proposal.takeaway,
      tone: proposal.tone,
    });
    return {
      text: `已添加逻辑结论卡「${node.title}」。`,
      structuredContent: {
        status: 'applied',
        action: proposal.action,
        chainId,
        nodeId: node.id,
      },
    };
  }

  if (proposal.action === 'connect_edge') {
    if (!proposal.fromId || !proposal.toId) {
      throw new Error('缺少连线起止节点 ID。');
    }
    const res = addLogicEdge(
      root,
      chainId,
      proposal.fromId,
      proposal.toId,
      proposal.relation ?? 'derives',
    );
    if (!res.ok) throw new Error(res.reason);
    return {
      text: `已连接逻辑推导边（${proposal.relation ?? 'derives'}）。`,
      structuredContent: {
        status: 'applied',
        action: proposal.action,
        chainId,
        edgeId: res.edge?.id ?? null,
      },
    };
  }

  if (proposal.action === 'remove_edge') {
    if (!proposal.edgeId) throw new Error('缺少 edgeId。');
    removeLogicEdge(root, chainId, proposal.edgeId);
    return {
      text: '已移除指定的逻辑推导边。',
      structuredContent: {
        status: 'applied',
        action: proposal.action,
        chainId,
        edgeId: proposal.edgeId,
      },
    };
  }

  autoLayoutLogicChain(root, chainId);
  return {
    text: '已重新执行逻辑导图 DAG 自动分层排版。',
    structuredContent: {
      status: 'applied',
      action: proposal.action,
      chainId,
    },
  };
}

export function applyPublishManifestUpdateProposal(
  proposal: PublishManifestUpdateProposal,
): ProposalApplyOutcome {
  const store = loadPublishStore();
  const project = store.projects.find((p) => p.id === proposal.projectId);
  if (!project) {
    throw new Error(`发布项目「${proposal.projectName}」已不存在。`);
  }

  let updatedProject = project;
  let text = `已更新发布项目「${project.name}」。`;
  let extra: Record<string, unknown> = {};

  if (proposal.action === 'create_folder') {
    const folderPath = normalizePublishFolderPath(proposal.folderPath || '');
    if (!folderPath) throw new Error('目录路径为空。');
    updatedProject = {
      ...project,
      updatedAt: Date.now(),
      folders: addPublishFolderPath(project.folders, folderPath),
    };
    text = `已在发布项目「${project.name}」创建目录「${folderPath}」。`;
    extra = { folderPath };
  } else if (proposal.action === 'add_custom_file') {
    const title = (proposal.title || 'NOTE.md').trim();
    const folder =
      normalizePublishFolderPath(proposal.folderPath || '') ||
      project.folders[0] ||
      '知识笔记';
    const cleanCustomPath = proposal.customTargetPath
      ? sanitizeCustomRepoPath(proposal.customTargetPath)
      : undefined;
    const item: PublishManifestItem = {
      id: makePublishItemId(
        'custom',
        `${project.id}::${folder}::${title}::${Date.now()}`,
      ),
      sourceKind: 'custom',
      folder,
      title,
      slug: slugifyPublishName(title),
      language: detectCustomFileLanguage(title),
      inlineContent: proposal.content ?? '',
      customTargetPath: cleanCustomPath || undefined,
      addedAt: Date.now(),
    };
    updatedProject = {
      ...project,
      updatedAt: Date.now(),
      folders: addPublishFolderPath(project.folders, folder),
      items: [...project.items, item],
    };
    text = `已在「${project.name}」添加自建文件「${title}」。`;
    extra = { itemId: item.id, folder, title };
  } else if (proposal.action === 'add_knowledge_doc') {
    const folder =
      normalizePublishFolderPath(proposal.folderPath || '') ||
      project.folders[0] ||
      '知识笔记';
    const title = (proposal.title || '文档').trim();
    const sourcePath = proposal.sourcePath;
    if (!sourcePath) throw new Error('缺少知识库源文件路径。');
    const id = makePublishItemId('knowledge', sourcePath);
    if (project.items.some((i) => i.id === id)) {
      return {
        text: `文档「${title}」已在「${project.name}」发布清单中。`,
        structuredContent: {
          status: 'applied',
          alreadyExisted: true,
          itemId: id,
        },
      };
    }
    const item: PublishManifestItem = {
      id,
      sourceKind: 'knowledge',
      folder,
      title,
      slug: slugifyPublishName(title),
      sourcePath,
      sourceRoot: proposal.sourceRoot,
      addedAt: Date.now(),
    };
    updatedProject = {
      ...project,
      updatedAt: Date.now(),
      folders: addPublishFolderPath(project.folders, folder),
      items: [...project.items, item],
    };
    text = `已将知识库文档「${title}」加入「${project.name} / ${folder}」。`;
    extra = { itemId: item.id, folder, title };
  } else if (proposal.action === 'move_item') {
    if (!proposal.itemId || !proposal.folderPath) {
      throw new Error('缺少要移动的条目 ID 或目标目录。');
    }
    const dropKind = proposal.dropKind ?? 'into-folder';
    const moved = movePublishManifestItem(
      project.items,
      proposal.itemId,
      dropKind === 'into-folder'
        ? { kind: 'into-folder', folderPath: proposal.folderPath }
        : {
            kind: dropKind,
            targetItemId: proposal.targetItemId || '',
            folderPath: proposal.folderPath,
          },
    );
    updatedProject = {
      ...project,
      updatedAt: Date.now(),
      folders: addPublishFolderPath(project.folders, moved.targetFolder),
      items: moved.items,
    };
    text = `已更新发布项目「${project.name}」中的文件位置与排序。`;
    extra = { itemId: proposal.itemId, targetFolder: moved.targetFolder };
  } else if (proposal.action === 'update_custom_file') {
    if (!proposal.itemId) throw new Error('缺少 itemId。');
    const exists = project.items.find(
      (i) => i.id === proposal.itemId && i.sourceKind === 'custom',
    );
    if (!exists) throw new Error('未找到对应的自建文件条目。');
    const nextTitle = proposal.title?.trim() || exists.title;
    updatedProject = {
      ...project,
      updatedAt: Date.now(),
      items: project.items.map((item) =>
        item.id === exists.id
          ? {
              ...item,
              title: nextTitle,
              slug: slugifyPublishName(nextTitle),
              language: detectCustomFileLanguage(nextTitle),
              inlineContent: proposal.content ?? item.inlineContent,
            }
          : item,
      ),
    };
    text = `已更新发布项目「${project.name}」的自建文件「${nextTitle}」。`;
    extra = { itemId: exists.id, title: nextTitle };
  }

  savePublishStore({
    ...store,
    projects: store.projects.map((p) =>
      p.id === updatedProject.id ? updatedProject : p,
    ),
  });

  return {
    text,
    structuredContent: {
      status: 'applied',
      action: proposal.action,
      projectId: updatedProject.id,
      ...extra,
    },
  };
}

export async function applyTaskUpdateProposal(
  proposal: TaskUpdateProposal,
): Promise<ProposalApplyOutcome> {
  const snapshot = await taskApi.snapshot();
  if (proposal.action === 'create_task') {
    const maxPos = snapshot.tasks.reduce(
      (max, t) => (t.position > max ? t.position : max),
      -1,
    );
    const saved = await taskApi.saveTask({
      id: null,
      planId: proposal.planId ?? null,
      parentId: null,
      title: proposal.title,
      note: proposal.note ?? null,
      status: proposal.status,
      priority: proposal.priority ?? 1,
      dueDate: proposal.dueDate ?? null,
      position: maxPos + 1,
      optional: false,
      resources: [],
      prerequisiteIds: [],
    });
    return {
      text: `已在任务中心创建任务「${saved.title}」。`,
      structuredContent: {
        status: 'applied',
        action: proposal.action,
        taskId: saved.id,
        title: saved.title,
        taskStatus: saved.status,
      },
    };
  }

  const existing = snapshot.tasks.find((t) => t.id === proposal.taskId);
  if (!existing) {
    throw new Error(`未找到任务 ID：${proposal.taskId}`);
  }
  const saved = await taskApi.saveTask({
    id: existing.id,
    planId: proposal.planId !== undefined ? proposal.planId : existing.planId,
    parentId: existing.parentId,
    title: proposal.title || existing.title,
    note: proposal.note !== undefined ? proposal.note : existing.note,
    status: proposal.status,
    priority:
      proposal.priority !== undefined ? proposal.priority : existing.priority,
    dueDate:
      proposal.dueDate !== undefined ? proposal.dueDate : existing.dueDate,
    position: existing.position,
    optional: existing.optional,
    resources: existing.resources,
    prerequisiteIds: existing.prerequisiteIds,
    tagIds: existing.tagIds,
    estimateMinutes: existing.estimateMinutes,
    scheduledDate: existing.scheduledDate,
    scheduledStartMinute: existing.scheduledStartMinute,
    isUrgent: existing.isUrgent,
    isImportant: existing.isImportant,
    recurrenceRule: existing.recurrenceRule,
    externalRefJson: existing.externalRefJson,
    originKey: existing.originKey,
    expectedRevision: existing.revision,
    completedAt:
      proposal.status === 'done' ? (existing.completedAt ?? Date.now()) : null,
    archivedAt: existing.archivedAt,
  });

  return {
    text: `已将任务「${saved.title}」更新为 ${saved.status}。`,
    structuredContent: {
      status: 'applied',
      action: proposal.action,
      taskId: saved.id,
      title: saved.title,
      taskStatus: saved.status,
    },
  };
}
