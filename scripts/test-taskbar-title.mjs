// 任务栏显示歌曲歌手断言：标题拼法（歌名在前、暂停前缀、
// 没歌恢复 Lyrova）+ 前端切歌/播放暂停推送 + Rust 同步
// 主窗口标题与托盘悬停提示、命令已注册。
import { readFileSync } from 'node:fs';

let failures = 0;
function check(cond, msg) {
  if (!cond) { failures++; console.error('FAIL:', msg); }
}

// 纯函数逻辑镜像（与 src/lib/taskbarTitle.ts 同步维护）
function taskbarTitle(song, playing) {
  const name = (song?.name ?? '').trim();
  if (!name) return 'Lyrova';
  const artist = (song?.artist ?? '').trim();
  const base = artist ? `${name} - ${artist} · Lyrova` : `${name} · Lyrova`;
  return playing ? base : `⏸ ${base}`;
}

check(taskbarTitle({ name: '给未来的自己', artist: '梁静茹' }, true) === '给未来的自己 - 梁静茹 · Lyrova',
  '播放中：歌名 - 歌手 · Lyrova');
check(taskbarTitle({ name: '给未来的自己', artist: '梁静茹' }, false) === '⏸ 给未来的自己 - 梁静茹 · Lyrova',
  '暂停加 ⏸ 前缀');
check(taskbarTitle({ name: '纯音乐', artist: '' }, true) === '纯音乐 · Lyrova',
  '没歌手只显歌名，不留空横线');
check(taskbarTitle({ name: '  宁夏 ', artist: ' 梁静茹 ' }, true) === '宁夏 - 梁静茹 · Lyrova',
  '首尾空白裁掉');
check(taskbarTitle(null, true) === 'Lyrova', '没歌恢复 Lyrova');
check(taskbarTitle({ name: '  ', artist: '梁静茹' }, false) === 'Lyrova',
  '歌名为空恢复 Lyrova，不显暂停前缀');

const lib = readFileSync('src/lib/taskbarTitle.ts', 'utf8');
check(lib.includes('export function taskbarTitle'), '纯函数在 taskbarTitle.ts');
check(lib.includes('⏸'), '暂停前缀与镜像一致');

const player = readFileSync('src/lib/player.tsx', 'utf8');
check(player.includes("from './taskbarTitle'"), 'player 引入 taskbarTitle');
check(player.includes("invoke('set_taskbar_title'"), 'player 推送 set_taskbar_title');
check(player.includes('taskbarTitle(state.current, state.playing)'),
  '标题由当前歌+播放状态拼');
check(/\[state\.current\?\.id, state\.current\?\.name, state\.current\?\.artist, state\.playing\]/.test(player),
  '切歌/改名/播放暂停都触发推送');

const rs = readFileSync('src-tauri/src/main.rs', 'utf8');
check(rs.includes('fn set_taskbar_title'), 'Rust 有 set_taskbar_title 命令');
check(rs.includes('window.set_title(&title)'), 'Rust 设置主窗口标题（任务栏按钮文字来源）');
check(rs.includes('tray_by_id("main-tray")'), 'Rust 找到主托盘');
check(rs.includes('set_tooltip(Some(&title))'), '托盘悬停提示同步歌名歌手');
check(rs.includes('set_taskbar_title,'), '命令已注册进 invoke_handler');

if (failures) { console.error(`${failures} 项失败`); process.exit(1); }
console.log('taskbar-title OK');
