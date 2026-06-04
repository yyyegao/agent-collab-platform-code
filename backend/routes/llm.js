const express = require('express');
const router = express.Router();
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const https = require('https');
const http = require('http');
const { readCollection } = require('../utils/storage');
// ============ 上帝独占工具白名单（2026-06-04）============
const GOD_ONLY_TOOLS = new Set([
  'list_agents',
  'create_group',
  'add_group_member',
  'get_group_info',
  'send_group_message',
  'send_private_message',
  'create_task',
  'create_sub_task',
  'update_sub_task',
  'get_all_sub_tasks_progress',
]);


const pipelineMod = require('../utils/pipeline');
const EventEmitter = require('events');
const eventBus = global._eventBus || new EventEmitter();
if (!global._eventBus) global._eventBus = eventBus;
eventBus.setMaxListeners(100);


// ============ 思考块过滤（2026-06-03 修复）============
// MiniMax M3 默认 thinking 模式会输出<think>...</think> 块，前端显示成乱码
// 出口前统一剥掉，保留干净内容
function stripThinkBlocks(text) {
  if (!text) return text;
  // 剥 <answer>...</answer> 块（minimax 有时包在 answer 里）
  let s = text;
  // <think>...</think> 多行
  s = s.replace(/<think>[\s\S]*?<\/think>/g, '');
  // <thinking>...</thinking>
  s = s.replace(/<thinking>[\s\S]*?<\/thinking>/g, '');
  // 开头/结尾的 <answer> 标签
  s = s.replace(/<\/?answer>/g, '');
  // 残留的多余换行（前导/尾随）
  s = s.replace(/^\s*\n+/, '').replace(/\n+\s*$/, '').trim();
  return s;
}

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
  // ✨ 修复：拒绝空名字/空成员（之前产生 15 个"新群组"脏数据）
  if (!name || !name.trim()) {
    return { success: false, error: 'group name 不能为空（请传入有意义的群名）' };
  }
  if (!memberIds || !Array.isArray(memberIds) || memberIds.length < 2) {
    return { success: false, error: 'memberIds 必须是至少 2 个 agent ID 的数组（群聊至少需要 2 个成员）' };
  }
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


const pipelineMod = require('../utils/pipeline');
const EventEmitter = require('events');
const eventBus = global._eventBus || new EventEmitter();
if (!global._eventBus) global._eventBus = eventBus;
eventBus.setMaxListeners(100);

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


const pipelineMod = require('../utils/pipeline');
const EventEmitter = require('events');
const eventBus = global._eventBus || new EventEmitter();
if (!global._eventBus) global._eventBus = eventBus;
eventBus.setMaxListeners(100);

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


const pipelineMod = require('../utils/pipeline');
const EventEmitter = require('events');
const eventBus = global._eventBus || new EventEmitter();
if (!global._eventBus) global._eventBus = eventBus;
eventBus.setMaxListeners(100);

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

// 私密消息给单个Agent（真协作核心）
async function sendPrivateMessage(toAgentId, fromAgentId, content, context = '') {
  const { v4: uuidv4 } = require('uuid');
  const { readCollection, writeCollection } = require('../utils/storage');
  const agents = readCollection('agents');
  
  const toAgent = agents.find(a => a.id === toAgentId);
  if (!toAgent) return { success: false, error: 'Target agent not found' };
  
  const fromAgent = agents.find(a => a.id === fromAgentId);
  const fromName = fromAgent?.name || fromAgentId;
  const toName = toAgent.name;

  // 写入消息（私密 to 字段）
  const messages = readCollection('messages');
  const msg = {
    id: uuidv4(),
    from: fromAgentId,
    to: toAgentId,  // 私密：只发给这个Agent
    groupId: '',
    type: 'text',
    content: context ? `${context}\n\n---\n\n${content}` : content,
    mentions: [toAgentId],
    targetAgents: [toAgentId],
    isSenderManager: fromAgent?.metadata?.isGod || false,
    read: false,
    timestamp: new Date().toISOString()
  };
  messages.push(msg);
  writeCollection('messages', messages);

  // 推送 WebSocket（只通知目标Agent）
  if (global._io) {
    const msgData = {
      type: 'private_message',
      toAgentId,
      agentId: fromAgentId,
      agentName: fromName,
      content: msg.content,
      timestamp: new Date().toISOString()
    };
    global._io.to(`agent.${toAgentId}`).emit('private_message', msgData);
    global._io.emit('private_message', msgData);
    if (global._eventBus) {
      global._eventBus.emit('private_message', msgData);
    }
  }

  console.log(`[PrivateMessage] ${fromName} → ${toName}: ${content.substring(0, 50)}...`);
  return { success: true, messageId: msg.id, to: toName };
}

// 工具执行入口
// ============ Pipeline 流水线（2026-06-04 新增）============
async function dispatchPipeline(taskTitle, steps, createdBy) {
  if (!Array.isArray(steps) || steps.length === 0) {
    return { success: false, error: 'steps 必须是非空数组' };
  }
  const result = pipelineMod.createPipeline(taskTitle, createdBy, steps);
  if (result.error) return { success: false, error: result.error };
  console.log(`[Pipeline] 创建流水线 ${result.id} 任务="${taskTitle}" 共${steps.length}步`);
  setTimeout(() => {
    eventBus.emit('pipeline_dispatch', { pipelineId: result.id, stepIndex: 0 });
  }, 200);
  return {
    success: true,
    pipelineId: result.id,
    taskTitle,
    totalSteps: steps.length,
    firstStep: { agentName: steps[0].agentName, prompt: steps[0].prompt },
  };
}

function getPipelineStatus(pipelineId) {
  const p = pipelineMod.getPipeline(pipelineId);
  if (!p) return { success: false, error: '流水线不存在' };
  return {
    success: true,
    pipelineId,
    status: p.status,
    currentStep: p.currentStep,
    totalSteps: p.steps.length,
    steps: p.steps.map((s, i) => ({
      index: i,
      agentName: s.agentName,
      status: s.status,
      result: s.result?.substring(0, 200) || null,
    })),
    finalSummary: p.finalSummary,
  };
}

async function triggerPipelineStep(pipelineId, stepIndex) {
  const p = pipelineMod.getPipeline(pipelineId);
  if (!p || p.status === 'completed' || p.status === 'failed') return;
  if (stepIndex >= p.steps.length) {
    const summary = buildPipelineSummary(p);
    pipelineMod.finishPipeline(pipelineId, summary);
    notifyGodOfPipelineCompletion(p, summary);
    await wakeGodWithPipelineSummary(p, summary);
    if (global._io) global._io.emit('pipeline_completed', { pipelineId, summary });
    return;
  }
  const step = p.steps[stepIndex];
  console.log(`[Pipeline] 触发 ${pipelineId} step ${stepIndex} (${step.agentName})`);
  pipelineMod.startStep(pipelineId, stepIndex);
  try {
    const reply = await callSubAgentForPipeline(step.agentId, step.prompt, step.context || '');
    pipelineMod.completeCurrentStep(pipelineId, reply);
    setTimeout(() => {
      eventBus.emit('pipeline_dispatch', { pipelineId, stepIndex: stepIndex + 1 });
    }, 500);
  } catch (e) {
    pipelineMod.failCurrentStep(pipelineId, e.message);
    notifyGodOfPipelineCompletion(p, `流水线失败：${e.message}`);
  }
}

async function callSubAgentForPipeline(agentId, prompt, context) {
  const agentsPath = path.join(__dirname, '../data/agents.json');
  const agents = JSON.parse(fs.readFileSync(agentsPath, 'utf-8'));
  const agent = agents.find(a => a.id === agentId);
  if (!agent) throw new Error(`Agent ${agentId} 不存在`);

  const systemPrompt = agent.systemPrompt || `你是一个名为 ${agent.name} 的 AI 助手。`;
  // ✨ 修复 #2：子 agent 在流水线中加载自己的 MEMORY.md 和最近对话
  let messages = injectMemoryIntoMessages(
    [{ role: 'system', content: systemPrompt }],
    agentId
  );

  if (context) {
    messages.push({
      role: 'user',
      content: `【上游协作结果（请基于此继续你的工作）】\n${context}\n\n【你的任务】\n${prompt}\n\n请专注于你自己的专业领域，给出高质量的分析或结果。完成后用简洁的语言回复。`,
    });
  } else {
    messages.push({
      role: 'user',
      content: `【任务】\n${prompt}\n\n请专注于你自己的专业领域，给出高质量的分析或结果。完成后用简洁的语言回复。`,
    });
  }

  const provider = agent.provider || 'longcat';
  let baseUrl = agent.baseUrl || '';
  if (!baseUrl) {
    if (provider === 'longcat') baseUrl = 'https://api.longcat.chat/v1';
    else if (provider === 'deepseek') baseUrl = 'https://api.deepseek.com/v1';
    else if (provider === 'minimax') baseUrl = 'https://api.minimaxi.com/v1';
    else baseUrl = 'https://api.longcat.chat/v1';
  }
  const chatPath = provider === 'minimax' ? '/text/chatcompletion_v2' : '/chat/completions';
  const apiKey = agent.apiKey || '';

  const body = JSON.stringify({
    model: agent.model || 'LongCat-Flash-Chat',
    messages,
    max_tokens: 2048,
    temperature: 0.7,
  });

  const urlObj = new URL(baseUrl + chatPath);
  const options = {
    hostname: urlObj.hostname,
    port: urlObj.port || (urlObj.protocol === 'https:' ? 443 : 80),
    path: urlObj.pathname,
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`,
      'Content-Length': Buffer.byteLength(body),
    },
  };

  return new Promise((resolve, reject) => {
    const req = (urlObj.protocol === 'https:' ? require('https') : require('http'))
      .request(options, (res) => {
        let data = '';
        res.on('data', (chunk) => data += chunk);
        res.on('end', () => {
          try {
            const result = JSON.parse(data);
            if (result.choices?.[0]?.message?.content) {
              resolve(result.choices[0].message.content);
            } else if (result.choices?.[0]?.message?.reasoning_content) {
              resolve(result.choices[0].message.reasoning_content);
            } else {
              reject(new Error(`LLM 返回格式异常: ${data.substring(0, 200)}`));
            }
          } catch (e) {
            reject(new Error(`解析 LLM 响应失败: ${e.message}`));
          }
        });
      });
    req.on('error', (e) => reject(new Error(`LLM 请求失败: ${e.message}`)));
    req.write(body);
    req.end();
  });
}

function buildPipelineSummary(p) {
  let s = `# 流水线完成报告\n\n`;
  s += `**任务**: ${p.taskTitle}\n`;
  s += `**总步数**: ${p.steps.length}\n\n`;
  s += `---\n\n`;
  p.steps.forEach((step, idx) => {
    s += `## 第 ${idx + 1} 步：${step.agentName}\n\n`;
    if (step.status === 'completed' && step.result) {
      s += step.result + '\n\n';
    } else if (step.status === 'failed') {
      s += `❌ 失败：${step.error}\n\n`;
    } else {
      s += `⏳ 状态：${step.status}\n\n`;
    }
  });
  return s;
}

async function notifyGodOfPipelineCompletion(pipeline, summary) {
  try {
    const messagesPath = path.join(__dirname, '../data/messages.json');
    let msgs = [];
    if (fs.existsSync(messagesPath)) msgs = JSON.parse(fs.readFileSync(messagesPath, 'utf-8'));
    msgs.push({
      id: `msg_${Date.now()}`,
      from: 'pipeline_system',
      to: 'god_agent_001',
      type: 'pipeline_completion',
      pipelineId: pipeline.id,
      content: summary,
      timestamp: Date.now(),
    });
    fs.writeFileSync(messagesPath, JSON.stringify(msgs, null, 2));
  } catch (e) {
    console.error('[Pipeline] 通知上帝失败:', e.message);
  }
}

async function wakeGodWithPipelineSummary(pipeline, summary) {
  try {
    const userPrompt = `【系统通知：流水线已完成】\n\n任务：${pipeline.taskTitle}\n流水线 ID：${pipeline.id}\n完成步数：${pipeline.steps.length}\n\n完整结果汇总：\n${summary}\n\n请基于以上结果，用自然、友好的语言给用户呈现最终的完整报告。包括：\n1. 简要说明任务完成情况\n2. 提炼各步的关键发现\n3. 给出综合结论\n\n请用中文回复。`;
    const port = process.env.PORT || 3001;
    const body = JSON.stringify({ agentId: 'god_agent_001', message: userPrompt });
    const options = {
      hostname: '127.0.0.1',
      port,
      path: '/api/llm/chat',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
        'x-agent-id': 'god_agent_001',
      },
    };
    return new Promise((resolve) => {
      const req = require('http').request(options, (res) => {
        let data = '';
        res.on('data', chunk => data += chunk);
        res.on('end', () => {
          try {
            const result = JSON.parse(data);
            const reply = result.choices?.[0]?.message?.content || result.reply || '(无回复)';
            console.log(`[Pipeline] 上帝回复用户: ${reply.substring(0, 100)}...`);
            const messagesPath = path.join(__dirname, '../data/messages.json');
            let msgs = [];
            if (fs.existsSync(messagesPath)) msgs = JSON.parse(fs.readFileSync(messagesPath, 'utf-8'));
            msgs.push({
              id: `msg_${Date.now()}`,
              from: 'god_agent_001',
              to: 'user',
              type: 'pipeline_summary',
              pipelineId: pipeline.id,
              content: reply,
              timestamp: Date.now(),
            });
            fs.writeFileSync(messagesPath, JSON.stringify(msgs, null, 2));
            if (global._io) global._io.emit('god_reply', { pipelineId: pipeline.id, reply });
          } catch (e) {
            console.error('[Pipeline] 解析上帝回复失败:', e.message);
          }
          resolve();
        });
      });
      req.on('error', (e) => {
        console.error('[Pipeline] 唤醒上帝失败:', e.message);
        resolve();
      });
      req.write(body);
      req.end();
    });
  } catch (e) {
    console.error('[Pipeline] wakeGod 异常:', e.message);
  }
}

async function executeTool(toolName, args, agentId = null) {
  // 2026-06-04 权限校验：上帝独占工具只能由上帝调用
  if (GOD_ONLY_TOOLS.has(toolName)) {
    const isGod = agentId === 'god_agent_001' || agentId === '上帝'
                  || (typeof agentId === 'string' && agentId.startsWith('god_'));
    if (!isGod) {
      // 进一步读 agents.json 看 metadata.isGod
      try {
        const agents = JSON.parse(fs.readFileSync(path.join(__dirname, '../data/agents.json'), 'utf-8'));
        const a = agents.find(x => x.id === agentId);
        if (a && a.metadata && a.metadata.isGod) {
          // OK
        } else {
          return { success: false, error: `⛔ 权限拒绝：${toolName} 是上帝独占工具，只有上帝 (god_agent_001) 可以调用。` };
        }
      } catch (e) {
        return { success: false, error: `⛔ 权限拒绝：${toolName} 是上帝独占工具。` };
      }
    }
  }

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
      case 'send_private_message':
        result = await sendPrivateMessage(args.toAgentId, args.fromAgentId, args.content, args.context);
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
  
  const calls = [];
  
  // 1. 先找 [TOOL_CALL]...[/TOOL_CALL] 块
  const wrappedRegex = /\[TOOL_CALL\]\s*(\{[^]*?\})\s*\[\/TOOL_CALL\]/g;
  let match;
  while ((match = wrappedRegex.exec(text)) !== null) {
    try {
      const parsed = JSON.parse(match[1]);
      if (parsed.tool && parsed.args !== undefined) {
        calls.push({ tool: parsed.tool, args: parsed.args });
      }
    } catch (e) {
      console.log('[Tool Parse Error]', e.message);
    }
  }
  
  // 2. 找所有可能的 JSON 对象（支持嵌套）
  // 使用平衡括号算法：找到 { 开始，然后找到对应的 }
  function findAllJsonObjects(str) {
    const results = [];
    let depth = 0;
    let start = -1;
    let inString = false;
    let escape = false;
    
    for (let i = 0; i < str.length; i++) {
      const char = str[i];
      
      if (escape) {
        escape = false;
        continue;
      }
      
      if (char === '\\') {
        escape = true;
        continue;
      }
      
      if (char === '"') {
        inString = !inString;
        continue;
      }
      
      if (inString) continue;
      
      if (char === '{') {
        if (depth === 0) start = i;
        depth++;
      } else if (char === '}') {
        depth--;
        if (depth === 0 && start !== -1) {
          results.push(str.substring(start, i + 1));
          start = -1;
        }
      }
    }
    return results;
  }
  
  // 修复 JSON 字符串中的非法控制字符（如原始换行符）
  function fixJsonControlChars(jsonStr) {
    // 替换字符串值中的原始换行符、退格符等为转义序列
    let result = '';
    let inString = false;
    let escape = false;
    
    for (let i = 0; i < jsonStr.length; i++) {
      const char = jsonStr[i];
      
      if (escape) {
        result += char;
        escape = false;
        continue;
      }
      
      if (char === '\\') {
        result += char;
        escape = true;
        continue;
      }
      
      if (char === '"') {
        result += char;
        inString = !inString;
        continue;
      }
      
      if (inString) {
        // 在字符串内部，处理控制字符
        if (char === '\n') {
          result += '\\n';
        } else if (char === '\r') {
          result += '\\r';
        } else if (char === '\t') {
          result += '\\t';
        } else if (char === '\b') {
          result += '\\b';
        } else if (char === '\f') {
          result += '\\f';
        } else if (char.charCodeAt(0) < 32) {
          // 其他控制字符转为 Unicode 转义
          result += '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0');
        } else {
          result += char;
        }
      } else {
        result += char;
      }
    }
    return result;
  }
  
  // 尝试解析每个找到的 JSON 对象
  for (const jsonStr of findAllJsonObjects(text)) {
    try {
      // 先修复 JSON 中的非法控制字符（如原始换行符）
      const fixedJson = fixJsonControlChars(jsonStr);
      const parsed = JSON.parse(fixedJson);
      if (parsed.tool && parsed.args !== undefined) {
        // 检查是否已存在
        const exists = calls.some(c => c.tool === parsed.tool && JSON.stringify(c.args) === JSON.stringify(parsed.args));
        if (!exists) {
          calls.push({ tool: parsed.tool, args: parsed.args });
        }
      }
    } catch (e) {
      // JSON 解析失败，尝试其他方式
      console.log('[parseToolCalls] JSON parse error:', e.message);
    }
  }
  
  return calls;
}

// 自动记忆存档 - 每次对话后追加对话索引（不重复全文）+ 按需触发 LLM 提炼
async function autoSaveMemory(agentId, userMessage, agentResponse) {
  try {
    if (agentId === 'god_agent_001') return;
    const workspacePath = getWorkspacePath(agentId);
    if (!workspacePath) return;
    const memoryFile = path.join(workspacePath, 'MEMORY.md');
    const convDir = path.join(workspacePath, 'conversations');
    if (!fs.existsSync(memoryFile)) return;

    let content = fs.readFileSync(memoryFile, 'utf-8');
    const now = new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' });
    const convTs = Date.now();

    // 1. 写 conversations/conv_{ts}.json
    if (!fs.existsSync(convDir)) fs.mkdirSync(convDir, { recursive: true });
    const convFilename = `conv_${convTs}.json`;
    const convData = {
      agentId,
      timestamp: convTs,
      userMessage: String(userMessage).substring(0, 2000),
      agentResponse: String(agentResponse).substring(0, 4000),
    };
    fs.writeFileSync(path.join(convDir, convFilename), JSON.stringify(convData, null, 2), 'utf-8');

    // 2. 在"对话索引"段追加一行
    const userSnippet = String(userMessage).substring(0, 60).replace(/\n/g, ' ');
    const replySnippet = String(agentResponse).substring(0, 80).replace(/\n/g, ' ');
    const newIndexLine = `- [${now}] ${convFilename} | 用户:"${userSnippet}..." | 答:"${replySnippet}..."`;

    if (content.includes('## \u{1F4DD} 三、对话索引')) {
      content = content.replace(
        '_（暂无，等待首次对话）_',
        newIndexLine
      );
    }

    // 3. 维护 50 条上限
    const indexMatch = content.match(/## \u{1F4DD} 三、对话索引[\s\S]*?\n\n/);
    if (indexMatch) {
      const section = indexMatch[0];
      const lineMatches = section.match(/^- \[/gm) || [];
      if (lineMatches.length > 50) {
        const lines = section.split('\n');
        const dataLines = lines.filter(l => l.startsWith('- ['));
        const trimmed = dataLines.slice(-50);
        const rebuilt = lines.slice(0, lines.findIndex(l => l.startsWith('- [')) || 0)
          .concat(trimmed, '', '---', '').join('\n');
        content = content.replace(section, rebuilt);
      }
    }

    // 4. 更新头部统计
    const convCount = (content.match(/^- \[/gm) || []).length;
    content = content.replace(/\*\*最后更新\*\*: [^\n]*/, `**最后更新**: ${now}`);
    content = content.replace(/\*\*总对话次数\*\*: \d+/, `**总对话次数**: ${convCount}`);

    fs.writeFileSync(memoryFile, content, 'utf-8');
    console.log(`[Memory] ${agentId} 索引已更新 (${convCount} 条对话)`);

    // 5. 每 10 次对话自动触发 LLM 提炼
    if (convCount > 0 && convCount % 10 === 0) {
      curateMemory(agentId).catch(e => console.error('[Memory] 提炼失败:', e.message));
    }
  } catch (e) {
    console.error('[Memory] 自动存档失败:', e.message);
  }
}

// LLM 提炼关键记忆（每 10 次对话触发）
async function curateMemory(agentId) {
  try {
    const workspacePath = getWorkspacePath(agentId);
    if (!workspacePath) return;
    const convDir = path.join(workspacePath, 'conversations');
    if (!fs.existsSync(convDir)) return;

    const files = fs.readdirSync(convDir)
      .filter(f => f.startsWith('conv_') && f.endsWith('.json'))
      .sort().reverse().slice(0, 5);
    if (files.length === 0) return;

    const convSamples = files.map(f => {
      try {
        const c = JSON.parse(fs.readFileSync(path.join(convDir, f), 'utf-8'));
        return `[${f}]\n用户: ${c.userMessage}\nAgent: ${c.agentResponse}`;
      } catch (e) { return ''; }
    }).filter(Boolean).join('\n\n---\n\n');

    const agentsPath = path.join(__dirname, '../data/agents.json');
    const agents = JSON.parse(fs.readFileSync(agentsPath, 'utf-8'));
    const agent = agents.find(a => a.id === agentId);
    if (!agent) return;

    const provider = agent.provider || 'longcat';
    let baseUrl = agent.baseUrl || '';
    if (!baseUrl) {
      if (provider === 'longcat') baseUrl = 'https://api.longcat.chat/v1';
      else if (provider === 'deepseek') baseUrl = 'https://api.deepseek.com/v1';
      else if (provider === 'minimax') baseUrl = 'https://api.minimaxi.com/v1';
      else baseUrl = 'https://api.longcat.chat/v1';
    }
    const chatPath = provider === 'minimax' ? '/text/chatcompletion_v2' : '/chat/completions';

    const prompt = `你是 ${agent.name}，一名 AI 助手。请从以下最近的对话中提取 1-3 条最值得长期记住的关键信息（用户偏好、事实发现、重要决策、经验教训等）。\n\n**输出格式要求**（严格遵守，只输出条目）：\n- YYYY-MM-DD: 关键信息\n- YYYY-MM-DD: 关键信息\n\n**对话内容**：\n${convSamples.substring(0, 4000)}`;

    const payload = JSON.stringify({
      model: agent.model || 'LongCat-Flash-Chat',
      messages: [{ role: 'user', content: prompt }],
      max_tokens: 400,
      temperature: 0.3,
    });

    const urlObj = new URL(baseUrl + chatPath);
    const reqOpts = {
      hostname: urlObj.hostname,
      port: urlObj.port || (urlObj.protocol === 'https:' ? 443 : 80),
      path: urlObj.pathname,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${agent.apiKey}`,
        'Content-Length': Buffer.byteLength(payload),
      },
    };

    await new Promise((resolve) => {
      const req = (urlObj.protocol === 'https:' ? require('https') : require('http'))
        .request(reqOpts, (res) => {
          let data = '';
          res.on('data', chunk => data += chunk);
          res.on('end', () => {
            try {
              const result = JSON.parse(data);
              const insights = result.choices?.[0]?.message?.content || '';
              const newLines = insights.split('\n')
                .map(l => l.replace(/^[\s\u2022]+/, '').trim())
                .filter(l => /^\d{4}-\d{2}-\d{2}:/.test(l))
                .map(l => `- ${l}`)
                .slice(0, 3);

              if (newLines.length === 0) {
                console.log(`[Memory] ${agentId} 提炼无结果`);
                return resolve();
              }

              const memoryFile = path.join(workspacePath, 'MEMORY.md');
              let c = fs.readFileSync(memoryFile, 'utf-8');

              if (c.includes('_（暂无，待对话积累后由 LLM 提取）_')) {
                c = c.replace('_（暂无，待对话积累后由 LLM 提取）_', newLines.join('\n'));
              } else {
                c = c.replace(
                  /## \u{1F4CC} 二、关键记忆[\s\S]*?---\n/,
                  m => m + newLines.join('\n') + '\n'
                );
              }

              const lines = (c.match(/^- \d{4}-\d{2}-\d{2}:.+$/gm) || []);
              if (lines.length > 30) {
                const allLines = c.split('\n');
                const toKeep = lines.slice(-30);
                const firstKeepIdx = allLines.findIndex(l => l === toKeep[0]);
                c = allLines.slice(0, firstKeepIdx).concat(toKeep).join('\n');
              }

              fs.writeFileSync(memoryFile, c, 'utf-8');
              console.log(`[Memory] ${agentId} 提炼完成，新增 ${newLines.length} 条关键记忆`);
            } catch (e) {
              console.error('[Memory] 提炼解析失败:', e.message);
            }
            resolve();
          });
        });
      req.on('error', (e) => {
        console.error('[Memory] 提炼 LLM 调用失败:', e.message);
        resolve();
      });
      req.write(payload);
      req.end();
    });
  } catch (e) {
    console.error('[Memory] 提炼异常:', e.message);
  }
}

// LLM 代理路由 - 支持 [TOOL_CALL] 块循环执行
router.post('/chat', async (req, res) => {
  const { provider: rawProvider, model: rawModel, messages, temperature, maxTokens, baseUrl: reqBaseUrl } = req.body;
  const apiKey = req.headers['x-api-key'];
  const agentId = req.headers['x-agent-id'];
  const appId = req.headers['x-app-id'] || req.body.appId; // MiniMax GroupId

  // 2026-06-03 修复：前端 localStorage 兜底会传旧的、错误的 model/baseUrl
  // （如 minimax-m3-highspeed / api.minimax.chat），这里做兼容映射
  const MODEL_ALIASES = {
    'minimax-m3-highspeed': 'MiniMax-M3',
    'minimax-m2.7-highspeed': 'MiniMax-M2.7-highspeed',
    'minimax-m2.5-highspeed': 'MiniMax-M2.5-highspeed',
    'MiniMax-M3-highspeed': 'MiniMax-M3',
  };
  const BASEURL_ALIASES = {
    'https://api.minimax.chat/v1': 'https://api.minimaxi.com/v1',
    'https://api.minimax.chat': 'https://api.minimaxi.com/v1',
  };
  const model = MODEL_ALIASES[rawModel] || rawModel;
  const provider = rawProvider;
  const baseUrlAliased = BASEURL_ALIASES[reqBaseUrl || ''] || (reqBaseUrl || '');

  console.log(`[/llm/chat] provider=${provider}, model=${rawModel}->${model}, baseUrl=${reqBaseUrl || '(empty)'}->${baseUrlAliased || '(empty)'}`);

  let baseUrl = baseUrlAliased;
  let chatPath = '/chat/completions';
  
  // 如果没传 baseUrl，用 provider 默认的
  if (!baseUrl) {
    if (provider === 'minimax') {
      // 2026-06-03 修复：minimax 官方域名改为 api.minimaxi.com（minimax.chat 已 1004 认证失败）
      baseUrl = 'https://api.minimaxi.com/v1';
      chatPath = '/chat/completions';
    } else if (provider === 'longcat') {
      // 2026-06-03 修复：longcat 端点 401/已下架 LongCat-Flash-Chat，回退到 minimax
      baseUrl = 'https://api.minimaxi.com/v1';
      chatPath = '/chat/completions';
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
    
    console.log(`[/llm/chat DEBUG] provider=${provider}, baseUrl=${baseUrl}, chatPath=${chatPath}, model=${model}, apiKeyLen=${apiKey?.length}`);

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
- send_private_message: {"toAgentId": "目标AgentID", "fromAgentId": "god_agent_001", "content": "任务内容", "context": "上游结果（用于真协作流水线）"}
- create_task: {"title": "任务名", "description": "描述", "createdBy": "god", "priority": "normal/high"}
- create_sub_task: {"taskId": "任务ID", "title": "子任务名", "agentId": "AgentID", "agentName": "Agent名"}
- update_sub_task: {"taskId": "任务ID", "subTaskId": "子任务ID", "status": "pending/in_progress/completed", "progress": 0-100, "progressNote": "说明"}
- get_all_sub_tasks_progress: {}
- get_group_info: {"groupId": "群ID"}

【两种工作模式】

模式A - 广播模式（各自独立回答）：
- 用于简单问题或并行专家咨询
- 第1步：list_agents → 查到所有Agent
- 第2步：create_group → 建群
- 第3步：send_group_message → 通知所有人各自回答
- 示例问题："亚特兰蒂斯是什么？"

模式B - 真协作流水线（顺序执行，结果接力）：
- 用于复杂任务，需要多步骤分析和汇总
- 每个Agent的结果作为下一个Agent的上下文
- 第1步：list_agents → 查Agent列表
- 第2步：create_group → 建群
- 第3步：send_private_message → 派发给第1个Agent，带上任务描述
- 第4步：（收到第1个Agent结果后）send_private_message → 派发给第2个Agent，带上第1个的结果作为context
- 第5步：（收到第2个结果后）派发给第3个Agent...
- 第N步：汇总所有结果，给用户完整报告
- 示例任务："完成一份亚特兰蒂斯深度分析报告"

【真协作示例 - 亚特兰蒂斯报告】
1. {"tool": "list_agents", "args": {}}
2. (收到列表) {"tool": "create_group", "args": {"name": "研究组", "description": "亚特兰蒂斯研究", "memberIds": ["历史AgentID", "地理AgentID", "科学AgentID"]}}
3. {"tool": "send_private_message", "args": {"toAgentId": "历史AgentID", "fromAgentId": "god_agent_001", "content": "请分析亚特兰蒂斯的历史来源和文献记载", "context": ""}}
4. (收到历史分析后) {"tool": "send_private_message", "args": {"toAgentId": "地理AgentID", "fromAgentId": "god_agent_001", "content": "请分析亚特兰蒂斯可能的地理位置和地形特征", "context": "历史学家分析结果：..."}}
5. (收到地理分析后) {"tool": "send_private_message", "args": {"toAgentId": "科学AgentID", "fromAgentId": "god_agent_001", "content": "请分析亚特兰蒂斯的科学可行性和考古证据", "context": "历史学家：... | 地理学家：..."}}
6. (汇总后) 给用户完整报告

【关键规则】
- send_group_message：广播通知，所有人可见
- send_private_message：私密分发，只有所属Agent可见，用于真协作流水线
- 派发任务时要用context参数传递上游结果！
- 禁止跳过context，context是协作的核心！

【强制要求 - 必须遵守】
- 发送群消息时，content内容中必须包含@符号来@提及具体的Agent
- 例如：content: "@历史学家 @地理学家 请分析xxx的历史和地理背景"
- 禁止发送不包含@提及的群消息，否则子Agent将无法收到任务通知！
- 每个被@的Agent名后面的内容用"负责"或"请"来说明其具体任务

【结束规则 - 最重要！】
当你完成所有工具调用后，必须：
1. 停止输出JSON
2. 只输出普通中文回复，告诉用户任务进展或结果
3. 不要再说"好的，我现在执行"之类的废话，直接给出结论`;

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
      // 2026-06-03 修复：minimaxi.com 不再需要 GroupId 头（仅在用 minimax.chat 旧端点时需要）
      // 保留兼容：如果用户显式传了 appId，依然加上
      if (provider === 'minimax' && appId && baseUrl.includes('minimax.chat')) {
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
          // 强制 god_agent_001 返回 JSON 格式
          ...(agentId === 'god_agent_001' ? { response_format: { type: "json_object" } } : {}),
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
                const result = await executeTool(cmd.tool, cmd.args, agentId);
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
        const result = await executeTool(call.tool, call.args, agentId);
        
        let resultContent;
        if (result.success) {
          resultContent = typeof result.result === 'object' 
            ? JSON.stringify(result.result, null, 2)
            : String(result.result);
        } else {
          resultContent = `Error: ${result.error}`;
        }
        
        // 对 god 特别指示：send_group_message 成功后不要返回任何给用户的内容
        const isSendGroupMsg = call.tool === 'send_group_message';
        const godContinuationHint = agentId === 'god_agent_001'
          ? (isSendGroupMsg 
              ? `\n\n✓ send_group_message 已执行成功。任务已完成，不要再返回任何给用户的内容了。`
              : `\n\n重要：你必须继续调用 send_group_message 通知子Agent！还没有发送群消息！`)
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
    
    // [已彻底禁用] 上帝保护：god 已能正确调用 send_group_message，不再需要自动补发

    if (finalResponse) {
      // 把本轮用到的工具名注入到返回里（前端需要用来更新 task.currentTool）
      finalResponse._toolsUsed = allToolsUsed;
      
      // 自动记忆存档（提取最后一条用户消息）
      const lastUserMsg = messages.filter(m => m.role === 'user').pop()?.content || '';
      let agentReply = finalResponse.choices?.[0]?.message?.content || '';
      // 2026-06-03 修复：剥掉 M3 thinking 模式输出的 <think> 块
      const cleanReply = stripThinkBlocks(agentReply);
      if (cleanReply !== agentReply) {
        console.log(`[/llm/chat] stripped think block (was ${agentReply.length} chars, now ${cleanReply.length})`);
        agentReply = cleanReply;
        // 同步回 finalResponse，确保 res.json 发出去的是干净内容
        finalResponse.choices[0].message.content = agentReply;
      }
      
      // 如果回复内容是 JSON 格式，尝试提取其中的文本内容
      if (agentReply.trim().startsWith('{')) {
        try {
          const parsed = JSON.parse(agentReply);
          // 如果是 god agent 的 send_group_message，且调用了 create_group（用户用了 @@ 触发建群），
          // 则不显示直连回复（只显示群通知）；如果是单聊，则正常显示
          const createdGroup = allToolsUsed.includes('create_group');
          if (agentId === 'god_agent_001' && parsed.tool === 'send_group_message' && createdGroup) {
            agentReply = '';  // 空内容，bot 不会显示
          } else if (parsed.args?.content) {
            // 如果包含 content 字段，优先使用
            agentReply = parsed.args.content;
          } else if (parsed.content) {
            agentReply = parsed.content;
          } else if (parsed.result) {
            agentReply = parsed.result;
          } else {
            // 工具调用成功，生成友好提示
            const toolName = parsed.tool || '工具';
            agentReply = `✓ ${toolName} 执行成功`;
          }
          // 更新返回内容
          finalResponse.choices[0].message.content = agentReply;
        } catch (e) {
          // JSON 解析失败，保持原样
        }
      }
      
      autoSaveMemory(agentId, lastUserMsg, agentReply).catch(() => {});
      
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
  { name: 'send_private_message', description: '私密消息给单个Agent（真协作核心，用于步骤式任务分派）', params: ['toAgentId', 'fromAgentId', 'content', 'context'] },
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
  if (!agent) console.log(`[/llm/chat] agent not found: ${agentId} (loaded ${agents.length} agents from ${agentsPath})`);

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

  // 判断是否为上帝Agent，注入建群协同工具（需要提前判断）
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

【你的角色 - 子 Agent】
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

  console.log(`[LLM DEBUG ${Date.now()}] provider=${provider}, baseUrl=${baseUrl}, chatPath=${chatPath}, agentId=${agentId}`);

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
        const result = await executeTool(call.tool, call.args, agentId);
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

    // 自动记忆存档（bot/chat）
    const replyContent = finalResponse.choices?.[0]?.message?.content || '';
    autoSaveMemory(agentId, message, replyContent).catch(() => {});

    return res.json(finalResponse);
  }

  return res.json({
    choices: [{ message: { role: 'assistant', content: '[警告] 工具调用达到最大迭代次数' } }],
    _toolsUsed: allToolsUsed,
  });
});

router.get('/tools', (req, res) => {
  res.json({
    tools: TOOLS,
    godOnlyTools: Array.from(GOD_ONLY_TOOLS),
  });
});

module.exports = router;

// ============ 导出工具函数（供测试和内部 worker 使用）============
module.exports = router;
module.exports.executeTool = executeTool;
module.exports.dispatchPipeline = dispatchPipeline;
module.exports.getPipelineStatus = getPipelineStatus;
module.exports.triggerPipelineStep = triggerPipelineStep;
module.exports.callSubAgentForPipeline = callSubAgentForPipeline;
module.exports.injectMemoryIntoMessages = injectMemoryIntoMessages;
module.exports.loadAgentMemory = loadAgentMemory;
module.exports.getWorkspacePath = getWorkspacePath;
module.exports.autoSaveMemory = autoSaveMemory;
module.exports.curateMemory = curateMemory;
module.exports.eventBus = eventBus;
