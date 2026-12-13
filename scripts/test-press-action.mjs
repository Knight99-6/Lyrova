// 上下首首次点击失灵回归（captain 实报：进出窗口后首次点
// 上一首/下一首有概率失灵、第二次才行）：
// 1) pressHandlers 按下即执行、鼠标 click 不重复、键盘 click
//    照常、右键不触发；
// 2) 四处上下首按钮都接 pressHandlers，不再裸 onClick；
// 3) 全屏菜单进出歌词页关干净，overlay 不吃首次点击；
// 4) Rust 边框重申同值跳过，不再每次 focus 动窗口吞 click。
// 跑法：node scripts/test-press-action.mjs
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';

execFileSync(process.execPath, ['node_modules/typescript/bin/tsc',
  'src/lib/pressAction.ts',
  '--outDir', path.join(os.tmpdir(), 'press-action-out'),
  '--module', 'esnext',
  '--target', 'es2020',
  '--moduleResolution', 'bundler',
  '--skipLibCheck',
  '--ignoreConfig',
], { stdio: 'inherit' });

const { pressHandlers } = await import(pathToFileURL(path.join(os.tmpdir(), 'press-action-out', 'pressAction.js')).href);

let failures = 0;
function check(cond, msg) {
  if (!cond) { failures++; console.error('FAIL:', msg); }
  else console.log('ok:', msg);
}

// 鼠标完整点击：按下执行一次，抬起的 click 不连切第二首
{
  let n = 0;
  const h = pressHandlers(() => n++);
  h.onPointerDown({ button: 0 });
  check(n === 1, '左键按下立即执行（不等抬起，click 被吞也不丢）');
  h.onClick({ detail: 1 });
  check(n === 1, '鼠标 click 不重复执行');
  h.onPointerDown({ button: 0 });
  h.onClick({ detail: 2 });
  check(n === 2, '第二次点击再执行一次');
}
// click 被窗口动作吞掉（只有按下、没有 click）：已生效
{
  let n = 0;
  const h = pressHandlers(() => n++);
  h.onPointerDown({ button: 0 });
  check(n === 1, '只有按下没有 click 也生效');
}
// 键盘 Enter/空格激活：没有 pointerdown，click detail=0
{
  let n = 0;
  const h = pressHandlers(() => n++);
  h.onClick({ detail: 0 });
  check(n === 1, '键盘激活 click 照常执行');
}
// 右键/中键按下不切歌
{
  let n = 0;
  const h = pressHandlers(() => n++);
  h.onPointerDown({ button: 2 });
  h.onPointerDown({ button: 1 });
  check(n === 0, '右键/中键按下不触发');
}

// 四处上下首接线：播放栏/全屏/迷你/桌面歌词工具条
const wiring = [
  ['src/components/PlayerBar.tsx', '播放栏'],
  ['src/components/FullscreenPlayer.tsx', '全屏歌词'],
  ['src/components/MiniPlayer.tsx', '迷你栏'],
  ['src/components/DesktopLyric.tsx', '桌面歌词工具条'],
];
for (const [path, label] of wiring) {
  const src = readFileSync(path, 'utf8');
  check(src.includes("from '../lib/pressAction'"), `${label} 引入 pressHandlers`);
  check((src.match(/pressHandlers\(/g) || []).length >= 2, `${label} 上下首两按钮都按下即生效`);
  check(!/onClick=\{\(\) => (void )?(p\.prev|p\.next|control\('(prev|next)'\))/.test(src),
    `${label} 上下首不再裸 onClick`);
}

// 全屏菜单进出关干净：effect 里 closeMenus 全关，不只关队列
const fsTsx = readFileSync('src/components/FullscreenPlayer.tsx', 'utf8');
check(/useEffect\(\(\) => \{\s*if \(p\.fullscreen\) setChromeHidden\(false\);[\s\S]*?closeMenus\(\);[\s\S]*?\}, \[p\.fullscreen\]\)/.test(fsTsx),
  '进出歌词页关全部菜单，overlay 不吃首次点击');

// Rust 边框重申同值跳过（set_shadow 无条件重置缩放区吞 click）
const mainRs = readFileSync('src-tauri/src/main.rs', 'utf8');
check(mainRs.includes('if window.is_decorated().ok() == Some(decorated)'),
  '边框已是目标状态跳过重申');
check(mainRs.indexOf('is_decorated().ok() == Some(decorated)')
  < mainRs.indexOf('let _ = window.set_shadow(decorated);'),
  '跳过判断在 set_shadow 之前');

// 上一首永远回上一首（captain 实报点两次才有效：旧规则播过
// 3 秒先重播本首，间隔点永远回不去，后台任务栏看不见进度
// 归零像失灵）
const playerTsx = readFileSync('src/lib/player.tsx', 'utf8');
check(!/currentTime\) > 3/.test(playerTsx), '上一首不再播过3秒先重播本首');
check(/const prev = useCallback\(async \(\) => \{[\s\S]*?await playAt\(\(base - 1 \+ s\.queue\.length\) % s\.queue\.length\);/.test(playerTsx),
  '上一首直接退一首');

if (failures > 0) {
  console.error(`${failures} 个失败`);
  process.exit(1);
}
console.log('全部通过');
