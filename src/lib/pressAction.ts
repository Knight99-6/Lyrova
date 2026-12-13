// 上下首按钮按下即生效（captain 实报：进出全屏歌词页/窗口
// 焦点切换后，首次点上一首/下一首有概率失灵、第二次才行）。
// click 要等 mousedown+mouseup 都落在同一按钮上才触发；
// 进出窗口那一下有边框重申（set_shadow 重置拖拽缩放区）、
// 布局落定、焦点激活等窗口级动作夹在按下与抬起之间，
// click 就被吞了。改在 pointerdown（左键）直接执行，
// 不等抬起；随后的 click 用 detail 区分：鼠标 click 的
// detail>=1（已在按下时执行过，忽略防连切两首），键盘
// Enter/空格激活的 click detail=0（没有 pointerdown，
// 照常执行，键盘操作不丢）。右键/中键按下不触发。
export interface PressHandlers {
  onPointerDown: (e: { button: number }) => void;
  onClick: (e: { detail: number }) => void;
}

export function pressHandlers(action: () => void): PressHandlers {
  return {
    onPointerDown: (e) => {
      if (e.button === 0) action();
    },
    onClick: (e) => {
      if (e.detail === 0) action();
    },
  };
}
