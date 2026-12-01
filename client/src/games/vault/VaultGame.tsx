import { useEffect, useMemo, useRef, useState } from 'react';
import { BellRing, Check, Coins, Crown, Eye, EyeOff, Lock, Repeat, Shield, SkipForward, UserX, Users, X } from 'lucide-react';
import { Avatar, Spinner } from '../../components/ui';
import CircularGameTable, { type TablePlayer } from '../../components/game/CircularGameTable';
import { useAuth } from '../../hooks/useAuth';
import { useSocket } from '../../hooks/useSocket';
import { useSound } from '../../hooks/useSound';
import { emitRematch } from '../../socket/lobby.events';
import {
  PlayingCard,
  RoundProgress,
  TimerPill,
  StatusNote,
  ParchmentPanel,
  PlayerChip,
  RankBoard,
  PhaseTabs,
  HostAction,
  FinalStandings,
  INK,
  type HubPlayer,
} from '../shared/western';
import {
  ROLE_INFO,
  emitVaultApprove,
  emitVaultGetState,
  emitVaultGuard,
  emitVaultNext,
  emitVaultPeek,
  emitVaultPlay,
  emitVaultPropose,
  emitVaultVote,
  onVaultPrivate,
  onVaultState,
  type VaultPrivatePayload,
  type VaultProposal,
  type VaultStatePayload,
} from './vault.events';

interface VaultGameProps {
  gameId: string;
  onLeaveGame?: () => void;
}

const RED_SUITS = new Set(['♥', '♦']);
const rankLabel = (v: number) => (v === 1 ? 'A' : String(v));

/** A small number playing card (hand, played cards). */
function NumberCard({
  value,
  suit = '♠',
  selected,
  disabled,
  dim,
  flipped,
  onClick,
  size = 'md',
}: {
  value: number;
  suit?: string;
  selected?: boolean;
  disabled?: boolean;
  dim?: boolean;
  /** forger preview: shows the flipped value under the original */
  flipped?: boolean;
  onClick?: () => void;
  size?: 'sm' | 'md';
}) {
  const w = size === 'sm' ? 38 : 58;
  const h = size === 'sm' ? 52 : 80;
  const interactive = !!onClick && !disabled;
  return (
    <button
      type="button"
      onClick={() => interactive && onClick?.()}
      disabled={!interactive}
      aria-pressed={selected}
      aria-label={`${rankLabel(value)} ${suit}${flipped ? ` (مقلوب ${10 - value})` : ''}`}
      className="relative transition-transform duration-150"
      style={{
        width: w,
        height: h,
        borderRadius: 8,
        background: selected ? 'linear-gradient(180deg, #FEF3C7 0%, #FDE68A 100%)' : flipped ? 'linear-gradient(180deg, #EDE9FE 0%, #DDD6FE 100%)' : 'linear-gradient(180deg, #FFFFFF 0%, #FFF8EB 100%)',
        border: `${selected ? 3 : 2}px solid ${INK}`,
        boxShadow: interactive ? `2.5px 2.5px 0px ${INK}` : 'none',
        transform: selected ? 'translateY(-8px)' : 'none',
        opacity: dim ? 0.45 : 1,
        cursor: interactive ? 'pointer' : 'default',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        lineHeight: 1,
        fontFamily: 'inherit',
        flexShrink: 0,
      }}
    >
      <span className="font-mono font-black" style={{ fontSize: size === 'sm' ? 15 : 22, color: INK }}>
        {rankLabel(value)}
      </span>
      <span style={{ fontSize: size === 'sm' ? 14 : 20, color: RED_SUITS.has(suit) ? '#DC2626' : INK }}>{suit}</span>
      {flipped && (
        <span className="absolute bottom-1 font-mono font-black text-[10px] text-[#6D28D9]" dir="ltr">
          → {10 - value}
        </span>
      )}
    </button>
  );
}

/** Heists vs alarms tracker (3 slots each). */
function Scoreline({ successes, alarms }: { successes: number; alarms: number }) {
  const slot = (filled: boolean, kind: 'gold' | 'alarm', i: number) => (
    <span
      key={`${kind}${i}`}
      className="w-8 h-8 sm:w-9 sm:h-9 rounded-full border-2 border-[#1C1917] flex items-center justify-center shadow-[1.5px_1.5px_0px_#1C1917]"
      style={{ background: filled ? (kind === 'gold' ? '#F59E0B' : '#DC2626') : 'rgba(255,248,235,0.35)' }}
    >
      {kind === 'gold' ? <Coins className="w-4 h-4" style={{ color: filled ? INK : '#FFF8EB' }} /> : <BellRing className="w-4 h-4" style={{ color: filled ? '#FFFFFF' : '#FFF8EB' }} />}
    </span>
  );
  return (
    <div className="flex items-center gap-3 sm:gap-5 px-4 py-2 rounded-full bg-[#1A1A1A]/70 border-1.5 border-[#FFA646]">
      <div className="flex items-center gap-1.5" aria-label={`سرقات ناجحة ${successes} من 3`}>
        {[0, 1, 2].map((i) => slot(i < successes, 'gold', i))}
      </div>
      <span className="font-display font-black text-[#FFF6E5] text-sm">ضد</span>
      <div className="flex items-center gap-1.5" aria-label={`إنذارات ${alarms} من 3`}>
        {[0, 1, 2].map((i) => slot(i < alarms, 'alarm', i))}
      </div>
    </div>
  );
}

/** A selectable player row (crew picker, votes, abilities). */
function PlayerButton({
  player,
  selected,
  disabled,
  tone = 'amber',
  trailing,
  onClick,
}: {
  player: HubPlayer;
  selected?: boolean;
  disabled?: boolean;
  tone?: 'amber' | 'red' | 'teal';
  trailing?: React.ReactNode;
  onClick?: () => void;
}) {
  const bg = selected ? (tone === 'red' ? '#FECACA' : tone === 'teal' ? '#CCFBF1' : '#FDE68A') : '#FFFFFF';
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={selected}
      className="flex items-center gap-2 p-2 rounded-xl border-2 border-[#1C1917] font-display font-black text-sm cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
      style={{ background: bg, boxShadow: selected ? 'none' : '2px 2px 0px #1C1917' }}
    >
      <Avatar avatarId={player.avatarId} size="xs" ring="none" />
      <span className="flex-1 text-right truncate">{player.nickname}</span>
      {trailing}
    </button>
  );
}

/** One proposal line: boss, crew, and (once resolved) who approved. */
function ProposalRow({ p, name }: { p: VaultProposal; name: (id: string) => string }) {
  const yes = Object.entries(p.approvals).filter(([, v]) => v).map(([id]) => id);
  const no = Object.entries(p.approvals).filter(([, v]) => !v).map(([id]) => id);
  return (
    <div className="w-full rounded-xl border-2 border-[#1C1917] bg-white/80 p-2 flex flex-col gap-1 text-sm">
      <div className="flex items-center gap-2 font-black text-[#3D180A]">
        <Crown className="w-4 h-4 text-[#B45309]" />
        <span>{name(p.bossId)} اختار: {p.crew.map(name).join('، ')}</span>
        <span className="mr-auto px-2 rounded-full border-1.5 border-[#1C1917] text-xs" style={{ background: p.approved ? '#DCFCE7' : '#FEE2E2' }}>
          {p.approved ? 'اتوافق' : 'اترفض'}
        </span>
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs font-black">
        <span className="inline-flex items-center gap-1 text-[#15803D]">
          <Check className="w-3.5 h-3.5" /> {yes.map(name).join('، ') || '—'}
        </span>
        <span className="inline-flex items-center gap-1 text-[#B91C1C]">
          <X className="w-3.5 h-3.5" /> {no.map(name).join('، ') || '—'}
        </span>
      </div>
    </div>
  );
}

const WIN_REASONS: Record<string, string> = {
  SNITCHES_CAUGHT: 'العصابة دخّلت كل الوشاة السجن',
  HEISTS_DONE: 'العصابة نجحت في 3 سرقات',
  TOO_MANY_ALARMS: 'الإنذار ضرب 3 مرات',
  NIGHTS_OVER: 'الليالي خلصت والخزنة لسه مقفولة',
};

/**
 * "عصابة السطو الكبير": rotating boss, crew approvals, secret specialties and hidden snitches on the poker table.
 */
export default function VaultGame({ gameId, onLeaveGame }: VaultGameProps) {
  const { user } = useAuth();
  const { socket, status } = useSocket();
  const { play } = useSound();

  const [state, setState] = useState<VaultStatePayload | null>(null);
  const [priv, setPriv] = useState<VaultPrivatePayload | null>(null);
  const [showRole, setShowRole] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [tab, setTab] = useState<'night' | 'rank'>('night');
  const [picked, setPicked] = useState<string[]>([]);
  const [forge, setForge] = useState(false);
  const phaseKey = useRef('');

  useEffect(() => {
    if (!socket || status !== 'connected') return;
    const offs = [
      onVaultState((p) => {
        if (p.gameId !== gameId) return;
        const key = `${p.round}:${p.phase}:${p.rejections}`;
        if (key !== phaseKey.current) {
          if (p.phase === 'PROPOSE') {
            setPicked([]);
            if (p.rejections === 0) play('round_start');
          }
          if (p.phase === 'HEIST') setForge(false);
          if (p.phase === 'REVEAL') play(p.reveal?.success ? 'correct' : 'wrong');
          if (p.phase === 'NIGHT_END') setTab('night');
          phaseKey.current = key;
        }
        setState(p);
        setSecondsLeft(p.secondsLeft);
      }),
      onVaultPrivate((p) => {
        if (p.gameId === gameId) setPriv(p);
      }),
    ];
    emitVaultGetState(gameId);
    return () => offs.forEach((off) => off());
  }, [socket, status, gameId, play]);

  useEffect(() => {
    if (!state || state.phase === 'FINISHED') return;
    const t = setInterval(() => setSecondsLeft((s) => Math.max(0, s - 1)), 1000);
    return () => clearInterval(t);
  }, [state]);

  const playersById = useMemo(
    () => Object.fromEntries((state?.players ?? []).map((p) => [p.id, p])) as Record<string, HubPlayer>,
    [state]
  );

  if (!state) {
    return (
      <div className="flex flex-col items-center gap-4 py-16">
        <Spinner size="lg" />
        <StatusNote>جاري تحميل اللعبة...</StatusNote>
      </div>
    );
  }

  const me = state.players.find((p) => p.userId === user?.id) ?? null;
  const isHost = state.hostUserId === user?.id;
  const name = (id: string) => playersById[id]?.nickname ?? 'لاعب';
  const jailed = new Set(state.jailed);
  const amJailed = !!me && jailed.has(me.id);
  const activePlayers = state.players.filter((p) => state.playerIds.includes(p.id) && !jailed.has(p.id));

  /* ---------------- FINISHED ---------------- */
  if (state.phase === 'FINISHED') {
    const snitches = (state.snitchIds ?? []).map((id) => playersById[id]).filter(Boolean);
    const gangWon = state.winner === 'gang';
    return (
      <FinalStandings
        players={state.players}
        isHost={isHost}
        myId={me?.id ?? null}
        subtitle={`${gangWon ? 'العصابة كسبت' : 'الوشاة كسبوا'} • ${WIN_REASONS[state.winReason ?? ''] ?? ''}`}
        onRematch={() => emitRematch({ gameId })}
        onLeave={onLeaveGame}
        extra={
          <div className="flex flex-col items-center gap-3 w-full">
            {snitches.length > 0 && (
              <PlayingCard rank="J" suit="♠" label={snitches.length > 1 ? 'الوشاة كانوا' : 'الواشي كان'}>
                <div className="flex flex-wrap justify-center gap-4 py-2">
                  {snitches.map((s) => (
                    <div key={s.id} className="flex flex-col items-center gap-1">
                      <div style={{ border: `2.5px solid ${INK}`, borderRadius: 9999, overflow: 'hidden', boxShadow: `2px 2px 0px ${INK}` }}>
                        <Avatar avatarId={s.avatarId} size="lg" ring="none" />
                      </div>
                      <span className="text-xl font-display font-black text-[#B91C1C]">{s.nickname}</span>
                    </div>
                  ))}
                </div>
              </PlayingCard>
            )}
            {state.roles && (
              <ParchmentPanel>
                <span style={{ fontWeight: 900, color: '#3D180A' }}>الأدوار</span>
                <div className="flex flex-wrap gap-2">
                  {Object.entries(state.roles).map(([id, role]) => (
                    <PlayerChip
                      key={id}
                      player={{ nickname: name(id), avatarId: playersById[id]?.avatarId }}
                      trailing={<span style={{ color: role === 'snitch' ? '#B91C1C' : '#B45309' }}>{ROLE_INFO[role].name}</span>}
                    />
                  ))}
                </div>
              </ParchmentPanel>
            )}
          </div>
        }
      />
    );
  }

  const lastNight = state.history[state.history.length - 1];

  /* ---------------- NIGHT_END ---------------- */
  if (state.phase === 'NIGHT_END' && lastNight) {
    const isLastNight = !!state.winner || state.round >= state.totalRounds;
    const title = lastNight.autoFail ? 'الفرق اترفضت 3 مرات' : lastNight.success ? 'الخزنة اتفتحت' : 'الإنذار ضرب';
    return (
      <div className="hv-container" dir="rtl" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 18, maxWidth: 740, paddingBlock: 12, width: '100%' }}>
        <RoundProgress current={state.round} total={state.totalRounds} label="الليلة" />
        <Scoreline successes={state.successes} alarms={state.alarms} />
        <PhaseTabs
          tabs={[
            { id: 'night', label: 'ملخص الليلة' },
            { id: 'rank', label: 'جدول الترتيب' },
          ]}
          value={tab}
          onChange={setTab}
        />
        {tab === 'night' ? (
          <>
            <PlayingCard rank={lastNight.success ? 'A' : '2'} suit={lastNight.success ? '♠' : '♥'} suitColor={lastNight.success ? INK : '#DC2626'} label={`الليلة ${lastNight.night}`}>
              <div className="flex flex-col items-center gap-1 py-2">
                <span className="text-2xl sm:text-3xl font-display font-black" style={{ color: lastNight.success ? '#15803D' : '#B91C1C' }}>
                  {title}
                </span>
                {!lastNight.autoFail && (
                  <span className="text-sm font-black text-[#78350F]">
                    المجموع {lastNight.total} • الهدف {lastNight.target.min} – {lastNight.target.max}
                  </span>
                )}
              </div>
            </PlayingCard>
            <ParchmentPanel>
              <span style={{ fontWeight: 900, color: '#3D180A' }}>اختيارات الزعماء</span>
              {lastNight.proposals.map((p, i) => (
                <ProposalRow key={i} p={p} name={name} />
              ))}
              {!lastNight.autoFail && (
                <>
                  <span style={{ fontWeight: 900, color: '#3D180A' }}>الكروت اللي اتلعبت (مين لعب إيه سر)</span>
                  <div className="flex flex-wrap gap-2 justify-center">
                    {lastNight.playedValues.map((v, i) => (
                      <NumberCard key={i} value={v} suit={['♠', '♥', '♦', '♣'][i % 4]} size="sm" />
                    ))}
                  </div>
                </>
              )}
              {!lastNight.success && !lastNight.autoFail && (
                <span style={{ fontWeight: 900, color: '#3D180A' }}>
                  {lastNight.accusedId
                    ? lastNight.accusedWasSnitch
                      ? `الترابيزة اتهمت ${name(lastNight.accusedId)}... وطلع واشي! دخل السجن`
                      : `الترابيزة اتهمت ${name(lastNight.accusedId)} وطلع بريء، إنذار زيادة`
                    : 'محدش اتهم حد بالأغلبية'}
                </span>
              )}
              {lastNight.protectedId && (
                <span className="inline-flex items-center gap-2 font-black text-[#0F766E]">
                  <Shield className="w-4 h-4" /> الحارس حمى {name(lastNight.protectedId)} الليلة دي
                </span>
              )}
            </ParchmentPanel>
          </>
        ) : (
          <RankBoard players={state.players} gained={lastNight.points} myId={me?.id ?? null} />
        )}
        <HostAction
          isHost={isHost}
          final={isLastNight}
          label={isLastNight ? 'كشف الوشاة والتتويج' : 'الليلة اللي بعدها'}
          waitingText={isLastNight ? 'في انتظار المضيف يكشف الوشاة...' : 'في انتظار المضيف يبدأ الليلة اللي بعدها...'}
          onClick={() => emitVaultNext(gameId)}
        />
      </div>
    );
  }

  /* ---------------- PROPOSE / APPROVE / HEIST / REVEAL / VOTE ---------------- */
  const crew = new Set(state.crew);
  const approved = new Set(state.approvedPlayerIds);
  const played = new Set(state.playedPlayerIds);
  const voted = new Set(state.votedPlayerIds);
  const isBoss = me?.id === state.bossId;
  const inCrew = !!me && crew.has(me.id);
  const needed = Math.min(state.crewSize, activePlayers.length);
  const role = priv?.role;
  const canUseAbility = !!priv && !priv.abilityUsed && !amJailed;

  const tablePlayers: TablePlayer[] = state.players.map((p) => {
    const base = { id: p.id, nickname: p.nickname, avatarId: p.avatarId, isMe: p.id === me?.id };
    if (jailed.has(p.id)) return { ...base, isDisabled: true, hasActed: false, statusText: 'في السجن' };
    const tag = p.id === state.bossId ? 'الزعيم' : crew.has(p.id) ? 'في الفريق' : '';
    if (state.phase === 'PROPOSE') return { ...base, hasActed: false, hideStatus: p.id !== state.bossId, statusText: 'بيختار الفريق' };
    if (state.phase === 'APPROVE') return { ...base, isSelected: crew.has(p.id), hasActed: approved.has(p.id), statusText: tag || 'بيصوّت...' };
    if (state.phase === 'HEIST') return { ...base, isSelected: crew.has(p.id), hasActed: played.has(p.id), hideStatus: !crew.has(p.id), statusText: 'بيختار كارت' };
    if (state.phase === 'VOTE') return { ...base, isSelected: crew.has(p.id), hasActed: voted.has(p.id), statusText: 'بيصوّت...' };
    return { ...base, isSelected: crew.has(p.id), hasActed: false, hideStatus: !tag, statusText: tag };
  });

  const reveal = state.reveal;
  const myCard = priv?.myPlay ? priv.hand.find((c) => c.id === priv.myPlay?.cardId) : undefined;

  const centerCard = (() => {
    if (reveal && (state.phase === 'REVEAL' || state.phase === 'VOTE')) {
      return (
        <PlayingCard fill rank="10" suit="♦" suitColor="#DC2626" label={`الهدف ${state.target.min} – ${state.target.max}`}>
          <div className="flex flex-col items-center gap-1">
            <span className="text-3xl sm:text-5xl font-mono font-black" style={{ color: reveal.success ? '#15803D' : '#B91C1C' }}>
              {reveal.total}
            </span>
            <span className="text-xs sm:text-sm font-display font-black" style={{ color: reveal.success ? '#15803D' : '#B91C1C' }}>
              {reveal.success ? 'الخزنة اتفتحت' : 'الإنذار ضرب'}
            </span>
            <div className="flex flex-wrap gap-1 justify-center mt-1">
              {reveal.playedValues.map((v, i) => (
                <span key={i} className="font-mono font-black text-[10px] sm:text-xs px-1.5 py-0.5 rounded border-1.5 border-[#1C1917] bg-white">
                  {rankLabel(v)}
                </span>
              ))}
            </div>
          </div>
        </PlayingCard>
      );
    }
    return (
      <PlayingCard fill rank="10" suit="♦" suitColor="#DC2626" label={`الليلة ${state.round} • الزعيم ${name(state.bossId)}`}>
        <div className="flex flex-col items-center gap-1">
          <span className="text-2xl sm:text-4xl font-mono font-black text-[#1C1917]" dir="ltr">
            {state.target.min} – {state.target.max}
          </span>
          <span className="inline-flex items-center gap-1 text-[10px] sm:text-xs font-black text-[#78350F]">
            <Users className="w-3.5 h-3.5" /> فريق من {needed} • مجموع كروتهم لازم يقع هنا
          </span>
          {state.rejections > 0 && (
            <span className="text-[10px] sm:text-xs font-black text-[#B91C1C]">اترفض {state.rejections} من 3 — التالت إنذار</span>
          )}
        </div>
      </PlayingCard>
    );
  })();

  const hostLabel: Record<string, string> = {
    PROPOSE: 'اختيار عشوائي للفريق',
    APPROVE: 'إنهاء التصويت',
    HEIST: 'اكشف الكروت',
    REVEAL: 'كفاية كلام',
    VOTE: 'إنهاء الاتهام',
  };

  return (
    <div className="flex flex-col items-center w-full max-w-4xl mx-auto px-3 sm:px-6 py-2 sm:py-4 gap-3 sm:gap-4" dir="rtl">
      <RoundProgress current={state.round} total={state.totalRounds} label="الليلة" />
      <Scoreline successes={state.successes} alarms={state.alarms} />

      {/* Secret role + ability (tap to peek) */}
      {priv && role && (
        <div className="flex flex-col items-center gap-2 w-full">
          <button
            type="button"
            onClick={() => setShowRole((v) => !v)}
            className="inline-flex items-center gap-2 px-4 h-10 rounded-full border-2.5 border-[#1A1A1A] shadow-[2.5px_2.5px_0px_#1A1A1A] font-display font-black text-sm cursor-pointer"
            style={{ background: showRole ? (role === 'snitch' ? '#FEE2E2' : '#DCFCE7') : '#FFF6E5', color: INK }}
          >
            {showRole ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            {showRole ? `إنت ${ROLE_INFO[role].name}` : 'اضغط عشان تشوف دورك'}
          </button>
          {showRole && (
            <StatusNote tone={role === 'snitch' ? 'warn' : 'parchment'}>
              {ROLE_INFO[role].ability}
              {role !== 'snitch' && role !== 'member' && (priv.abilityUsed ? ' (استخدمتها)' : ' (لسه متاحة)')}
              {priv.partners.length > 0 && ` • شريكك: ${priv.partners.map(name).join('، ')}`}
            </StatusNote>
          )}
        </div>
      )}

      <CircularGameTable players={tablePlayers} footerBadge={<TimerPill seconds={secondsLeft} />}>
        {centerCard}
      </CircularGameTable>

      {amJailed && <StatusNote tone="warn">إنت في السجن. تتفرج بس لحد آخر اللعبة</StatusNote>}

      {/* PROPOSE */}
      {state.phase === 'PROPOSE' &&
        (isBoss ? (
          <ParchmentPanel>
            <span className="inline-flex items-center gap-2" style={{ fontWeight: 900, color: '#3D180A' }}>
              <Crown className="w-4 h-4 text-[#B45309]" /> إنت الزعيم. اختار {needed} للسرقة ({picked.length}/{needed})
            </span>
            <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))' }}>
              {activePlayers.map((p) => {
                const on = picked.includes(p.id);
                return (
                  <PlayerButton
                    key={p.id}
                    player={p}
                    selected={on}
                    disabled={!on && picked.length >= needed}
                    onClick={() => setPicked((cur) => (on ? cur.filter((x) => x !== p.id) : [...cur, p.id]))}
                    trailing={p.id === me?.id ? <span className="text-xs text-[#B45309]">إنت</span> : undefined}
                  />
                );
              })}
            </div>
            <button
              type="button"
              disabled={picked.length !== needed}
              onClick={() => emitVaultPropose(gameId, picked)}
              className="self-center px-6 h-11 rounded-xl border-2.5 border-[#1C1917] font-display font-black cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed bg-[#FFA646] shadow-[2.5px_2.5px_0px_#1C1917]"
            >
              اعرض الفريق على الترابيزة
            </button>
          </ParchmentPanel>
        ) : (
          <StatusNote>
            الزعيم {name(state.bossId)} بيختار {needed} للسرقة. اتكلموا وقولوله مين تثقوا فيه
          </StatusNote>
        ))}

      {/* APPROVE */}
      {state.phase === 'APPROVE' && (
        <ParchmentPanel>
          <span style={{ fontWeight: 900, color: '#3D180A' }}>
            {name(state.bossId)} اختار: {state.crew.map(name).join('، ')}
          </span>
          {!amJailed && priv?.myApproval === null ? (
            <div className="flex gap-3 justify-center">
              <button
                type="button"
                onClick={() => emitVaultApprove(gameId, true)}
                className="inline-flex items-center gap-2 px-6 h-11 rounded-xl border-2.5 border-[#1C1917] font-display font-black cursor-pointer bg-[#BBF7D0] shadow-[2.5px_2.5px_0px_#1C1917]"
              >
                <Check className="w-4 h-4" /> موافق
              </button>
              <button
                type="button"
                onClick={() => emitVaultApprove(gameId, false)}
                className="inline-flex items-center gap-2 px-6 h-11 rounded-xl border-2.5 border-[#1C1917] font-display font-black cursor-pointer bg-[#FECACA] shadow-[2.5px_2.5px_0px_#1C1917]"
              >
                <X className="w-4 h-4" /> رافض
              </button>
            </div>
          ) : (
            !amJailed && <StatusNote tone="success">صوّت {priv?.myApproval ? 'موافق' : 'رافض'}. الأصوات بتتكشف لما الكل يخلص</StatusNote>
          )}
          <span className="text-xs font-black text-[#78350F] text-center">
            لو أكتر من النص وافقوا الفريق ينزل السرقة. لو اترفض الزعامة تروح للي بعده، والرفض التالت في نفس الليلة = إنذار
          </span>
          {state.proposals.map((p, i) => (
            <ProposalRow key={i} p={p} name={name} />
          ))}
        </ParchmentPanel>
      )}

      {/* HEIST */}
      {state.phase === 'HEIST' &&
        (inCrew && priv ? (
          <div className="w-full flex flex-col items-center gap-2">
            {role === 'forger' && canUseAbility && !priv.myPlay && (
              <button
                type="button"
                onClick={() => setForge((v) => !v)}
                aria-pressed={forge}
                className="inline-flex items-center gap-2 px-4 h-10 rounded-full border-2 border-[#1C1917] font-display font-black text-sm cursor-pointer"
                style={{ background: forge ? '#DDD6FE' : '#FFF6E5', boxShadow: '2px 2px 0px #1C1917' }}
              >
                <Repeat className="w-4 h-4" /> {forge ? 'التزوير شغّال: الكارت هيتقلب' : 'زوّر الكارت (مرة واحدة)'}
              </button>
            )}
            <div className="flex flex-wrap gap-2 sm:gap-3 justify-center pt-2">
              {priv.hand.map((c) => (
                <NumberCard
                  key={c.id}
                  value={c.value}
                  suit={c.suit}
                  flipped={forge && !priv.myPlay}
                  selected={priv.myPlay?.cardId === c.id}
                  dim={!!priv.myPlay && priv.myPlay.cardId !== c.id}
                  disabled={!!priv.myPlay}
                  onClick={() => emitVaultPlay(gameId, c.id, forge)}
                />
              ))}
            </div>
            <StatusNote tone={priv.myPlay ? 'success' : 'parchment'}>
              {priv.myPlay && myCard
                ? `لعبت ${rankLabel(myCard.value)}${priv.myPlay.forged ? ` مقلوب = ${10 - myCard.value}` : ''}. مستنيين باقي الفريق`
                : 'اختار كارت. مفيش رجوع بعد ما تحطه'}
            </StatusNote>
          </div>
        ) : (
          <StatusNote>
            الفريق ({state.crew.map(name).join('، ')}) بيحطوا كروتهم في السر
          </StatusNote>
        ))}

      {/* REVEAL: discussion + expert peek */}
      {state.phase === 'REVEAL' && (
        <ParchmentPanel>
          <span style={{ fontWeight: 900, color: '#3D180A' }}>
            {reveal?.success ? 'السرقة نجحت! بس برضه اسألوا: مين لعب إيه؟' : 'السرقة فشلت. اتكلموا: مين لعب إيه؟ فيه حد كدب؟'}
          </span>
          {role === 'expert' && canUseAbility && (
            <>
              <span className="inline-flex items-center gap-2 font-black text-[#0F766E]">
                <Eye className="w-4 h-4" /> قدرة الخبير: شوف كارت واحد من الفريق (مرة واحدة)
              </span>
              <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))' }}>
                {state.crew
                  .filter((id) => id !== me?.id)
                  .map((id) => playersById[id])
                  .filter(Boolean)
                  .map((p) => (
                    <PlayerButton key={p.id} player={p} tone="teal" onClick={() => emitVaultPeek(gameId, p.id)} />
                  ))}
              </div>
            </>
          )}
          {priv?.peek && (
            <StatusNote tone="success">
              شفت كارت {name(priv.peek.targetId)}: {rankLabel(priv.peek.value)}
              {priv.peek.forged ? ' (وكان مقلوب بالتزوير)' : ''}. قول للترابيزة... أو خليها سر
            </StatusNote>
          )}
        </ParchmentPanel>
      )}

      {/* VOTE: guard + accusation */}
      {state.phase === 'VOTE' && !amJailed && (
        <ParchmentPanel>
          {role === 'guard' && canUseAbility && (
            <>
              <span className="inline-flex items-center gap-2 font-black text-[#0F766E]">
                <Shield className="w-4 h-4" /> قدرة الحارس: احمي حد من الاتهام (مرة واحدة)
              </span>
              <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))' }}>
                {activePlayers.map((p) => (
                  <PlayerButton key={p.id} player={p} tone="teal" onClick={() => emitVaultGuard(gameId, p.id)} />
                ))}
              </div>
            </>
          )}
          {role === 'guard' && priv?.protectedId && (
            <StatusNote tone="success">إنت حاميت {name(priv.protectedId)}. الأصوات عليه مش هتتحسب</StatusNote>
          )}
          <span className="inline-flex items-center gap-2" style={{ fontWeight: 900, color: '#B91C1C' }}>
            <UserX className="w-4 h-4" /> السرقة فشلت. مين الواشي؟
          </span>
          <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
            {activePlayers
              .filter((p) => p.id !== me?.id)
              .map((p) => (
                <PlayerButton
                  key={p.id}
                  player={p}
                  tone="red"
                  selected={priv?.myVote === p.id}
                  onClick={() => emitVaultVote(gameId, p.id)}
                  trailing={crew.has(p.id) ? <span className="text-xs text-[#B45309]">كان في الفريق</span> : undefined}
                />
              ))}
          </div>
          <button
            type="button"
            onClick={() => emitVaultVote(gameId, 'skip')}
            className="self-center px-5 h-10 rounded-xl border-2 border-[#1C1917] font-display font-black text-sm cursor-pointer"
            style={{ background: priv?.myVote === 'skip' ? '#FDE68A' : '#FFF6E5', boxShadow: '2px 2px 0px #1C1917' }}
          >
            مش متأكد، عدّي
          </button>
          <span className="text-xs font-black text-[#78350F] text-center">
            لو أكتر من النص اتهموا نفس الشخص: لو واشي يدخل السجن، لو بريء ينضرب إنذار زيادة
            {state.snitchCount > 1 ? ' • فيه 2 وشاة الليلة دي' : ''}
          </span>
        </ParchmentPanel>
      )}

      {isHost && hostLabel[state.phase] && (
        <button
          type="button"
          onClick={() => emitVaultNext(gameId)}
          className="w-full sm:w-auto px-5 sm:px-6 h-11 rounded-xl sm:rounded-2xl font-display font-black text-sm sm:text-base border-2.5 border-[#1A1A1A] shadow-[2.5px_2.5px_0px_#1A1A1A] cursor-pointer flex items-center justify-center gap-2 bg-[#FFA646] text-[#1A1A1A] hover:bg-[#F59A33] active:translate-y-0.5"
        >
          {state.phase === 'HEIST' ? <Lock className="w-4 h-4" /> : <SkipForward className="w-4 h-4" />}
          {hostLabel[state.phase]}
        </button>
      )}
    </div>
  );
}
