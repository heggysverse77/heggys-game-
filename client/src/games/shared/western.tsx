import { useEffect, type CSSProperties, type ReactNode } from 'react';
import { Home, RefreshCw, Sparkles, Timer, Trophy } from 'lucide-react';
import { Avatar } from '../../components/ui';
import Button from '../../components/Button/Button';
import { useConfetti } from '../../hooks/useConfetti';
import { useSound } from '../../hooks/useSound';
import { getCardRank } from '../../utils/cardRank.utils';

/**
 * Western saloon UI kit for the Games Hub — the same look as the original game:
 * poker table (CircularGameTable), parchment playing cards, A/K/Q/J rank boards, hard ink shadows.
 */

export const INK = '#1C1917';
export const LEATHER = '#3D180A';
export const PARCHMENT = '#FFF8EB';
export const AMBER = '#D97706';
export const GOLD = '#F59E0B';
export const TAN = '#D4A373';
export const CORAL = '#F86041';
export const TEAL = '#0D9488';

export interface HubPlayer {
  id: string;
  userId: string;
  nickname: string;
  avatarId: string;
  isBot: boolean;
  isHost: boolean;
  totalScore: number;
}

/** Suits used to tell options / categories apart (instead of colors or emoji). */
export const SUITS = [
  { suit: '♠', color: INK },
  { suit: '♥', color: '#DC2626' },
  { suit: '♦', color: '#DC2626' },
  { suit: '♣', color: INK },
] as const;

/* ------------------------------------------------------------------ */
/* Headings, round progress, timer                                     */
/* ------------------------------------------------------------------ */

export function SectionHeader({ chip, title, subtitle }: { chip?: ReactNode; title: ReactNode; subtitle?: ReactNode }) {
  return (
    <div style={{ textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
      {chip && (
        <span
          className="hv-chip-white"
          style={{ marginBottom: 10, display: 'inline-flex', alignItems: 'center', gap: 6, background: PARCHMENT, color: LEATHER, border: `2px solid ${TAN}` }}
        >
          {chip}
        </span>
      )}
      <h1 style={{ fontSize: 'clamp(24px, 5vw, 34px)', fontWeight: 900, color: '#FFF6E5', margin: 0, textShadow: '2px 2px 0px #1A1A1A' }}>
        {title}
      </h1>
      {subtitle && (
        <p style={{ fontSize: 'clamp(14px, 3.5vw, 16px)', fontWeight: 700, color: '#FDE047', margin: '6px 0 0', textShadow: `1px 1px 0px ${LEATHER}` }}>
          {subtitle}
        </p>
      )}
    </div>
  );
}

/** "الجولة 2 من 5" + connected progress dots (a counter pill when there are many steps). */
export function RoundProgress({ current, total, label = 'الجولة' }: { current: number; total: number; label?: string }) {
  return (
    <div className="flex flex-col items-center gap-1.5">
      <h2 className="text-base sm:text-lg font-display font-black text-[#FFF6E5] drop-shadow-[2px_2px_0px_#1A1A1A] m-0">
        {label} {current} من {total}
      </h2>
      {total <= 10 && (
        <div className="flex items-center gap-1.5 sm:gap-2 bg-[#1A1A1A]/70 px-4 py-1.5 rounded-full border-1.5 border-[#FFA646]">
          {Array.from({ length: total }).map((_, idx) => {
            const step = idx + 1;
            const done = step < current;
            const now = step === current;
            return (
              <div key={idx} className="flex items-center">
                <div
                  className={[
                    'w-3.5 h-3.5 sm:w-4 sm:h-4 rounded-full border-2 border-[#1A1A1A] transition-all',
                    now ? 'bg-[#FFA646] ring-3 ring-[#FFA646]/70 scale-125 shadow-[0_0_10px_#FFA646]' : done ? 'bg-[#33A9AC]' : 'bg-white/30',
                  ].join(' ')}
                />
                {idx < total - 1 && (
                  <div className={['w-3 sm:w-6 h-1 rounded-full mx-1 transition-all', done ? 'bg-[#33A9AC]' : 'bg-white/20'].join(' ')} />
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function TimerPill({ seconds }: { seconds: number }) {
  return (
    <div
      aria-live="polite"
      className={[
        'inline-flex items-center gap-2 px-5 sm:px-6 py-2 sm:py-2.5 rounded-full text-white border-2.5 border-[#1A1A1A] font-display font-black text-sm sm:text-base shrink-0 leading-none',
        seconds <= 5 ? 'bg-[#DC2626] shadow-[0_0_16px_rgba(220,38,38,0.6)]' : 'bg-[#F86041] shadow-[0_0_16px_rgba(248,96,65,0.5)]',
      ].join(' ')}
    >
      <Timer className="w-4.5 h-4.5 stroke-[2.5]" />
      <span className="font-mono">{seconds}s</span>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Playing cards                                                       */
/* ------------------------------------------------------------------ */

function CornerIndex({ rank, suit, color, rotate, size = 'sm' }: { rank: string; suit: string; color: string; rotate?: boolean; size?: 'sm' | 'md' }) {
  const fs = size === 'md' ? 'text-sm sm:text-base' : 'text-[10px] sm:text-xs';
  return (
    <div
      className={[
        'pointer-events-none absolute flex flex-col items-center leading-none select-none opacity-70 z-10',
        rotate ? 'bottom-1.5 left-2 sm:bottom-2 sm:left-2.5 rotate-180' : 'top-1.5 right-2 sm:top-2 sm:right-2.5',
      ].join(' ')}
    >
      <span className={`font-mono font-black ${fs}`} style={{ color: INK }}>
        {rank}
      </span>
      <span className={fs} style={{ color }}>
        {suit}
      </span>
    </div>
  );
}

/**
 * Parchment playing card (the same card the original game uses for its question).
 * `fill` makes it fill its parent (e.g. the center of the poker table).
 */
export function PlayingCard({
  rank = 'A',
  suit = '♠',
  suitColor = INK,
  label,
  children,
  fill,
  style,
}: {
  rank?: string;
  suit?: string;
  suitColor?: string;
  label?: ReactNode;
  children: ReactNode;
  fill?: boolean;
  style?: CSSProperties;
}) {
  return (
    <div
      className={[
        'relative overflow-hidden rounded-2xl sm:rounded-3xl bg-gradient-to-b from-[#FFFDF8] to-[#FFF8EB] border-2.5 sm:border-3 border-[#1C1917] shadow-[4px_4px_0px_#1C1917] flex flex-col items-center justify-center text-center p-3 sm:p-4 animate-[pop_0.3s_ease]',
        fill ? 'w-full h-full' : 'w-full',
      ].join(' ')}
      style={style}
    >
      <div className="pointer-events-none absolute inset-1.5 sm:inset-2 rounded-xl border border-[#1C1917]/20 border-dashed" />
      <CornerIndex rank={rank} suit={suit} color={suitColor} />
      <CornerIndex rank={rank} suit={suit} color={suitColor} rotate />
      {label && <span className="text-[10px] sm:text-xs font-body font-black text-[#78350F] mb-0.5 z-10">{label}</span>}
      <div className="z-10 w-full flex-1 flex flex-col items-center justify-center overflow-y-auto px-1">{children}</div>
    </div>
  );
}

/** A selectable answer card (options in trivia / اكدب صح, categories...). */
export function OptionCard({
  index,
  text,
  selected,
  disabled,
  state,
  footer,
  sublabel,
  onClick,
}: {
  index: number;
  text: ReactNode;
  selected?: boolean;
  disabled?: boolean;
  /** after the reveal */
  state?: 'correct' | 'wrong' | 'dim';
  footer?: ReactNode;
  sublabel?: ReactNode;
  onClick?: () => void;
}) {
  const { suit, color } = SUITS[index % SUITS.length];
  const bg =
    state === 'correct'
      ? 'linear-gradient(180deg, #F0FDF4 0%, #DCFCE7 100%)'
      : state === 'wrong'
        ? 'linear-gradient(180deg, #FEF2F2 0%, #FEE2E2 100%)'
        : selected
          ? 'linear-gradient(180deg, #FEF3C7 0%, #FDE68A 100%)'
          : 'linear-gradient(180deg, #FFFDF8 0%, #FFF8EB 100%)';
  const border = state === 'correct' ? '#16A34A' : state === 'wrong' ? '#DC2626' : INK;
  const interactive = !!onClick && !disabled;
  return (
    <button
      type="button"
      onClick={() => interactive && onClick?.()}
      disabled={!interactive}
      aria-pressed={selected}
      className="relative overflow-hidden transition-all duration-150"
      style={{
        background: bg,
        border: `${selected || state === 'correct' ? 3.5 : 2.5}px solid ${border}`,
        borderRadius: 18,
        boxShadow: interactive ? `3.5px 3.5px 0px ${INK}` : state === 'correct' ? `3px 3px 0px #16A34A` : `2px 2px 0px ${INK}`,
        padding: '18px 16px 16px',
        minHeight: 84,
        width: '100%',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        cursor: interactive ? 'pointer' : 'default',
        opacity: state === 'dim' ? 0.5 : 1,
        transform: selected ? 'translate(1.5px, 1.5px)' : 'none',
        fontFamily: 'inherit',
        color: INK,
      }}
    >
      <div className="pointer-events-none absolute inset-1.5 rounded-xl border border-[#1C1917]/15 border-dashed" />
      <span className="pointer-events-none absolute top-1.5 right-2.5 text-sm font-black" style={{ color }} aria-hidden>
        {suit}
      </span>
      <span className="pointer-events-none absolute bottom-1.5 left-2.5 text-sm font-black rotate-180" style={{ color }} aria-hidden>
        {suit}
      </span>
      <span style={{ fontWeight: 900, fontSize: 'clamp(16px, 4vw, 19px)', lineHeight: 1.4, zIndex: 1 }}>{text}</span>
      {sublabel && <span style={{ fontSize: 12, fontWeight: 800, color: '#78350F', zIndex: 1 }}>{sublabel}</span>}
      {footer && <div style={{ zIndex: 1, display: 'flex', flexWrap: 'wrap', gap: 4, justifyContent: 'center' }}>{footer}</div>}
    </button>
  );
}

/** Parchment panel (like the answer cards on the original results screen). */
export function ParchmentPanel({ children, style }: { children: ReactNode; style?: CSSProperties }) {
  return (
    <div
      className="relative overflow-hidden"
      style={{
        background: 'linear-gradient(145deg, #FFFDF8 0%, #FFF3DC 100%)',
        borderRadius: 20,
        border: `2.5px solid ${TAN}`,
        boxShadow: `0 8px 24px -4px rgba(61, 24, 10, 0.35), 0 3px 0px ${LEATHER}`,
        padding: '18px 20px',
        display: 'flex',
        flexDirection: 'column',
        gap: 12,
        width: '100%',
        ...style,
      }}
    >
      <div className="pointer-events-none absolute inset-2.5 rounded-[15px] border border-[#D4A373]/40 border-dashed" />
      <div style={{ position: 'relative', display: 'flex', flexDirection: 'column', gap: 12 }}>{children}</div>
    </div>
  );
}

/** Small player chip with avatar (used for "who picked this" lists). */
export function PlayerChip({ player, trailing }: { player: { nickname: string; avatarId?: string }; trailing?: ReactNode }) {
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        background: '#FFFFFF',
        border: `1.5px solid ${LEATHER}`,
        boxShadow: `1.5px 1.5px 0px ${LEATHER}`,
        padding: '3px 10px 3px 5px',
        borderRadius: 9999,
        fontSize: 13,
        fontWeight: 800,
        color: LEATHER,
      }}
    >
      <Avatar avatarId={player.avatarId} size="xs" ring="none" />
      {player.nickname}
      {trailing}
    </span>
  );
}

export function StatusNote({ children, tone = 'parchment' }: { children: ReactNode; tone?: 'parchment' | 'success' | 'warn' }) {
  const bg = tone === 'success' ? '#DCFCE7' : tone === 'warn' ? '#FEF3C7' : '#FFF6E5';
  return (
    <div className="w-full max-w-lg mx-auto p-3 sm:p-4 rounded-2xl border-3 border-[#1A1A1A] shadow-[4px_4px_0px_#1A1A1A] text-center font-display font-black text-[#1A1A1A] text-sm sm:text-base" style={{ background: bg }}>
      {children}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Rank board (between rounds) and final standings                     */
/* ------------------------------------------------------------------ */

function RankBadge({ position, large }: { position: number; large?: boolean }) {
  const card = getCardRank(position);
  const size = large ? 42 : 38;
  return (
    <div
      title={card.title}
      style={{
        width: size,
        height: size,
        borderRadius: 10,
        background: position === 1 ? '#FEF3C7' : '#FFFFFF',
        border: '2px solid #1A1A1A',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
        boxShadow: '2px 2px 0px #1A1A1A',
        color: card.suitColor,
      }}
    >
      <span className="font-mono font-black text-xs leading-none">{card.rank}</span>
      <span className="text-xs leading-none">{card.suit}</span>
    </div>
  );
}

/** Ranked playing cards: A = 1st, K = 2nd, Q = 3rd, J = 4th... `gained` shows this round's points. */
export function RankBoard({
  players,
  gained = {},
  myId,
  unit = 'نقاط',
  startAt = 1,
}: {
  players: HubPlayer[];
  gained?: Record<string, number>;
  myId?: string | null;
  unit?: string;
  /** rank of the first row (2 when the winner is shown separately) */
  startAt?: number;
}) {
  const ranked = [...players].sort((a, b) => b.totalScore - a.totalScore);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, width: '100%' }}>
      {ranked.map((p, idx) => {
        const position = idx + startAt;
        const first = position === 1;
        const card = getCardRank(position);
        return (
          <div
            key={p.id}
            className="relative overflow-hidden"
            style={{
              background: card.bgGradient,
              border: first ? '3.5px solid #1A1A1A' : '2.5px solid #1A1A1A',
              boxShadow: first ? '5px 5px 0px #1A1A1A' : '3px 3px 0px #1A1A1A',
              borderRadius: 16,
              padding: '12px 16px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              outline: p.id === myId ? `3px solid ${TEAL}` : 'none',
              outlineOffset: 2,
            }}
          >
            <div className="pointer-events-none absolute inset-2 rounded-xl border border-[#1A1A1A]/15 border-dashed" />
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0, flex: 1, zIndex: 1 }}>
              <RankBadge position={position} />
              <div style={{ border: '2px solid #1A1A1A', borderRadius: 9999, overflow: 'hidden', boxShadow: '1.5px 1.5px 0px #1A1A1A', flexShrink: 0 }}>
                <Avatar avatarId={p.avatarId} size="sm" ring={first ? 'gold' : 'none'} />
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                <span style={{ fontWeight: 900, fontSize: 17, color: '#1A1A1A', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {p.nickname}
                  {p.id === myId ? ' (إنت)' : ''}
                </span>
                <span style={{ fontSize: 11, fontWeight: 800, color: '#78350F' }}>{card.shortLabel}</span>
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, zIndex: 1, flexShrink: 0 }}>
              {gained[p.id] ? (
                <span style={{ fontWeight: 900, fontSize: 13, color: '#15803D', background: '#DCFCE7', padding: '3px 10px', borderRadius: 9999, border: '1.5px solid #15803D' }}>
                  +{gained[p.id]}
                </span>
              ) : null}
              <span
                style={{
                  fontWeight: 900,
                  fontSize: 14,
                  padding: '6px 14px',
                  borderRadius: 9999,
                  background: first ? TEAL : '#FEF3C7',
                  color: first ? '#FFFFFF' : '#1A1A1A',
                  border: '2px solid #1A1A1A',
                  boxShadow: '2px 2px 0px #1A1A1A',
                }}
              >
                {p.totalScore} {unit}
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** Two-tab switcher used on results screens (same as the original game). */
export function PhaseTabs<T extends string>({
  tabs,
  value,
  onChange,
}: {
  tabs: { id: T; label: ReactNode }[];
  value: T;
  onChange: (id: T) => void;
}) {
  return (
    <div
      role="tablist"
      style={{ display: 'flex', gap: 8, width: '100%', maxWidth: 440, background: PARCHMENT, padding: 6, borderRadius: 16, border: `2.5px solid ${LEATHER}`, boxShadow: `3px 3px 0px ${LEATHER}`, alignSelf: 'center' }}
    >
      {tabs.map((t, i) => {
        const active = t.id === value;
        return (
          <button
            key={t.id}
            role="tab"
            aria-selected={active}
            type="button"
            onClick={() => onChange(t.id)}
            style={{
              flex: 1,
              padding: '10px 14px',
              borderRadius: 12,
              border: active ? `2px solid ${LEATHER}` : '2px solid transparent',
              background: active ? (i === 0 ? AMBER : GOLD) : 'transparent',
              color: active && i === 0 ? '#FFFFFF' : LEATHER,
              fontWeight: 900,
              fontSize: 14,
              cursor: 'pointer',
              fontFamily: 'inherit',
              boxShadow: active ? `2px 2px 0px ${LEATHER}` : 'none',
            }}
          >
            {t.label}
          </button>
        );
      })}
    </div>
  );
}

/** Host "next" button, or a waiting note for everyone else. */
export function HostAction({
  isHost,
  label,
  waitingText,
  onClick,
  final,
}: {
  isHost: boolean;
  label: string;
  waitingText: string;
  onClick: () => void;
  final?: boolean;
}) {
  return (
    <div style={{ width: '100%', maxWidth: 480, alignSelf: 'center' }}>
      {isHost ? (
        <Button variant={final ? 'primary' : 'secondary'} fullWidth size="lg" icon={<Sparkles style={{ width: 18, height: 18 }} />} onClick={onClick}>
          {label}
        </Button>
      ) : (
        <StatusNote>{waitingText}</StatusNote>
      )}
    </div>
  );
}

/** Final screen: Ace champion card + ranked cards + rematch (same as the original game's final). */
export function FinalStandings({
  players,
  isHost,
  myId,
  subtitle,
  winnerLabel = 'نقطة',
  extra,
  onRematch,
  onLeave,
}: {
  players: HubPlayer[];
  isHost: boolean;
  myId?: string | null;
  subtitle?: ReactNode;
  winnerLabel?: string;
  extra?: ReactNode;
  onRematch: () => void;
  onLeave?: () => void;
}) {
  const { celebrate } = useConfetti();
  const { play } = useSound();
  useEffect(() => {
    celebrate();
    play('win');
  }, [celebrate, play]);

  const ranked = [...players].sort((a, b) => b.totalScore - a.totalScore);
  const winner = ranked[0];
  const ace = getCardRank(1);

  return (
    <div className="hv-container" dir="rtl" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 22, maxWidth: 740, paddingBlock: 12, width: '100%' }}>
      <SectionHeader chip={<><Sparkles style={{ width: 16, height: 16, color: '#FFA646' }} /> انتهاء اللعبة وتتويج الفائزين</>} title="النتيجة النهائية" subtitle={subtitle} />

      {winner && (
        <div
          className="relative overflow-hidden"
          style={{
            width: '100%',
            background: ace.bgGradient,
            border: `3.5px solid ${ace.borderColor}`,
            borderRadius: 22,
            boxShadow: `6px 6px 0px ${INK}`,
            padding: '28px 20px',
            textAlign: 'center',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 14,
          }}
        >
          <div className="pointer-events-none absolute inset-2.5 sm:inset-3 rounded-2xl border-1.5 border-[#1C1917]/25 border-dashed" />
          <CornerIndex rank={ace.rank} suit={ace.suit} color={ace.suitColor} size="md" />
          <CornerIndex rank={ace.rank} suit={ace.suit} color={ace.suitColor} size="md" rotate />
          <div style={{ width: 72, height: 72, borderRadius: 20, background: 'linear-gradient(135deg, #F59E0B, #EA580C)', border: `3px solid ${INK}`, display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: `3px 3px 0px ${INK}` }}>
            <Trophy style={{ width: 38, height: 38, color: '#FFFFFF' }} />
          </div>
          <div style={{ background: INK, color: '#FDE047', padding: '6px 18px', borderRadius: 9999, fontSize: 13, fontWeight: 900, border: `2px solid ${GOLD}`, boxShadow: `2px 2px 0px ${INK}` }}>
            {ace.title}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 12 }}>
            <div style={{ border: `2.5px solid ${INK}`, borderRadius: 9999, overflow: 'hidden', boxShadow: `2px 2px 0px ${INK}` }}>
              <Avatar avatarId={winner.avatarId} size="lg" ring="gold" />
            </div>
            <span style={{ fontSize: 'clamp(24px, 5.5vw, 32px)', fontWeight: 900, color: INK }}>{winner.nickname}</span>
          </div>
          <span style={{ fontSize: 16, fontWeight: 900, padding: '8px 24px', borderRadius: 9999, background: TEAL, color: '#FFFFFF', border: `2px solid ${INK}`, boxShadow: `3px 3px 0px ${INK}` }}>
            {winner.totalScore} {winnerLabel}
          </span>
        </div>
      )}

      {ranked.length > 1 && <RankBoard players={ranked.slice(1)} myId={myId} unit={winnerLabel} startAt={2} />}

      {extra}

      <div style={{ display: 'flex', gap: 16, width: '100%', maxWidth: 520, flexWrap: 'wrap', marginTop: 8 }}>
        {isHost && (
          <div style={{ flex: 1, minWidth: 200 }}>
            <Button variant="secondary" fullWidth size="lg" icon={<RefreshCw style={{ width: 18, height: 18 }} />} onClick={onRematch}>
              العب مجدداً
            </Button>
          </div>
        )}
        {onLeave && (
          <div style={{ flex: 1, minWidth: 200 }}>
            <Button variant="ghost" fullWidth size="lg" icon={<Home style={{ width: 18, height: 18 }} />} onClick={onLeave}>
              العودة للرئيسية
            </Button>
          </div>
        )}
      </div>
      {!isHost && <StatusNote>في انتظار المضيف يبدأ لعبة جديدة...</StatusNote>}
    </div>
  );
}
