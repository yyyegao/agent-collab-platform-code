import React, { useState, useEffect } from 'react';
import { useAppStore } from '../store';

const PROVIDER_DEFAULTS: Record<string, { baseUrl: string; model: string }> = {
  openai: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o' },
  anthropic: { baseUrl: 'https://api.anthropic.com/v1', model: 'claude-sonnet-4-20250514' },
  minimax: { baseUrl: 'https://api.minimax.chat/v1', model: 'MiniMax-M2.7-highspeed' },
  deepseek: { baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  siliconflow: { baseUrl: 'https://api.siliconflow.cn/v1', model: 'Qwen/Qwen2.5-7B-Instruct' },
  longcat: { baseUrl: 'https://api.longcat.chat/openai/v1', model: 'LongCat-Flash-Thinking-2601' },
  ollama: { baseUrl: 'http://localhost:11434/v1', model: 'llama3' },
  custom: { baseUrl: '', model: '' },
};

export const Settings: React.FC = () => {
  const { sessions, currentGroupId, currentSingleSessionId, clearMessages, chatMode } = useAppStore();
  const [theme, setTheme] = useState('light');
  const [notifications, setNotifications] = useState(true);

  const [apiConfig, setApiConfig] = useState({
    provider: 'minimax',
    model: 'MiniMax-M2.7-highspeed',
    apiKey: '',
    appId: '',
    baseUrl: 'https://api.minimax.chat/v1',
    systemPrompt: '',
  });

  // 启动时从后端加载全局配置
  useEffect(() => {
    fetch('/api/config')
      .then(r => r.json())
      .then(cfg => {
        if (cfg.provider) {
          setApiConfig(prev => ({
            ...prev,
            provider: cfg.provider || prev.provider,
            model: cfg.model || prev.model,
            apiKey: cfg.hasApiKey ? prev.apiKey : '', // 不明文返回 key
            appId: cfg.appId || '',
            baseUrl: cfg.baseUrl || PROVIDER_DEFAULTS[cfg.provider]?.baseUrl || prev.baseUrl,
          }));
        }
      })
      .catch(() => {});
    // 也从 localStorage 读取（兼容旧数据）
    const saved = localStorage.getItem('apiConfig');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        setApiConfig(prev => ({ ...prev, ...parsed }));
      } catch {}
    }
  }, []);

  const handleProviderChange = (provider: string) => {
    const defaults = PROVIDER_DEFAULTS[provider] || { baseUrl: '', model: '' };
    setApiConfig(prev => ({
      ...prev,
      provider,
      baseUrl: defaults.baseUrl,
      model: defaults.model,
    }));
  };

  const saveConfig = async () => {
    try {
      // 保存到后端
      await fetch('/api/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: apiConfig.provider,
          model: apiConfig.model,
          apiKey: apiConfig.apiKey,
          baseUrl: apiConfig.baseUrl,
          appId: apiConfig.appId,
        }),
      });
    } catch (e) {
      console.error('Failed to save config to backend', e);
    }
    // 同步到 localStorage
    localStorage.setItem('apiConfig', JSON.stringify(apiConfig));
    if (apiConfig.apiKey) {
      localStorage.setItem('apiKey', apiConfig.apiKey);
    }
    localStorage.setItem('appId', apiConfig.appId || '');
    alert('✅ API 配置已保存');
  };

  const testConnection = async () => {
    if (!apiConfig.apiKey) {
      alert('请先填写 API Key'); return;
    }
    try {
      const res = await fetch('/api/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: apiConfig.provider,
          model: apiConfig.model,
          apiKey: apiConfig.apiKey,
          baseUrl: apiConfig.baseUrl,
          appId: apiConfig.appId,
        }),
      });
      if (res.ok) {
        alert('✅ 配置保存成功，可尝试发送消息测试连接');
      } else {
        alert('❌ 保存失败');
      }
    } catch {
      alert('❌ 保存失败');
    }
  };

  return (
    <div className="h-[calc(100vh-3.5rem)] overflow-y-auto p-4 pb-20 md:pb-4 max-w-2xl mx-auto" style={{ scrollbarWidth: 'thin', scrollbarColor: '#e85d04 #f9f7f4' }}>
      <h2 className="text-xl font-bold text-txt-primary mb-6">设置</h2>

      {/* API 配置 */}
      <div className="card-warm p-5 mb-4">
        <h3 className="font-semibold text-txt-primary mb-4 flex items-center gap-2">
          <span className="w-8 h-8 rounded-lg bg-accent-orange text-white flex items-center justify-center text-sm">🔑</span>
          API 配置
        </h3>

        <div className="mb-4">
          <label className="label-warm">模型提供商</label>
          <select
            value={apiConfig.provider}
            onChange={e => handleProviderChange(e.target.value)}
            className="input-warm"
          >
            <option value="openai">OpenAI (GPT 系列)</option>
            <option value="anthropic">Anthropic (Claude)</option>
            <option value="minimax">MiniMax</option>
            <option value="deepseek">DeepSeek</option>
            <option value="siliconflow">硅基流动</option>
            <option value="longcat">Longcat</option>
            <option value="ollama">Ollama (本地)</option>
            <option value="custom">🔧 自定义（手动填写地址）</option>
          </select>
        </div>

        <div className="mb-4">
          <label className="label-warm">模型</label>
          <input
            type="text"
            value={apiConfig.model}
            onChange={e => setApiConfig({ ...apiConfig, model: e.target.value })}
            placeholder="gpt-4o / claude-sonnet-4-20250514 / deepseek-chat"
            className="input-warm"
          />
        </div>

        <div className="mb-4">
          <label className="label-warm">API 地址（Provider 决定则自动填入）</label>
          <input
            type="text"
            value={apiConfig.baseUrl}
            onChange={e => {
              setApiConfig({ ...apiConfig, baseUrl: e.target.value });
              // 切到 custom provider
              if (apiConfig.provider !== 'custom') {
                setApiConfig(prev => ({ ...prev, provider: 'custom', baseUrl: e.target.value }));
              }
            }}
            placeholder="https://api.openai.com/v1"
            className="input-warm"
          />
        </div>

        <div className="mb-4">
          <label className="label-warm">API Key</label>
          <input
            type="password"
            value={apiConfig.apiKey}
            onChange={e => setApiConfig({ ...apiConfig, apiKey: e.target.value })}
            placeholder="sk-xxxx / 填入你的 API 密钥"
            className="input-warm"
          />
        </div>

        {apiConfig.provider === 'minimax' && (
          <div className="mb-4">
            <label className="label-warm">Group ID（MiniMax 专用）</label>
            <input
              type="text"
              value={apiConfig.appId}
              onChange={e => setApiConfig({ ...apiConfig, appId: e.target.value })}
              placeholder="MiniMax GroupId"
              className="input-warm"
            />
          </div>
        )}

        <div className="mb-5">
          <label className="label-warm">系统提示词（可选）</label>
          <textarea
            value={apiConfig.systemPrompt}
            onChange={e => setApiConfig({ ...apiConfig, systemPrompt: e.target.value })}
            placeholder="默认的系统提示词..."
            className="input-warm min-h-[80px] resize-none"
          />
        </div>

        <div className="flex gap-3">
          <button onClick={saveConfig} className="btn-accent flex-1">
            💾 保存配置
          </button>
          <button onClick={testConnection} className="btn-secondary flex-1">
            🧪 测试连接
          </button>
        </div>
      </div>

      {/* 关于 */}
      <div className="card-warm p-5">
        <h3 className="font-semibold text-txt-primary mb-4 flex items-center gap-2">
          <span className="w-8 h-8 rounded-lg bg-accent-orange text-white flex items-center justify-center text-sm">ℹ️</span>
          关于
        </h3>
        <div className="space-y-2 text-sm mb-4">
          <div className="flex justify-between">
            <span className="text-txt-muted">版本</span>
            <span className="text-txt-primary font-medium">v2.0.0</span>
          </div>
          <div className="flex justify-between">
            <span className="text-txt-muted">构建日期</span>
            <span className="text-txt-primary">2026-04-29</span>
          </div>
          <div className="flex justify-between">
            <span className="text-txt-muted">后端状态</span>
            <span className="text-green-600 font-medium">● 已连接</span>
          </div>
        </div>

        <div className="divider-warm my-4" />

        <p className="text-sm text-txt-muted">
          Agent 协作平台 v2.0.0 - 支持多 Agent 群聊协作，每个 Agent 拥有独立记忆和身份系统，支持对话历史摘要注入，防止重名，提供 Token 统计、任务监控、对话置顶等企业级功能。
        </p>

        {/* 最近更新 */}
        <div className="mt-4 pt-4 border-t border-warm-200">
          <h4 className="text-sm font-semibold text-txt-primary mb-2">最近更新</h4>
          <ul className="text-xs text-txt-muted space-y-1.5">
            <li>• <span className="text-accent-orange">2026-04-29</span> 支持 MiniMax / DeepSeek / 硅基流动 / 自定义 Provider</li>
            <li>• <span className="text-accent-orange">2026-04-29</span> 全局 API 配置持久化到后端，重启不丢失</li>
            <li>• <span className="text-accent-orange">2026-04-29</span> Agent 记忆与身份持久化系统</li>
            <li>• <span className="text-accent-orange">2026-04-29</span> 新增 Token 统计显示（↑↓≈）</li>
            <li>• <span className="text-accent-orange">2026-04-29</span> 新增对话会话置顶功能</li>
            <li>• <span className="text-txt-muted">2026-04-24</span> 初始版本发布</li>
          </ul>
        </div>
      </div>
    </div>
  );
};
