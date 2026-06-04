/**
 * 迁移现有 MEMORY.md 到 3 段式结构（2026-06-04 重构）
 *
 * 旧格式：流水账（每条对话记录重复全文）
 * 新格式：3 段式
 *   - 永久档案（创建时生成）
 *   - 关键记忆（LLM 提炼）
 *   - 对话索引（最近 50 条）
 *
 * 用法：
 *   node migrate-memory-md.js          # 干跑，只列出会迁移哪些
 *   node migrate-memory-md.js --apply  # 实际执行迁移
 */
const fs = require('fs');
const path = require('path');

const BACKEND_DIR = '/home/gxd/.openclaw/workspace/agent-collab-platform/backend';
const WORKSPACES_DIR = path.join(BACKEND_DIR, 'workspaces');

// 找"## 对话记录 [...]" 段落
const OLD_PATTERN = /^## 对话记录 \[[^\]]+\]\s*\n\n\*\*用户\*\*:[^\n]+\n\n\*\*Agent回复要点\*\*:[^\n]+/gm;
const NEW_MARKER = '## 📝 三、对话索引';

function detectFormat(content) {
  if (content.includes(NEW_MARKER)) return 'new';
  if (OLD_PATTERN.test(content)) return 'old';
  OLD_PATTERN.lastIndex = 0;
  return 'unknown';
}

function migrate(content, agentName) {
  // 1. 收集旧格式的对话记录
  const oldEntries = [];
  const matches = content.matchAll(OLD_PATTERN);
  for (const m of matches) {
    const text = m[0];
    const tsMatch = text.match(/\[([^\]]+)\]/);
    const userMatch = text.match(/\*\*用户\*\*: ([^\n]+)/);
    const agentMatch = text.match(/\*\*Agent回复要点\*\*: ([^\n]+)/);
    oldEntries.push({
      ts: tsMatch ? tsMatch[1] : 'unknown',
      user: userMatch ? userMatch[1].replace(/\.\.\.$/, '').trim() : '',
      agent: agentMatch ? agentMatch[1].replace(/\.\.\.$/, '').trim() : '',
    });
  }
  // 按时间倒序
  oldEntries.reverse();

  // 2. 生成新格式
  const now = new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' });
  let s = `# MEMORY.md - ${agentName} 长期记忆库\n\n`;
  s += `> 这是你的永久记忆。每次学到重要知识、做出关键决策，都请更新此文件。\n\n`;
  s += `**最后更新**: ${now}  \n`;
  s += `**总对话次数**: ${oldEntries.length}  \n\n`;
  s += `---\n\n`;
  s += `## ⭐ 一、永久档案\n\n`;
  s += `_（创建时生成）_\n`;
  s += `- **名字**: ${agentName}\n`;
  s += `- **类型**: AI Agent\n`;
  s += `- **能力**: _（由系统自动填充）_\n`;
  s += `- **核心定位**: _（一句话说明你的专业领域）_\n\n`;
  s += `---\n\n`;
  s += `## 📌 二、关键记忆（LLM 提炼）\n\n`;
  s += `_（由 curateMemory() 定期维护，最多 30 条）_  \n`;
  s += `_格式: \`- YYYY-MM-DD: 关键信息\`_\n\n`;
  s += `_（暂无，待对话积累后由 LLM 提取）_\n\n`;
  s += `---\n\n`;
  s += `## 📝 三、对话索引（最近 50 条）\n\n`;
  s += `_（每次对话自动追加，新→旧）_\n\n`;

  for (const e of oldEntries.slice(-50)) {
    const userShort = e.user.substring(0, 60).replace(/\n/g, ' ');
    const agentShort = e.agent.substring(0, 80).replace(/\n/g, ' ');
    s += `- [${e.ts}] 用户:"${userShort}..." | 答:"${agentShort}..."\n`;
  }

  s += `\n---\n\n`;
  s += `## 🔧 四、技能清单\n\n`;
  s += `_（手动维护）_\n`;
  return s;
}

const apply = process.argv.includes('--apply');
const targets = [];

for (const dirName of fs.readdirSync(WORKSPACES_DIR)) {
  const dirPath = path.join(WORKSPACES_DIR, dirName);
  if (!fs.statSync(dirPath).isDirectory()) continue;
  const memFile = path.join(dirPath, 'MEMORY.md');
  if (!fs.existsSync(memFile)) continue;

  const content = fs.readFileSync(memFile, 'utf-8');
  const fmt = detectFormat(content);
  if (fmt === 'old') {
    // 提取 agentName from dir name
    const agentName = dirName.split('_').slice(1).join('_') || 'Agent';
    targets.push({ dirName, memFile, agentName, size: content.length });
  }
}

console.log(`\n=== 迁移扫描 ===`);
console.log(`需迁移文件: ${targets.length} 个\n`);
if (targets.length === 0) {
  console.log('✅ 无需迁移');
  process.exit(0);
}

console.log('文件名 | 大小');
console.log('-'.repeat(60));
for (const t of targets) {
  console.log(`  ${t.dirName} | ${t.size} 字符`);
}

if (!apply) {
  console.log('\n💡 确认迁移？运行：');
  console.log('   node migrate-memory-md.js --apply');
  process.exit(0);
}

console.log('\n🔧 开始迁移...');
let ok = 0, fail = 0;
for (const t of targets) {
  try {
    const content = fs.readFileSync(t.memFile, 'utf-8');
    const newContent = migrate(content, t.agentName);
    fs.writeFileSync(t.memFile, newContent, 'utf-8');
    console.log(`  ✅ ${t.dirName}`);
    ok++;
  } catch (e) {
    console.log(`  ❌ ${t.dirName}: ${e.message}`);
    fail++;
  }
}
console.log(`\n完成：${ok} 成功, ${fail} 失败`);
