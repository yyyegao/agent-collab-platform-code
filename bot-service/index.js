/**
 * acp-mattermost-bot / index.js
 *
 * Mattermost 机器人主程序
 *
 * 功能：
 * 1. 用户输入 @@ → 返回 Agent 列表（含上帝）
 * 2. 用户选择 Agent → 创建 session，开始对话
 * 3. 对话内容实时同步到 ACP Frontend
 * 4. 子Agent回复自动提取进度汇报给上帝
 *
 * 环境变量：
 *   MATTERMOST_URL        - Mattermost 服务器 URL
 *   MATTERMOST_TOKEN      - Bot 访问令牌
 *   MATTERMOST_BOT_USER_ID - Bot 用户 ID
 *   ACP_BACKEND_URL      - ACP 后端地址（默认 http://localhost:3001）
 */

require('dotenv').config();

const MattermostClient = require('./mattermost');
const acp = require('./acp-client');
const sessionMgr = require('./session-manager');

// ── 消息去重缓存 ──────────────────────────────────────────────
const recentMessages = new Set(); // 存储最近处理过的消息内容hash
const DEDUP_TTL = 5000; // 5秒

function isDuplicateMessage(agentId, content, timestamp) {
  // 用消息内容hash作为去重key
  const key = `${agentId}:${content.substring(0, 100)}`; // 前100字符足够区分
  if (recentMessages.has(key)) {
    return true;
  }
  recentMessages.add(key);
  setTimeout(() => recentMessages.delete(key), DEDUP_TTL);
  return false;
}

// ── 配置 ─────────────────────────────────────────────────────
const MM_URL = process.env.MATTERMOST_URL || 'http://192.168.40.208';
const MM_TOKEN = process.env.MATTERMOST_TOKEN || 'aznhgqjxc3f7zg4ehqasuodehc';
const MM_BOT_USER_ID = process.env.MATTERMOST_BOT_USER_ID || 'mny1ahj5t3d9xcoygkgq4y4zuo';
const ACP_BACKEND_URL = process.env.ACP_BACKEND_URL || 'http://localhost:3001';

// 上帝 Agent ID
const GOD_AGENT_ID = 'god_agent_001';

// ── 状态机：用户当前状态 ───────────────────────────────────
const userState = new Map();

// ── Agent 列表缓存（每分钟自动刷新）────────────────────────
let agentCache = { agents: [], timestamp: 0 };
const AGENT_CACHE_TTL = 60 * 1000;

// ── 启动 ─────────────────────────────────────────────────────
async function main() {
  console.log('[bot] Starting ACP Mattermost Bot...');
  console.log(`[bot] Mattermost: ${MM_URL}`);
  console.log(`[bot] Bot User ID: ${MM_BOT_USER_ID}`);
  console.log(`[bot] ACP Backend: ${ACP_BACKEND_URL}`);

  const mm = new MattermostClient({
    url: MM_URL,
    token: MM_TOKEN,
    botUserId: MM_BOT_USER_ID,
    botUsername: 'phone'
  });

  // 监听私聊消息
  mm.on('direct_message', async (msg) => {
    try {
      await handleDirectMessage(mm, msg);
    } catch (e) {
      console.error('[bot] Handle message error:', e);
    }
  });

  await mm.connect();
  console.log('[bot] Bot is running. Type @@ in Mattermost DM to test.');

  // ── Socket.io: 监听 ACP 子Agent群消息，同步到当前用户的 DM ───
  let socket = null;
  try {
    const { io } = require('socket.io-client');
    socket = io(ACP_BACKEND_URL, {
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionDelay: 3000,
    });

    socket.on('connect', () => {
      console.log('[bot] ACP WebSocket connected (Socket.io)');
    });

    socket.on('disconnect', () => {
      console.log('[bot] ACP WebSocket disconnected');
    });

    // 只监听群消息事件（god agent 发送的通知）- 单聊回复不需要显示
    socket.on('group_message', (data) => {
      if (!data) return;
      const { groupId, agentId, agentName = '未知Agent', content = '' } = data;
      if (!content.trim()) return;

      // 基于内容去重（不用timestamp，因为全局和群房间都可能触发）
      const dedupKey = `${groupId}:${agentId}:${content}`;
      if (isDuplicateMessage(agentId, content, '')) {
        console.log('[bot] Duplicate group_message skipped');
        return;
      }
      // 标记已处理（用组合key）
      recentMessages.add(dedupKey);
      setTimeout(() => recentMessages.delete(dedupKey), 5000);

      const shortContent = content.length > 2800 ? content.substring(0, 2800) + '...(内容过长已截断)' : content;
      const message = `🤖 **${agentName}** 在群中通知：\n\n${shortContent}`;

      // 优先用 groupChannelMap 查找特定用户
      const mapping = groupChannelMap.get(groupId);
      if (mapping) {
        mm.postMessage(mapping.channelId, message).catch(e => {
          console.error('[bot] postMessage error:', e.message);
        });
      } else {
        broadcastToGodSessions(message);
      }
    });

    // 调试：监听所有事件
    socket.onAny((eventName, ...args) => {
      if (eventName !== 'connect' && eventName !== 'disconnect' && eventName !== 'group_message' && eventName !== 'agent_reply') {
        console.log('[bot] Socket.io event:', eventName, 'data:', JSON.stringify(args).substring(0, 100));
      }
    });

  } catch (e) {
    console.error('[bot] ACP WebSocket init error:', e.message);
  }

  // groupId → { userId, channelId } 映射
  const groupChannelMap = new Map();

  // 广播给所有 god session 用户
  function broadcastToGodSessions(message) {
    if (!message) return;
    const sessions = sessionMgr.getAllSessions();
    console.log('[bot] broadcastToGodSessions called, sessions count:', sessions.length);
    sessions.forEach((session) => {
      if (session.isGodSession && session.channelId) {
        console.log('[bot] Posting to god session, channelId:', session.channelId);
        mm.postMessage(session.channelId, message).catch(e => {
          console.error('[bot] postMessage error:', e.message);
        });
      }
    });
  }

  // 启动时先刷新一次 Agent 列表，之后每分钟刷新一次
  // 2026-06-03 修复：启动后立即多次尝试刷新 agent 列表
  // （避免 backend 启动晚于 bot 时 agentCache 是空的）
  await refreshAgentList();
  for (const delay of [1000, 3000, 8000, 20000]) {
    setTimeout(refreshAgentList, delay);
  }
  setInterval(refreshAgentList, AGENT_CACHE_TTL);
  console.log('[bot] Agent list heartbeat started (every 60s)');

  process.on('SIGINT', () => {
    console.log('[bot] Shutting down...');
    mm.disconnect();
    process.exit(0);
  });
}

// ── Agent 列表刷新 ─────────────────────────────────────────
async function refreshAgentList() {
  try {
    const { agents } = await acp.getAgents();
    const prevIds = agentCache.agents.map(a => a.id).sort().join(',');
    const newIds = (agents || []).map(a => a.id).sort().join(',');
    if (prevIds !== newIds) {
      console.log(`[bot] Agent list refreshed: ${agents?.length || 0} agents`);
    }
    agentCache = { agents: agents || [], timestamp: Date.now() };
  } catch (e) {
    console.error('[bot] Failed to refresh agent list:', e.message);
  }
}

// ── 启动时间（2026-06-03 修复：避免重启后重复处理历史消息）──
const BOT_START_TIME = Date.now();
const STARTUP_GRACE_MS = 5000; // 启动后 5 秒内不处理任何消息（让 connection 稳定）

// ── 消息处理 ─────────────────────────────────────────────────
async function handleDirectMessage(mm, { channelId, userId, message }) {
  // 启动宽限期内不处理消息（避免重启时 polling 拉到历史消息触发 LLM 循环）
  if (Date.now() - BOT_START_TIME < STARTUP_GRACE_MS) {
    console.log(`[bot] [startup-grace] Skipping message from ${userId}: "${message.substring(0, 50)}"`);
    return;
  }

  const text = message.trim();
  const state = userState.get(userId) || 'idle';
  console.log(`[bot] From ${userId} in ${channelId}: "${text}" (state: ${state})`);

  // 命令：切换 Agent
  if (text === '@@') {
    userState.set(userId, 'selecting_agent');
    await showAgentList(mm, channelId, userId);
    return;
  }

  // 取消/重选
  if (text === '取消' || text === 'quit' || text === 'exit') {
    sessionMgr.clearSession(userId);
    userState.set(userId, 'idle');
    await mm.postMessage(channelId, '已取消对话。\n发送 `@@` 重新选择 Agent。');
    return;
  }

  // 状态机路由
  if (state === 'selecting_agent') {
    await handleAgentSelection(mm, channelId, userId, text);
  } else if (state === 'awaiting_first_msg') {
    const session = sessionMgr.getSession(userId);
    if (session) {
      userState.set(userId, 'chatting');
      try {
        await handleChatMessage(mm, channelId, userId, text);
      } catch (err) {
        console.error('[bot] handleChatMessage error:', err.message);
        userState.set(userId, 'selecting_agent');
        await mm.postMessage(channelId, '❌ 回复失败。发送 `@@` 重新选择 Agent。');
      }
    } else {
      userState.set(userId, 'selecting_agent');
      await mm.postMessage(channelId, '❌ 会话已失效。发送 `@@` 重新选择 Agent。');
    }
  } else if (state === 'chatting') {
    try {
      await handleChatMessage(mm, channelId, userId, text);
    } catch (err) {
      console.error('[bot] handleChatMessage error:', err.message);
      userState.set(userId, 'selecting_agent');
      await mm.postMessage(channelId, '❌ 回复失败。发送 `@@` 重新选择 Agent。');
    }
  } else {
    // idle 状态：提示 @@
    await mm.postMessage(channelId,
      '👋 欢迎使用 ACP Agent 对话机器人！\n\n' +
      '发送 `@@` 查看所有可用 Agent，开始对话。'
    );
  }
}

// ── 显示 Agent 列表（含上帝）────────────────────────────────
async function showAgentList(mm, channelId, userId) {
  refreshAgentList().catch(() => {});

  // 构造列表：上帝在最前面，然后是子Agent
  const godInfo = {
    id: GOD_AGENT_ID,
    name: '上帝',
    description: '系统主控Agent，负责协调所有子Agent、拆解任务、监督进度、汇总结果',
    capabilities: ['任务拆解', '子Agent协调', '进度监督', '结果汇总', '群聊管理'],
    isGod: true,
  };

  const cached = agentCache.agents.filter(a => a.id !== GOD_AGENT_ID); // 排除重复上帝
  const allAgents = [godInfo, ...cached];

  if (allAgents.length === 0) {
    await mm.postMessage(channelId, '❌ 暂无可用 Agent，请联系管理员。');
    userState.set(userId, 'idle');
    return;
  }

  const lines = ['🤖 **请选择要对话的 Agent：**\n'];
  allAgents.forEach((a, i) => {
    const cap = (a.capabilities || []).join('、');
    if (a.isGod) {
      lines.push(`${i + 1}. 👑 **${a.name}** — ${a.description}`);
    } else {
      lines.push(`${i + 1}. **${a.name}**${a.description ? ` — ${a.description}` : ''}`);
    }
    if (cap) lines.push(`   能力：${cap}`);
  });
  lines.push('\n直接回复 Agent 编号（1-' + allAgents.length + '）');
  lines.push('发送 `取消` 退出');

  await mm.postMessage(channelId, lines.join('\n'));
}

// ── 处理 Agent 编号选择 ─────────────────────────────────────
async function handleAgentSelection(mm, channelId, userId, text) {
  const num = parseInt(text.trim(), 10);

  // 构造完整列表（上帝+子Agent）
  const godInfo = {
    id: GOD_AGENT_ID,
    name: '上帝',
    isGod: true,
  };
  const cached = agentCache.agents.filter(a => a.id !== GOD_AGENT_ID);
  const allAgents = [godInfo, ...cached];

  if (isNaN(num) || num < 1 || num > allAgents.length) {
    await mm.postMessage(channelId, `❌ 无效编号，请输入 1-${allAgents.length} 之间的数字。`);
    return;
  }

  const agent = allAgents[num - 1];

  try {
    // 上帝不需要ACP session，直接进入聊天状态
    if (agent.isGod) {
      sessionMgr.setSession(userId, {
        agentId: GOD_AGENT_ID,
        agentName: '上帝',
        acpSessionId: null, // 上帝不需要ACP session
        channelId,
        isGodSession: true,
      });
      userState.set(userId, 'awaiting_first_msg');
      await mm.postMessage(channelId,
        '👑 已选择 **上帝**\n\n' +
        '你可以：\n' +
        '• 发送复杂任务，让我帮你拆解并协调子Agent完成\n' +
        '• 输入「查看任务」或「进度」查看当前所有任务状态\n' +
        '• 输入「子Agent列表」查看所有子Agent\n' +
        '• 输入「取消」退出'
      );
      return;
    }

    // 子Agent：获取/创建 session
    const session = await acp.getOrCreateSession(agent.id, userId);
    sessionMgr.setSession(userId, {
      agentId: agent.id,
      agentName: agent.name,
      acpSessionId: session.sessionId,
      channelId,
      isGodSession: false,
    });

    userState.set(userId, 'awaiting_first_msg');
    await mm.postMessage(channelId,
      `✅ 已选择 **${agent.name}**\n\n` +
      `开始对话吧！发送内容即可与 ${agent.name} 交流。\n` +
      '发送 `取消` 退出对话。'
    );
  } catch (e) {
    console.error('[bot] Agent selection error:', e);
    await mm.postMessage(channelId, '❌ 选择 Agent 失败，请稍后重试。');
    userState.set(userId, 'idle');
  }
}

// ── 处理对话消息 ─────────────────────────────────────────────
async function handleChatMessage(mm, channelId, userId, text) {
  const session = sessionMgr.getSession(userId);
  if (!session) {
    userState.set(userId, 'idle');
    await mm.postMessage(channelId, '❌ 会话已失效。发送 `@@` 重新选择 Agent。');
    return;
  }

  // ── 上帝会话：处理特殊命令 ──────────────────────────────
  if (session.isGodSession) {
    await handleGodMessage(mm, channelId, userId, text);
    return;
  }

  // ── 子Agent会话 ─────────────────────────────────────────
  let replyMsg;
  try {
    // 调用 ACP LLM 对话
    const result = await acp.sendMessage(session.agentId, text);
    const choice = result?.choices?.[0]?.message;
    const raw = choice?.content || result.content || JSON.stringify(result);
    replyMsg = raw.replace(/```[\s\S]*?```/g, (m) => m.replace(/```/g, '')).trim();

    // 保存对话到 ACP 后端
    await acp.saveMessage(session.agentId, userId, 'user', text);
    await acp.saveMessage(session.agentId, userId, 'assistant', replyMsg);

    // 提取回复中的进度汇报（格式：【进度:60%】或【汇报:完成了xxx】）
    await extractAndUpdateProgress(session.agentId, userId, replyMsg);

  } catch (e) {
    console.error('[bot] LLM error:', e.message, e.response?.data);
    // 2026-06-03 修复：之前 e.response.data.error 是对象，模板字符串插值会得到 [object Object]
    // 正确做法：取对象的 message/code 字段，fallback 链：openai.error.message → openai.message → axios.message
    const errBody = e.response?.data;
    const errObj = errBody?.error;
    const msg = (errObj && typeof errObj === 'object' && (errObj.message || errObj.code))
      || (typeof errBody?.message === 'string' ? errBody.message : null)
      || e.message
      || '未知错误';
    replyMsg = `❌ 对话处理失败：${msg}`;
  }

  await mm.postMessage(channelId, replyMsg);
}

// ── 处理上帝消息 ─────────────────────────────────────────────
async function handleGodMessage(mm, channelId, userId, text) {
  const cmd = text.trim().toLowerCase();

  // 特殊命令：查看任务列表
  if (cmd === '查看任务' || cmd === '任务列表' || cmd === '所有任务') {
    await godShowTasks(mm, channelId);
    return;
  }

  // 特殊命令：查看进度
  if (cmd === '进度' || cmd === '任务进度' || cmd === '查看进度') {
    await godShowProgress(mm, channelId);
    return;
  }

  // 特殊命令：建群（创建任务协作群）
  if (cmd.startsWith('建群 ') || cmd.startsWith('创建群 ') || cmd.startsWith('拉群 ') || cmd === '建群' || cmd === '创建群') {
    // 格式：建群 任务名称 / 任务ID
    const taskInfo = text.replace(/^(建群|创建群|拉群)\s*/i, '').trim();
    await godCreateGroup(mm, channelId, userId, taskInfo);
    return;
  }

  // 特殊命令：查看任务详情
  if (cmd.startsWith('任务详情 ') || cmd.startsWith('查看任务 ')) {
    const taskId = text.replace(/^(任务详情|查看任务)\s+/i, '').trim();
    await godShowTaskDetail(mm, channelId, taskId);
    return;
  }

  // 特殊命令：子Agent列表
  if (cmd === '子agent列表' || cmd === '子agent' || cmd === '所有agent' || cmd === '查看agent') {
    await godShowAgents(mm, channelId);
    return;
  }

  // 特殊命令：查看具体任务进度（格式：任务进度 task_xxx）
  if (cmd.startsWith('任务进度 ') || cmd.startsWith('查看任务 ')) {
    const taskId = text.replace(/^(任务进度|查看任务)\s+/, '').trim();
    await godShowTaskDetail(mm, channelId, taskId);
    return;
  }

  // 其他消息 → 发给上帝 LLM 处理
  const session = sessionMgr.getSession(userId);
  let replyMsg;
  try {
    const result = await acp.sendMessage(GOD_AGENT_ID, text);
    const choice = result?.choices?.[0]?.message;
    replyMsg = (choice?.content || result.content || '').replace(/```[\s\S]*?```/g, (m) => m.replace(/```/g, '')).trim();

    await acp.saveMessage(GOD_AGENT_ID, userId, 'user', text);
    await acp.saveMessage(GOD_AGENT_ID, userId, 'assistant', replyMsg);
  } catch (e) {
    console.error('[bot] God LLM error:', e.message);
    replyMsg = `❌ 上帝处理失败：${e.message}`;
  }

  await mm.postMessage(channelId, replyMsg);
}

// ── 上帝：显示所有子Agent ──────────────────────────────────
async function godShowAgents(mm, channelId) {
  try {
    const resp = await fetch(`${ACP_BACKEND_URL}/api/agent-registry/`);
    const data = await resp.json();
    const agents = data.agents || [];

    const lines = ['👥 **子Agent 列表：**\n'];
    agents.forEach((a, i) => {
      const cap = (a.capabilities || []).join('、');
      lines.push(`${i + 1}. **${a.name}**${a.description ? ` — ${a.description}` : ''}`);
      if (cap) lines.push(`   能力：${cap}`);
    });
    lines.push(`\n共 ${agents.length} 个子Agent`);

    await mm.postMessage(channelId, lines.join('\n'));
  } catch (e) {
    console.error('[bot] godShowAgents error:', e.message);
    await mm.postMessage(channelId, '❌ 获取子Agent列表失败：' + e.message);
  }
}

// ── 上帝：显示所有任务 ─────────────────────────────────────
async function godShowTasks(mm, channelId) {
  try {
    const resp = await fetch(`${ACP_BACKEND_URL}/api/tasks`);
    const data = await resp.json();
    const tasks = data.tasks || [];

    if (tasks.length === 0) {
      await mm.postMessage(channelId, '📋 当前没有进行中的任务。');
      return;
    }

    const lines = ['📋 **所有任务：**\n'];
    for (const task of tasks) {
      const statusMap = { pending: '⏳ 待开始', in_progress: '🔄 进行中', completed: '✅ 完成', cancelled: '❌ 已取消' };
      const status = statusMap[task.status] || task.status;
      lines.push(`**${task.title}** ${status}`);
      if (task.subTasks?.length > 0) {
        const done = task.subTasks.filter(s => s.status === 'completed').length;
        lines.push(`   子任务：${done}/${task.subTasks.length} 完成`);
      }
    }

    await mm.postMessage(channelId, lines.join('\n'));
  } catch (e) {
    console.error('[bot] godShowTasks error:', e.message);
    await mm.postMessage(channelId, '❌ 获取任务列表失败：' + e.message);
  }
}

// ── 上帝：显示总体进度 ─────────────────────────────────────
async function godShowProgress(mm, channelId) {
  try {
    const resp = await fetch(`${ACP_BACKEND_URL}/api/tasks/progress/all`);
    const data = await resp.json();
    const subTasks = data.subTasks || [];

    if (subTasks.length === 0) {
      await mm.postMessage(channelId, '📊 当前没有进行中的子任务。');
      return;
    }

    const lines = ['📊 **所有子任务进度：**\n'];
    for (const st of subTasks) {
      const bar = '█'.repeat(Math.floor(st.progress / 10)) + '░'.repeat(10 - Math.floor(st.progress / 10));
      const statusMap = { pending: '⏳', in_progress: '🔄', completed: '✅', failed: '❌' };
      lines.push(`${statusMap[st.status] || '❓'} **${st.taskTitle}** / ${st.title}`);
      lines.push(`   [${bar}] ${st.progress}% ${st.progressNote ? '— ' + st.progressNote : ''}`);
    }

    await mm.postMessage(channelId, lines.join('\n'));
  } catch (e) {
    console.error('[bot] godShowProgress error:', e.message);
    await mm.postMessage(channelId, '❌ 获取进度失败：' + e.message);
  }
}

// ── 上帝：显示具体任务详情 ─────────────────────────────────
async function godShowTaskDetail(mm, channelId, taskId) {
  try {
    const resp = await fetch(`${ACP_BACKEND_URL}/api/tasks/${taskId}`);
    if (!resp.ok) {
      await mm.postMessage(channelId, `❌ 任务不存在：${taskId}`);
      return;
    }
    const task = await resp.json();
    const statusMap = { pending: '⏳ 待开始', in_progress: '🔄 进行中', completed: '✅ 完成', cancelled: '❌ 已取消' };

    const lines = [`📋 **${task.title}** ${statusMap[task.status] || task.status}\n`];
    if (task.description) lines.push(`${task.description}\n`);
    lines.push(`创建时间：${new Date(task.createdAt).toLocaleString('zh-CN')}\n`);

    if (task.subTasks?.length > 0) {
      lines.push('\n**子任务：**');
      for (const st of task.subTasks) {
        const bar = '█'.repeat(Math.floor(st.progress / 10)) + '░'.repeat(10 - Math.floor(st.progress / 10));
        const statusMap2 = { pending: '⏳', in_progress: '🔄', completed: '✅', failed: '❌' };
        lines.push(`${statusMap2[st.status] || '❓'} ${st.title} (${st.agentName || '未分配'}) [${bar}] ${st.progress}%`);
        if (st.progressNote) lines.push(`   📝 ${st.progressNote}`);
        if (st.result) lines.push(`   📤 ${st.result}`);
      }
    }

    await mm.postMessage(channelId, lines.join('\n'));
  } catch (e) {
    console.error('[bot] godShowTaskDetail error:', e.message);
    await mm.postMessage(channelId, '❌ 获取任务详情失败：' + e.message);
  }
}

// ── 上帝：创建任务协作群 ───────────────────────────────────
// 创建 Mattermost 私有群聊，把老板拉进群实时观察进度
async function godCreateGroup(mm, channelId, userId, taskInfo) {
  if (!taskInfo) {
    await mm.postMessage(channelId, '请指定任务名称或任务ID。\n格式：`建群 任务名称` 或 `建群 任务ID`\n\n示例：`建群 市场调研`');
    return;
  }

  try {
    // 查找任务（按ID精确匹配或名称模糊匹配）
    const allResp = await fetch(`${ACP_BACKEND_URL}/api/tasks`);
    const allData = await allResp.json();
    const allTasks = allData.tasks || [];

    let targetTask = allTasks.find(t =>
      t.id === taskInfo || t.title.toLowerCase().includes(taskInfo.toLowerCase())
    );

    if (!targetTask) {
      await mm.postMessage(channelId, `❌ 未找到任务：「${taskInfo}」\n\n格式：\`建群 任务名称\` 或 \`建群 任务ID\``);
      return;
    }

    // 获取子Agent列表
    const regResp = await fetch(`${ACP_BACKEND_URL}/api/agent-registry/`);
    const regData = await regResp.json();
    const subAgents = (regData.agents || []).filter(a => !a.isGod);

    // 获取任务分配的子Agent
    const assignedAgents = targetTask.subTasks
      ?.map(st => subAgents.find(a => a.id === st.agentId))
      .filter(Boolean) || [];

    // 创建 Mattermost 私有群聊
    const channelName = `task-${targetTask.id.replace(/[^a-z0-9]/gi, '-').substring(0, 20)}`;
    const channelDisplayName = `📋 ${targetTask.title}`;

    const groupChannel = await mm.createPrivateChannel(
      channelName,
      channelDisplayName,
      [userId]  // 直接把老板加入群
    );

    // 发欢迎消息到群里
    const intro = [
      `👋 **任务协作群已创建！**`,
      ``,
      `**任务：** ${targetTask.title}`,
      `**任务ID：** \`${targetTask.id}\``,
      ``,
      `**参与子Agent：**`,
      ...assignedAgents.length > 0
        ? assignedAgents.map(a => `  • ${a.name}（${(a.capabilities || []).join('、')}）`)
        : ['  （暂无，已分配子Agent的任务会显示在这里）'],
      ``,
      `子Agent的工作进度会实时汇报到这里。`,
    ].join('\n');

    await mm.postMessage(groupChannel.id, intro);

    // 更新任务状态为进行中
    await fetch(`${ACP_BACKEND_URL}/api/tasks/${targetTask.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'in_progress' }),
    });

    await mm.postMessage(channelId,
      `✅ **任务协作群已创建！**\n\n` +
      `群名：${channelDisplayName}\n` +
      `参与Agent：${assignedAgents.length > 0 ? assignedAgents.map(a => a.name).join('、') : '（待分配）'}\n\n` +
      `你已被拉进群，实时观察子Agent工作进度。`
    );

    console.log(`[bot] God created group: ${groupChannel.id}, task: ${targetTask.title}, agents: ${assignedAgents.length}`);

  } catch (e) {
    console.error('[bot] godCreateGroup error:', e.message, e.stack);
    await mm.postMessage(channelId, '❌ 建群失败：' + e.message);
  }
}

// ── 提取子Agent回复中的进度汇报并上报 ─────────────────────
async function extractAndUpdateProgress(agentId, userId, replyText) {
  // 格式1：【进度:60%】
  const progressMatch = replyText.match(/【进度[：:]\s*(\d+)%?\s*】/);
  // 格式2：【汇报:完成了xxx】
  const reportMatch = replyText.match(/【汇报[：:]\s*(.+?)\s*】/);
  // 格式3：【状态:进行中】
  const statusMatch = replyText.match(/【状态[：:]\s*(\w+)\s*】/);

  if (!progressMatch && !reportMatch && !statusMatch) return;

  try {
    // 找到该 agent 最近的一个进行中的子任务
    const resp = await fetch(`${ACP_BACKEND_URL}/api/tasks/agent/${agentId}`);
    if (!resp.ok) return;
    const data = await resp.json();
    const activeTasks = (data.tasks || []).filter(t => t.status !== 'completed' && t.status !== 'cancelled');

    if (activeTasks.length === 0) return;
    const task = activeTasks[0]; // 取最新一个

    // 找到对应的子任务
    const subTask = task.subTasks?.find(s => s.agentId === agentId && s.status !== 'completed');
    if (!subTask) return;

    // 构建更新字段
    const updates = {};
    if (progressMatch) {
      updates.progress = parseInt(progressMatch[1], 10);
      if (updates.progress >= 100) {
        updates.status = 'completed';
      } else if (updates.status !== 'completed') {
        updates.status = 'in_progress';
      }
    }
    if (reportMatch) {
      updates.progressNote = reportMatch[1];
    }
    if (statusMatch) {
      const s = statusMatch[1];
      if (s.includes('完成') || s.includes('结束')) { updates.status = 'completed'; updates.progress = 100; }
      else if (s.includes('进行') || s.includes('中')) { updates.status = 'in_progress'; }
      else if (s.includes('失败')) { updates.status = 'failed'; }
    }

    if (Object.keys(updates).length === 0) return;

    // 上报给 Task API
    const updateResp = await fetch(`${ACP_BACKEND_URL}/api/tasks/${task.id}/sub-tasks/${subTask.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(updates),
    });

    if (updateResp.ok) {
      console.log(`[bot] Progress reported: ${task.title}/${subTask.title} → ${JSON.stringify(updates)}`);
    }
  } catch (e) {
    // 进度上报失败不影响正常回复
    console.error('[bot] extractAndUpdateProgress error:', e.message);
  }
}

// ── 运行 ─────────────────────────────────────────────────────
main().catch(console.error);

