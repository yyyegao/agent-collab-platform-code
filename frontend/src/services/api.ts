/**
 * API Service - 与后端通信
 */

// 使用相对路径，通过 vite 代理访问后端
const API_BASE = '/api';

// 获取当前配置
const getConfig = () => {
  const configStr = localStorage.getItem('apiConfig');
  return configStr ? JSON.parse(configStr) : null;
};

// 获取 appId
const getAppId = () => localStorage.getItem('appId') || '';

// 获取 token
const getToken = () => {
  // 优先从 apiConfig 读（Settings 页面保存后的完整配置）
  const configStr = localStorage.getItem('apiConfig');
  if (configStr) {
    try {
      const config = JSON.parse(configStr);
      if (config.apiKey) return config.apiKey.trim();
    } catch {}
  }
  // 回退到单独的 apiKey
  const token = localStorage.getItem('apiKey');
  return token ? token.trim() : null;
};

export default {
  // Agent 管理
  async getAgents() {
    const res = await fetch(`${API_BASE}/agents`);
    return res.json();
  },

  async createAgent(agent: any) {
    const res = await fetch(`${API_BASE}/agents`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(agent),
    });
    if (!res.ok) {
      const data = await res.json();
      const msg = data.error || `创建失败 (${res.status})`;
      const err: any = new Error(msg);
      err.status = res.status;
      err.duplicate = data.duplicate;
      throw err;
    }
    return res.json();
  },

  async updateAgent(id: string, agent: any) {
    const res = await fetch(`${API_BASE}/agents/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(agent),
    });
    return res.json();
  },

  async deleteAgent(id: string) {
    const res = await fetch(`${API_BASE}/agents/${id}`, { method: 'DELETE' });
    return res.json();
  },

  // 群聊管理
  async getGroups() {
    const res = await fetch(`${API_BASE}/groups`);
    return res.json();
  },

  async createGroup(group: any) {
    const res = await fetch(`${API_BASE}/groups`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(group),
    });
    return res.json();
  },

  // 会话管理
  async getSessions() {
    const res = await fetch(`${API_BASE}/sessions`);
    return res.json();
  },

  async getSession(id: string) {
    const res = await fetch(`${API_BASE}/sessions/${id}`);
    return res.json();
  },

  async saveSession(session: any) {
    const res = await fetch(`${API_BASE}/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(session),
    });
    return res.json();
  },

  async updateSession(id: string, session: any) {
    const res = await fetch(`${API_BASE}/sessions/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(session),
    });
    return res.json();
  },

  // LLM 调用 - 通过后端代理避免 CORS
  async chat(agentId: string, messages: any[], agentConfig: any) {
    const config = getConfig();

    // 2026-06-03 修复（老板核心需求"测多模型功能"）：优先用 model 真 key
    // 逻辑：agent 选 model 时把 modelId 存 agent 字段；chat 时从 localStorage 拉对应 model 真 key
    // 这样老板改 Settings 里 model 的 key → agent chat 立即用新 key
    let token: string | null = null;
    try {
      // 优先用 agent.modelId 关联的 model 真 key
      const modelId = agentConfig?.modelId;
      if (modelId) {
        const savedKeys: Record<string, string> = JSON.parse(localStorage.getItem('acp_model_apikeys') || '{}');
        if (savedKeys[modelId]) {
          token = savedKeys[modelId];
          console.log(`[chat] 🔑 using model config key by modelId=${modelId} (keyLen=${token?.length})`);
        }
      }
      // 否则按 model name 匹配
      if (!token && agentConfig?.model) {
        const configStr = localStorage.getItem('apiConfig');
        if (configStr) {
          const cfg = JSON.parse(configStr);
          if (cfg.models && Array.isArray(cfg.models)) {
            const savedKeys: Record<string, string> = JSON.parse(localStorage.getItem('acp_model_apikeys') || '{}');
            const matched = cfg.models.find((m: any) => m.model === agentConfig.model || m.name === agentConfig.name);
            if (matched && savedKeys[matched.id]) {
              token = savedKeys[matched.id];
              console.log(`[chat] 🔑 using model config key by name match (modelId=${matched.id}, keyLen=${token?.length})`);
            }
          }
        }
      }
    } catch (e) {
      console.warn('[chat] model key lookup failed:', e);
    }
    // 回退到 agent 自己的 key（如果上面没找到 model key）
    if (!token) {
      token = agentConfig?.apiKey?.trim() || getToken();
    }
    if (!token) {
      throw new Error('请先在设置中配置 API Key');
    }

    // 使用配置的 provider，不根据 token 前缀推断
    const provider = agentConfig?.provider || config?.provider || 'minimax';
    const model = agentConfig?.model || config?.model || '';
    const baseUrl = agentConfig?.baseUrl || config?.baseUrl || '';
    const appId = agentConfig?.appId || getAppId();

    // 构建消息格式
    const formattedMessages = messages.map((m: any) => {
      let content = m.content || '';
      // 如果有附件，把附件内容附加到消息中
      if (m.attachments && m.attachments.length > 0) {
        const attachmentParts = m.attachments.map((att: any) => {
          if (att.type.startsWith('image/')) {
            // 图片：发送base64
            return `[图片: ${att.name}]\n${att.url || ''}`;
          } else if (att.content !== undefined) {
            // 有解析出的文本内容（txt, docx, xlsx等）
            return `[附件: ${att.name}]\n文件内容:\n${att.content}`;
          } else {
            // 其他二进制附件
            return `[附件: ${att.name}]`;
          }
        }).join('\n\n');
        content = content ? `${content}\n\n${attachmentParts}` : attachmentParts;
      }
      return {
        role: m.sender === 'user' ? 'user' : 'assistant',
        content,
      };
    });

    // 添加 system prompt
    let systemPrompt = agentConfig?.systemPrompt || config?.systemPrompt || 
      `你是一个名为 ${agentConfig?.name || '助手'} 的 AI 助手。`;
    
    // 告诉 Agent 有哪些工具可用
    systemPrompt += `\n\n【你可使用的工具】
当你需要执行操作时，可以使用以下工具。要求：如果你需要执行命令或访问文件/网络，必须使用工具，禁止说"我无法执行"。用结构化格式声明工具调用。

可用工具及格式：
\`\`\`
[TOOL_CALL]
{"tool": "exec", "args": {"command": "ls -la", "timeout": 30}}
[/TOOL_CALL]

[TOOL_CALL]
{"tool": "read", "args": {"path": "/home/gxd/test.txt"}}
[/TOOL_CALL]

[TOOL_CALL]
{"tool": "write", "args": {"path": "/home/gxd/test.txt", "content": "hello world"}}
[/TOOL_CALL]

[TOOL_CALL]
{"tool": "edit", "args": {"path": "/home/gxd/test.txt", "oldText": "old", "newText": "new"}}
[/TOOL_CALL]

[TOOL_CALL]
{"tool": "web_search", "args": {"query": "搜索内容", "count": 5}}
[/TOOL_CALL]

[TOOL_CALL]
{"tool": "web_fetch", "args": {"url": "https://example.com"}}
[/TOOL_CALL]

[TOOL_CALL]
{"tool": "memory_search", "args": {"query": "关键词"}}
[/TOOL_CALL]

[TOOL_CALL]
{"tool": "image_generate", "args": {"prompt": "图片描述", "size": "1024x1024"}}
[/TOOL_CALL]

[TOOL_CALL]
{"tool": "knowledge_search", "args": {"query": "搜索关键词"}}
[/TOOL_CALL]

[TOOL_CALL]
{"tool": "knowledge_get", "args": {"id": "文档ID"}}
[/TOOL_CALL]

[TOOL_CALL]
{"tool": "knowledge_list", "args": {}}
[/TOOL_CALL]
\`\`\`

重要规则：
1. 当你需要执行操作时，必须在回复中包含 [TOOL_CALL] 块
2. 每个 [TOOL_CALL] 块只包含一个工具调用
3. 执行完成后，结果会显示给你，你可以继续回复
4. 禁止说"我无法执行"或"我没有工具"等话术
5. 知识库工具用于查询公司文档、指南等资料，当用户询问相关问题时优先使用`;

    // 将 agent 的 capabilities 追加到 system prompt
    if (agentConfig?.capabilities && agentConfig.capabilities.length > 0) {
      const capsText = agentConfig.capabilities.join('、');
      systemPrompt += `\n\n【额外技能】${capsText}`;
    }

    // OpenClaw 工具定义 (OpenAI function calling 格式)
    const openclawTools = [
      {
        type: 'function' as const,
        function: {
          name: 'exec',
          description: '执行 Shell 命令并返回输出结果。用于文件操作、git、系统命令等。',
          parameters: {
            type: 'object' as const,
            properties: {
              command: { type: 'string' as const, description: '要执行的 shell 命令' },
              timeout: { type: 'integer' as const, description: '超时时间(秒)，默认30' }
            },
            required: ['command' as const]
          }
        }
      },
      {
        type: 'function' as const,
        function: {
          name: 'read',
          description: '读取文件内容',
          parameters: {
            type: 'object' as const,
            properties: {
              path: { type: 'string' as const, description: '文件路径' }
            },
            required: ['path' as const]
          }
        }
      },
      {
        type: 'function' as const,
        function: {
          name: 'write',
          description: '创建或覆盖文件',
          parameters: {
            type: 'object' as const,
            properties: {
              path: { type: 'string' as const, description: '文件路径' },
              content: { type: 'string' as const, description: '文件内容' }
            },
            required: ['path' as const, 'content' as const]
          }
        }
      },
      {
        type: 'function' as const,
        function: {
          name: 'edit',
          description: '编辑文件中的特定文本',
          parameters: {
            type: 'object' as const,
            properties: {
              path: { type: 'string' as const, description: '文件路径' },
              oldText: { type: 'string' as const, description: '要替换的原始文本' },
              newText: { type: 'string' as const, description: '新的替换文本' }
            },
            required: ['path' as const, 'oldText' as const, 'newText' as const]
          }
        }
      },
      {
        type: 'function' as const,
        function: {
          name: 'web_search',
          description: '搜索网页获取实时信息',
          parameters: {
            type: 'object' as const,
            properties: {
              query: { type: 'string' as const, description: '搜索关键词' },
              count: { type: 'integer' as const, description: '返回结果数量，默认5' }
            },
            required: ['query' as const]
          }
        }
      },
      {
        type: 'function' as const,
        function: {
          name: 'web_fetch',
          description: '获取网页内容并提取文本',
          parameters: {
            type: 'object' as const,
            properties: {
              url: { type: 'string' as const, description: '网页 URL' }
            },
            required: ['url' as const]
          }
        }
      },
      {
        type: 'function' as const,
        function: {
          name: 'memory_search',
          description: '搜索长期记忆库获取之前保存的信息',
          parameters: {
            type: 'object' as const,
            properties: {
              query: { type: 'string' as const, description: '搜索查询' }
            },
            required: ['query' as const]
          }
        }
      },
      {
        type: 'function' as const,
        function: {
          name: 'image_generate',
          description: '生成 AI 图片',
          parameters: {
            type: 'object' as const,
            properties: {
              prompt: { type: 'string' as const, description: '图片生成描述' },
              size: { type: 'string' as const, description: '图片尺寸如 1024x1024' }
            },
            required: ['prompt' as const]
          }
        }
      }
    ];

    // 通过后端 /api/llm/chat 代理请求，避免 CORS
    const response = await fetch('/api/llm/chat', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': token.trim(),
        'x-agent-id': agentId,
        'x-app-id': appId,
      },
      body: JSON.stringify({
        provider,
        model,
        baseUrl,
        messages: [
          { role: 'system', content: systemPrompt },
          ...formattedMessages,
        ],
        temperature: agentConfig?.temperature ?? 0.7,
        maxTokens: agentConfig?.maxTokens ?? 4096,
        tools: openclawTools,
        ...(appId ? { appId } : {}),
      }),
    });

    if (!response.ok) {
      let errorMsg = `API 调用失败: ${response.status}`;
      try {
        const errorData = await response.json();
        errorMsg = errorData.error?.message || errorData.message || errorMsg;
      } catch {}
      throw new Error(errorMsg);
    }

    const data = await response.json();
    
    const content = data.choices?.[0]?.message?.content || '';
    const usage = {
      inputTokens: data.usage?.prompt_tokens || 0,
      outputTokens: data.usage?.completion_tokens || 0,
      totalTokens: data.usage?.total_tokens || 0,
    };

    return {
      content,
      usage,
      toolsUsed: data._toolsUsed || [],
    };
  },

  // 工作空间
  async getWorkspace(agentId: string) {
    const res = await fetch(`${API_BASE}/workspaces/${agentId}`);
    if (!res.ok) return null;
    return res.json();
  },

  async saveConversation(agentId: string, conversation: any) {
    const res = await fetch(`${API_BASE}/workspaces/${agentId}/conversations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(conversation),
    });
    return res.json();
  },

  async saveLog(agentId: string, logContent: string, logType: string) {
    const res = await fetch(`${API_BASE}/workspaces/${agentId}/logs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: logContent, type: logType }),
    });
    return res.json();
  },

  // 获取 Agent 的所有历史对话消息（不带 userId filter）
  async getAgentConversation(agentId: string): Promise<any[]> {
    const res = await fetch(`${API_BASE}/agents/${agentId}/conversation`);
    if (!res.ok) return [];
    return res.json();
  },

  // 知识库管理
  async getKnowledgeList() {
    const res = await fetch(`${API_BASE}/knowledge`);
    return res.json();
  },

  async getKnowledge(id: string) {
    const res = await fetch(`${API_BASE}/knowledge/${id}`);
    return res.json();
  },

  async createKnowledge(doc: { title: string; content: string; category?: string; tags?: string[] }) {
    const res = await fetch(`${API_BASE}/knowledge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(doc),
    });
    return res.json();
  },

  async updateKnowledge(id: string, doc: { title?: string; content?: string; category?: string; tags?: string[] }) {
    const res = await fetch(`${API_BASE}/knowledge/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(doc),
    });
    return res.json();
  },

  async deleteKnowledge(id: string) {
    const res = await fetch(`${API_BASE}/knowledge/${id}`, { method: 'DELETE' });
    return res.json();
  },

  async searchKnowledge(query: string) {
    const res = await fetch(`${API_BASE}/knowledge/search/query?q=${encodeURIComponent(query)}`);
    return res.json();
  },

  async uploadKnowledge(file: File, title?: string, category?: string, tags?: string) {
    const formData = new FormData();
    formData.append('file', file);
    if (title) formData.append('title', title);
    if (category) formData.append('category', category);
    if (tags) formData.append('tags', tags);

    const res = await fetch(`${API_BASE}/knowledge/upload`, {
      method: 'POST',
      body: formData,
    });
    return res.json();
  },
};