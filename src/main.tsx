import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './index.css';
import { readUiScalePx } from './shell/uiScale';

const savedPx = readUiScalePx();
if (savedPx !== null) {
  document.documentElement.style.fontSize = `${savedPx}px`;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
