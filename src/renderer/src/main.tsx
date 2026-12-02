import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { CalloutApp } from './CalloutApp';
import { ChatApp } from './ChatApp';
import { CompanionApp } from './CompanionApp';
import './styles.css';

const view = new URLSearchParams(window.location.search).get('view');
const which = view === 'companion' || view === 'callout' ? view : 'chat';
document.documentElement.dataset.view = which;

createRoot(document.getElementById('root')!).render(
  <StrictMode>{which === 'companion' ? <CompanionApp /> : which === 'callout' ? <CalloutApp /> : <ChatApp />}</StrictMode>,
);
