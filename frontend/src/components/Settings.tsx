import React, { useState, useEffect, useRef } from 'react';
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

interface ModelConfig {
  id: string;
  name: string;
  provider: string;
  model: string;
  apiKey: string;
  baseUrl: string;
  appId: string;
  temperature: number;
  maxTokens: number;
}

export const Settings: React.FC = () => {
  const { sessions, currentGroupId, currentSingleSessionId, clearMessages, chatMode } = useAppStore();
  const [theme, setTheme] = useState('light');
  const [notifications, setNotifications] = useState(true);

  const [models, setModels] = useState<ModelConfig[]>([]);
  const [editingModel, setEditingModel] = useState<ModelConfig | null>(null);
  const editingModelRef = useRef<ModelConfig | null>(null);
  // Store apiKey that user typed, so we preserve it after PUT response
  const pendingApiKeyRef = useRef<string | null>(null);
  // Track if user actually typed a new apiKey (vs leaving it empty)
  const apiKeyEditedRef = useRef(false);
  // Track the current apiKey value directly from input (to avoid stale state closure)
  const currentEditingApiKeyRef = useRef<string>('');
  const [isAddingNew, setIsAddingNew] = useState(false);

  // sessionStorage key for persisting apiKeys
  // 2026-06-03 修复：改用 localStorage 持久化 apiKey
  // （原 sessionStorage 会在关 tab/换 tab 时丢失，导致老板必须反复粘贴）
  // 注意：localStorage 明文存 key 有安全风险，前端项目可接受，生产环境应加密
  const SESSION_KEY = 'acp_model_apikeys';

  // 加载配置
  useEffect(() => {
    fetch('/api/models')
      .then(r => r.json())
      .then(data => {
        if (data.models) {
          // Restore apiKeys from sessionStorage (since backend returns masked values)
          const savedKeys: Record<string, string> = JSON.parse(localStorage.getItem(SESSION_KEY) || '{}');
          const modelsWithKeys = data.models.map((m: ModelConfig) => ({
            ...m,
            apiKey: savedKeys[m.id] || m.apiKey,
          }));
          setModels(modelsWithKeys);
        }
      })
      .catch(() => {});
  }, []);

  // Keep editingModelRef in sync with editingModel
  useEffect(() => {
    editingModelRef.current = editingModel;
  }, [editingModel]);

  const handleProviderChange = (provider: string, model?: any) => {
    const defaults = PROVIDER_DEFAULTS[provider] || { baseUrl: '', model: '' };
    if (model) {
      model.provider = provider;
      model.baseUrl = defaults.baseUrl;
      model.model = defaults.model;
    }
    return { ...model, provider, baseUrl: defaults.baseUrl, model: defaults.model };
  };

  const saveModel = async (model: ModelConfig) => {
    try {
      const isNew = !models.some(m => m.id === model.id);
      if (isNew) {
        // 新增
        const newKey = model.apiKey || null;
        pendingApiKeyRef.current = newKey;
        const res = await fetch('/api/models', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(model),
        });
        if (res.ok) {
          const saved = await res.json();
          // 后端返回的apiKey是masked，用newKey覆盖
          if (newKey) {
            const savedKeys: Record<string, string> = JSON.parse(localStorage.getItem(SESSION_KEY) || '{}');
            savedKeys[saved.id] = newKey;
            localStorage.setItem(SESSION_KEY, JSON.stringify(savedKeys));
          }
          setModels(prev => [...prev, { ...saved, apiKey: newKey || '' }]);
        }
      } else {
        // 更新现有模型
        const currentKey = currentEditingApiKeyRef.current;
        const apiKeyEdited = apiKeyEditedRef.current;
        if (apiKeyEdited && currentKey) {
          // 用户输入了新key，发送
          const modelToSave = { ...model, apiKey: currentKey };
          const res = await fetch(`/api/models/${model.id}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(modelToSave),
          });
          if (res.ok) {
            const saved = await res.json();
            // 保存到 sessionStorage
            const savedKeys: Record<string, string> = JSON.parse(localStorage.getItem(SESSION_KEY) || '{}');
            savedKeys[saved.id] = currentKey;
            localStorage.setItem(SESSION_KEY, JSON.stringify(savedKeys));
            setModels(prev => prev.map(m => m.id === saved.id ? { ...saved, apiKey: currentKey } : m));
          }
        } else {
          // 用户没改apiKey，从 sessionStorage 恢复真实 key 并发送（因为前端 state 的 apiKey 可能是 masked/empty）
          const { apiKey: _ignored, ...modelWithoutKey } = model;
          const realKeyToSave = currentEditingApiKeyRef.current;
          const modelToSave = realKeyToSave ? { ...modelWithoutKey, apiKey: realKeyToSave } : modelWithoutKey;
          const res = await fetch(`/api/models/${model.id}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(modelToSave),
          });
          if (res.ok) {
            const saved = await res.json();
            // 也存到 sessionStorage
            if (realKeyToSave) {
              const savedKeys: Record<string, string> = JSON.parse(localStorage.getItem(SESSION_KEY) || '{}');
              savedKeys[saved.id] = realKeyToSave;
              localStorage.setItem(SESSION_KEY, JSON.stringify(savedKeys));
            }
            setModels(prev => prev.map(m => m.id === saved.id ? { ...saved, apiKey: realKeyToSave || '' } : m));
          }
        }
        apiKeyEditedRef.current = false;
      }
    } catch (e) {
      console.error('Failed to save model', e);
    }
    setEditingModel(null);
    setIsAddingNew(false);
  };

  const deleteModel = async (id: string) => {
    if (models.length <= 1) {
      alert('至少保留一个模型配置'); return;
    }
    try {
      const res = await fetch(`/api/models/${id}`, { method: 'DELETE' });
      if (res.ok) {
        setModels(prev => prev.filter(m => m.id !== id));
      } else {
        const err = await res.json();
        alert(err.error || '删除失败');
      }
    } catch (e) {
      alert('删除失败');
    }
  };

  const addNewModel = () => {
    setIsAddingNew(true);
    setEditingModel({
      id: `model-${Date.now()}`,
      name: `模型 ${models.length + 1}`,
      provider: 'minimax',
      model: 'MiniMax-M2.7-highspeed',
      apiKey: '',
      baseUrl: 'https://api.minimax.chat/v1',
      appId: '',
      temperature: 0.7,
      maxTokens: 4096,
    });
  };

  const startEdit = (model: ModelConfig) => {
    setIsAddingNew(false);
    apiKeyEditedRef.current = false;
    // 从 sessionStorage 恢复真实 key（因为 models 里的 key 可能是 masked 的）
    const savedKeys: Record<string, string> = JSON.parse(localStorage.getItem(SESSION_KEY) || '{}');
    const realKey = savedKeys[model.id] || model.apiKey || '';
    currentEditingApiKeyRef.current = realKey;
    pendingApiKeyRef.current = realKey || null;
    setEditingModel({ ...model, apiKey: '' }); // 不显示现有 key
  };

  const cancelEdit = () => {
    setEditingModel(null);
    setIsAddingNew(false);
  };

  return (
    <div className="h-[calc(100vh-3.5rem)] overflow-y-auto p-4 pb-20 md:pb-4 max-w-2xl mx-auto" style={{ scrollbarWidth: 'thin', scrollbarColor: '#e85d04 #f9f7f4' }}>
      <h2 className="text-xl font-bold text-txt-primary mb-6">设置</h2>

      {/* 模型配置列表 */}
      <div className="card-warm p-5 mb-4">
        <h3 className="font-semibold text-txt-primary mb-4 flex items-center gap-2">
          <span className="w-8 h-8 rounded-lg bg-accent-orange text-white flex items-center justify-center text-sm">🔑</span>
          大模型配置
        </h3>

        {/* 已有模型列表 */}
        <div className="space-y-3 mb-4">
          {models.map(m => {
            // 2026-06-03 修复：显示 apiKey 是否已设置（关键 UX 改进）
            const savedKeys: Record<string, string> = JSON.parse(localStorage.getItem(SESSION_KEY) || '{}');
            const hasKey = !!(savedKeys[m.id] || (m.apiKey && m.apiKey !== '******' && m.apiKey !== ''));
            return (
            <div key={m.id} className="flex items-center justify-between p-3 bg-warm-50 rounded-xl border border-warm-200">
              <div className="flex-1">
                <div className="font-medium text-txt-primary">{m.name || '未命名'}</div>
                <div className="text-sm text-txt-muted flex items-center gap-2">
                  <span>{m.provider} / {m.model}</span>
                  {hasKey ? (
                    <span className="inline-flex items-center gap-1 text-xs px-2 py-0.5 bg-green-100 text-green-700 rounded-full font-medium">
                      ✓ 已设置 API Key
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-xs px-2 py-0.5 bg-red-100 text-red-600 rounded-full font-medium">
                      ⚠ 未设置 API Key
                    </span>
                  )}
                </div>
              </div>
              <div className="flex gap-2">
                <button
                  onClick={() => startEdit(m)}
                  className="px-3 py-1.5 rounded-lg bg-warm-100 text-txt-secondary hover:bg-warm-200 text-sm font-medium transition-colors"
                >
                  编辑
                </button>
                <button
                  onClick={() => deleteModel(m.id)}
                  className="px-3 py-1.5 rounded-lg bg-red-50 text-red-500 hover:bg-red-100 text-sm font-medium transition-colors"
                >
                  删除
                </button>
              </div>
            </div>
            );
          })}
        </div>

        {/* 添加新模型按钮 */}
        <button
          onClick={addNewModel}
          className="w-full py-3 border-2 border-dashed border-warm-300 rounded-xl text-txt-muted hover:border-accent-orange hover:text-accent-orange transition-colors flex items-center justify-center gap-2"
        >
          <span className="text-xl">+</span> 添加新模型配置
        </button>

        {/* 编辑/新增表单 */}
        {editingModel && (
          <div className="mt-4 p-4 bg-warm-50 rounded-xl border border-warm-200">
            <h4 className="font-semibold text-txt-primary mb-3">{isAddingNew ? '新增模型' : '编辑模型'}</h4>
            
            <div className="space-y-3">
              <div>
                <label className="label-warm">显示名称</label>
                <input
                  type="text"
                  value={editingModel.name}
                  onChange={e => setEditingModel({ ...editingModel, name: e.target.value })}
                  placeholder="如：MiniMax-1"
                  className="input-warm"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="label-warm">提供商</label>
                  <select
                    value={editingModel.provider}
                    onChange={e => {
                      const defaults = PROVIDER_DEFAULTS[e.target.value] || { baseUrl: '', model: '' };
                      setEditingModel({
                        ...editingModel,
                        provider: e.target.value,
                        baseUrl: defaults.baseUrl,
                        model: defaults.model,
                      });
                    }}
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
                <div>
                  <label className="label-warm">模型</label>
                  <input
                    type="text"
                    value={editingModel.model}
                    onChange={e => setEditingModel({ ...editingModel, model: e.target.value })}
                    placeholder="gpt-4o / claude-sonnet-4..."
                    className="input-warm"
                  />
                </div>
              </div>

              <div>
                <label className="label-warm">API 地址</label>
                <input
                  type="text"
                  value={editingModel.baseUrl}
                  onChange={e => setEditingModel({ ...editingModel, baseUrl: e.target.value })}
                  placeholder="https://api.openai.com/v1"
                  className="input-warm"
                />
              </div>

              <div>
                <label className="label-warm">API Key {isAddingNew ? '' : '（不修改请留空）'}</label>
                {/* 2026-06-03 修复：编辑时显示'✓ 已设置'提示，避免老板误以为没存 */}
                {!isAddingNew && (() => {
                  const savedKeys: Record<string, string> = JSON.parse(localStorage.getItem(SESSION_KEY) || '{}');
                  const hasKey = !!(savedKeys[editingModel.id] || (editingModel.apiKey && editingModel.apiKey !== '******' && editingModel.apiKey !== ''));
                  return hasKey ? (
                    <div className="mb-2 p-2 bg-green-50 border border-green-200 rounded-lg text-sm text-green-700 flex items-center gap-2">
                      <span>✓</span>
                      <span>已设置 API Key。留空则保持原配置；如需更换 Key 请直接粘贴新值。</span>
                    </div>
                  ) : null;
                })()}
                <input
                  type="password"
                  value={editingModel.apiKey}
                  onChange={e => { apiKeyEditedRef.current = true; currentEditingApiKeyRef.current = e.target.value; setEditingModel({ ...editingModel, apiKey: e.target.value }); }}
                  placeholder={isAddingNew ? "sk-xxxx" : "留空则保持原配置"}
                  className="input-warm"
                />
              </div>

              {editingModel.provider === 'minimax' && (
                <div>
                  <label className="label-warm">Group ID（MiniMax 专用）</label>
                  <input
                    type="text"
                    value={editingModel.appId}
                    onChange={e => setEditingModel({ ...editingModel, appId: e.target.value })}
                    placeholder="MiniMax GroupId"
                    className="input-warm"
                  />
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="label-warm">Temperature: {editingModel.temperature}</label>
                  <input
                    type="range"
                    min="0"
                    max="2"
                    step="0.1"
                    value={editingModel.temperature}
                    onChange={e => setEditingModel({ ...editingModel, temperature: parseFloat(e.target.value) })}
                    className="w-full accent-primary"
                  />
                </div>
                <div>
                  <label className="label-warm">Max Tokens</label>
                  <input
                    type="number"
                    value={editingModel.maxTokens}
                    onChange={e => setEditingModel({ ...editingModel, maxTokens: parseInt(e.target.value) })}
                    className="input-warm"
                    min={1}
                    max={128000}
                  />
                </div>
              </div>

              <div className="flex gap-3 pt-2">
                <button
                  onClick={cancelEdit}
                  className="flex-1 py-2 rounded-xl bg-warm-100 text-txt-secondary hover:bg-warm-200 font-medium transition-colors"
                >
                  取消
                </button>
                <button
                  onClick={() => saveModel(editingModel)}
                  className="flex-1 py-2 rounded-xl bg-accent-orange text-white hover:bg-orange-600 font-medium transition-colors"
                >
                  保存
                </button>
              </div>
            </div>
          </div>
        )}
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
            <span className="text-txt-primary font-medium">v2.1.0</span>
          </div>
          <div className="flex justify-between">
            <span className="text-txt-muted">构建日期</span>
            <span className="text-txt-primary">2026-05-18</span>
          </div>
          <div className="flex justify-between">
            <span className="text-txt-muted">后端状态</span>
            <span className="text-green-600 font-medium">● 已连接</span>
          </div>
        </div>

        <div className="divider-warm my-4" />

        <p className="text-sm text-txt-muted">
          Agent 协作平台 v2.1.0 - 支持多模型配置，每个 Agent 可选择使用哪个模型。
        </p>

        <div className="mt-4 pt-4 border-t border-warm-200">
          <h4 className="text-sm font-semibold text-txt-primary mb-2">最近更新</h4>
          <ul className="text-xs text-txt-muted space-y-1.5">
            <li>• <span className="text-accent-orange">2026-05-18</span> 支持多模型配置管理</li>
            <li>• <span className="text-accent-orange">2026-04-29</span> 支持 MiniMax / DeepSeek / 硅基流动 / 自定义 Provider</li>
            <li>• <span className="text-txt-muted">2026-04-24</span> 初始版本发布</li>
          </ul>
        </div>
      </div>
    </div>
  );
};
