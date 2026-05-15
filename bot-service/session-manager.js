/**
 * session-manager.js
 * 管理 Mattermost 用户与 ACP Agent 之间的 session 映射
 *
 * 映射结构:
 *   mmSession[mmUserId] = {
 *     agentId: string,       // 当前选定的 ACP agent ID
 *     acpSessionId: string,  // ACP backend session ID
 *     channelId: string,     // Mattermost DM channel ID
 *     lastActivity: Date
 *   }
 */

const fs = require('fs');
const path = require('path');

const SESSION_FILE = path.join(__dirname, 'data', 'sessions.json');

// 确保 data 目录存在
const dataDir = path.dirname(SESSION_FILE);
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

// 内存 session 存储
const sessions = new Map();

// 从磁盘加载已有 session
function loadSessions() {
  try {
    if (fs.existsSync(SESSION_FILE)) {
      const data = JSON.parse(fs.readFileSync(SESSION_FILE, 'utf8'));
      for (const [mmUserId, s] of Object.entries(data)) {
        sessions.set(mmUserId, s);
      }
      console.log(`[session] Loaded ${sessions.size} sessions from disk`);
    }
  } catch (e) {
    console.error('[session] Failed to load sessions:', e.message);
  }
}

// 保存所有 session 到磁盘
function saveSessions() {
  try {
    const obj = Object.fromEntries(sessions);
    fs.writeFileSync(SESSION_FILE, JSON.stringify(obj, null, 2), 'utf8');
  } catch (e) {
    console.error('[session] Failed to save sessions:', e.message);
  }
}

// 启动时加载
loadSessions();

function getSession(mmUserId) {
  return sessions.get(mmUserId);
}

function setSession(mmUserId, data) {
  sessions.set(mmUserId, {
    ...data,
    lastActivity: new Date()
  });
  saveSessions(); // 持久化
}

function clearSession(mmUserId) {
  sessions.delete(mmUserId);
  saveSessions();
}

function getAllSessions() {
  return Array.from(sessions.entries()).map(([mmUserId, s]) => ({
    mmUserId,
    ...s
  }));
}

// 清理超时 session（30分钟无活动）
function cleanupStaleSessions(maxAgeMs = 30 * 60 * 1000) {
  const now = Date.now();
  for (const [mmUserId, s] of sessions.entries()) {
    if (now - new Date(s.lastActivity).getTime() > maxAgeMs) {
      console.log(`[session] Cleaning stale session for ${mmUserId}`);
      sessions.delete(mmUserId);
    }
  }
  if (sessions.size > 0) saveSessions();
}

// 每10分钟清理一次
setInterval(cleanupStaleSessions, 10 * 60 * 1000);

module.exports = { getSession, setSession, clearSession, getAllSessions };
