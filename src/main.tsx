import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './index.css';

try {
  const savedScale = globalThis.localStorage?.getItem('duel-vault-ui-scale-v1');
  if (savedScale) {
    const presetMap: Record<string, number> = { sm: 14, md: 16, lg: 18 };
    const px = presetMap[savedScale] ?? Number(savedScale);
    if (Number.isFinite(px) && px >= 12 && px <= 22) {
      document.documentElement.style.fontSize = `${px}px`;
    }
  }
} catch {
  // Ignore storage errors
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
