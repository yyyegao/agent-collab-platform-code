/**
 * routes/sessions.js
 * ACP Backend - Session 路由
 * 
 * 提供：
 * GET/POST  /api/sessions/get-or-create  - 为 Mattermost 用户获取/创建 session
 * POST      /api/sessions/push-message  - 将消息推送到 WebSocket（供 ACP Frontend 实时显示）
 */

const express = require('express');
const router = express.Router();

// 内存 session store（生产环境应持久化到 Redis/DB）
// key: `${platform}:${platformUserId}`
// value: { sessionId, agentId, createdAt, messages: [] }
const platformSessions = new Map();

function getSessionKey(platform, platformUserId) {
  return `${platform}:${platformUserId}`;
}

// ── 获取或创建 session ───────────────────────────────────────
router.post('/get-or-create', async (req, res) => {
  const { agentId, platform, platformUserId } = req.body;
  
  if (!agentId || !platform || !platformUserId) {
    return res.status(400).json({ error: 'Missing required fields' });
  }

  const key = getSessionKey(platform, platformUserId);
  let session = platformSessions.get(key);

  if (!session) {
    session = {
      sessionId: `mm_${platformUserId}_${Date.now()}`,
      agentId,
      platform,
      platformUserId,
      createdAt: new Date(),
      messages: []
    };
    platformSessions.set(key, session);
    console.log(`[sessions] Created new session: ${session.sessionId}`);
  } else {
    // 如果用户重新选了其他 agent，更新 agentId
    session.agentId = agentId;
    console.log(`[sessions] Updated session ${session.sessionId} to agent ${agentId}`);
  }

  res.json({ sessionId: session.sessionId, agentId: session.agentId });
});

// ── 获取 session 消息历史 ─────────────────────────────────────
router.get('/history/:platform/:platformUserId', async (req, res) => {
  const { platform, platformUserId } = req.params;
  const key = getSessionKey(platform, platformUserId);
  const session = platformSessions.get(key);
  
  if (!session) {
    return res.json({ messages: [] });
  }
  
  res.json({ messages: session.messages || [] });
});

// ── 推送消息到 WebSocket（供 ACP Frontend 实时显示）───────────
router.post('/push-message', async (req, res) => {
  const { agentId, platformUserId, mmChannelId, message, platform = 'mattermost' } = req.body;
  
  if (!agentId || !platformUserId || !message) {
    return res.status(400).json({ error: 'Missing required fields' });
  }

  const key = getSessionKey(platform, platformUserId);
  const session = platformSessions.get(key);
  
  // 存储消息
  if (session) {
    session.messages = session.messages || [];
    session.messages.push(message);
    // 最多保留 100 条
    if (session.messages.length > 100) {
      session.messages = session.messages.slice(-100);
    }
  }

  // 通过 socket.io 推送（只发给对应用户的 Frontend room，不广播给所有人）
  if (global._io) {
    // 发给对应用户的 Frontend
    global._io.to(`user.${platformUserId}`).emit('mm_message', {
      type: 'mm_message',
      agentId,
      platformUserId,
      mmChannelId,
      message
    });
    console.log(`[sessions] Emitted mm_message to user.${platformUserId}`);
  }

  res.json({ ok: true, delivered: global._wsClients?.size || 0 });
});

module.exports = router;
module.exports.platformSessions = platformSessions;
