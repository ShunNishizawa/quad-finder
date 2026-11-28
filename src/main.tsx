import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';
import { bootstrapTheme } from './lib/appearance';

bootstrapTheme();

// WebViewの標準右クリックメニューを無効化（各所で独自メニューを出す）
window.addEventListener('contextmenu', (e) => e.preventDefault());

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
