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

type PlatformId = 'kugou' | 'kugou-lite' | 'netease' | 'qq' | 'bilibili' | 'soda' | 'kuwo' | 'bodian' | 'youtube' | 'spotify' | 'apple';

// 各平台官方注册/登录页（固定地址，主进程白名单只放行这些+字体下载）。
// 左竖列平台（captain 批准预览）：图标字+品牌色圆底+名称+
// 登录状态/账号。品牌色只用在小图标上，选中高亮/按钮/背景
// 全走主题变量，随主题变换，不写死粉黑。
const PLATFORMS: { id: PlatformId; label: string; registerUrl: string; icon: string; color: string }[] = [
  { id: 'kugou', label: '酷狗', registerUrl: 'https://www.kugou.com/', icon: '酷', color: '#2e9bff' },
  { id: 'kugou-lite', label: '酷狗概念版', registerUrl: 'https://www.kugou.com/', icon: '概', color: '#2e9bff' },
  { id: 'netease', label: '网易云', registerUrl: 'https://music.163.com/', icon: '云', color: '#e33e3e' },
  { id: 'qq', label: 'QQ音乐', registerUrl: 'https://y.qq.com/', icon: 'Q', color: '#2fbf71' },
  { id: 'bilibili', label: 'B站', registerUrl: 'https://www.bilibili.com/', icon: 'B', color: '#00a1d6' },
  { id: 'soda', label: '汽水', registerUrl: 'https://qishui.douyin.com/', icon: '汽', color: '#f28c28' },
  { id: 'kuwo', label: '酷我', registerUrl: 'https://www.kuwo.cn/', icon: '我', color: '#e8b400' },
  { id: 'bodian', label: '波点', registerUrl: 'https://bodian.kuwo.cn/', icon: '波', color: '#12b5a5' },
  { id: 'youtube', label: 'YT Music', registerUrl: 'https://music.youtube.com/', icon: '▶', color: '#e62117' },
  { id: 'spotify', label: 'Spotify', registerUrl: 'https://open.spotify.com/', icon: 'S', color: '#1db954' },
  { id: 'apple', label: 'Apple Music', registerUrl: 'https://music.apple.com/', icon: '', color: '#c9c9cf' },
];
// 能扫码的平台；酷我走内嵌官方网页登录自动抓取。汽水/波点没有
// 网页版登录（官网只是下载页），只能扫码。
const QR_PLATFORMS: PlatformId[] = ['kugou', 'kugou-lite', 'netease', 'qq', 'bilibili', 'soda', 'bodian'];

// 账号头像：走 sidecar 封面代理加载（直连各平台图床易被
// WebView 拦成破图，YT Music yt3.ggpht.com 实报）；代理图
// 加载失败先直连原图再兜底（QQ 头像 music-file*.y.qq.com
// 曾被代理白名单 403 拦成首字，captain 2026-12-22 实报）；
// 都失败或无头像时显示昵称首字占位，不留大空框破图。
function AccountAvatar({ src, name, icon, color, className }: {
  src: string; name: string; icon: string; color: string; className: string;
}) {
  const [url, setUrl] = useState('');
  const [direct, setDirect] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    setFailed(false); setDirect(false); setUrl('');
    if (!src) return;
    const abs = src.startsWith('//') ? `https:${src}` : src;
    api.coverUrl(abs).then((u) => { if (alive) setUrl(u); }).catch(() => { if (alive) { setDirect(true); setUrl(abs); } });
    return () => { alive = false; };
  }, [src]);
  if (!src || failed || !url) {
    const initial = (name || '').trim().charAt(0).toUpperCase();
    return <span className={`${className} login2-avatar-fallback`} style={{ background: color }}>{initial || icon || '♪'}</span>;
  }
  return <img className={className} src={url} alt="" onError={() => {
    if (!direct) {
      setDirect(true);
      setUrl(src.startsWith('//') ? `https:${src}` : src);
    } else {
      setFailed(true);
    }
  }} />;
}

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
  // 已登录平台右边先显示账号区（头像/昵称/ID/退出），点
  // 「重新登录」才切回登录表单，防误扫覆盖当前账号。
  const [relogin, setRelogin] = useState(false);
  const [kugouAccount, setKugouAccount] = useState<{ vip?: boolean }>({});
  const [kugouLiteAccount, setKugouLiteAccount] = useState<{ vip?: boolean; logged_in?: boolean }>({});
  // YT Music 设备码：自备客户端 ID/密钥，右边二维码开验证页
  // +短码，轮询 check 拿 token（sidecar 加密存）。
  const [yt, setYt] = useState({ clientId: '', clientSecret: '' });
  const [ytSession, setYtSession] = useState<{ key: string; userCode: string; qrImg: string; interval: number; kind?: 'device' | 'browser' } | null>(null);
  const [ytMode, setYtMode] = useState<'browser' | 'device'>('browser');
  // Spotify/Apple 两种登录并存（captain 定）：免密钥/网页登录
  // 为主，自备密钥官方路保留不删。
  const [spotifyMode, setSpotifyMode] = useState<'web' | 'official'>('web');
  const [appleMode, setAppleMode] = useState<'web' | 'official'>('web');
  const [ytMsg, setYtMsg] = useState('');
  const [ytPlaylists, setYtPlaylists] = useState<{ id: string; name: string; count: number }[] | null>(null);
  // 外链打不开时给可复制链接，不只报错（captain 真机实报
  // YT Music 注册链接打开失败）。
  const [copyLink, setCopyLink] = useState('');
  const [copied, setCopied] = useState(false);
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
  // 酷狗与酷狗概念版分开（captain 定）：左列两个独立项，
  // 各自扫码、各自凭据、各自退出，互不覆盖。
  // 多平台同时登录：酷狗/网易云/QQ/B站/汽水/波点扫码、酷我
  // 内嵌官方网页登录，凭据加密存本机，酷狗缺版权时自动补播。
  const keyRef = useRef('');
  // 二维码生成竞态防护：汽水生成慢时切平台/重生成，旧请求后到
  // 会覆盖新图与 key，图和轮询 key 对不上、扫了永不成功不打勾。
  const qrGenRef = useRef(0);
  const [platform, setPlatform] = useState<PlatformId>('kugou');
  const [platforms, setPlatforms] = useState<Record<string, { logged_in: boolean; supported?: boolean; name?: string; avatar?: string }>>({});
  const platformName = PLATFORMS.find((p) => p.id === platform)?.label ?? platform;
  const registerUrl = PLATFORMS.find((p) => p.id === platform)?.registerUrl ?? '';
  const isQR = QR_PLATFORMS.includes(platform);
  useEffect(() => {
    if (open) {
      void api.platforms().then(setPlatforms).catch(() => undefined);
      // 账号头像/昵称后台异步刷新，延时重拉一次拿新资料。
      const t = setTimeout(() => { void api.platforms().then(setPlatforms).catch(() => undefined); }, 2500);
      // 登录页打开期间每 5 秒轮询资料原地更新（captain 定：
      // 头像昵称自己更新，不用关掉登录页重开、不用重新登录）。
      // 后端资料 1 分钟过期自动刷、同平台节流防连环打接口，
      // 这里只读状态不打平台接口。
      const poll = setInterval(() => {
        void api.platforms().then(setPlatforms).catch(() => undefined);
      }, 5000);
      void api.authStatus().then((st) => {
        setKugouAccount({ vip: st.vip });
        setKugouLiteAccount({ vip: st.lite?.vip, logged_in: st.lite?.logged_in });
      }).catch(() => undefined);
      return () => { clearTimeout(t); clearInterval(poll); };
    }
  }, [open, qrRound]);

  // Apple 网页登录资料重同步：资料只在登录瞬间从伴侣窗读一次，
  // 那时社交资料没就绪就会存空、之后永不更新（captain 真机
  // 实报已登录没昵称头像）。登录页打开期间已登录就定期经伴侣
  // 窗重读资料同步回 sidecar，缺资料 15 秒重试、齐全 60 秒
  // 跟一次平台改名改头像，不用重新登录。
  const platformsRef = useRef(platforms);
  platformsRef.current = platforms;
  const appleSyncBusyRef = useRef(false);
  const appleSyncAtRef = useRef(0);
  useEffect(() => {
    if (!open) return;
    const syncApple = async () => {
      const cur = platformsRef.current.apple;
      if (!cur?.logged_in || appleSyncBusyRef.current) return;
      const complete = !!(cur.name && cur.avatar);
      const waitMs = complete ? 60000 : 15000;
      if (Date.now() - appleSyncAtRef.current < waitMs) return;
      appleSyncBusyRef.current = true;
      appleSyncAtRef.current = Date.now();
      try {
        const { appleProfile } = await import('../lib/appleCompanion');
        const prof = await appleProfile();
        if ((prof.name || prof.avatar) &&
            (prof.name !== cur.name || prof.avatar !== cur.avatar)) {
          await api.appleWebSession(prof.name, prof.avatar, prof.storefront || '', prof.diag || '');
          void api.platforms().then(setPlatforms).catch(() => undefined);
        } else if (!prof.name && !prof.avatar) {
          // 空资料也回报诊断到 sidecar 日志（不含凭据），
          // 分清未就绪、接口拒绝还是账号没建社交资料。
          await api.appleWebSession('', '', prof.storefront || '', prof.diag || 'empty').catch(() => undefined);
        }
      } catch (e) {
        await api.appleWebSession('', '', '',
          'eval err:' + (e instanceof Error ? e.message : String(e))).catch(() => undefined);
      }
      finally { appleSyncBusyRef.current = false; }
    };
    const first = setTimeout(() => { void syncApple(); }, 1500);
    const timer = setInterval(() => { void syncApple(); }, 15000);
    return () => { clearTimeout(first); clearInterval(timer); };
  }, [open]);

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
    setOfficialMsg(''); setRelogin(false); setYtSession(null); setYtMsg(''); setYtPlaylists(null); setSmsExtra(null); setSmsCode(''); setSmsMsg(''); sodaArmedRef.current = false; setSodaArmed(false); clearSodaCooldown(); setMode(id === 'kuwo' || id === 'spotify' || id === 'apple' || id === 'youtube' || id === 'soda' ? 'cookie' : 'qr');
    if (QR_PLATFORMS.includes(id)) setQrRound((r) => r + 1);
  };

  // 退出登录：弹窗不关，切回登录页方便直接登新号
  //（酷狗换号扫码会整串覆盖，不混旧号字段）。
  const doLogout = async () => {
    setError('');
    try {
      if (platform === 'kugou') await api.logout('app');
      else if (platform === 'kugou-lite') { await api.logout('lite'); setKugouLiteAccount({}); }
      else await api.platformLogout(platform);
      setLoggedIn(false);
      setImported(null);
      setKuwoImported('');
      setCookie('');
      setPlatforms((prev) => ({ ...prev, [platform]: { logged_in: false, supported: true } }));
      onLoggedOut?.();
      setMode(platform === 'kuwo' || platform === 'spotify' || platform === 'apple' || platform === 'youtube' || platform === 'soda' ? 'cookie' : 'qr');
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
      const sess = platform === 'kugou' || platform === 'kugou-lite'
        ? await api.createQR(platform === 'kugou-lite' ? 'lite' : 'app')
        : await api.platformQR(platform, platform === 'qq' ? qqLoginType : undefined);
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
          const res = platform === 'kugou' || platform === 'kugou-lite' ? await api.checkQR(keyRef.current) : await api.platformQRCheck(platform, keyRef.current);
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


  // YT Music 设备码轮询：按 Google 给的间隔查，成功更新账号区。
  useEffect(() => {
    if (!open || platform !== 'youtube' || !ytSession) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      try {
        const res = ytSession.kind === 'browser' ? await api.youtubeBrowserCheck(ytSession.key) : await api.youtubeCheck(ytSession.key);
        if (stopped) return;
        setYtMsg(res.message || '');
        if (res.status === 'success' && res.logged_in) {
          setPlatforms((prev) => ({ ...prev, youtube: { logged_in: true, supported: true, name: res.name, avatar: res.avatar } }));
          setYtSession(null);
          setRelogin(false);
          onLoggedIn();
          return;
        }
        if (res.status === 'expired' || res.status === 'failed') { setYtSession(null); return; }
      } catch { /* 网络抖动下一轮再查 */ }
      if (!stopped) timer = setTimeout(poll, Math.max(ytSession.interval, 3) * 1000);
    };
    timer = setTimeout(poll, Math.max(ytSession.interval, 3) * 1000);
    return () => { stopped = true; if (timer) clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, platform, ytSession]);

  const startYouTubeBrowser = async () => {
    setBusy(true); setError(''); setYtMsg('');
    try {
      const res = await api.youtubeBrowserStart();
      setYtSession({ key: res.key, userCode: '', qrImg: '', interval: res.interval, kind: 'browser' });
      setYtMsg(res.message);
    } catch (e) {
      setError(e instanceof Error ? e.message : '打开浏览器失败');
    } finally { setBusy(false); }
  };

  const startYouTube = async () => {
    setBusy(true); setError(''); setYtMsg('');
    try {
      const res = await api.youtubeStart(yt.clientId.trim(), yt.clientSecret.trim());
      const img = await QRCode.toDataURL(res.verification_url, { width: 220, margin: 1 });
      setYtSession({ key: res.key, userCode: res.user_code, qrImg: img, interval: res.interval });
      setYtMsg(res.message);
    } catch (e) {
      setError(e instanceof Error ? e.message : '生成设备码失败');
    } finally { setBusy(false); }
  };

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

  // 外链系统浏览器打开，主进程只放行固定地址；打不开给可复制链接。
  const openExternal = async (url: string) => {
    setError('');
    setCopyLink('');
    setCopied(false);
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('open_font_download', { url });
    } catch {
      if (!window.open(url, '_blank', 'noopener')) {
        setError('打开浏览器失败，复制下面链接到浏览器打开：');
        setCopyLink(url);
      }
    }
  };
  const openRegister = () => openExternal(registerUrl);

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

  const curLoggedIn = platform === 'kugou' ? loggedIn
    : platform === 'kugou-lite' ? !!kugouLiteAccount.logged_in
    : !!platforms[platform]?.logged_in;
  // 头像昵称（v3）：拉不到昵称显示平台名，绝不显示账号 ID。
  const curVip = (platform === 'kugou' && kugouAccount.vip) || (platform === 'kugou-lite' && kugouLiteAccount.vip);
  const curAccount = {
    name: platforms[platform]?.name || platformName,
    avatar: platforms[platform]?.avatar ?? '',
    extra: curVip ? 'VIP' : '',
  };
  const loggedCount = PLATFORMS.filter(({ id }) =>
    id === 'kugou' ? loggedIn : id === 'kugou-lite' ? !!kugouLiteAccount.logged_in : !!platforms[id]?.logged_in).length;
  const curMeta = PLATFORMS.find((x) => x.id === platform);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal login2" onClick={(e) => e.stopPropagation()}>
        <div className="login2-side">
          <div className="login2-side-head">
            <h2>登录账号</h2>
            <span className="login2-count">{loggedCount} / {PLATFORMS.length}</span>
          </div>
          <div className="login2-list">
            {PLATFORMS.map(({ id, label, icon, color }) => {
              const info = platforms[id];
              const isIn = id === 'kugou' ? loggedIn : id === 'kugou-lite' ? !!kugouLiteAccount.logged_in : !!info?.logged_in;
              const vip = (id === 'kugou' && kugouAccount.vip) || (id === 'kugou-lite' && kugouLiteAccount.vip);
              const displayName = isIn && info?.name ? info.name : label;
              const sub = isIn ? `${label} · 已登录${vip ? ' · VIP' : ''}` : '未登录';
              return (
                <button key={id} className={`login2-item${platform === id ? ' active' : ''}`}
                  onClick={() => switchPlatform(id)}>
                  <span className="login2-avatar-wrap">
                    <AccountAvatar src={isIn ? info?.avatar ?? '' : ''} name={displayName} icon={icon} color={color} className="login2-item-avatar" />
                    <span className="login2-badge">{icon || '♪'}</span>
                  </span>
                  <span className="login2-item-text">
                    <span className="login2-item-name">{displayName}</span>
                    <span className={`login2-item-sub${isIn ? ' in' : ''}`}>{isIn && <i className="login2-dot" />}{sub}</span>
                  </span>
                  {platform === id && <span className="login2-chevron">›</span>}
                </button>
              );
            })}
          </div>
        </div>
        <div className="login2-main">
          <button className="icon-btn login2-close" onClick={onClose}>✕</button>
          <div className="login2-main-head">
            <span className="login2-icon sm" style={{ background: `color-mix(in srgb, ${curMeta?.color || '#888'} 20%, transparent)`, color: curMeta?.color }}>{curMeta?.icon || '♪'}</span>
            <span>{platformName}</span>
          </div>
          {!(curLoggedIn && !relogin) && <h3>登录到 {platformName}</h3>}
          {curLoggedIn && !relogin ? (
            <div className="login2-account">
              <div className="login2-account-card">
                <div className="login2-account-top">
                  <span className="login2-avatar-wrap lg">
                    <AccountAvatar src={curAccount.avatar} name={curAccount.name} icon={curMeta?.icon || ''} color={curMeta?.color || ''} className="login2-avatar" />
                    <span className="login2-badge lg">{curMeta?.icon || '♪'}</span>
                  </span>
                  <div className="login2-account-meta">
                    <div className="login2-account-name">{curAccount.name}</div>
                    <div className="login2-account-sub">{platformName} · 已登录{curAccount.extra ? ` · ${curAccount.extra}` : ''}</div>
                    <span className="login2-status-pill"><i className="login2-dot" />登录正常</span>
                  </div>
                </div>
                <div className="login2-account-actions">
                  <button className="btn login2-btn-primary" onClick={() => { setRelogin(true); if (isQR) setQrRound((r) => r + 1); }}>重新登录</button>
                  {platform === 'youtube' && (
                    <button className="btn ghost login2-btn-secondary" disabled={busy} onClick={async () => {
                      setBusy(true); setError('');
                      try { const res = await api.youtubeLibrary(); setYtPlaylists(res.playlists); }
                      catch (e) { setError(e instanceof Error ? e.message : '拉歌单失败'); }
                      finally { setBusy(false); }
                    }}>{busy ? '拉取中…' : '查看歌单'}</button>
                  )}
                  <button className="login2-btn-danger" onClick={() => void doLogout()}>退出登录</button>
                </div>
              </div>
              {platform === 'youtube' && ytPlaylists && (ytPlaylists.length
                ? <ul className="login2-yt-list">{ytPlaylists.map((pl) => <li key={pl.id}>{pl.name}（{pl.count} 首）</li>)}</ul>
                : <p className="hint small">官方接口没返回歌单（YT Music 资料库歌单不一定在 YouTube 歌单里）。</p>)}
            </div>
          ) : (<>
          {platform === 'soda' ? (
            <div className="login131-pills">
              <button className={mode === 'cookie' ? 'active' : ''} onClick={() => setMode('cookie')}>抖音扫码</button>
              <button className={mode === 'qr' ? 'active' : ''} onClick={() => { setMode('qr'); setQrRound((r) => r + 1); }}>汽水 App 扫码（备用）</button>
            </div>
          ) : platform !== 'kuwo' && platform !== 'spotify' && platform !== 'apple' && platform !== 'youtube' && platform !== 'bodian' && platform !== 'kugou-lite' && (
            <div className="login131-pills">
              <button className={mode === 'qr' ? 'active' : ''} onClick={() => setMode('qr')}>扫码登录</button>
              <button className={mode === 'cookie' ? 'active' : ''} onClick={() => setMode('cookie')}>网页登录</button>
            </div>
          )}
          {platform === 'youtube' ? (
            <div className="cookie-box">
              <div className="login131-pills">
                <button className={ytMode === 'browser' ? 'active' : ''} onClick={() => setYtMode('browser')}>浏览器登录</button>
                <button className={ytMode === 'device' ? 'active' : ''} onClick={() => setYtMode('device')}>设备码（备用）</button>
              </div>
              {ytMode === 'browser' ? (<>
              <p className="hint small">点下面在浏览器里登录 Google 账号，登录后自动导入，过期重新登录即可。</p>
              <button className="btn" disabled={busy} onClick={() => void startYouTubeBrowser()}>
                {busy ? '打开中…' : '浏览器登录 Google 账号'}
              </button>
              {ytMsg && <p className="hint">{ytMsg}</p>}
              </>) : (<>
              <p className="hint small">要用你自己的 Google 客户端，按下面步骤建好填回来：</p>
              <button className="btn ghost" onClick={() => void openExternal('https://console.cloud.google.com/')}>
                去 Google Cloud 创建客户端
              </button>
              <ol className="hint steps">
                <li>新建项目（随便起名）；</li>
                <li>「API 和服务 → 库」启用 YouTube Data API v3；</li>
                <li>「OAuth 权限请求页面」选外部，把自己邮箱加为测试用户；</li>
                <li>「凭据 → 创建凭据 → OAuth 客户端 ID」，类型选「电视和受限输入设备」；</li>
                <li>把客户端 ID 和密钥填下面，生成后手机扫码输短码授权。</li>
              </ol>
              <p className="hint small">未实测，不一定成功，失败不影响其他平台。</p>
              <input value={yt.clientId} onChange={(e) => setYt({ ...yt, clientId: e.target.value })}
                placeholder="你的 Google 客户端 ID" />
              <input value={yt.clientSecret} onChange={(e) => setYt({ ...yt, clientSecret: e.target.value })}
                placeholder="你的 Google 客户端密钥" type="password" />
              <button className="btn" disabled={busy || !yt.clientId.trim() || !yt.clientSecret.trim()}
                onClick={() => void startYouTube()}>
                {busy ? '生成中…' : ytSession ? '重新生成设备码' : '生成设备码登录'}
              </button>
              {ytSession && (
                <div className="qr-box">
                  <img src={ytSession.qrImg} alt="YouTube Music 验证页二维码" />
                  <p className="hint">手机扫码打开验证页，输入短码：</p>
                  <p className="login2-yt-code">{ytSession.userCode}</p>
                </div>
              )}
              {ytMsg && <p className="hint">{ytMsg}</p>}
              </>)}
            </div>
          ) : platform === 'spotify' ? (
            <div className="cookie-box">
              <div className="login131-pills">
                <button className={spotifyMode === 'web' ? 'active' : ''} onClick={() => setSpotifyMode('web')}>免密钥授权</button>
                <button className={spotifyMode === 'official' ? 'active' : ''} onClick={() => setSpotifyMode('official')}>自备密钥（官方）</button>
              </div>
              {spotifyMode === 'web' ? (<>
              <p className="hint small">点下面打开 Spotify 授权页登录同意即可，播放需 Premium，非官方接入可能失效。</p>
              <button className="btn" disabled={busy} onClick={async () => {
                setBusy(true); setError('');
                try {
                  const res = await api.spotifyWebStart();
                  setOfficialMsg(res.message);
                  const { invoke } = await import('@tauri-apps/api/core');
                  await invoke('open_font_download', { url: res.auth_url });
                } catch (e) { setError(e instanceof Error ? e.message : '启动 Spotify 授权失败'); }
                finally { setBusy(false); }
              }}>{busy ? '启动中…' : '用 Spotify 账号授权登录'}</button>
              {officialMsg && <p className="hint">{officialMsg}，授权完点任意平台再切回看 ✓。</p>}
              </>) : (<>
              <p className="hint small">去 developer.spotify.com/dashboard 建应用，Redirect URI 填 http://127.0.0.1:8765/callback，把 Client ID 粘下面（未实测，播放需 Premium）。</p>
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
              </>)}
            </div>
          ) : platform === 'apple' ? (
            <div className="cookie-box">
              <div className="login131-pills">
                <button className={appleMode === 'web' ? 'active' : ''} onClick={() => setAppleMode('web')}>网页登录</button>
                <button className={appleMode === 'official' ? 'active' : ''} onClick={() => setAppleMode('official')}>自备密钥（官方）</button>
              </div>
              {appleMode === 'web' ? (<>
              <p className="hint small">点下面打开 Apple Music 网页登录 Apple ID，播放需订阅，非官方接入可能失效。</p>
              <button className="btn" disabled={busy} onClick={async () => {
                setBusy(true); setError('');
                try {
                  const { appleCompanionOpen, appleStatus, appleProfile } =
                    await import('../lib/appleCompanion');
                  await appleCompanionOpen(true);
                  setOfficialMsg('已打开 Apple Music 网页，登录后点下面「我已登录」确认');
                  // 轮询登录态：登好自动记录并隐藏伴侣窗。
                  for (let i = 0; i < 150; i++) {
                    await new Promise((r) => setTimeout(r, 2000));
                    try {
                      const st = await appleStatus();
                      if (st.authorized) {
                        // 社交资料可能还没就绪：空资料重试几次再存，
                        // 存空了靠打开登录页的定期重同步补（见上）。
                        let prof = await appleProfile().catch(() => ({ name: '', avatar: '', storefront: st.storefront }));
                        for (let k = 0; k < 3 && !prof.name && !prof.avatar; k++) {
                          await new Promise((r) => setTimeout(r, 2000));
                          prof = await appleProfile().catch(() => prof);
                        }
                        const saved = await api.appleWebSession(prof.name, prof.avatar, prof.storefront || st.storefront);
                        setOfficialMsg(saved.message);
                        setPlatforms((prev) => ({ ...prev, apple: { logged_in: true, supported: true, name: prof.name, avatar: prof.avatar } }));
                        await appleCompanionOpen(false);
                        onLoggedIn();
                        break;
                      }
                    } catch { /* 页面还没加载好，继续等 */ }
                  }
                } catch (e) { setError(e instanceof Error ? e.message : '打开 Apple Music 网页失败'); }
                finally { setBusy(false); }
              }}>{busy ? '等待登录…' : '打开 Apple Music 网页登录'}</button>
              {officialMsg && <p className="hint">{officialMsg}</p>}
              </>) : (<>
              <p className="hint small">填 Team ID、Key ID 和 .p8 私钥（或 Developer Token）保存后授权，未实测，播放需订阅。</p>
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
              </>)}
            </div>
          ) : platform === 'kuwo' ? (
            <div className="cookie-box">
              <button className="btn" onClick={() => void openWebLogin()}>微信/QQ扫码登录（官网网页）</button>
              <p className="hint small">点上面打开酷我官网，选微信或 QQ 图标扫码登录，自动保存；失败再手动导入：</p>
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
                 platform === 'kugou-lite' ? '用酷狗概念版 App 扫一扫 · 等待扫码' :
                 platform === 'kugou' ? '用酷狗 App 扫一扫 · 等待扫码' :
                 `${platformName} App 扫一扫 · 等待扫码`}
              </p>
              {platform === 'kugou-lite' && (
                <p className="hint small">用酷狗概念版 App 扫码，与正式版分开存，播放优先正式版、取不到才用概念版补。</p>
              )}
              {platform === 'soda' && !smsExtra && (
                <>
                  <p className="hint small">优先用抖音扫码；用汽水 App 扫码确认后（可能还要短信验证）再点下面完成，不要提前点。</p>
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
              {(status === 'expired' || status === 'failed') && !smsExtra ? (
                <button className="btn" onClick={() => setQrRound((r) => r + 1)}>重新生成</button>
              ) : !smsExtra && (
                <button className="btn ghost sm" onClick={() => setQrRound((r) => r + 1)}>刷新二维码</button>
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
                ? '在应用内打开抖音官网用抖音 App 扫码，登录后自动保存为汽水登录。'
                : platform === 'qq'
                ? '在应用内打开 QQ音乐官网登录（QQ 或微信都行），登录后自动保存。'
                : `在应用内打开${platformName}官网登录，登录后自动保存。`}</p>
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
              <p className="hint small">在应用内打开酷狗官网登录后自动合并，也可以手动导入：</p>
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
          </>)}
          {!(curLoggedIn && !relogin) && (
          <div>
            <button className="btn ghost sm" onClick={() => void openRegister()}>
              {platform === 'bodian' ? '去波点官网下载 App' : platform === 'soda' ? '去汽水官网下载 App' : `没账号？去${platformName}官方注册`}
            </button>
          </div>
          )}
          {error && <p className="error">{error}</p>}
          {copyLink && (
            <div className="login2-copy-link">
              <input readOnly value={copyLink} onFocus={(e) => e.target.select()} />
              <button className="btn ghost sm" onClick={async () => {
                try { await navigator.clipboard.writeText(copyLink); setCopied(true); }
                catch { setCopied(false); }
              }}>{copied ? '已复制' : '复制链接'}</button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
