import React, { useState, useMemo } from 'react';
import { AgentConfig, ChatSession } from '../types';
import { useAppStore } from '../store';

interface AgentChatListProps {
  agents: AgentConfig[];
  sessions: ChatSession[];
  currentSessionId: string | null;
  onSelectSession: (sessionId: string) => void;
  onNewChat: (agentId: string) => void;
}

export const AgentChatList: React.FC<AgentChatListProps> = ({
  agents,
  sessions,
  currentSessionId,
  onSelectSession,
  onNewChat,
}) => {
  const { togglePinSession } = useAppStore();
  const [hoveredSession, setHoveredSession] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  // 模糊搜索匹配函数
  const fuzzyMatch = (str: string, query: string): boolean => {
    if (!query) return true;
    const s = str.toLowerCase();
    const q = query.toLowerCase();
    // 简单模糊：包含搜索词 或 首字母匹配
    return s.includes(q) || s.split(' ').some(word => word.startsWith(q));
  };

  // 筛选单聊会话
  const singleSessions = useMemo(() => {
    return sessions
      .filter(s => s.type === 'single')
      .sort((a, b) => {
        if (a.pinned && !b.pinned) return -1;
        if (!a.pinned && b.pinned) return 1;
        const ta = typeof a.updatedAt === 'string' ? new Date(a.updatedAt).getTime() : (a.updatedAt || 0);
        const tb = typeof b.updatedAt === 'string' ? new Date(b.updatedAt).getTime() : (b.updatedAt || 0);
        return tb - ta;
      });
  }, [sessions]);

  // 过滤后的有会话Agent
  const filteredSessions = useMemo(() => {
    return singleSessions.filter(session => {
      const agent = agents.find(a => session.participants.includes(a.id));
      if (!agent) return false;
      return fuzzyMatch(agent.name, searchQuery);
    });
  }, [singleSessions, agents, searchQuery]);

  // 过滤后的无会话Agent
  const filteredAgents = useMemo(() => {
    return agents.filter(agent => {
      // 排除已有会话的Agent
      if (singleSessions.find(s => s.participants.includes(agent.id))) return false;
      return fuzzyMatch(agent.name, searchQuery);
    });
  }, [agents, singleSessions, searchQuery]);

  return (
    <div className="p-4">
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-base font-semibold text-txt-primary">单聊</h2>
        <span className="text-xs text-txt-muted">{agents.length} Agents</span>
      </div>

      {/* 搜索框 */}
      <div className="mb-3">
        <input
          type="text"
          value={searchQuery}
          onChange={e => setSearchQuery(e.target.value)}
          placeholder="搜索 Agent..."
          className="w-full px-3 py-2 border border-warm-200 rounded-lg text-sm focus:outline-none focus:border-accent-orange bg-white"
        />
      </div>

      <div className="space-y-2">
        {/* 有会话的 Agent */}
        {filteredSessions.map(session => {
          const agent = agents.find(a => session.participants.includes(a.id));
          if (!agent) return null;
          const isSelected = currentSessionId === session.id;
          return (
            <div
              key={session.id}
              onClick={() => onSelectSession(session.id)}
              onMouseEnter={() => setHoveredSession(session.id)}
              onMouseLeave={() => setHoveredSession(null)}
              className={`card-warm p-3 cursor-pointer mb-2 transition-all relative ${
                isSelected ? 'ring-2 ring-accent-orange border-accent-orange' : ''
              } ${session.pinned ? 'bg-orange-50 border border-orange-200' : ''}`}
            >
              {session.pinned && (
                <div className="absolute -top-px left-3 right-3 h-0.5 bg-orange-400 rounded-b" />
              )}
              <div className="flex items-center gap-3">
                <div className="relative">
                  <div className="w-10 h-10 rounded-xl overflow-hidden flex items-center justify-center text-white font-semibold text-sm"
                    style={{ background: agent.avatar ? 'transparent' : 'linear-gradient(135deg, #e85d04, #dc4a00)' }}>
                    {agent.avatar ? (
                      <img src={agent.avatar} alt={agent.name} className="w-full h-full object-cover" />
                    ) : (
                      agent.name[0]
                    )}
                  </div>
                  {agent.status === 'online' && (
                    <span className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full status-online border-2 border-white" />
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between">
                    <h3 className="font-medium text-txt-primary truncate text-sm">{agent.name}</h3>
                    <div className="flex items-center gap-1">
                      <span className="text-xs text-txt-muted">
                        {new Date(session.updatedAt).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })}
                      </span>
                      <button
                        onClick={(e) => { e.stopPropagation(); togglePinSession(session.id); }}
                        className={`w-6 h-6 rounded-full flex items-center justify-center text-xs transition-all ${
                          session.pinned
                            ? 'text-orange-500 hover:text-orange-700'
                            : hoveredSession === session.id
                            ? 'text-gray-400 hover:text-orange-400'
                            : 'text-gray-300 opacity-0'
                        }`}
                        title={session.pinned ? '取消置顶' : '置顶'}
                      >
                        {session.pinned ? '📌' : '📍'}
                      </button>
                    </div>
                  </div>
                  <p className="text-xs text-txt-muted truncate mt-0.5">
                    {session.messages[session.messages.length - 1]?.content.slice(0, 30) || '暂无消息'}
                  </p>
                </div>
              </div>
            </div>
          );
        })}

        {/* 没有会话的 Agent */}
        {filteredAgents.map(agent => (
          <div
            key={agent.id}
            onClick={() => onNewChat(agent.id)}
            className="card-warm p-3 cursor-pointer mb-2 hover:border-accent-orange transition-all"
          >
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl overflow-hidden flex items-center justify-center text-white font-semibold text-sm"
                style={{ background: agent.avatar ? 'transparent' : '#d6d3d1' }}>
                {agent.avatar ? (
                  <img src={agent.avatar} alt={agent.name} className="w-full h-full object-cover" />
                ) : (
                  agent.name[0]
                )}
              </div>
              <div className="flex-1">
                <h3 className="font-medium text-txt-primary text-sm">{agent.name}</h3>
                <p className="text-xs text-txt-muted">点击开始对话</p>
              </div>
              <div className="w-6 h-6 rounded-full bg-warm-100 flex items-center justify-center">
                <svg className="w-4 h-4 text-accent-orange" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                </svg>
              </div>
            </div>
          </div>
        ))}

        {/* 无结果提示 */}
        {filteredSessions.length === 0 && filteredAgents.length === 0 && searchQuery && (
          <div className="text-center py-4 text-txt-muted text-sm">
            未找到匹配的 Agent
          </div>
        )}
      </div>
    </div>
  );
};
