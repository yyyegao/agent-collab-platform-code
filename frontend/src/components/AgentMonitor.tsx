import React, { useState, useEffect } from 'react';
import { useAppStore } from '../store';
import { AgentTask, TaskStatus } from '../types';

const statusConfig: Record<TaskStatus, { label: string; color: string; bgColor: string; dot: string }> = {
  idle:    { label: '空闲',   color: 'text-gray-500',   bgColor: 'bg-gray-100',   dot: 'bg-gray-400' },
  working: { label: '工作中', color: 'text-blue-600',   bgColor: 'bg-blue-100',   dot: 'bg-blue-500' },
  completed: { label: '已完成', color: 'text-green-600', bgColor: 'bg-green-100', dot: 'bg-green-500' },
  error:   { label: '出错',   color: 'text-red-600',    bgColor: 'bg-red-100',    dot: 'bg-red-500' },
};

interface AgentCardData {
  // 唯一标识：单聊用 agentId，群聊用 agentId + '-group'
  key: string;
  agentId: string;
  agentName: string;
  isGroup: boolean;
  task: AgentTask | null;   // 当前在这张卡上展示的任务
  // 同一 agent 多任务的计数
  concurrentCount: number;
}

const AgentCard: React.FC<{ card: AgentCardData; tick: number }> = ({ card, tick }) => {
  const { agents } = useAppStore();
  const agent = agents.find(a => a.id === card.agentId);

  const task = card.task;
  const status = task ? statusConfig[task.status] : statusConfig.idle;
  const elapsed = task ? Math.floor((Date.now() - task.startedAt) / 1000) : 0;
  const elapsedMin = Math.floor(elapsed / 60);
  const elapsedSec = elapsed % 60;

  return (
    <div className={`bg-white rounded-xl border p-4 hover:shadow-md transition-all ${
      card.isGroup ? 'border-purple-200' : 'border-gray-200'
    }`}>
      {/* 头部：Agent 名称 + 状态 + 来源标签 */}
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2">
          <div className="w-9 h-9 rounded-lg overflow-hidden flex items-center justify-center text-white text-sm font-bold bg-gradient-to-br from-accent-orange to-orange-600">
            {agent?.avatar ? (
              <img src={agent.avatar} alt={card.agentName} className="w-full h-full object-cover" />
            ) : (
              card.agentName[0]
            )}
          </div>
          <div>
            <div className="flex items-center gap-1.5">
              <span className="font-semibold text-gray-900">{card.agentName}</span>
              {card.concurrentCount > 1 && (
                <span className="text-xs px-1.5 py-0.5 rounded-full bg-orange-100 text-orange-600 font-medium">
                  ×{card.concurrentCount}
                </span>
              )}
            </div>
            {card.isGroup && (
              <span className="text-xs text-purple-600 font-medium">👥 群聊任务</span>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2">
          {task?.currentTool && (
            <span className="px-2 py-1 rounded-full text-xs font-medium bg-purple-100 text-purple-700">
              🔧 {task.currentTool}
            </span>
          )}
          <span className={`flex items-center gap-1.5 px-2 py-1 rounded-full text-xs font-medium ${status.bgColor} ${status.color}`}>
            <span className={`w-1.5 h-1.5 rounded-full ${status.dot}`} />
            {status.label}
          </span>
        </div>
      </div>

      {/* 任务内容 */}
      {task ? (
        <>
          <div className="mb-3">
            <p className="text-sm text-gray-700 line-clamp-2">{task.task}</p>
          </div>

          {/* 进度条（工作中） */}
          {task.status === 'working' && (
            <div className="mb-3">
              <div className="flex items-center justify-between text-xs text-gray-500 mb-1">
                <span>进度</span>
                <span>{task.progress}%</span>
              </div>
              <div className="h-2 bg-gray-100 rounded-full overflow-hidden">
                <div
                  className="h-full bg-accent-orange rounded-full transition-all duration-300"
                  style={{ width: `${task.progress}%` }}
                />
              </div>
            </div>
          )}

          {/* Token 统计（完成后显示） */}
          {task.totalTokens !== undefined && task.status !== 'working' && (
            <div className="mb-3 p-2 bg-gray-50 rounded-lg">
              <div className="flex items-center justify-between text-xs">
                <span className="text-gray-500">Token 消耗</span>
                <span className="font-medium text-gray-700">{task.totalTokens.toLocaleString()}</span>
              </div>
              <div className="flex items-center justify-between text-xs mt-1">
                <span className="text-gray-400">↑ {task.inputTokens?.toLocaleString()}</span>
                <span className="text-gray-400">↓ {task.outputTokens?.toLocaleString()}</span>
              </div>
            </div>
          )}

          {/* 时间 */}
          <div className="flex items-center justify-between text-xs text-gray-400">
            <span>已运行 {elapsedMin > 0 ? `${elapsedMin}分` : ''}{elapsedSec}秒</span>
            {task.status === 'completed' && (
              <span className="text-green-600">✓ 完成</span>
            )}
            {task.status === 'error' && (
              <span className="text-red-600">✗ 失败</span>
            )}
          </div>

          {/* 错误信息 */}
          {task.status === 'error' && task.error && (
            <div className="mt-2 p-2 bg-red-50 rounded-lg text-xs text-red-600">
              {task.error}
            </div>
          )}
        </>
      ) : (
        <div className="py-6 text-center text-gray-400 text-sm">
          暂无任务
        </div>
      )}
    </div>
  );
};

export const AgentMonitor: React.FC = () => {
  const { agents, tasks, chatMode, currentGroupId, groupChats, sessions, currentSingleSessionId } = useAppStore();
  const [tick, setTick] = useState(0);

  // 每秒刷新以更新计时器和状态
  useEffect(() => {
    const interval = setInterval(() => setTick(t => t + 1), 1000);
    return () => clearInterval(interval);
  }, []);

  // 构键 Agent 卡片列表
  // 规则：
  // 1. 每个 Agent 至少有一张卡（单聊基础卡）
  // 2. 如果该 Agent 同时有群聊任务，额外生成一张带 "群聊" 标记的卡
  const [cards, setCards] = useState<AgentCardData[]>([]);

  useEffect(() => {
    const newCards: AgentCardData[] = [];

    for (const agent of agents) {
      // 获取该 Agent 所有非 idle 的任务
      const agentTasks = tasks.filter(t => t.agentId === agent.id && t.status !== 'idle');

      if (agentTasks.length === 0) {
        // 没有任何任务 → 仍然显示一张空闲卡片
        newCards.push({
          key: agent.id,
          agentId: agent.id,
          agentName: agent.name,
          isGroup: false,
          task: null,
          concurrentCount: 0,
        });
        continue;
      }

      // 分类：单聊任务 vs 群聊任务
      // 群聊任务：task.contextTokens 包含群组 ID 信息，或者从 session 推断
      // 我们用 tasks 中是否有 groupId 标记来区分
      const groupTasks = agentTasks.filter(t => (t as any).groupId);
      const singleTasks = agentTasks.filter(t => !(t as any).groupId);

      if (singleTasks.length > 0) {
        // 最新的单聊任务
        const latestSingle = singleTasks.sort((a, b) => b.startedAt - a.startedAt)[0];
        newCards.push({
          key: agent.id,
          agentId: agent.id,
          agentName: agent.name,
          isGroup: false,
          task: latestSingle,
          concurrentCount: singleTasks.length,
        });
      } else {
        // 只有群聊任务，没有单聊，也显示一张（归在群聊卡）
        const latestGroup = groupTasks.sort((a, b) => b.startedAt - a.startedAt)[0];
        newCards.push({
          key: agent.id + '-group',
          agentId: agent.id,
          agentName: agent.name,
          isGroup: true,
          task: latestGroup,
          concurrentCount: groupTasks.length,
        });
      }

      // 如果同时有群聊和单聊任务，额外一张群聊卡
      if (singleTasks.length > 0 && groupTasks.length > 0) {
        const latestGroup = groupTasks.sort((a, b) => b.startedAt - a.startedAt)[0];
        newCards.push({
          key: agent.id + '-group',
          agentId: agent.id,
          agentName: agent.name,
          isGroup: true,
          task: latestGroup,
          concurrentCount: groupTasks.length,
        });
      }
    }

    setCards(newCards);
  }, [agents, tasks]);

  return (
    <div className="p-4 space-y-6">
      {/* 页面标题 */}
      <div>
        <h1 className="text-2xl font-bold text-gray-900">🤖 Agent 监控</h1>
        <p className="text-gray-500 text-sm">实时监控 Agent 工作状态，同一 Agent 新任务在原卡片更新</p>
      </div>

      {/* 任务统计 - 置顶 */}
      <div className="bg-white rounded-xl border border-gray-200 p-4">
        <h2 className="font-semibold text-gray-900 mb-3">📊 任务统计</h2>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <div className="text-center p-3 bg-gray-50 rounded-lg">
            <div className="text-2xl font-bold text-gray-900">{tasks.length}</div>
            <div className="text-xs text-gray-500">总任务数</div>
          </div>
          <div className="text-center p-3 bg-blue-50 rounded-lg">
            <div className="text-2xl font-bold text-blue-600">
              {tasks.filter(t => t.status === 'working').length}
            </div>
            <div className="text-xs text-blue-500">进行中</div>
          </div>
          <div className="text-center p-3 bg-green-50 rounded-lg">
            <div className="text-2xl font-bold text-green-600">
              {tasks.filter(t => t.status === 'completed').length}
            </div>
            <div className="text-xs text-green-500">已完成</div>
          </div>
          <div className="text-center p-3 bg-red-50 rounded-lg">
            <div className="text-2xl font-bold text-red-600">
              {tasks.filter(t => t.status === 'error').length}
            </div>
            <div className="text-xs text-red-500">出错</div>
          </div>
        </div>
      </div>

      {/* 说明 */}
      <div className="bg-gradient-to-r from-accent-orange/5 to-accent-violet/5 rounded-xl border border-accent-orange/20 p-3">
        <div className="flex items-center gap-2 text-sm text-gray-600">
          <span>💡</span>
          <span>每个 Agent 默认一张卡，新任务自动覆盖。群聊和单聊同时进行时，额外生成群聊专属卡。</span>
        </div>
      </div>

      {/* Agent 卡片网格 */}
      {cards.length === 0 ? (
        <div className="text-center py-16 bg-white rounded-xl border border-gray-200">
          <div className="w-16 h-16 mx-auto mb-4 rounded-full bg-gray-100 flex items-center justify-center">
            <svg className="w-8 h-8 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
            </svg>
          </div>
          <p className="text-gray-500">暂无 Agent</p>
          <p className="text-sm text-gray-400 mt-1">创建 Agent 后开始监控</p>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {cards
            .sort((a, b) => {
              // 正在执行的任务优先（按开始时间倒序，最新的在前）
              if (a.task?.status === 'working' && b.task?.status !== 'working') return -1;
              if (a.task?.status !== 'working' && b.task?.status === 'working') return 1;
              // 都在工作中：按 startedAt 倒序
              if (a.task?.status === 'working' && b.task?.status === 'working') {
                return (b.task.startedAt || 0) - (a.task.startedAt || 0);
              }
              // 非工作中（已完成/出错）：也按 startedAt 倒序
              if (a.task && b.task) {
                return (b.task.startedAt || 0) - (a.task.startedAt || 0);
              }
              // 一方有任务一方没有，有任务的排前面
              if (a.task && !b.task) return -1;
              if (!a.task && b.task) return 1;
              return 0;
            })
            .map(card => (
              <AgentCard key={card.key} card={card} tick={tick} />
            ))}
        </div>
      )}
    </div>
  );
};
