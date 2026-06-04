const express = require('express');
const router = express.Router();
const fs = require('fs');
const path = require('path');
const multer = require('multer');

const DATA_DIR = path.join(__dirname, '../data/knowledge');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');

// 确保数据目录存在
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}
if (!fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

// 存储索引（内存 + 文件持久化）
const INDEX_FILE = path.join(DATA_DIR, 'index.json');

// 文件上传配置
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, UPLOAD_DIR);
  },
  filename: (req, file, cb) => {
    const uniqueName = `${Date.now()}-${Math.random().toString(36).substr(2, 9)}${path.extname(file.originalname)}`;
    cb(null, uniqueName);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB
  fileFilter: (req, file, cb) => {
    const allowed = ['.txt', '.md', '.json', '.csv', '.html', '.xml'];
    const ext = path.extname(file.originalname).toLowerCase();
    if (allowed.includes(ext)) {
      cb(null, true);
    } else {
      cb(new Error('不支持的文件类型，仅支持: txt, md, json, csv, html, xml'));
    }
  }
});

function loadIndex() {
  try {
    if (fs.existsSync(INDEX_FILE)) {
      return JSON.parse(fs.readFileSync(INDEX_FILE, 'utf-8'));
    }
  } catch (e) {
    console.error('[Knowledge] Failed to load index:', e);
  }
  return { documents: [] };
}

function saveIndex(index) {
  fs.writeFileSync(INDEX_FILE, JSON.stringify(index, null, 2));
}

// GET /api/knowledge - 获取所有文档列表
router.get('/', (req, res) => {
  const index = loadIndex();
  res.json({
    success: true,
    data: index.documents.map(d => ({
      id: d.id,
      title: d.title,
      // ✨ 修复：补上 content 字段，供前端客户端搜索使用
      content: d.content || '',
      category: d.category || '未分类',
      tags: d.tags || [],
      createdAt: d.createdAt,
      updatedAt: d.updatedAt,
      preview: d.content?.substring(0, 100) + '...'
    }))
  });
});

// GET /api/knowledge/:id - 获取单个文档
router.get('/:id', (req, res) => {
  const index = loadIndex();
  const doc = index.documents.find(d => d.id === req.params.id);
  if (!doc) {
    return res.status(404).json({ success: false, error: '文档不存在' });
  }
  res.json({ success: true, data: doc });
});

// POST /api/knowledge - 创建新文档
router.post('/', (req, res) => {
  const { title, content, category, tags } = req.body;
  if (!title || !content) {
    return res.status(400).json({ success: false, error: '标题和内容不能为空' });
  }

  const index = loadIndex();
  const newDoc = {
    id: `kb-${Date.now()}`,
    title,
    content,
    category: category || '未分类',
    tags: tags || [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };

  index.documents.push(newDoc);
  saveIndex(index);

  // 同时保存文档内容到单独文件
  const docFile = path.join(DATA_DIR, `${newDoc.id}.json`);
  fs.writeFileSync(docFile, JSON.stringify(newDoc, null, 2));

  res.json({ success: true, data: newDoc });
});

// POST /api/knowledge/upload - 上传文件导入为文档
router.post('/upload', upload.single('file'), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ success: false, error: '未上传文件' });
  }

  try {
    const fileContent = fs.readFileSync(req.file.path, 'utf-8');
    const fileName = path.basename(req.file.originalname, path.extname(req.file.originalname));
    const category = req.body.category || '未分类';
    const tags = req.body.tags ? req.body.tags.split(',').map(t => t.trim()) : [];

    // 根据文件类型处理内容
    let content = fileContent;
    let title = req.body.title || fileName;

    // JSON 文件尝试解析为结构化内容
    if (req.file.originalname.endsWith('.json')) {
      try {
        const jsonData = JSON.parse(fileContent);
        content = JSON.stringify(jsonData, null, 2);
      } catch (e) {
        // 保持原样
      }
    }

    const index = loadIndex();
    const newDoc = {
      id: `kb-${Date.now()}`,
      title,
      content,
      category,
      tags,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      sourceFile: req.file.originalname
    };

    index.documents.push(newDoc);
    saveIndex(index);

    // 保存文档内容
    const docFile = path.join(DATA_DIR, `${newDoc.id}.json`);
    fs.writeFileSync(docFile, JSON.stringify(newDoc, null, 2));

    // 删除临时上传文件
    fs.unlinkSync(req.file.path);

    res.json({ success: true, data: newDoc });
  } catch (e) {
    console.error('[Knowledge] Upload error:', e);
    res.status(500).json({ success: false, error: '处理文件失败: ' + e.message });
  }
});

// PUT /api/knowledge/:id - 更新文档
router.put('/:id', (req, res) => {
  const index = loadIndex();
  const docIndex = index.documents.findIndex(d => d.id === req.params.id);
  if (docIndex === -1) {
    return res.status(404).json({ success: false, error: '文档不存在' });
  }

  const { title, content, category, tags } = req.body;
  const updatedDoc = {
    ...index.documents[docIndex],
    title: title || index.documents[docIndex].title,
    content: content || index.documents[docIndex].content,
    category: category !== undefined ? category : index.documents[docIndex].category,
    tags: tags || index.documents[docIndex].tags,
    updatedAt: new Date().toISOString()
  };

  index.documents[docIndex] = updatedDoc;
  saveIndex(index);

  // 更新文档文件
  const docFile = path.join(DATA_DIR, `${updatedDoc.id}.json`);
  fs.writeFileSync(docFile, JSON.stringify(updatedDoc, null, 2));

  res.json({ success: true, data: updatedDoc });
});

// DELETE /api/knowledge/:id - 删除文档
router.delete('/:id', (req, res) => {
  const index = loadIndex();
  const docIndex = index.documents.findIndex(d => d.id === req.params.id);
  if (docIndex === -1) {
    return res.status(404).json({ success: false, error: '文档不存在' });
  }

  const deletedId = index.documents[docIndex].id;
  index.documents.splice(docIndex, 1);
  saveIndex(index);

  // 删除文档文件
  const docFile = path.join(DATA_DIR, `${deletedId}.json`);
  if (fs.existsSync(docFile)) {
    fs.unlinkSync(docFile);
  }

  res.json({ success: true, message: '文档已删除' });
});

// GET /api/knowledge/search?q= - 搜索文档（供Agent使用）
router.get('/search/query', (req, res) => {
  const { q } = req.query;
  if (!q) {
    return res.status(400).json({ success: false, error: '搜索关键词不能为空' });
  }

  const index = loadIndex();
  const query = q.toLowerCase();
  const results = index.documents.filter(d =>
    (d.title || '').toLowerCase().includes(query) ||
    (d.content || '').toLowerCase().includes(query) ||
    (d.tags && d.tags.some(t => t.toLowerCase().includes(query)))
  );

  res.json({
    success: true,
    data: results.map(d => ({
      id: d.id,
      title: d.title,
      category: d.category,
      tags: d.tags,
      preview: d.content.substring(0, 150) + '...'
    }))
  });
});

module.exports = router;
