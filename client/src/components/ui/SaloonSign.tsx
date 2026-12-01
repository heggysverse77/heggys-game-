import { useId, type CSSProperties } from 'react';

/**
 * Game Saloon brand: a hanging saloon sign (wood plank, rope, brass rivets), drawn in SVG.
 * `SaloonSign` is the full logo; `SaloonMark` is the compact square for headers and the favicon.
 */

const WOOD_LIGHT = '#A8662F';
const WOOD_DARK = '#6B3A1E';
const BRASS_LIGHT = '#FDE68A';
const BRASS_DARK = '#B7791F';
const INK = '#1C1917';

function Star({ cx, cy, r, fill }: { cx: number; cy: number; r: number; fill: string }) {
  const pts = Array.from({ length: 10 }, (_, i) => {
    const a = (Math.PI / 5) * i - Math.PI / 2;
    const rr = i % 2 === 0 ? r : r * 0.45;
    return `${(cx + rr * Math.cos(a)).toFixed(2)},${(cy + rr * Math.sin(a)).toFixed(2)}`;
  }).join(' ');
  return <polygon points={pts} fill={fill} stroke={INK} strokeWidth={1.5} strokeLinejoin="round" />;
}

export interface SaloonSignProps {
  /** width in px (height follows the 360x210 ratio) */
  width?: number | string;
  /** gentle swing on the ropes */
  swing?: boolean;
  className?: string;
  style?: CSSProperties;
  title?: string;
}

export function SaloonSign({ width = 320, swing = false, className = '', style, title = 'Game Saloon — ألعاب الصحاب' }: SaloonSignProps) {
  const id = useId().replace(/:/g, '');
  return (
    <svg
      viewBox="0 0 360 210"
      width={width}
      role="img"
      aria-label={title}
      className={`${swing ? 'hv-sign-swing' : ''} ${className}`}
      style={{ overflow: 'visible', display: 'block', height: 'auto', maxWidth: '100%', ...style }}
    >
      <defs>
        <linearGradient id={`wood${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={WOOD_LIGHT} />
          <stop offset="100%" stopColor={WOOD_DARK} />
        </linearGradient>
        <radialGradient id={`brass${id}`} cx="35%" cy="35%" r="70%">
          <stop offset="0%" stopColor={BRASS_LIGHT} />
          <stop offset="100%" stopColor={BRASS_DARK} />
        </radialGradient>
      </defs>

      {/* ropes + rings */}
      {[92, 268].map((x) => (
        <g key={x}>
          <line x1={x} y1={2} x2={x} y2={46} stroke="#5C3317" strokeWidth={5} strokeLinecap="round" />
          <line x1={x} y1={2} x2={x} y2={46} stroke="#C08A4E" strokeWidth={2} strokeDasharray="5 4" />
          <circle cx={x} cy={52} r={8} fill="none" stroke={`url(#brass${id})`} strokeWidth={4} />
          <circle cx={x} cy={52} r={8} fill="none" stroke={INK} strokeWidth={1} />
        </g>
      ))}

      {/* plank */}
      <rect x={14} y={58} width={332} height={140} rx={16} fill={INK} transform="translate(5 5)" />
      <rect x={14} y={58} width={332} height={140} rx={16} fill={`url(#wood${id})`} stroke={INK} strokeWidth={5} />
      {/* wood grain */}
      <g stroke="rgba(28,25,23,0.18)" strokeWidth={2} fill="none" strokeLinecap="round">
        <path d="M30 92 C 110 84, 170 100, 250 90 S 320 96, 332 92" />
        <path d="M30 150 C 90 158, 160 142, 230 152 S 310 146, 332 152" />
        <path d="M30 176 C 120 170, 200 182, 332 174" />
      </g>
      <rect x={28} y={72} width={304} height={112} rx={9} fill="none" stroke="#F5D9A6" strokeOpacity={0.55} strokeWidth={2} />

      {/* rivets */}
      {[
        [40, 84],
        [320, 84],
        [40, 172],
        [320, 172],
      ].map(([cx, cy]) => (
        <g key={`${cx}-${cy}`}>
          <circle cx={cx} cy={cy} r={6} fill={`url(#brass${id})`} stroke={INK} strokeWidth={1.5} />
          <circle cx={cx - 1.5} cy={cy - 1.5} r={1.6} fill="#FFFBEB" />
        </g>
      ))}

      {/* name */}
      <text
        x={180}
        y={132}
        textAnchor="middle"
        fontFamily="'Rye', 'Georgia', serif"
        fontSize={40}
        textLength={276}
        lengthAdjust="spacingAndGlyphs"
        fill={BRASS_LIGHT}
        stroke={INK}
        strokeWidth={7}
        strokeLinejoin="round"
        paintOrder="stroke"
        letterSpacing={1}
      >
        Game Saloon
      </text>

      {/* subtitle between two stars */}
      <Star cx={104} cy={160} r={8} fill={BRASS_LIGHT} />
      <Star cx={256} cy={160} r={8} fill={BRASS_LIGHT} />
      <text
        x={180}
        y={168}
        textAnchor="middle"
        fontFamily="'Rakkas', 'Cairo', serif"
        fontSize={24}
        fill="#FFF8EB"
        stroke={INK}
        strokeWidth={4}
        paintOrder="stroke"
        direction="rtl"
      >
        ألعاب الصحاب
      </text>
    </svg>
  );
}

export function SaloonMark({ size = 36, className = '', style }: { size?: number; className?: string; style?: CSSProperties }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} role="img" aria-label="Game Saloon" className={className} style={{ display: 'block', flexShrink: 0, ...style }}>
      <defs>
        <linearGradient id={`mwood${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={WOOD_LIGHT} />
          <stop offset="100%" stopColor={WOOD_DARK} />
        </linearGradient>
      </defs>
      <rect x={4} y={10} width={56} height={46} rx={9} fill={INK} transform="translate(2 2)" />
      <rect x={4} y={10} width={56} height={46} rx={9} fill={`url(#mwood${id})`} stroke={INK} strokeWidth={3} />
      <line x1={18} y1={1} x2={18} y2={10} stroke="#5C3317" strokeWidth={3} strokeLinecap="round" />
      <line x1={46} y1={1} x2={46} y2={10} stroke="#5C3317" strokeWidth={3} strokeLinecap="round" />
      <text
        x={32}
        y={42}
        textAnchor="middle"
        fontFamily="'Rye', 'Georgia', serif"
        fontSize={24}
        fill={BRASS_LIGHT}
        stroke={INK}
        strokeWidth={4}
        paintOrder="stroke"
      >
        GS
      </text>
      <circle cx={11} cy={17} r={2.2} fill={BRASS_LIGHT} stroke={INK} strokeWidth={1} />
      <circle cx={53} cy={17} r={2.2} fill={BRASS_LIGHT} stroke={INK} strokeWidth={1} />
    </svg>
  );
}

export default SaloonSign;
