import { useEffect, useRef, useState } from 'react';

// 统一自绘下拉（584 定版）：原生 select 展开是系统白底列表，
// 与毛玻璃界面格格不入；全软件下拉统一走这里——胶囊毛玻璃触发
// 按钮 + 毛玻璃展开面板，选中渐变胶囊 + ✓，徽标（如 VIP）金色
// 小胶囊。颜色走 --fs-accent / --btn-bg 主题变量，不写死。
export interface DropdownOption<T extends string | number = string> {
  value: T;
  label: string;
  badge?: string;
  group?: string;
}

export default function Dropdown<T extends string | number = string>({
  value, options, onChange, ariaLabel, title, className = '', align = 'left',
}: {
  value: T;
  options: DropdownOption<T>[];
  onChange: (value: T) => void;
  ariaLabel?: string;
  title?: string;
  className?: string;
  align?: 'left' | 'right';
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLSpanElement>(null);
  const selected = options.find((o) => o.value === value);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  let lastGroup: string | undefined;
  return (
    <span ref={rootRef} className={`dd ${className}${open ? ' open' : ''}`}>
      <button
        type="button"
        className="dd-trig"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        title={title}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="dd-val">{selected?.label ?? ''}</span>
        {selected?.badge && <span className="dd-badge">{selected.badge}</span>}
        <span className="dd-car" aria-hidden="true">▾</span>
      </button>
      {open && (
        <span className={`dd-menu${align === 'right' ? ' right' : ''}`} role="listbox" aria-label={ariaLabel}>
          {options.map((o) => {
            const head = o.group && o.group !== lastGroup ? o.group : null;
            lastGroup = o.group;
            const sel = o.value === value;
            return (
              <span key={String(o.value)} className="dd-item-wrap">
                {head && <span className="dd-group">{head}</span>}
                <button
                  type="button"
                  role="option"
                  aria-selected={sel}
                  className={`dd-opt${sel ? ' sel' : ''}`}
                  onClick={() => { onChange(o.value); setOpen(false); }}
                >
                  <span className="dd-ck" aria-hidden="true">✓</span>
                  <span className="dd-opt-label">{o.label}</span>
                  {o.badge && <span className="dd-badge">{o.badge}</span>}
                </button>
              </span>
            );
          })}
        </span>
      )}
    </span>
  );
}
