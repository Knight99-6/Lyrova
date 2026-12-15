import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import {
  ONBOARDING_EVENT, ONBOARDING_SETTING_KEY, ONBOARDING_STEPS,
  onboardingShouldShow,
} from '../lib/batch3';

// 新用户三步上手（队列第 3 批，captain 定必须带跳过）：
// 首次启动弹三步引导（登录平台/选版式装饰/快捷键），
// 右上角「跳过」随时退出，每步可上一步/下一步；跳过或
// 走完都写 onboarding_done，之后不再弹。设置页「重新看
// 三步上手」经 ONBOARDING_EVENT 唤起重看。层级低于免责
// 声明（z-index 300）：先同意声明，再看引导。
export default function Onboarding({ onOpenLogin, onGoSettings }: {
  onOpenLogin: () => void;
  onGoSettings: () => void;
}) {
  const [visible, setVisible] = useState(false);
  const [step, setStep] = useState(0);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      void api.settings()
        .then((settings) => {
          if (!stopped && onboardingShouldShow(settings)) {
            setStep(0);
            setVisible(true);
          }
        })
        .catch(() => {
          // sidecar 可能晚于前端起来，没确认前不弹、稍后重试。
          if (!stopped) timer = setTimeout(check, 3000);
        });
    };
    check();
    const reopen = () => { setStep(0); setVisible(true); };
    window.addEventListener(ONBOARDING_EVENT, reopen);
    return () => {
      stopped = true;
      clearTimeout(timer);
      window.removeEventListener(ONBOARDING_EVENT, reopen);
    };
  }, []);

  if (!visible) return null;

  const finish = (after?: () => void) => {
    setVisible(false);
    void api.saveSettings({ [ONBOARDING_SETTING_KEY]: '1' }).catch(() => undefined);
    after?.();
  };

  const current = ONBOARDING_STEPS[step];
  const isLast = step === ONBOARDING_STEPS.length - 1;

  return (
    <div className="modal-backdrop onboarding-backdrop" role="dialog" aria-modal="true" aria-label="新用户上手引导">
      <div className="modal onboarding-modal">
        <div className="modal-head">
          <h2>{current.title}</h2>
          <button className="btn ghost sm onboarding-skip" onClick={() => finish()}>
            跳过
          </button>
        </div>
        <p className="onboarding-body">{current.body}</p>
        {current.id === 'login' && (
          <button className="btn" onClick={() => finish(onOpenLogin)}>
            现在去登录
          </button>
        )}
        {current.id === 'layout' && (
          <button className="btn" onClick={() => finish(onGoSettings)}>
            去设置页看看
          </button>
        )}
        <div className="onboarding-foot">
          <span className="onboarding-dots" aria-hidden="true">
            {ONBOARDING_STEPS.map((s, i) => (
              <i key={s.id} className={i === step ? 'active' : ''} />
            ))}
          </span>
          <span className="onboarding-nav">
            {step > 0 && (
              <button className="btn ghost" onClick={() => setStep(step - 1)}>
                上一步
              </button>
            )}
            {isLast ? (
              <button className="btn primary" onClick={() => finish()}>
                完成，开始听歌
              </button>
            ) : (
              <button className="btn primary" onClick={() => setStep(step + 1)}>
                下一步
              </button>
            )}
          </span>
        </div>
      </div>
    </div>
  );
}
