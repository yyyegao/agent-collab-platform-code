/**
 * 清理孤儿工作空间
 * 找出 workspaces/ 下没有对应 agent 的目录
 *
 * 用法：
 *   node cleanup-orphan-workspaces.js          # 列出孤儿
 *   node cleanup-orphan-workspaces.js --delete # 删除孤儿（带确认）
 */
const fs = require('fs');
const path = require('path');

const BACKEND_DIR = '/home/gxd/.openclaw/workspace/agent-collab-platform/backend';
const WORKSPACES_DIR = path.join(BACKEND_DIR, 'workspaces');
const AGENTS_FILE = path.join(BACKEND_DIR, 'data/agents.json');

const agents = JSON.parse(fs.readFileSync(AGENTS_FILE, 'utf-8'));
const agentIds = new Set(agents.map(a => a.id));
const dirs = fs.readdirSync(WORKSPACES_DIR)
  .filter(d => fs.statSync(path.join(WORKSPACES_DIR, d)).isDirectory());

const orphaned = [];
const linked = [];

for (const d of dirs) {
  const id = d.split('_')[0];
  const name = d.split('_').slice(1).join('_');
  const dirPath = path.join(WORKSPACES_DIR, d);
  const stat = fs.statSync(dirPath);

  const info = {
    id,
    name,
    dirName: d,
    dirPath,
    sizeMB: (getDirSize(dirPath) / 1024 / 1024).toFixed(2),
    createdAt: stat.birthtime.toISOString().slice(0, 10),
  };

  if (agentIds.has(id)) {
    linked.push(info);
  } else {
    orphaned.push(info);
  }
}

function getDirSize(dir) {
  let size = 0;
  const items = fs.readdirSync(dir, { withFileTypes: true });
  for (const item of items) {
    const p = path.join(dir, item.name);
    if (item.isDirectory()) size += getDirSize(p);
    else size += fs.statSync(p).size;
  }
  return size;
}

console.log('\n=== 工作空间现状 ===');
console.log(`agents.json 中 agent 数: ${agents.length}`);
console.log(`workspaces/ 目录数: ${dirs.length}`);
console.log(`  ├─ 关联: ${linked.length}`);
console.log(`  └─ 孤儿: ${orphaned.length}`);

if (orphaned.length === 0) {
  console.log('\n✅ 没有孤儿，无需清理');
  process.exit(0);
}

const totalSize = orphaned.reduce((s, o) => s + parseFloat(o.sizeMB), 0).toFixed(2);
console.log(`\n孤儿总占用空间: ${totalSize} MB`);

console.log('\n=== 孤儿列表 ===');
console.log('id 前 8 位 | 创建日期 | 大小(MB) | 名字');
console.log('-'.repeat(80));
orphaned
  .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  .forEach(o => {
    console.log(`${o.id.slice(0, 8)}  | ${o.createdAt}  | ${o.sizeMB.padStart(7)} | ${o.name}`);
  });

if (process.argv.includes('--delete')) {
  console.log('\n🗑️  正在删除孤儿工作空间...');
  let deleted = 0;
  for (const o of orphaned) {
    try {
      fs.rmSync(o.dirPath, { recursive: true, force: true });
      console.log(`  ✅ 删除 ${o.dirName}`);
      deleted++;
    } catch (e) {
      console.log(`  ❌ 删除失败 ${o.dirName}: ${e.message}`);
    }
  }
  console.log(`\n✅ 完成：删除 ${deleted}/${orphaned.length} 个`);
} else {
  console.log('\n💡 确认要删除？运行：');
  console.log('   node cleanup-orphan-workspaces.js --delete');
}
