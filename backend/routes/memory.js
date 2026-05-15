/**
 * Memory API Routes
 * 为 Agent 提供长期记忆的读写接口
 */
const express = require('express');
const router = express.Router();
const path = require('path');
const fs = require('fs');
const { v4: uuidv4 } = require('uuid');

const workspaceManager = new (require('../utils/workspaceManager'))(
  require('path').join(__dirname, '../workspaces')
);

// 规范化 key 为安全文件名
function sanitizeKey(key) {
  return String(key)
    .replace(/[^a-zA-Z0-9\u4e00-\u9fa5_\-]/g, '_')
    .substring(0, 50);
}

// GET /api/memory - 列出某 Agent 的所有记忆（AgentId 通过 header 传递）
router.get('/', (req, res) => {
  const agentId = req.headers['x-agent-id'];
  if (!agentId) return res.status(400).json({ error: 'x-agent-id header required' });

  const workspacePath = workspaceManager.getWorkspacePath(agentId);
  if (!workspacePath) return res.status(404).json({ error: 'Workspace not found' });

  const memoryDir = path.join(workspacePath, 'memory');
  if (!fs.existsSync(memoryDir)) return res.json({ memories: [] });

  const q = (req.query.q || '').toLowerCase();
  const files = fs.readdirSync(memoryDir).filter(f => f.endsWith('.md') || f.endsWith('.json'));

  const memories = files
    .map(f => {
      const content = fs.readFileSync(path.join(memoryDir, f), 'utf-8');
      return { file: f, content };
    })
    .filter(m => !q || m.content.toLowerCase().includes(q))
    .slice(0, 20); // 最多返回20条

  res.json({ memories });
});

// POST /api/memory - 保存一条记忆
router.post('/', (req, res) => {
  const agentId = req.headers['x-agent-id'];
  if (!agentId) return res.status(400).json({ error: 'x-agent-id header required' });

  const workspacePath = workspaceManager.getWorkspacePath(agentId);
  if (!workspacePath) return res.status(404).json({ error: 'Workspace not found' });

  const memoryDir = path.join(workspacePath, 'memory');
  if (!fs.existsSync(memoryDir)) {
    fs.mkdirSync(memoryDir, { recursive: true });
  }

  const { key, content } = req.body;
  if (!key || !content) {
    return res.status(400).json({ error: 'key and content are required' });
  }

  const safeKey = sanitizeKey(key);
  const timestamp = Date.now();
  const filename = `${safeKey}_${timestamp}.md`;
  const filepath = path.join(memoryDir, filename);

  const memoryContent = `<!-- Memory: ${key} | ${new Date(timestamp).toLocaleString('zh-CN')} -->\n\n${content}\n`;
  fs.writeFileSync(filepath, memoryContent, 'utf-8');

  res.json({ success: true, file: filename, path: filepath });
});

// PUT /api/memory - 更新 MEMORY.md 主记忆文件
router.put('/', (req, res) => {
  const agentId = req.headers['x-agent-id'];
  if (!agentId) return res.status(400).json({ error: 'x-agent-id header required' });

  const workspacePath = workspaceManager.getWorkspacePath(agentId);
  if (!workspacePath) return res.status(404).json({ error: 'Workspace not found' });

  const { content } = req.body;
  if (content === undefined) return res.status(400).json({ error: 'content is required' });

  const memoryMdPath = path.join(workspacePath, 'MEMORY.md');
  fs.writeFileSync(memoryMdPath, content, 'utf-8');

  res.json({ success: true, path: memoryMdPath });
});

// GET /api/memory/main - 读取 MEMORY.md 主记忆文件
router.get('/main', (req, res) => {
  const agentId = req.headers['x-agent-id'];
  if (!agentId) return res.status(400).json({ error: 'x-agent-id header required' });

  const workspacePath = workspaceManager.getWorkspacePath(agentId);
  if (!workspacePath) return res.status(404).json({ error: 'Workspace not found' });

  const memoryMdPath = path.join(workspacePath, 'MEMORY.md');
  if (!fs.existsSync(memoryMdPath)) {
    return res.json({ content: '' });
  }

  res.json({ content: fs.readFileSync(memoryMdPath, 'utf-8') });
});

module.exports = router;
