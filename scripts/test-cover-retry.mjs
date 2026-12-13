// 封面破图重试断言（captain 截图播放栏封面破图常驻）：
// 播放栏/全屏 img 失败要重试，仍失败显占位不留破图。
import { readFileSync } from 'node:fs';
import assert from 'node:assert';

const bar = readFileSync('src/components/PlayerBar.tsx', 'utf8');
const fs = readFileSync('src/components/FullscreenPlayer.tsx', 'utf8');
assert.match(bar, /onError=\{onCoverError\}/, '播放栏封面要有 onError 重试');
assert.match(bar, /coverRetry >= 2/, '播放栏封面重试上限 2 次后显占位');
assert.match(fs, /onError=\{onCoverError\}/, '全屏封面要有 onError 重试');
console.log('cover-retry ok');
