import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BlockApp } from './BlockApp';
import { BubbleApp } from './BubbleApp';
import { CalloutApp } from './CalloutApp';
import { ChatApp } from './ChatApp';
import { CompanionApp } from './CompanionApp';
import { SetupApp } from './SetupApp';
import './styles.css';

const view = new URLSearchParams(window.location.search).get('view');
const which = view === 'companion' || view === 'callout' || view === 'bubble' || view === 'setup' || view === 'block' ? view : 'chat';
document.documentElement.dataset.view = which;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {which === 'block' ? <BlockApp /> : which === 'companion' ? <CompanionApp /> : which === 'callout' ? <CalloutApp /> : which === 'bubble' ? <BubbleApp /> : which === 'setup' ? <SetupApp /> : <ChatApp />}
  </StrictMode>,
);
