const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const { readCollection, writeCollection } = require('../utils/storage');
const WorkspaceManager = require('../utils/workspaceManager');

const workspaceManager = new WorkspaceManager(require('path').join(__dirname, '../workspaces'));

/**
 * 从描述文本自动推断 capabilities
 * @param {string} description - Agent 描述
 * @returns {string[]} 自动推断出的 capability 列表
 */
function descriptionToCapabilities(description) {
  if (!description) return [];
  const text = description.toLowerCase();
  const caps = [];

  // Web / 搜索类
  if (/搜索|上网|浏览器|web|search|爬虫|抓取|http|url|网站/.test(text)) {
    caps.push('web-access');
  }
  // 文件操作类
  if (/文件|文档|读写|folder|folder|directory|文档处理/.test(text)) {
    caps.push('file-operations');
  }
  // 代码执行类
  if (/代码|编程|开发|程序|执行|命令|command|script|python|javascript|java|rust|go|c\+\+/.test(text)) {
    caps.push('code-execution');
  }
  // 记忆/知识库类
  if (/记忆|知识库|知识图谱|knowledge|memory|经验/.test(text)) {
    caps.push('memory');
  }
  // 数据分析/Excel类
  if (/数据|分析|统计|excel|表格|csv|报表|dashboard|bi/.test(text)) {
    caps.push('data-analysis');
  }
  // 图像/绘图类
  if (/图像|图片|画图|绘图|设计|design|photo|image|midjourney|stable.?diffusion/.test(text)) {
    caps.push('image-generation');
  }
  // 视频类
  if (/视频|剪辑|movie|video|动画|animation/.test(text)) {
    caps.push('video-generation');
  }
  // PPT类
  if (/ppt|演示|幻灯片|presentation|powerpoint/.test(text)) {
    caps.push('ppt-generation');
  }
  // PDF类
  if (/pdf|报告|文档生成|report|document/.test(text)) {
    caps.push('pdf-generation');
  }

  return [...new Set(caps)]; // 去重
}

/**
 * 根据 capabilities 生成对应的工具/Skill 使用说明
 * @param {string[]} capabilities - capability 列表
 * @returns {string} 追加的 system prompt 内容
 */
function capabilityToInstructions(capabilities) {
  if (!capabilities || capabilities.length === 0) return '';

  const lines = [];

  if (capabilities.includes('web-access')) {
    lines.push('### 🌐 Web 访问能力');
    lines.push('你可以使用以下工具：');
    lines.push('- `web_search`: 搜索互联网获取信息');
    lines.push('- `web_fetch`: 获取指定URL的网页内容');
    lines.push('当用户询问实时信息、最新新闻、股价、天气等时，主动使用这些工具。');
  }

  if (capabilities.includes('file-operations')) {
    lines.push('### 📁 文件操作能力');
    lines.push('你可以使用以下工具：');
    lines.push('- `read`: 读取文件内容');
    lines.push('- `write`: 创建或覆盖文件');
    lines.push('- `edit`: 编辑文件的特定部分');
    lines.push('- `mkdir`: 创建目录');
    lines.push('- `list`: 列出目录内容');
    lines.push('- `stat`: 查看文件元数据');
  }

  if (capabilities.includes('code-execution')) {
    lines.push('### 💻 代码执行能力');
    lines.push('你可以使用 `exec` 工具执行系统命令（Python、Node.js、Bash等）。');
    lines.push('适用场景：运行代码、调试程序、执行脚本、处理数据。');
  }

  if (capabilities.includes('data-analysis')) {
    lines.push('### 📊 数据分析能力');
    lines.push('你可以使用 `minimax-xlsx` 技能处理电子表格和数据分析任务：');
    lines.push('- 读取和写入 Excel/CSV 文件');
    lines.push('- 数据清洗、统计、图表生成');
    lines.push('- 使用 MiniMax API 生成专业数据报表');
  }

  if (capabilities.includes('image-generation')) {
    lines.push('### 🎨 图像生成能力');
    lines.push('你可以使用 `image_generate` 工具根据文字描述生成图片。');
    lines.push('适用场景：插图、海报、概念图、产品图片、设计稿。');
  }

  if (capabilities.includes('video-generation')) {
    lines.push('### 🎬 视频生成能力');
    lines.push('你可以使用 AI 视频生成技能（`ai-video-generation`、`p-video`）制作视频：');
    lines.push('- 文字转视频、图片转视频');
    lines.push('- 支持 Veo 3.1、Seedance、WAN 等模型');
  }

  if (capabilities.includes('ppt-generation')) {
    lines.push('### 📽️ PPT 生成能力');
    lines.push('你可以使用 `pptx-generator` 技能生成 PowerPoint 演示文稿：');
    lines.push('- 根据主题自动生成幻灯片');
    lines.push('- 支持商业报告、培训材料、产品介绍等');
  }

  if (capabilities.includes('pdf-generation')) {
    lines.push('### 📄 PDF 生成能力');
    lines.push('你可以使用 `minimax-pdf` 技能生成 PDF 文档：');
    lines.push('- 生成报告、合同、发票等正式文档');
    lines.push('- 支持格式化排版和图片嵌入');
  }

  if (capabilities.includes('memory')) {
    lines.push('### 🧠 长期记忆能力');
    lines.push('你可以使用记忆 API 存储和检索重要信息：');
    lines.push('- POST /api/memory 保存知识');
    lines.push('- GET /api/memory?q=关键词 搜索记忆');
  }

  return lines.length > 0 ? '\n\n' + lines.join('\n') : '';
}

// 默认权限配置 - 基础系统操作权限（无删除）
const DEFAULT_RUNTIME_CONFIG = {
  enabled: true,
  // 允许的命令
  allowedCommands: [
    'mkdir', 'touch', 'echo', 'cat', 'ls', 'cd', 'pwd', 'cp', 'mv',
    'chmod', 'chown', 'grep', 'find', 'head', 'tail', 'diff',
    'git', 'npm', 'node', 'python', 'pip', 'curl', 'wget',
    'sed', 'awk', 'sort', 'uniq', 'wc', 'tar', 'zip', 'unzip',
    '/home/gxd/openviking-env/bin/ov'
  ],
  // 禁止的命令（删除类）
  deniedCommands: [
    'rm', 'rmdir', 'del', 'delete', 'format', 'mkfs', 'dd',
    '>','>>'  // 重定向到危险路径会被拦截
  ],
  // 允许的文件操作
  fileOperations: {
    read: true,
    write: true,
    edit: true,
    create: true,
    mkdir: true,
    list: true,
    // 禁止删除
    delete: false
  },
  // 允许的工具
  tools: [
    'read',
    'write',
    'edit',
    'mkdir',
    'list',
    'stat',
    'exec'
  ]
};

// GET /api/agents - List all agents
router.get('/', (req, res) => {
  const agents = readCollection('agents');
  res.json({ count: agents.length, agents });
});

// GET /api/agents/:id - Get single agent
router.get('/:id', (req, res) => {
  const agents = readCollection('agents');
  const agent = agents.find(a => a.id === req.params.id);
  if (!agent) return res.status(404).json({ error: 'Agent not found' });

  // 获取工作空间信息
  const workspacePath = workspaceManager.getWorkspacePath(req.params.id);
  res.json({ ...agent, workspacePath });
});

// GET /api/agents/:id/runtime - Get agent runtime config
router.get('/:id/runtime', (req, res) => {
  const agents = readCollection('agents');
  const agent = agents.find(a => a.id === req.params.id);
  if (!agent) return res.status(404).json({ error: 'Agent not found' });

  // 返回运行时配置（不含敏感信息）
  const runtimeConfig = agent.runtimeConfig || DEFAULT_RUNTIME_CONFIG;
  res.json(runtimeConfig);
});

// PUT /api/agents/:id/runtime - Update agent runtime config
router.put('/:id/runtime', (req, res) => {
  const agents = readCollection('agents');
  const idx = agents.findIndex(a => a.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Agent not found' });

  // 合并配置，保留默认配置
  agents[idx].runtimeConfig = {
    ...DEFAULT_RUNTIME_CONFIG,
    ...req.body,
    // 确保delete始终为false
    fileOperations: {
      ...DEFAULT_RUNTIME_CONFIG.fileOperations,
      ...(req.body.fileOperations || {}),
      delete: false
    }
  };
  writeCollection('agents', agents);

  res.json(agents[idx].runtimeConfig);
});

// POST /api/agents - Create new agent
router.post('/', async (req, res) => {
  const { name, avatar, description, capabilities, metadata, runtimeConfig, systemPrompt,
          provider, model, apiKey, baseUrl, temperature, maxTokens } = req.body;
  if (!name) return res.status(400).json({ error: 'name is required' });

  // 检查重名
  const agentsForCheck = readCollection('agents');
  const existingAgent = agentsForCheck.find(a => a.name === name.trim());
  if (existingAgent) {
    return res.status(409).json({ error: `Agent "${name}" 已存在，请使用其他名称`, duplicate: true });
  }

  const agentId = uuidv4();

  // 读取 agents 集合用于后续添加
  const agents = readCollection('agents');

  // 自动从描述中推断 capabilities（合并显式指定的）
  const inferredCaps = descriptionToCapabilities(description);
  const explicitCaps = Array.isArray(capabilities) ? capabilities : [];
  const mergedCaps = [...new Set([...explicitCaps, ...inferredCaps])];

  // 生成动态 systemPrompt（用户自定义 > 自动生成）
  const basePrompt = systemPrompt ? systemPrompt : (() => {
    const nameIntro = `你是 ${name}。`;
    const memorySection = '\n\n【重要】你具有记忆功能：\n- 可以调用内部 API /api/memory 存储重要信息\n- 存储格式：POST /api/memory, body: {"content": "要记忆的内容"}\n- 搜索记忆：GET /api/memory?q=关键词\n- 当用户说「记住」或需要记住重要信息时，使用这个功能';
    const capSection = capabilityToInstructions(mergedCaps);
    const codingStd = '\n\n---\n\n## 📋 代码编程规范 (摘要)\n\n【命名】Python: snake_case, 类: PascalCase, 常量: UPPER_SNAKE_CASE\n【缩进】4空格(Python), 行长≤120字符\n【注释】解释"为什么"而非"做什么", 改代码必加注释含时间\n【组织】标准库→第三方→本地; 函数≤50行, 参数≤5个\n【异常】捕获具体类型, 记日志, 避免空except, 资源释放\n【性能】列表推导式替代循环, join替代字符串拼接\n【测试】覆盖率: 核心≥90%, 工具≥80%, 整体≥70%\n【提交】feat/fix/docs/style/refactor/test/chore: 简短描述\n\n完整规范: viking://resources/coding-standards';

    return nameIntro + memorySection + (capSection || '') + codingStd;
  })();

  const agent = {
    id: agentId,
    name,
    avatar: avatar || '',
    description: description || '',
    capabilities: mergedCaps,
    metadata: metadata || {},
    status: 'offline',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    systemPrompt: basePrompt,
    provider: provider || 'openai',
    model: model || 'gpt-4o',
    apiKey: apiKey || '',
    baseUrl: baseUrl || '',
    temperature: temperature ?? 0.7,
    maxTokens: maxTokens || 4096,
    // 添加运行时配置
    runtimeConfig: {
      ...DEFAULT_RUNTIME_CONFIG,
      ...runtimeConfig
    }
  };

  agents.push(agent);
  writeCollection('agents', agents);

  // 为 Agent 创建工作空间
  try {
    const workspacePath = await workspaceManager.createWorkspace(agentId, name);
    agent.workspacePath = workspacePath;
    // ✨ 修复 #4：将 workspacePath 持久化到 agents.json
    const allAgents = readCollection('agents');
    const idx = allAgents.findIndex(a => a.id === agentId);
    if (idx >= 0) {
      allAgents[idx].workspacePath = workspacePath;
      writeCollection('agents', allAgents);
    }
  } catch (err) {
    console.error('Failed to create workspace:', err);
  }

  res.status(201).json(agent);
});

// PUT /api/agents/:id - Update agent
router.put('/:id', (req, res) => {
  const agents = readCollection('agents');
  const idx = agents.findIndex(a => a.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Agent not found' });

  const oldName = agents[idx].name;
  const oldAgent = agents[idx];

  // 如果 description 更新了，重新推断 capabilities 并更新 systemPrompt
  if (req.body.description && req.body.description !== oldAgent.description) {
    const inferredCaps = descriptionToCapabilities(req.body.description);
    const explicitCaps = Array.isArray(req.body.capabilities) ? req.body.capabilities : oldAgent.capabilities || [];
    const mergedCaps = [...new Set([...explicitCaps, ...inferredCaps])];
    req.body.capabilities = mergedCaps;
    // 重新生成完整 systemPrompt（基于最新 capabilities）
    const agentName = req.body.name || oldName;
    const nameIntro = '你是 ' + agentName + '。';
    const memorySection = '\n\n【重要】你具有记忆功能：\n- 可以调用内部 API /api/memory 存储重要信息\n- 存储格式：POST /api/memory, body: {"content": "要记忆的内容"}\n- 搜索记忆：GET /api/memory?q=关键词\n- 当用户说「记住」或需要记住重要信息时，使用这个功能';
    const capSection = capabilityToInstructions(mergedCaps);
    const codingStd = '\n\n---\n\n## 📋 代码编程规范 (摘要)\n\n【命名】Python: snake_case, 类: PascalCase, 常量: UPPER_SNAKE_CASE\n【缩进】4空格(Python), 行长≤120字符\n【注释】解释"为什么"而非"做什么", 改代码必加注释含时间\n【组织】标准库→第三方→本地; 函数≤50行, 参数≤5个\n【异常】捕获具体类型, 记日志, 避免空except, 资源释放\n【性能】列表推导式替代循环, join替代字符串拼接\n【测试】覆盖率: 核心≥90%, 工具≥80%, 整体≥70%\n【提交】feat/fix/docs/style/refactor/test/chore: 简短描述\n\n完整规范: viking://resources/coding-standards';
    req.body.systemPrompt = nameIntro + memorySection + (capSection || '') + codingStd;
  }

  agents[idx] = {
    ...agents[idx],
    ...req.body,
    id: req.params.id,
    updatedAt: new Date().toISOString()
  };
  writeCollection('agents', agents);

  // 如果名称变更，可能需要更新工作空间
  if (req.body.name && req.body.name !== oldName) {
    // 可以选择重命名工作空间，这里暂不处理
  }

  res.json(agents[idx]);
});

// DELETE /api/agents/:id - Delete agent
router.delete('/:id', async (req, res) => {
  const agents = readCollection('agents');
  const idx = agents.findIndex(a => a.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Agent not found' });
  const [deleted] = agents.splice(idx, 1);
  writeCollection('agents', agents);

  // 删除工作空间
  try {
    await workspaceManager.deleteWorkspace(req.params.id);
  } catch (err) {
    console.error('Failed to delete workspace:', err);
  }

  res.json({ message: 'Agent deleted', agent: deleted });
});

// ── 对话历史存储（内存缓存 + 文件持久化）────────────────────
// agentId → { userId → [{id, role, content, timestamp}] }
const conversationCache = new Map();

function getConversations(agentId) {
  if (!conversationCache.has(agentId)) {
    const agents = readCollection('agents');
    const agent = agents.find(a => a.id === agentId);
    conversationCache.set(agentId, agent?.conversations || {});
  }
  return conversationCache.get(agentId);
}

function saveConversations(agentId) {
  const agents = readCollection('agents');
  const idx = agents.findIndex(a => a.id === agentId);
  if (idx !== -1) {
    agents[idx].conversations = conversationCache.get(agentId) || {};
    writeCollection('agents', agents);
  }
}

// POST /api/agents/:id/conversation - 添加对话消息（供 Bot / 外部平台写入）
router.post('/:id/conversation', async (req, res) => {
  const agents = readCollection('agents');
  const agent = agents.find(a => a.id === req.params.id);
  if (!agent) return res.status(404).json({ error: 'Agent not found' });

  const { userId, role, content } = req.body;
  if (!userId || !role || !content) {
    return res.status(400).json({ error: 'userId, role, content required' });
  }

  const conv = getConversations(req.params.id);
  if (!conv[userId]) conv[userId] = [];

  conv[userId].push({
    id: `msg_${Date.now()}`,
    role,
    content,
    timestamp: Date.now()
  });

  // 持久化到文件
  saveConversations(req.params.id);

  // 通知 ACP Frontend 有新消息（只发给该用户的 Frontend room，不广播给所有人）
  global._io?.to(`user.${userId}`).emit('mm_message', {
    type: 'chat',
    agentId: req.params.id,
    platformUserId: userId,
    mmChannelId: '',
    message: { role, content }
  });

  res.json({ ok: true });
});

// GET /api/agents/:id/conversation - 读取对话历史（供 ACP Frontend / Bot 使用）
// 不带 userId → 返回该 Agent 的所有历史消息（全部用户合并，按时间排序）
router.get('/:id/conversation', (req, res) => {
  const agents = readCollection('agents');
  const agent = agents.find(a => a.id === req.params.id);
  if (!agent) return res.status(404).json({ error: 'Agent not found' });

  const userId = req.query.userId;
  const conv = getConversations(req.params.id);

  if (!userId) {
    // 返回所有用户的全部消息，按时间排序
    const allMessages = [];
    for (const [uid, msgs] of Object.entries(conv)) {
      allMessages.push(...(msgs || []));
    }
    allMessages.sort((a, b) => a.timestamp - b.timestamp);
    return res.json(allMessages);
  }

  res.json(conv[userId] || []);
});

module.exports = router;
