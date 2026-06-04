import React, { useState, useEffect, useMemo, useRef } from 'react';
import api from '../services/api';

interface KBDocument {
  id: string;
  title: string;
  content: string;
  category: string;
  tags: string[];
  createdAt: string;
  updatedAt: string;
  preview?: string;
}

export const KnowledgeBase: React.FC = () => {
  const [documents, setDocuments] = useState<KBDocument[]>([]);
  const [selectedDoc, setSelectedDoc] = useState<KBDocument | null>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [editPreview, setEditPreview] = useState(false);
  const [filterCategory, setFilterCategory] = useState<string>('全部');
  const [showUpload, setShowUpload] = useState(false); // P2: 上传弹窗
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [editForm, setEditForm] = useState({
    title: '',
    content: '',
    category: '',
    tags: '',
  });

  useEffect(() => {
    loadDocuments();
  }, []);

  const loadDocuments = async () => {
    setLoading(true);
    try {
      const res = await api.getKnowledgeList();
      if (res.success) {
        setDocuments(res.data);
      }
    } catch (e) {
      console.error('Failed to load knowledge:', e);
    }
    setLoading(false);
  };

  // 获取所有分类
  const categories = useMemo(() => {
    const cats = new Set<string>(['全部']);
    documents.forEach(doc => {
      if (doc.category) cats.add(doc.category);
    });
    return Array.from(cats);
  }, [documents]);

  // 过滤后的文档
  const filteredDocs = useMemo(() => {
    return documents.filter(doc => {
      const matchCategory = filterCategory === '全部' || doc.category === filterCategory;
      // ✨ 修复 bug：防御 doc.content 为 undefined（之前后端 list 不返回 content 字段会触发）
      const q = searchQuery.toLowerCase();
      const matchSearch = !q || 
        (doc.title && doc.title.toLowerCase().includes(q)) ||
        (doc.content && doc.content.toLowerCase().includes(q)) ||
        (doc.tags && doc.tags.some(t => t.toLowerCase().includes(q)));
      return matchCategory && matchSearch;
    });
  }, [documents, filterCategory, searchQuery]);

  const handleSearch = async () => {
    // 本地过滤，不需要请求
  };

  const handleSelectDoc = async (id: string) => {
    const res = await api.getKnowledge(id);
    if (res.success) {
      setSelectedDoc(res.data);
      setEditForm({
        title: res.data.title,
        content: res.data.content,
        category: res.data.category || '',
        tags: (res.data.tags || []).join(', '),
      });
      setIsCreating(false);
      setIsEditing(false);
      setEditPreview(false);
    }
  };

  const handleCreate = () => {
    setSelectedDoc(null);
    setIsCreating(true);
    setIsEditing(true);
    setEditPreview(false);
    setEditForm({ title: '', content: '', category: '', tags: '' });
  };

  const handleSave = async () => {
    if (!editForm.title.trim() || !editForm.content.trim()) {
      alert('标题和内容不能为空');
      return;
    }

    const docData = {
      title: editForm.title,
      content: editForm.content,
      category: editForm.category || '未分类',
      tags: editForm.tags.split(',').map(t => t.trim()).filter(Boolean),
    };

    try {
      if (isCreating) {
        const res = await api.createKnowledge(docData);
        if (res.success) {
          setIsCreating(false);
          setIsEditing(false);
          loadDocuments();
          handleSelectDoc(res.data.id);
        }
      } else if (selectedDoc) {
        const res = await api.updateKnowledge(selectedDoc.id, docData);
        if (res.success) {
          setIsEditing(false);
          loadDocuments();
          handleSelectDoc(selectedDoc.id);
        }
      }
    } catch (e) {
      console.error('Save failed:', e);
      alert('保存失败');
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm('确定要删除这篇文档吗？')) return;
    try {
      const res = await api.deleteKnowledge(id);
      if (res.success) {
        if (selectedDoc?.id === id) {
          setSelectedDoc(null);
          setIsEditing(false);
        }
        loadDocuments();
      }
    } catch (e) {
      console.error('Delete failed:', e);
    }
  };

  // P2: 处理文件上传
  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploading(true);
    try {
      const res = await api.uploadKnowledge(file);
      if (res.success) {
        setShowUpload(false);
        loadDocuments();
        handleSelectDoc(res.data.id);
      } else {
        alert('上传失败: ' + (res.error || '未知错误'));
      }
    } catch (e) {
      console.error('Upload failed:', e);
      alert('上传失败');
    }
    setUploading(false);
    // 清空文件输入
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleCancel = () => {
    setIsEditing(false);
    setIsCreating(false);
    setEditPreview(false);
    if (selectedDoc) {
      handleSelectDoc(selectedDoc.id);
    }
  };

  // 简单Markdown渲染
  const renderMarkdown = (text: string) => {
    if (!text) return '';
    return text
      .replace(/^### (.+)$/gm, '<h3 class="text-lg font-semibold mt-3 mb-1">$1</h3>')
      .replace(/^## (.+)$/gm, '<h2 class="text-xl font-semibold mt-4 mb-2">$1</h2>')
      .replace(/^# (.+)$/gm, '<h1 class="text-2xl font-bold mt-4 mb-2">$1</h1>')
      .replace(/\*\*(.+?)\*\*/g, '<strong class="font-semibold">$1</strong>')
      .replace(/\*(.+?)\*/g, '<em class="italic">$1</em>')
      .replace(/`(.+?)`/g, '<code class="bg-warm-100 px-1 rounded text-sm">$1</code>')
      .replace(/\n/g, '<br/>');
  };

  return (
    <div className="flex h-full">
      {/* 左侧文档列表 */}
      <div className="w-80 border-r border-warm-200 bg-white flex flex-col shrink-0">
        {/* 搜索栏 */}
        <div className="p-3 border-b border-warm-200 space-y-2">
          <div className="flex gap-2">
            <input
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="搜索文档..."
              className="flex-1 px-3 py-2 border border-warm-200 rounded-lg text-sm focus:outline-none focus:border-accent-orange"
            />
            <button
              onClick={handleSearch}
              className="px-3 py-2 bg-accent-orange text-white rounded-lg text-sm hover:bg-orange-600 transition-colors"
            >
              搜索
            </button>
          </div>
          {/* 分类筛选 */}
          <select
            value={filterCategory}
            onChange={e => setFilterCategory(e.target.value)}
            className="w-full px-3 py-2 border border-warm-200 rounded-lg text-sm focus:outline-none focus:border-accent-orange bg-white"
          >
            {categories.map(cat => (
              <option key={cat} value={cat}>{cat}</option>
            ))}
          </select>
          <button
            onClick={handleCreate}
            className="w-full px-3 py-2 bg-accent-orange text-white rounded-lg text-sm font-medium hover:bg-orange-600 transition-colors flex items-center justify-center gap-1"
          >
            <span>+</span> 新建文档
          </button>
          {/* P2: 上传文件按钮 */}
          <button
            onClick={() => setShowUpload(true)}
            className="w-full px-3 py-2 bg-warm-100 text-txt-primary rounded-lg text-sm font-medium hover:bg-warm-200 transition-colors flex items-center justify-center gap-1"
          >
            📤 导入文件
          </button>
        </div>

        {/* 文档列表 */}
        <div className="flex-1 overflow-y-auto">
          {loading ? (
            <div className="p-4 text-center text-txt-muted text-sm">加载中...</div>
          ) : filteredDocs.length === 0 ? (
            <div className="p-4 text-center text-txt-muted text-sm">
              {searchQuery || filterCategory !== '全部' ? '没有找到匹配的文档' : '暂无文档，点击上方新建'}
            </div>
          ) : (
            filteredDocs.map(doc => (
              <div
                key={doc.id}
                onClick={() => handleSelectDoc(doc.id)}
                className={`p-3 border-b border-warm-100 cursor-pointer hover:bg-warm-50 transition-colors ${
                  selectedDoc?.id === doc.id ? 'bg-accent-orange/10 border-l-2 border-l-accent-orange' : ''
                }`}
              >
                <h3 className="font-medium text-sm text-txt-primary truncate">{doc.title}</h3>
                <div className="flex items-center gap-2 mt-1 flex-wrap">
                  <span className="text-xs text-txt-muted">{doc.category}</span>
                  {doc.tags?.slice(0, 2).map(tag => (
                    <span key={tag} className="text-xs px-1.5 py-0.5 bg-warm-100 rounded text-txt-secondary">
                      {tag}
                    </span>
                  ))}
                </div>
                <p className="text-xs text-txt-muted mt-1 line-clamp-2">
                  {doc.preview || doc.content?.substring(0, 80) + '...'}
                </p>
              </div>
            ))
          )}
        </div>
      </div>

      {/* 右侧内容区 */}
      <div className="flex-1 flex flex-col min-h-0 bg-warm-50">
        {isEditing ? (
          /* 编辑模式 */
          <div className="flex-1 flex flex-col p-4 overflow-hidden">
            <div className="bg-white rounded-lg shadow-sm p-4 flex-1 flex flex-col overflow-hidden">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-lg font-semibold text-txt-primary">
                  {isCreating ? '新建文档' : '编辑文档'}
                </h2>
                <div className="flex gap-2">
                  {/* 预览切换按钮 */}
                  <button
                    onClick={() => setEditPreview(!editPreview)}
                    className={`px-3 py-1.5 text-sm rounded-lg transition-colors ${
                      editPreview ? 'bg-accent-orange text-white' : 'bg-warm-100 text-txt-primary hover:bg-warm-200'
                    }`}
                  >
                    {editPreview ? '📝 编辑' : '👁️ 预览'}
                  </button>
                  <button
                    onClick={handleCancel}
                    className="px-4 py-1.5 text-sm text-txt-secondary hover:text-txt-primary transition-colors"
                  >
                    取消
                  </button>
                  <button
                    onClick={handleSave}
                    className="px-4 py-1.5 bg-accent-orange text-white rounded-lg text-sm font-medium hover:bg-orange-600 transition-colors"
                  >
                    保存
                  </button>
                </div>
              </div>
              <div className="space-y-3 flex-1 flex flex-col overflow-hidden">
                <div>
                  <label className="block text-sm font-medium text-txt-secondary mb-1">标题</label>
                  <input
                    type="text"
                    value={editForm.title}
                    onChange={e => setEditForm(f => ({ ...f, title: e.target.value }))}
                    className="w-full px-3 py-2 border border-warm-200 rounded-lg text-sm focus:outline-none focus:border-accent-orange"
                    placeholder="输入文档标题"
                  />
                </div>
                <div className="flex gap-3">
                  <div className="flex-1">
                    <label className="block text-sm font-medium text-txt-secondary mb-1">分类</label>
                    <input
                      type="text"
                      value={editForm.category}
                      onChange={e => setEditForm(f => ({ ...f, category: e.target.value }))}
                      className="w-full px-3 py-2 border border-warm-200 rounded-lg text-sm focus:outline-none focus:border-accent-orange"
                      placeholder="如：公司信息、产品文档"
                      list="category-list"
                    />
                    <datalist id="category-list">
                      {categories.filter(c => c !== '全部').map(c => (
                        <option key={c} value={c} />
                      ))}
                    </datalist>
                  </div>
                  <div className="flex-1">
                    <label className="block text-sm font-medium text-txt-secondary mb-1">标签（逗号分隔）</label>
                    <input
                      type="text"
                      value={editForm.tags}
                      onChange={e => setEditForm(f => ({ ...f, tags: e.target.value }))}
                      className="w-full px-3 py-2 border border-warm-200 rounded-lg text-sm focus:outline-none focus:border-accent-orange"
                      placeholder="如：重要、教程、FAQ"
                    />
                  </div>
                </div>
                <div className="flex-1 flex flex-col overflow-hidden">
                  <label className="block text-sm font-medium text-txt-secondary mb-1">
                    内容 {editPreview ? '' : '（支持 Markdown）'}
                  </label>
                  {editPreview ? (
                    /* 预览模式 */
                    <div 
                      className="flex-1 overflow-y-auto px-3 py-2 border border-warm-200 rounded-lg bg-warm-50 text-sm"
                      dangerouslySetInnerHTML={{ __html: renderMarkdown(editForm.content) }}
                    />
                  ) : (
                    /* 编辑模式 */
                    <textarea
                      value={editForm.content}
                      onChange={e => setEditForm(f => ({ ...f, content: e.target.value }))}
                      className="flex-1 w-full px-3 py-2 border border-warm-200 rounded-lg text-sm focus:outline-none focus:border-accent-orange resize-none font-mono"
                      placeholder="输入文档内容，支持 Markdown 格式&#10;&#10;# 标题&#10;## 二级标题&#10;**粗体** *斜体* `代码`"
                    />
                  )}
                </div>
              </div>
            </div>
          </div>
        ) : selectedDoc ? (
          /* 阅读模式 */
          <div className="flex-1 flex flex-col p-4 overflow-hidden">
            <div className="bg-white rounded-lg shadow-sm p-4 flex-1 flex flex-col overflow-hidden">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h1 className="text-xl font-bold text-txt-primary">{selectedDoc.title}</h1>
                  <div className="flex items-center gap-3 mt-1 flex-wrap">
                    <span className="text-xs text-txt-muted">
                      更新于 {new Date(selectedDoc.updatedAt).toLocaleDateString('zh-CN')}
                    </span>
                    <span className="text-xs px-2 py-0.5 bg-warm-100 rounded text-txt-secondary">
                      {selectedDoc.category}
                    </span>
                    {selectedDoc.tags?.map(tag => (
                      <span key={tag} className="text-xs px-1.5 py-0.5 bg-accent-orange/10 rounded text-accent-orange">
                        {tag}
                      </span>
                    ))}
                  </div>
                </div>
                <div className="flex gap-2">
                  <button
                    onClick={() => setIsEditing(true)}
                    className="px-3 py-1.5 text-sm bg-warm-100 text-txt-primary rounded-lg hover:bg-warm-200 transition-colors"
                  >
                    编辑
                  </button>
                  <button
                    onClick={() => handleDelete(selectedDoc.id)}
                    className="px-3 py-1.5 text-sm bg-red-50 text-red-600 rounded-lg hover:bg-red-100 transition-colors"
                  >
                    删除
                  </button>
                </div>
              </div>
              <div className="flex-1 overflow-y-auto">
                <div 
                  className="prose prose-sm max-w-none text-txt-primary whitespace-pre-wrap text-sm"
                  dangerouslySetInnerHTML={{ __html: renderMarkdown(selectedDoc.content) }}
                />
              </div>
            </div>
          </div>
        ) : (
          /* 空状态 */
          <div className="flex-1 flex items-center justify-center">
            <div className="text-center">
              <div className="text-4xl mb-3">📚</div>
              <h3 className="text-lg font-medium text-txt-primary mb-1">知识库</h3>
              <p className="text-sm text-txt-muted mb-4">选择左侧文档阅读或新建文档</p>
              <button
                onClick={handleCreate}
                className="px-4 py-2 bg-accent-orange text-white rounded-lg text-sm font-medium hover:bg-orange-600 transition-colors"
              >
                新建文档
              </button>
            </div>
          </div>
        )}
      </div>

      {/* P2: 文件上传弹窗 */}
      {showUpload && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-md mx-4 overflow-hidden">
            <div className="p-4 border-b border-warm-200 flex items-center justify-between">
              <h3 className="font-semibold text-txt-primary">导入文件</h3>
              <button
                onClick={() => setShowUpload(false)}
                className="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-warm-100 text-txt-muted"
              >
                ✕
              </button>
            </div>
            <div className="p-4 space-y-4">
              <div className="border-2 border-dashed border-warm-200 rounded-lg p-6 text-center">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".txt,.md,.json,.csv,.html,.xml"
                  onChange={handleUpload}
                  disabled={uploading}
                  className="hidden"
                  id="file-upload-input"
                />
                <label htmlFor="file-upload-input" className="cursor-pointer">
                  <div className="text-3xl mb-2">📄</div>
                  <p className="text-sm text-txt-primary font-medium">
                    {uploading ? '上传中...' : '点击选择文件'}
                  </p>
                  <p className="text-xs text-txt-muted mt-1">
                    支持 txt, md, json, csv, html, xml
                  </p>
                </label>
              </div>
              <p className="text-xs text-txt-muted text-center">
                文件内容将自动导入为知识库文档
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
