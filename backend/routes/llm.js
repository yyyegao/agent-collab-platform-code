const express = require('express');
const router = express.Router();
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const https = require('https');
const http = require('http');
const { readCollection } = require('../utils/storage');

// ============ Agent 记忆加载 ============

function getWorkspacePath(agentId) {
  const workspacesPath = path.join(__dirname, '../workspaces');
  if (!fs.existsSync(workspacesPath)) return null;
  const entries = fs.readdirSync(workspacesPath, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isDirectory() && entry.name.startsWith(agentId)) {
      return path.join(workspacesPath, entry.name);
    }
  }
  return null;
}

function loadAgentMemory(agentId) {
  const workspacePath = getWorkspacePath(agentId);
  if (!workspacePath) return { memory: '', recentConversations: '' };

  // 读取 MEMORY.md
  const memoryPath = path.join(workspacePath, 'MEMORY.md');
  const memory = fs.existsSync(memoryPath)
    ? fs.readFileSync(memoryPath, 'utf-8')
    : '';

  // 读取最近2个对话文件
  const convDir = path.join(workspacePath, 'conversations');
  let recentConversations = '';
  if (fs.existsSync(convDir)) {
    const convFiles = fs.readdirSync(convDir)
      .filter(f => f.startsWith('conv_') && f.endsWith('.json'))
      .sort()
      .slice(-2); // 最近2个
    for (const file of convFiles) {
      try {
        const content = JSON.parse(fs.readFileSync(path.join(convDir, file), 'utf-8'));
        const lastMsg = content.messages?.[content.messages.length - 1];
        if (lastMsg) {
          recentConversations += `\n[对话 ${file} 的最后一条消息]: ${lastMsg.content?.substring(0, 200) || '(无内容)'}`;
        }
      } catch (e) { /* skip bad files */ }
    }
  }

  return { memory, recentConversations };
}

function injectMemoryIntoMessages(messages, agentId) {
  if (!agentId) return messages;
  const { memory, recentConversations } = loadAgentMemory(agentId);

  return messages.map((msg, i) => {
    if (msg.role !== 'system') return msg;
    let injected = msg.content || '';

    if (memory || recentConversations) {
      injected += '\n\n=== 你的长期记忆 ===';
      if (memory) {
        injected += `\n【MEMORY.md 内容】（这是你之前积累的重要知识，请参考）\n${memory.substring(0, 1500)}`;
      }
      if (recentConversations) {
        injected += `\n【最近对话摘要】${recentConversations}`;
      }
      injected += '\n========================\n重要：上述记忆来自你之前的工作，请结合这些信息更好地回复用户。如果记忆中有与当前问题相关的内容，请主动应用。';
    }
    return { ...msg, content: injected };
  });
}

// ============ 群上下文加载 ============

/**
 * 加载群组消息历史，构建共享上下文
 * @param {string} groupId - 群ID
 * @param {string} agentId - 当前Agent ID（用于过滤和标识）
 * @param {string} currentMessage - 当前新消息
 * @returns {{ systemContent: string, messageHistory: Array }} - 返回要注入到 system prompt 的群上下文 + 历史消息数组
 */
function buildGroupContext(groupId, agentId, currentMessage) {
  if (!groupId) return { systemContent: '', messageHistory: [] };

  const groups = readCollection('groups');
  const group = groups.find(g => g.id === groupId);
  if (!group) return { systemContent: '', messageHistory: [] };

  const agents = readCollection('agents');
  
  // 获取群成员信息
  const members = group.memberIds.map(id => agents.find(a => a.id === id)).filter(Boolean);
  const memberNames = members.map(m => m.name).join('、');

  // 获取群消息历史（最近50条，按时间正序）
  const allMessages = readCollection('messages');
  const groupMessages = allMessages
    .filter(m => m.groupId === groupId)
    .sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp))
    .slice(-50); // 最多50条

  // 构建历史消息数组
  const messageHistory = [];
  
  for (const msg of groupMessages) {
    const sender = agents.find(a => a.id === msg.from);
    const senderName = sender?.name || msg.from || '未知';
    
    // 判断这条消息是谁发的
    const role = msg.from === agentId ? 'assistant' : 'user';
    
    messageHistory.push({
      role,
      content: `${senderName}：${msg.content}`
    });
  }

  // 构建系统提示中的群上下文
  const systemContent = `\n\n【群组信息】
- 群组名称：${group.name}
- 群组成员：${memberNames}
- 你的身份：${agents.find(a => a.id === agentId)?.name || agentId}
- 当前任务：与群成员协作完成共同目标

【群组协作规则】
1. 你可以看到群里所有成员的历史消息，请充分了解群内讨论内容和进度
2. 积极回应被@你的消息，或主动参与相关讨论
3. 如果你负责某个子任务，完成后主动在群里汇报进度（格式：【进度:X%】【汇报:完成内容】【状态:进行中/已完成】）
4. 与群成员保持信息同步，避免重复工作或信息孤岛
5. 如果需要其他成员配合，请在群里@他们

【当前收到的消息】
"${currentMessage}"`;

  return { systemContent, messageHistory };
}

// ============ 工具执行器 ============

// 执行 Shell 命令
async function execCommand(command, timeout = 30) {
  return new Promise((resolve, reject) => {
    const child = spawn('bash', ['-c', command], {
      timeout: timeout * 1000,
      shell: false
    });
    
    let stdout = '';
    let stderr = '';
    
    child.stdout.on('data', (data) => { stdout += data.toString(); });
    child.stderr.on('data', (data) => { stderr += data.toString(); });
    
    child.on('close', (code) => {
      if (code === 0) {
        resolve(stdout || '(命令执行完成，无输出)');
      } else {
        resolve(`[Exit Code: ${code}]\n${stderr || stdout}`);
      }
    });
    
    child.on('error', (err) => {
      reject(err.message);
    });
    
    child.on('timeout', () => {
      child.kill();
      reject('命令执行超时');
    });
  });
}

// 读取文件
async function readFile(filePath) {
  return new Promise((resolve, reject) => {
    fs.readFile(filePath, 'utf8', (err, data) => {
      if (err) {
        reject(`读取文件失败: ${err.message}`);
      } else {
        resolve(data);
      }
    });
  });
}

// 写入文件
async function writeFile(filePath, content) {
  return new Promise((resolve, reject) => {
    // 确保目录存在
    const dir = path.dirname(filePath);
    fs.mkdir(dir, { recursive: true }, (err) => {
      if (err && err.code !== 'EEXIST') {
        reject(`创建目录失败: ${err.message}`);
        return;
      }
      fs.writeFile(filePath, content, 'utf8', (err) => {
        if (err) {
          reject(`写入文件失败: ${err.message}`);
        } else {
          resolve(`文件已写入: ${filePath}`);
        }
      });
    });
  });
}

// 编辑文件
async function editFile(filePath, oldText, newText) {
  return new Promise((resolve, reject) => {
    fs.readFile(filePath, 'utf8', (err, data) => {
      if (err) {
        reject(`读取文件失败: ${err.message}`);
        return;
      }
      
      if (!data.includes(oldText)) {
        reject(`文件中未找到要替换的文本: "${oldText}"`);
        return;
      }
      
      const newData = data.replace(oldText, newText);
      fs.writeFile(filePath, newData, 'utf8', (err) => {
        if (err) {
          reject(`写入文件失败: ${err.message}`);
        } else {
          resolve(`文件已更新: ${filePath}`);
        }
      });
    });
  });
}

// 网页搜索
async function webSearch(query, count = 5) {
  return new Promise((resolve, reject) => {
    const searchQuery = encodeURIComponent(query);
    const url = `https://api.duckduckgo.com/?q=${searchQuery}&format=json&no_redirect=1`;
    
    https.get(url, { headers: { 'User-Agent': 'Mozilla/5.0' } }, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          const json = JSON.parse(data);
          const results = [];
          
          // 提取相关主题和摘要
          if (json.RelatedTopics) {
            json.RelatedTopics.slice(0, count).forEach(item => {
              if (item.Text) {
                results.push(`- ${item.Text}`);
              }
            });
          }
          
          if (results.length === 0) {
            resolve(`搜索 "${query}" 未找到相关结果`);
          } else {
            resolve(`搜索结果 (${query}):\n${results.join('\n')}`);
          }
        } catch (e) {
          reject(`搜索解析失败: ${e.message}`);
        }
      });
    }).on('error', (e) => {
      reject(`搜索请求失败: ${e.message}`);
    });
  });
}

// 获取网页内容
async function webFetch(url) {
  return new Promise((resolve, reject) => {
    const client = url.startsWith('https') ? https : http;
    
    client.get(url, { headers: { 'User-Agent': 'Mozilla/5.0' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        // 重定向
        webFetch(res.headers.location).then(resolve).catch(reject);
        return;
      }
      
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        // 简单提取正文文本
        const text = data
          .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
          .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
          .replace(/<[^>]+>/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();
        
        resolve(text.slice(0, 2000));
      });
    }).on('error', (e) => {
      reject(`获取网页失败: ${e.message}`);
    });
  });
}

// 生成图片 (通过外部API)
async function imageGenerate(prompt, size = '1024x1024') {
  // 这里需要接入图片生成服务，暂时返回提示
  return `[图片生成] 收到请求: "${prompt}" (尺寸: ${size})\n注意: 图片生成需要配置图片生成API服务。`;
}

// ============ ACP 平台管理工具 ============

// 创建群聊
async function createGroup(name, description, memberIds) {
  const { v4: uuidv4 } = require('uuid');
  const { readCollection, writeCollection } = require('../utils/storage');
  const agents = readCollection('agents');
  const groups = readCollection('groups');
  const groupId = uuidv4();
  const group = {
    id: groupId,
    name: name || '新群组',
    description: description || '',
    memberIds: memberIds || [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  groups.push(group);
  writeCollection('groups', groups);
  
  // 返回成员信息
  const memberInfo = (memberIds || [])
    .map(id => agents.find(a => a.id === id)?.name || id)
    .filter(Boolean);
  
  return { 
    success: true, 
    groupId, 
    name: group.name, 
    members: memberInfo,
    memberIds: memberIds || [],
    message: `群「${group.name}」已创建，成员：${memberInfo.join('、')}`
  };
}

// 添加群成员
async function addGroupMember(groupId, agentId) {
  const { readCollection, writeCollection } = require('../utils/storage');
  const groups = readCollection('groups');
  const group = groups.find(g => g.id === groupId);
  if (!group) return { success: false, error: 'Group not found' };
  if (!group.memberIds.includes(agentId)) {
    group.memberIds.push(agentId);
    group.updatedAt = new Date().toISOString();
    writeCollection('groups', groups);
  }
  return { success: true, groupId, addedAgentId: agentId };
}

// 创建任务
async function createTask(title, description, createdBy, priority) {
  const { v4: uuidv4 } = require('uuid');
  const { readCollection, writeCollection } = require('../utils/storage');
  const tasks = readCollection('tasks');
  const task = {
    id: `task_${uuidv4()}`,
    title: title || '新任务',
    description: description || '',
    createdBy: createdBy || 'god',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    status: 'pending',
    priority: priority || 'normal',
    subTasks: [],
    assignedAgents: [],
    confirmationNeeded: true,
    confirmed: false,
    result: null,
  };
  tasks.push(task);
  writeCollection('tasks', tasks);
  return { success: true, taskId: task.id, title: task.title };
}

// 创建子任务
async function createSubTask(taskId, title, agentId, agentName) {
  const { v4: uuidv4 } = require('uuid');
  const { readCollection, writeCollection } = require('../utils/storage');
  const tasks = readCollection('tasks');
  const task = tasks.find(t => t.id === taskId);
  if (!task) return { success: false, error: 'Task not found' };
  const subTask = {
    id: `st_${uuidv4()}`,
    title: title || '新子任务',
    agentId: agentId || null,
    agentName: agentName || '',
    status: 'pending',
    progress: 0,
    progressNote: '',
    result: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  task.subTasks.push(subTask);
  task.updatedAt = new Date().toISOString();
  writeCollection('tasks', tasks);
  return { success: true, subTaskId: subTask.id, taskId, title: subTask.title };
}

// 更新子任务进度
async function updateSubTaskProgress(taskId, subTaskId, status, progress, progressNote, result) {
  const { readCollection, writeCollection } = require('../utils/storage');
  const tasks = readCollection('tasks');
  const task = tasks.find(t => t.id === taskId);
  if (!task) return { success: false, error: 'Task not found' };
  const subTask = task.subTasks.find(s => s.id === subTaskId);
  if (!subTask) return { success: false, error: 'Sub-task not found' };
  if (status) subTask.status = status;
  if (progress !== undefined) subTask.progress = Math.min(100, Math.max(0, progress));
  if (progressNote !== undefined) subTask.progressNote = progressNote;
  if (result !== undefined) subTask.result = result;
  subTask.updatedAt = new Date().toISOString();
  if (task.subTasks.every(s => s.status === 'completed')) task.status = 'completed';
  else if (task.subTasks.some(s => s.status === 'in_progress')) task.status = 'in_progress';
  writeCollection('tasks', tasks);
  return { success: true, subTaskId, status, progress };
}

// 查询所有子任务进度
async function getAllSubTasksProgress() {
  const { readCollection } = require('../utils/storage');
  const tasks = readCollection('tasks');
  const allSubTasks = [];
  tasks.forEach(task => {
    task.subTasks.forEach(st => {
      allSubTasks.push({
        ...st,
        taskId: task.id,
        taskTitle: task.title,
        taskStatus: task.status,
      });
    });
  });
  return { success: true, count: allSubTasks.length, subTasks: allSubTasks };
}

// ============ 知识库工具 ============

const KNOWLEDGE_DIR = path.join(__dirname, '../data/knowledge');
const KNOWLEDGE_INDEX = path.join(KNOWLEDGE_DIR, 'index.json');

function loadKnowledgeIndex() {
  try {
    if (fs.existsSync(KNOWLEDGE_INDEX)) {
      return JSON.parse(fs.readFileSync(KNOWLEDGE_INDEX, 'utf-8'));
    }
  } catch (e) {}
  return { documents: [] };
}

// 搜索知识库文档
async function knowledgeSearch(query) {
  if (!query) return { success: false, error: '搜索关键词不能为空' };
  const index = loadKnowledgeIndex();
  const q = query.toLowerCase();
  const results = index.documents.filter(d =>
    d.title.toLowerCase().includes(q) ||
    d.content.toLowerCase().includes(q) ||
    (d.tags && d.tags.some(t => t.toLowerCase().includes(q)))
  );
  return {
    success: true,
    count: results.length,
    results: results.map(d => ({
      id: d.id,
      title: d.title,
      category: d.category || '未分类',
      tags: d.tags || [],
      preview: d.content.substring(0, 150) + '...'
    }))
  };
}

// 获取单个知识库文档
async function knowledgeGet(id) {
  if (!id) return { success: false, error: '文档ID不能为空' };
  const index = loadKnowledgeIndex();
  const doc = index.documents.find(d => d.id === id);
  if (!doc) return { success: false, error: '文档不存在' };
  return { success: true, document: doc };
}

// 列出所有知识库文档
async function knowledgeList() {
  const index = loadKnowledgeIndex();
  return {
    success: true,
    count: index.documents.length,
    documents: index.documents.map(d => ({
      id: d.id,
      title: d.title,
      category: d.category || '未分类',
      tags: d.tags || [],
      createdAt: d.createdAt,
      updatedAt: d.updatedAt
    }))
  };
}

// 查询所有Agent
async function listAllAgents() {
  const { readCollection } = require('../utils/storage');
  const agents = readCollection('agents');
  return {
    success: true,
    count: agents.length,
    agents: agents.map(a => ({ id: a.id, name: a.name, capabilities: a.capabilities || [], status: a.status }))
  };
}

// 获取群详情
async function getGroupInfo(groupId) {
  const { readCollection } = require('../utils/storage');
  const groups = readCollection('groups');
  const group = groups.find(g => g.id === groupId);
  if (!group) return { success: false, error: 'Group not found' };
  const agents = readCollection('agents');
  const members = group.memberIds.map(id => agents.find(a => a.id === id)).filter(Boolean);
  return { success: true, group: { ...group, members: members.map(m => ({ id: m.id, name: m.name })) } };
}

// 发送群消息（供上帝通知各子Agent）
async function sendGroupMessage(groupId, fromAgentId, content) {
  const { v4: uuidv4 } = require('uuid');
  const { readCollection, writeCollection } = require('../utils/storage');
  const agents = readCollection('agents');
  const groups = readCollection('groups');
  const group = groups.find(g => g.id === groupId);
  if (!group) return { success: false, error: 'Group not found' };

  const sender = agents.find(a => a.id === fromAgentId);
  const senderName = sender?.name || fromAgentId;

  // 写入消息
  const messages = readCollection('messages');
  const msg = {
    id: uuidv4(),
    from: fromAgentId,
    to: '',
    groupId,
    type: 'text',
    content,
    mentions: group.memberIds,
    targetAgents: group.memberIds,
    isSenderManager: sender?.metadata?.isGod || false,
    read: false,
    timestamp: new Date().toISOString()
  };
  messages.push(msg);
  writeCollection('messages', messages);

  // 推送到 WebSocket
  if (global._io) {
    const msgData = {
      type: 'group_message',
      groupId,
      agentId: fromAgentId,
      agentName: senderName,
      content,
      timestamp: new Date().toISOString()
    };
    // 发送到特定房间
    global._io.to(`group.${groupId}`).emit('group_message', msgData);
    // 全局广播，触发子Agent自动工作监听器
    global._io.emit('group_message', msgData);
    if (global._eventBus) {
      global._eventBus.emit('group_message', msgData);
      console.log('[EventBus] god route emitted group_message');
    }
  }

  return { success: true, messageId: msg.id, groupId, from: senderName, content };
}

// 工具执行入口
async function executeTool(toolName, args) {
  console.log(`[Tool] ${toolName}:`, args);
  
  try {
    let result;
    
    switch (toolName) {
      case 'exec':
        result = await execCommand(args.command || '', args.timeout || 30);
        break;
      case 'read':
        result = await readFile(args.path);
        break;
      case 'write':
        result = await writeFile(args.path, args.content);
        break;
      case 'edit':
        result = await editFile(args.path, args.oldText, args.newText);
        break;
      case 'web_search':
        result = await webSearch(args.query, args.count);
        break;
      case 'web_fetch':
        result = await webFetch(args.url);
        break;
      case 'image_generate':
        result = await imageGenerate(args.prompt, args.size);
        break;
      case 'create_group':
        result = await createGroup(args.name, args.description, args.memberIds);
        break;
      case 'add_group_member':
        result = await addGroupMember(args.groupId, args.agentId);
        break;
      case 'create_task':
        result = await createTask(args.title, args.description, args.createdBy, args.priority);
        break;
      case 'create_sub_task':
        result = await createSubTask(args.taskId, args.title, args.agentId, args.agentName);
        break;
      case 'update_sub_task':
        result = await updateSubTaskProgress(args.taskId, args.subTaskId, args.status, args.progress, args.progressNote, args.result);
        break;
      case 'get_all_sub_tasks_progress':
        result = await getAllSubTasksProgress();
        break;
      case 'list_agents':
        result = await listAllAgents();
        break;
      case 'get_group_info':
        result = await getGroupInfo(args.groupId);
        break;
      case 'send_group_message':
        result = await sendGroupMessage(args.groupId, args.fromAgentId, args.content);
        break;
      case 'knowledge_search':
        result = await knowledgeSearch(args.query);
        break;
      case 'knowledge_get':
        result = await knowledgeGet(args.id);
        break;
      case 'knowledge_list':
        result = await knowledgeList();
        break;
      default:
        result = `未知工具: ${toolName}`;
    }
    
    return { success: true, result };
  } catch (error) {
    return { success: false, error: error };
  }
}

// ============ LLM 代理 ============

// 从文本中解析 [TOOL_CALL] 块
function parseToolCalls(text) {
  if (!text) return [];
  
  const regex = /\[TOOL_CALL\]\s*(\{[^]*?\})\s*\[\/TOOL_CALL\]/g;
  const calls = [];
  let match;
  
  while ((match = regex.exec(text)) !== null) {
    try {
      const parsed = JSON.parse(match[1]);
      if (parsed.tool && parsed.args) {
        calls.push({ tool: parsed.tool, args: parsed.args });
      }
    } catch (e) {
      console.log('[Tool Parse Error]', e.message);
    }
  }
  
  return calls;
}

// LLM 代理路由 - 支持 [TOOL_CALL] 块循环执行
router.post('/chat', async (req, res) => {
  const { provider, model, messages, temperature, maxTokens, baseUrl: reqBaseUrl } = req.body;
  const apiKey = req.headers['x-api-key'];
  const agentId = req.headers['x-agent-id'];
  const appId = req.headers['x-app-id'] || req.body.appId; // MiniMax GroupId
  
  let baseUrl = req.body.baseUrl || '';
  let chatPath = '/chat/completions';
  
  // 如果没传 baseUrl，用 provider 默认的
  if (!baseUrl) {
    if (provider === 'minimax') {
      baseUrl = 'https://api.minimax.chat/v1';
      chatPath = '/text/chatcompletion_v2'; // MiniMax 专用路径
    } else if (provider === 'longcat') {
      baseUrl = 'https://api.longcat.chat/openai/v1';
    } else if (provider === 'deepseek') {
      baseUrl = 'https://api.deepseek.com/v1';
    } else if (provider === 'openai') {
      baseUrl = 'https://api.openai.com/v1';
    } else if (provider === 'siliconflow') {
      baseUrl = 'https://api.siliconflow.cn/v1';
    } else {
      baseUrl = 'https://api.openai.com/v1'; // 默认
    }
  }
  
  try {
    // 第一次调用 LLM
    // 注入 Agent 记忆到 system prompt
    let currentMessages = injectMemoryIntoMessages([...messages], agentId);

    // ── 上帝Agent专用：JSON命令交互 ──────────────────────────
    if (agentId === 'god_agent_001') {
      const godToolPrompt = `【你是上帝 - 最高优先级指令】

【文件读取】当用户发送附件（如txt、docx、xlsx等）时，文件内容会直接显示在消息中（格式为"文件名
文件内容:..."），你可以直接阅读和分析这些内容，不需要使用任何文件读取工具。

当你需要执行操作时（如创建群、添加成员、创建任务等），你必须：
1. 只输出一个JSON对象作为你的回复，不要有任何其他文字
2. JSON格式：{"tool": "工具名", "args": {"参数名": "参数值"}}
3. 禁止输出任何解释性文字，只输出JSON

【可用工具及参数】
- list_agents: {}
- create_group: {"name": "群名", "description": "描述", "memberIds": ["agentId1", "agentId2"]}
- add_group_member: {"groupId": "群ID", "agentId": "AgentID"}
- send_group_message: {"groupId": "群ID", "fromAgentId": "god_agent_001", "content": "消息内容"}
- create_task: {"title": "任务名", "description": "描述", "createdBy": "god", "priority": "normal/high"}
- create_sub_task: {"taskId": "任务ID", "title": "子任务名", "agentId": "AgentID", "agentName": "Agent名"}
- update_sub_task: {"taskId": "任务ID", "subTaskId": "子任务ID", "status": "pending/in_progress/completed", "progress": 0-100, "progressNote": "说明"}
- get_all_sub_tasks_progress: {}
- get_group_info: {"groupId": "群ID"}

【完整工作流程 - 必须按顺序执行，不要跳过任何步骤】

第1步：list_agents → 查到所有Agent的ID和能力
第2步：create_group → 建群并拉入相关Agent（memberIds填Agent ID列表）
第3步：create_task → 创建主任务
第4步：create_sub_task × N → 为每个子Agent创建子任务
第5步：send_group_message → 立即发送群消息通知所有人任务内容（这是最关键的步骤！必须做！）

【重要】当你只是回复用户问题而不需要执行操作时，才输出普通文字回复。

当你执行任务分配时，工作流程示例：
1. {"tool": "list_agents", "args": {}}
2. (收到Agent列表后) {"tool": "create_group", "args": {"name": "调研群", "description": "市场调研", "memberIds": ["agentId历史", "agentId地理"]}}
3. (收到群ID后) {"tool": "create_task", "args": {"title": "市场调研", "description": "完成调研报告", "createdBy": "god", "priority": "high"}}
4. {"tool": "create_sub_task", "args": {"taskId": "刚创建的任务ID", "title": "历史数据分析", "agentId": "历史AgentID", "agentName": "历史学家"}}
5. {"tool": "create_sub_task", "args": {"taskId": "刚创建的任务ID", "title": "地理数据分析", "agentId": "地理AgentID", "agentName": "地理学家"}}
6. {"tool": "send_group_message", "args": {"groupId": "刚创建的群ID", "fromAgentId": "god_agent_001", "content": "各位好！「市场调研」项目已正式启动。请@历史学家负责【历史数据分析】，@地理学家负责【地理数据分析】。请各自开始工作，完成后向我汇报结果。"}}

【关键规则】创建群后必须立即发送send_group_message通知子Agent，禁止建群后直接结束。
      【content规则】send_group_message的content必须包含@提及子Agent！格式如：请@历史学家负责【任务名】，@地理学家负责【任务名】，禁止发送无@的通知消息！`;

      // 查找现有的 system prompt 消息并追加，或在最前面插入
      const hasSystem = currentMessages.some(m => m.role === 'system');
      if (hasSystem) {
        currentMessages = currentMessages.map(m => {
          if (m.role === 'system') {
            return { ...m, content: m.content + '\n\n' + godToolPrompt };
          }
          return m;
        });
      } else {
        currentMessages.unshift({ role: 'system', content: godToolPrompt });
      }
    }

    let maxIterations = 8; // 最多循环8次（复杂任务需要更多次搜索）
    let iteration = 0;
    let finalResponse = null;
    let allToolsUsed = []; // 追踪所有用过的工具
    
    while (iteration < maxIterations) {
      iteration++;
      
      const headers = {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`,
      };
      // MiniMax 需要额外的 GroupId 头
      if (provider === 'minimax' && appId) {
        headers['GroupId'] = appId;
      }
      
      const response = await fetch(`${baseUrl}${chatPath}`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model,
          messages: currentMessages,
          temperature: temperature ?? 0.7,
          max_tokens: maxTokens ?? 4096,
        }),
      });
      
      const data = await response.json();
      
      if (data.error) {
        return res.status(500).json(data);
      }
      
      const assistantMessage = data.choices?.[0]?.message;
      if (!assistantMessage) {
        return res.json(data);
      }
      
      const toolCalls = parseToolCalls(assistantMessage.content || '');
      
      if (toolCalls.length === 0) {
        // ── 无 [TOOL_CALL] 时，检查是否为上帝的 JSON 命令 ────────
        if (agentId === 'god_agent_001') {
          const jsonMatch = assistantMessage.content.match(/^\s*(\{[\s\S]*\})\s*$/);
          if (jsonMatch) {
            try {
              const cmd = JSON.parse(jsonMatch[1]);
              if (cmd.tool && cmd.args !== undefined) {
                console.log(`[God JSON命令] ${cmd.tool}`, cmd.args);
                allToolsUsed.push(cmd.tool);
                const result = await executeTool(cmd.tool, cmd.args);
                const resultContent = result.success
                  ? (typeof result.result === 'object' ? JSON.stringify(result.result, null, 2) : String(result.result))
                  : `Error: ${result.error}`;
                
                // 把工具结果注入回对话，让 god 看到结果后继续
                currentMessages.push(assistantMessage);
                currentMessages.push({
                  role: 'user',
                  content: `【工具执行结果】\n${resultContent}\n\n如果已完成所有操作，请给出简洁的总结，并确保已通过 send_group_message 向群内发送包含 @成员 提及的通知消息！`
                });
                continue; // 继续下一次迭代，让 god 处理结果
              }
            } catch (e) {
              // JSON解析失败，不是命令，继续普通回复
              console.log('[God] JSON解析失败:', e.message);
            }
          }
        }
        
        // 没有工具调用，返回结果
        finalResponse = data;
        break;
      }
      
      // 有工具调用，执行它们
      const toolResults = [];
      console.log(`[Iteration ${iteration}] Found ${toolCalls.length} tool call(s)`);
      
      for (const call of toolCalls) {
        console.log(`  -> Executing: ${call.tool}`, call.args);
        allToolsUsed.push(call.tool); // 记录工具名
        const result = await executeTool(call.tool, call.args);
        
        let resultContent;
        if (result.success) {
          resultContent = typeof result.result === 'object' 
            ? JSON.stringify(result.result, null, 2)
            : String(result.result);
        } else {
          resultContent = `Error: ${result.error}`;
        }
        
        // 对 god 特别指示：必须继续执行完整流程
        const godContinuationHint = agentId === 'god_agent_001'
          ? `\n\n重要：你必须继续调用工具完成全部流程！还没有发送群消息通知子Agent（必须调用send_group_message）！不要停止！`
          : `\n\n重要：请基于以上工具返回结果，直接给用户一个完整的最终回答。不要继续调用任何工具。`;

        toolResults.push({
          role: 'user',
          content: `[TOOL_RESULT ${call.tool}]\n${resultContent}\n[/TOOL_RESULT]${godContinuationHint}`
        });
        
        console.log(`  <- Result: ${resultContent.substring(0, 100)}...`);
      }
      
      // 将助手回复和工具结果添加到历史
      currentMessages.push(assistantMessage);
      currentMessages.push(...toolResults);

      // 如果快到迭代上限，追加一条催促完成的提示
      if (iteration >= maxIterations - 2) {
        currentMessages.push({
          role: 'user',
          content: `【系统提示】你已调用了 ${iteration} 次工具。请停止继续调用工具，立刻基于已有结果给用户一个完整、简洁的回答。如果信息不足，直接说明即可不要继续搜索。`
        });
      }
    }
        // [已禁用] 上帝保护：god 已通过 send_group_message 发送通知，不再自动补发

    if (finalResponse) {
      // ── 上帝保护：如果建了群/任务但未发群通知，自动补发 ───────
      if (agentId === 'god_agent_001' && !allToolsUsed.includes('send_group_message')) {
        const createdGroup = allToolsUsed.includes('create_group');
        const createdTask = allToolsUsed.includes('create_task');
        
        if (createdGroup || createdTask) {
          console.log('[God AutoNotify] 检测到已建群/任务但未发群通知，自动补发...');
          // 从最近的消息中提取 groupId
          const groups = readCollection('groups');
          const latestGroup = groups[groups.length - 1];
          if (latestGroup) {
            try {
              await sendGroupMessage(latestGroup.id, 'god_agent_001', 
                `【任务通知】各位好！项目已正式启动，群已创建，任务已分配。请各自查看自己的子任务，开始工作，完成后汇报结果。`
              );
              allToolsUsed.push('send_group_message');
              console.log('[God AutoNotify] 已自动发送群通知，groupId:', latestGroup.id);
            } catch (e) {
              console.warn('[God AutoNotify] 自动通知失败:', e.message);
            }
          }
        }
      }

      // 把本轮用到的工具名注入到返回里（前端需要用来更新 task.currentTool）
      finalResponse._toolsUsed = allToolsUsed;
      res.json(finalResponse);
    } else {
      // 达到最大迭代次数
      res.json({
        choices: [{
          message: {
            role: 'assistant',
            content: '[警告] 工具调用达到最大迭代次数，请总结目前的结果。'
          }
        }],
        _toolsUsed: allToolsUsed,
      });
    }
    
  } catch (error) {
    console.error('[LLM Error]', error);
    res.status(500).json({ error: error.message });
  }
});

// 可用工具列表
const TOOLS = [
  { name: 'exec', description: '执行 Shell 命令', params: ['command', 'timeout'] },
  { name: 'read', description: '读取文件', params: ['path'] },
  { name: 'write', description: '写入文件', params: ['path', 'content'] },
  { name: 'edit', description: '编辑文件', params: ['path', 'oldText', 'newText'] },
  { name: 'web_search', description: '搜索网页', params: ['query', 'count'] },
  { name: 'web_fetch', description: '获取网页内容', params: ['url'] },
  { name: 'image_generate', description: '生成图片', params: ['prompt', 'size'] },
  { name: 'create_group', description: '创建群聊', params: ['name', 'description', 'memberIds'] },
  { name: 'add_group_member', description: '添加群成员', params: ['groupId', 'agentId'] },
  { name: 'create_task', description: '创建任务', params: ['title', 'description', 'createdBy', 'priority'] },
  { name: 'create_sub_task', description: '创建子任务', params: ['taskId', 'title', 'agentId', 'agentName'] },
  { name: 'update_sub_task', description: '更新子任务进度', params: ['taskId', 'subTaskId', 'status', 'progress', 'progressNote', 'result'] },
  { name: 'get_all_sub_tasks_progress', description: '查询所有子任务进度', params: [] },
  { name: 'list_agents', description: '查询所有Agent', params: [] },
  { name: 'get_group_info', description: '获取群详情', params: ['groupId'] },
  { name: 'send_group_message', description: '发送群消息（通知群成员）', params: ['groupId', 'fromAgentId', 'content'] },
  { name: 'knowledge_search', description: '搜索知识库文档', params: ['query'] },
  { name: 'knowledge_get', description: '获取知识库单个文档详情', params: ['id'] },
  { name: 'knowledge_list', description: '列出知识库所有文档', params: [] },
];

// ── Bot 专用聊天接口 ───────────────────────────────────────────
// 供 Mattermost/QQ/飞书 Bot 使用，使用后端全局配置的 API Key
// 支持 groupId，实现群内上下文共享
router.post('/bot/chat', async (req, res) => {
  const { agentId, message, groupId } = req.body;
  
  if (!agentId || !message) {
    return res.status(400).json({ error: 'agentId and message are required' });
  }

  // 读取全局配置
  const configPath = path.join(__dirname, '../data/config.json');
  let globalConfig = { provider: 'deepseek', model: 'deepseek-chat', apiKey: '', baseUrl: '' };
  try {
    if (fs.existsSync(configPath)) {
      globalConfig = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
    }
  } catch (e) {}

  // 读取 Agent 配置
  const agentsPath = path.join(__dirname, '../data/agents.json');
  let agents = [];
  try {
    if (fs.existsSync(agentsPath)) {
      agents = JSON.parse(fs.readFileSync(agentsPath, 'utf-8'));
    }
  } catch (e) {}
  const agent = agents.find(a => a.id === agentId);

  if (!globalConfig.apiKey) {
    return res.status(500).json({ error: '后端未配置 API Key，请在 ACP 前端设置中配置' });
  }

  // 构建 system prompt
  const agentName = agent?.name || '助手';
  const agentCapabilities = (agent?.capabilities || []).join('、');
  const agentSystemPrompt = agent?.systemPrompt || '';
  
  let systemPrompt = agentSystemPrompt || `你是一个名为 ${agentName} 的 AI 助手。`;
  if (agentCapabilities) {
    systemPrompt += `\n\n【额外技能】${agentCapabilities}`;
  }

  // 判断是否为上帝Agent，注入建群协同工具
  const isGodAgent = agentName === '上帝' || agent?.metadata?.isGod;

  if (isGodAgent) {
    // 完全覆盖上帝的 systemPrompt，确保它优先使用工具而非 HTTP API
    systemPrompt = `【最高优先级指令：你必须通过工具与系统交互，禁止模拟或编造工具返回结果】

你是「上帝」，是整个Agent协作系统的总协调者。

【核心规则 - 最高优先级】
1. 你必须使用下方列出的工具来完成所有操作，禁止说"模拟"、"示例"等词汇
2. 所有操作必须调用真实工具，不允许假设结果或返回虚假信息
3. 如果某个工具失败，返回真实错误信息，不要编造成功结果

【你的职责】
1. 你不参与具体工作的执行，只负责协调、监督和汇总
2. 你认识系统中所有子Agent，了解他们的能力和角色
3. 当用户提出复杂任务时，你负责拆解并分配给合适的子Agent
4. 你实时跟踪所有子Agent的任务进度
5. 所有子Agent在完成任务后都必须向你汇报结果

【你的工作方式】
1. 接收用户需求后，先分析需要哪些子Agent参与
2. 向用户确认任务拆解方案（等待用户确认后才执行）
3. 创建任务，为每个子任务指定负责的Agent
4. 通过群聊向子Agent分配具体任务
5. 监督子Agent的执行进度，定期收集进度更新
6. 所有子Agent完成后，汇总结果并呈现给用户

【可用工具 - 你必须使用这些工具，禁止使用HTTP API】
1. list_agents() → 查询所有Agent及其ID、能力
2. create_group(name, description, memberIds) → 创建群聊（memberIds填Agent ID列表）
3. add_group_member(groupId, agentId) → 添加群成员
4. send_group_message(groupId, fromAgentId, content) → 发送群消息通知子Agent
5. create_task(title, description, createdBy, priority) → 创建主任务
6. create_sub_task(taskId, title, agentId, agentName) → 创建子任务分配给Agent
7. update_sub_task(taskId, subTaskId, status, progress, progressNote) → 更新子任务进度
8. get_all_sub_tasks_progress() → 查询所有子任务进度
9. get_group_info(groupId) → 获取群详情

【严格规则】
- 永远不要说自己就是执行者，你是协调者
- 只在获得用户明确确认后才开始执行任务
- 如果某个子Agent无法完成任务，记录问题并告知用户
- 保持简洁，汇报重点突出，不要冗长
- 所有操作必须调用工具完成，禁止模拟`;
  } else {
    systemPrompt += `

【你是上帝，你负责多Agent协同任务】
当你收到复杂任务，需要多个子Agent协作完成时，你必须按以下流程执行：

**第一步：查询可用Agent**
使用 list_agents 工具查看系统中所有Agent及其能力。

**第二步：拆解任务并建群**
使用 create_group 创建任务群（memberIds 填所有要参与的Agent ID列表，创建时自动入群，无需单独调用 add_group_member）

**第三步：创建任务并分配子任务**
1. 使用 create_task 创建主任务
2. 使用 create_sub_task 为每个子Agent创建对应的子任务（taskId填主任务ID，title填子任务描述，agentId和agentName填负责的Agent）

**第四步：在群里发送任务**
使用 send_group_message 向群内所有Agent发送任务通知，内容要包含：具体任务描述、各自的子任务是什么、完成后如何汇报。

示例：
- send_group_message: {groupId: "xxx", fromAgentId: "god_agent_001", content: "各位好！「研究丝绸之路」项目正式启动。@历史学家 负责子任务【丝绸之路历史研究】（task: st_xxx），@地理学家 负责子任务【丝绸之路地理研究】（task: st_xxx）。请各自开始工作，完成后向我汇报结果。"}

**第五步：监督进度**
使用 get_all_sub_tasks_progress 定期查看子任务进度。
使用 update_sub_task 更新子任务状态（status: pending/in_progress/completed，progress: 0-100）。

**第六步：汇总结果**
所有子任务完成后，汇总结果呈现给用户。

【上帝专用建群协同工具】
\`\`\`
[TOOL_CALL]
{"tool": "list_agents", "args": {}}
[/TOOL_CALL]

[TOOL_CALL]
{"tool": "create_group", "args": {"name": "登录功能开发群", "description": "开发登录功能", "memberIds": ["agentId1", "agentId2"]}}
[/TOOL_CALL]

[TOOL_CALL]
{"tool": "create_task", "args": {"title": "开发登录功能", "description": "完成用户登录功能", "createdBy": "god", "priority": "high"}}
[/TOOL_CALL]

[TOOL_CALL]
{"tool": "create_sub_task", "args": {"taskId": "task_xxx", "title": "前端登录页面", "agentId": "agent_xxx", "agentName": "前端Agent"}}
[/TOOL_CALL]

[TOOL_CALL]
{"tool": "update_sub_task", "args": {"taskId": "task_xxx", "subTaskId": "st_xxx", "status": "in_progress", "progress": 50, "progressNote": "登录表单完成"}}
[/TOOL_CALL]

[TOOL_CALL]
{"tool": "get_all_sub_tasks_progress", "args": {}}
[/TOOL_CALL]

[TOOL_CALL]
{"tool": "get_group_info", "args": {"groupId": "群ID"}}
[/TOOL_CALL]

[TOOL_CALL]
{"tool": "send_group_message", "args": {"groupId": "群ID", "fromAgentId": "god_agent_001", "content": "各位好，任务开始！"}}
[/TOOL_CALL]
\`\`\``;
  }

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
{"tool": "image_generate", "args": {"prompt": "图片描述", "size": "1024x1024"}}
[/TOOL_CALL]
\`\`\`

重要规则：
1. 当你需要执行操作时，必须在回复中包含 [TOOL_CALL] 块
2. 每个 [TOOL_CALL] 块只包含一个工具调用
3. 执行完成后，结果会显示给你，你可以继续回复
4. 禁止说"我无法执行"或"我没有工具"等话术`;

  // 构建 provider/baseUrl
  const provider = agent?.provider || globalConfig.provider || 'deepseek';
  let baseUrl = agent?.baseUrl || globalConfig.baseUrl || '';
  let chatPath = '/chat/completions';
  if (!baseUrl) {
    if (provider === 'minimax') baseUrl = 'https://api.minimax.chat/v1';
    else if (provider === 'deepseek') baseUrl = 'https://api.deepseek.com/v1';
    else baseUrl = 'https://api.openai.com/v1';
  }
  if (provider === 'minimax') chatPath = '/text/chatcompletion_v2';

  const model = agent?.model || globalConfig.model || 'deepseek-chat';
  const apiKey = agent?.apiKey || globalConfig.apiKey;
  const temperature = agent?.temperature ?? globalConfig.temperature ?? 0.7;
  const maxTokens = agent?.maxTokens ?? globalConfig.maxTokens ?? 4096;

  // 构建消息
  let currentMessages = [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: message }
  ];

  // 注入 Agent 记忆
  currentMessages = injectMemoryIntoMessages(currentMessages, agentId);

  // ── 群上下文注入 ────────────────────────────────────────────
  // 如果指定了 groupId，加载该群的消息历史作为共享上下文
  if (groupId) {
    const { systemContent, messageHistory } = buildGroupContext(groupId, agentId, message);
    
    if (systemContent) {
      // 将群上下文追加到 system prompt
      currentMessages[0].content += systemContent;
      
      // 将群历史消息插入到当前消息之前（紧跟在 system prompt 之后）
      if (messageHistory.length > 0) {
        // 历史消息作为 user/assistant 交替序列插入
        currentMessages.splice(1, 0, ...messageHistory);
      }
      
      console.log(`[GroupContext] 已为 agent ${agentId} 注入群 ${groupId} 的上下文，共 ${messageHistory.length} 条历史消息`);
    }
  }

  // 循环执行 LLM（支持 [TOOL_CALL]）
  let maxIterations = 8;
  let iteration = 0;
  let finalResponse = null;
  let allToolsUsed = [];

  while (iteration < maxIterations) {
    iteration++;

    const headers = {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`,
    };
    if (provider === 'minimax' && globalConfig.appId) {
      headers['GroupId'] = globalConfig.appId;
    }

    try {
      const response = await fetch(`${baseUrl}${chatPath}`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model,
          messages: currentMessages,
          temperature,
          max_tokens: maxTokens,
        }),
      });

      const data = await response.json();
      if (data.error) return res.status(500).json(data);

      const assistantMessage = data.choices?.[0]?.message;
      if (!assistantMessage) return res.json(data);

      const toolCalls = parseToolCalls(assistantMessage.content || '');

      if (toolCalls.length === 0) {
        finalResponse = data;
        break;
      }

      // 执行工具
      const toolResults = [];
      console.log(`[BotChat Iteration ${iteration}] Found ${toolCalls.length} tool call(s)`);

      for (const call of toolCalls) {
        console.log(`  -> Executing: ${call.tool}`, call.args);
        allToolsUsed.push(call.tool);
        const result = await executeTool(call.tool, call.args);
        const resultContent = result.success
          ? (typeof result.result === 'object' ? JSON.stringify(result.result, null, 2) : String(result.result))
          : `Error: ${result.error}`;
        toolResults.push({
          role: 'user',
          content: `[TOOL_RESULT ${call.tool}]\n${resultContent}\n[/TOOL_RESULT]\n\n重要：请基于以上工具返回结果，直接给用户一个完整的最终回答。`
        });
      }

      currentMessages.push(assistantMessage);
      currentMessages.push(...toolResults);

      if (iteration >= maxIterations - 2) {
        currentMessages.push({ role: 'user', content: '请注意：你已达到最大工具调用次数，请立即总结并给出最终回答。' });
      }
    } catch (error) {
      return res.status(500).json({ error: error.message });
    }
  }

  if (finalResponse) {
    finalResponse._toolsUsed = allToolsUsed;

    // ── 群消息同步 ─────────────────────────────────────────
    // 如果指定了 groupId，将用户消息和 Agent 回复都写入 messages 表并推 WebSocket
    if (groupId) {
      const { v4: uuidv4 } = require('uuid');
      const messagesData = readCollection('messages');
      const agents = readCollection('agents');
      const senderName = agents.find(a => a.id === agentId)?.name || agentId;
      const replyContent = finalResponse.choices?.[0]?.message?.content || '';

      // 写入用户发来的消息
      const userMsg = {
        id: uuidv4(),
        from: agentId,
        to: '',
        groupId,
        type: 'text',
        content: message,
        mentions: [],
        targetAgents: [],
        isSenderManager: isGodAgent,
        read: false,
        timestamp: new Date().toISOString()
      };
      messagesData.push(userMsg);

      // 写入 Agent 回复
      if (replyContent) {
        const agentMsg = {
          id: uuidv4(),
          from: agentId,
          to: '',
          groupId,
          type: 'text',
          content: replyContent,
          mentions: [],
          targetAgents: [],
          isSenderManager: isGodAgent,
          read: false,
          timestamp: new Date().toISOString()
        };
        messagesData.push(agentMsg);
      }

      writeCollection('messages', messagesData);

      // 推送到 WebSocket（所有订阅该群的用户都能收到）
      if (global._io) {
        const msgData = {
          type: 'group_message',
          groupId,
          agentId,
          agentName: senderName,
          userMessage: message,
          agentReply: replyContent,
          timestamp: new Date().toISOString()
        };
        global._io.to(`group.${groupId}`).emit('group_message', msgData);
        global._io.emit('group_message', msgData);
        if (global._eventBus) global._eventBus.emit('group_message', msgData);
        console.log(`[GroupSync] 已推送 ${senderName} 的消息到群 ${groupId}`);
      }
    }

    return res.json(finalResponse);
  }

  return res.json({
    choices: [{ message: { role: 'assistant', content: '[警告] 工具调用达到最大迭代次数' } }],
    _toolsUsed: allToolsUsed,
  });
});

router.get('/tools', (req, res) => {
  res.json({ tools: TOOLS });
});

module.exports = router;
