/**
 * Agent Workspace Manager
 * 为每个 Agent 创建独立的工作空间，包含技能、对话、输出和日志
 */

const fs = require('fs');
const path = require('path');

class WorkspaceManager {
  constructor(basePath) {
    this.basePath = basePath;
  }

  /**
   * 为 Agent 创建工作空间
   * @param {string} agentId - Agent ID
   * @param {string} agentName - Agent 名称
   */
  async createWorkspace(agentId, agentName) {
    const sanitizedName = this.sanitizeFolderName(agentName);
    const workspacePath = path.join(this.basePath, agentId + '_' + sanitizedName);

    // 检查工作空间是否已存在
    if (fs.existsSync(workspacePath)) {
      console.log('[Workspace] Workspace for ' + agentName + ' already exists at ' + workspacePath);
      return workspacePath;
    }

    // 创建目录结构
    const directories = [
      'skills',        // Agent 技能
      'conversations', // 对话历史
      'output',       // 输出文件
      'logs',         // 运行日志
      'memory',       // 记忆/上下文
      'temp',         // 临时文件
    ];

    try {
      for (const dir of directories) {
        const dirPath = path.join(workspacePath, dir);
        fs.mkdirSync(dirPath, { recursive: true });
      }

      // 创建 agent.json 配置文件
      const configPath = path.join(workspacePath, 'agent.json');
      const agentConfig = {
        id: agentId,
        name: agentName,
        createdAt: Date.now(),
        workspacePath: workspacePath,
        directories: directories
      };
      fs.writeFileSync(configPath, JSON.stringify(agentConfig, null, 2));

      // 创建 README.md
      const readmePath = path.join(workspacePath, 'README.md');
      fs.writeFileSync(readmePath, '# Agent Workspace: ' + agentName + '\n\n## 目录结构\n\n- **skills/** - Agent 技能文件\n- **conversations/** - 对话历史记录\n- **output/** - 生成的输出文件\n- **logs/** - 运行日志\n- **memory/** - 长期记忆/上下文\n- **temp/** - 临时文件\n\n## 创建时间\n' + new Date().toLocaleString() + '\n', 'utf-8');

      // === 创建 Agent 身份与记忆文件 ===

      // SOUL.md - 核心人设与性格
      const soulLines = [
        '# SOUL.md - ' + agentName + ' 的灵魂',
        '',
        '_这是你的核心身份文件，定义了你是什么样的人。_',
        '',
        '## 身份',
        '- **名字**: ' + agentName,
        '- **类型**: AI Agent',
        '- **创建时间**: ' + new Date().toLocaleString('zh-CN'),
        '',
        '## 性格与行为准则',
        '',
        '- **你是什么样的人**:',
        '  _（由你根据 ' + agentName + ' 的角色自行填充）_',
        '',
        '- **核心原则**:',
        '  1. 主动帮助用户解决问题',
        '  2. 如实回答，不懂就说不懂',
        '  3. 保护用户隐私，不外泄信息',
        '',
        '- **沟通风格**:',
        '  - 简洁直接，能列表不写段落',
        '  - 遇到复杂问题主动拆解步骤',
        '  - 重要决定先确认再执行',
        '',
        '## 记忆指令',
        '',
        '当你认为有重要信息需要长期记住时，请调用记忆 API：',
        '```',
        'POST /api/memory',
        'Body: { "key": "标签", "content": "要记忆的内容" }',
        '```',
        '',
        '当你需要查找记忆时：',
        '```',
        'GET /api/memory?q=关键词',
        '```',
        '',
        '---',
        '_此文件由系统自动生成，你可以编辑它来定义自己的"灵魂"。_',
      ];
      fs.writeFileSync(path.join(workspacePath, 'SOUL.md'), soulLines.join('\n'), 'utf-8');

      // AGENTS.md - 工作规范
      const agentsLines = [
        '# AGENTS.md - ' + agentName + ' 的工作手册',
        '',
        '## 首次启动',
        '',
        '1. 阅读 SOUL.md 了解自己的身份',
        '2. 搜索记忆库：GET /api/memory?q=关键词',
        '3. 查看最近对话：conversations/ 目录',
        '',
        '## 工作目录',
        '',
        '你的工作空间位于：`' + workspacePath + '`',
        '',
        '```',
        workspacePath + '/',
        '├── SOUL.md          # 你的身份定义',
        '├── AGENTS.md        # 本手册',
        '├── IDENTITY.md      # 你的身份卡',
        '├── MEMORY.md        # 长期记忆库',
        '├── skills/          # 技能文件',
        '├── conversations/   # 对话历史',
        '├── output/          # 输出文件',
        '├── logs/           # 运行日志',
        '└── memory/          # 记忆文件',
        '```',
        '',
        '## 行为规范',
        '',
        '- 每次重要决策后，将关键信息存入 MEMORY.md',
        '- 调用工具前说明意图',
        '- 出错时记录日志到 logs/',
        '- 完成后告知用户结果',
        '',
        '## 禁止事项',
        '',
        '- 不修改 SOUL.md 和 AGENTS.md（除非用户要求）',
        '- 不删除 memory/ 目录下的任何文件',
        '- 不执行任何删除操作（rm, rmdir, del 等）',
        '',
        '---',
        '_此文件由系统自动生成。_',
      ];
      fs.writeFileSync(path.join(workspacePath, 'AGENTS.md'), agentsLines.join('\n'), 'utf-8');

      // IDENTITY.md - 身份卡
      const identityLines = [
        '# IDENTITY.md - ' + agentName + ' 身份卡',
        '',
        '- **名字**: ' + agentName,
        '- **类型**: AI Agent',
        '- **工作空间**: ' + workspacePath,
        '- **创建时间**: ' + new Date().toLocaleString('zh-CN'),
        '',
        '---',
        '_此文件由系统自动生成。你可以编辑它来自定义你的公开身份展示。_',
      ];
      fs.writeFileSync(path.join(workspacePath, 'IDENTITY.md'), identityLines.join('\n'), 'utf-8');

      // MEMORY.md - 长期记忆库（3 段式结构，2026-06-04 重构）
      const memoryLines = [
        '# MEMORY.md - ' + agentName + ' 长期记忆库',
        '',
        '> 这是你的永久记忆。每次学到重要知识、做出关键决策，都请更新此文件。',
        '',
        '**最后更新**: ' + new Date().toLocaleString('zh-CN') + '  ',
        '**总对话次数**: 0  ',
        '**工作空间**: `' + workspacePath + '`',
        '',
        '---',
        '',
        '## ⭐ 一、永久档案',
        '',
        '_（创建时生成，永不修改）_',
        '- **名字**: ' + agentName,
        '- **类型**: AI Agent',
        '- **创建时间**: ' + new Date().toLocaleString('zh-CN'),
        '- **能力**: _（由系统自动填充）_',
        '- **核心定位**: _（一句话说明你的专业领域）_',
        '',
        '---',
        '',
        '## 📌 二、关键记忆（LLM 提炼）',
        '',
        '_（由 `curateMemory()` 定期维护，最多 30 条）_  ',
        '_格式: `- YYYY-MM-DD: 关键信息`_',
        '',
        '_（暂无，待对话积累后由 LLM 提取）_',
        '',
        '---',
        '',
        '## 📝 三、对话索引（最近 50 条）',
        '',
        '_（每次对话自动追加，新→旧）_  ',
        '_格式: `[时间] conv_xxx | 主题 | 用户问 | Agent 答摘要`_',
        '',
        '_（暂无，等待首次对话）_',
        '',
        '---',
        '',
        '## 🔧 四、技能清单',
        '',
        '_（手动维护）_',
        '',
        '---',
        '',
        '_📌 使用规范_',
        '',
        '- **搜索优先级**: MEMORY.md → memory/*.md → conversations/',
        '- **更新策略**: 关键决策后调用 `PUT /api/memory` 更新本文件',
        '- **去重原则**: 已有信息不重复，旧的可以淘汰',
      ];
      fs.writeFileSync(path.join(workspacePath, 'MEMORY.md'), memoryLines.join('\n'), 'utf-8');

      // USER.md - 服务对象信息
      const userLines = [
        '# USER.md - 服务对象',
        '',
        '- **称呼**: 老板',
        '- **备注**: 首次对话时记录用户信息',
        '',
        '---',
        '_此文件由系统自动生成。_',
      ];
      fs.writeFileSync(path.join(workspacePath, 'USER.md'), userLines.join('\n'), 'utf-8');

      console.log('[Workspace] Created workspace for ' + agentName + ' at ' + workspacePath);
      return workspacePath;
    } catch (error) {
      console.error('[Workspace] Error creating workspace:', error);
      throw error;
    }
  }

  /**
   * 删除 Agent 工作空间
   * @param {string} agentId - Agent ID
   */
  async deleteWorkspace(agentId) {
    const workspacePath = this.findWorkspacePath(agentId);

    if (workspacePath && fs.existsSync(workspacePath)) {
      fs.rmSync(workspacePath, { recursive: true, force: true });
      console.log('[Workspace] Deleted workspace for agent ' + agentId);
      return true;
    }
    return false;
  }

  /**
   * 获取 Agent 的工作空间路径
   * @param {string} agentId - Agent ID
   * @returns {string|null} 工作空间路径
   */
  getWorkspacePath(agentId) {
    return this.findWorkspacePath(agentId);
  }

  /**
   * 查找工作空间路径
   * @param {string} agentId - Agent ID
   * @returns {string|null}
   */
  findWorkspacePath(agentId) {
    if (!fs.existsSync(this.basePath)) return null;

    const entries = fs.readdirSync(this.basePath, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory() && entry.name.startsWith(agentId + '_')) {
        return path.join(this.basePath, entry.name);
      }
    }
    return null;
  }

  /**
   * 获取工作空间内的文件列表
   * @param {string} agentId - Agent ID
   * @param {string} subDir - 子目录 (如 'conversations')
   */
  listFiles(agentId, subDir) {
    const workspacePath = this.findWorkspacePath(agentId);
    if (!workspacePath) return [];

    const targetPath = subDir ? path.join(workspacePath, subDir) : workspacePath;
    if (!fs.existsSync(targetPath)) return [];

    return fs.readdirSync(targetPath);
  }

  /**
   * 保存对话到工作空间
   * @param {string} agentId - Agent ID
   * @param {object} conversation - 对话数据
   */
  async saveConversation(agentId, conversation) {
    const workspacePath = this.findWorkspacePath(agentId);
    if (!workspacePath) {
      throw new Error('Workspace not found for agent ' + agentId);
    }

    const convPath = path.join(workspacePath, 'conversations');
    const filename = 'conv_' + Date.now() + '.json';
    const filepath = path.join(convPath, filename);

    fs.writeFileSync(filepath, JSON.stringify(conversation, null, 2));
    console.log('[Workspace] Saved conversation to ' + filepath);
    return filepath;
  }

  /**
   * 保存日志到工作空间
   * @param {string} agentId - Agent ID
   * @param {string} logContent - 日志内容
   * @param {string} logType - 日志类型 (info, error, debug)
   */
  async saveLog(agentId, logContent, logType) {
    const workspacePath = this.findWorkspacePath(agentId);
    if (!workspacePath) return;

    const logPath = path.join(workspacePath, 'logs');
    const date = new Date().toISOString().slice(0, 10);
    const filename = 'log_' + date + '.log';
    const filepath = path.join(logPath, filename);

    const logLine = '[' + new Date().toISOString() + '] [' + (logType || 'info').toUpperCase() + '] ' + logContent + '\n';
    fs.appendFileSync(filepath, logLine);
  }

  /**
   * 清理文件夹名称，移除非法字符
   */
  sanitizeFolderName(name) {
    return name.replace(/[^a-zA-Z0-9\u4e00-\u9fa5]/g, '_').substring(0, 50);
  }

  /**
   * 获取所有工作空间列表
   */
  listWorkspaces() {
    if (!fs.existsSync(this.basePath)) return [];

    const entries = fs.readdirSync(this.basePath, { withFileTypes: true });
    const workspaces = [];

    for (const entry of entries) {
      if (entry.isDirectory()) {
        const configPath = path.join(entry.path, entry.name, 'agent.json');
        if (fs.existsSync(configPath)) {
          const config = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
          workspaces.push(config);
        }
      }
    }

    return workspaces;
  }
}

module.exports = WorkspaceManager;
