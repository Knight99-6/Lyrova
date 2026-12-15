import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import MultiLyric from './components/MultiLyric';
import './multi.css';

// 多屏歌词窗的独立入口：不加载主界面的 index.css，
// 更不挂 PlayerProvider / audio——播放只在主窗口，
// 这里只收主窗口推送（desktop-lyric-update）。
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <MultiLyric />
  </StrictMode>,
);
