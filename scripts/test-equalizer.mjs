// 均衡器纯逻辑测试：预设、钳制、存档解析、平直判断。
// 跑法：node scripts/test-equalizer.mjs
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

execFileSync(process.execPath, ['node_modules/typescript/bin/tsc',
  'src/lib/equalizer.ts',
  '--outDir', path.join(os.tmpdir(), 'equalizer-out'),
  '--module', 'esnext',
  '--target', 'es2020',
  '--moduleResolution', 'bundler',
  '--skipLibCheck',
  '--ignoreConfig',
], { stdio: 'inherit' });

const { EQ_FREQUENCIES, EQ_PRESETS, clampGain, normalizeGains, parseEqGains, isFlatGains, presetGains } =
  await import(pathToFileURL(path.join(os.tmpdir(), 'equalizer-out', 'equalizer.js')).href);

let failures = 0;
function check(cond, msg) {
  if (!cond) { failures++; console.error('FAIL:', msg); }
  else console.log('ok:', msg);
}

check(EQ_FREQUENCIES.length === 10, '10 段频点');
check(EQ_PRESETS.every((p) => p.gains.length === 10), '预设都是 10 段');
check(isFlatGains(presetGains('flat')), '平直预设全零');
check(!isFlatGains(presetGains('bass')), '低音预设非平直');
check(presetGains('不存在').every((g) => g === 0), '未知预设回平直');
check(clampGain(99) === 12 && clampGain(-99) === -12 && clampGain(NaN) === 0, '增益钳制');
check(normalizeGains([1, 2]).length === 10, '短数组补齐 10 段');
check(parseEqGains('[7,6,5,3,1,0,0,0,0,0]')[0] === 7, '存档解析');
check(parseEqGains('损坏').every((g) => g === 0), '损坏存档回平直');
check(parseEqGains(undefined).every((g) => g === 0), '无存档回平直');

if (failures > 0) {
  console.error(`${failures} 项失败`);
  process.exit(1);
}
console.log('全部通过');
