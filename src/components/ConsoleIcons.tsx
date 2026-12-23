import paths from '../assets/console-icons.json';

function glyph(name: keyof typeof paths) {
  return function ConsoleIcon() {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24" width="24" height="24" fill="none"
        stroke="currentColor" strokeWidth={name === 'more' ? 3.5 : 2}
        strokeLinecap="round" strokeLinejoin="round">
        <path d={paths[name]} />
      </svg>
    );
  };
}

export const ArrowLeftIcon = glyph('back');
export const InfoCircleIcon = glyph('info');
export const OpticalDiscIcon = glyph('disc');
export const ResetIcon = glyph('reset');
export const PowerIcon = glyph('power');
export const ScaleIcon = glyph('scale');
export const MoreIcon = glyph('more');
export const KeyboardIcon = glyph('keyboard');
export const DisconnectIcon = glyph('close');

export const CpuIcon = glyph('cpu');
export const MemoryIcon = glyph('memory');
export const DriveIcon = glyph('drive');
export const ScreenIcon = glyph('screen');
export const EditIcon = glyph('edit');
export const PlayIcon = glyph('play');
export const HomeIcon = glyph('home');
export const ChevronIcon = glyph('chevron');

export const PenDrawIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" width="18" height="18">
    {/* 平板/触控板底座 */}
    <path d="M2 14 L12 6 L22 14 L12 22 Z" />
    <path d="M2 14 L2 16 L12 24 L22 16 L22 14" />
    {/* 触控笔 */}
    <path d="M14 4 L18 2 L20 6 L16 8 Z" fill="currentColor" opacity="0.2" />
    <path d="M14 4 L18 2 L20 6 L16 8 Z" />
    <line x1="16" y1="8" x2="12" y2="14" />
    {/* 笔尖触点 */}
    <circle cx="12" cy="14" r="1.5" fill="currentColor" />
  </svg>
);

export const MouseIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" width="18" height="18">
    {/* 鼠标主体轮廓 */}
    <rect x="6" y="3" width="12" height="18" rx="6" />
    {/* 滚轮 */}
    <line x1="12" y1="7" x2="12" y2="10" />
    {/* 左右键分隔线 */}
    <path d="M6 9 L18 9" />
    {/* 鼠标线 */}
    <path d="M12 3 Q12 0 14 0" />
  </svg>
);

