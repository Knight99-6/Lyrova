import { useEffect, useRef, useState } from 'react';

// 全应用统一自定义确认弹窗（captain 2026-12-24 实报原生
// confirm 显示「tauri.localhost 显示」太丑）：毛玻璃卡随主题
// 变量走（--btn-bg 等挂在 .app 上，宿主必须挂在 .app 内），
// 不再用 window.confirm/alert。调用方 await askConfirm(...)。
export interface ConfirmOptions {
  title?: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  danger?: boolean;
}

interface PendingConfirm extends ConfirmOptions {
  resolve: (ok: boolean) => void;
}

let enqueue: ((item: PendingConfirm) => void) | null = null;

export function askConfirm(options: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    if (!enqueue) {
      // 宿主未挂载（理论上不会）：宁可不执行也不弹原生框。
      resolve(false);
      return;
    }
    enqueue({ ...options, resolve });
  });
}

export function ConfirmHost() {
  const [queue, setQueue] = useState<PendingConfirm[]>([]);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const current = queue[0] ?? null;

  useEffect(() => {
    enqueue = (item) => setQueue((q) => [...q, item]);
    return () => { enqueue = null; };
  }, []);

  // 打开时默认聚焦「取消」：删除类动作回车不误删；
  // Esc 取消，点遮罩取消。
  useEffect(() => {
    if (!current) return;
    cancelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') settle(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current]);

  const settle = (ok: boolean) => {
    setQueue((q) => {
      q[0]?.resolve(ok);
      return q.slice(1);
    });
  };

  if (!current) return null;
  return (
    <div className="modal-backdrop confirm-backdrop" onClick={() => settle(false)}>
      <div
        className="glass-alert-card confirm-card"
        role="alertdialog"
        aria-modal="true"
        aria-label={current.title ?? '确认'}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="confirm-head">
          <span className={`confirm-icon${current.danger ? ' danger' : ''}`} aria-hidden="true">
            {current.danger ? (
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2m3 0-1 13a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1L6 7" />
                <path d="M10 11v6M14 11v6" />
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                <circle cx="12" cy="12" r="9" />
                <path d="M12 11v5M12 8h.01" />
              </svg>
            )}
          </span>
          <div className="confirm-copy">
            {current.title && <div className="glass-alert-title confirm-title">{current.title}</div>}
            <p className="glass-alert-body confirm-message">{current.message}</p>
          </div>
        </div>
        <div className="glass-alert-actions confirm-actions">
          <button ref={cancelRef} className="btn ghost" onClick={() => settle(false)}>
            {current.cancelText ?? '取消'}
          </button>
          <button
            className={`btn${current.danger ? ' danger' : ''}`}
            onClick={() => settle(true)}
          >
            {current.confirmText ?? '确定'}
          </button>
        </div>
      </div>
    </div>
  );
}
