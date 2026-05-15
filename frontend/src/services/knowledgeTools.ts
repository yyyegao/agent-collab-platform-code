/**
 * 知识库工具封装 - Agent 调用接口
 * 
 * Agent 可以通过这些工具访问知识库内容
 */

const API_BASE = '/api';

/**
 * 搜索知识库文档
 * @param query 搜索关键词
 * @returns 匹配的文档列表
 */
export async function searchKnowledge(query: string): Promise<{
  success: boolean;
  data: Array<{
    id: string;
    title: string;
    category: string;
    tags: string[];
    preview: string;
  }>;
  error?: string;
}> {
  try {
    const res = await fetch(`${API_BASE}/knowledge/search/query?q=${encodeURIComponent(query)}`);
    return res.json();
  } catch (e) {
    return { success: false, data: [], error: String(e) };
  }
}

/**
 * 获取单个文档详情
 * @param id 文档ID
 * @returns 文档完整内容
 */
export async function getKnowledgeById(id: string): Promise<{
  success: boolean;
  data?: {
    id: string;
    title: string;
    content: string;
    category: string;
    tags: string[];
    createdAt: string;
    updatedAt: string;
  };
  error?: string;
}> {
  try {
    const res = await fetch(`${API_BASE}/knowledge/${id}`);
    return res.json();
  } catch (e) {
    return { success: false, error: String(e) };
  }
}

/**
 * 获取文档列表
 * @returns 所有文档列表（不含完整内容）
 */
export async function listKnowledge(): Promise<{
  success: boolean;
  data: Array<{
    id: string;
    title: string;
    category: string;
    tags: string[];
    createdAt: string;
    updatedAt: string;
    preview: string;
  }>;
  error?: string;
}> {
  try {
    const res = await fetch(`${API_BASE}/knowledge`);
    return res.json();
  } catch (e) {
    return { success: false, data: [], error: String(e) };
  }
}

/**
 * 知识库工具描述 - 用于 Agent system prompt
 */
export const KNOWLEDGE_TOOLS = {
  name: "knowledge_base",
  description: "知识库工具，用于搜索和读取知识库中的文档内容。当用户询问关于公司信息、产品文档、操作指南等问题时使用。",
  parameters: {
    type: "object",
    properties: {
      action: {
        type: "string",
        enum: ["search", "get", "list"],
        description: "操作类型：search=搜索文档，get=获取单个文档详情，list=列出所有文档"
      },
      query: {
        type: "string",
        description: "搜索关键词（action=search时使用）"
      },
      id: {
        type: "string", 
        description: "文档ID（action=get时使用）"
      }
    },
    required: ["action"]
  }
};

/**
 * 执行知识库操作
 */
export async function callKnowledgeTool(args: {
  action: 'search' | 'get' | 'list';
  query?: string;
  id?: string;
}): Promise<string> {
  switch (args.action) {
    case 'search':
      if (!args.query) return '错误：搜索需要提供关键词';
      const searchRes = await searchKnowledge(args.query);
      if (!searchRes.success) return `搜索失败: ${searchRes.error}`;
      if (searchRes.data.length === 0) return '没有找到匹配的文档';
      return searchRes.data.map(d => 
        `【${d.title}】(${d.category}) ${d.tags.join(', ')}\n${d.preview}`
      ).join('\n\n');
    
    case 'get':
      if (!args.id) return '错误：获取文档需要提供ID';
      const getRes = await getKnowledgeById(args.id);
      if (!getRes.success || !getRes.data) return `获取文档失败: ${getRes.error || '文档不存在'}`;
      return `# ${getRes.data.title}\n\n分类: ${getRes.data.category}\n标签: ${getRes.data.tags.join(', ')}\n\n${getRes.data.content}`;
    
    case 'list':
      const listRes = await listKnowledge();
      if (!listRes.success) return `获取列表失败: ${listRes.error}`;
      if (listRes.data.length === 0) return '知识库中暂无文档';
      return '知识库文档列表:\n\n' + listRes.data.map(d =>
        `• ${d.title} (${d.category}) - ${d.tags.join(', ')}`
      ).join('\n');
    
    default:
      return '未知操作类型';
  }
}
