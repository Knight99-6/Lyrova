// 全局快捷键自定义：动作表、按键捕获映射、显示格式化。
// accelerator 规范形如 "Ctrl+Alt+Space"，与 Rust 侧
// parse_and_validate 的规范输出一致；主键名用 DOM e.code，
// 与 global-hotkey 的 parse_key 认的名字一致（已对照 0.8.0 源码）。

export interface ShortcutBinding {
  action: string;
  /** 双槽：[键盘组合, 耳机媒体键]，空槽 null。媒体键默认已全局注册不用录制。 */
  accelerators: (string | null)[];
  conflicts: (string | null)[];
}

/** 找占用该组合的其它槽（含同动作另一槽），没有返回 null。 */
export function findDuplicateBinding(
  bindings: ShortcutBinding[],
  action: string,
  slot: number,
  accelerator: string,
): ShortcutBinding | null {
  for (const b of bindings) {
    for (let i = 0; i < b.accelerators.length; i++) {
      if (b.accelerators[i] === accelerator && !(b.action === action && i === slot)) {
        return b;
      }
    }
  }
  return null;
}

export const SHORTCUT_ACTIONS: { action: string; label: string }[] = [
  { action: 'toggle', label: '播放/暂停' },
  { action: 'next', label: '下一首' },
  { action: 'prev', label: '上一首' },
  { action: 'volume-up', label: '音量加' },
  { action: 'volume-down', label: '音量减' },
  { action: 'fullscreen', label: '全屏歌词' },
  { action: 'desktop-lyric', label: '桌面歌词' },
];

export function actionLabel(action: string): string {
  return SHORTCUT_ACTIONS.find((a) => a.action === action)?.label ?? action;
}

const MODIFIER_CODES = new Set([
  'ControlLeft', 'ControlRight',
  'AltLeft', 'AltRight',
  'ShiftLeft', 'ShiftRight',
  'MetaLeft', 'MetaRight',
]);

// 媒体键：e.code 与插件规范名同名，可裸绑。
const MEDIA_CODES = new Set([
  'MediaPlayPause',
  'MediaTrackNext',
  'MediaTrackPrevious',
  'AudioVolumeUp',
  'AudioVolumeDown',
  'AudioVolumeMute',
]);

const NAMED_CODES = new Set([
  'Space',
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  'Minus', 'Equal', 'BracketLeft', 'BracketRight',
  'Semicolon', 'Quote', 'Backquote', 'Backslash',
  'Comma', 'Period', 'Slash',
]);

export function isSupportedKeyCode(code: string): boolean {
  return (
    /^Key[A-Z]$/.test(code) ||
    /^Digit[0-9]$/.test(code) ||
    /^F([1-9]|1[0-2])$/.test(code) ||
    NAMED_CODES.has(code) ||
    MEDIA_CODES.has(code)
  );
}

/** 可裸绑（不带修饰键）：媒体键和 F1–F12。 */
export function bareAllowed(code: string): boolean {
  return MEDIA_CODES.has(code) || /^F([1-9]|1[0-2])$/.test(code);
}

export interface KeyEventLike {
  code: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
}

export type CaptureResult =
  | { kind: 'cancel' }
  | { kind: 'waiting' }
  | { kind: 'error'; message: string }
  | { kind: 'ok'; accelerator: string };

/**
 * 录制状态下把一次 keydown 翻成结果：
 * Esc 取消；只按了修饰键继续等；不支持的主键/普通键裸按报错
 * （调用方保持录制状态，让 captain 换一个按）；合法则拼出
 * 规范 accelerator。校验规则与 Rust 侧一致，Rust 还会再挡一层。
 */
export function captureAccelerator(e: KeyEventLike): CaptureResult {
  const hasMod = e.ctrlKey || e.altKey || e.shiftKey || e.metaKey;
  if (e.code === 'Escape' && !hasMod) return { kind: 'cancel' };
  if (MODIFIER_CODES.has(e.code)) return { kind: 'waiting' };
  if (!isSupportedKeyCode(e.code)) {
    return { kind: 'error', message: '这个键不支持，换一个试试（Esc 取消）' };
  }
  if (!hasMod && !bareAllowed(e.code)) {
    return {
      kind: 'error',
      message: '普通键要带 Ctrl / Alt / Shift / Win 之一，媒体键和 F1–F12 可单独绑（Esc 取消）',
    };
  }
  const parts: string[] = [];
  if (e.ctrlKey) parts.push('Ctrl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  if (e.metaKey) parts.push('Super');
  parts.push(e.code);
  return { kind: 'ok', accelerator: parts.join('+') };
}

const KEY_DISPLAY: Record<string, string> = {
  Space: '空格',
  ArrowRight: '→',
  ArrowLeft: '←',
  ArrowUp: '↑',
  ArrowDown: '↓',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Semicolon: ';',
  Quote: "'",
  Backquote: '`',
  Backslash: '\\',
  Comma: ',',
  Period: '.',
  Slash: '/',
  MediaPlayPause: '媒体播放/暂停',
  MediaTrackNext: '媒体下一首',
  MediaTrackPrevious: '媒体上一首',
  AudioVolumeUp: '音量+键',
  AudioVolumeDown: '音量−键',
  AudioVolumeMute: '静音键',
};

/** 规范 accelerator 转人看的写法：Ctrl+Alt+Space → Ctrl+Alt+空格。 */
export function formatAccelerator(accelerator: string): string {
  return accelerator
    .split('+')
    .map((part) => {
      if (part === 'Super') return 'Win';
      if (KEY_DISPLAY[part]) return KEY_DISPLAY[part];
      if (/^Key[A-Z]$/.test(part)) return part.slice(3);
      if (/^Digit[0-9]$/.test(part)) return part.slice(5);
      return part;
    })
    .join('+');
}

/** 常用组合冲突提示：全局注册系统级独占，先注册者拿走按键，
 * OBS 录制/系统/其他播放器常用这些组合，绑了会抢。只提示不拦，
 * captain 确认要用仍可绑；新默认已避开（Ctrl+Alt+Shift 三修饰）。 */
const COMMON_COMBOS = new Set([
  'Ctrl+Alt+Space', 'Ctrl+Alt+ArrowRight', 'Ctrl+Alt+ArrowLeft',
  'Ctrl+Alt+ArrowUp', 'Ctrl+Alt+ArrowDown', 'Ctrl+Alt+KeyF', 'Ctrl+Alt+KeyL',
  'Ctrl+Alt+KeyR', 'Ctrl+Alt+KeyS', 'Ctrl+Shift+KeyR', 'Ctrl+Shift+KeyS',
  'Ctrl+Shift+KeyT', 'Alt+KeyF', 'Alt+Space', 'F9', 'F10', 'F11', 'F12',
]);
export function commonComboWarning(accelerator: string): string | null {
  if (!COMMON_COMBOS.has(accelerator)) return null;
  return `组合 ${formatAccelerator(accelerator)} 是 OBS 录制/系统常用组合，全局注册会抢走它，其他软件里按了没反应。要用 OBS 时可在上面关掉全局快捷键总开关。`;
}
