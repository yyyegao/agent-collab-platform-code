import React, { useState, useEffect } from 'react';

interface ConfirmDialogProps {
  isOpen: boolean;
  title: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  isDanger?: boolean;
  rememberKey?: string; // localStorage key for "don't show again"
  onConfirm: () => void;
  onCancel: () => void;
}

// 存储"不再提示"偏好的 localStorage key 前缀
const DONT_SHOW_PREFIX = 'confirm_dont_show_';

/**
 * 自定义确认对话框
 * 支持"下次不再提示"功能（通过 localStorage 持久化）
 */
export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  isOpen,
  title,
  message,
  confirmText = '确定',
  cancelText = '取消',
  isDanger = false,
  rememberKey,
  onConfirm,
  onCancel,
}) => {
  const [dontShowAgain, setDontShowAgain] = useState(false);

  useEffect(() => {
    if (isOpen && rememberKey) {
      const stored = localStorage.getItem(DONT_SHOW_PREFIX + rememberKey);
      setDontShowAgain(stored === 'true');
    }
  }, [isOpen, rememberKey]);

  if (!isOpen) return null;

  const handleConfirm = () => {
    if (rememberKey && dontShowAgain) {
      localStorage.setItem(DONT_SHOW_PREFIX + rememberKey, 'true');
    }
    onConfirm();
  };

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-[200]">
      <div className="bg-white rounded-xl shadow-2xl w-full max-w-md mx-4 overflow-hidden">
        <div className="p-5">
          <div className="flex items-start gap-3">
            {isDanger && (
              <div className="w-10 h-10 rounded-full bg-red-100 flex items-center justify-center shrink-0">
                <svg className="w-5 h-5 text-red-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                </svg>
              </div>
            )}
            <div className="flex-1">
              <h3 className="font-semibold text-txt-primary text-lg">{title}</h3>
              <p className="text-sm text-txt-secondary mt-1">{message}</p>
            </div>
          </div>
        </div>

        {/* 不再提示复选框 */}
        {rememberKey && (
          <div className="px-5 pb-3">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={dontShowAgain}
                onChange={e => setDontShowAgain(e.target.checked)}
                className="w-4 h-4 rounded border-warm-300 text-accent-orange focus:ring-accent-orange"
              />
              <span className="text-sm text-txt-secondary">下次不再提示</span>
            </label>
          </div>
        )}

        <div className="px-5 py-4 bg-warm-50 flex gap-3 justify-end">
          <button
            onClick={onCancel}
            className="px-4 py-2 rounded-lg bg-white border border-warm-200 text-txt-secondary font-medium hover:bg-warm-100 transition-colors"
          >
            {cancelText}
          </button>
          <button
            onClick={handleConfirm}
            className={`px-4 py-2 rounded-lg font-medium transition-colors ${
              isDanger
                ? 'bg-red-500 text-white hover:bg-red-600'
                : 'bg-accent-orange text-white hover:bg-orange-600'
            }`}
          >
            {confirmText}
          </button>
        </div>
      </div>
    </div>
  );
};

/**
 * 显示确认对话框（返回 Promise）
 * 如果用户勾选了"不再提示"且已保存，则直接返回 true
 */
export const showConfirm = (options: Omit<ConfirmDialogProps, 'isOpen' | 'onConfirm' | 'onCancel'>): Promise<boolean> => {
  return new Promise(resolve => {
    // 检查是否已经勾选了"不再提示"
    if (options.rememberKey) {
      const stored = localStorage.getItem(DONT_SHOW_PREFIX + options.rememberKey);
      if (stored === 'true') {
        resolve(true);
        return;
      }
    }

    // 需要显示对话框 - 这个函数需要组件调用，暂时用 confirm() 作为降级
    // 实际使用时应该用 ConfirmDialog 组件
    const result = window.confirm(options.message);
    if (result && options.rememberKey) {
      // 用户确认但没勾"不再提示"，不保存
    }
    resolve(result);
  });
};

/**
 * 清除"不再提示"偏好
 */
export const clearDontShowAgain = (rememberKey: string) => {
  localStorage.removeItem(DONT_SHOW_PREFIX + rememberKey);
};
