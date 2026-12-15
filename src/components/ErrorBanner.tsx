import { useEffect, useState } from 'react';
import { api, fallbackReportMatches } from '../lib/api';
import type { FallbackReport } from '../lib/api';
import { usePlayer } from '../lib/player';

// 错误提示（captain 定 528）：标题+原因+解决按钮，不再一
// 整条红字。播放类错误标题「这首暂时播不了」；原因里带
// 登录/版权/权益字样给「重登录」（派事件让 App 开登录窗，
// 全屏里也走同一条路），队列还有下一首给「下一首」。
//
// 补播失败原因面板（第 6 项）：player 只存错误汇总字符串，
// 逐平台原因（无版权/权益不足/版本不符/未登录/接口无
// 响应…）由 sidecar 记录最近一次竞速报告，这里报错时
// 拉取并按歌 id+新鲜度校验后展示，不串上一首的原因。
const KIND_LABEL: Record<string, string> = {
  direct: '直取',
  search: '搜同版',
  not_logged_in: '未参与',
};

export default function ErrorBanner({ variant }: { variant: 'bar' | 'fs' }) {
  const p = usePlayer();
  const message = p.error;
  const songId = p.current?.id ?? null;
  const [report, setReport] = useState<FallbackReport | null>(null);

  useEffect(() => {
    setReport(null);
    if (!message || !/播|版权|取链|链接|音质|会员|权益|登录|失效|格式/.test(message)) return;
    let cancelled = false;
    void api.lastFallbackReport()
      .then((r) => {
        if (cancelled) return;
        if (r.found && fallbackReportMatches(r.report, songId)) setReport(r.report);
      })
      .catch(() => undefined); // 拉不到就只显汇总原因，不添乱
    return () => { cancelled = true; };
  }, [message, songId]);

  if (!message) return null;
  const isPlayback = /播|版权|取链|链接|音质|会员|权益|登录|失效|格式/.test(message);
  const title = isPlayback ? '这首暂时播不了' : '出了点问题';
  const needLogin = /登录|版权|权益|会员|VIP|酷狗|网易|QQ|汽水|酷我|波点|B站/.test(message)
    || !!report?.attempts.some((a) => a.category === 'not_logged_in');
  const hasNext = p.queue.length > 1;
  return (
    <div className={`error-banner error-banner-${variant}`} role="alert">
      <span className="error-banner-glow" aria-hidden="true" />
      <span className="error-banner-icon" aria-hidden="true">!</span>
      <span className="error-banner-copy">
        <span className="error-banner-title">{title}</span>
        <span className="error-banner-reason">{message}</span>
        {report && (
          <span
            aria-label="各平台补播失败原因"
            style={{
              display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8,
              maxHeight: 92, overflowY: 'auto',
            }}
          >
            {report.attempts.map((a, i) => (
              <span
                key={`${a.platform}-${a.kind}-${i}`}
                title={a.reason}
                style={{
                  display: 'inline-flex', alignItems: 'center', gap: 5,
                  padding: '3px 9px', borderRadius: 999, fontSize: 11.5,
                  lineHeight: 1.5, whiteSpace: 'nowrap',
                  border: '1px solid rgba(255,255,255,.18)',
                  background: 'rgba(255,255,255,.06)',
                  color: 'rgba(255,255,255,.82)',
                }}
              >
                <span style={{ fontWeight: 600, color: '#fff' }}>{a.platform_name}</span>
                <span style={{ opacity: 0.65 }}>{KIND_LABEL[a.kind] ?? a.kind}</span>
                <span>{a.category_label}</span>
              </span>
            ))}
          </span>
        )}
      </span>
      {needLogin && (
        <button
          className="error-banner-primary"
          onClick={() => window.dispatchEvent(new CustomEvent('lyrova-open-login'))}
        >
          重登录
        </button>
      )}
      {hasNext && (
        <button
          className={needLogin ? 'error-banner-ghost' : 'error-banner-primary'}
          onClick={() => { p.clearError(); void p.next(); }}
        >
          下一首
        </button>
      )}
      <button className="error-banner-close" aria-label="关闭提示" title="关闭提示" onClick={p.clearError}>×</button>
    </div>
  );
}
