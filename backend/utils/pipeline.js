/**
 * Pipeline 状态管理
 * 用于上帝发起的顺序协作流水线（agent1 → agent2 → agent3）
 * 上帝创建流水线后，系统自动接力：每步完成后自动派发下一步，结果作为下一步的 context
 * 所有步完成后，自动把汇总发给上帝
 */

const fs = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid');

const dataDir = path.join(__dirname, '..', 'data');
const PIPELINES_FILE = path.join(dataDir, 'pipelines.json');

// 确保文件存在
function ensureFile() {
  if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
  if (!fs.existsSync(PIPELINES_FILE)) fs.writeFileSync(PIPELINES_FILE, '[]', 'utf-8');
}

function readAll() {
  ensureFile();
  try {
    return JSON.parse(fs.readFileSync(PIPELINES_FILE, 'utf-8'));
  } catch (e) {
    return [];
  }
}

function writeAll(pipelines) {
  ensureFile();
  fs.writeFileSync(PIPELINES_FILE, JSON.stringify(pipelines, null, 2));
}

/**
 * 创建一条流水线
 * @param {string} taskTitle - 任务标题
 * @param {string} createdBy - 创建者 agentId
 * @param {Array<{agentId, agentName, prompt}>} steps - 步骤数组
 * @returns {object} 新创建的 pipeline
 */
function createPipeline(taskTitle, createdBy, steps) {
  if (!Array.isArray(steps) || steps.length === 0) {
    throw new Error('steps 必须是非空数组');
  }
  if (!steps.every(s => s.agentId && s.agentName && s.prompt)) {
    throw new Error('每个 step 必须包含 agentId、agentName、prompt');
  }

  const now = new Date().toISOString();
  const pipeline = {
    id: `pipe_${uuidv4().substring(0, 8)}`,
    taskTitle: taskTitle || '未命名任务',
    createdBy,
    createdAt: now,
    updatedAt: now,
    status: 'in_progress',  // in_progress | completed | failed
    currentStep: 0,
    steps: steps.map((s, idx) => ({
      order: idx,
      agentId: s.agentId,
      agentName: s.agentName,
      prompt: s.prompt,
      status: idx === 0 ? 'in_progress' : 'pending',  // pending | in_progress | completed | failed
      context: idx === 0 ? '' : null,  // 第一步无 context，后续步骤 context 由前一步结果填入
      result: null,
      startedAt: idx === 0 ? now : null,
      completedAt: null,
      error: null,
    })),
    finalSummary: null,
  };

  const all = readAll();
  all.push(pipeline);
  writeAll(all);
  console.log(`[Pipeline] 创建流水线 ${pipeline.id} 任务="${taskTitle}" 共${steps.length}步`);
  return pipeline;
}

/**
 * 根据 ID 获取 pipeline
 */
function getPipeline(id) {
  return readAll().find(p => p.id === id);
}

/**
 * 更新 pipeline（整体替换同 ID 的记录）
 */
function updatePipeline(id, updater) {
  const all = readAll();
  const idx = all.findIndex(p => p.id === id);
  if (idx === -1) throw new Error(`Pipeline ${id} 不存在`);
  const updated = updater({ ...all[idx] });
  updated.updatedAt = new Date().toISOString();
  all[idx] = updated;
  writeAll(all);
  return updated;
}

/**
 * 标记当前步骤完成，并填入结果
 */
function completeCurrentStep(pipelineId, result) {
  return updatePipeline(pipelineId, (p) => {
    const step = p.steps[p.currentStep];
    step.status = 'completed';
    step.result = result;
    step.completedAt = new Date().toISOString();
    p.currentStep += 1;
    // 把当前步的结果预填到下一步的 context 字段
    if (p.currentStep < p.steps.length) {
      p.steps[p.currentStep].status = 'in_progress';
      p.steps[p.currentStep].startedAt = new Date().toISOString();
      p.steps[p.currentStep].context = `【上一步 ${step.agentName} 的结果】\n${result}`;
    }
    return p;
  });
}

/**
 * 标记当前步骤失败
 */
function failCurrentStep(pipelineId, error) {
  return updatePipeline(pipelineId, (p) => {
    const step = p.steps[p.currentStep];
    step.status = 'failed';
    step.error = error;
    step.completedAt = new Date().toISOString();
    p.status = 'failed';
    return p;
  });
}

/**
 * 完成整个 pipeline
 */
function startStep(pipelineId, stepIndex) {
  return updatePipeline(pipelineId, (p) => {
    if (p.steps[stepIndex]) {
      p.steps[stepIndex].status = 'running';
      p.steps[stepIndex].startedAt = new Date().toISOString();
    }
    return p;
  });
}

function finishPipeline(pipelineId, finalSummary) {
  return updatePipeline(pipelineId, (p) => {
    p.status = 'completed';
    p.finalSummary = finalSummary;
    return p;
  });
}

/**
 * 列出所有 in_progress 的 pipeline（用于监控/恢复）
 */
function listInProgress() {
  return readAll().filter(p => p.status === 'in_progress');
}

module.exports = {
  startStep,
  updatePipeline,
  createPipeline,
  getPipeline,
  updatePipeline,
  completeCurrentStep,
  failCurrentStep,
  finishPipeline,
  listInProgress,
  PIPELINES_FILE,
};
