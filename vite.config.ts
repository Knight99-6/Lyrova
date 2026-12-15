import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
// 四个入口：index.html 主窗口，lyric.html 桌面歌词窗，
// mini.html 迷你播放器窗，multi.html 多屏歌词窗
//（Rust 侧 WebviewUrl::App 加载）。
export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        lyric: resolve(__dirname, 'lyric.html'),
        mini: resolve(__dirname, 'mini.html'),
        multi: resolve(__dirname, 'multi.html'),
      },
    },
  },
})
