import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '../hooks/useT';
import { ArrowLeftIcon, MoreIcon, MouseIcon, PenDrawIcon, PowerIcon, ResetIcon, ScaleIcon } from './ConsoleIcons';
import '../styles/enhancements-guide.css';

function ConsoleDemo({ action }: { action: string }) {
  const t = useT();
  return (
    <svg className="console-demo" viewBox="0 0 336 224" role="img" aria-label={t('builder.descriptions.guideImage')}>
      <g aria-hidden="true">
        <rect width="336" height="224" fill="var(--panel)" />
        <g transform="translate(12 11)"><ArrowLeftIcon /></g>
        <g transform="translate(48 11)"><ScaleIcon /></g>
        <circle cx="88" cy="23" r="4" fill="var(--success)" />
        <text x="99" y="28" fontSize="15">Sanaka</text>
        <rect x="204" y="5" width="40" height="36" rx="13" fill="var(--primary-soft)" />
        <g transform="translate(212 11)"><MoreIcon /></g>
        <g transform="translate(257 11)"><ResetIcon /></g>
        <g transform="translate(299 11)" color="var(--danger)"><PowerIcon /></g>

        {/* A small desktop landscape behind the menu. */}
        <path fill="var(--primary-soft)" d="M0 46h336v178H0z" />
        <circle cx="63" cy="97" r="26" fill="#ffdb9b" />
        <path fill="var(--primary)" opacity=".52" d="M0 154Q40 110 92 139T206 108T336 87V224H0Z" />
        <path fill="var(--primary-strong)" d="M0 133C63 139 65 193 183 154S270 90 336 110V224H0Z" />
        <path fill="var(--panel)" opacity=".38" d="M0 202C100 120 219 226 336 144V224H0Z" />
        <g className="console-demo__menu">
          <rect x="73" y="50" width="248" height="136" rx="19" fill="var(--panel)" />
          <g transform="translate(91 63)"><PenDrawIcon /></g>
          <text x="120" y="78">{t('console.touchMode')}</text>
          <g transform="translate(91 99)"><MouseIcon /></g>
          <text x="120" y="114">{t('console.mouseMode')}</text>
          <path d="m287 108 5 5 10-11" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          <path d="M89 128H305" stroke="var(--line)" />
          <rect className="console-demo__selection" x="81" y="135" width="232" height="43" rx="14" />
          <text x="94" y="162" fontSize={action.length > 22 ? 11 : 15} fontWeight="600">{action}</text>
        </g>
        <circle className="console-demo__ripple" cx="224" cy="23" r="21" />
        <circle className="console-demo__ripple console-demo__ripple--install" cx="284" cy="156" r="23" />
        <g className="console-demo__hand">
          <path d="M-5 27V5a5 5 0 0 1 10 0v12a4.6 4.6 0 0 1 9.2 0v2a4.5 4.5 0 0 1 9 0v3a4.4 4.4 0 0 1 8.8 0v12c0 11-8 19-19 19H9c-6 0-10-3-14-8l-12-16c-3-5 2-10 7-7Z"
            fill="#fffafc" stroke="#352940" strokeWidth="2.5" strokeLinejoin="round" />
        </g>
      </g>
    </svg>
  );
}

export function EnhancementsGuide({ close }: { close: () => void }) {
  const t = useT();
  const [playback, setPlayback] = useState(0);
  const action = window.SanakaNative ? t('builder.descriptions.guideAction') : t('console.enhancements');
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useEffect(() => {
    const back = (event: Event) => {
      event.preventDefault();
      close();
    };
    window.addEventListener('android:back', back);
    return () => window.removeEventListener('android:back', back);
  }, [close]);

  return createPortal(
    <dialog ref={dialog} className="enhancements-guide" aria-labelledby="guide-title" aria-describedby="guide-steps"
      onCancel={(event) => { event.preventDefault(); close(); }}>
      <div className="enhancements-guide__body">
        <div>
          <h2 id="guide-title">{t('console.enhancements')}</h2>
          <div id="guide-steps">
            <p>{t('builder.descriptions.guideIntro')}</p>
            <div className="enhancements-guide__action">
              <span role="img" aria-label={t('console.more')}><MoreIcon /></span>
              <span aria-hidden="true">»</span>
              <strong>{action}</strong>
            </div>
            <p>{t('builder.descriptions.guideNext')}</p>
          </div>
        </div>
        <ConsoleDemo key={playback} action={action} />
      </div>
      <footer>
        <button className="enhancements-guide__replay" type="button" onClick={() => setPlayback(n => n + 1)}>
          <ResetIcon />{t('builder.descriptions.guideReplay')}
        </button>
        <button className="button button--primary" type="button" onClick={close}>{t('builder.descriptions.guideDismiss')}</button>
      </footer>
    </dialog>, document.body
  );
}
