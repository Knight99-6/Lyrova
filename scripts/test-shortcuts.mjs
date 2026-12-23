// 快捷键捕获/校验/显示测试：验证录制映射与 Rust 侧规则一致
//（媒体键和 F1–F12 可裸绑，普通键须带修饰键）。
// 跑法：node scripts/test-shortcuts.mjs
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

execFileSync(process.execPath, ['node_modules/typescript/bin/tsc',
  'src/lib/shortcuts.ts',
  '--outDir', path.join(os.tmpdir(), 'shortcuts-out'),
  '--module', 'esnext',
  '--target', 'es2020',
  '--moduleResolution', 'bundler',
  '--skipLibCheck',
  '--ignoreConfig',
], { stdio: 'inherit' });

const { captureAccelerator, formatAccelerator, isSupportedKeyCode, bareAllowed, findDuplicateBinding, SHORTCUT_ACTIONS, actionLabel, commonComboWarning } =
  await import(pathToFileURL(path.join(os.tmpdir(), 'shortcuts-out', 'shortcuts.js')).href);

let failures = 0;
function check(cond, msg) {
  if (!cond) { failures++; console.error('FAIL:', msg); }
  else console.log('ok:', msg);
}

const ev = (code, mods = {}) => ({
  code,
  ctrlKey: !!mods.ctrl,
  altKey: !!mods.alt,
  shiftKey: !!mods.shift,
  metaKey: !!mods.meta,
});

// 组合拼装与规范顺序
check(captureAccelerator(ev('Space', { ctrl: 1, alt: 1 })).accelerator === 'Ctrl+Alt+Space', 'Ctrl+Alt+空格');
check(captureAccelerator(ev('Space', { alt: 1 })).accelerator === 'Alt+Space', '单修饰键 Alt+空格');
check(captureAccelerator(ev('KeyP', { shift: 1, ctrl: 1 })).accelerator === 'Ctrl+Shift+KeyP', '修饰键顺序规范化');
check(captureAccelerator(ev('ArrowRight', { meta: 1 })).accelerator === 'Super+ArrowRight', 'Win 键映射 Super');
check(captureAccelerator(ev('Digit3', { ctrl: 1 })).accelerator === 'Ctrl+Digit3', '数字键');
check(captureAccelerator(ev('Minus', { ctrl: 1 })).accelerator === 'Ctrl+Minus', '符号键');

// 媒体键 / F 键裸绑放行
for (const code of ['MediaPlayPause', 'MediaTrackNext', 'MediaTrackPrevious',
  'AudioVolumeUp', 'AudioVolumeDown', 'AudioVolumeMute', 'F1', 'F5', 'F12']) {
  const r = captureAccelerator(ev(code));
  check(r.kind === 'ok' && r.accelerator === code, `${code} 裸绑放行`);
  check(bareAllowed(code), `${code} bareAllowed`);
}

// 普通键裸绑拒绝
for (const code of ['Space', 'KeyA', 'Digit1', 'ArrowRight', 'Minus']) {
  check(captureAccelerator(ev(code)).kind === 'error', `${code} 裸绑拒绝`);
  check(!bareAllowed(code), `${code} 非裸绑`);
}

// Esc 取消、只按修饰键继续等、不支持键报错
check(captureAccelerator(ev('Escape')).kind === 'cancel', 'Esc 取消');
check(captureAccelerator(ev('ControlLeft', { ctrl: 1 })).kind === 'waiting', '只按 Ctrl 继续等');
check(captureAccelerator(ev('Enter', { ctrl: 1 })).kind === 'error', 'Enter 不支持');
check(captureAccelerator(ev('Tab', { alt: 1 })).kind === 'error', 'Tab 不支持');
check(!isSupportedKeyCode('F13'), 'F13 不支持');
check(isSupportedKeyCode('F12'), 'F12 支持');

// 显示格式化
check(formatAccelerator('Ctrl+Alt+Space') === 'Ctrl+Alt+空格', '显示空格');
check(formatAccelerator('Ctrl+Alt+ArrowRight') === 'Ctrl+Alt+→', '显示右箭头');
check(formatAccelerator('Alt+KeyP') === 'Alt+P', '显示字母');
check(formatAccelerator('Super+Digit1') === 'Win+1', '显示 Win+数字');
check(formatAccelerator('MediaPlayPause') === '媒体播放/暂停', '显示媒体键');
check(formatAccelerator('F5') === 'F5', '显示 F5');

// 双绑定重复检测：同动作另一槽、别动作任一槽都算占用，自己槽不算
const dual = [
  { action: 'toggle', accelerators: ['Ctrl+Alt+Space', 'MediaPlayPause'], conflicts: [null, null] },
  { action: 'next', accelerators: ['Ctrl+Alt+ArrowRight', 'MediaTrackNext'], conflicts: [null, null] },
  { action: 'volume-up', accelerators: ['Ctrl+Alt+ArrowUp', null], conflicts: [null, null] },
];
check(findDuplicateBinding(dual, 'toggle', 0, 'Ctrl+Alt+Space') === null, '自己槽不算重复');
check(findDuplicateBinding(dual, 'toggle', 0, 'MediaPlayPause')?.action === 'toggle', '同动作另一槽算重复');
check(findDuplicateBinding(dual, 'toggle', 1, 'MediaTrackNext')?.action === 'next', '别动作媒体槽算重复');
check(findDuplicateBinding(dual, 'next', 0, 'Ctrl+Alt+Space')?.action === 'toggle', '别动作键盘槽算重复');
check(findDuplicateBinding(dual, 'volume-up', 1, 'AudioVolumeUp') === null, '空槽不占键');

// 全屏/桌面歌词动作在表里（captain 2026-12-13），默认组合可录制可显示
check(SHORTCUT_ACTIONS.some((a) => a.action === 'fullscreen'), '有全屏歌词动作');
check(SHORTCUT_ACTIONS.some((a) => a.action === 'desktop-lyric'), '有桌面歌词动作');
check(actionLabel('fullscreen') === '全屏歌词', '全屏歌词标签');
check(actionLabel('desktop-lyric') === '桌面歌词', '桌面歌词标签');
check(captureAccelerator(ev('KeyF', { ctrl: 1, alt: 1 })).accelerator === 'Ctrl+Alt+KeyF', 'Ctrl+Alt+F 录制');
check(captureAccelerator(ev('KeyL', { ctrl: 1, alt: 1 })).accelerator === 'Ctrl+Alt+KeyL', 'Ctrl+Alt+L 录制');
check(formatAccelerator('Ctrl+Alt+KeyF') === 'Ctrl+Alt+F', '显示 Ctrl+Alt+F');
check(formatAccelerator('Ctrl+Alt+KeyL') === 'Ctrl+Alt+L', '显示 Ctrl+Alt+L');

// 常用组合冲突提示（OBS 被抢）：旧双修饰默认/录制常用组合警告，新三修饰默认不警告
check(commonComboWarning('Ctrl+Alt+Space')?.includes('冲突') && !commonComboWarning('Ctrl+Alt+Space')?.includes('OBS'), 'Ctrl+Alt+空格警告不提 OBS');
check(commonComboWarning('Ctrl+Alt+KeyF')?.includes('总开关'), 'Ctrl+Alt+F 警告带总开关提示');
check(commonComboWarning('F9') !== null, 'F9 警告');
check(commonComboWarning('Ctrl+Alt+Shift+Space') === null, '新默认三修饰不警告');
check(commonComboWarning('Ctrl+Alt+Shift+KeyF') === null, '新默认全屏不警告');
check(commonComboWarning('MediaPlayPause') === null, '媒体键不警告');

// 582 冲突提示卡：毛玻璃卡、明说撞谁、换一个/覆盖/取消。
import { readFileSync } from 'node:fs';
const shortcutSettings = readFileSync('src/components/ShortcutSettings.tsx', 'utf8');
const cssText = readFileSync('src/index.css', 'utf8');
check(shortcutSettings.includes('glass-alert-card shortcut-conflict-card'), '582 毛玻璃冲突卡');
check(shortcutSettings.includes('快捷键冲突') && shortcutSettings.includes('已被'), '冲突卡明说撞谁');
check(shortcutSettings.includes('换一个') && shortcutSettings.includes('覆盖') && shortcutSettings.includes('取消'), '换一个/覆盖/取消三按钮');
check(shortcutSettings.includes('overwriteConflict') && shortcutSettings.includes('dupAction'), '覆盖先清占用槽再绑');
check(shortcutSettings.includes("e.code === 'Escape'") && shortcutSettings.includes('setConflict(null)'), 'Esc 取消冲突卡');
check(cssText.includes('.shortcut-conflict-card') && cssText.includes('backdrop-filter'), '冲突卡毛玻璃样式');

if (failures > 0) {
  console.error(`${failures} 个失败`);
  process.exit(1);
}
console.log('全部通过');
