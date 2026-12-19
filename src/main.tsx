import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary';
import { PublicSharePage } from './components/PublicSharePage';
import { safeGetLocalStorage, safeSetLocalStorage } from './utils/safeStorage';
import './index.css';

const savedTheme = safeGetLocalStorage('theme');
let prefersDark = false;
try {
  prefersDark = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-color-scheme: dark)').matches
    : false;
} catch {
  prefersDark = false;
}
const initialDarkMode = savedTheme === 'dark'
  ? true
  : savedTheme === 'light'
    ? false
    : prefersDark;
if (savedTheme !== 'light' && savedTheme !== 'dark') {
  safeSetLocalStorage('theme', initialDarkMode ? 'dark' : 'light');
}
document.documentElement.classList.toggle('dark', initialDarkMode);
document.documentElement.style.colorScheme = initialDarkMode ? 'dark' : 'light';

const shareMatch = window.location.pathname.match(/^\/share\/([A-Za-z0-9_-]{32,128})\/?$/);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      {shareMatch ? <PublicSharePage shareToken={shareMatch[1]} /> : <App />}
    </ErrorBoundary>
  </StrictMode>,
);
