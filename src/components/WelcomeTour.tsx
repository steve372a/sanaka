import { useEffect, useRef, useState } from 'react';
import { useAppStore } from '../store/AppStore';
import { useT } from '../hooks/useT';
import { isWebMode } from '../lib/webMode';
import { TourIllustration } from './TourIllustration';
import '../styles/welcome-tour.css';

// Chapter boundaries in milliseconds. The platform-specific scene has the same slot everywhere.
const starts = [0, 4000, 8000, 13000, 17500, 21500, 25500, 30000];
const duration = starts[starts.length - 1];
export function tourChapters(android: boolean, windows: boolean) {
  return ['devices', 'cpu', 'gpu', 'share', android ? 'touch' : windows ? 'drag' : 'screen', 'snapshot', 'remote'] as const;
}
export type TourScene = ReturnType<typeof tourChapters>[number];

export function WelcomeTour() {
  const { settings, appMeta } = useAppStore();
  const t = useT();
  const android = !!window.SanakaNative || appMeta?.platform === 'android';
  const chapters = tourChapters(android, !isWebMode() && appMeta?.platform === 'win32');
  const reduced = settings.reduceMotion || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const [visible, setVisible] = useState(!document.hidden);
  const [time, setTime] = useState(0);
  const clock = useRef(0);
  const index = starts.findIndex(end => end > time) - 1;
  const scene = chapters[index];
  const elapsed = time - starts[index];
  const length = starts[index + 1] - starts[index];
  // Fade both illustration and caption on the same clock, including the loop seam.
  const edge = Math.min(1, elapsed / 350, (length - elapsed) / 350);
  const opacity = edge * edge * (3 - 2 * edge);

  useEffect(() => {
    const change = () => setVisible(!document.hidden);
    document.addEventListener('visibilitychange', change);
    return () => document.removeEventListener('visibilitychange', change);
  }, []);
  useEffect(() => {
    if (!visible) return;
    let frame: number;
    let previous = performance.now();
    const update = (now: number) => {
      clock.current = (clock.current + Math.max(0, now - previous)) % duration;
      previous = Math.max(previous, now);
      setTime(clock.current);
      frame = requestAnimationFrame(update);
    };
    frame = requestAnimationFrame(update);
    return () => cancelAnimationFrame(frame);
  }, [visible]);

  return <div className="welcome-tour" data-scene={scene}>
    <div className="welcome-tour__stage" style={{ opacity }}>
      <TourIllustration scene={scene} phase={reduced ? .56 : elapsed / length} android={android} />
      <div className="welcome-tour__caption" key={scene}>
        <strong>{t(`app.welcome.tour.${scene}`)}</strong>
        <p>{t(`app.welcome.tour.${scene}Text`)}</p>
      </div>
    </div>
  </div>;
}
