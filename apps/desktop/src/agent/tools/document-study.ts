import type { AgentToolDescriptor } from '../types';
import type { ToolHandler } from '../tool-api';
import {
  assertOnlyKeys,
  previewDocument,
  requireInteger,
  requireString,
  schema,
} from './parse';

const idSchema = {
  type: 'string',
  description: '从 study_path_status 返回的文档 ID。',
};

export const documentStudyToolCatalog: AgentToolDescriptor[] = [
  {
    name: 'study_path_status',
    description:
      '读取当前学习路径、同级文档和跨会话的学习进度。每次接续学习时先调用。',
    version: 1,
    permission: 'read',
    inputSchema: schema({}),
  },
  {
    name: 'study_path_read',
    description:
      '按文档 ID 阅读当前学习路径或其同级资料。长文档使用 nextOffset 继续读取。',
    version: 1,
    permission: 'read',
    inputSchema: schema(
      { documentId: idSchema, offset: { type: 'integer', minimum: 0 } },
      ['documentId'],
    ),
  },
  {
    name: 'study_path_record',
    description:
      '记录用户明确反馈的学习进度和复习要点。只在用户明确确认掌握后记录 completed。',
    version: 1,
    permission: 'user_approval',
    inputSchema: schema(
      {
        documentId: idSchema,
        status: { type: 'string', enum: ['studying', 'review', 'completed'] },
        note: {
          type: 'string',
          description: '学到的位置、遇到的问题或复习要点。',
        },
      },
      ['documentId', 'status', 'note'],
    ),
  },
];

export const documentStudyHandlers: Record<string, ToolHandler> = {
  async study_path_status(input, capabilities) {
    assertOnlyKeys(input, []);
    if (!capabilities.documentStudy)
      throw new Error('请从文档属性打开学习路径会话。');
    return {
      name: 'study_path_status',
      version: 1,
      permission: 'read',
      label: '读取学习进度',
      summary: '已读取当前路径和同级资料进度',
      result: await capabilities.documentStudy.status(),
    };
  },
  async study_path_read(input, capabilities) {
    assertOnlyKeys(input, ['documentId', 'offset']);
    if (!capabilities.documentStudy)
      throw new Error('当前会话未绑定学习路径。');
    const documentId = requireString(input, 'documentId', 1024);
    const offset =
      input.offset === undefined ? 0 : requireInteger(input, 'offset');
    const document = await capabilities.documentStudy.read(documentId);
    return {
      name: 'study_path_read',
      version: 1,
      permission: 'read',
      label: '阅读学习资料',
      summary: document.document.title,
      result: previewDocument(document, offset),
    };
  },
  async study_path_record(input, capabilities) {
    assertOnlyKeys(input, ['documentId', 'status', 'note']);
    if (!capabilities.documentStudy)
      throw new Error('当前会话未绑定学习路径。');
    const documentId = requireString(input, 'documentId', 1024);
    const status = input.status;
    if (status !== 'studying' && status !== 'review' && status !== 'completed')
      throw new Error('学习状态无效。');
    const note = requireString(input, 'note', 2000);
    return {
      name: 'study_path_record',
      version: 1,
      permission: 'user_approval',
      label: '保存学习进度',
      summary: '已保存用户反馈的学习进度',
      result: await capabilities.documentStudy.record({
        documentId,
        status,
        note,
      }),
    };
  },
};
