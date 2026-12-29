// 曲风自动推荐版式 + 版式轮换 + 应用内 L 快捷键纯逻辑测试。
// 跑法：node scripts/test-layout-recommend.mjs
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';

execFileSync(process.execPath, ['node_modules/typescript/bin/tsc',
  'src/lib/layoutRecommend.ts', 'src/lib/fullscreenLayout.ts', 'src/lib/inAppShortcuts.ts',
  '--outDir', path.join(os.tmpdir(), 'layout-recommend-out'),
  '--module', 'esnext',
  '--target', 'es2020',
  '--moduleResolution', 'bundler',
  '--skipLibCheck',
  '--ignoreConfig',
], { stdio: 'inherit' });

const out = path.join(os.tmpdir(), 'layout-recommend-out');
const { recommendLayout } = await import(pathToFileURL(path.join(out, 'layoutRecommend.js')).href);
const fs = await import(pathToFileURL(path.join(out, 'fullscreenLayout.js')).href);
const { inAppActionForKey } = await import(pathToFileURL(path.join(out, 'inAppShortcuts.js')).href);

let failures = 0;
function check(cond, msg) {
  if (!cond) { failures++; console.error('FAIL:', msg); }
}
const rec = (name, artist = '', extra = {}) => recommendLayout({ name, artist, ...extra });

// 关键词规则
check(rec('青花瓷（古风版）', '某歌手')?.layout === 'fallflower', '古风→落花化蝶');
check(rec('江湖夜雨', '某歌手')?.layout === 'fallflower', '江湖→落花化蝶');
check(rec('热血战歌', '某乐队') === null, '光河逐字已删：燃系摇滚不再推荐已删版式');
check(rec('Rock Anthem', 'The Band')?.layout === 'deepspace', 'rock英文歌→深空掠影（光河规则已删）');
check(rec('星辰大海', '黄霄雲')?.layout === 'deepspace', '星辰→深空掠影');
check(rec('某剧主题曲', '某歌手')?.layout === 'karaoke', '主题曲→电影片尾');
check(rec('樱花草', 'Sweety')?.layout === 'fallflower', '樱花→落花化蝶');
check(rec('怀旧金曲', '某歌手')?.layout === 'vinyl', '怀旧→岁月留声');
check(rec('钢琴曲', '某演奏家')?.layout === 'rainpoem', '钢琴→雨落成诗');
check(rec('普通歌名', '某歌手', { album: '国风专辑' })?.layout === 'fallflower', '专辑名也参与匹配');

// 外文歌
check(rec('Shape of You', 'Ed Sheeran')?.layout === 'deepspace', '英文歌→深空掠影');
check(rec('夜に駆ける', 'YOASOBI')?.layout === 'deepspace', '日文歌→深空掠影');
check(rec('봄날', 'BTS')?.layout === 'deepspace', '韩文歌→深空掠影');
check(rec('中文歌名', '中文歌手', { hasTranslation: true })?.layout === 'deepspace', '有译文→深空掠影');

// 时长与拿不准
check(rec('一首普通的歌', '某歌手', { duration: 360 })?.layout === 'rainpoem', '长时长慢歌→雨落成诗');
check(rec('一首普通的歌', '某歌手', { duration: 240 }) === null, '普通中文歌拿不准回 null');
check(rec('爱你', '某歌手', { duration: 200 }) === null, '泛词不乱套');
check(rec('', '') === null, '空信息回 null');
check(rec('夜空中最亮的星', '逃跑计划', { duration: 254 })?.layout === 'deepspace', '星空关键词胜过时长缺失');

// 版式轮换：顺序循环、反向、非法值回默认再轮换（版式删改兼容）
const ids = fs.FS_LAYOUTS.map((l) => l.id);
check(fs.cycleFsLayout(ids[0], 1) === ids[1], 'L 下一个');
check(fs.cycleFsLayout(ids[ids.length - 1], 1) === ids[0], '末尾轮回首个');
check(fs.cycleFsLayout(ids[0], -1) === ids[ids.length - 1], 'Shift+L 反向轮回末尾');
check(fs.cycleFsLayout('deleted-layout', 1) === ids[ids.indexOf(fs.FS_DEFAULT_LAYOUT) + 1], '已删版式先回默认再轮换');
check(fs.normalizeFsLayout('deleted-layout') === fs.FS_DEFAULT_LAYOUT, '存到不存在版式回默认');
check(fs.fsLayoutLabel('rainpoem') === '雨落成诗', '版式中文名');
check(fs.fsLayoutLabel('nope') === '素心如简', '非法版式名回默认素心如简');
check(fs.fsLayoutLabel('ambience') === '素心如简' && fs.fsLayoutLabel('neonblinds') === '素心如简', '已删雾里/窗棂名回默认素心如简');

// 应用内快捷键 L：裸键轮换、Shift 反向、修饰键/输入框放行
const body = { tagName: 'BODY', isContentEditable: false };
const ev = (code, mods = {}) => ({
  code, ctrlKey: !!mods.ctrl, altKey: !!mods.alt, metaKey: !!mods.meta, shiftKey: !!mods.shift,
});
check(inAppActionForKey(ev('KeyL'), body) === 'layout-next', 'L=下一个版式');
check(inAppActionForKey(ev('KeyL', { shift: 1 }), body) === 'layout-prev', 'Shift+L=上一个版式');
check(inAppActionForKey(ev('KeyL', { ctrl: 1, alt: 1, shift: 1 }), body) === null, '全局组合 Ctrl+Alt+Shift+L 不触发应用内');
check(inAppActionForKey(ev('KeyL'), { tagName: 'INPUT' }) === null, '输入框里 L 放行打字');
check(inAppActionForKey(ev('Space', { shift: 1 }), body) === 'toggle', 'Shift+空格照常播放暂停');
check(inAppActionForKey(ev('KeyA'), body) === null, '其他字母放行');

// 接线断言：推荐只在无记忆时套用、桌面同步走推送层、手动改色关同步
const player = readFileSync('src/lib/player.tsx', 'utf8');
check(player.includes('!found && perSongActive() && autoRecommendRef.current'), '推荐门禁：无记忆+记忆生效（全局关）+推荐开');
check(player.includes('已为这首歌推荐：'), '推荐提示文案');
check(player.includes('desktop_lyric_sync_fs_color'), '同步开关存设置');
check(player.includes('fullscreen_auto_recommend'), '推荐开关存设置');
check(player.includes('fsDisplayColors(c.layout'), '桌面推送用全屏显示色算法');
const go = readFileSync('sidecar/server.go', 'utf8');
check(go.includes('"fullscreen_auto_recommend", "desktop_lyric_sync_fs_color"'), 'sidecar 设置白名单含新键');

if (failures) { console.error(`${failures} 项失败`); process.exit(1); }
console.log('layout-recommend 全部通过');
