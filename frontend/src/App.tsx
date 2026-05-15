import React, { useState, useRef, useEffect } from 'react';
import { useAppStore } from './store';
import { BottomNav, MessageList, MessageInput, AgentList, Settings } from './components';
import { GroupChatList } from './components/GroupChatList';
import { AgentChatList } from './components/AgentChatList';
import { CreateGroupModal } from './components/CreateGroupModal';
import { AgentMonitor } from './components/AgentMonitor';
import { KnowledgeBase } from './components/KnowledgeBase';
import { ChatSession } from './types';
import { initWebSocket } from './services/wsService';
import api from './services/api';

const App: React.FC = () => {
  const { 
    activeTab, 
    agents, 
    groupChats,
    currentGroupId,
    setCurrentGroupId,
    chatMode,
    setChatMode,
    addGroupChat,
    sessions,
    currentSingleSessionId,
    setCurrentSingleSessionId,
  } = useAppStore();

  const [showCreateGroup, setShowCreateGroup] = useState(false);

  // 初始化 WebSocket 实时接收 Mattermost Bot 消息
  // 注意：platformUserId 需与 Bot 推送时用的 userId 一致（老板的 Mattermost ID）
  useEffect(() => {
    initWebSocket('n8iriqne4pbgbb7nkut1k5ai6h');
  }, []);

  // 打开与某 Agent 的聊天时，加载该 Agent 的历史消息（不限用户）
  useEffect(() => {
    console.log('[App] useEffect triggered, currentSingleSessionId:', currentSingleSessionId);
    if (!currentSingleSessionId) {
      console.log('[App] currentSingleSessionId is null, skipping');
      return;
    }
    const state = useAppStore.getState();
    console.log('[App] sessions count:', state.sessions.length, 'agents count:', state.agents.length);
    const session = state.sessions.find(s => s.id === currentSingleSessionId);
    console.log('[App] found session:', session ? session.id : 'null', 'type:', session?.type);
    if (!session || session.type !== 'single') {
      console.log('[App] session not found or not single type, skipping');
      return;
    }
    const agentId = session.participants[0];
    console.log('[App] agentId from participants:', agentId);
    if (!agentId) return;

    api.getAgentConversation(agentId).then(history => {
      console.log('[App] API returned', history?.length, 'messages');
      if (!history || history.length === 0) return;
      const curState = useAppStore.getState();
      const curSession = curState.sessions.find(s => s.id === currentSingleSessionId);
      if (!curSession) {
        console.log('[App] curSession not found at add time!');
        return;
      }
      const agentName = curState.agents.find(a => a.id === agentId)?.name || agentId;

      // 将历史消息逐条加入 session（去重）
      const existingIds = new Set(curSession.messages.map(m => m.id));
      console.log('[App] existing messages in session:', curSession.messages.length);
      history.forEach(msg => {
        const msgId = msg.id || `hist-${msg.timestamp}`;
        if (!existingIds.has(msgId)) {
          existingIds.add(msgId);
          curState.addMessage({
            id: msgId,
            content: msg.content,
            sender: msg.role === 'user' ? 'user' : 'agent',
            agentId,
            agentName,
            timestamp: msg.timestamp,
          }, currentSingleSessionId);
        }
      });
      console.log('[App] Loaded', history.length, 'historical messages for agent', agentId);
    }).catch(err => {
      console.error('[App] Failed to load agent history:', err);
    });
  }, [currentSingleSessionId]);
  const [sidebarExpanded, setSidebarExpanded] = useState(false);
  const sidebarRef = useRef<HTMLDivElement>(null);

  const currentGroup = groupChats.find(g => g.id === currentGroupId);

  const handleNewChat = (agentId: string) => {
    const existingSession = sessions.find(s => 
      s.type === 'single' && s.participants.includes(agentId)
    );
    if (existingSession) {
      setCurrentSingleSessionId(existingSession.id);
    } else {
      const newSession: ChatSession = {
        id: `session-${Date.now()}`,
        title: `与 ${agents.find(a => a.id === agentId)?.name || 'Agent'} 的对话`,
        type: 'single',
        messages: [],
        participants: [agentId],
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      useAppStore.getState().setSessions([...sessions, newSession]);
      useAppStore.getState().setCurrentSession(newSession);
      useAppStore.getState().setCurrentSingleSessionId(newSession.id);
      useAppStore.getState().saveSession(newSession);
    }
  };

  const renderContent = () => {
    if (activeTab === 'agents') {
      return <div className="min-h-screen"><AgentList /></div>;
    }
    if (activeTab === 'settings') {
      return <div className="flex-1 overflow-y-auto"><Settings /></div>;
    }
    if (activeTab === 'monitor') {
      return <div className="min-h-screen"><AgentMonitor /></div>;
    }
    if (activeTab === 'knowledge') {
      return <div className="h-full"><KnowledgeBase /></div>;
    }
    if (activeTab !== 'chat') return null;
    
    const isGroupMode = chatMode === 'group' && currentGroup;
    
    return (
      <div className="flex flex-col h-full">
        {/* Header */}
        <header className="bg-white border-b border-warm-200 px-4 py-3 flex items-center justify-between shrink-0">
          {isGroupMode ? (
            <div className="flex items-center gap-3">
              <div className="flex -space-x-2">
                {agents.filter(a => currentGroup.agents.includes(a.id)).slice(0, 3).map((agent, idx) => (
                  <div
                    key={agent.id}
                    className="w-9 h-9 rounded-xl flex items-center justify-center text-white text-sm font-bold ring-2 ring-white"
                    style={{
                      background: idx === 0 ? 'linear-gradient(135deg, #e85d04, #dc4a00)' : idx === 1 ? 'linear-gradient(135deg, #7c3aed, #6d28d9)' : 'linear-gradient(135deg, #0d9488, #0f766e)',
                      zIndex: 10 - idx,
                    }}
                  >
                    {agent.name[0]}
                  </div>
                ))}
              </div>
              <div>
                <h1 className="text-base font-semibold text-txt-primary">{currentGroup.name}</h1>
                <p className="text-xs text-txt-muted">
                  {agents.filter(a => currentGroup.agents.includes(a.id)).map(a => a.name).join(' · ')}
                </p>
              </div>
            </div>
          ) : (
            <div>
              <h1 className="text-base font-semibold text-txt-primary">Agent 协作平台</h1>
              <p className="text-xs text-txt-muted">多 Agent 协作对话</p>
            </div>
          )}
          
          {/* 切换单聊/群聊 */}
          <div className="flex items-center gap-1 bg-warm-100 rounded-xl p-1">
            <button
              onClick={() => setChatMode('single')}
              className={`px-3 py-1.5 rounded-lg text-sm font-medium transition-all ${
                chatMode === 'single' ? 'bg-white text-accent-orange shadow-sm' : 'text-txt-secondary hover:text-txt-primary'
              }`}
            >
              💬 单聊
            </button>
            <button
              onClick={() => setChatMode('group')}
              className={`px-3 py-1.5 rounded-lg text-sm font-medium transition-all ${
                chatMode === 'group' ? 'bg-white text-accent-orange shadow-sm' : 'text-txt-secondary hover:text-txt-primary'
              }`}
            >
              👥 群聊
            </button>
          </div>
        </header>
        
        <div className="flex-1 flex overflow-hidden min-h-0">
          {chatMode === 'group' ? (
            <>
              <div className="w-72 border-r border-warm-200 bg-white shrink-0 hidden md:block overflow-y-auto">
                <GroupChatList
                  groupChats={groupChats}
                  sessions={sessions}
                  agents={agents}
                  currentGroupId={currentGroupId}
                  onSelectGroup={setCurrentGroupId}
                  onCreateGroup={() => setShowCreateGroup(true)}
                />
              </div>
              <div className="flex-1 flex flex-col min-h-0">
                <MessageList />
                <MessageInput />
              </div>
            </>
          ) : (
            <>
              <div className="w-72 border-r border-warm-200 bg-white shrink-0 hidden md:block overflow-y-auto">
                <AgentChatList
                  agents={agents}
                  sessions={sessions}
                  currentSessionId={currentSingleSessionId}
                  onSelectSession={setCurrentSingleSessionId}
                  onNewChat={handleNewChat}
                />
              </div>
              <div className="flex-1 flex flex-col min-h-0">
                <MessageList />
                <MessageInput />
              </div>
            </>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-warm-100">
      {/* 桌面端侧边栏 - 可折叠 */}
      <div
        ref={sidebarRef}
        onMouseEnter={() => setSidebarExpanded(true)}
        onMouseLeave={() => setSidebarExpanded(false)}
        className={`hidden md:flex md:fixed md:left-0 md:top-0 md:bottom-0 sidebar-warm flex-col z-10 transition-all duration-300 ease-in-out ${sidebarExpanded ? 'md:w-64' : 'md:w-16'}`}
      >
        <div className={`p-3 border-b border-warm-200 flex items-center ${sidebarExpanded ? 'justify-start' : 'justify-center'} gap-2`}>
          <img src="https://web-api.textin.com/ocr_image/external/c4c76097d1ef10ab.jpg" alt="logo" className={`h-8 object-contain transition-all duration-300 ${sidebarExpanded ? 'w-8' : 'w-10'}`} />
          {sidebarExpanded && (
            <div className="flex flex-col min-w-0">
              <h1 className="text-base font-bold text-txt-primary whitespace-nowrap">Agent Collab</h1>
              <p className="text-xs text-txt-muted whitespace-nowrap">多 Agent 协作平台</p>
            </div>
          )}
        </div>
        <nav className="flex-1 p-2 space-y-0.5">
          {[
            { id: 'chat', label: '💬 对话', tab: 'chat' as const },
            { id: 'knowledge', label: '📚 知识库', tab: 'knowledge' as const },
            { id: 'agents', label: '🤖 Agent 列表', tab: 'agents' as const },
            { id: 'monitor', label: '📊 监控', tab: 'monitor' as const },
            { id: 'settings', label: '⚙️ 设置', tab: 'settings' as const },
          ].map((item) => (
            <button
              key={item.id}
              onClick={() => useAppStore.getState().setActiveTab(item.tab)}
              className={`w-full nav-warm ${activeTab === item.tab ? 'active' : ''} ${sidebarExpanded ? 'justify-start px-3 py-2.5' : 'justify-center p-2.5'}`}
            >
              <span className="text-base">{item.label.split(' ')[0]}</span>
              {sidebarExpanded && <span className="ml-2 whitespace-nowrap">{item.label.split(' ').slice(1).join(' ')}</span>}
            </button>
          ))}
        </nav>
        
        <div className="p-2 border-t border-warm-200">
          <button
            onClick={() => {
              useAppStore.getState().setActiveTab('chat');
              setChatMode('group');
            }}
            className={`w-full nav-warm text-accent-orange ${sidebarExpanded ? 'justify-start px-3 py-2.5' : 'justify-center p-2.5'}`}
          >
            <span className="text-base">👥</span>
            {sidebarExpanded && <span className="ml-2 whitespace-nowrap">快速进入群聊</span>}
          </button>
        </div>
      </div>

      {/* 移动端顶部导航 */}
      <header className="md:hidden bg-white border-b border-warm-200 px-4 py-3">
        <div className="flex items-center justify-between">
          <h1 className="text-base font-semibold text-txt-primary">Agent Collab</h1>
          <button
            onClick={() => useAppStore.getState().setActiveTab('agents')}
            className="w-9 h-9 rounded-xl bg-warm-100 flex items-center justify-center text-txt-secondary"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
            </svg>
          </button>
        </div>
      </header>

      {/* 主内容区 - 唯一的滚动容器 */}
      <div
        className="fixed inset-0 right-0 bottom-0 pb-16 md:pb-0 overflow-y-auto transition-all duration-300 ease-in-out"
        style={{ marginLeft: sidebarExpanded ? '256px' : '64px' }}
      >
        {renderContent()}
      </div>

      <BottomNav />
      
      <CreateGroupModal
        isOpen={showCreateGroup}
        onClose={() => setShowCreateGroup(false)}
        onCreate={addGroupChat}
        agents={agents}
      />
    </div>
  );
};

export default App;
