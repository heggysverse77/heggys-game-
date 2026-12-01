import { useId, type CSSProperties } from 'react';

/**
 * A brass flip-top lighter with an engraved sheriff star, drawn in SVG.
 * `lit` opens a flickering flame; `size` is the height in px.
 */
export default function WesternLighter({
  size = 64,
  lit = true,
  className = '',
  style,
  label = 'الولاعة',
}: {
  size?: number;
  lit?: boolean;
  className?: string;
  style?: CSSProperties;
  label?: string;
}) {
  const id = useId().replace(/:/g, '');
  const INK = '#1C1917';
  const starPts = Array.from({ length: 10 }, (_, i) => {
    const a = (Math.PI / 5) * i - Math.PI / 2;
    const r = i % 2 === 0 ? 8 : 3.6;
    return `${(30 + r * Math.cos(a)).toFixed(2)},${(80 + r * Math.sin(a)).toFixed(2)}`;
  }).join(' ');

  return (
    <svg
      viewBox="0 0 84 112"
      height={size}
      width={(size * 84) / 112}
      role="img"
      aria-label={label}
      className={className}
      style={{ display: 'block', overflow: 'visible', flexShrink: 0, ...style }}
    >
      <defs>
        <linearGradient id={`brass${id}`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#9A6B16" />
          <stop offset="22%" stopColor="#FDE68A" />
          <stop offset="48%" stopColor="#E0A93B" />
          <stop offset="100%" stopColor="#8A5A12" />
        </linearGradient>
        <linearGradient id={`steel${id}`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#A8A29E" />
          <stop offset="40%" stopColor="#F5F5F4" />
          <stop offset="100%" stopColor="#78716C" />
        </linearGradient>
      </defs>

      {/* open lid, tipped back on its hinge */}
      <rect
        x={10}
        y={30}
        width={44}
        height={26}
        rx={7}
        fill={`url(#brass${id})`}
        stroke={INK}
        strokeWidth={2.5}
        transform={lit ? 'rotate(90 54 56)' : undefined}
        style={{ transition: 'transform 300ms ease' }}
      />

      {/* chimney + flint wheel (visible when open) */}
      {lit && (
        <>
          <rect x={17} y={34} width={26} height={22} rx={2} fill={`url(#steel${id})`} stroke={INK} strokeWidth={2} />
          {[0, 1, 2].flatMap((r) =>
            [0, 1, 2].map((c) => <circle key={`${r}-${c}`} cx={23 + c * 7} cy={40 + r * 6} r={1.7} fill={INK} />)
          )}
          <circle cx={48} cy={42} r={6.5} fill="#78716C" stroke={INK} strokeWidth={2} />
          {[0, 1, 2, 3].map((i) => (
            <line key={i} x1={48 + 6.5 * Math.cos((i * Math.PI) / 4)} y1={42 + 6.5 * Math.sin((i * Math.PI) / 4)} x2={48 - 6.5 * Math.cos((i * Math.PI) / 4)} y2={42 - 6.5 * Math.sin((i * Math.PI) / 4)} stroke="#44403C" strokeWidth={1.2} />
          ))}
          {/* flame */}
          <g className="hv-flame">
            <path d="M30 4 C40 16 42 24 38 31 C36 35 24 35 22 31 C18 24 20 16 30 4 Z" fill="#F97316" stroke={INK} strokeWidth={1.8} strokeLinejoin="round" />
            <path d="M30 13 C35 20 36 25 33.5 30 C32 32 28 32 26.5 30 C24 25 25 20 30 13 Z" fill="#FDE047" />
            <ellipse cx={30} cy={31.5} rx={3.2} ry={2} fill="#60A5FA" />
          </g>
        </>
      )}

      {/* body */}
      <rect x={10} y={54} width={44} height={54} rx={7} fill={INK} transform="translate(3 3)" />
      <rect x={10} y={54} width={44} height={54} rx={7} fill={`url(#brass${id})`} stroke={INK} strokeWidth={2.5} />
      <line x1={10} y1={60} x2={54} y2={60} stroke={INK} strokeWidth={1.6} />
      <rect x={52} y={54} width={5} height={9} rx={1.5} fill="#B7791F" stroke={INK} strokeWidth={1.5} />
      <rect x={16} y={64} width={28} height={38} rx={4} fill="none" stroke="#7A4E0F" strokeWidth={1.4} strokeDasharray="2.2 2" />
      <polygon points={starPts} fill="#8A5A12" stroke="#5C3A0B" strokeWidth={1} />
      <circle cx={30} cy={80} r={1.8} fill="#FDE68A" />
      <rect x={14} y={63} width={3.5} height={40} rx={1.75} fill="#FFFFFF" opacity={0.35} />
    </svg>
  );
}
