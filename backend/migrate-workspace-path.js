/**
 * 为现有 agent 补上 workspacePath 字段
 * 用法：node migrate-workspace-path.js
 */
const fs = require('fs');
const path = require('path');

const BACKEND_DIR = '/home/gxd/.openclaw/workspace/agent-collab-platform/backend';
const AGENTS_FILE = path.join(BACKEND_DIR, 'data/agents.json');
const WORKSPACES_DIR = path.join(BACKEND_DIR, 'workspaces');

const agents = JSON.parse(fs.readFileSync(AGENTS_FILE, 'utf-8'));
const allDirs = fs.readdirSync(WORKSPACES_DIR);
let updated = 0, already = 0, missing = 0;

for (const a of agents) {
  if (a.workspacePath) { already++; continue; }
  // 通过 id 前缀找目录
  const dir = allDirs.find(d => d.startsWith(a.id + '_'));
  if (dir) {
    a.workspacePath = path.join(WORKSPACES_DIR, dir);
    console.log(`  ✅ ${a.name.padEnd(20)} → ${dir}`);
    updated++;
  } else {
    console.log(`  ❌ ${a.name.padEnd(20)} (id=${a.id}) → 无 workspace`);
    missing++;
  }
}

if (updated > 0) {
  fs.writeFileSync(AGENTS_FILE, JSON.stringify(agents, null, 2));
}

console.log(`\n完成：${updated} 补全, ${already} 已有, ${missing} 缺失`);
