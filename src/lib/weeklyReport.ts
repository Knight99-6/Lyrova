// 听歌周报（captain 批准队列第 1 批）：数据来自 sidecar
// /api/history/weekly——播放历史表每次播放都落一行，
// 按最近 7 天聚合真实播放次数。实际听了多久没有记录
// （开始播放时就落库），时长只能按歌曲全长累计估算，
// 界面必须明说这个口径，不冒充真实听歌时长。
import type { Song } from './types';

export interface WeeklyTopSong extends Song {
  hash: string;
  plays: number;
  last_played_at: number;
}

export interface WeeklyTopArtist {
  artist: string;
  plays: number;
  songs: number;
}

export interface WeeklyDay {
  date: string; // YYYY-MM-DD（本机时区）
  plays: number;
}

export interface WeeklyReport {
  days: number;
  since: number; // unix 秒，统计窗口起点
  total_plays: number;
  distinct_songs: number;
  distinct_artists: number;
  // 按每次播放的歌曲全长累计的估算秒数（非真实收听时长）。
  estimated_seconds: number;
  top_songs: WeeklyTopSong[];
  top_artists: WeeklyTopArtist[];
  daily: WeeklyDay[];
}

export const WEEKLY_CALIBER_NOTE =
  '口径：最近 7 天的播放记录（每次点播/切到一首记 1 次）。'
  + '没有真实收听时长记录，时长是按歌曲全长累计的估算，没听完也会算整首，仅供参考。';

// 估算时长文案：X 小时 Y 分钟 / Y 分钟 / 不足 1 分钟。
export function formatEstimatedDuration(totalSec: number): string {
  if (!(totalSec > 0)) return '0 分钟';
  const minutes = Math.round(totalSec / 60);
  if (minutes < 1) return '不足 1 分钟';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} 分钟`;
  return m === 0 ? `${h} 小时` : `${h} 小时 ${m} 分钟`;
}

// 最近 days 天的日期序列（含今天，本机时区），给每日柱状
// 补齐没听歌的日子（0 次也要占一格，不假装连续）。
export function weeklyDateSeries(days: number, now: Date): string[] {
  const out: string[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    out.push(`${d.getFullYear()}-${mm}-${dd}`);
  }
  return out;
}

// 听歌月报分享图（captain 批准）：最近 30 天聚合画成
// 1080x1350 PNG（canvas），口径同周报明说估算。
export function monthlyCaliberNote(): string {
  return '口径：最近 30 天播放记录；时长按歌曲全长累计估算，非真实收听时长。';
}
export function drawMonthlyReport(canvas: HTMLCanvasElement, r: WeeklyReport): void {
  canvas.width = 1080; canvas.height = 1350;
  const c = canvas.getContext('2d'); if (!c) return;
  const g = c.createLinearGradient(0, 0, 1080, 1350);
  g.addColorStop(0, '#171a2e'); g.addColorStop(1, '#2a1830');
  c.fillStyle = g; c.fillRect(0, 0, 1080, 1350);
  c.fillStyle = '#fff'; c.font = '700 72px sans-serif';
  c.fillText('听歌月报', 80, 140);
  c.font = '34px sans-serif'; c.fillStyle = 'rgba(255,255,255,.75)';
  c.fillText(`最近 30 天 · ${r.total_plays} 次播放 · ${r.distinct_songs} 首歌 · ${r.distinct_artists} 位歌手`, 80, 210);
  c.fillText(`估算时长 ${formatEstimatedDuration(r.estimated_seconds)}`, 80, 270);
  c.fillStyle = '#fff'; c.font = '700 44px sans-serif'; c.fillText('常听歌曲', 80, 380);
  c.font = '36px sans-serif';
  r.top_songs.slice(0, 5).forEach((s, i) => {
    c.fillText(`${i + 1}. ${s.name} — ${s.artist}（${s.plays} 次）`.slice(0, 34), 80, 450 + i * 64);
  });
  c.font = '700 44px sans-serif'; c.fillText('常听歌手', 80, 830);
  c.font = '36px sans-serif';
  r.top_artists.slice(0, 5).forEach((a, i) => {
    c.fillText(`${i + 1}. ${a.artist}（${a.plays} 次）`, 80, 900 + i * 64);
  });
  c.font = '26px sans-serif'; c.fillStyle = 'rgba(255,255,255,.6)';
  c.fillText(monthlyCaliberNote(), 80, 1280);
  c.fillText('Lyrova', 80, 1320);
}
