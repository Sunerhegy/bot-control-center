import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { live } from './live';
import { i18nStarten } from './i18n';
import './index.css';

live.connect();
i18nStarten();
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
