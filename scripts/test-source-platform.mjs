// 补播来源标注测试：补播标「平台补播」，平台直取只标平台名，
// 酷狗直取/缓存/本地（无 source_platform）不标。
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';

execFileSync(process.execPath, ['node_modules/typescript/bin/tsc',
  'src/lib/sourcePlatform.ts',
  '--outDir', path.join(os.tmpdir(), 'source-platform-out'),
  '--module', 'esnext',
  '--target', 'es2020',
  '--moduleResolution', 'bundler',
  '--skipLibCheck',
  '--ignoreConfig',
], { stdio: 'inherit' });

const { sourcePlatformLabel } = await import(pathToFileURL(path.join(os.tmpdir(), 'source-platform-out', 'sourcePlatform.js')).href);

let failures = 0;
function check(cond, msg) {
  if (!cond) { failures++; console.error('FAIL:', msg); }
  else console.log('ok:', msg);
}

for (const [platform, name] of [
  ['netease', '网易云'], ['qq', 'QQ音乐'], ['soda', '汽水'],
  ['bilibili', 'B站'], ['kuwo', '酷我'], ['bodian', '波点'],
]) {
  check(sourcePlatformLabel(platform, 'fallback') === `${name}补播`, `${platform} 补播标注`);
  check(sourcePlatformLabel(platform, 'platform') === name, `${platform} 直取只标平台名`);
}
check(sourcePlatformLabel('', '') === '', '酷狗直取不标');
check(sourcePlatformLabel(undefined, undefined) === '', '缓存/本地无来源不标');
check(sourcePlatformLabel('kugou', 'fallback') === '酷狗补播', '酷狗搜同版胜出标补播（酷狗不优先）');
check(sourcePlatformLabel('unknown', 'fallback') === '', '未知平台不标');

// 接线断言：后端回 source_kind、前端状态与播放栏小字都在。
const server = readFileSync('sidecar/server.go', 'utf8');
const multi = readFileSync('sidecar/multi.go', 'utf8');
check(server.includes('"source_kind": res.kind'), '后端回竞速胜出的 source_kind');
check(multi.includes('kind: "fallback"') && multi.includes('kind: "platform"'),
  '竞速区分搜同版补播与来源直取');
const player = readFileSync('src/lib/player.tsx', 'utf8');
check(player.includes('sourcePlatform: res.source_platform'), '取链结果进播放状态');
check(player.includes('pre.sourcePlatform = res.source_platform'), '预载来源随淡变切换');
const bar = readFileSync('src/components/PlayerBar.tsx', 'utf8');
check(bar.includes('pb-source-label'), '播放栏音质旁有来源小字');
const css = readFileSync('src/index.css', 'utf8');
check(/\.pb-source-label \{[^}]*width: 64px/.test(css), '来源小字固定宽不挤按钮');

if (failures) { console.error(`${failures} failures`); process.exit(1); }
console.log('source platform tests passed');
