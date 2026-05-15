/**
 * acp-client.js
 * 与 ACP Backend 通信的客户端
 * 
 * ACP Backend URL: http://localhost:3001
 */

const axios = require('axios');

const BASE_URL = process.env.ACP_BACKEND_URL || 'http://localhost:3001';

const client = axios.create({
  baseURL: BASE_URL,
  timeout: 120000,  // LLM 对话可能较慢
  headers: { 'Content-Type': 'application/json' }
});

// ── 获取所有 Agent ─────────────────────────────────────────
async function getAgents() {
  const res = await client.get('/api/agents');
  return res.data; // { agents: [...] }
}

// ── 获取单个 Agent 的完整配置 ───────────────────────────────
async function getAgent(agentId) {
  const res = await client.get(`/api/agents/${agentId}`);
  return res.data;
}

// ── 发送对话消息（使用 Agent 自己的 API Key）─────────────────
// Bot 通过 Agent 配置中的 API Key 调用 LLM
async function sendMessage(agentId, message) {
  // 1. 获取 Agent 配置（包含 API Key 和 provider）
  const agent = await getAgent(agentId);
  
  if (!agent.apiKey) {
    throw new Error(`Agent ${agent.name} 未配置 API Key，无法回复`);
  }

  // 2. 用 Agent 自己的配置调用 /api/llm/chat
  //    需要在 header 里传 x-api-key，backend 会透传到 LLM
  const res = await client.post('/api/llm/chat', {
    agentId,
    messages: [{ role: 'user', content: message }],
    // 以下字段用于 backend 路由到正确的 LLM
    provider: agent.provider,
    model: agent.model,
    baseUrl: agent.baseUrl,
    temperature: agent.temperature,
    maxTokens: agent.maxTokens,
  }, {
    headers: {
      'x-api-key': agent.apiKey,
      'x-agent-id': agentId,
    },
    timeout: 30000, // LLM 回复超时 30 秒
  });
  
  return res.data;
}

// ── 获取对话历史 ───────────────────────────────────────────
async function getConversation(agentId, limit = 50) {
  const res = await client.get(`/api/agents/${agentId}/conversation`, {
    params: { limit }
  });
  return res.data;
}

// ── 获取/创建 session ───────────────────────────────────────
async function getOrCreateSession(agentId, mmUserId) {
  const res = await client.post('/api/sessions/get-or-create', {
    agentId,
    platform: 'mattermost',
    platformUserId: mmUserId
  });
  return res.data;
}

// ── 主动推送消息到 WebSocket（让 ACP Frontend 实时显示）───
async function pushBotMessage(agentId, mmUserId, mmChannelId, text, isUser = true) {
  try {
    await client.post('/api/sessions/push-message', {
      agentId,
      platformUserId: mmUserId,
      mmChannelId,
      message: { role: isUser ? 'user' : 'assistant', content: text },
      platform: 'mattermost'
    });
  } catch (e) {
    // WebSocket 推送失败不影响主流程
    console.warn('[acp-client] push message failed:', e.message);
  }
}

// ── 保存消息到 Agent 对话历史（供 ACP Frontend 轮询获取）───
async function saveMessage(agentId, mmUserId, role, content) {
  try {
    await client.post(`/api/agents/${agentId}/conversation`, {
      userId: mmUserId,
      role,
      content
    });
  } catch (e) {
    console.warn('[acp-client] save message failed:', e.message);
  }
}

module.exports = { getAgents, getAgent, sendMessage, getConversation, getOrCreateSession, pushBotMessage, saveMessage };
