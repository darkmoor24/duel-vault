import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './index.css';

try {
  const savedScale = globalThis.localStorage?.getItem('duel-vault-ui-scale-v1');
  if (savedScale === 'sm' || savedScale === 'md' || savedScale === 'lg') {
    document.documentElement.dataset.uiScale = savedScale;
  }
} catch {
  // Ignore storage errors
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
