import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
// Fonts are bundled with the page, so they work on a hotspot with no internet
import '@fontsource-variable/bricolage-grotesque';
import '@fontsource-variable/inter';
import '@fontsource-variable/jetbrains-mono';
import './styles.css';
import { App } from './App.jsx';

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
