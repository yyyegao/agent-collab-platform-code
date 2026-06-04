#!/bin/bash
# ACP 平台健康检查 + 自动恢复
# 检查 backend/frontend/bot/openviking/gateway 5 个关键服务
# 任何挂了就 systemd restart

LOG="/home/gxd/.openclaw/workspace/agent-collab-platform/healthcheck.log"
TS=$(date '+%Y-%m-%d %H:%M:%S')

check_http() {
  local svc="${1:-}"
  local port="${2:-0}"
  local endpoint="${3:-/health}"
  local url="http://localhost:${port}${endpoint}"
  
  if ! systemctl --user is-active --quiet "$svc"; then
    echo "[$TS] ❌ $svc inactive → restart" >> "$LOG"
    systemctl --user restart "$svc" >> "$LOG" 2>&1
    return 1
  fi
  
  local code
  code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 5 "$url" 2>/dev/null)
  if [ "$code" != "200" ]; then
    echo "[$TS] ❌ $svc active but HTTP $code ($url) → restart" >> "$LOG"
    systemctl --user restart "$svc" >> "$LOG" 2>&1
    return 1
  fi
  
  echo "[$TS] ✅ $svc OK (port $port, HTTP 200)" >> "$LOG"
  return 0
}

check_active() {
  local svc="${1:-}"
  if ! systemctl --user is-active --quiet "$svc"; then
    echo "[$TS] ❌ $svc inactive → restart" >> "$LOG"
    systemctl --user restart "$svc" >> "$LOG" 2>&1
  else
    echo "[$TS] ✅ $svc OK (active, no HTTP)" >> "$LOG"
  fi
}

# 4 个核心服务 + OpenClaw gateway
check_http   agent-collab-backend  3001 /health
check_http   agent-collab-frontend 3003 /
check_active agent-collab-bot      # bot 不暴露 HTTP
check_http   openviking            1933 /health
check_active openclaw-gateway
