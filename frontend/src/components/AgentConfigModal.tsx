import React, { useState, useEffect } from 'react';
import { AgentConfig } from '../types';

interface AgentConfigModalProps {
  agent: AgentConfig | null;
  isOpen: boolean;
  onClose: () => void;
  onSave: (agent: AgentConfig) => void;
  onDelete?: (id: string) => void;
}

const defaultProviders = [
  { value: 'openai', label: 'OpenAI', defaultModel: 'gpt-4o' },
  { value: 'anthropic', label: 'Anthropic', defaultModel: 'claude-sonnet-4-20250514' },
  { value: 'minimax', label: 'MiniMax', defaultModel: 'MiniMax-M2.7-highspeed' },
  { value: 'deepseek', label: 'DeepSeek', defaultModel: 'deepseek-chat' },
  { value: 'siliconflow', label: '硅基流动', defaultModel: 'Qwen/Qwen2.5-7B-Instruct' },
  { value: 'longcat', label: 'LongCat', defaultModel: 'LongCat-Flash-Thinking-2601' },
  { value: 'ollama', label: 'Ollama (本地)', defaultModel: 'llama3' },
  { value: 'custom', label: '🔧 自定义', defaultModel: '' },
];

// ACP Agent 实际能力 - 与系统工具对应
const defaultCapabilities = [
  '📄 文件读取',      // read - 读取文件内容
  '📝 文件写入',      // write - 创建/写入文件
  '✏️ 文件编辑',      // edit - 编辑文件
  '💻 命令执行',      // exec - 执行Shell命令
  '🔍 网页搜索',      // web_search - 搜索互联网
  '🌐 网页获取',      // web_fetch - 获取网页内容
  '🎨 图片生成',      // image_generate - AI生成图片
  '📚 知识库',        // knowledge_search, knowledge_get, knowledge_list
  '💻 代码编写',      // 代码编写能力
  '📋 文档整理',      // 文档整理能力
  '📊 数据处理',      // 数据处理能力
  '📈 数据分析',      // 数据分析能力
  '🌐 翻译',          // 翻译能力
  '📝 总结',          // 总结能力
];

// 能力对应的 System Prompt 片段
const capabilityPrompts: Record<string, string> = {
  '📄 文件读取': '【文件读取】你可以使用 read 工具读取文件内容。当用户要求查看某个文件的内容时，使用 read 工具。',
  '📝 文件写入': '【文件写入】你可以使用 write 工具创建新文件或覆盖已有文件。当用户要求保存代码、文档等到文件时，使用 write 工具。',
  '✏️ 文件编辑': '【文件编辑】你可以使用 edit 工具精确替换文件中的特定文本。当用户要求修改文件部分内容时，使用 edit 工具。',
  '💻 命令执行': '【命令执行】你可以使用 exec 工具执行 Shell 命令（如 ls, cd, git, npm 等）。当需要执行系统命令时使用。',
  '🔍 网页搜索': '【网页搜索】你可以使用 web_search 工具搜索互联网信息。当用户询问实时信息或你不确定的问题时使用。',
  '🌐 网页获取': '【网页获取】你可以使用 web_fetch 工具获取指定URL的网页内容。当需要从某个网站获取详细信息时使用。',
  '🎨 图片生成': '【图片生成】你可以使用 image_generate 工具生成图片。当用户要求创建插图、封面或可视化内容时使用。',
  '📚 知识库': '【知识库】你可以使用 knowledge_search, knowledge_get, knowledge_list 工具搜索和读取知识库文档。当用户询问公司信息、产品文档、操作指南等问题时优先使用。',
  '💻 代码编写': '【代码编写】你擅长编写各种编程语言的代码。当用户要求编写代码、调试程序、修复bug时，优先使用 write/exec 工具完成任务。注意代码规范和注释。',
  '📋 文档整理': '【文档整理】你擅长整理和优化文档结构。当用户要求整理文档、规范化格式时，使用 write 工具创建结构清晰的文档。',
  '📊 数据处理': '【数据处理】你擅长处理各种数据格式（如 CSV、JSON、Excel）。当用户要求处理数据文件时，使用 exec 工具运行命令（如 awk, sed, sort）完成数据清洗和转换。',
  '📈 数据分析': '【数据分析】你擅长分析和解读数据。当用户要求分析数据时，可以使用 exec 工具运行命令处理数据，或使用 Python 进行数据分析并生成结果。',
  '🌐 翻译': '【翻译】你擅长中英文互译。当用户要求翻译文档或内容时，直接提供准确流畅的翻译结果。',
  '📝 总结': '【总结】你擅长提炼要点和概括内容。当用户提供长文本或会议内容时，提取关键信息并生成简洁准确的摘要。',
};

// 根据选择的能力生成 System Prompt 片段
export const generateCapabilityPrompt = (capabilities: string[]): string => {
  if (!capabilities || capabilities.length === 0) return '';
  return '\n\n' + capabilities.map(cap => capabilityPrompts[cap] || '').filter(Boolean).join('\n');
};

// DiceBear 预设头像风格
const avatarStyles = [
  { style: 'adventurer', label: '冒险家', seeds: ['Aria', 'Blaze', 'Cleo', 'Drake', 'Echo', 'Faye'] },
  { style: 'avataaars', label: '卡通', seeds: ['Gino', 'Iris', 'Jax', 'Kira', 'Liam', 'Mia'] },
  { style: 'bottts', label: '机器人', seeds: ['Nox', 'Olive', 'Paul', 'Quinn', 'Rex', 'Sara'] },
  { style: 'lorelei', label: '人物', seeds: ['Theo', 'Uma', 'Vera', 'Wade', 'Xena', 'Yuri'] },
  { style: 'micah', label: '简约', seeds: ['Zara', 'Axel', 'Bella', 'Cole', 'Dora', 'Evan'] },
  { style: 'notionists', label: 'Notion', seeds: ['Fay', 'Gus', 'Hope', 'Ivan', 'Jade', 'Kane'] },
  { style: 'personas', label: '艺术', seeds: ['Luna', 'Milo', 'Nora', 'Orion', 'Pip', 'Raya'] },
  { style: 'pixel-art', label: '像素', seeds: ['Sam', 'Tara', 'Uri', 'Vince', 'Wren', 'Xin'] },
];

// 获取预设头像 URL
const getAvatarUrl = (style: string, seed: string) =>
  `https://api.dicebear.com/7.x/${style}/svg?seed=${seed}&size=80`;

export const AgentConfigModal: React.FC<AgentConfigModalProps> = ({
  agent,
  isOpen,
  onClose,
  onSave,
  onDelete,
}) => {
  const [formData, setFormData] = useState<AgentConfig>({
    id: '',
    name: '',
    description: '',
    avatar: '',
    status: 'online',
    capabilities: [],
    provider: 'openai',
    model: 'gpt-4o',
    apiKey: '',
    baseUrl: '',
    systemPrompt: '',
    temperature: 0.7,
    maxTokens: 4096,
  });

  const [showApiKey, setShowApiKey] = useState(false);

  useEffect(() => {
    if (agent) {
      setFormData(agent);
    } else {
      setFormData({
        id: `agent-${Date.now()}`,
        name: '',
        description: '',
        avatar: '',
        status: 'online',
        capabilities: [],
        provider: 'openai',
        model: 'gpt-4o',
        apiKey: '',
        baseUrl: '',
        systemPrompt: '',
        temperature: 0.7,
        maxTokens: 4096,
      });
    }
  }, [agent, isOpen]);

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    // 自动将选择的能力转为 System Prompt 片段
    const capabilityPrompt = generateCapabilityPrompt(formData.capabilities);
    const finalFormData = {
      ...formData,
      systemPrompt: formData.systemPrompt + capabilityPrompt,
    };
    onSave(finalFormData);
    onClose();
  };

  const toggleCapability = (cap: string) => {
    setFormData(prev => ({
      ...prev,
      capabilities: prev.capabilities.includes(cap)
        ? prev.capabilities.filter(c => c !== cap)
        : [...prev.capabilities, cap]
    }));
  };

  const handleProviderChange = (provider: string) => {
    const providerConfig = defaultProviders.find(p => p.value === provider);
    setFormData(prev => ({
      ...prev,
      provider: provider as any,
      model: providerConfig?.defaultModel || '',
    }));
  };

  return (
    <div className="modal-overlay-warm" onClick={onClose}>
      <div className="modal-content-warm max-w-lg max-h-[90vh] overflow-hidden flex flex-col" onClick={e => e.stopPropagation()}>
        {/* Header - fixed */}
        <div className="shrink-0 px-6 py-4 border-b border-warm-200">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold text-txt-primary">
              {agent ? '编辑 Agent' : '添加 Agent'}
            </h2>
            <button
              onClick={onClose}
              className="w-8 h-8 rounded-full hover:bg-warm-100 flex items-center justify-center text-txt-muted"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
        </div>

        {/* Scrollable body */}
        <div className="flex-1 min-h-0 overflow-y-auto px-6 py-4">
          <form onSubmit={handleSubmit} className="space-y-4">
            {/* 头像选择 */}
            <div>
              <label className="label-warm">选择头像</label>
              <div className="flex items-start gap-4">
                {/* 预览 */}
                <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-primary to-secondary flex items-center justify-center text-white text-2xl font-bold shrink-0 overflow-hidden border-2 border-warm-200">
                  {formData.avatar ? (
                    <img src={formData.avatar} alt="avatar" className="w-full h-full object-cover" />
                  ) : (
                    formData.name[0]?.toUpperCase() || '?'
                  )}
                </div>
                <div className="flex-1">
                  <input
                    type="text"
                    value={formData.avatar || ''}
                    onChange={e => setFormData(prev => ({ ...prev, avatar: e.target.value }))}
                    placeholder="或输入头像 URL..."
                    className="input-warm text-sm"
                  />
                </div>
              </div>

              {/* 预设头像网格 */}
              <div className="mt-3 space-y-3">
                {avatarStyles.map(({ style, label, seeds }) => (
                  <div key={style}>
                    <div className="text-xs text-txt-muted mb-1.5">{label}</div>
                    <div className="flex gap-2 flex-wrap">
                      {seeds.map(seed => {
                        const url = getAvatarUrl(style, seed);
                        const isSelected = formData.avatar === url;
                        return (
                          <button
                            key={seed}
                            type="button"
                            onClick={() => setFormData(prev => ({ ...prev, avatar: url }))}
                            className={`w-10 h-10 rounded-xl overflow-hidden border-2 transition-all hover:scale-110 ${
                              isSelected ? 'border-accent-orange ring-2 ring-accent-orange/30' : 'border-transparent hover:border-warm-300'
                            }`}
                            title={seed}
                          >
                            <img src={url} alt={seed} className="w-full h-full" />
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* 名称 */}
            <div>
              <label className="label-warm">名称 *</label>
              <input
                type="text"
                value={formData.name}
                onChange={e => setFormData(prev => ({ ...prev, name: e.target.value }))}
                placeholder="例如：代码助手"
                className="input-warm"
                required
              />
            </div>

            {/* 角色描述 */}
            <div>
              <label className="label-warm">角色描述 *</label>
              <textarea
                value={formData.description}
                onChange={e => setFormData(prev => ({ ...prev, description: e.target.value }))}
                placeholder="描述这个 Agent 的职责和能力..."
                className="input-warm min-h-[80px] resize-none"
                required
              />
            </div>

            {/* 能力标签 */}
            <div>
              <label className="label-warm">能力</label>
              <div className="flex flex-wrap gap-2">
                {defaultCapabilities.map(cap => (
                  <button
                    key={cap}
                    type="button"
                    onClick={() => toggleCapability(cap)}
                    className={`px-3 py-1.5 rounded-full text-sm font-medium transition-all ${
                      formData.capabilities.includes(cap)
                        ? 'bg-accent-orange text-white'
                        : 'bg-warm-100 text-txt-secondary hover:bg-warm-200'
                    }`}
                  >
                    {cap}
                  </button>
                ))}
              </div>
            </div>

            {/* 模型配置 */}
            <div className="border-t border-warm-200 pt-4">
              <h3 className="font-semibold text-txt-primary mb-3">模型配置</h3>

              <div className="grid grid-cols-2 gap-3">
                {/* 提供商 */}
                <div>
                  <label className="label-warm">提供商</label>
                  <select
                    value={formData.provider}
                    onChange={e => handleProviderChange(e.target.value)}
                    className="input-warm"
                  >
                    {defaultProviders.map(p => (
                      <option key={p.value} value={p.value}>{p.label}</option>
                    ))}
                  </select>
                </div>

                {/* 模型 */}
                <div>
                  <label className="label-warm">模型</label>
                  <input
                    type="text"
                    value={formData.model}
                    onChange={e => setFormData(prev => ({ ...prev, model: e.target.value }))}
                    placeholder="模型名称"
                    className="input-warm"
                  />
                </div>
              </div>

              {/* API Key */}
              <div className="mt-3">
                <label className="label-warm">API Key</label>
                <div className="relative">
                  <input
                    type={showApiKey ? 'text' : 'password'}
                    value={formData.apiKey || ''}
                    onChange={e => setFormData(prev => ({ ...prev, apiKey: e.target.value }))}
                    placeholder="sk-..."
                    className="input-warm pr-12"
                  />
                  <button
                    type="button"
                    onClick={() => setShowApiKey(!showApiKey)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-txt-muted hover:text-txt-secondary"
                  >
                    {showApiKey ? (
                      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21" />
                      </svg>
                    ) : (
                      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                      </svg>
                    )}
                  </button>
                </div>
              </div>

              {/* Base URL */}
              <div className="mt-3">
                <label className="label-warm">Base URL (可选)</label>
                <input
                  type="text"
                  value={formData.baseUrl || ''}
                  onChange={e => setFormData(prev => ({ ...prev, baseUrl: e.target.value }))}
                  placeholder="https://api.openai.com/v1"
                  className="input-warm"
                />
              </div>
            </div>

            {/* 生成参数 */}
            <div className="border-t border-warm-200 pt-4">
              <h3 className="font-semibold text-txt-primary mb-3">生成参数</h3>

              {/* System Prompt */}
              <div>
                <label className="label-warm">System Prompt</label>
                <textarea
                  value={formData.systemPrompt || ''}
                  onChange={e => setFormData(prev => ({ ...prev, systemPrompt: e.target.value }))}
                  placeholder="给 Agent 的系统提示词..."
                  className="input-warm min-h-[80px] resize-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3 mt-3">
                {/* Temperature */}
                <div>
                  <label className="label-warm">Temperature: {formData.temperature}</label>
                  <input
                    type="range"
                    min="0"
                    max="2"
                    step="0.1"
                    value={formData.temperature}
                    onChange={e => setFormData(prev => ({ ...prev, temperature: parseFloat(e.target.value) }))}
                    className="w-full accent-primary"
                  />
                  <div className="flex justify-between text-xs text-txt-muted mt-1">
                    <span>精确</span>
                    <span>创意</span>
                  </div>
                </div>

                {/* Max Tokens */}
                <div>
                  <label className="label-warm">Max Tokens</label>
                  <input
                    type="number"
                    value={formData.maxTokens}
                    onChange={e => setFormData(prev => ({ ...prev, maxTokens: parseInt(e.target.value) }))}
                    className="input-warm"
                    min={1}
                    max={128000}
                  />
                </div>
              </div>
            </div>
          </form>
        </div>

        {/* Footer buttons - fixed */}
        <div className="shrink-0 px-6 py-4 border-t border-warm-200 flex gap-3">
          {agent && onDelete && (
            <button
              type="button"
              onClick={() => { onDelete(agent.id); onClose(); }}
              className="px-4 py-2.5 rounded-xl text-red-500 hover:bg-red-50 font-medium transition-colors"
            >
              删除
            </button>
          )}
          <div className="flex-1" />
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2.5 rounded-xl bg-warm-100 text-txt-secondary font-medium hover:bg-warm-200 transition-colors"
          >
            取消
          </button>
          <button
            onClick={handleSubmit}
            className="px-6 py-2.5 rounded-xl bg-accent-orange text-white font-medium hover:bg-orange-600 transition-colors"
          >
            保存
          </button>
        </div>
      </div>
    </div>
  );
};
