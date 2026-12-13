import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import DesktopLyric from './components/DesktopLyric';
import './desktop-lyric.css';

// 桌面歌词窗的独立入口：不加载主界面的 index.css
//（那里面 body 是不透明深色背景，会把透明窗糊住）。
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <DesktopLyric />
  </StrictMode>,
);
