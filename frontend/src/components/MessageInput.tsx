import React, { useState, useRef, useEffect } from 'react';
import { Attachment } from '../types';
import mammoth from 'mammoth';
import * as XLSX from 'xlsx';
import { useAppStore } from '../store';

export const MessageInput: React.FC = () => {
  const { 
    agents, 
    chatMode, 
    currentGroupId, 
    currentSingleSessionId, 
    sessions,
    addMessage,
    groupChats,
  } = useAppStore();
  
  const [inputValue, setInputValue] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [showMentionList, setShowMentionList] = useState(false);
  const [mentionFilter, setMentionFilter] = useState('');
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const listRef = React.useRef<HTMLDivElement>(null);
  const textareaRef = React.useRef<HTMLTextAreaElement>(null);

  // 获取当前群聊的所有 agents
  const groupAgents = chatMode === 'group' && currentGroupId 
    ? agents.filter(a => groupChats.find(g => g.id === currentGroupId)?.agents.includes(a.id))
    : [];

  // 文件上传处理
  const fileInputRef = useRef<HTMLInputElement>(null);
  
  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    files.forEach(file => {
      const ext = file.name.split('.').pop()?.toLowerCase() || '';
      const isText = ['txt', 'csv', 'md', 'json', 'xml', 'yaml', 'yml', 'js', 'ts', 'py', 'java', 'c', 'cpp', 'h', 'css', 'html', 'htm'].includes(ext);
      const isDocx = ['docx'].includes(ext);
      const isXlsx = ['xlsx', 'xls', 'csv'].includes(ext);

      const newAttachment: Attachment = {
        id: `attach-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        name: file.name,
        type: file.type,
        size: file.size,
        url: '',
      };

      if (isText) {
        // 文本文件：直接读取内容
        const reader = new FileReader();
        reader.onload = (event) => {
          newAttachment.content = event.target?.result as string;
          newAttachment.url = 'data:text/plain;base64,' + btoa(unescape(encodeURIComponent(newAttachment.content)));
          setAttachments(prev => [...prev, newAttachment]);
        };
        reader.readAsText(file);
      } else if (isDocx) {
        // docx文件：用mammoth解析
        const reader = new FileReader();
        reader.onload = async (event) => {
          try {
            const arrayBuffer = event.target?.result as ArrayBuffer;
            const result = await mammoth.extractRawText({ arrayBuffer });
            newAttachment.content = result.value;
            newAttachment.url = 'data:application/vnd.openxmlformats-officedocument.wordprocessingml.document;base64,' + btoa(unescape(encodeURIComponent(result.value)));
          } catch (err) {
            console.error('docx parse error:', err);
            newAttachment.content = `[文档内容无法解析: ${file.name}]`;
            newAttachment.url = '';
          }
          setAttachments(prev => [...prev, newAttachment]);
        };
        reader.readAsArrayBuffer(file);
      } else if (isXlsx) {
        // Excel文件：用xlsx解析
        const reader = new FileReader();
        reader.onload = (event) => {
          try {
            const data = new Uint8Array(event.target?.result as ArrayBuffer);
            const workbook = XLSX.read(data, { type: 'array' });
            let content = '';
            workbook.SheetNames.forEach(sheetName => {
              const sheet = workbook.Sheets[sheetName];
              content += '=== Sheet: ' + sheetName + ' ===\n';
              content += XLSX.utils.sheet_to_csv(sheet) + '\n';
            });
            newAttachment.content = content;
            newAttachment.url = 'data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,' + btoa(unescape(encodeURIComponent(content)));
          } catch (err) {
            console.error('xlsx parse error:', err);
            newAttachment.content = `[表格内容无法解析: ${file.name}]`;
            newAttachment.url = '';
          }
          setAttachments(prev => [...prev, newAttachment]);
        };
        reader.readAsArrayBuffer(file);
      } else {
        // 其他文件：只读base64
        const reader = new FileReader();
        reader.onload = (event) => {
          newAttachment.url = event.target?.result as string;
          setAttachments(prev => [...prev, newAttachment]);
        };
        reader.readAsDataURL(file);
      }
    });
    // 清空input，允许重复选择同一文件
    if (fileInputRef.current) fileInputRef.current.value = '';
  };
  
  const removeAttachment = (id: string) => {
    setAttachments(prev => prev.filter(a => a.id !== id));
  };

  // 获取当前会话对应的 agent
  const currentSession = sessions.find(s => s.id === (chatMode === 'group' ? currentGroupId : currentSingleSessionId));
  const targetAgentId = currentSession?.participants?.[0] || agents[0]?.id;

  // 过滤群成员
  const filteredGroupAgents = groupAgents.filter(a => 
    a.name.toLowerCase().includes(mentionFilter.toLowerCase())
  );

  const scrollToBottom = () => {
    setTimeout(() => {
      const container = listRef.current?.parentElement;
      if (container) {
        container.scrollTop = container.scrollHeight;
      }
    }, 50);
  };

  const handleSend = async () => {
    if ((!inputValue.trim() && attachments.length === 0) || isLoading) return;

    const userMessage = inputValue.trim();
    setInputValue('');
    setIsLoading(true);
    setAttachments([]); // 清空附件
    scrollToBottom();

    try {
      if (chatMode === 'group' && currentGroupId) {
        // 群聊模式
        await useAppStore.getState().sendGroupMessage(userMessage, 'user', attachments);
      } else if (targetAgentId) {
        // 单聊模式
        await useAppStore.getState().sendMessage(userMessage, targetAgentId, 'user', attachments);
      }
    } catch (error: any) {
      console.error('Failed to send message:', error);
      alert(`发送失败: ${error.message}`);
    } finally {
      setIsLoading(false);
      scrollToBottom();
    }
  };

  const handleKeyPress = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  // 监听 @ 符号显示群成员列表
  const handleInputChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const value = e.target.value;
    setInputValue(value);
    
    // 检查是否输入了 @
    const lastAtIndex = value.lastIndexOf('@');
    if (lastAtIndex !== -1) {
      const textAfterAt = value.slice(lastAtIndex + 1);
      // 如果 @ 后面没有空格或特殊字符，显示成员列表
      if (!textAfterAt.includes(' ') && !textAfterAt.includes('\n')) {
        setMentionFilter(textAfterAt);
        setShowMentionList(true);
      } else {
        setShowMentionList(false);
      }
    } else {
      setShowMentionList(false);
    }
  };

  // 选择群成员
  const handleSelectMention = (agentName: string) => {
    const lastAtIndex = inputValue.lastIndexOf('@');
    const newValue = inputValue.slice(0, lastAtIndex) + '@' + agentName + ' ';
    setInputValue(newValue);
    setShowMentionList(false);
    textareaRef.current?.focus();
  };

  // 如果是群聊模式且没有选择群聊，显示提示
  if (chatMode === 'group' && !currentGroupId) {
    return (
      <div className="bg-white border-t border-warm-200 p-4">
        <p className="text-center text-txt-muted text-sm">请先选择一个群聊</p>
      </div>
    );
  }

  // 单聊模式没有选择会话
  if (chatMode === 'single' && !currentSingleSessionId) {
    return (
      <div className="bg-white border-t border-warm-200 p-4">
        <p className="text-center text-txt-muted text-sm">请先选择一个 Agent 开始对话</p>
      </div>
    );
  }

  return (
    <div className="bg-white border-t border-warm-200 shrink-0 relative">
      {/* @ 群成员列表 */}
      {showMentionList && filteredGroupAgents.length > 0 && (
        <div className="absolute bottom-full left-3 right-3 mb-1 bg-white border border-warm-200 rounded-xl shadow-card max-h-48 overflow-y-auto z-50">
          {filteredGroupAgents.map(agent => (
            <button
              key={agent.id}
              onClick={() => handleSelectMention(agent.name)}
              className="w-full px-3 py-2 text-left hover:bg-warm-50 flex items-center gap-2 border-b border-warm-100 last:border-b-0"
            >
              <div className="w-6 h-6 rounded-lg bg-gradient-to-br from-accent-orange to-orange-600 flex items-center justify-center text-white text-xs font-semibold">
                {agent.name[0]}
              </div>
              <span className="text-sm text-txt-primary">{agent.name}</span>
            </button>
          ))}
        </div>
      )}
      
      {/* 输入区域 */}
      <div className="flex items-end gap-2 p-3">
        {/* 隐藏的文件输入 */}
        <input
          type="file"
          ref={fileInputRef}
          onChange={handleFileSelect}
          multiple
          className="hidden"
          accept="image/*,.txt,.pdf,.doc,.docx,.xls,.xlsx,.csv,.md,.json,.xml,.yaml,.yml,.html,.css,.js,.ts,.py,.sh"
        />
        {/* 上传按钮 */}
        <button
          onClick={() => fileInputRef.current?.click()}
          disabled={isLoading}
          className="w-11 h-11 rounded-xl bg-warm-100 text-txt-secondary hover:bg-warm-200 transition-all disabled:opacity-40 disabled:cursor-not-allowed shrink-0 flex items-center justify-center"
          title="上传文件"
        >
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.172 7l-6.586 6.586a2 2 0 102.828 2.828l6.414-6.586a4 4 0 00-5.656-5.656l-6.415 6.585a6 6 0 108.486 8.486L20.5 13" />
          </svg>
        </button>
        <div className="flex-1 relative">
          <textarea
            ref={textareaRef}
            value={inputValue}
            onChange={handleInputChange}
            onKeyPress={handleKeyPress}
            placeholder={isLoading ? 'AI 正在思考...' : '输入消息... (@召唤群成员)'}
            disabled={isLoading}
            className="input-warm resize-none min-h-[44px] max-h-[120px] disabled:bg-warm-50"
            rows={1}
          />
        </div>
        <button
          onClick={handleSend}
          disabled={!inputValue.trim() && attachments.length === 0 || isLoading}
          className="w-11 h-11 rounded-xl bg-accent-orange text-white flex items-center justify-center hover:bg-orange-600 transition-all disabled:opacity-40 disabled:cursor-not-allowed btn-warm shrink-0 shadow-sm"
        >
          {isLoading ? (
            <svg className="w-5 h-5 animate-spin" fill="none" viewBox="0 0 24 24">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
            </svg>
          ) : (
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8" />
            </svg>
          )}
        </button>
      </div>
      {/* 附件预览 */}
      {attachments.length > 0 && (
        <div className="px-3 pb-2 flex flex-wrap gap-2">
          {attachments.map(att => (
            <div key={att.id} className="relative group flex items-center gap-1 bg-warm-100 rounded-lg px-2 py-1 pr-8 max-w-[200px]">
              {att.type.startsWith('image/') ? (
                <img src={att.url} alt={att.name} className="w-8 h-8 object-cover rounded" />
              ) : (
                <svg className="w-5 h-5 text-txt-secondary shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                </svg>
              )}
              <span className="text-xs text-txt-secondary truncate">{att.name}</span>
              <button
                onClick={() => removeAttachment(att.id)}
                className="absolute right-1 top-1/2 -translate-y-1/2 w-5 h-5 rounded-full bg-warm-200 text-txt-muted hover:bg-warm-300 hover:text-txt-secondary flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
              >
                <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};