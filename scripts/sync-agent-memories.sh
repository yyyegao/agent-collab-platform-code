#!/bin/bash
# ACP Agent Memory 同步脚本
# 每天凌晨2点自动运行，将所有Agent的MEMORY.md同步到OpenViking记忆库

SOURCE_DIR="/home/gxd/.openclaw/workspace/agent-collab-platform/backend/workspaces"
BACKUP_DIR="/home/gxd/.openclaw/workspace/memory/agent-memories"
DATE=$(date +%Y-%m-%d)

# 创建备份目录（如果不存在）
mkdir -p "$BACKUP_DIR"

# 同步计数器
count=0

# 遍历所有Agent工作空间
for dir in "$SOURCE_DIR"/*/; do
    # 跳过非目录文件
    [ -d "$dir" ] || continue
    
    # 获取目录名（包含agent_id和名字）
    dirname=$(basename "$dir")
    
    # 查找MEMORY.md文件
    memory_file="$dir/MEMORY.md"
    if [ -f "$memory_file" ]; then
        # 检查文件是否有内容（不是空模板）
        if [ -s "$memory_file" ]; then
            # 复制到备份目录，保留原始名字
            cp "$memory_file" "$BACKUP_DIR/${dirname}_${DATE}.md"
            echo "[$(date)] 同步: $dirname"
            count=$((count + 1))
        fi
    fi
done

echo "[$(date)] Agent记忆同步完成: $count 个文件"
