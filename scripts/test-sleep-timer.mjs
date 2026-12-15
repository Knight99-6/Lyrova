// 睡眠定时纯逻辑测试：剩余时间、格式化、淡出比例。
// 跑法：node scripts/test-sleep-timer.mjs
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

execFileSync(process.execPath, ['node_modules/typescript/bin/tsc',
  'src/lib/sleepTimer.ts',
  '--outDir', path.join(os.tmpdir(), 'sleep-timer-out'),
  '--module', 'esnext',
  '--target', 'es2020',
  '--moduleResolution', 'bundler',
  '--skipLibCheck',
  '--ignoreConfig',
], { stdio: 'inherit' });

const { SLEEP_OFF, sleepForMinutes, sleepRemainingMs, formatSleepRemaining, sleepFadeRatio,
  BEDTIME_MINUTE_OPTIONS, bedtimeFadeRatio, bedtimeDimRatio, BEDTIME_DIM_MAX, sleepVolumeRatio } =
  await import(pathToFileURL(path.join(os.tmpdir(), 'sleep-timer-out', 'sleepTimer.js')).href);

let failures = 0;
function check(cond, msg) {
  if (!cond) { failures++; console.error('FAIL:', msg); }
  else console.log('ok:', msg);
}

const now = 1_000_000;
const sleep = sleepForMinutes(15, now);
check(sleep.mode === 'minutes' && sleep.endsAt === now + 15 * 60_000, '15 分钟到期时刻');
check(sleepRemainingMs(sleep, now) === 15 * 60_000, '剩余时间');
check(sleepRemainingMs(sleep, now + 16 * 60_000) === 0, '过期剩余为 0');
check(sleepRemainingMs(SLEEP_OFF, now) === null, '关闭时无剩余');
check(sleepRemainingMs({ mode: 'song', endsAt: null }, now) === null, '播完模式无剩余');
check(formatSleepRemaining(15 * 60_000) === '15:00', '格式化 15:00');
check(formatSleepRemaining(61_000) === '1:01', '格式化 1:01');
check(formatSleepRemaining(500) === '0:01', '不足 1 秒向上取整');
check(sleepFadeRatio(61_000) === 1, '最后1分钟外比例 1');
check(sleepFadeRatio(30_000) === 0.5, '渐弱中点比例 0.5');
check(sleepFadeRatio(10_000) < 0.1, '最后10秒已很小');
check(sleepFadeRatio(0) === 0, '到期比例 0');

// 睡前模式（队列第 1 批）：选项/渐弱/变暗，原睡眠不变。
check(BEDTIME_MINUTE_OPTIONS.join(',') === '15,30,45,60', '睡前选项 15/30/45/60');
const bed = sleepForMinutes(30, now, true);
check(bed.bedtime === true && bed.totalMs === 30 * 60_000 && bed.endsAt === now + 30 * 60_000, '睡前状态带标记与总时长');
check(sleepForMinutes(30, now).bedtime === false, '原睡眠定时默认非睡前');
const total = 30 * 60_000;
check(bedtimeFadeRatio(total, total) === 1, '睡前开始音量不变');
check(bedtimeFadeRatio(total * 0.85, total) === 1, '睡前前 20% 保持原音量');
check(Math.abs(bedtimeFadeRatio(total * 0.4, total) - 0.5) < 1e-9, '睡前中段渐弱到一半');
check(bedtimeFadeRatio(0, total) === 0, '睡前到期音量 0');
check(bedtimeDimRatio(total, total) === 0, '睡前开始不变暗');
check(Math.abs(bedtimeDimRatio(total / 2, total) - BEDTIME_DIM_MAX / 2) < 1e-9, '睡前过半变暗一半');
check(bedtimeDimRatio(0, total) === BEDTIME_DIM_MAX && BEDTIME_DIM_MAX < 1, '睡前到期变暗封顶不全黑');
check(sleepVolumeRatio(bed, total * 0.4) === bedtimeFadeRatio(total * 0.4, total), '睡前音量走渐弱');
check(sleepVolumeRatio(sleep, 30_000) === 0.5, '原睡眠最后1分钟渐弱');
check(sleepVolumeRatio(sleep, total * 0.4) === 1, '原睡眠中段不渐弱（不破坏原行为）');

// 睡前渐暗覆盖装饰层（层序证明，防以后改 CSS 回归）：
// 遮罩 z 高于装饰/花瓣/歌词，低于顶栏控件，pointer-events
// none 不挡操作；JSX 里遮罩在装饰组件之后渲染。
{
  const { readFileSync } = await import('node:fs');
  const css = readFileSync('src/index.css', 'utf8');
  const zOf = (selector) => {
    const m = css.match(new RegExp(`${selector.replace(/[.*+?^${'{}'}()|[\\]\\\\]/g, '\\$&')}\\s*\\{[^}]*z-index:\\s*(\\d+)`));
    return m ? Number(m[1]) : null;
  };
  const dimZ = zOf('.fs-bedtime-dim');
  check(dimZ !== null && dimZ > zOf('.fs-decor'), `睡前遮罩 z=${dimZ} 盖住装饰层 z=${zOf('.fs-decor')}，装饰一起渐暗`);
  check(dimZ > zOf('.fs-petals'), '睡前遮罩盖住落樱粒子层');
  check(/\.fs-bedtime-dim\s*\{[^}]*pointer-events:\s*none/.test(css), '睡前遮罩不挡点击');
  check(/\.fullscreen \.fs-top[^{]*\{[^}]*z-index:\s*70/.test(css) && dimZ < 70, '顶栏控件在遮罩之上睡前仍可操作');
  const fsx = readFileSync('src/components/FullscreenPlayer.tsx', 'utf8');
  check(fsx.indexOf('<FullscreenDecor') >= 0
    && fsx.indexOf('fs-bedtime-dim') > fsx.indexOf('<FullscreenDecor'),
  '遮罩 JSX 在装饰组件之后渲染');
}

if (failures > 0) {
  console.error(`${failures} 项失败`);
  process.exit(1);
}
console.log('全部通过');
