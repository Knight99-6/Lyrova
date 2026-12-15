// 队列第 1 批测试：歌词海报/复制一句、听歌周报口径、
// 歌单智能封面纯逻辑 + 各入口接线断言。睡前模式与高潮
// 一键跳的纯逻辑在 test-sleep-timer / test-climax 里。
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';
import assert from 'node:assert';

function compile(file, outName) {
  const outDir = path.join(os.tmpdir(), outName);
  execFileSync(process.execPath, ['node_modules/typescript/bin/tsc',
    file,
    '--outDir', outDir,
    '--module', 'esnext',
    '--target', 'es2020',
    '--moduleResolution', 'bundler',
    '--skipLibCheck',
    '--ignoreConfig',
  ], { stdio: 'inherit' });
  return outDir;
}

const posterOut = compile('src/lib/lyricPoster.ts', 'lyric-poster-out');
const { formatLyricShare, posterFilename, wrapTextByMeasure, POSTER_WIDTH, POSTER_HEIGHT, loadPosterCover, posterCoverRetryUrl, drawLyricPoster } =
  await import(pathToFileURL(path.join(posterOut, 'lyricPoster.js')).href);

const weeklyOut = compile('src/lib/weeklyReport.ts', 'weekly-report-out');
const { WEEKLY_CALIBER_NOTE, formatEstimatedDuration, weeklyDateSeries } =
  await import(pathToFileURL(path.join(weeklyOut, 'weeklyReport.js')).href);

const coverOut = compile('src/lib/playlistCover.ts', 'playlist-cover-out');
const { pickPlaylistCovers } =
  await import(pathToFileURL(path.join(coverOut, 'playlistCover.js')).href);

let failures = 0;
function check(cond, msg) {
  if (!cond) { failures++; console.error('FAIL:', msg); }
  else console.log('ok:', msg);
}

// ---- 复制一句 / 海报文案 ----
check(formatLyricShare('我曾经跨过山和大海', '平凡之路', '朴树')
  === '我曾经跨过山和大海\n—— 《平凡之路》 朴树', '复制一句格式：歌词+出处');
check(formatLyricShare('只有歌词', '', '') === '只有歌词', '无歌名歌手只复制歌词');
check(posterFilename('朴树', '平凡之路') === '朴树 - 平凡之路 歌词海报.png', '海报文件名');
check(posterFilename('a/b', 'c:d') === 'a b - c d 歌词海报.png', '海报文件名清洗非法字符');
check(POSTER_WIDTH === 1080 && POSTER_HEIGHT === 1350, '海报竖版尺寸');

// 折行：假 measure 每字 10px，maxWidth 50 => 每行 5 字。
const measure = (s) => [...s].length * 10;
check(wrapTextByMeasure('一二三四五六七', 50, measure).join('|') === '一二三四五|六七', '中文逐字折行');
check(wrapTextByMeasure('短句', 500, measure).join('|') === '短句', '短句不折行');
check(wrapTextByMeasure('', 500, measure).length === 1, '空文本不崩');

// ---- 周报口径 ----
check(WEEKLY_CALIBER_NOTE.includes('估算') && WEEKLY_CALIBER_NOTE.includes('没有真实收听时长'),
  '周报口径明说时长是估算');
check(formatEstimatedDuration(0) === '0 分钟', '估算时长 0');
check(formatEstimatedDuration(20) === '不足 1 分钟', '估算时长不足 1 分钟');
check(formatEstimatedDuration(45 * 60) === '45 分钟', '估算时长分钟');
check(formatEstimatedDuration(90 * 60) === '1 小时 30 分钟', '估算时长小时+分钟');
check(formatEstimatedDuration(120 * 60) === '2 小时', '估算时长整小时');
const series = weeklyDateSeries(7, new Date(2026, 11, 15));
check(series.length === 7 && series[6] === '2026-12-15' && series[0] === '2026-12-09',
  '周报日期序列含今天共 7 天');

// ---- 智能封面选图 ----
const song = (cover) => ({ id: cover || 'x', name: '歌', artist: '歌手', album: '', duration: 0, cover });
check(pickPlaylistCovers([song('a'), song('b'), song('c'), song('d'), song('e')]).join() === 'a,b,c,d',
  '智能封面取前四张');
check(pickPlaylistCovers([song('a'), song('a'), song(''), song('b')]).join() === 'a,b',
  '智能封面去重跳空');
check(pickPlaylistCovers([]).length === 0, '空歌单无封面');
check(pickPlaylistCovers([song('a')]).join() === 'a', '只有一张封面');

// ---- 接线断言 ----
const fsx = readFileSync('src/components/FullscreenPlayer.tsx', 'utf8');
const views = readFileSync('src/components/Views.tsx', 'utf8');
const app = readFileSync('src/App.tsx', 'utf8');
const playerBar = readFileSync('src/components/PlayerBar.tsx', 'utf8');
const player = readFileSync('src/lib/player.tsx', 'utf8');
const api = readFileSync('src/lib/api.ts', 'utf8');
const server = readFileSync('sidecar/server.go', 'utf8');
const css = readFileSync('src/index.css', 'utf8');

// 1 歌词海报进全屏更多菜单（顶栏注册表，默认不钉顶栏）。
for (const id of ['poster', 'copyLine', 'climax']) {
  check(fsx.includes(`id: '${id}'`), `全屏顶栏注册 ${id}`);
  check(fsx.includes(`'${id}'`), `FS_TOPBAR_IDS 含 ${id}`);
}
check(fsx.includes("FS_TOPBAR_DEFAULT_PINNED = ['volume', 'desktopLyric', 'queue', 'layout', 'preset', 'export', 'colors', 'quality']"),
  '默认顶栏不变，新功能默认进更多菜单');
check(fsx.includes('歌词海报') && fsx.includes('保存 PNG') && fsx.includes('复制图片'), '海报菜单三动作');
check(fsx.includes('drawLyricPoster') && fsx.includes('savePosterPng') && fsx.includes('copyPngToClipboard'),
  '海报生成/保存/复制接线');
check(fsx.includes('decor: p.fullscreenDecor') && fsx.includes('带当前装饰'),
  '海报带当前装饰接线并明说');
// 海报装饰真版绘制：假 canvas 数 arc 调用，带装饰应明显
// 多于素心（雪/星河粒子走 decorDraw 同一份 DecorRenderer）。
{
  const fakeCanvas = () => {
    const counts = { arc: 0 };
    const ctx = new Proxy({}, {
      get: (_t, prop) => {
        if (prop === 'measureText') return (s) => ({ width: [...s].length * 10 });
        if (prop === 'createLinearGradient' || prop === 'createRadialGradient') {
          return () => ({ addColorStop: () => undefined });
        }
        return () => { if (prop === 'arc') counts.arc++; };
      },
      set: () => true,
    });
    return { canvas: { width: 0, height: 0, getContext: () => ctx }, counts };
  };
  const base = {
    line: '测试歌词一句', name: '歌', artist: '歌手', cover: null,
    primary: 'rgb(30,30,50)', dark: 'rgb(10,10,20)', accent: '#8fd0ff',
    fontFamily: 'sans-serif',
  };
  const plain = fakeCanvas();
  drawLyricPoster(plain.canvas, base);
  const decorated = fakeCanvas();
  drawLyricPoster(decorated.canvas, { ...base, decor: ['snow', 'galaxy'], decorScale: 1 });
  check(decorated.counts.arc > plain.counts.arc + 50,
    `海报带装饰真版绘制（arc ${plain.counts.arc}→${decorated.counts.arc}）`);
  const posterSrc = readFileSync('src/lib/lyricPoster.ts', 'utf8');
  check(posterSrc.includes("from './decorDraw.js'") && posterSrc.includes('new DecorRenderer'),
    '海报装饰走 decorDraw 共用真版不画简化版');
}
check(fsx.includes('复制图片失败'), '复制图片失败明说');
check(api.includes('/api/export-file'), '海报落盘走 export-file');
check(server.includes('"/api/export-file"'), 'sidecar 注册 export-file');

// 2 听歌周报页。
check(app.includes('听歌周报') && app.includes('WeeklyView'), '侧栏周报入口');
check(views.includes('WEEKLY_CALIBER_NOTE'), '周报页显口径');
check(views.includes('常听歌手') && views.includes('常听歌曲') && views.includes('播放次数'), '周报三块内容');
check(api.includes('/api/history/weekly'), '周报接口接线');
check(server.includes('"/api/history/weekly"'), 'sidecar 注册周报接口');

// 3 睡前模式入口与变暗。
check(playerBar.includes('睡前模式') && playerBar.includes('bedtime: true'), '播放栏睡前入口');
check(player.includes('sleepVolumeRatio'), '播放器音量走睡前渐弱分发');
check(fsx.includes('fs-bedtime-dim') && fsx.includes('bedtimeDimRatio'), '全屏睡前变暗接线');
check(css.includes('.fs-bedtime-dim'), '变暗遮罩样式');

// 4 智能封面。
check(views.includes('LocalPlaylistCover') && views.includes('pickPlaylistCovers'), '本地歌单智能封面接线');
check(css.includes('.lp-cover-grid'), '2x2 拼图样式');

// 5 复制一句。
check(fsx.includes('复制一句') && fsx.includes('copyTextToClipboard') && fsx.includes('formatLyricShare'),
  '复制一句接线');
check(fsx.includes('复制失败'), '复制一句失败明说');


// 6 海报封面取图（531 顺带修）：fetch blob 优先、失败重试、
// 退直载、全失败抛原因；全屏接线走 loadPosterCover。
assert.equal(posterCoverRetryUrl('http://x/api/cover?url=a', 0), 'http://x/api/cover?url=a');
assert.equal(posterCoverRetryUrl('http://x/api/cover?url=a', 1), 'http://x/api/cover?url=a&retry=1');
assert.equal(posterCoverRetryUrl('http://x/api/cover?url=a&retry=1', 1), 'http://x/api/cover?url=a&retry=1');
{
  const calls = [];
  const ok = await loadPosterCover('u', {
    fetchBlob: async (url) => { calls.push(url); if (calls.length === 1) throw new Error('代理 HTTP 502'); return new Blob(['x']); },
    imageFromBlob: async () => ({ img: 'blob-img', cleanup: () => {} }),
    imageFromUrl: async () => 'url-img',
  });
  assert.equal(ok.img, 'blob-img', 'fetch 重试成功用 blob 图');
  assert.equal(calls.length, 2, 'fetch 失败重试一次');
  const fallback = await loadPosterCover('u', {
    fetchBlob: async () => { throw new Error('代理 HTTP 403'); },
    imageFromBlob: async () => { throw new Error('不该走到'); },
    imageFromUrl: async () => 'url-img',
  });
  assert.equal(fallback.img, 'url-img', 'fetch 全失败退 crossOrigin 直载');
  await assert.rejects(loadPosterCover('u', {
    fetchBlob: async () => { throw new Error('代理 HTTP 403'); },
    imageFromBlob: async () => { throw new Error('不该走到'); },
    imageFromUrl: async () => { throw new Error('直载失败'); },
  }), /封面取图失败（代理 HTTP 403）/, '全失败抛明说原因');
}
check(fsx.includes('loadPosterCover'), '海报封面走 fetch 取图接线');
check(css.includes('播放栏优化（captain 定 531）'), '播放栏 531 样式');

assert.equal(failures, 0, `${failures} 项失败`);
console.log('test-batch1 OK');
