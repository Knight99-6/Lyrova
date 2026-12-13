import { useEffect, useState } from 'react';
import {
  SHORTCUT_ACTIONS,
  actionLabel,
  captureAccelerator,
  commonComboWarning,
  findDuplicateBinding,
  formatAccelerator,
} from '../lib/shortcuts';
import type { ShortcutBinding } from '../lib/shortcuts';

// 设置页「全局快捷键」区块：每动作双绑定——槽0键盘组合、槽1耳机
// 媒体键，两组同时生效。媒体键（播放/暂停、上一首、下一首）默认
// 已全局注册、不用录制（前端 keydown 抓不到耳机键）；键盘组合点
// 「更改」录制，Esc 取消，每槽可单独清除。注册失败（被系统/其他
// 播放器占用）Rust 恢复旧绑定并报错，这里原样显示，冲突槽也有 ⚠。
const SLOT_LABELS = ['键盘', '耳机'];

export default function ShortcutSettings() {
  const [bindings, setBindings] = useState<ShortcutBinding[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [recording, setRecording] = useState<{ action: string; slot: number } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [enabled, setEnabled] = useState(true);
  const [warning, setWarning] = useState('');

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const { invoke } = await import('@tauri-apps/api/core');
        const list = await invoke<ShortcutBinding[]>('get_shortcuts');
        const on = await invoke<boolean>('get_shortcuts_enabled');
        if (alive) { setBindings(list); setEnabled(on); }
      } catch {
        if (alive) setLoadError('快捷键设置只在桌面应用里可用。');
      }
    })();
    return () => { alive = false; };
  }, []);

  const applySet = async (action: string, slot: number, accelerator: string | null) => {
    setBusy(true);
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      const list = await invoke<ShortcutBinding[]>('set_shortcut', { action, slot, accelerator });
      setBindings(list);
      setError('');
      setWarning(accelerator ? (commonComboWarning(accelerator) ?? '') : '');
    } catch (e) {
      setError(typeof e === 'string' ? e : '改绑失败，原绑定保持不变');
    } finally {
      setBusy(false);
      setRecording(null);
    }
  };

  const toggleEnabled = async () => {
    setBusy(true);
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      const list = await invoke<ShortcutBinding[]>('set_shortcuts_enabled', { enabled: !enabled });
      setBindings(list);
      setEnabled(!enabled);
      setError('');
    } catch (e) {
      setError(typeof e === 'string' ? e : '切换全局快捷键失败');
    } finally {
      setBusy(false);
    }
  };

  const reset = async () => {
    setBusy(true);
    setRecording(null);
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      const list = await invoke<ShortcutBinding[]>('reset_shortcuts');
      setBindings(list);
      setError('');
    } catch (e) {
      setError(typeof e === 'string' ? e : '恢复默认失败');
    } finally {
      setBusy(false);
    }
  };

  // 录制中：捕获下一次 keydown。注意录制时已注册的全局快捷键
  // 仍会触发对应动作（例如按当前组合会切歌），这是已知取舍。
  useEffect(() => {
    if (!recording || !bindings) return;
    const { action, slot } = recording;
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const result = captureAccelerator(e);
      if (result.kind === 'cancel') {
        setRecording(null);
        setError('');
        return;
      }
      if (result.kind === 'waiting') return;
      if (result.kind === 'error') {
        setError(result.message);
        return;
      }
      const dup = findDuplicateBinding(bindings, action, slot, result.accelerator);
      if (dup) {
        setError(
          `组合 ${formatAccelerator(result.accelerator)} 已被「${actionLabel(dup.action)}」占用，换一个试试（Esc 取消）`,
        );
        return;
      }
      void applySet(action, slot, result.accelerator);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recording, bindings]);

  if (loadError) return <p className="hint">{loadError}</p>;
  if (!bindings) return <p className="hint">读取快捷键绑定中…</p>;

  return (
    <div>
      <div className="setting-row shortcut-row">
        <label>全局快捷键总开关</label>
        <span className="shortcut-slot">
          <span className="shortcut-key">{enabled ? '开（系统级独占，OBS 等软件同组合会被抢）' : '关（全部注销，OBS 快捷键可用，绑定保留）'}</span>
          <button className="btn sm ghost" disabled={busy} onClick={() => void toggleEnabled()}>
            {enabled ? '关掉' : '打开'}
          </button>
        </span>
      </div>
      {SHORTCUT_ACTIONS.map(({ action, label }) => {
        const binding = bindings.find((b) => b.action === action);
        return (
          <div className="setting-row shortcut-row" key={action}>
            <label>{label}</label>
            {[0, 1].map((slot) => {
              const accel = binding?.accelerators[slot] ?? null;
              const conflict = binding?.conflicts[slot] ?? null;
              const isRecording = recording?.action === action && recording.slot === slot;
              return (
                <span className="shortcut-slot" key={slot}>
                  <span className="shortcut-slot-label">{SLOT_LABELS[slot]}</span>
                  <span className="shortcut-key">
                    {isRecording
                      ? '按下新组合…（Esc 取消）'
                      : accel
                        ? formatAccelerator(accel)
                        : '未绑定'}
                    {conflict && (
                      <span className="shortcut-conflict"> ⚠ 冲突：{conflict}，换一组试试</span>
                    )}
                  </span>
                  <button
                    className="btn sm ghost"
                    disabled={busy}
                    onClick={() => {
                      setError('');
                      setRecording(isRecording ? null : { action, slot });
                    }}
                  >
                    {isRecording ? '取消' : '更改'}
                  </button>
                  {accel && !isRecording && (
                    <button
                      className="btn sm ghost"
                      disabled={busy}
                      onClick={() => void applySet(action, slot, null)}
                    >
                      清除
                    </button>
                  )}
                </span>
              );
            })}
          </div>
        );
      })}
      <div className="setting-row">
        <label />
        <button className="btn sm ghost" disabled={busy} onClick={() => void reset()}>
          恢复默认
        </button>
      </div>
      {warning && <p className="hint shortcut-error">⚠ {warning}</p>}
      {error && <p className="hint shortcut-error">{error}</p>}
      <p className="hint">
        每动作两组同时生效：键盘组合 + 耳机媒体键。播放/暂停、上一首、下一首的
        媒体键默认已注册，耳机直接按就行，不用录制；键盘组合默认 Ctrl+Alt+Shift 三修饰（避开 OBS 等常用组合），点「更改」按下新组合。用 OBS 录制被抢时关上面总开关，全部注销、绑定保留。
        窗口不在前台也能用，改完立即生效并记住，重启还在。
        媒体键和 F1–F12 可以单独绑；普通键要带 Ctrl / Alt / Shift / Win 之一。
        某组被系统或其他播放器占用时会标 ⚠ 冲突并保持原绑定，另一组不受影响。
      </p>
    </div>
  );
}
