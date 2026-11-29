import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ChatApp } from './ChatApp';
import { CompanionApp } from './CompanionApp';
import './styles.css';

const view = new URLSearchParams(window.location.search).get('view');
document.documentElement.dataset.view = view === 'companion' ? 'companion' : 'chat';

createRoot(document.getElementById('root')!).render(
  <StrictMode>{view === 'companion' ? <CompanionApp /> : <ChatApp />}</StrictMode>,
);
