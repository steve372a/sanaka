import type { ReactNode } from 'react';
import './settings-disclosure.css';

// Keep the contents in place for the reverse animation. Closed controls
// immediately leave the tab order, even when a transition is interrupted.
export function SettingsDisclosure({ open, children }: { open: boolean; children: ReactNode }) {
  return <div className="settings-disclosure" data-open={open} aria-hidden={!open}
    ref={element => { if (element) element.inert = !open; }}>
    <div><div className="settings-disclosure__content">{children}</div></div>
  </div>;
}
