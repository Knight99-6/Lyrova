import { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import {
  detectMiniEdge, miniEdgeHome, miniEdgeTucked,
} from '../lib/miniEdge';
import type { MiniEdge } from '../lib/miniEdge';
import { pressHandlers } from '../lib/pressAction';
import { normalizeAccentColor } from '../lib/appTheme';
import LockIcon from './LockIcon';

// 迷你播放器窗：只渲染主窗口推送的状态、只发控制动作，
// 绝不挂 PlayerProvider / audio（播放逻辑只在主窗口一份）。
//
// 协议（主窗口接入方照此实现）：
//  - 主窗口推 'mini-update'，payload 为 MiniUpdate；建议开着时
//    每 200ms 推一次（同桌面歌词），本窗用本地时钟插值进度，
//    推送只是纠偏。cover 须是可直接加载的 URL——走 sidecar
//    封面代理（api.coverUrl 解析后的 http://127.0.0.1:… 地址），
//    原始酷狗外链会被 CSP img-src 拦下。
//  - 本窗发 'mini-control'，payload 为动作字符串：
//    'prev' | 'next' | 'toggle' | 'close' | 'expand'
//    | 'toggle-desktop-lyric'（开/关桌面歌词，状态随
//    mini-update 的 desktopLyric 同步回来）
//    | 'toggle-desktop-lyric-lock'（桌面歌词锁定/解锁，
//    状态随 mini-update 的 desktopLyricLocked 同步回来）
//    | 'seek:<秒>' | 'volume:<0-1>'。
//    'close'：本窗已自行 invoke set_mini_player(false) 隐藏，
//    主窗口收到只需把开关状态同步为关（再调一次隐藏无害）。
//    'expand'：主窗口负责显示/聚焦主窗，并决定迷你窗去留
//    （建议隐藏迷你窗并同步开关状态）。
//  - Alt+F4 等系统关闭走 Rust：隐藏 + emit 'mini-closed'
//    给主窗口同步开关状态（同桌面歌词窗先例）。
export interface MiniUpdate {
  // 主界面当前主题色（--app-accent 计算值）：迷你窗独立加载
  // mini.css、拿不到主界面变量，靠推送跟随主题，不写死粉色。
  accent?: string;
  title: string;
  artist: string;
  cover: string;
  playing: boolean;
  // 推送时刻的播放位置与总时长，单位秒。
  currentTime: number;
  duration: number;
  // 0-1。
  volume: number;
  // 桌面歌词开/关态：主窗口推送同步，迷你窗「词」按钮
  // 据此高亮，与播放栏/全屏/设置页同一状态。
  desktopLyric?: boolean;
  // 桌面歌词锁定态（鼠标穿透）：主窗口推送同步，迷你窗
  // 锁按钮据此显示锁/解锁，与设置页/托盘/播放栏一致。
  desktopLyricLocked?: boolean;
}

// 工具条图标：与桌面歌词窗同款内联 SVG（currentColor、
// 线宽 2），不用 emoji——各平台渲染大小/配色不一。
function Icon({ children, filled, size = 16 }: {
  children: React.ReactNode;
  filled?: boolean;
  size?: number;
}) {
  return (
    <svg
      width={size} height={size} viewBox="0 0 24 24"
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor" strokeWidth="2"
      strokeLinecap="round" strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}
const IconPrev = () => (
  <Icon filled><path d="M6 5v14" stroke="none" /><path d="M19 5v14L9 12z" stroke="none" /></Icon>
);
const IconNext = () => (
  <Icon filled><path d="M18 5v14" stroke="none" /><path d="M5 5v14l10-7z" stroke="none" /></Icon>
);
const IconPlay = () => (
  <Icon filled size={18}><path d="M7 4.5v15l13-7.5z" stroke="none" /></Icon>
);
const IconPause = () => (
  <Icon filled size={18}><path d="M6.5 4.5h4v15h-4zM13.5 4.5h4v15h-4z" stroke="none" /></Icon>
);
const IconExpand = () => (
  <Icon size={14}>
    <path d="M9 4H4v5" /><path d="M4 4l6 6" />
    <path d="M15 20h5v-5" /><path d="M20 20l-6-6" />
  </Icon>
);
const IconClose = () => (
  <Icon size={14}><path d="M5 5l14 14" /><path d="M19 5L5 19" /></Icon>
);
const IconVolume = ({ muted }: { muted: boolean }) => (
  <Icon size={16}>
    <path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5H4z" fill="currentColor" stroke="none" />
    {muted ? (
      <>
        <path d="M15.5 9.5l5 5" />
        <path d="M20.5 9.5l-5 5" />
      </>
    ) : (
      <>
        <path d="M15 9.2a4 4 0 0 1 0 5.6" />
        <path d="M17.6 6.8a7.4 7.4 0 0 1 0 10.4" />
      </>
    )}
  </Icon>
);
const IconNote = () => (
  <Icon size={30}>
    <path d="M9 18V5l10-2v13" />
    <circle cx="6.5" cy="18" r="2.5" />
    <circle cx="16.5" cy="16" r="2.5" />
  </Icon>
);

function fmt(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

// 迷你窗可自由拉伸改大小，边缘缩进几何用窗口实际尺寸
// （innerSize 查询），不写死默认 360×120。
// 360 加速球式贴边：拖到边缘停稳即吸附贴边（docked），
// 鼠标移开后自动藏进边缘只露一小截；碰到露边/点箭头展开，
// 鼠标再移开自动再藏。不贴边时正常悬浮、永不藏。
const TUCK_AFTER_LEAVE_MS = 450;
const TUCK_STABLE_MS = 300;
// 窗口刚打开/刚从隐藏恢复时的宽限：贴边位置打开也先
// 让 captain 看清整窗，而不是一露面就滑走。
const TUCK_GRACE_MS = 2500;
const TUCK_ANIM_MS = 200;

export default function MiniPlayer() {
  // 最近一次推送 + 到达时刻，进度靠本地时钟插值。
  const [update, setUpdate] = useState<{ data: MiniUpdate; at: number } | null>(null);
  const [nowMs, setNowMs] = useState(() => performance.now());
  // 拖进度/音量时的本地值：拖动中以本地为准，不被 200ms
  // 推送拽回去；松手发出动作后保留到下一次推送到达再交还。
  const [scrub, setScrub] = useState<number | null>(null);
  const [volDrag, setVolDrag] = useState<number | null>(null);
  // 加载失败的封面 URL：与当前 cover 相同才算 broken，
  // 换歌 cover 变了自动重试，不用 effect 重置。
  const [brokenCover, setBrokenCover] = useState('');
  const scrubbingRef = useRef(false);
  const volDraggingRef = useRef(false);
  const lastVolEmitRef = useRef(0);
  const preMuteRef = useRef(0.5);
  // 边缘缩进状态：tuckedEdge 只驱动留边把手的样式，
  // 真相在 tuckedRef（贴哪条边 + 展开位置，唤回时直接用，
  // 缩进中窗口中心在屏外、currentMonitor 可能查不到显示器）。
  const [tuckedEdge, setTuckedEdge] = useState<MiniEdge | null>(null);
  const tuckedRef = useRef<{ edge: MiniEdge; home: { x: number; y: number } } | null>(null);
  // 已吸附贴边（展开或藏起都算）：拖离边缘才解除。
  const dockRef = useRef<{
    edge: MiniEdge; home: { x: number; y: number };
    width: number; height: number;
  } | null>(null);
  const tuckTimerRef = useRef(0);
  const tuckRef = useRef<(() => void) | null>(null);
  const mouseInsideRef = useRef(false);
  const outsideSinceRef = useRef<number | null>(null);
  const graceUntilRef = useRef(0);
  const lastPosRef = useRef<{ x: number; y: number; since: number } | null>(null);
  const animRef = useRef(0);
  const animatingRef = useRef(false);
  const animateToRef = useRef<((target: { x: number; y: number }) => Promise<void>) | null>(null);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    void (async () => {
      try {
        const { listen } = await import('@tauri-apps/api/event');
        const off = await listen<MiniUpdate>('mini-update', (event) => {
          setUpdate({ data: event.payload, at: performance.now() });
          // 推送到达说明主窗口已采纳 seek/volume，本地值交还；
          // 还在拖着的不清（拖动中本地为准）。
          if (!scrubbingRef.current) setScrub(null);
          if (!volDraggingRef.current) setVolDrag(null);
        });
        if (cancelled) off();
        else unlisten = off;
      } catch { /* 非 Tauri 环境（浏览器调试）收不到推送，显示占位 */ }
    })();
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  const playing = update?.data.playing ?? false;
  // 播放中 rAF 推进进度显示（小窗整树重渲染开销可忽略）；
  // 暂停不空转，进度停在推送位置。
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const loop = () => {
      setNowMs(performance.now());
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  // 360 加速球式贴边：拖到边缘停稳即吸附（docked），
  // 鼠标移开自动藏进边缘只露箭头一截；碰到露边或点箭头
  // 展开，鼠标再移开自动再藏；拖离边缘解除吸附、正常悬浮。
  // 位置靠轮询 outerPosition 判断拖放结束——原生拖窗不给
  // 前端 pointerup，轮询最稳妥（权限同桌面歌词窗已放行）。
  useEffect(() => {
    graceUntilRef.current = performance.now() + TUCK_GRACE_MS;
    const onVisibility = () => {
      if (!document.hidden) {
        graceUntilRef.current = performance.now() + TUCK_GRACE_MS;
        lastPosRef.current = null;
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    const animateTo = async (
      target: { x: number; y: number },
      onDone?: () => void,
    ) => {
      const { getCurrentWindow, LogicalPosition, currentMonitor } =
        await import('@tauri-apps/api/window');
      const win = getCurrentWindow();
      const monitor = await currentMonitor().catch(() => null);
      const scale = monitor?.scaleFactor || window.devicePixelRatio || 1;
      const pos = await win.outerPosition();
      const from = { x: pos.x / scale, y: pos.y / scale };
      cancelAnimationFrame(animRef.current);
      animatingRef.current = true;
      const start = performance.now();
      const step = (t: number) => {
        const k = Math.min(1, (t - start) / TUCK_ANIM_MS);
        const ease = 1 - (1 - k) ** 3;
        void win.setPosition(new LogicalPosition(
          from.x + (target.x - from.x) * ease,
          from.y + (target.y - from.y) * ease,
        )).catch(() => undefined);
        if (k < 1) {
          animRef.current = requestAnimationFrame(step);
        } else {
          animatingRef.current = false;
          lastPosRef.current = null;
          onDone?.();
        }
      };
      animRef.current = requestAnimationFrame(step);
    };
    animateToRef.current = animateTo;

    // 藏进边缘：只在已吸附、未藏、鼠标不在窗上时执行。
    const tuck = () => {
      const dock = dockRef.current;
      if (!dock || tuckedRef.current || mouseInsideRef.current) return;
      if (document.hidden || performance.now() < graceUntilRef.current) return;
      tuckedRef.current = { edge: dock.edge, home: dock.home };
      setTuckedEdge(dock.edge);
      void animateTo(
        miniEdgeTucked(dock.edge, dock.home, dock),
        () => {
          // 藏的过程中露边滑到静止鼠标底下：碰到即展开，
          // 不等下一次 mouseenter（鼠标不动不会再触发）。
          if (mouseInsideRef.current && tuckedRef.current) {
            const t = tuckedRef.current;
            tuckedRef.current = null;
            setTuckedEdge(null);
            void animateTo(t.home);
          }
        },
      );
    };
    tuckRef.current = tuck;

    let ticking = false;
    const tick = async () => {
      if (ticking || animatingRef.current || tuckedRef.current) return;
      if (document.hidden) return;
      const now = performance.now();
      ticking = true;
      try {
        const { getCurrentWindow, currentMonitor } = await import('@tauri-apps/api/window');
        const win = getCurrentWindow();
        if (!(await win.isVisible().catch(() => true))) return;
        const monitor = await currentMonitor().catch(() => null);
        if (!monitor) return;
        const scale = monitor.scaleFactor || 1;
        const pos = await win.outerPosition();
        const size = await win.innerSize();
        const rect = {
          x: pos.x / scale, y: pos.y / scale,
          width: size.width / scale, height: size.height / scale,
        };
        const mon = {
          x: monitor.position.x / scale,
          y: monitor.position.y / scale,
          width: monitor.size.width / scale,
          height: monitor.size.height / scale,
        };
        // 位置还在变 = 正在拖/拉伸，等停稳再判定。
        const last = lastPosRef.current;
        if (!last || Math.abs(last.x - rect.x) > 1 || Math.abs(last.y - rect.y) > 1) {
          lastPosRef.current = { x: rect.x, y: rect.y, since: now };
          return;
        }
        if (now - last.since < TUCK_STABLE_MS) return;
        const edge = detectMiniEdge(rect, mon);
        if (!edge) {
          // 拖离边缘：解除吸附，正常悬浮不藏。
          dockRef.current = null;
          window.clearTimeout(tuckTimerRef.current);
          return;
        }
        const home = miniEdgeHome(edge, rect, mon);
        dockRef.current = { edge, home, width: rect.width, height: rect.height };
        // 吸附齐平：落点离边 ≤12px 时滑到贴边位置。
        if (Math.abs(rect.x - home.x) > 1 || Math.abs(rect.y - home.y) > 1) {
          await animateTo(home);
          return;
        }
        // 已吸附且鼠标不在窗上：自动藏进边缘。
        if (!mouseInsideRef.current
          && outsideSinceRef.current !== null
          && now - outsideSinceRef.current >= TUCK_AFTER_LEAVE_MS) {
          tuck();
        }
      } catch { /* 非 Tauri 环境忽略 */ } finally {
        ticking = false;
      }
    };
    const timer = setInterval(() => { void tick(); }, 200);
    return () => {
      clearInterval(timer);
      window.clearTimeout(tuckTimerRef.current);
      cancelAnimationFrame(animRef.current);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  const expandFromTuck = () => {
    const tucked = tuckedRef.current;
    if (!tucked) return;
    tuckedRef.current = null;
    setTuckedEdge(null);
    void animateToRef.current?.(tucked.home);
  };
  // 碰到露出的部分即展开（360 式）；展开后鼠标移开再藏
  // （onMouseLeave 计时），不贴边时 dock 为空、永不藏。
  const onMouseEnter = () => {
    mouseInsideRef.current = true;
    outsideSinceRef.current = null;
    window.clearTimeout(tuckTimerRef.current);
    if (tuckedRef.current) expandFromTuck();
  };
  // 边缘自由拉伸：鼠标在迷你窗边缘/角上按下拖动改大小，
  // 原生 resize 拖动（startResizeDragging），尺寸由 Rust
  // 侧 Resized 事件落盘，下次启用还是这个尺寸。
  const startResize = (direction: string) => (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    void (async () => {
      try {
        const { getCurrentWindow } = await import('@tauri-apps/api/window');
        await getCurrentWindow().startResizeDragging(
          direction as Parameters<ReturnType<typeof getCurrentWindow>['startResizeDragging']>[0],
        );
      } catch { /* 非 Tauri 环境忽略 */ }
    })();
  };
  const onMouseLeave = () => {
    mouseInsideRef.current = false;
    outsideSinceRef.current = performance.now();
    // 已吸附贴边：移开一小会儿自动再藏；路过误触可由
    // 重新进入取消（onMouseEnter 清计时）。
    if (dockRef.current && !tuckedRef.current) {
      window.clearTimeout(tuckTimerRef.current);
      tuckTimerRef.current = window.setTimeout(() => {
        tuckRef.current?.();
      }, TUCK_AFTER_LEAVE_MS);
    }
  };

  const control = async (action: string) => {
    try {
      const { emit } = await import('@tauri-apps/api/event');
      await emit('mini-control', action);
    } catch { /* 非 Tauri 环境忽略 */ }
  };

  const close = async () => {
    // 先通知主窗口同步开关状态，再自行隐藏——不等主窗口
    // 回调 set_mini_player(false)，关窗不依赖接入方实现。
    await control('close');
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('set_mini_player', { enabled: false });
    } catch { /* 非 Tauri 环境忽略 */ }
  };

  const data = update?.data;
  const duration = Math.max(0, data?.duration ?? 0);
  const pushed = data
    ? data.currentTime + (data.playing ? Math.max(0, nowMs - (update?.at ?? nowMs)) / 1000 : 0)
    : 0;
  const position = scrub ?? Math.min(pushed, duration > 0 ? duration : pushed);
  const volume = volDrag ?? clamp01(data?.volume ?? 0);
  const cover = data?.cover ?? '';
  const accent = normalizeAccentColor(data?.accent);
  const coverBroken = cover !== '' && brokenCover === cover;

  const emitSeek = (sec: number) => {
    scrubbingRef.current = false;
    setScrub(sec);
    void control(`seek:${sec.toFixed(2)}`);
    // 兜底：主窗口若不持续推送，本地值别一直占着显示。
    setTimeout(() => {
      if (!scrubbingRef.current) setScrub(null);
    }, 2000);
  };

  const emitVolume = (v: number, force = false) => {
    const now = performance.now();
    // 拖动中节流到 50ms 一发（听感仍跟手），松手补发终值。
    if (!force && now - lastVolEmitRef.current < 50) return;
    lastVolEmitRef.current = now;
    void control(`volume:${clamp01(v).toFixed(3)}`);
  };

  const toggleMute = () => {
    if (volume > 0) {
      preMuteRef.current = volume;
      setVolDrag(0);
      emitVolume(0, true);
    } else {
      const v = preMuteRef.current > 0 ? preMuteRef.current : 0.5;
      setVolDrag(v);
      emitVolume(v, true);
    }
    setTimeout(() => {
      if (!volDraggingRef.current) setVolDrag(null);
    }, 2000);
  };

  const progressPct = duration > 0 ? clamp01(position / duration) * 100 : 0;

  // 拖动：裸 data-tauri-drag-region 只认直接点中的元素本身，
  // 不继承给子元素（Tauri 2 行为，同桌面歌词窗先例）。所以
  // 每个非交互元素（歌名/歌手/主区/控制行/进度行/时间/角落）
  // 都要自己带属性，否则占窗口大半面积的区域拖不动；按钮与
  // 滑杆不带，点它们时 target 是按钮/滑杆本身，不触发拖动。
  return (
    <div
      className={`mini-card${tuckedEdge ? ` mini-tucked mini-tucked-${tuckedEdge}` : ''}`}
      data-tauri-drag-region
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      style={{ '--mini-accent': accent } as CSSProperties}
    >
      {/* 藏进边缘后露在外面的箭头：碰到露边或点箭头展开整窗，箭头指向
          屏幕内侧（贴左箭头朝右，余类推）。 */}
      {tuckedEdge && (
        <button
          className="mini-edge-arrow" onClick={expandFromTuck}
          title="展开迷你播放器" aria-label="展开迷你播放器"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none"
            stroke="currentColor" strokeWidth="2.5"
            strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
            style={{
              transform: `rotate(${{ left: 0, right: 180, top: 90, bottom: -90 }[tuckedEdge]}deg)`,
            }}
          >
            <path d="M9 5l7 7-7 7" />
          </svg>
        </button>
      )}
      {/* 边缘拉伸把手：四边+四角，缩进时不渲染（只留箭头）。 */}
      {!tuckedEdge && ([
        'North', 'South', 'West', 'East',
        'NorthWest', 'NorthEast', 'SouthWest', 'SouthEast',
      ] as const).map((dir) => (
        <span
          key={dir}
          className={`mini-resize mini-resize-${dir.toLowerCase()}`}
          onPointerDown={startResize(dir)}
          aria-hidden="true"
        />
      ))}
      <div className="mini-cover" data-tauri-drag-region>
        {cover && !coverBroken ? (
          <img src={cover} alt="" draggable={false} onError={() => setBrokenCover(cover)} />
        ) : (
          <span className="mini-cover-ph"><IconNote /></span>
        )}
      </div>
      <div className="mini-main" data-tauri-drag-region>
        <div className="mini-meta" data-tauri-drag-region>
          <div className="mini-title" data-tauri-drag-region title={data?.title ?? ''}>
            {data?.title || '未在播放'}
          </div>
          <div className="mini-artist" data-tauri-drag-region title={data?.artist ?? ''}>
            {data?.artist || '—'}
          </div>
        </div>
        <div className="mini-controls" data-tauri-drag-region>
          <button
            className="mini-btn" {...pressHandlers(() => void control('prev'))}
            title="上一首" aria-label="上一首"
          >
            <IconPrev />
          </button>
          <button
            className="mini-btn mini-play" onClick={() => void control('toggle')}
            title={playing ? '暂停' : '播放'} aria-label={playing ? '暂停' : '播放'}
          >
            {playing ? <IconPause /> : <IconPlay />}
          </button>
          <button
            className="mini-btn" {...pressHandlers(() => void control('next'))}
            title="下一首" aria-label="下一首"
          >
            <IconNext />
          </button>
          <span className="mini-volume" data-tauri-drag-region>
            <button
              className="mini-btn mini-vol-btn" onClick={toggleMute}
              title={volume > 0 ? '静音' : '取消静音'}
              aria-label={volume > 0 ? '静音' : '取消静音'}
            >
              <IconVolume muted={volume <= 0} />
            </button>
            <input
              className="mini-range mini-vol-range"
              type="range" min={0} max={1} step={0.01} value={volume}
              style={{ '--mini-fill': `${volume * 100}%` } as CSSProperties}
              onChange={(e) => {
                const v = parseFloat(e.target.value);
                setVolDrag(v);
                emitVolume(v);
              }}
              onPointerDown={() => { volDraggingRef.current = true; }}
              onPointerUp={(e) => {
                volDraggingRef.current = false;
                emitVolume(parseFloat((e.target as HTMLInputElement).value), true);
              }}
              onPointerCancel={() => { volDraggingRef.current = false; }}
              title={`音量 ${Math.round(volume * 100)}%`}
              aria-label="音量"
            />
          </span>
        </div>
        <div className="mini-progress" data-tauri-drag-region>
          <span className="mini-time" data-tauri-drag-region>{fmt(position)}</span>
          <input
            className="mini-range mini-progress-range"
            type="range" min={0} max={duration > 0 ? duration : 0} step={0.1}
            value={Math.min(position, duration > 0 ? duration : position)}
            disabled={duration <= 0}
            style={{ '--mini-fill': `${progressPct}%` } as CSSProperties}
            onChange={(e) => {
              scrubbingRef.current = true;
              setScrub(parseFloat(e.target.value));
            }}
            onPointerUp={(e) => {
              if (scrubbingRef.current) {
                emitSeek(parseFloat((e.target as HTMLInputElement).value));
              }
            }}
            onPointerCancel={() => {
              scrubbingRef.current = false;
              setScrub(null);
            }}
            onKeyUp={(e) => {
              if (scrubbingRef.current) {
                emitSeek(parseFloat((e.target as HTMLInputElement).value));
              }
            }}
            aria-label="播放进度"
          />
          <span className="mini-time" data-tauri-drag-region>{fmt(duration)}</span>
        </div>
      </div>
      <div className="mini-corner" data-tauri-drag-region>
        {/* 桌面歌词开关（captain 2026-12-16 问迷你开关呢）：
            状态随 mini-update 同步，点击发 mini-control 回
            主窗走 setDesktopLyric，与播放栏同一状态。 */}
        <button
          className={`mini-btn mini-corner-btn mini-lyric-btn${data?.desktopLyric ? ' mini-lyric-active' : ''}`}
          onClick={() => void control('toggle-desktop-lyric')}
          aria-pressed={!!data?.desktopLyric}
          title={data?.desktopLyric ? '桌面歌词已开，点击关闭' : '打开桌面歌词'}
          aria-label={data?.desktopLyric ? '关闭桌面歌词' : '打开桌面歌词'}
        >
          词
        </button>
        {/* 桌面歌词锁定/解锁（captain 2026-12-16 要）：状态随
            mini-update 同步，点击发 mini-control 回主窗走
            setDesktopLyricLocked，与设置页/托盘同一状态。 */}
        <button
          className="mini-btn mini-corner-btn"
          onClick={() => void control('toggle-desktop-lyric-lock')}
          aria-pressed={!!data?.desktopLyricLocked}
          title={data?.desktopLyricLocked ? '桌面歌词已锁定（鼠标穿透），点击解锁' : '锁定桌面歌词（鼠标穿透）'}
          aria-label={data?.desktopLyricLocked ? '解锁桌面歌词' : '锁定桌面歌词'}
        >
          <LockIcon locked={!!data?.desktopLyricLocked} size={15} />
        </button>
        <button
          className="mini-btn mini-corner-btn" onClick={() => void control('expand')}
          title="展开主窗口" aria-label="展开主窗口"
        >
          <IconExpand />
        </button>
        <button
          className="mini-btn mini-corner-btn" onClick={() => void close()}
          title="关闭迷你播放器" aria-label="关闭迷你播放器"
        >
          <IconClose />
        </button>
      </div>
    </div>
  );
}
