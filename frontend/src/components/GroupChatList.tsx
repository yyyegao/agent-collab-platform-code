import React, { useState, useMemo } from 'react';
import { GroupChat, AgentConfig, ChatSession } from '../types';
import { useAppStore } from '../store';

interface GroupChatListProps {
  groupChats: GroupChat[];
  sessions: ChatSession[];
  agents: AgentConfig[];
  currentGroupId: string | null;
  onSelectGroup: (groupId: string) => void;
  onCreateGroup: () => void;
}

export const GroupChatList: React.FC<GroupChatListProps> = ({
  groupChats,
  sessions,
  agents,
  currentGroupId,
  onSelectGroup,
  onCreateGroup,
}) => {
  const { togglePinGroup } = useAppStore();
  const [hoveredGroup, setHoveredGroup] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  // 模糊搜索匹配函数
  const fuzzyMatch = (str: string, query: string): boolean => {
    if (!query) return true;
    const s = str.toLowerCase();
    const q = query.toLowerCase();
    return s.includes(q) || s.split(' ').some(word => word.startsWith(q));
  };

  const getGroupAgents = (agentIds: string[]) => {
    return agents.filter(a => agentIds.includes(a.id));
  };

  // 过滤后的群聊
  const filteredGroupChats = useMemo(() => {
    return groupChats.filter(group => {
      const groupAgents = getGroupAgents(group.agents || []);
      const agentNames = groupAgents.map(a => a.name).join(' ');
      return fuzzyMatch(group.name, searchQuery) || fuzzyMatch(agentNames, searchQuery);
    });
  }, [groupChats, agents, searchQuery]);

  // 排序后的群聊
  const sortedGroupChats = useMemo(() => {
    return [...filteredGroupChats].sort((a, b) => {
      if (a.pinned && !b.pinned) return -1;
      if (!a.pinned && b.pinned) return 1;
      const sessionA = sessions.find(s => s.id === a.id);
      const sessionB = sessions.find(s => s.id === b.id);
      const parseTime = (t) => typeof t === 'string' ? new Date(t).getTime() : (t || 0);
      const timeA = parseTime(sessionA?.updatedAt) || a.createdAt;
      const timeB = parseTime(sessionB?.updatedAt) || b.createdAt;
      return timeB - timeA;
    });
  }, [filteredGroupChats, sessions]);

  return (
    <div className="p-4">
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-base font-semibold text-txt-primary">群聊</h2>
        <button
          onClick={onCreateGroup}
          className="w-8 h-8 rounded-xl bg-accent-orange text-white flex items-center justify-center hover:bg-orange-600 transition-colors shadow-sm"
        >
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
          </svg>
        </button>
      </div>

      {/* 搜索框 */}
      <div className="mb-3">
        <input
          type="text"
          value={searchQuery}
          onChange={e => setSearchQuery(e.target.value)}
          placeholder="搜索群聊 / Agent..."
          className="w-full px-3 py-2 border border-warm-200 rounded-lg text-sm focus:outline-none focus:border-accent-orange bg-white"
        />
      </div>

      <div className="space-y-2">
        {sortedGroupChats.length === 0 ? (
          <div className="text-center py-8">
            <div className="w-16 h-16 mx-auto mb-4 rounded-2xl bg-warm-100 flex items-center justify-center">
              <svg className="w-8 h-8 text-warm-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z" />
              </svg>
            </div>
            {searchQuery ? (
              <p className="text-txt-secondary mb-2">未找到匹配的群聊</p>
            ) : (
              <>
                <p className="text-txt-secondary mb-2">还没有群聊</p>
                <p className="text-xs text-txt-muted">点击 + 创建群聊，邀请多个 Agent 协作</p>
              </>
            )}
          </div>
        ) : (
          sortedGroupChats.map(group => {
            const groupAgents = getGroupAgents(group.agents || []);
            const isSelected = currentGroupId === group.id;
            
            return (
              <div
                key={group.id}
                onClick={() => onSelectGroup(group.id)}
                onMouseEnter={() => setHoveredGroup(group.id)}
                onMouseLeave={() => setHoveredGroup(null)}
                className={`card-warm p-3 cursor-pointer relative ${isSelected ? 'ring-2 ring-accent-orange border-accent-orange' : ''} ${group.pinned ? 'bg-orange-50 border border-orange-200' : ''}`}
              >
                {group.pinned && (
                  <div className="absolute -top-px left-3 right-3 h-0.5 bg-orange-400 rounded-b" />
                )}
                <div className="flex items-center gap-3">
                  <div className="relative w-12 h-12">
                    {groupAgents.length === 1 ? (
                      <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-accent-orange to-orange-600 flex items-center justify-center text-white font-semibold">
                        {groupAgents[0].name[0]}
                      </div>
                    ) : (
                      <div className="w-12 h-12 relative">
                        {groupAgents.slice(0, 3).map((agent, idx) => (
                          <div
                            key={agent.id}
                            className="absolute w-7 h-7 rounded-lg flex items-center justify-center text-white text-xs font-semibold ring-2 ring-white overflow-hidden"
                            style={{
                              left: idx * 4,
                              zIndex: 10 - idx,
                              background: agent.avatar ? 'transparent' : (idx === 0 ? 'linear-gradient(135deg, #e85d04, #dc4a00)' : idx === 1 ? 'linear-gradient(135deg, #7c3aed, #6d28d9)' : 'linear-gradient(135deg, #0d9488, #0f766e)'),
                            }}
                          >
                            {agent.avatar ? (
                              <img src={agent.avatar} alt={agent.name} className="w-full h-full object-cover" />
                            ) : (
                              agent.name[0]
                            )}
                          </div>
                        ))}
                        {groupAgents.length > 3 && (
                          <div
                            className="absolute w-7 h-7 rounded-lg bg-warm-400 flex items-center justify-center text-white text-xs font-semibold ring-2 ring-white"
                            style={{ left: 12, zIndex: 0 }}
                          >
                            +{groupAgents.length - 3}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                  
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between">
                      <h3 className="font-medium text-txt-primary truncate text-sm">{group.name}</h3>
                      <button
                        onClick={(e) => { e.stopPropagation(); togglePinGroup(group.id); }}
                        className={`w-6 h-6 rounded-full flex items-center justify-center text-xs transition-all ${
                          group.pinned
                            ? 'text-orange-500 hover:text-orange-700'
                            : hoveredGroup === group.id
                            ? 'text-gray-400 hover:text-orange-400'
                            : 'text-gray-300 opacity-0'
                        }`}
                        title={group.pinned ? '取消置顶' : '置顶'}
                      >
                        {group.pinned ? '📌' : '📍'}
                      </button>
                    </div>
                    <p className="text-xs text-txt-muted truncate">
                      {groupAgents.map(a => a.name).join(' · ')}
                    </p>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
