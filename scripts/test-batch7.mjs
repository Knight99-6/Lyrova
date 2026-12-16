// 第 7 批纯逻辑测试：拼图自选、专辑排序、队列拖拽、藏光标、
// 桌面多行窗尺寸、均衡按歌记忆归一化。
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const out = path.join(os.tmpdir(), 'batch7-out');
execFileSync(process.execPath, ['node_modules/typescript/bin/tsc',
  'src/lib/batch7.ts', 'src/lib/playlistCover.ts', 'src/lib/desktopLyricStyle.ts', 'src/lib/songMemory.ts',
  '--outDir', out, '--module', 'esnext', '--target', 'es2020',
  '--moduleResolution', 'bundler', '--skipLibCheck', '--ignoreConfig',
], { stdio: 'inherit' });
const imp = async (f) => import(pathToFileURL(path.join(out, f)).href);
const { sortAlbums, albumPublishTime, moveQueueItem, removeQueueItem, fsCursorShouldHide, FS_CURSOR_HIDE_MS } = await imp('batch7.js');
const { pickPlaylistCovers, parsePlaylistCoverSelection, togglePlaylistCoverSelection } = await imp('playlistCover.js');
const { dlWindowSize, parseDlStyle, dlStyleToSettings, normalizeDlStyle } = await imp('desktopLyricStyle.js');
const { normalizeSongMemory, songMemoryFromSettings, globalConfigToSettings } = await imp('songMemory.js');
let failures = 0;
const check = (c, m) => { if (!c) { failures++; console.error('FAIL:', m); } else console.log('ok:', m); };
const song = (id, cover) => ({ id, name: id, artist: '', album: '', duration: 1, cover });
const songs = [song('1','a'), song('2','b'), song('3','c'), song('4','d'), song('5','e')];
check(pickPlaylistCovers(songs, 4, ['5','3']).join() === 'e,c,a,b', '拼图自选优先按选序补齐');
check(pickPlaylistCovers(songs, 4, ['gone']).join() === 'a,b,c,d', '自选歌删了自动补齐');
check(parsePlaylistCoverSelection('["1","1","2"]').join() === '1,2', '自选解析去重');
check(parsePlaylistCoverSelection('坏').length === 0, '自选坏数据回空');
check(togglePlaylistCoverSelection(['1','2','3','4'], '5').length === 4, '拼图最多四首');
check(togglePlaylistCoverSelection(['1','2'], '1').join() === '2', '拼图取消勾选');
const alb = (name, time, tracks=1) => ({ id: name, name, cover:'', track_count: tracks, play_count:0, creator:'', description:'', source:'kugou', extra:{ publish_time: time } });
const albums = [alb('旧','2001-01-01', 5), alb('新','2024/06/01', 2), alb('无日期','', 9)];
check(sortAlbums(albums, 'newest').map((x)=>x.name).join() === '新,旧,无日期', '专辑最新优先无日期沉底');
check(sortAlbums(albums, 'oldest').map((x)=>x.name).join() === '旧,新,无日期', '专辑最早优先');
check(sortAlbums(albums, 'tracks')[0].name === '无日期', '专辑歌曲最多');
check(albumPublishTime(alb('x','2020')) === Date.UTC(2020,0,1), '纯年份可解析');
check(moveQueueItem(['a','b','c','d'], 1, 3, 0).queue.join() === 'd,a,b,c' && moveQueueItem(['a','b','c','d'], 1, 3, 0).index === 2, '拖拽跨当前歌 index 跟走');
check(moveQueueItem(['a','b','c'], 0, 0, 2).index === 2, '拖当前歌 index 跟歌');
check(moveQueueItem(['a','b','c'], 2, 0, 1).index === 2, '拖拽不影响后面当前歌');
check(removeQueueItem(['a','b','c','d'], 2, 0).queue.join() === 'b,c,d' && removeQueueItem(['a','b','c','d'], 2, 0).index === 1 && !removeQueueItem(['a','b','c','d'], 2, 0).removedCurrent, '移除当前歌之前的 index 跟住当前歌');
check(removeQueueItem(['a','b','c','d'], 1, 3).index === 1 && !removeQueueItem(['a','b','c','d'], 1, 3).removedCurrent, '移除当前歌之后的不动当前歌');
const dupA = { id: 'x' }; const dupB = { id: 'x' };
const dupRemoved = removeQueueItem([dupA, { id: 'y' }, dupB], 0, 2);
check(dupRemoved.queue.length === 2 && dupRemoved.queue[0] === dupA && !dupRemoved.removedCurrent, '同 id 重复只删点中的那份不连坐');
check(removeQueueItem(['a','b','c'], 1, 1).queue.join() === 'a,c' && removeQueueItem(['a','b','c'], 1, 1).index === 1 && removeQueueItem(['a','b','c'], 1, 1).removedCurrent, '移除当前歌 index 落到下一首');
check(removeQueueItem(['a','b','c'], 2, 2).index === 0 && removeQueueItem(['a','b','c'], 2, 2).removedCurrent, '移除最后一首当前歌回第一首');
check(removeQueueItem(['a'], 0, 0).queue.length === 0 && removeQueueItem(['a'], 0, 0).index === -1 && removeQueueItem(['a'], 0, 0).removedCurrent, '移除删空 index=-1');
check(removeQueueItem(['a','b'], 1, 9).queue.length === 2 && removeQueueItem(['a','b'], 1, -1).index === 1, '移除越界不动队列');
check(FS_CURSOR_HIDE_MS === 3000 && fsCursorShouldHide(0, 3000, false) && !fsCursorShouldHide(0, 2999, false) && !fsCursorShouldHide(0, 9999, true), '鼠标静止3秒藏菜单开不藏');
check(normalizeDlStyle({}).multiLine === false, '桌面多行默认关');
check(parseDlStyle({ desktop_lyric_multi_line: '1' }).multiLine === true, '桌面多行读设置');
check(dlStyleToSettings(normalizeDlStyle({ multiLine: true })).desktop_lyric_multi_line === '1', '桌面多行存设置');
check(dlWindowSize('minimal', 34, 16, 0, 0, 1, true).height > dlWindowSize('minimal', 34).height, '多行横排窗更高');
check(dlWindowSize('vertical', 34, 16, 0, 0, 1, true).width > dlWindowSize('vertical', 34).width, '多行竖排窗更宽');
const mem = normalizeSongMemory({ eqPreset: 'bass', eqGains: [7,6,5,3,1,0,0,0,0,99] });
check(mem.eqPreset === 'bass' && mem.eqGains[9] === 12, '均衡按歌归一化钳制');
check(normalizeSongMemory({ eqPreset: '不存在' }).eqPreset === 'flat', '均衡坏预设回平直');
const fromSettings = songMemoryFromSettings({ eq_preset: 'pop', eq_gains: '[-1,2,4,3,0,-1,-1,1,3,4]' });
check(fromSettings.eqPreset === 'pop' && fromSettings.eqGains[2] === 4, '全局均衡进配置');
check(globalConfigToSettings(fromSettings).eq_preset === 'pop', '全局均衡落设置');
const views = fs.readFileSync('src/components/Views.tsx', 'utf8');
const queue = fs.readFileSync('src/components/QueuePanel.tsx', 'utf8');
const fsx = fs.readFileSync('src/components/FullscreenPlayer.tsx', 'utf8');
const dl = fs.readFileSync('src/components/DesktopLyric.tsx', 'utf8');
const player = fs.readFileSync('src/lib/player.tsx', 'utf8');
check(views.includes('拼图封面选四首') && views.includes('sortAlbums(albums, albumSort)'), '拼图自选+歌手排序接线');
const queueCss = fs.readFileSync('src/index.css', 'utf8');
check(queue.includes('pb-queue-meta') && queue.includes('pb-queue-actions')
  && queueCss.includes('width: min(640px') && queueCss.includes('width: min(600px')
  && queueCss.includes('flex: 1 1 240px') && queueCss.includes('.pb-queue-actions { display: flex'),
  '播放列表面板加宽+歌名歌手两行+按钮组换行（播放栏/全屏共用）');
check(queue.includes('PlayNextButton song={s} compact') && queue.includes('⊘')
  && queue.includes('AddToPlaylistButton') && queue.includes('DownloadButton')
  && queue.includes('toggleFavorite') && queue.includes('markDisliked(s)'),
  '队列功能按钮全保留：下一首/不感兴趣图标化、加歌单/下载/喜欢/移除都在');
check(queue.includes('pb-queue-remove') && queue.includes('p.removeQueueAt(i)') && queue.includes('从播放列表移除'), '播放列表移除按钮接线（面板不关、不误触发点歌）');
check(player.includes('removeQueueAt') && player.includes('removeQueueItem(s.queue, s.index, removeAt)') && player.includes("playback_state: ''"), '移除逻辑在 player：按位置删、删空清恢复存档');
check(queue.includes('reorderQueue') && queue.includes('onPointerDown') && queue.includes('data-queue-index') && !queue.includes('onDragStart'), '队列拖拽 pointer 接线（不用 HTML5 draggable，Tauri 会吞）');
check(fsx.includes('fs-cursor-hidden') && fsx.includes('wakeCursor'), '全屏藏光标接线');
check(dl.includes('contextPrev') && dl.includes('contextNext'), '桌面多行接线');
check(dl.includes("control('multi-line')") && dl.includes('toggleMultiLine') && dl.includes('>行</button>'), '桌面工具条多行开关按钮');
check(player.includes("case 'multi-line': setDesktopLyricStyle({ multiLine: !desktopLyricStyleRef.current.multiLine })"), '主窗口处理工具条多行开关');
check(player.includes('eqGainsRef.current = c.eqGains') && player.includes('recordCovered({ eqPreset: preset'), '均衡按歌套用+记录接线');
if (failures) { console.error(`${failures} 项失败`); process.exit(1); }
console.log('全部通过');
