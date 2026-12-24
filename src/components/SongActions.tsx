import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { usePlayer } from '../lib/player';
import type { LocalPlaylist, Song } from '../lib/types';

// 歌曲行功能按钮（下一首播放/下载/加入本地歌单）：歌曲列表与播放列表
// 面板共用同一套（captain 定播放列表加歌曲行功能按钮），
// 不各写一份漂移。

const DOWNLOAD_DONE = ['done', 'completed', 'complete', 'success', 'finished', 'ok'];
const DOWNLOAD_FAILED = ['failed', 'fail', 'error', 'cancelled', 'canceled'];

// 下载按钮：POST 起任务后每 1.5 秒轮询到终态，完成显示落盘
// 路径、失败显示原因；最多轮询约 5 分钟，超时如实说还没好
// （任务可能还在后台跑），不假装失败。音质用当前选的档位，
// auto 由后端解析。
export function DownloadButton({ song }: { song: Song }) {
  const p = usePlayer();
  const [state, setState] = useState<'idle' | 'busy' | 'done' | 'error'>('idle');
  const [msg, setMsg] = useState('');
  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => { aliveRef.current = false; };
  }, []);

  const run = async () => {
    if (state === 'busy') return;
    setState('busy');
    setMsg('');
    try {
      const jobId = await api.download(song, p.quality);
      for (let i = 0; i < 200; i += 1) {
        await new Promise((r) => setTimeout(r, 1500));
        if (!aliveRef.current) return;
        const st = await api.downloadStatus(jobId);
        const status = (st.status || '').toLowerCase();
        if (DOWNLOAD_DONE.includes(status)) {
          setState('done');
          setMsg(st.path || '已下载');
          return;
        }
        if (DOWNLOAD_FAILED.includes(status)) {
          setState('error');
          setMsg(st.error || '下载失败');
          return;
        }
      }
      setState('error');
      setMsg('下载超时（约 5 分钟还没完成，任务可能还在后台）');
    } catch (e) {
      if (!aliveRef.current) return;
      setState('error');
      setMsg(e instanceof Error ? e.message : '下载失败');
    }
  };

  return (
    <>
      {msg && (
        <span className={`dl-msg ${state === 'error' ? 'dl-error' : ''}`} title={msg}>
          {state === 'done' ? `已下载：${msg}` : msg}
        </span>
      )}
      <button
        className="icon-btn sm"
        disabled={state === 'busy'}
        title={state === 'busy' ? '下载中…' : state === 'done' ? `已下载：${msg}` : '下载到本地'}
        onClick={(e) => { e.stopPropagation(); void run(); }}
      >
        {state === 'busy' ? '…' : state === 'done' ? '✓' : '⬇'}
      </button>
    </>
  );
}

// 「＋」加入本地歌单菜单：点开才拉歌单列表，可直接新建并加入。
export function AddToPlaylistButton({ song }: { song: Song }) {
  const [open, setOpen] = useState(false);
  const [playlists, setPlaylists] = useState<LocalPlaylist[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [newName, setNewName] = useState('');

  const toggle = () => {
    if (open) { setOpen(false); return; }
    setOpen(true);
    setMsg('');
    setError('');
    setLoading(true);
    void api.localPlaylists()
      .then(setPlaylists)
      .catch((e) => setError(e instanceof Error ? e.message : '本地歌单加载失败'))
      .finally(() => setLoading(false));
  };

  const addTo = async (pl: LocalPlaylist) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await api.addLocalPlaylistItem(pl.id, song);
      setMsg(`已加入「${pl.name}」`);
      setTimeout(() => setOpen(false), 700);
    } catch (e) {
      setError(e instanceof Error ? e.message : '加入失败');
    } finally {
      setBusy(false);
    }
  };

  const createAndAdd = async () => {
    const name = newName.trim();
    if (!name || busy) return;
    setBusy(true);
    setError('');
    try {
      const created = await api.createLocalPlaylist(name);
      // 创建响应没带 id 时重拉列表按名字找，找不到就如实报错，
      // 不假装已加入。
      const pl = created ?? (await api.localPlaylists()).find((x) => x.name === name);
      if (!pl) throw new Error('歌单建好了但没拿到它的 id，去本地歌单页确认');
      setNewName('');
      await addTo(pl);
    } catch (e) {
      setError(e instanceof Error ? e.message : '新建歌单失败');
    } finally {
      setBusy(false);
    }
  };

  return (
    <span className="song-menu-wrap">
      <button
        className="icon-btn sm"
        title="加入本地歌单"
        onClick={(e) => { e.stopPropagation(); toggle(); }}
      >
        ＋
      </button>
      {open && (
        <>
          <div className="pb-quality-overlay" onClick={(e) => { e.stopPropagation(); setOpen(false); }} />
          <div className="song-menu" onClick={(e) => e.stopPropagation()}>
            <div className="song-menu-head">
              <span className="song-menu-head-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="12" r="8.6" />
                  <path d="M4.6 7.7a8.6 8.6 0 0 1 3.8-3.5" stroke="#efa9ba" />
                  <path d="M14.8 7.6a5.1 5.1 0 1 1-6.9 6.2" opacity=".55" />
                  <circle cx="12" cy="12" r="1.9" />
                </svg>
              </span>
              <span>加入本地歌单</span>
            </div>
            {loading && <p className="hint small">加载中…</p>}
            {error && <p className="song-menu-error">{error}</p>}
            {msg && <p className="hint small">{msg}</p>}
            {!loading && playlists.length === 0 && !error && (
              <p className="hint small">还没有本地歌单，下面新建一个。</p>
            )}
            {playlists.map((pl) => (
              <button key={pl.id} className="song-menu-item" disabled={busy} onClick={() => void addTo(pl)}>
                <span className="song-menu-item-name">{pl.name}</span>
                {pl.track_count !== undefined && <span className="song-menu-item-count">{pl.track_count} 首</span>}
                <span className="song-menu-item-add" aria-hidden="true">＋</span>
              </button>
            ))}
            <div className="song-menu-create">
              <input
                value={newName}
                placeholder="新歌单名"
                onChange={(e) => setNewName(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') void createAndAdd(); }}
              />
              <button className="btn sm song-menu-create-btn" disabled={busy || !newName.trim()} onClick={() => void createAndAdd()}>
                新建
              </button>
            </div>
          </div>
        </>
      )}
    </span>
  );
}


// 「下一首」下一首播放：插到当前歌后面并锁定，当前歌播完
// 就播它（随机/单曲循环也先播它一次）。点完按钮短暂报
// 结果，不静默；选的就是当前歌如实说正在播。
export function PlayNextButton({ song, compact }: { song: Song; compact?: boolean }) {
  const p = usePlayer();
  const [msg, setMsg] = useState('');
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current);
  }, []);
  return (
    <button
      className={compact ? 'icon-btn sm' : 'btn ghost sm'}
      title={msg || `下一首播放「${song.name}」：当前歌播完就播它`}
      aria-label={`下一首播放「${song.name}」`}
      onClick={(e) => {
        e.stopPropagation();
        const ok = p.playNext(song);
        setMsg(ok ? '已设下一首' : '正在播这首');
        if (timerRef.current) clearTimeout(timerRef.current);
        timerRef.current = setTimeout(() => setMsg(''), 1800);
      }}
    >
      {compact ? (msg ? '✓' : '⏭') : (msg || '下一首')}
    </button>
  );
}
