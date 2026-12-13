import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import MiniPlayer from './components/MiniPlayer';
import './mini.css';

// 迷你播放器窗的独立入口：不加载主界面的 index.css，
// 更不挂 PlayerProvider / audio——播放只在主窗口，
// 这里只收主窗口推送（mini-update）、发控制动作（mini-control）。
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <MiniPlayer />
  </StrictMode>,
);
