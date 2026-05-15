# Agent 协作平台 - 部署文档

## 一、项目结构

```
agent-collab-platform/
├── backend/                      # Node.js 后端（Express）
│   ├── server.js                # 主入口
│   ├── package.json             # 依赖声明
│   ├── data/                    # 数据存储目录
│   │   ├── agents.json          # Agent 配置持久化
│   │   ├── config.json          # 全局 API 配置
│   │   └── conversations/       # 对话历史记录
│   ├── routes/                  # API 路由
│   │   ├── agents.js            # Agent CRUD
│   │   ├── llm.js              # LLM 调用代理
│   │   ├── memory.js           # 记忆存储 API
│   │   └── config.js            # 全局配置 GET/PUT
│   ├── utils/
│   │   ├── workspaceManager.js   # Agent workspace 管理
│   │   └── openClawAgentService.js  # OpenClaw Agent 服务
│   └── workspaces/             # Agent 工作区（文件系统）
│       └── {agentId}_{name}/   # 每个 Agent 的独立 workspace
│
├── frontend/                    # React + Vite 前端
│   ├── package.json
│   ├── vite.config.ts          # Vite 配置（含代理）
│   ├── src/
│   │   ├── components/         # UI 组件
│   │   ├── services/api.ts     # API 调用层
│   │   ├── store/index.ts     # Zustand 状态管理
│   │   └── types/index.ts     # TypeScript 类型
│   └── index.html
│
└── data/                       # 前端数据（localStorage）
```

## 二、依赖要求

- **Node.js** ≥ 18.0.0
- **npm** ≥ 9.0.0
- **OpenClaw Agent Service**（后端 LLM 调用依赖）

## 三、快速部署

### 3.1 后端部署

```bash
# 进入后端目录
cd agent-collab-platform/backend

# 安装依赖（已有 node_modules 可跳过）
npm install

# 启动后端（开发模式，文件变化不会自动重启）
npm run dev

# 或者生产模式启动
npm start
```

后端默认运行在 **http://localhost:3001**

### 3.2 前端部署

```bash
# 进入前端目录
cd agent-collab-platform/frontend

# 安装依赖（已有 node_modules 可跳过）
npm install

# 启动开发服务器（热重载）
npm run dev
```

前端默认运行在 **http://localhost:3000**，会自动代理 `/api` 请求到后端 3001。

### 3.3 生产构建

```bash
cd agent-collab-platform/frontend

# 构建生产文件
npm run build

# 预览生产构建
npm run preview
```

构建产物在 `frontend/dist/`，可部署到任意静态托管服务。

## 四、端口配置

| 服务 | 端口 | 说明 |
|------|------|------|
| 前端开发服务器 | 3000 | `npm run dev` |
| 后端 API | 3001 | `npm run dev`（server.js） |
| 前端生产构建 | 任意 | 静态文件，可 nginx 托管 |

### 修改端口

**前端 vite.config.ts：**
```typescript
server: {
  port: 3000,        // 修改前端端口
  proxy: {
    '/api': {
      target: 'http://localhost:3001',  // 修改后端地址
    }
  }
}
```

**后端 server.js：**
```javascript
const PORT = process.env.PORT || 3001;  // 修改后端端口
```

## 五、环境变量

| 变量名 | 说明 | 默认值 |
|--------|------|--------|
| `PORT` | 后端端口 | 3001 |
| `OPENCLAW_API_KEY` | OpenClaw API Key（可选） | - |
| `OPENCLAW_BASE_URL` | OpenClaw API 地址 | http://localhost:18789 |

## 六、OpenClaw Agent Service 配置

后端依赖 OpenClaw Agent Service 进行 LLM 调用。服务地址在 `backend/utils/openClawAgentService.js` 中硬编码。

### 默认配置
```javascript
const OPENCLAW_BASE_URL = process.env.OPENCLAW_BASE_URL || 'http://localhost:18789';
```

### 确保 OpenClaw Agent Service 运行
```bash
# 检查 OpenClaw 服务状态
openclaw status

# 启动 OpenClaw Gateway
openclaw gateway start
```

## 七、数据存储

所有数据存储在 `backend/data/` 目录：

| 文件 | 内容 |
|------|------|
| `agents.json` | Agent 列表配置 |
| `config.json` | 全局 API 配置（Provider/API Key/Model 等） |
| `conversations/*.json` | 各 Agent 的对话历史 |

**重要：部署新环境时，这些文件不会自动迁移。**

如需迁移：
```bash
# 从旧环境复制 data 目录到新环境
scp -r backend/data/ user@new-server:/path/to/agent-collab-platform/backend/
```

## 八、多 Provider 配置

平台支持多种 LLM Provider，全局配置通过前端 Settings 界面管理。

### 各 Provider 配置项

| Provider | 必要配置 |
|----------|----------|
| **MiniMax** | API Key + Group ID（appId） |
| **DeepSeek** | API Key + 模型名 |
| **硅基流动** | API Key + baseUrl |
| **OpenAI** | API Key + 模型名 |
| **Anthropic** | API Key + 模型名 |
| **LongCat** | API Key |
| **Ollama** | baseUrl（默认 http://localhost:11434） |
| **自定义** | baseUrl + API Key + 模型名 |

### MiniMax Group ID 设置
- 前端 Settings 填入 Group ID（appId）
- 后端自动通过 `x-app-id` header 传递
- LLM 路由层转换为 `GroupId` header

## 九、Agent Workspace

每个 Agent 有一个独立的工作区目录：
```
backend/workspaces/{agentId}_{sanitizedName}/
├── MEMORY.md        # Agent 长期记忆
├── SOUL.md          # Agent 身份定义
├── AGENTS.md        # Agent 工作规范
├── IDENTITY.md      # Agent 元信息
└── USER.md          # 用户信息
```

新建 Agent 时自动创建，删除 Agent 时可选择是否删除工作区。

## 十、故障排查

### 前端无法请求后端
```bash
# 检查后端是否运行
curl http://localhost:3001/api/config

# 检查代理配置（vite.config.ts）
proxy: {
  '/api': {
    target: 'http://localhost:3001',
    changeOrigin: true,
  }
}
```

### LLM 调用失败
```bash
# 检查 OpenClaw Agent Service 是否运行
openclaw status

# 检查 config.json 是否配置了有效的 API Key
cat backend/data/config.json
```

### MiniMax 报错
- 确认 Group ID 正确填写
- 确认 API Key 有效
- 检查 `/api/llm/chat` 后端日志

### 端口被占用
```bash
# 查找占用端口的进程
lsof -i :3001
lsof -i :3000

# 终止进程或改用其他端口
```

## 十一、离线一体化部署（推荐）

如果目标机器**无法联网**（或联网不方便），使用一体化离线包：

```bash
# 打包时已包含：
# - backend/node_modules（含所有 npm 依赖）
# - frontend/dist（预构建前端，嵌入 backend/frontend-dist/）

# 解压后在 backend 目录直接运行：
cd backend
npm run start:offline
```

即可直接启动后端 + 前端，**无需 npm install，无需 npm run dev，无需联网**。

访问 http://localhost:3001

### 一体化包结构
```
backend/
├── server.js
├── frontend-dist/          # 预构建前端（已嵌入）
│   ├── index.html
│   └── assets/
├── node_modules/           # npm 依赖（已嵌入）
├── routes/
├── utils/
└── package.json
```

### 与开发模式的区别

| 模式 | 命令 | 联网需求 |
|------|------|---------|
| **离线一体化** | `npm run start:offline` | ❌ 完全离线 |
| 开发模式 | `npm run dev`（后端）+ `npm run dev`（前端） | ✅ 需要 npm install |



```bash
# 1. 克隆项目
git clone https://github.com/yyyegao/agent-collab-platform-v2.git
cd agent-collab-platform

# 2. 启动 OpenClaw（如未运行）
openclaw gateway start

# 3. 启动后端
cd backend
npm install  # 已有 node_modules 可跳过
npm run dev &
cd ..

# 4. 启动前端
cd frontend
npm install  # 已有 node_modules 可跳过
npm run dev &

# 5. 打开浏览器
echo "后端: http://localhost:3001"
echo "前端: http://localhost:3000"
```

## 十二、版本信息

- **前端版本**：v2.0.0（Settings 全新设计）
- **后端**：Express + Socket.io
- **状态管理**：Zustand
- **构建工具**：Vite
