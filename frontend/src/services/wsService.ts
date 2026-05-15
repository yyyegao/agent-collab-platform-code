/**
 * wsService.ts
 * WebSocket 服务 - 实时接收来自 Mattermost Bot 的消息
 * 
 * 连接 ACP Backend WebSocket，监听 mm_message 事件
 * 当用户在 ACP Frontend 打开某个 Agent 的聊天时，实时显示来自 Bot 的消息
 */

import { io, Socket } from 'socket.io-client';
import { useAppStore } from '../store';

let socket: Socket | null = null;
let currentUserId: string | null = null;

export function initWebSocket(userId?: string) {
  if (socket?.connected) return;

  currentUserId = userId || null;

  // 动态使用当前页面所在的主机（支持前端通过任意地址访问）
  const wsHost = `http://${window.location.hostname}:3001`;
  socket = io(wsHost, {
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionDelay: 2000,
    query: {
      type: 'frontend',
      userId: userId || '',
    },
  });

  socket.on('connect', () => {
    console.log('[WS] Connected to ACP Backend as frontend, userId:', userId);
  });

  socket.on('disconnect', () => {
    console.log('[WS] Disconnected from ACP Backend');
  });

  // 监听来自 Mattermost Bot 的消息（只收到广播给自己的）
  socket.on('mm_message', (data: {
    type: string;
    agentId: string;
    platformUserId: string;
    mmChannelId: string;
    message: { role: string; content: string };
  }) => {
    console.log('[WS] Received mm_message:', data);
    
    const state = useAppStore.getState();
    const { agentId, message } = data;

    // 找到当前用户正在与该 agent 聊天的 session
    const currentSessionId = state.currentSingleSessionId;
    const currentSession = state.sessions.find(s => s.id === currentSessionId);

    if (currentSession && currentSession.participants.includes(agentId)) {
      // 当前正在和该 agent 聊天，直接添加消息
      const msgObj = {
        id: `ws-${Date.now()}`,
        content: message.content,
        sender: message.role as 'user' | 'agent' | 'system',
        agentId,
        agentName: state.agents.find(a => a.id === agentId)?.name || agentId,
        timestamp: Date.now(),
      };
      useAppStore.getState().addMessage(msgObj, currentSessionId);
      console.log('[WS] Added message to current chat');
    } else {
      // 不在当前聊天，检查是否有该 agent 的 session
      const existingSession = state.sessions.find(
        s => s.type === 'single' && s.participants.includes(agentId)
      );
      if (existingSession) {
        const msgObj = {
          id: `ws-${Date.now()}`,
          content: message.content,
          sender: message.role as 'user' | 'agent' | 'system',
          agentId,
          agentName: state.agents.find(a => a.id === agentId)?.name || agentId,
          timestamp: Date.now(),
        };
        useAppStore.getState().addMessage(msgObj, existingSession.id);
        console.log('[WS] Added message to existing session');
      } else {
        console.log('[WS] No matching session found, skipping');
      }
    }
  });

  // ── 监听群消息事件 ────────────────────────────────────────
  // 当上帝通过 API 创建群/发群消息时，实时推送到 ACP Frontend
  socket.on('group_message', async (data: {
    type: string;
    groupId: string;
    agentId: string;
    agentName: string;
    content: string;
    userMessage?: string;
    agentReply?: string;
    timestamp: string;
  }) => {
    console.log('[WS] Received group_message:', data);
    
    const state = useAppStore.getState();

    const displayContent = data.agentReply || data.content || '';
    if (!displayContent) return;

    // 如果该群还没在 groupChats 里，先加载群列表
    if (!state.groupChats.find(g => g.id === data.groupId)) {
      console.log('[WS] Group not in cache, loading groups...');
      await state.loadGroups();
    }

    // 查找对应的群 session
    const groupSession = state.sessions.find(
      s => s.type === 'group' && s.id === data.groupId
    );

    if (groupSession) {
      const msgObj = {
        id: `ws-${Date.now()}`,
        content: displayContent,
        sender: 'agent' as 'user' | 'agent' | 'system',
        agentId: data.agentId,
        agentName: data.agentName || data.agentId,
        timestamp: new Date(data.timestamp).getTime(),
      };
      useAppStore.getState().addMessage(msgObj, groupSession.id);
      console.log('[WS] Added group_message to session:', groupSession.id);
    } else {
      console.log('[WS] No group session found, message saved to backend. groupId:', data.groupId);
    }
  });

  socket.on('connect_error', (err) => {
    console.error('[WS] Connection error:', err.message);
  });
}

export function disconnectWebSocket() {
  socket?.disconnect();
  socket = null;
}

export function getWebSocketUserId() {
  return currentUserId;
}
