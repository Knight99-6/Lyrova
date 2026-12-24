import { useEffect, useRef, useState } from 'react';
import FullscreenPlayer from './components/FullscreenPlayer';
import LoginModal from './components/LoginModal';
import DisclaimerGate from './components/DisclaimerGate';
import Onboarding from './components/Onboarding';
import { ConfirmHost } from './components/ConfirmDialog';
import PlayerBar from './components/PlayerBar';
import { ArtistView, CachedView, DailyView, FavoritesView, FmView, HistoryView, HomeView, ListView, LocalMusicView, LocalPlaylistsView, MyView, SearchView, SettingsView, SimilarView, TimelineView, WeeklyView, goSimilar } from './components/Views';
import type { View } from './components/Views';
import { api } from './lib/api';
import { PlayerProvider, usePlayer } from './lib/player';
import type { AuthStatus } from './lib/types';
import { aiThemeVars, dominantColor, softButtonVars } from './lib/appTheme';
import { popNav, pushNav } from './lib/navStack';
import { ViewScrollMemory, viewScrollKey } from './lib/viewScroll';
import { formatResumeTime } from './lib/batch3';
import { checkForUpdate, shouldAutoCheck } from './lib/updateCheck';
import type { UpdateInfo } from './lib/updateCheck';
import type { CSSProperties, MouseEvent as ReactMouseEvent } from 'react';

// 自绘顶栏融入主题（captain 定 240）：主窗无框，侧栏渐变
// 上延盖住左上角、品牌名只留侧栏顶部一处；顶栏只剩主区域
// 那段（窗口三按钮），透明跟随主题/自定义背景。拖动走
// data-tauri-drag-region（子元素也要带），双击最大化/还原，
// 关闭走窗口 close -> Rust 拦下隐藏到托盘（与原关闭一致）。
function TitleBar() {
  const [maximized, setMaximized] = useState(false);
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    void (async () => {
      try {
        const { getCurrentWindow } = await import('@tauri-apps/api/window');
        const win = getCurrentWindow();
        setMaximized(await win.isMaximized());
        unlisten = await win.onResized(async () => setMaximized(await win.isMaximized()));
      } catch { /* 非 Tauri 环境忽略 */ }
    })();
    return () => unlisten?.();
  }, []);
  const act = (fn: (win: import('@tauri-apps/api/window').Window) => Promise<void>) => async () => {
    try {
      const { getCurrentWindow } = await import('@tauri-apps/api/window');
      await fn(getCurrentWindow());
    } catch { /* 非 Tauri 环境忽略 */ }
  };
  // 三按钮按下即生效（captain 实报 X 要连点两次才关闭）：
  // 窗口未激活时首击只激活、click 被吞，改 mousedown 触发；
  // 键盘 Enter/Space 不发 mousedown，click 时 detail=0 兜底，
  // 鼠标 click 的 detail>=1 不重复触发。按钮双击不冒泡到
  // 顶栏，免得连点 X/最小化顺带触发双击最大化把窗口状态
  // 搅乱；顶栏双击最大化只认直接点中顶栏本身。
  // 三按钮走 Rust 直达命令（captain 录屏+日志实证：有托盘
  // 图标、藏进托盘恢复后 w.toggleMaximize/w.close 状态脱节，
  // 最大化落成最小化、X 连点多次才关），不经前端窗口 API。
  const press = (action: string) => {
    const run = async () => {
      try {
        const { invoke } = await import('@tauri-apps/api/core');
        await invoke('main_window_action', { action });
      } catch { /* 非 Tauri 环境忽略 */ }
    };
    return {
      onMouseDown: (e: ReactMouseEvent) => { e.preventDefault(); e.stopPropagation(); void run(); },
      onClick: (e: ReactMouseEvent) => { if (e.detail === 0) void run(); },
      onDoubleClick: (e: ReactMouseEvent) => e.stopPropagation(),
    };
  };
  return (
    <header
      className="titlebar"
      data-tauri-drag-region
      onDoubleClick={(e) => { if (e.target === e.currentTarget) void act((w) => w.toggleMaximize())(); }}
    >
      <div className="titlebar-btns">
        <button title="最小化" aria-label="最小化" {...press('minimize')}>─</button>
        <button title={maximized ? '还原' : '最大化'} aria-label={maximized ? '还原' : '最大化'} {...press('toggle-maximize')}>{maximized ? '❐' : '□'}</button>
        <button className="titlebar-close" title="关闭（隐藏到托盘）" aria-label="关闭" {...press('close')}>✕</button>
      </div>
    </header>
  );
}

function Layout() {
  const { fullscreen, appTheme, appThemeBgType, appThemeBgTick, appThemeBgShade, current, playing, next, prev, togglePlay, resumeHint, dismissResumeHint, continueResume } = usePlayer();
  const [themeBgUrl, setThemeBgUrl] = useState('');
  const [customBtnVars, setCustomBtnVars] = useState<Record<string, string>>({});
  const [aiVars, setAiVars] = useState<Record<string, string>>({});
  const [view, setView] = useState<View>({ name: 'home' });
  // 导航栈（captain 定）：详情页返回上一级，不回主页。
  const [navStack, setNavStack] = useState<View[]>([]);
  const [searchVisited, setSearchVisited] = useState(false);
  const [loginOpen, setLoginOpen] = useState(false);
  const [auth, setAuth] = useState<AuthStatus | null>(null);
  const [sidecarDown, setSidecarDown] = useState(false);
  const [authTick, setAuthTick] = useState(0);
  const [shortcutConflicts, setShortcutConflicts] = useState<string[]>([]);
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  useEffect(() => {
    // 自动检查更新（设置页可关）：启动查一次，每天最多一次，
    // 有新版只横幅提示，不自动下载安装。
    if (!shouldAutoCheck(localStorage, Date.now())) return;
    void checkForUpdate().then((r) => { if (r.kind === 'update') setUpdateInfo(r.info); });
  }, []);
  // 私人 FM 常驻挂载（切走只隐藏）：无限连播的自动续拉靠
  // 它里面的 effect，切页/重启恢复 FM 队列都不能断；首批
  // 列表等第一次打开 FM 页才拉，启动不白打接口。

  useEffect(() => {
    // 健康检查：连不上时每 3 秒重试（sidecar 可能晚于前端起来）；
    // 连上后退到每 10 秒——之前不管通不通都是 3 秒，日志里
    // 每 3 秒一条 /health，IsVIP 也跟着每 3 秒被问一次。
    // sidecar 挂掉最晚 10 秒才会在横幅上体现，可以接受。
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      void api.health()
        .then(() => {
          if (stopped) return;
          setSidecarDown(false);
          timer = setTimeout(check, 10_000);
        })
        .catch(() => {
          if (stopped) return;
          setSidecarDown(true);
          timer = setTimeout(check, 3_000);
        });
    };
    check();
    // 全局快捷键冲突提示：启动注册失败的组合横幅列出，不只记日志。
    void (async () => {
      try {
        const { invoke } = await import('@tauri-apps/api/core');
        const list = await invoke<{ action: string; accelerators: (string | null)[]; conflicts: (string | null)[] }[]>('get_shortcuts');
        setShortcutConflicts(list.flatMap((b) => b.accelerators.filter((a, i) => a && b.conflicts[i]).map((a) => `${a}（${b.action}）`)));
      } catch { /* 非 Tauri 环境忽略 */ }
    })();
    void api.authStatus().then(setAuth).catch(() => undefined);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [authTick]);

  useEffect(() => {
    if (appTheme !== 'custom' || !appThemeBgType) { setThemeBgUrl(''); return; }
    let alive = true;
    void api.themeBackgroundUrl(appThemeBgTick).then((u) => { if (alive) setThemeBgUrl(u); });
    return () => { alive = false; };
  }, [appTheme, appThemeBgType, appThemeBgTick]);

  // 自定义取背景主色生成柔和按钮色；取不到保持中性玻璃默认。
  const sampleBgColor = (el: HTMLImageElement | HTMLVideoElement) => {
    try {
      const c = document.createElement('canvas');
      c.width = 48; c.height = 48;
      const ctx = c.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(el, 0, 0, 48, 48);
      setCustomBtnVars(softButtonVars(dominantColor(ctx.getImageData(0, 0, 48, 48).data)));
    } catch { setCustomBtnVars({}); }
  };

  // AI主题：按当前歌曲封面本地取色生成配色，切歌自动跟随。
  useEffect(() => {
    if (appTheme !== 'ai-cover' || !current?.cover) { setAiVars({}); return; }
    let alive = true;
    void api.coverUrl(current.cover).then((u) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        if (!alive) return;
        try {
          const c = document.createElement('canvas');
          c.width = 48; c.height = 48;
          const ctx = c.getContext('2d');
          if (!ctx) return;
          ctx.drawImage(img, 0, 0, 48, 48);
          setAiVars(aiThemeVars(dominantColor(ctx.getImageData(0, 0, 48, 48).data)));
        } catch { setAiVars({}); }
      };
      img.src = u;
    }).catch(() => undefined);
    return () => { alive = false; };
  }, [appTheme, current?.cover]);

  // 模组加载：已启用模组的 CSS/JS 注入（只加载本机 mods/ 里的）。
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const { mods } = await api.mods();
        for (const m of mods.filter((x) => x.enabled)) {
          if (cancelled) return;
          if (m.has_css) {
            const link = document.createElement('link');
            link.rel = 'stylesheet';
            link.dataset.mod = m.id;
            link.href = await api.modFileUrl(m.id, 'css');
            document.head.appendChild(link);
          }
          if (m.has_js) {
            const script = document.createElement('script');
            script.dataset.mod = m.id;
            script.src = await api.modFileUrl(m.id, 'js');
            document.body.appendChild(script);
          }
        }
      } catch { /* sidecar 未起时跳过 */ }
    })();
    return () => { cancelled = true; };
  }, []);

  // 局域网同步：推送当前播放状态 + 轮询远程控制命令执行。
  useEffect(() => {
    void api.lanPushState({
      song: current?.name || '', artist: current?.artist || '',
      playing, cover: current?.cover || '',
    }).catch(() => undefined);
  }, [current?.id, playing]);
  useEffect(() => {
    const timer = setInterval(() => {
      void api.lanCommands().then(({ commands, enabled }) => {
        if (!enabled) return;
        for (const c of commands) {
          if (c === 'next') void next();
          else if (c === 'prev') void prev();
          else if (c === 'toggle') togglePlay();
        }
      }).catch(() => undefined);
    }, 1500);
    return () => clearInterval(timer);
  }, [next, prev, togglePlay]);

  useEffect(() => { if (view.name === 'search') setSearchVisited(true); }, [view.name]);
  // 错误提示「重登录」按钮派事件开登录窗（播放栏/全屏共用）。
  useEffect(() => {
    const open = () => setLoginOpen(true);
    window.addEventListener('lyrova-open-login', open);
    return () => window.removeEventListener('lyrova-open-login', open);
  }, []);
  // 每页独立滚动位置：.main 是所有页面共用的滚动容器，
  // 不分开记的话在私人 FM 滚下去，切到首页也停在半截。
  const mainRef = useRef<HTMLElement>(null);
  const scrollMemRef = useRef(new ViewScrollMemory());
  const viewKey = viewScrollKey(view as { name: string; id?: string; title?: string });
  useEffect(() => {
    const el = mainRef.current;
    if (el) el.scrollTop = scrollMemRef.current.restore(viewKey);
  }, [viewKey]);
  const go = (v: View) => { setNavStack((s) => pushNav(s, view, v)); setView(v); };
  const back = () => { const r = popNav(navStack, { name: 'home' } as View); setNavStack(r.stack); setView(r.view); };
  const nav = (name: View['name']) => () => { setNavStack([]); setView({ name } as View); };

  return (
    <div className={`app${fullscreen ? ' app-fs' : ''}${appTheme === 'custom' && themeBgUrl && !fullscreen ? ' app-has-custom-bg' : ''}`} data-theme={appTheme} style={(appTheme === 'custom' ? { ...customBtnVars, '--app-bg-shade': String(appThemeBgShade / 100) } : appTheme === 'ai-cover' ? aiVars : undefined) as CSSProperties}>
      {appTheme === 'custom' && themeBgUrl && !fullscreen && (
        <>
          {appThemeBgType === 'video'
            ? <video className="app-theme-bg" src={themeBgUrl} autoPlay loop muted playsInline crossOrigin="anonymous" onLoadedData={(e) => sampleBgColor(e.currentTarget)} />
            : <img className="app-theme-bg" src={themeBgUrl} alt="" crossOrigin="anonymous" onLoad={(e) => sampleBgColor(e.currentTarget)} />}
          {/* 暗遮罩压在背景上、界面下，亮背景白字才看得清 */}
          <div className="app-theme-shade" aria-hidden="true" />
        </>
      )}
      <TitleBar />
      <aside className="sidebar">
        {/* 240：侧栏渐变盖左上角，品牌名只留侧栏顶部一处，可拖窗 */}
        <div className="sidebar-brand" data-tauri-drag-region><span data-tauri-drag-region>♪ Lyrova</span></div>
        <nav>
          <button className={view.name === 'home' ? 'active' : ''} onClick={nav('home')}>首页</button>
          <button className={view.name === 'search' ? 'active' : ''} onClick={nav('search')}>搜索</button>
          <button className={view.name === 'daily' ? 'active' : ''} onClick={nav('daily')}>每日推荐</button>
          <button className={view.name === 'fm' ? 'active' : ''} onClick={nav('fm')}>私人 FM</button>
          <button className={view.name === 'my' ? 'active' : ''} onClick={nav('my')}>我的音乐</button>
          <button className={view.name === 'localPlaylists' ? 'active' : ''} onClick={nav('localPlaylists')}>本地歌单</button>
          <button className={view.name === 'localMusic' ? 'active' : ''} onClick={nav('localMusic')}>本地音乐</button>
          <button className={view.name === 'favorites' ? 'active' : ''} onClick={nav('favorites')}>收藏</button>
          <button className={view.name === 'history' ? 'active' : ''} onClick={nav('history')}>播放历史</button>
          <button className={view.name === 'timeline' ? 'active' : ''} onClick={nav('timeline')}>听歌足迹</button>
          <button className={view.name === 'weekly' ? 'active' : ''} onClick={nav('weekly')}>听歌周报</button>
          <button className={view.name === 'cached' ? 'active' : ''} onClick={nav('cached')}>已缓存</button>
          <button className={view.name === 'settings' ? 'active' : ''} onClick={nav('settings')}>设置</button>
        </nav>
        <div className="side-foot">
          {auth ? (
            auth.logged_in ? (
              <button className="login-chip" onClick={() => setLoginOpen(true)}>
                ● 已登录{auth.vip ? ' · VIP' : ''}
              </button>
            ) : (
              <button className="login-chip" onClick={() => setLoginOpen(true)}>登录酷狗</button>
            )
          ) : (
            <span className="hint small">登录状态…</span>
          )}
          <p className="hint small">音源：酷狗音乐</p>
        </div>
      </aside>
      <main className="main" ref={mainRef} onScroll={(e) => scrollMemRef.current.save(viewKey, e.currentTarget.scrollTop)}>
        {shortcutConflicts.length > 0 && (
          <div className="banner">
            全局快捷键冲突：{shortcutConflicts.join('、')} 注册失败，可能被其他软件占用。去设置页换一组。
            <button className="btn sm ghost" onClick={() => setShortcutConflicts([])}>知道了</button>
          </div>
        )}
        {updateInfo && !fullscreen && (
          <div className="banner" role="status">
            Lyrova 有新版 v{updateInfo.version} 可更新。
            <button className="btn sm" onClick={() => window.open(updateInfo.downloadUrl, '_blank', 'noopener')}>下载安装包</button>
            <button className="btn sm ghost" onClick={() => setUpdateInfo(null)}>知道了</button>
          </div>
        )}
        {sidecarDown && (
          <div className="banner">
            连不上本地音源服务（sidecar）。先启动 sidecar（开发时跑 scripts/dev.sh），再刷新。
          </div>
        )}
        {resumeHint && !fullscreen && (
          <div className="resume-banner" role="status">
            <span className="resume-glow" aria-hidden="true" />
            <span className="resume-vinyl" aria-hidden="true"><span className="resume-vinyl-core">▶</span></span>
            <span className="resume-copy">
              <span className="resume-kicker">上次的故事还没听完</span>
              <span className="resume-title">《{resumeHint.songName}》</span>
              <span className="resume-meta">
                停在 {formatResumeTime(resumeHint.currentTime)}
                {resumeHint.duration > resumeHint.currentTime
                  ? ` · 还剩 ${formatResumeTime(resumeHint.duration - resumeHint.currentTime)}`
                  : ''}
              </span>
            </span>
            <span className="resume-bars" aria-hidden="true"><i /><i /><i /><i /><i /></span>
            <button className="resume-play" onClick={continueResume}>接着听</button>
            <button className="resume-close" aria-label="不用了" title="不用了" onClick={dismissResumeHint}>×</button>
          </div>
        )}
        {/* 页面切换平滑（captain 批准预览）：淡入+上移 10px 约 260ms。
            搜索/FM 常驻保状态，只靠 display 切换重触发动画、不重挂；
            其余页面按 viewKey 重挂包装层触发同一动画。 */}
        {(view.name === 'search' || searchVisited) && (
          <div className="page-transition" style={{ display: view.name === 'search' ? 'block' : 'none' }}>
            <SearchView go={go} />
          </div>
        )}
        <div className="page-transition" style={{ display: view.name === 'fm' ? 'block' : 'none' }}>
          <FmView go={go} active={view.name === 'fm'} />
        </div>
        {view.name !== 'search' && view.name !== 'fm' && (
          <div key={viewKey} className="page-transition">
            {view.name === 'home' && <HomeView go={go} />}
            {(view.name === 'playlist' || view.name === 'album' || view.name === 'toplist') && (
              <ListView view={view} go={go} onBack={back} />
            )}
            {view.name === 'artist' && <ArtistView view={view} go={go} onBack={back} />}
            {view.name === 'my' && <MyView go={go} onLogin={() => setLoginOpen(true)} refreshKey={authTick} />}
            {view.name === 'favorites' && <FavoritesView go={go} />}
            {view.name === 'history' && <HistoryView go={go} />}
            {view.name === 'timeline' && <TimelineView go={go} />}
            {view.name === 'weekly' && <WeeklyView go={go} />}
            {view.name === 'cached' && <CachedView go={go} />}
            {view.name === 'localPlaylists' && <LocalPlaylistsView go={go} />}
            {view.name === 'localMusic' && <LocalMusicView />}
            {view.name === 'daily' && <DailyView go={go} />}
            {view.name === 'similar' && <SimilarView view={view} go={go} onBack={back} />}
            {view.name === 'settings' && <SettingsView />}
          </div>
        )}
      </main>
      <PlayerBar
        onArtist={(song) => go({ name: 'artist', id: song.extra?.artist_id || '', title: song.artist })}
        onSimilar={(song) => goSimilar(go, song)}
      />
      <FullscreenPlayer />
      <ConfirmHost />
      <DisclaimerGate />
      <Onboarding
        onOpenLogin={() => setLoginOpen(true)}
        onGoSettings={() => nav('settings')()}
      />
      <LoginModal
        open={loginOpen}
        onClose={() => setLoginOpen(false)}
        onLoggedIn={() => setAuthTick((t) => t + 1)}
        loggedIn={!!auth?.logged_in}
        onLoggedOut={() => setAuthTick((t) => t + 1)}
      />
    </div>
  );
}

export default function App() {
  return (
    <PlayerProvider>
      <Layout />
    </PlayerProvider>
  );
}
