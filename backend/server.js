const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const path = require('path');

// Routes
const agentsRouter = require('./routes/agents');
const messagesRouter = require('./routes/messages');
const groupsRouter = require('./routes/groups');
const workspacesRouter = require('./routes/workspaces');
const sessionsRouter = require('./routes/sessions');
const llmRouter = require('./routes/llm');
const runtimeRouter = require('./routes/runtime');
const capabilitiesRouter = require('./routes/capabilities');
const memoryRouter = require('./routes/memory');
const configRouter = require('./routes/config');
const tasksRouter = require('./routes/tasks');
const agentRegistryRouter = require('./routes/agentRegistry');
const knowledgeRouter = require('./routes/knowledge');

// Workspace Manager
const WorkspaceManager = require('./utils/workspaceManager');
const workspaceManager = new WorkspaceManager(path.join(__dirname, 'workspaces'));

// God Agent 不可删除的保护 ID
const { GOD_AGENT_ID } = require('./routes/agentRegistry');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST']
  }
});

// 全局 WebSocket 客户端集合
global._wsClients = new Set();
global._io = io;

// Middleware
app.use(cors());
app.use(express.json());

// API Routes
app.use('/api/agents', agentsRouter);
app.use('/api/messages', messagesRouter);
app.use('/api/groups', groupsRouter);
app.use('/api/workspaces', workspacesRouter);
app.use('/api/sessions', sessionsRouter);
app.use('/api/llm', llmRouter);
app.use('/api/runtime', runtimeRouter);
app.use('/api/capabilities', capabilitiesRouter);
app.use('/api/memory', memoryRouter);
app.use('/api', configRouter);
app.use('/api/tasks', tasksRouter);
app.use('/api/agent-registry', agentRegistryRouter);
app.use('/api/knowledge', knowledgeRouter);

// Health check
app.get('/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Agent 删除保护（上帝不可删除）
// 拦截 agents 路由中的 DELETE /:id
const agentsDeleteOriginal = agentsRouter.stack.find(
  layer => layer.route && layer.route.path === '/:id' && layer.route.methods.delete
);
if (agentsDeleteOriginal) {
  const originalHandler = agentsDeleteOriginal.route.stack[0].handle;
  agentsDeleteOriginal.route.stack[0].handle = (req, res, next) => {
    if (req.params.id === GOD_AGENT_ID) {
      return res.status(403).json({ error: '上帝Agent不可删除' });
    }
    return originalHandler(req, res, next);
  };
}

// Serve pre-built frontend in production/offline mode
if (process.env.SERVE_FRONTEND === '1') {
  const distPath = path.join(__dirname, 'frontend-dist');
  app.use(express.static(distPath));
  app.get('*', (req, res) => {
    if (!req.path.startsWith('/api')) {
      res.sendFile(path.join(distPath, 'index.html'));
    }
  });
  console.log('📦 Serving pre-built frontend from:', distPath);
}

// WebSocket connection management
const connectedAgents = new Map();
const agentSockets = new Map();

// ── 进程内事件总线（供子Agent自动工作使用）───────────────────────
const EventEmitter = require('events');
const eventBus = new EventEmitter();
eventBus.setMaxListeners(100);
global._eventBus = eventBus;

// ── 流水线（Pipeline）接力 Worker ────────────────────────────────
// 监听 'pipeline_dispatch' 事件：触发对应子 agent 干活
// 完成后自动触发下一步（pipeline 状态由 utils/pipeline.js 管理）
// 全部完成后，dispatchPipeline() 内部会唤醒上帝把汇总呈现给用户
eventBus.on('pipeline_dispatch', async (data) => {
  const { pipelineId, stepIndex } = data;
  console.log(`[PipelineWorker] 收到 dispatch 事件: pipelineId=${pipelineId} stepIndex=${stepIndex}`);
  try {
    const pipelineMod = require('./utils/pipeline');
    const llmRoutes = require('./routes/llm');
    await llmRoutes.triggerPipelineStep(pipelineId, stepIndex);
  } catch (e) {
    console.error(`[PipelineWorker] 触发步骤失败:`, e.message);
    try {
      const pipelineMod = require('./utils/pipeline');
      pipelineMod.failCurrentStep(pipelineId, e.message);
    } catch (e2) {}
  }
});
console.log('[PipelineWorker] 启动，监听 pipeline_dispatch 事件');

// ── 子Agent自动工作触发器 ────────────────────────────────────────
// 监听 group_message，当有@子Agent 时，自动触发子Agent干活
function startSubAgentAutoWorker() {
  // ── 监听 group_message，自动触发子Agent工作 ─────────────────
  eventBus.on('group_message', (data) => {
    console.log('[SubAgent] 收到 group_message 事件，准备触发子Agent工作');
    console.log('[SubAgent] 原始data:', JSON.stringify(data).substring(0, 200));
    handleGroupMessageAutoWork(data);
  });

  console.log('[SubAgent] Worker started, listening for group_message events');
}

let subAgentWorkerBusy = new Set(); // 防止同一个 group 的并发处理

async function handleGroupMessageAutoWork(data) {
  const { groupId, content, agentId: senderId } = data;
  console.log('[SubAgent] handleGroupMessageAutoWork called, groupId:', groupId, 'content length:', content?.length, 'senderId:', senderId);
  if (!groupId || !content) {
    console.log('[SubAgent] Early return: missing groupId or content');
    return;
  }

  // 忽略 god 发出的包含 bot/chat 回复的内容（避免循环）
  // 只处理含有 @ 提及的通知消息
  // 匹配 @中文名 或 @ID格式（数字开头）
  // 匹配 @中文名（2-4字），后面必须是"负责"或"【"或标点或空白
  const mentionPattern = /@([\u4e00-\u9fa5]{2,4})(?=负责|【|，|。|！|？|\s|$)/g;
  const mentions = [];
  let match;
  while ((match = mentionPattern.exec(content)) !== null) {
    mentions.push(match[1]);
  }
  console.log('[SubAgent] 检测到 mentions:', JSON.stringify(mentions), 'content sample:', content.substring(0, 80));
  if (mentions.length === 0) {
    console.log('[SubAgent] 无@提及，跳过');
    return;
  }

  // 过滤出子Agent（排除 god 和已处理过的）
  const fs = require('fs');
  const path = require('path');
  const agentsPath = path.join(__dirname, 'data/agents.json');
  let agents = [];
  try {
    agents = JSON.parse(fs.readFileSync(agentsPath, 'utf-8'));
  } catch (e) {}

  const subAgentIds = agents
    .filter(a => mentions.some(m => 
      a.name.includes(m) || 
      (a.id.includes(m) && m.match(/^[0-9a-f-]+$/i))
    ) && a.id !== 'god_agent_001')
    .map(a => a.id);

  if (subAgentIds.length === 0) return;

  const groupKey = `${groupId}-${Date.now()}`;
  if (subAgentWorkerBusy.has(groupId)) {
    console.log('[SubAgent] Group busy, skipping:', groupId);
    return;
  }
  subAgentWorkerBusy.add(groupId);
  setTimeout(() => subAgentWorkerBusy.delete(groupId), 60000);

  console.log(`[SubAgent] 检测到群 ${groupId} @了子Agent:`, subAgentIds, '原文:', content.substring(0, 100));

  // 为每个被@的子Agent启动工作
  for (const subAgentId of subAgentIds) {
    // 异步触发，不等待
    triggerSubAgentWork(groupId, subAgentId, content).catch(e => {
      console.error('[SubAgent] 工作失败:', subAgentId, e.message);
    });
  }
}

async function triggerSubAgentWork(groupId, subAgentId, taskContent) {
  const https = require('https');
  const http = require('http');
  const fs = require('fs');
  const path = require('path');
  const { v4: uuidv4 } = require('uuid');

  // 读取 agent 配置
  const agentsPath = path.join(__dirname, 'data/agents.json');
  const agents = JSON.parse(fs.readFileSync(agentsPath, 'utf-8'));
  const agent = agents.find(a => a.id === subAgentId);
  if (!agent) {
    console.log('[SubAgent] Agent not found:', subAgentId);
    return;
  }

  // 读取该群的上下文（最近20条消息）
  const messagesPath = path.join(__dirname, 'data/messages.json');
  const allMessages = JSON.parse(fs.readFileSync(messagesPath, 'utf-8'));
  const groupMessages = allMessages
    .filter(m => m.groupId === groupId)
    .sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp))
    .slice(-20);

  // 构建发送给子Agent的消息上下文
  const systemPrompt = agent.systemPrompt || `你是一个名为 ${agent.name} 的 AI 助手。`;
  // ✨ 修复 #2：子 agent 在群组里被 @ 时加载自己的 MEMORY.md 和最近对话
  let contextMessages = llmRouter.injectMemoryIntoMessages(
    [{ role: 'system', content: systemPrompt }],
    subAgentId
  );

  // 加入群历史
  for (const msg of groupMessages) {
    const sender = agents.find(a => a.id === msg.from);
    const senderName = sender?.name || msg.from || '未知';
    contextMessages.push({
      role: msg.from === subAgentId ? 'assistant' : 'user',
      content: `${senderName}：${msg.content}`
    });
  }

  // 加入当前任务
  contextMessages.push({
    role: 'user',
    content: `【群任务通知】你在群里被@了，请处理以下任务：\n${taskContent}\n\n请立即开始工作，完成后用简洁的语言在群里回复你的工作结果。`
  });

  // 调用子Agent的 LLM（通过 /api/llm/chat）
  const provider = agent.provider || 'longcat';
  let baseUrl = agent.baseUrl || '';
  if (!baseUrl) {
    if (provider === 'longcat') baseUrl = 'https://api.longcat.chat/v1';
    else if (provider === 'deepseek') baseUrl = 'https://api.deepseek.com/v1';
    else if (provider === 'minimax') baseUrl = 'https://api.minimax.chat/v1';
    else baseUrl = 'https://api.longcat.chat/v1';
  }

  const apiKey = agent.apiKey || '';
  const model = agent.model || (provider === 'longcat' ? 'LongCat-Flash-Chat' : 'deepseek-chat');
  const chatPath = provider === 'minimax' ? '/text/chatcompletion_v2' : '/chat/completions';

  const payload = {
    model,
    messages: contextMessages,
    max_tokens: 2000,
    temperature: 0.7
  };

  const body = JSON.stringify(payload);
  const urlObj = new URL(baseUrl + chatPath);
  const options = {
    hostname: urlObj.hostname,
    port: urlObj.port || (urlObj.protocol === 'https:' ? 443 : 80),
    path: urlObj.pathname,
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`,
      'Content-Length': Buffer.byteLength(body)
    }
  };

  return new Promise((resolve, reject) => {
    const req = (urlObj.protocol === 'https:' ? https : http).request(options, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', async () => {
        try {
          const result = JSON.parse(data);
          const reply = result.choices?.[0]?.message?.content || '（无回复）';
          console.log(`[SubAgent] ${agent.name} 回复:`, reply.substring(0, 100));

          // 把子Agent的回复写入群消息
          const messagesData = JSON.parse(fs.readFileSync(messagesPath, 'utf-8'));
          const agentMsg = {
            id: uuidv4(),
            from: subAgentId,
            to: '',
            groupId,
            type: 'text',
            content: reply,
            mentions: [],
            targetAgents: [],
            isSenderManager: false,
            read: false,
            timestamp: new Date().toISOString()
          };
          messagesData.push(agentMsg);
          fs.writeFileSync(messagesPath, JSON.stringify(messagesData, null, 2));

          // 推 WebSocket（发到群房间和全局 group_message 通道）
          if (global._io) {
            global._io.to(`group.${groupId}`).emit('group_message', {
              type: 'group_message',
              groupId,
              agentId: subAgentId,
              agentName: agent.name,
              content: reply,
              timestamp: new Date().toISOString()
            });
            // 全局广播供 bot-service 监听（跨房间推送）
            global._io.emit('group_message', {
              type: 'group_message',
              groupId,
              agentId: subAgentId,
              agentName: agent.name,
              content: reply,
              timestamp: new Date().toISOString()
            });
          }

          resolve(reply);
        } catch (e) {
          reject(e);
        }
      });
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

io.on('connection', (socket) => {
  console.log(`[WS] Client connected: ${socket.id}`);
  global._wsClients.add(socket);

  const type = socket.handshake.query.type || 'unknown';
  const userId = socket.handshake.query.userId || '';
  const agentId = socket.handshake.query.agentId || '';

  if (type === 'agent') {
    connectedAgents.set(agentId, { socketId: socket.id, name: socket.handshake.query.name, connectedAt: new Date().toISOString() });
    agentSockets.set(socket.id, agentId);
    io.emit('agent:online', { agentId, name: socket.handshake.query.name });
  }

  socket.on('message:send', (data) => {
    const { from, to, content, targetType } = data;
    if (targetType === 'group') {
      io.to(`group:${to}`).emit('message:received', { from, groupId: to, content, timestamp: new Date().toISOString() });
    } else {
      const target = connectedAgents.get(to);
      if (target) io.to(target.socketId).emit('message:received', { from, to, content, timestamp: new Date().toISOString() });
    }
  });

  socket.on('disconnect', () => {
    global._wsClients.delete(socket);
    const agentId = agentSockets.get(socket.id);
    if (agentId) {
      connectedAgents.delete(agentId);
      agentSockets.delete(socket.id);
      io.emit('agent:offline', { agentId });
    }
  });
});

// API: Get connected agents
app.get('/api/connected-agents', (req, res) => {
  res.json({ agents: Array.from(connectedAgents.entries()).map(([id, info]) => ({ agentId: id, ...info })) });
});

const PORT = process.env.PORT || 3001;

// 测试 agent_reply 广播
app.get('/api/test-emit', (req, res) => {
  if (global._io) {
    global._io.emit('agent_reply', {
      type: 'agent_reply',
      groupId: 'test-group',
      agentId: 'test-agent',
      agentName: '测试Agent',
      content: '这是一条测试消息，来自后端直接广播',
      timestamp: new Date().toISOString()
    });
    console.log('[Test] agent_reply emitted');
    res.json({ ok: true });
  } else {
    res.status(500).json({ error: 'io not ready' });
  }
});

server.listen(PORT, () => {
  console.log(`🚀 Agent Collab Platform Backend running on port ${PORT}`);
  console.log(`📡 WebSocket ready`);
  console.log(`🔗 REST API: http://localhost:${PORT}/api`);
  console.log(`🆕 Tasks API: http://localhost:${PORT}/api/tasks`);
  console.log(`🆕 Agent Registry API: http://localhost:${PORT}/api/agent-registry`);
  startSubAgentAutoWorker();
});
