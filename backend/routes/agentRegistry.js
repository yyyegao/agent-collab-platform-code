/**
 * routes/agentRegistry.js
 * Agent 注册表 — 上帝查询所有子Agent的接口
 */

const express = require('express');
const router = express.Router();
const { readCollection } = require('../utils/storage');

// God Agent ID（不可删除，不可修改）
const GOD_AGENT_ID = 'god_agent_001';
const GOD_AGENT_NAME = '上帝';

// ── 获取所有子Agent（排除上帝自己）───────────────────────
router.get('/', (req, res) => {
  const agents = readCollection('agents');
  const subAgents = agents
    .filter(a => a.id !== GOD_AGENT_ID)
    .map(a => ({
      id: a.id,
      name: a.name,
      description: a.description || '',
      capabilities: a.capabilities || [],
      status: a.status || 'offline',
      createdAt: a.createdAt,
    }));
  res.json({ count: subAgents.length, agents: subAgents });
});

// ── 获取单个 Agent 详情 ──────────────────────────────────
router.get('/:id', (req, res) => {
  const agents = readCollection('agents');
  const agent = agents.find(a => a.id === req.params.id);
  if (!agent) return res.status(404).json({ error: 'Agent not found' });

  res.json({
    id: agent.id,
    name: agent.name,
    description: agent.description || '',
    capabilities: agent.capabilities || [],
    status: agent.status || 'offline',
    systemPrompt: agent.systemPrompt || '',
  });
});

// ── 上帝 Agent 元信息 ────────────────────────────────────
router.get('/god/info', (req, res) => {
  res.json({
    id: GOD_AGENT_ID,
    name: GOD_AGENT_NAME,
    role: 'master',
    description: '系统主控Agent，负责协调所有子Agent完成任务',
  });
});

// ── 根据能力搜索 Agent ────────────────────────────────────
router.get('/find/by-capability', (req, res) => {
  const { q } = req.query;
  if (!q) return res.status(400).json({ error: 'q (capability query) required' });

  const agents = readCollection('agents');
  const qLower = q.toLowerCase();
  const matched = agents
    .filter(a => a.id !== GOD_AGENT_ID)
    .filter(a => {
      const caps = (a.capabilities || []).map(c => c.toLowerCase());
      const desc = (a.description || '').toLowerCase();
      return caps.some(c => c.includes(qLower)) || desc.includes(qLower);
    })
    .map(a => ({
      id: a.id,
      name: a.name,
      capabilities: a.capabilities || [],
      matchReason: 'capability/description match',
    }));

  res.json({ count: matched.length, agents: matched });
});

module.exports = router;
module.exports.GOD_AGENT_ID = GOD_AGENT_ID;
module.exports.GOD_AGENT_NAME = GOD_AGENT_NAME;
