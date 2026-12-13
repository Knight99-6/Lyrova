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

const { SLEEP_OFF, sleepForMinutes, sleepRemainingMs, formatSleepRemaining, sleepFadeRatio } =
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
check(sleepFadeRatio(10_000) === 1, '淡出区外比例 1');
check(sleepFadeRatio(1500) === 0.5, '淡出中点比例 0.5');
check(sleepFadeRatio(0) === 0, '到期比例 0');

if (failures > 0) {
  console.error(`${failures} 项失败`);
  process.exit(1);
}
console.log('全部通过');
