// Agent 类型配置
export interface AgentConfig {
  id: string;
  name: string;
  description: string;
  avatar?: string;
  status: 'online' | 'offline' | 'busy';
  capabilities: string[];
  provider: string;
  model: string;
  apiKey?: string;
  baseUrl?: string;
  systemPrompt?: string;
  temperature?: number;
  maxTokens?: number;
  workspacePath?: string;
  createdAt?: string;
  updatedAt?: string;
  metadata?: Record<string, any>;
}

// Agent 类型别名（兼容使用）
export type Agent = AgentConfig;

// Agent 任务状态
export type TaskStatus = 'idle' | 'working' | 'completed' | 'error';

// Agent 任务
export interface AgentTask {
  id: string;
  agentId: string;
  agentName: string;
  task: string;
  status: TaskStatus;
  progress: number; // 0-100
  startedAt: number;
  updatedAt: number;
  result?: string;
  error?: string;
  // 当前调用的工具
  currentTool?: string;
  // Token 统计
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  contextTokens?: number; // 上下文长度
  // 来源标识（用于区分群聊/单聊任务）
  groupId?: string;
}

// 消息类型
export interface Message {
  id: string;
  content: string;
  sender: 'user' | 'agent';
  fromType?: 'user' | 'agent';  // 消息发送者类型
  agentId?: string;
  agentName?: string;
  timestamp: number;
  mentions?: string[];      // @ 提及的 agent ID 列表
  isManager?: boolean;     // 发送者是否是经理（可 @ 所有 Agent）
  // Token 统计（仅 agent 消息有）
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  // 附件
  attachments?: Attachment[];
}

// 附件类型
export interface Attachment {
  id: string;
  name: string;
  type: string;       // MIME type
  size: number;       // bytes
  url?: string;       // 用于显示的URL（base64 data URL 或本地 URL）
  content?: string;   // 文件的文本内容（txt、docx、xlsx解析后的内容）
}

// 聊天会话类型
export type SessionType = 'single' | 'group';

// 聊天会话
export interface ChatSession {
  id: string;
  title: string;
  type: SessionType;
  messages: Message[];
  participants: string[]; // agent IDs
  createdAt: number;
  updatedAt: number;
  pinned?: boolean; // 置顶标记
}

// 群聊
export interface GroupChat {
  id: string;
  name: string;
  description?: string;
  avatar?: string;
  agents: string[]; // agent IDs
  createdAt: number;
  pinned?: boolean; // 置顶标记
}
