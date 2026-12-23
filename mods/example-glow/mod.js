// 官方模组·歌词柔光的 JS 示例：只在右下角显示一个
// 「模组已加载」角标，4 秒后自己消失。不联网、不读数据。
// 注意：模组 JS 以本机权限运行，只装可信来源的模组（见 MODS.md）。
(() => {
  const d = document.createElement('div');
  d.textContent = '模组已加载';
  d.style.cssText =
    'position:fixed;right:12px;bottom:84px;z-index:9999;' +
    'background:rgba(20,24,40,.75);color:#cfe2ff;padding:4px 10px;' +
    'border-radius:999px;font-size:12px;pointer-events:none';
  document.body.appendChild(d);
  setTimeout(() => d.remove(), 4000);
})();
