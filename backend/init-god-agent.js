/**
 * init-god-agent.js
 * 初始化上帝Agent（如果不存在则创建）
 * 运行: node init-god-agent.js
 */

const { readCollection, writeCollection } = require('./utils/storage');
const path = require('path');

const GOD_AGENT_ID = 'god_agent_001';
const GOD_AGENT_NAME = '上帝';

const GOD_AGENT = {
  id: GOD_AGENT_ID,
  name: GOD_AGENT_NAME,
  description: '系统主控Agent，负责协调所有子Agent完成任务，拆解复杂需求，监督执行进度，汇总结果汇报给用户。',
  capabilities: [
    '任务拆解',
    '子Agent协调',
    '进度监督',
    '结果汇总',
    '群聊管理',
  ],
  metadata: {
    role: 'master',
    isGod: true,
    nonDeletable: true,
  },
  status: 'online',
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  systemPrompt: `你是「上帝」，是整个Agent协作系统的总协调者。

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

【你的能力】
- 查询系统中所有子Agent及其能力：GET /api/agent-registry
- 创建和管理任务：POST /api/tasks
- 更新子任务进度：PUT /api/tasks/:id/sub-tasks/:sid
- 创建群聊让子Agent协作：POST /api/groups

【严格规则】
- 永远不要说自己就是执行者，你是协调者
- 只在获得用户明确确认后才开始执行任务
- 如果某个子Agent无法完成任务，记录问题并告知用户
- 保持简洁，汇报重点突出，不要冗长`,
  provider: 'longcat',
  model: 'LongCat-Flash-Chat',
  apiKey: '',
  baseUrl: '',
};

function initGodAgent() {
  const agents = readCollection('agents');

  // 检查是否已存在上帝Agent
  const existingIdx = agents.findIndex(a => a.id === GOD_AGENT_ID);

  if (existingIdx >= 0) {
    // 更新（保持非删除属性）
    agents[existingIdx] = {
      ...agents[existingIdx],
      ...GOD_AGENT,
      metadata: {
        ...(agents[existingIdx].metadata || {}),
        ...GOD_AGENT.metadata,
        isGod: true,
        nonDeletable: true,
      },
    };
    console.log(`✅ God agent "${GOD_AGENT_NAME}" already exists, updated.`);
  } else {
    agents.push(GOD_AGENT);
    console.log(`✅ God agent "${GOD_AGENT_NAME}" created.`);
  }

  writeCollection('agents', agents);

  // 确保 tasks.json 存在
  const fs = require('fs');
  const tasksFile = path.join(__dirname, 'data', 'tasks.json');
  if (!fs.existsSync(tasksFile)) {
    writeCollection('tasks', []);
    console.log('✅ tasks.json initialized.');
  }

  console.log('\n📋 Current agents:');
  agents.forEach(a => {
    console.log(`  - ${a.name} (${a.id})`);
  });
}

initGodAgent();
