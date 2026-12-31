import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { AppStoreProvider } from './store/AppStore';
import './styles/app.css';
import './styles/settings-qemu.css';
import './styles/toast.css';
import './styles/console-mobile.css';
import './styles/update-download.css';
import './styles/builder-floating-save.css';
import './styles/windows.css';
import './styles/desktop-fonts.css';

if (window.sanakaLink?.windows) {
  document.documentElement.classList.add('windows-shell');
}

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <AppStoreProvider>
      <App />
    </AppStoreProvider>
  </React.StrictMode>
);
