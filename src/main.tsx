import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

// 主窗隐藏建窗（visible=false），内容真画好才通知 Rust 显示。
// 2026-12-20 captain 实报部署后仍闪：双 rAF 在 WebView2 首帧
// 内容上屏前就触发，透明窗先露空白再冒内容。改等 window load
// 后再双 rAF；窗口背景色已在 tauri.conf 设为 app 底色兜底。
// 非 Tauri 环境 invoke 失败静默忽略，Rust 侧 4 秒兜底显示。
const signalReady = () => {
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      void import('@tauri-apps/api/core')
        .then(({ invoke }) => invoke('main_window_ready'))
        .catch(() => undefined)
    })
  })
}
if (document.readyState === 'complete') signalReady()
else window.addEventListener('load', signalReady, { once: true })
