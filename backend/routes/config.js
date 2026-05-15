/**
 * 全局配置路由 - 持久化 API 配置
 */
const express = require('express');
const router = express.Router();
const fs = require('fs');
const path = require('path');

const CONFIG_FILE = path.join(__dirname, '../data/config.json');

// 默认全局配置
const DEFAULT_CONFIG = {
  provider: 'minimax',
  model: '',
  apiKey: '',
  baseUrl: '',
  appId: '',        // MiniMax GroupId
  temperature: 0.7,
  maxTokens: 4096,
  updatedAt: null,
};

/**
 * 读取配置
 */
function readConfig() {
  if (fs.existsSync(CONFIG_FILE)) {
    try {
      return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf-8'));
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

// GET /api/config - 获取全局配置
router.get('/', (req, res) => {
  const config = readConfig();
  // 不返回 apiKey 明文（只返回是否配置了）
  res.json({
    provider: config.provider,
    model: config.model,
    hasApiKey: !!config.apiKey,
    baseUrl: config.baseUrl,
    appId: config.appId,
    temperature: config.temperature,
    maxTokens: config.maxTokens,
    updatedAt: config.updatedAt,
  });
});

// PUT /api/config - 更新全局配置
router.put('/', (req, res) => {
  const { provider, model, apiKey, baseUrl, appId, temperature, maxTokens } = req.body;

  if (!provider) {
    return res.status(400).json({ error: 'provider is required' });
  }

  const current = readConfig();
  const updated = {
    ...current,
    provider,
    model: model || current.model,
    apiKey: apiKey !== undefined ? apiKey : current.apiKey,
    baseUrl: baseUrl !== undefined ? baseUrl : current.baseUrl,
    appId: appId !== undefined ? appId : current.appId,
    temperature: temperature ?? current.temperature,
    maxTokens: maxTokens || current.maxTokens,
  };

  const saved = writeConfig(updated);
  res.json({
    provider: saved.provider,
    model: saved.model,
    hasApiKey: !!saved.apiKey,
    baseUrl: saved.baseUrl,
    appId: saved.appId,
    temperature: saved.temperature,
    maxTokens: saved.maxTokens,
    updatedAt: saved.updatedAt,
  });
});

module.exports = router;
