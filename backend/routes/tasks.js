/**
 * routes/tasks.js
 * 任务管理路由
 * 
 * 提供：
 * GET    /api/tasks              - 列出所有任务
 * POST   /api/tasks              - 创建新任务（上帝使用）
 * GET    /api/tasks/:id          - 获取任务详情
 * PUT    /api/tasks/:id          - 更新任务状态
 * DELETE /api/tasks/:id          - 删除任务
 * POST   /api/tasks/:id/sub-tasks - 添加子任务
 * PUT    /api/tasks/:id/sub-tasks/:sid - 更新子任务状态
 * GET    /api/tasks/agent/:agentId - 获取某Agent的所有任务
 */

const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const { readCollection, writeCollection } = require('../utils/storage');

// ── 工具函数 ────────────────────────────────────────────────
function getTasks() {
  return readCollection('tasks');
}

function saveTasks(tasks) {
  writeCollection('tasks', tasks);
}

// ── 获取所有任务 ───────────────────────────────────────────
router.get('/', (req, res) => {
  const tasks = getTasks();
  res.json({ count: tasks.length, tasks });
});

// ── 创建任务 ───────────────────────────────────────────────
router.post('/', (req, res) => {
  const { title, description, createdBy, priority } = req.body;
  if (!title) return res.status(400).json({ error: 'title required' });

  const tasks = getTasks();
  const task = {
    id: `task_${uuidv4()}`,
    title,
    description: description || '',
    createdBy: createdBy || 'system',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    status: 'pending', // pending | in_progress | completed | cancelled
    priority: priority || 'normal',
    subTasks: [],
    assignedAgents: [],
    confirmationNeeded: true, // 默认需要人工确认
    confirmed: false,
    result: null, // 最终汇总结果
  };

  tasks.push(task);
  saveTasks(tasks);
  res.status(201).json(task);
});

// ── 获取任务详情 ───────────────────────────────────────────
router.get('/:id', (req, res) => {
  const tasks = getTasks();
  const task = tasks.find(t => t.id === req.params.id);
  if (!task) return res.status(404).json({ error: 'Task not found' });
  res.json(task);
});

// ── 更新任务状态 ───────────────────────────────────────────
router.put('/:id', (req, res) => {
  const tasks = getTasks();
  const idx = tasks.findIndex(t => t.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Task not found' });

  const { status, confirmationNeeded, confirmed, result, assignedAgents } = req.body;
  if (status) tasks[idx].status = status;
  if (confirmationNeeded !== undefined) tasks[idx].confirmationNeeded = confirmationNeeded;
  if (confirmed !== undefined) tasks[idx].confirmed = confirmed;
  if (result !== undefined) tasks[idx].result = result;
  if (assignedAgents !== undefined) tasks[idx].assignedAgents = assignedAgents;
  tasks[idx].updatedAt = new Date().toISOString();

  saveTasks(tasks);
  res.json(tasks[idx]);
});

// ── 删除任务 ───────────────────────────────────────────────
router.delete('/:id', (req, res) => {
  const tasks = getTasks();
  const idx = tasks.findIndex(t => t.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Task not found' });

  tasks.splice(idx, 1);
  saveTasks(tasks);
  res.json({ ok: true });
});

// ── 添加子任务 ─────────────────────────────────────────────
router.post('/:id/sub-tasks', (req, res) => {
  const tasks = getTasks();
  const task = tasks.find(t => t.id === req.params.id);
  if (!task) return res.status(404).json({ error: 'Task not found' });

  const { title, agentId, agentName } = req.body;
  if (!title) return res.status(400).json({ error: 'title required' });

  const subTask = {
    id: `st_${uuidv4()}`,
    title,
    agentId: agentId || null,
    agentName: agentName || '',
    status: 'pending', // pending | in_progress | completed | failed
    progress: 0, // 0-100
    progressNote: '', // 当前进度说明
    result: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  task.subTasks.push(subTask);
  task.updatedAt = new Date().toISOString();
  saveTasks(tasks);
  res.status(201).json(subTask);
});

// ── 更新子任务状态 ──────────────────────────────────────────
router.put('/:id/sub-tasks/:sid', (req, res) => {
  const tasks = getTasks();
  const task = tasks.find(t => t.id === req.params.id);
  if (!task) return res.status(404).json({ error: 'Task not found' });

  const subTask = task.subTasks.find(s => s.id === req.params.sid);
  if (!subTask) return res.status(404).json({ error: 'Sub-task not found' });

  const { status, progress, progressNote, result } = req.body;
  if (status) subTask.status = status;
  if (progress !== undefined) subTask.progress = Math.min(100, Math.max(0, progress));
  if (progressNote !== undefined) subTask.progressNote = progressNote;
  if (result !== undefined) subTask.result = result;
  subTask.updatedAt = new Date().toISOString();
  task.updatedAt = new Date().toISOString();

  // 如果所有子任务完成，自动更新主任务状态
  if (task.subTasks.every(s => s.status === 'completed')) {
    task.status = 'completed';
  } else if (task.subTasks.some(s => s.status === 'in_progress')) {
    task.status = 'in_progress';
  }

  saveTasks(tasks);
  res.json(subTask);
});

// ── 获取某 Agent 的所有任务 ────────────────────────────────
router.get('/agent/:agentId', (req, res) => {
  const tasks = getTasks();
  const agentId = req.params.agentId;
  const agentTasks = tasks.filter(t =>
    t.assignedAgents.includes(agentId) ||
    t.subTasks.some(s => s.agentId === agentId)
  );
  res.json({ count: agentTasks.length, tasks: agentTasks });
});

// ── 获取所有子任务进度（上帝用）────────────────────────────
router.get('/progress/all', (req, res) => {
  const tasks = getTasks();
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
  res.json({ count: allSubTasks.length, subTasks: allSubTasks });
});

module.exports = router;
