import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { api } from '../lib/api';

interface Props {
  open: boolean;
  onClose: () => void;
  onLoggedIn: () => void;
  loggedIn?: boolean;
  onLoggedOut?: () => void;
}

type PlatformId = 'kugou' | 'netease' | 'qq' | 'bilibili' | 'soda' | 'kuwo' | 'bodian' | 'spotify' | 'apple';

// 各平台官方注册/登录页（固定地址，主进程白名单只放行这些+字体下载）。
const PLATFORMS: { id: PlatformId; label: string; registerUrl: string }[] = [
  { id: 'kugou', label: '酷狗', registerUrl: 'https://www.kugou.com/' },
  { id: 'netease', label: '网易云', registerUrl: 'https://music.163.com/' },
  { id: 'qq', label: 'QQ音乐', registerUrl: 'https://y.qq.com/' },
  { id: 'bilibili', label: 'B站', registerUrl: 'https://www.bilibili.com/' },
  { id: 'soda', label: '汽水', registerUrl: 'https://qishui.douyin.com/' },
  { id: 'kuwo', label: '酷我', registerUrl: 'https://www.kuwo.cn/' },
  { id: 'bodian', label: '波点', registerUrl: 'https://bodian.kuwo.cn/' },
  { id: 'spotify', label: 'Spotify', registerUrl: 'https://open.spotify.com/' },
  { id: 'apple', label: 'Apple Music', registerUrl: 'https://music.apple.com/' },
];
// 能扫码的平台；酷我走内嵌官方网页登录自动抓取。汽水/波点没有
// 网页版登录（官网只是下载页），只能扫码。
const QR_PLATFORMS: PlatformId[] = ['kugou', 'netease', 'qq', 'bilibili', 'soda', 'bodian'];

export default function LoginModal({ open, onClose, onLoggedIn, loggedIn: loggedInProp, onLoggedOut }: Props) {
  const [qrImg, setQrImg] = useState('');
  const [status, setStatus] = useState('');
  // 后端扫码状态文案：汽水 scanned 分「请在手机上确认」与
  // 「已确认，等待登录结果/接口冷却」两种，前端写死一句
  // 「请在手机上确认」会让已确认的人以为没生效、去切换平台
  // 或重开弹窗，确认过的二维码就作废了（captain 实报）。
  const [qrMsg, setQrMsg] = useState('');
  const [error, setError] = useState('');
  const [mode, setMode] = useState<'qr' | 'cookie'>('qr');
  const [cookie, setCookie] = useState('');
  const [busy, setBusy] = useState(false);
  const [imported, setImported] = useState<import('../lib/types').CookieImportResult | null>(null);
  const [kuwoImported, setKuwoImported] = useState('');
  const [loggedIn, setLoggedIn] = useState(false);
  const [qrRound, setQrRound] = useState(0);
  const [official, setOfficial] = useState({ clientId: '', teamId: '', keyId: '', p8: '', devToken: '' });
  const [officialMsg, setOfficialMsg] = useState('');
  // 汽水扫码确认后常还要短信验证（MFA），只扫码不算登录成功、
  // 不打勾；extra.need_sms 到达后停轮询、显示短信验证区。
  // 汽水每张二维码能查的次数极少（knight 日志实证：4 秒轮询
  // 第 4 次就 error_code=7 限流，60 秒后重试仍限流，这张码
  // 基本作废）。自动轮询在扫码前就把次数烧完，扫了确认也
  // 查不到成功、永远不打勾。汽水改手动：先扫码确认，再点
  // 按钮才开始查，把有限次数留给确认之后。
  const [sodaArmed, setSodaArmed] = useState(false);
  const sodaArmedRef = useRef(false);
  // 汽水两次查询之间强制间隔：点早了查到「还没确认」就停查，
  // 冷却几秒才能再点，避免连点/连查把这张码的次数烧完或
  // 撞频率限流（自查 2026-12-13：点按钮后 4 秒连查同样
  // 会在确认前烧完，手动按钮只解决了一半）。
  const [sodaCooling, setSodaCooling] = useState(false);
  const sodaCoolTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const startSodaCooldown = () => {
    setSodaCooling(true);
    if (sodaCoolTimerRef.current) clearTimeout(sodaCoolTimerRef.current);
    sodaCoolTimerRef.current = setTimeout(() => setSodaCooling(false), 8000);
  };
  const clearSodaCooldown = () => {
    if (sodaCoolTimerRef.current) clearTimeout(sodaCoolTimerRef.current);
    setSodaCooling(false);
  };
  const [smsExtra, setSmsExtra] = useState<Record<string, string> | null>(null);
  const [smsCode, setSmsCode] = useState('');
  const [smsBusy, setSmsBusy] = useState(false);
  const [smsMsg, setSmsMsg] = useState('');
  // QQ 音乐两种扫码：手机 QQ（ptlogin）/ 微信（wxconnect）。
  const [qqLoginType, setQqLoginType] = useState<'qq' | 'wx'>('qq');
  // 多平台同时登录：酷狗/网易云/QQ/B站/汽水/波点扫码、酷我
  // 内嵌官方网页登录，凭据加密存本机，酷狗缺版权时自动补播。
  const keyRef = useRef('');
  // 二维码生成竞态防护：汽水生成慢时切平台/重生成，旧请求后到
  // 会覆盖新图与 key，图和轮询 key 对不上、扫了永不成功不打勾。
  const qrGenRef = useRef(0);
  const [platform, setPlatform] = useState<PlatformId>('kugou');
  const [platforms, setPlatforms] = useState<Record<string, { logged_in: boolean; supported?: boolean }>>({});
  const platformName = PLATFORMS.find((p) => p.id === platform)?.label ?? platform;
  const registerUrl = PLATFORMS.find((p) => p.id === platform)?.registerUrl ?? '';
  const isQR = QR_PLATFORMS.includes(platform);
  useEffect(() => {
    if (open) void api.platforms().then(setPlatforms).catch(() => undefined);
  }, [open, qrRound]);

  // 打开弹窗时同步外部登录状态，决定是否显示「退出登录」。
  useEffect(() => {
    if (open) setLoggedIn(!!loggedInProp);
  }, [open, loggedInProp]);

  const switchPlatform = (id: PlatformId) => {
    setPlatform(id);
    setError('');
    setQrImg('');
    setStatus('');
    setQrMsg('');
    setCookie('');
    setImported(null);
    setKuwoImported('');
    keyRef.current = '';
    setOfficialMsg(''); setSmsExtra(null); setSmsCode(''); setSmsMsg(''); sodaArmedRef.current = false; setSodaArmed(false); clearSodaCooldown(); setMode(id === 'kuwo' || id === 'spotify' || id === 'apple' || id === 'soda' ? 'cookie' : 'qr');
    if (QR_PLATFORMS.includes(id)) setQrRound((r) => r + 1);
  };

  // 退出登录：弹窗不关，切回登录页方便直接登新号
  //（酷狗换号扫码会整串覆盖，不混旧号字段）。
  const doLogout = async () => {
    setError('');
    try {
      if (platform === 'kugou') await api.logout(); else await api.platformLogout(platform);
      setLoggedIn(false);
      setImported(null);
      setKuwoImported('');
      setCookie('');
      setPlatforms((prev) => ({ ...prev, [platform]: { ...prev[platform], logged_in: false } }));
      onLoggedOut?.();
      setMode(platform === 'kuwo' || platform === 'spotify' || platform === 'apple' || platform === 'soda' ? 'cookie' : 'qr');
      if (isQR) setQrRound((r) => r + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : '退出登录失败');
    }
  };

  const newQR = async (gen: number) => {
    if (!isQR) return;
    setError('');
    setSmsExtra(null); setSmsCode(''); setSmsMsg('');
    setStatus('waiting');
    setQrMsg('');
    try {
      const sess = platform === 'kugou' ? await api.createQR() : await api.platformQR(platform, platform === 'qq' ? qqLoginType : undefined);
      if (gen !== qrGenRef.current) return; // 已切走/重生成，旧图旧 key 丢弃
      keyRef.current = sess.key;
      // QQ 扫码接口直接回二维码图片（image_url），url 为空；
      // 只拿 url 生成会报 No input text。优先用图片，没有再用 url 生成。
      // 远程图由 sidecar 内联成 data URI（CSP 拦远程图会坏图）。
      const imageUrl = 'image_url' in sess ? sess.image_url : undefined;
      if (!imageUrl && !sess.url) throw new Error('生成二维码失败：接口没返回二维码，请重试');
      const img = imageUrl || await QRCode.toDataURL(sess.url, { width: 220, margin: 1 });
      if (gen !== qrGenRef.current) return;
      setQrImg(img);
    } catch (e) {
      if (gen !== qrGenRef.current) return;
      setError(e instanceof Error ? e.message : '生成二维码失败');
    }
  };

  useEffect(() => {
    if (!open || mode !== 'qr' || !isQR) return;
    const gen = ++qrGenRef.current;
    keyRef.current = '';
    sodaArmedRef.current = false;
    setSodaArmed(false);
    clearSodaCooldown();
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let pollErrors = 0;
    // 汽水已确认后自动补查次数上限：下发 session 通常下一查
    // 就到，补查 3 次还没到就停查等用户再点，不无限连查。
    let sodaConfirmedPolls = 0;
    // 串行轮询：上一次查完才排下一次，间隔 2.5 秒。旧版定时
    // 2 秒定时请求可重叠，汽水接口节流下限也是 2 秒，
    // 撞限流会冷却 60 秒，扫了迟迟不打勾（captain 实报）。
    const poll = async () => {
      if (stopped || gen !== qrGenRef.current) return;
      // 汽水没点「我已扫码确认」前绝不查后端：每查一次烧掉
      // 这张码极少的查询次数，扫码前烧完就永远不打勾。
      // 本地空转等按钮，不发请求。
      if (platform === 'soda' && !sodaArmedRef.current) {
        timer = setTimeout(poll, 500);
        return;
      }
      if (keyRef.current) {
        try {
          const res = platform === 'kugou' ? await api.checkQR(keyRef.current) : await api.platformQRCheck(platform, keyRef.current);
          if (stopped || gen !== qrGenRef.current) return;
          pollErrors = 0;
          setStatus(res.status);
          const extra = (res as { extra?: Record<string, string> }).extra;
          setQrMsg(res.message || '');
          if (res.status === 'success' && res.logged_in) {
            setPlatforms((prev) => ({ ...prev, [platform]: { logged_in: true, supported: true } }));
            void api.platforms().then(setPlatforms).catch(() => undefined);
            onLoggedIn();
            onClose();
            return;
          }
          if (res.status === 'success' && !res.logged_in) {
            // 平台说成功但凭据没存上：如实报错让重扫，不能静默
            // 卡着没打勾（captain 实报汽水扫了不打勾）。
            setStatus('failed');
            setError(res.message || '平台说登录成功但凭据没存上，请重新生成二维码再扫');
            return;
          }
          if ((res as { extra?: Record<string, string> }).extra?.need_sms === 'true') {
            // 汽水短信验证：停轮询等用户填验证码/发上行短信，
            // 不停会一直卡「已扫码」且可能触发接口限流。
            // 必须排在限流判定前面：限流时库回的缓存结果也带
            // need_sms，先判限流会把能走短信流程的码误判作废。
            setSmsExtra((res as { extra?: Record<string, string> }).extra ?? null);
            setSmsMsg('汽水还要短信验证，验证完才算登录成功');
            return;
          }
          if (platform === 'soda' && extra?.rate_limited === 'true') {
            // knight 日志实证限流后等 60 秒重试仍限流，这张码
            // 已作废，继续等没用；停轮询让重新生成新码，
            // 新码扫码确认后再点按钮查。
            setStatus('failed');
            setError('汽水接口限流，这张二维码已作废。请重新生成，扫码并在手机上确认后，再点「我已扫码确认」');
            return;
          }
          if (res.status === 'expired' || res.status === 'failed') {
            if (res.message) setError(res.message);
            return;
          }
          if (platform === 'soda') {
            // 汽水单次查询：查到还没确认（waiting/scanned）就
            // 停查，绝不 4 秒连查——确认慢几秒就把次数烧完
            // 限流作废。已确认等下发的才自动补查，间隔 8 秒、
            // 最多 3 次，还没到停查等用户再点。
            if (extra?.confirmed === 'true' && sodaConfirmedPolls < 3) {
              sodaConfirmedPolls += 1;
              timer = setTimeout(poll, 8000);
              return;
            }
            sodaArmedRef.current = false;
            setSodaArmed(false);
            startSodaCooldown();
            setQrMsg(extra?.confirmed === 'true'
              ? '已确认，汽水还没下发登录凭据，稍等几秒再点「完成登录」'
              : '还没看到确认：先在手机上点确认，稍等几秒再点「完成登录」，不要连点');
            timer = setTimeout(poll, 500);
            return;
          }
        } catch {
          if (platform === 'soda') {
            // 查询请求可能已到汽水、只是响应丢了，自动重试
            // 会再烧一次；停查等用户稍后再点。
            sodaArmedRef.current = false;
            setSodaArmed(false);
            startSodaCooldown();
            setQrMsg('查询失败，稍等几秒再点「完成登录」');
            timer = setTimeout(poll, 500);
            return;
          }
          pollErrors += 1;
          if (pollErrors >= 5) setError('查询扫码状态多次失败，检查网络后重新生成二维码');
        }
      }
      if (!stopped && gen === qrGenRef.current) timer = setTimeout(poll, 2500);
    };
    void newQR(gen).then(() => {
      if (!stopped && gen === qrGenRef.current) timer = setTimeout(poll, 800);
    });
    return () => { stopped = true; if (timer) clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, mode, qrRound, platform, qqLoginType]);

  if (!open) return null;

  // 汽水短信验证续流程：验证参数留在 sidecar pending 状态里，
  // 前端只拼 key 动作段（send_code/validate/up_sms），不经手凭据。
  const sodaSMS = async (action: 'send_code' | 'validate' | 'up_sms') => {
    const token = keyRef.current;
    if (!token || smsBusy) return;
    if (action === 'validate' && !smsCode.trim()) { setError('请输入短信验证码'); return; }
    setSmsBusy(true);
    setError('');
    try {
      const key = action === 'validate' ? `${token}|validate|||${smsCode.trim()}`
        : action === 'up_sms' ? `${token}|up_sms||` : `${token}|send_code||`;
      const res = await api.platformQRCheck('soda', key);
      if (res.extra) setSmsExtra((prev) => ({ ...prev, ...res.extra }));
      if (res.status === 'success' && res.logged_in) {
        setPlatforms((prev) => ({ ...prev, soda: { logged_in: true, supported: true } }));
        onLoggedIn();
        onClose();
        return;
      }
      if (res.extra?.rate_limited === 'true') {
        // 短信验证后的最终查询撞限流：验证参数还在 sidecar，
        // 不要重新扫码，等冷却后点一次确认/验证即可。
        setSmsMsg('汽水接口限流冷却中，等约 1 分钟再点一次，不要重新扫码');
        return;
      }
      if (res.status === 'success' && !res.logged_in) {
        setError(res.message || '平台说登录成功但凭据没存上，请重新生成二维码再扫');
        return;
      }
      if (res.status === 'failed') {
        setError(res.message || '短信验证失败，请重试');
      } else {
        setSmsMsg(res.message || '继续完成短信验证');
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : '短信验证失败，请重试');
    } finally {
      setSmsBusy(false);
    }
  };

  // 内嵌网页登录：应用内开官方站登录，登录后自动抓 Cookie 直送
  // 本机 sidecar 加密存，凭据不经前端。酷狗/酷我共用，
  // 结果经 platform-web-login 事件回报（payload 带平台名）。
  const openWebLogin = async () => {
    setError('');
    const target = platform;
    try {
      const [{ invoke }, { listen }] = await Promise.all([
        import('@tauri-apps/api/core'),
        import('@tauri-apps/api/event'),
      ]);
      const off = await listen<string>('platform-web-login', (event) => {
        const [id, result] = event.payload.split(':', 2);
        if (id !== target) return;
        off();
        if (result === 'ok') {
          setPlatforms((prev) => ({ ...prev, [target]: { logged_in: true, supported: true } }));
          void api.platforms().then(setPlatforms).catch(() => undefined);
          if (target === 'kugou') { onLoggedIn(); onClose(); }
          else { setKuwoImported('网页登录成功，凭据已加密存本机'); onLoggedIn(); }
        } else {
          setError(event.payload.slice(id.length + 1));
        }
      });
      await invoke('open_platform_web_login', { platform: target });
    } catch (e) {
      setError(e instanceof Error ? e.message : '打开网页登录失败，请用扫码或手动导入');
    }
  };

  // 没账号去官方注册/登录页：系统浏览器打开，主进程只放行固定地址。
  const openRegister = async () => {
    setError('');
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('open_font_download', { url: registerUrl });
    } catch {
      if (!window.open(registerUrl, '_blank', 'noopener')) {
        setError('打开浏览器失败，请手动打开：' + registerUrl);
      }
    }
  };

  const submitCookie = async () => {
    setBusy(true);
    setError('');
    setImported(null);
    setKuwoImported('');
    try {
      if (platform === 'kuwo') {
        const res = await api.platformCookie('kuwo', cookie.trim());
        setKuwoImported(res.message);
        setPlatforms((prev) => ({ ...prev, kuwo: { logged_in: true, supported: true } }));
      } else {
        const res = await api.importCookie(cookie.trim());
        setImported(res);
      }
      setCookie('');
    } catch (e) {
      setError(e instanceof Error ? e.message : '导入失败');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal login131" onClick={(e) => e.stopPropagation()}>
        <div className="login131-side">
          <div className="login131-logo">♪ Lyrova</div>
          <h2>登录{platformName}</h2>
          <p>歌单、收藏、推荐<br />登录后自动同步</p>
          <p className="hint small">酷狗缺版权时，自动去已登录的其他平台补播</p>
          <span className="login131-badge">凭据只存本机</span>
        </div>
        <div className="login131-main">
          <button className="icon-btn login131-close" onClick={onClose}>✕</button>
          <h3>选择登录方式</h3>
          <div className="login131-pills platforms">
            {PLATFORMS.map(({ id, label }) => (
              <button key={id} className={platform === id ? 'active' : ''}
                onClick={() => switchPlatform(id)}>
                {label}{platforms[id]?.logged_in ? ' ✓' : ''}
              </button>
            ))}
          </div>
          {/* 波点没有网页版登录（官网只是下载页），不给假页签。
              汽水改抖音扫码（captain 定）：汽水自有扫码查询首次
              就限流，默认内嵌抖音官网用抖音 App 扫；汽水 App
              扫码留备用。 */}
          {platform === 'soda' ? (
            <div className="login131-pills">
              <button className={mode === 'cookie' ? 'active' : ''} onClick={() => setMode('cookie')}>抖音扫码</button>
              <button className={mode === 'qr' ? 'active' : ''} onClick={() => { setMode('qr'); setQrRound((r) => r + 1); }}>汽水 App 扫码（备用）</button>
            </div>
          ) : platform !== 'kuwo' && platform !== 'spotify' && platform !== 'apple' && platform !== 'bodian' && (
            <div className="login131-pills">
              <button className={mode === 'qr' ? 'active' : ''} onClick={() => setMode('qr')}>扫码登录</button>
              <button className={mode === 'cookie' ? 'active' : ''} onClick={() => setMode('cookie')}>网页登录</button>
            </div>
          )}
          {(platform === 'kugou' ? loggedIn : platforms[platform]?.logged_in) && (
            <button className="btn ghost sm" onClick={() => void doLogout()}>退出{platformName}登录</button>
          )}
          {platform === 'spotify' ? (
            <div className="cookie-box">
              <p className="hint small">官方接入，用你自己的开发者应用：去 developer.spotify.com/dashboard 建应用，Redirect URI 填 http://127.0.0.1:8765/callback，把 Client ID 粘下面。播放控制需 Premium 且先打开 Spotify 设备；不参与补播。注意：Spotify 接入未实测，不一定成功；失败不影响其他平台登录与播放。</p>
              <input value={official.clientId} onChange={(e) => setOfficial({ ...official, clientId: e.target.value })}
                placeholder="你的 Spotify Client ID" />
              <button className="btn" disabled={busy || !official.clientId.trim()} onClick={async () => {
                setBusy(true); setError('');
                try {
                  const res = await api.spotifyStart(official.clientId.trim());
                  setOfficialMsg(res.message);
                  const { invoke } = await import('@tauri-apps/api/core');
                  await invoke('open_font_download', { url: res.auth_url });
                } catch (e) { setError(e instanceof Error ? e.message : '启动 Spotify 授权失败'); }
                finally { setBusy(false); }
              }}>{busy ? '启动中…' : '用 Spotify 官方授权登录'}</button>
              {officialMsg && <p className="hint">{officialMsg}，授权完点任意平台再切回看 ✓。</p>}
            </div>
          ) : platform === 'apple' ? (
            <div className="cookie-box">
              <p className="hint small">官方接入，用你自己的 Apple Developer：填 Team ID、Key ID、.p8 私钥（或现成 Developer Token），保存后点授权登录你的 Apple Music。需 Apple Music 订阅；不参与补播。注意：Apple Music 接入未实测，不一定成功；失败不影响其他平台登录与播放。</p>
              <input value={official.teamId} onChange={(e) => setOfficial({ ...official, teamId: e.target.value })} placeholder="Team ID" />
              <input value={official.keyId} onChange={(e) => setOfficial({ ...official, keyId: e.target.value })} placeholder="Key ID" />
              <textarea value={official.p8} onChange={(e) => setOfficial({ ...official, p8: e.target.value })}
                placeholder=".p8 私钥全文（-----BEGIN PRIVATE KEY-----）" rows={3} />
              <input value={official.devToken} onChange={(e) => setOfficial({ ...official, devToken: e.target.value })}
                placeholder="或直接填 Developer Token（可空）" />
              <button className="btn" disabled={busy} onClick={async () => {
                setBusy(true); setError('');
                try {
                  const res = await api.appleConfig({ team_id: official.teamId.trim(), key_id: official.keyId.trim(), private_key_p8: official.p8.trim(), developer_token: official.devToken.trim() });
                  setOfficialMsg(res.message);
                  const { developer_token } = await api.appleDeveloperToken();
                  const w = window as any;
                  if (!w.MusicKit) {
                    await new Promise<void>((resolve, reject) => {
                      const s = document.createElement('script');
                      s.src = 'https://js-cdn.music.apple.com/musickit/v3/musickit.js';
                      s.onload = () => resolve(); s.onerror = () => reject(new Error('MusicKit 加载失败，检查网络'));
                      document.head.appendChild(s);
                    });
                  }
                  await w.MusicKit.configure({ developerToken: developer_token, app: { name: 'Lyrova', build: '1' } });
                  const userToken = await w.MusicKit.getInstance().authorize();
                  const saved = await api.appleUserToken(userToken);
                  setOfficialMsg(saved.message);
                  setPlatforms((prev) => ({ ...prev, apple: { logged_in: true, supported: true } }));
                } catch (e) { setError(e instanceof Error ? e.message : 'Apple 授权失败'); }
                finally { setBusy(false); }
              }}>{busy ? '授权中…' : '保存配置并授权 Apple Music'}</button>
              {officialMsg && <p className="hint">{officialMsg}</p>}
            </div>
          ) : platform === 'kuwo' ? (
            <div className="cookie-box">
              <button className="btn" onClick={() => void openWebLogin()}>网页登录（自动抓取）</button>
              <p className="hint small">在应用内打开酷我官网登录（手机号或 QQ/微信/微博第三方登录都行，第三方会弹出授权窗），登录后自动保存，不用手动复制。自动抓取失败再手动导入：</p>
              <ol className="hint steps">
                <li>浏览器打开 www.kuwo.cn 登录（没账号先点下面去官方注册）；</li>
                <li>F12 → 网络 → 刷新 → 点任意请求 → 请求标头里复制 Cookie 整串；</li>
                <li>粘贴到下面（需要 kw_token 或 uid 类字段）。</li>
              </ol>
              <p className="hint small">Cookie 只加密存在本机，不上传，别发到聊天里。网页 Cookie 会过期，过期重新导一次。</p>
              <textarea value={cookie} onChange={(e) => setCookie(e.target.value)}
                placeholder="粘贴 Cookie，例如：kw_token=...; uid=..." rows={4} />
              <button className="btn" disabled={busy || !cookie.trim()} onClick={submitCookie}>
                {busy ? '导入中…' : '导入并登录'}
              </button>
              {kuwoImported && (
                <div>
                  <p className="hint">{kuwoImported}</p>
                  <button className="btn" onClick={() => { onLoggedIn(); onClose(); }}>完成</button>
                </div>
              )}
            </div>
          ) : mode === 'qr' ? (
            <div className="qr-box">
              {platform === 'qq' && (
                <div className="login131-pills">
                  <button className={qqLoginType === 'qq' ? 'active' : ''}
                    onClick={() => { setQqLoginType('qq'); setQrRound((r) => r + 1); }}>手机 QQ 扫码</button>
                  <button className={qqLoginType === 'wx' ? 'active' : ''}
                    onClick={() => { setQqLoginType('wx'); setQrRound((r) => r + 1); }}>微信扫码</button>
                </div>
              )}
              {qrImg ? <img src={qrImg} alt={`${platformName}登录二维码`} /> : <p>{platform === 'soda' ? '正在生成二维码…汽水接口有时慢，稍等几秒' : '正在生成二维码…'}</p>}
              <p className="hint">
                {/* QQ 这张是 QQ 互联（ptlogin）二维码，只能用手机 QQ 扫；
                    用 QQ音乐/微信/相机扫会跳下载页，captain 实报过。 */}
                {status === 'scanned' ? (qrMsg || (platform === 'qq' && qqLoginType === 'wx' ? '已扫码，请在微信中确认' : platform === 'qq' ? '已扫码，请在手机 QQ 上确认' : '已扫码，请在手机上确认')) :
                 status === 'expired' ? '二维码已过期，请重新生成' :
                 status === 'failed' ? '扫码失败，请重新生成' :
                 platform === 'qq' && qqLoginType === 'wx' ? '用微信扫一扫登录 QQ音乐 · 等待扫码' :
                 platform === 'qq' ? '用手机 QQ 扫一扫登录（不要用 QQ音乐/微信扫，会跳下载）· 等待扫码' :
                 `${platformName} App 扫一扫 · 等待扫码`}
              </p>
              {platform === 'soda' && !smsExtra && (
                <>
                  <p className="hint small">备用方式：汽水 App 扫码查询很容易被限流，优先用上面「抖音扫码」。二维码约 5 分钟过期。先用汽水 App 扫码并在手机上确认，再点下面按钮完成登录，不要提前点、不要连点；确认后可能还要短信验证，验证完才打勾。</p>
                  <button className="btn" disabled={!qrImg || sodaArmed || sodaCooling || status === 'failed' || status === 'expired'}
                    onClick={() => { sodaArmedRef.current = true; setSodaArmed(true); }}>
                    {sodaArmed ? '正在确认登录…' : sodaCooling ? '稍等几秒再点…' : '我已扫码确认，完成登录'}
                  </button>
                </>
              )}
              {platform === 'soda' && smsExtra && (
                <div className="cookie-box">
                  <p className="hint">{smsMsg || '汽水还要短信验证，验证完才算登录成功'}</p>
                  {(smsExtra.need_user_sms === 'true' || smsExtra.sms_mode === 'up') ? (
                    <>
                      <p className="hint small">用绑定汽水的手机发送短信「{smsExtra.up_sms_content || '验证码'}」到 {smsExtra.up_sms_mobile || '汽水指定号码'}，发送后点下面确认。</p>
                      <button className="btn" disabled={smsBusy} onClick={() => void sodaSMS('up_sms')}>
                        {smsBusy ? '确认中…' : '我已发送短信，确认登录'}
                      </button>
                    </>
                  ) : (
                    <>
                      {smsExtra.mobile && <p className="hint small">验证码将发送至 {smsExtra.mobile}</p>}
                      <button className="btn ghost" disabled={smsBusy} onClick={() => void sodaSMS('send_code')}>
                        {smsBusy ? '处理中…' : smsExtra.need_sms_code === 'true' ? '重新发送验证码' : '发送验证码'}
                      </button>
                      <input value={smsCode} onChange={(e) => setSmsCode(e.target.value)}
                        placeholder="输入短信验证码" inputMode="numeric" />
                      <button className="btn" disabled={smsBusy || !smsCode.trim()} onClick={() => void sodaSMS('validate')}>
                        {smsBusy ? '验证中…' : '验证并登录'}
                      </button>
                      {smsExtra.can_up_sms === 'true' && smsExtra.up_sms_mobile && (
                        <button className="btn ghost sm" disabled={smsBusy} onClick={() => void sodaSMS('up_sms')}>
                          改用上行短信：发「{smsExtra.up_sms_content}」到 {smsExtra.up_sms_mobile} 后点这里
                        </button>
                      )}
                    </>
                  )}
                </div>
              )}
              {(status === 'expired' || status === 'failed') && !smsExtra && (
                <button className="btn" onClick={() => setQrRound((r) => r + 1)}>重新生成</button>
              )}
              {platform === 'kugou' && (
                <button className="btn ghost login131-web" onClick={() => void openWebLogin()}>改用网页登录（自动合并）</button>
              )}
            </div>
          ) : platform !== 'kugou' ? (
            // 网易云/QQ/B站网页登录真入口：内嵌官方站登录自动
            // 抓 Cookie。汽水是抖音扫码：内嵌抖音官网，用抖音
            // App 扫码登录，session 存汽水凭据（同一账号体系）。
            <div className="cookie-box">
              <button className="btn" onClick={() => void openWebLogin()}>{platform === 'soda' ? '抖音扫码登录' : '网页登录（自动抓取）'}</button>
              <p className="hint small">{platform === 'soda'
                ? '在应用内打开抖音官网，点登录后用抖音 App 扫码确认，登录后自动保存为汽水登录，不用手动复制。汽水和抖音是同一账号，歌单/补播都用这个登录。'
                : platform === 'qq'
                ? '在应用内打开 QQ音乐官网登录（QQ 或微信入口都行），登录后自动保存，不用手动复制。微信扫码也可以直接切到扫码页的「微信扫码」。'
                : `在应用内打开${platformName}官网登录，登录后自动保存，不用手动复制。`}</p>
              {kuwoImported && (
                <div>
                  <p className="hint">{kuwoImported}</p>
                  <button className="btn" onClick={() => { onLoggedIn(); onClose(); }}>完成</button>
                </div>
              )}
            </div>
          ) : (
            <div className="cookie-box">
              <button className="btn" onClick={() => void openWebLogin()}>网页登录（自动合并）</button>
              <p className="hint small">在应用内打开酷狗官网登录，登录后自动合并，不用手动复制 Cookie。也可以手动导入：</p>
              <ol className="hint steps">
                <li>浏览器打开 www.kugou.com 登录；</li>
                <li>F12 → 网络 → 刷新 → 点任意请求 → 请求标头里复制 Cookie 整串；</li>
                <li>粘贴到下面（需要 t、KugooID 字段）。</li>
              </ol>
              <p className="hint small">Cookie 只 AES 加密存在本机，不上传，别发到聊天里。网页 Cookie 会过期，过期重新导一次。</p>
              <textarea value={cookie} onChange={(e) => setCookie(e.target.value)}
                placeholder="粘贴 Cookie，例如：t=...; KugooID=...; mid=..." rows={4} />
              <button className="btn" disabled={busy || !cookie.trim()} onClick={submitCookie}>
                {busy ? '导入中…' : '导入并登录'}
              </button>
              {imported && (
                <div>
                  <p className="hint">{imported.message}</p>
                  <button className="btn" onClick={() => { onLoggedIn(); onClose(); }}>完成</button>
                </div>
              )}
            </div>
          )}
          <div>
            <button className="btn ghost sm" onClick={() => void openRegister()}>
              {platform === 'bodian' ? '去波点官网下载 App' : platform === 'soda' ? '去汽水官网下载 App' : `没账号？去${platformName}官方注册`}
            </button>
          </div>
          {error && <p className="error">{error}</p>}
        </div>
      </div>
    </div>
  );
}
