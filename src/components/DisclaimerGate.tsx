import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { DISCLAIMER_PARAGRAPHS, DISCLAIMER_SETTING_KEY, DISCLAIMER_VERSION, disclaimerAccepted } from '../lib/disclaimer';

// 首次打开点同意免责声明（captain 定）：没同意过当前版本就全屏
// 拦截，必须读完滚动到底才能点「同意并继续」；同意后把版本号
// 存进本机设置，之后打开不再弹。声明更新递增版本号会重新弹。
// 不同意只能退出应用。sidecar 还没起来时保持拦截并重试读取，
// 不让未同意状态被绕过。
export default function DisclaimerGate() {
  const [state, setState] = useState<'checking' | 'show' | 'accepted'>('checking');
  const [readToEnd, setReadToEnd] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const bodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      void api.settings()
        .then((settings) => {
          if (stopped) return;
          setState(disclaimerAccepted(settings) ? 'accepted' : 'show');
        })
        .catch(() => {
          if (stopped) return;
          // sidecar 可能晚于前端起来，未确认同意前不放行，每 2 秒重试。
          timer = setTimeout(check, 2000);
        });
    };
    check();
    return () => { stopped = true; clearTimeout(timer); };
  }, []);

  // 内容短到不用滚动时直接算读完，避免按钮永远点不了。
  useEffect(() => {
    if (state !== 'show') return;
    const el = bodyRef.current;
    if (el && el.scrollHeight <= el.clientHeight + 8) setReadToEnd(true);
  }, [state]);

  if (state === 'accepted') return null;

  const onScroll = () => {
    const el = bodyRef.current;
    if (!el) return;
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 24) setReadToEnd(true);
  };

  const agree = async () => {
    if (!readToEnd || busy) return;
    setBusy(true);
    setError('');
    try {
      await api.saveSettings({ [DISCLAIMER_SETTING_KEY]: DISCLAIMER_VERSION });
      setState('accepted');
    } catch {
      setError('保存同意记录失败，请确认本地音源服务已启动后重试。');
      setBusy(false);
    }
  };

  const decline = async () => {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('quit_app');
    } catch {
      window.close();
    }
  };

  return (
    <div className="modal-backdrop disclaimer-backdrop" role="dialog" aria-modal="true" aria-label="免责声明">
      <div className="modal disclaimer-modal">
        <div className="modal-head">
          <h2>免责声明</h2>
        </div>
        <p className="hint">首次使用请完整阅读。滚动到底后点「同意并继续」，表示你已阅读、理解并同意以下全部内容；不同意请退出应用。</p>
        <div className="disclaimer-body" ref={bodyRef} onScroll={onScroll} tabIndex={0}>
          {DISCLAIMER_PARAGRAPHS.map((text) => <p key={text.slice(0, 4)}>{text}</p>)}
        </div>
        {error && <p className="disclaimer-error">{error}</p>}
        <div className="disclaimer-actions">
          <button className="btn ghost" onClick={() => void decline()} disabled={busy}>不同意，退出</button>
          <button className="btn primary" onClick={() => void agree()} disabled={!readToEnd || busy || state === 'checking'}>
            {state === 'checking' ? '正在确认…' : busy ? '正在保存…' : readToEnd ? '同意并继续' : '请先滚动读完'}
          </button>
        </div>
      </div>
    </div>
  );
}
