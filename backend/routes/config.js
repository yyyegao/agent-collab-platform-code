/**
 * 全局配置路由 - 持久化 API 配置（支持多模型）
 */
const express = require('express');
const router = express.Router();
const fs = require('fs');
const path = require('path');

const CONFIG_FILE = path.join(__dirname, '../data/config.json');

// 单个模型配置
const createModelConfig = (overrides = {}) => ({
  id: `model-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
  name: '',           // 显示名称，如 "MiniMax-1"
  provider: 'minimax',
  model: '',
  apiKey: '',
  baseUrl: '',
  appId: '',
  temperature: 0.7,
  maxTokens: 4096,
  ...overrides,
});

// 默认配置
const DEFAULT_CONFIG = {
  models: [createModelConfig({
    id: 'default-model',
    name: '默认模型',
    provider: 'minimax',
    model: 'MiniMax-M2.7-highspeed',
    baseUrl: 'https://api.minimax.chat/v1',
  })],
  updatedAt: null,
};

/**
 * 读取配置
 */
function readConfig() {
  if (fs.existsSync(CONFIG_FILE)) {
    try {
      const data = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf-8'));
      // 兼容旧格式
      if (!data.models) {
        data.models = [createModelConfig({
          id: 'default-model',
          name: '默认模型',
          provider: data.provider || 'minimax',
          model: data.model || 'MiniMax-M2.7-highspeed',
          apiKey: data.apiKey || '',
          baseUrl: data.baseUrl || 'https://api.minimax.chat/v1',
          appId: data.appId || '',
          temperature: data.temperature ?? 0.7,
          maxTokens: data.maxTokens || 4096,
        })];
      }
      return data;
    } catch (e) {
      return { ...DEFAULT_CONFIG };
    }
  }
  return { ...DEFAULT_CONFIG };
}

/**
 * 保存配置
 */
function writeConfig(config) {
  const data = { ...config, updatedAt: new Date().toISOString() };
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(data, null, 2), 'utf-8');
  return data;
}

// GET /api/config - 获取全局配置（返回所有模型）
router.get('/', (req, res) => {
  const config = readConfig();
  // 不返回 apiKey 明文
  const safeModels = config.models.map(m => ({
    ...m,
    apiKey: m.apiKey ? '******' : '',
  }));
  res.json({
    models: safeModels,
    updatedAt: config.updatedAt,
  });
});

// GET /api/models - 获取所有模型配置
router.get('/models', (req, res) => {
  const config = readConfig();
  const safeModels = config.models.map(m => ({
    ...m,
    apiKey: m.apiKey ? '******' : '',
  }));
  res.json({ models: safeModels });
});

// POST /api/models - 添加新模型
router.post('/models', (req, res) => {
  console.log('[POST /api/models] body=', JSON.stringify({
    name: req.body.name,
    provider: req.body.provider,
    model: req.body.model,
    apiKey: req.body.apiKey ? '[HAS_KEY len=' + req.body.apiKey.length + ']' : '[EMPTY]',
    apiKeyType: typeof req.body.apiKey,
    baseUrl: req.body.baseUrl,
  }));
  const config = readConfig();
  const newModel = createModelConfig(req.body);
  console.log('[POST /api/models] created newModel.apiKey=', newModel.apiKey ? '[HAS_KEY len=' + newModel.apiKey.length + ']' : '[EMPTY]');
  config.models.push(newModel);
  const saved = writeConfig(config);
  console.log('[POST /api/models] saved to disk apiKey=', saved.models[saved.models.length-1].apiKey ? '[HAS_KEY]' : '[EMPTY]');
  res.json({ ...newModel, apiKey: '' }); // 返回时不包含明文 key
});

// PUT /api/models/:id - 更新模型
router.put('/models/:id', (req, res) => {
  console.log('[PUT /api/models/:id] params.id=', req.params.id);
  console.log('[PUT /api/models/:id] body=', JSON.stringify({...req.body, apiKey: req.body.apiKey ? '[HAS_KEY]' : '[EMPTY]'}));
  const config = readConfig();
  const idx = config.models.findIndex(m => m.id === req.params.id);
  if (idx === -1) {
    return res.status(404).json({ error: 'Model not found' });
  }
  
  const { name, provider, model, apiKey, baseUrl, appId, temperature, maxTokens } = req.body;
  const current = config.models[idx];
  console.log('[PUT /api/models/:id] current apiKey=', current.apiKey ? '[HAS_KEY]' : '[EMPTY]');
  console.log('[PUT /api/models/:id] apiKey from body=', apiKey ? '[HAS_KEY]' : '[EMPTY]');
  
  config.models[idx] = {
    ...current,
    name: name !== undefined ? name : current.name,
    provider: provider !== undefined ? provider : current.provider,
    model: model !== undefined ? model : current.model,
    apiKey: (apiKey !== undefined && apiKey !== '') ? apiKey : current.apiKey,
    baseUrl: baseUrl !== undefined ? baseUrl : current.baseUrl,
    appId: appId !== undefined ? appId : current.appId,
    temperature: temperature !== undefined ? temperature : current.temperature,
    maxTokens: maxTokens !== undefined ? maxTokens : current.maxTokens,
  };
  
  const saved = writeConfig(config);
  console.log('[PUT /api/models/:id] saved apiKey=', saved.models[idx].apiKey ? '[HAS_KEY]' : '[EMPTY]');
  res.json({ ...saved.models[idx], apiKey: saved.models[idx].apiKey ? '******' : '' });
});

// DELETE /api/models/:id - 删除模型
router.delete('/models/:id', (req, res) => {
  const config = readConfig();
  const idx = config.models.findIndex(m => m.id === req.params.id);
  if (idx === -1) {
    return res.status(404).json({ error: 'Model not found' });
  }
  
  // 保护：至少保留一个模型
  if (config.models.length <= 1) {
    return res.status(400).json({ error: 'At least one model must remain' });
  }
  
  const deleted = config.models.splice(idx, 1)[0];
  writeConfig(config);
  res.json({ message: 'Model deleted', model: deleted });
});

module.exports = router;
