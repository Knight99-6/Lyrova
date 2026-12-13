// 播放错误处理测试：play() 被新 load 打断的 AbortError 静默忽略，
// 真错误转中文、不泄漏英文原文，sidecar 中文说明原样保留。
// 跑法：node scripts/test-playback-error.mjs
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

execFileSync(process.execPath, ['node_modules/typescript/bin/tsc',
  'src/lib/playbackError.ts',
  '--outDir', path.join(os.tmpdir(), 'playback-error-out'),
  '--module', 'esnext',
  '--target', 'es2020',
  '--moduleResolution', 'bundler',
  '--skipLibCheck',
  '--ignoreConfig',
], { stdio: 'inherit' });

const { isInterruptedPlayError, playbackErrorMessage } = await import(pathToFileURL(path.join(os.tmpdir(), 'playback-error-out', 'playbackError.js')).href);

let failures = 0;
function check(cond, msg) {
  if (!cond) { failures++; console.error('FAIL:', msg); }
  else console.log('ok:', msg);
}

const interrupted = new Error('The play() request was interrupted by a new load request.');
interrupted.name = 'AbortError';
check(isInterruptedPlayError(interrupted) === true, 'AbortError 识别为打断，静默忽略');
check(
  isInterruptedPlayError(new Error('The play() request was interrupted by a new load request.')) === true,
  '只有英文 message 也识别为打断',
);
check(isInterruptedPlayError({ name: 'AbortError' }) === true, '非 Error 的 AbortError 对象也识别');
check(isInterruptedPlayError(new Error('播放失败')) === false, '普通错误不误判为打断');
check(isInterruptedPlayError(null) === false, 'null 不误判');
check(isInterruptedPlayError('AbortError') === false, '字符串不误判');

check(
  playbackErrorMessage(new Error('取链失败：服务端拒绝')) === '取链失败：服务端拒绝',
  'sidecar 中文说明原样保留',
);
const notAllowed = new Error("play() failed because the user didn't interact with the document first.");
notAllowed.name = 'NotAllowedError';
check(/[\u3400-\u9fff]/.test(playbackErrorMessage(notAllowed))
  && !playbackErrorMessage(notAllowed).includes('play()'), 'NotAllowedError 转中文');
const notSupported = new Error('The element has no supported sources.');
notSupported.name = 'NotSupportedError';
check(/[\u3400-\u9fff]/.test(playbackErrorMessage(notSupported))
  && !playbackErrorMessage(notSupported).includes('supported sources'), 'NotSupportedError 转中文');
check(
  playbackErrorMessage(new TypeError('Failed to fetch')).includes('连不上'),
  '网络错误转中文',
);
check(
  playbackErrorMessage(new Error('some unexpected english failure')).includes('播放失败'),
  '未知英文错误不原样泄漏',
);
check(playbackErrorMessage(undefined).includes('播放失败'), '无错误对象也有中文兜底');
check(
  playbackErrorMessage(new Error('unexpected'), '酷我').includes('酷我链接太慢'),
  '补播酷我报错标酷我不标酷狗',
);
check(
  !playbackErrorMessage(new Error('unexpected')).includes('酷狗'),
  '无平台信息不默认写酷狗',
);

if (failures > 0) {
  console.error(`${failures} 个失败`);
  process.exit(1);
}
console.log('全部通过');
