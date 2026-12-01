import { useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import { Crosshair, Hourglass, Lock, SkipForward, Swords, VenetianMask } from 'lucide-react';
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
  emitDuelBet,
  emitDuelChange,
  emitDuelGetState,
  emitDuelLock,
  emitDuelNext,
  emitDuelPrepare,
  emitDuelSkipBet,
  onDuelPrivate,
  onDuelState,
  type DuelMove,
  type DuelStatePayload,
} from './duel.events';

interface DuelGameProps {
  gameId: string;
  onLeaveGame?: () => void;
}

const MOVES: { id: DuelMove; label: string; claim: string; beats: string; Icon: ComponentType<{ className?: string }> }[] = [
  { id: 'draw', label: 'اسحب', claim: 'هسحب', beats: 'يغلب اللي مستني', Icon: Crosshair },
  { id: 'wait', label: 'استنى', claim: 'هستنى', beats: 'يغلب اللي بيعمل نفسه', Icon: Hourglass },
  { id: 'feint', label: 'اعمل نفسك', claim: 'هعمل نفسي', beats: 'يغلب اللي سحب بدري', Icon: VenetianMask },
];
const moveMeta = (m?: DuelMove | null) => MOVES.find((x) => x.id === m);

/** Poker chip badge (CSS, no images). */
function Chip({ amount, size = 'md' }: { amount: number | string; size?: 'sm' | 'md' }) {
  const d = size === 'sm' ? 34 : 44;
  return (
    <span
      className="inline-flex items-center justify-center font-mono font-black shrink-0"
      style={{
        width: d,
        height: d,
        borderRadius: '50%',
        background: 'radial-gradient(circle, #FEF3C7 0 38%, #B91C1C 39% 100%)',
        border: `3px dashed #FFF8EB`,
        outline: `2px solid ${INK}`,
        color: INK,
        fontSize: size === 'sm' ? 10 : 12,
        boxShadow: `2px 2px 0px ${INK}`,
      }}
    >
      {amount}
    </span>
  );
}

/** One of the three moves as a playing card. */
function MoveCard({ move, selected, disabled, onClick, compact }: { move: (typeof MOVES)[number]; selected?: boolean; disabled?: boolean; onClick?: () => void; compact?: boolean }) {
  const interactive = !!onClick && !disabled;
  return (
    <button
      type="button"
      onClick={() => interactive && onClick?.()}
      disabled={!interactive}
      aria-pressed={selected}
      className="relative overflow-hidden transition-transform duration-150"
      style={{
        flex: 1,
        minWidth: compact ? 88 : 110,
        padding: compact ? '10px 6px' : '16px 8px',
        borderRadius: 16,
        background: selected ? 'linear-gradient(180deg, #FEF3C7 0%, #FDE68A 100%)' : 'linear-gradient(180deg, #FFFDF8 0%, #FFF8EB 100%)',
        border: `${selected ? 3.5 : 2.5}px solid ${INK}`,
        boxShadow: interactive && !selected ? `3px 3px 0px ${INK}` : 'none',
        transform: selected ? 'translate(1.5px, 1.5px)' : 'none',
        opacity: disabled && !selected ? 0.6 : 1,
        cursor: interactive ? 'pointer' : 'default',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 4,
        fontFamily: 'inherit',
        color: INK,
      }}
    >
      <div className="pointer-events-none absolute inset-1.5 rounded-xl border border-[#1C1917]/15 border-dashed" />
      <move.Icon className={compact ? 'w-5 h-5' : 'w-7 h-7'} />
      <span style={{ fontWeight: 900, fontSize: compact ? 14 : 17 }}>{move.label}</span>
      {!compact && <span style={{ fontSize: 11, fontWeight: 800, color: '#78350F' }}>{move.beats}</span>}
    </button>
  );
}

/**
 * "المواجهة": two players face off with public (maybe fake) declarations, everyone else bets chips.
 */
export default function DuelGame({ gameId, onLeaveGame }: DuelGameProps) {
  const { user } = useAuth();
  const { socket, status } = useSocket();
  const { play } = useSound();

  const [state, setState] = useState<DuelStatePayload | null>(null);
  const [myMove, setMyMove] = useState<DuelMove | null>(null);
  const [draftMove, setDraftMove] = useState<DuelMove | null>(null);
  const [draftClaim, setDraftClaim] = useState<DuelMove | null | undefined>(undefined);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [tab, setTab] = useState<'duel' | 'rank'>('duel');
  const phaseKey = useRef('');

  useEffect(() => {
    if (!socket || status !== 'connected') return;
    const offs = [
      onDuelState((p) => {
        if (p.gameId !== gameId) return;
        const key = `${p.round}:${p.phase}`;
        if (key !== phaseKey.current) {
          if (p.phase === 'PREP') {
            setDraftMove(null);
            setDraftClaim(undefined);
            setMyMove(null);
            play('round_start');
          }
          if (p.phase === 'SHOWDOWN') {
            setTab('duel');
            play('correct');
          }
          phaseKey.current = key;
        }
        setState(p);
        setSecondsLeft(p.secondsLeft);
      }),
      onDuelPrivate((p) => {
        if (p.gameId === gameId) setMyMove(p.myMove);
      }),
    ];
    emitDuelGetState(gameId);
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
  // Leaderboard by chips (score = chips)
  const chipPlayers = state.players.map((p) => ({ ...p, totalScore: state.chips[p.id] ?? p.totalScore }));

  if (state.phase === 'FINISHED') {
    return (
      <FinalStandings
        players={chipPlayers}
        isHost={isHost}
        myId={me?.id ?? null}
        winnerLabel="فيشة"
        subtitle={`بعد ${state.totalRounds} مواجهات`}
        onRematch={() => emitRematch({ gameId })}
        onLeave={onLeaveGame}
      />
    );
  }

  const [aId, bId] = state.duelistIds;
  const iDuel = !!me && state.duelistIds.includes(me.id);
  const opponentId = iDuel ? (me!.id === aId ? bId : aId) : null;
  const myBet = me ? state.bets[me.id] : undefined;
  const myChips = me ? state.chips[me.id] ?? 0 : 0;
  const last = state.history[state.history.length - 1];
  const isLast = state.round >= state.totalRounds;

  /* ---------------- SHOWDOWN ---------------- */
  if (state.phase === 'SHOWDOWN' && last) {
    const myDelta = me ? last.deltas[me.id] ?? 0 : 0;
    return (
      <div className="hv-container" dir="rtl" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 18, maxWidth: 740, paddingBlock: 12, width: '100%' }}>
        <RoundProgress current={state.round} total={state.totalRounds} label="المواجهة" />
        <PhaseTabs
          tabs={[
            { id: 'duel', label: 'نتيجة المواجهة' },
            { id: 'rank', label: 'جدول الفيشات' },
          ]}
          value={tab}
          onChange={setTab}
        />
        {tab === 'duel' ? (
          <>
            <PlayingCard rank="A" suit="♠" label={`المواجهة ${last.round}`}>
              <div className="flex items-stretch justify-center gap-3 w-full py-2">
                {last.duelistIds.map((id) => {
                  const m = moveMeta(last.moves[id]);
                  const won = last.winnerId === id;
                  const claimed = moveMeta(last.claims[id]);
                  return (
                    <div key={id} className="flex-1 flex flex-col items-center gap-1.5 p-2 rounded-2xl border-2" style={{ borderColor: won ? '#15803D' : '#D4A373', background: won ? '#F0FDF4' : 'transparent' }}>
                      <div style={{ border: `2px solid ${INK}`, borderRadius: 9999, overflow: 'hidden' }}>
                        <Avatar avatarId={playersById[id]?.avatarId} size="sm" ring={won ? 'gold' : 'none'} />
                      </div>
                      <span className="font-display font-black text-sm sm:text-base">{name(id)}</span>
                      {m && (
                        <span className="inline-flex items-center gap-1 font-black text-base sm:text-lg">
                          <m.Icon className="w-5 h-5" /> {m.label}
                        </span>
                      )}
                      <span className="text-[11px] font-black text-[#78350F]">
                        {claimed ? `كان قايل: ${claimed.claim}` : 'كان ساكت'}
                        {claimed && last.claims[id] !== last.moves[id] ? ' (كدب)' : ''}
                      </span>
                    </div>
                  );
                })}
              </div>
              <div className="flex items-center gap-2 font-display font-black text-lg sm:text-xl" style={{ color: last.winnerId ? '#15803D' : '#78350F' }}>
                <Swords className="w-5 h-5" />
                {last.winnerId ? `${name(last.winnerId)} كسب المواجهة` : 'تعادل، كل واحد رجّع فيشاته'}
              </div>
              {last.bluffWin && last.winnerId && <span className="text-sm font-black text-[#B45309]">شغل نصابين: +10 لـ {name(last.winnerId)} عشان كسب وهو كداب</span>}
            </PlayingCard>

            {Object.keys(last.bets).length > 0 && (
              <ParchmentPanel>
                <span style={{ fontWeight: 900, color: '#3D180A' }}>الرهانات</span>
                <div className="flex flex-wrap gap-2">
                  {Object.entries(last.bets).map(([id, b]) => (
                    <PlayerChip
                      key={id}
                      player={{ nickname: name(id), avatarId: playersById[id]?.avatarId }}
                      trailing={
                        <span style={{ color: !last.winnerId ? '#78350F' : b.on === last.winnerId ? '#15803D' : '#B91C1C' }}>
                          {b.amount} على {name(b.on)} {last.winnerId ? (b.on === last.winnerId ? `+${b.amount}` : `-${b.amount}`) : ''}
                        </span>
                      }
                    />
                  ))}
                </div>
              </ParchmentPanel>
            )}
            {me && (
              <StatusNote tone={myDelta > 0 ? 'success' : myDelta < 0 ? 'warn' : 'parchment'}>
                {myDelta > 0 ? `كسبت ${myDelta} فيشة` : myDelta < 0 ? `خسرت ${-myDelta} فيشة` : 'فيشاتك زي ما هي'} • معاك {myChips}
              </StatusNote>
            )}
          </>
        ) : (
          <RankBoard players={chipPlayers} gained={last.deltas} myId={me?.id ?? null} unit="فيشة" />
        )}
        <HostAction
          isHost={isHost}
          final={isLast}
          label={isLast ? 'التتويج النهائي' : 'المواجهة اللي بعدها'}
          waitingText={isLast ? 'في انتظار المضيف لإعلان الفائز...' : 'في انتظار المضيف يبدأ المواجهة اللي بعدها...'}
          onClick={() => emitDuelNext(gameId)}
        />
      </div>
    );
  }

  /* ---------------- PREP / STANDOFF ---------------- */
  const prepared = new Set(state.preparedIds);
  const ready = new Set(state.readyIds);
  const tablePlayers: TablePlayer[] = state.players.map((p) => {
    const duelist = state.duelistIds.includes(p.id);
    if (state.phase === 'PREP') {
      return { id: p.id, nickname: p.nickname, avatarId: p.avatarId, isMe: p.id === me?.id, isSelected: duelist, hasActed: duelist && prepared.has(p.id), hideStatus: !duelist, statusText: 'بيجهّز...' };
    }
    if (duelist) {
      const c = moveMeta(state.claims[p.id]);
      return { id: p.id, nickname: p.nickname, avatarId: p.avatarId, isMe: p.id === me?.id, isSelected: true, hasActed: false, statusText: c ? `بيقول: ${c.claim}` : 'ساكت' };
    }
    const b = state.bets[p.id];
    return { id: p.id, nickname: p.nickname, avatarId: p.avatarId, isMe: p.id === me?.id, hasActed: b !== undefined, statusText: 'بيراهن...' };
  });

  const submitPrep = () => {
    if (draftMove && draftClaim !== undefined) emitDuelPrepare(gameId, draftMove, draftClaim);
  };

  return (
    <div className="flex flex-col items-center w-full max-w-4xl mx-auto px-3 sm:px-6 py-2 sm:py-4 gap-3 sm:gap-4" dir="rtl">
      <RoundProgress current={state.round} total={state.totalRounds} label="المواجهة" />
      {me && (
        <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-[#1A1A1A]/70 border-1.5 border-[#FFA646] font-display font-black text-[#FFF6E5] text-sm">
          <Chip amount={myChips} size="sm" /> فيشاتك
        </div>
      )}

      <CircularGameTable players={tablePlayers} footerBadge={<TimerPill seconds={secondsLeft} />}>
        <PlayingCard fill rank="8" suit="♣" label={state.phase === 'PREP' ? 'الاتنين بيجهّزوا' : 'المواجهة'}>
          <div className="flex flex-col items-center gap-1">
            <span className="text-sm sm:text-lg font-display font-black text-[#1C1917]">{name(aId)}</span>
            <Swords className="w-5 h-5 sm:w-6 sm:h-6 text-[#B91C1C]" aria-label="ضد" />
            <span className="text-sm sm:text-lg font-display font-black text-[#1C1917]">{name(bId)}</span>
          </div>
        </PlayingCard>
      </CircularGameTable>

      {/* Duelist: prepare */}
      {iDuel && state.phase === 'PREP' && (
        prepared.has(me!.id) ? (
          <StatusNote tone="success">جاهز. مستنيين {name(opponentId!)}...</StatusNote>
        ) : (
          <ParchmentPanel>
            <span style={{ fontWeight: 900, color: '#3D180A' }}>حركتك الحقيقية (سر)</span>
            <div className="flex gap-2 flex-wrap">
              {MOVES.map((m) => (
                <MoveCard key={m.id} move={m} selected={draftMove === m.id} onClick={() => setDraftMove(m.id)} />
              ))}
            </div>
            <span style={{ fontWeight: 900, color: '#3D180A' }}>هتقول للناس إيه؟ (ممكن تكدب)</span>
            <div className="flex gap-2 flex-wrap">
              {MOVES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setDraftClaim(m.id)}
                  className="flex-1 min-w-[84px] h-10 rounded-xl border-2 border-[#1C1917] font-display font-black text-sm cursor-pointer"
                  style={{ background: draftClaim === m.id ? '#FDE68A' : '#FFFFFF', boxShadow: draftClaim === m.id ? 'none' : '2px 2px 0px #1C1917' }}
                >
                  "{m.claim}"
                </button>
              ))}
              <button
                type="button"
                onClick={() => setDraftClaim(null)}
                className="flex-1 min-w-[84px] h-10 rounded-xl border-2 border-[#1C1917] font-display font-black text-sm cursor-pointer"
                style={{ background: draftClaim === null ? '#FDE68A' : '#FFFFFF', boxShadow: draftClaim === null ? 'none' : '2px 2px 0px #1C1917' }}
              >
                ساكت
              </button>
            </div>
            <button
              type="button"
              onClick={submitPrep}
              disabled={!draftMove || draftClaim === undefined}
              className={[
                'w-full h-12 rounded-2xl font-display font-black text-base border-2.5 border-[#1A1A1A] flex items-center justify-center gap-2',
                draftMove && draftClaim !== undefined ? 'bg-[#F86041] text-white shadow-[2.5px_2.5px_0px_#1A1A1A] cursor-pointer' : 'bg-[#E5E7EB] text-[#9CA3AF] cursor-not-allowed',
              ].join(' ')}
            >
              <Lock className="w-4 h-4" /> جاهز
            </button>
          </ParchmentPanel>
        )
      )}

      {/* Duelist: standoff (read the opponent, maybe switch) */}
      {iDuel && state.phase === 'STANDOFF' && (
        <ParchmentPanel>
          <span style={{ fontWeight: 900, color: '#3D180A' }}>
            {name(opponentId!)} بيقول: {moveMeta(state.claims[opponentId!])?.claim ?? 'ساكت'} — تصدّقه؟
          </span>
          <div className="flex gap-2 flex-wrap">
            {MOVES.map((m) => (
              <MoveCard key={m.id} move={m} compact selected={myMove === m.id} disabled={ready.has(me!.id)} onClick={() => emitDuelChange(gameId, m.id)} />
            ))}
          </div>
          {ready.has(me!.id) ? (
            <StatusNote tone="success">ثبّت على {moveMeta(myMove)?.label}. مستنيين الباقي...</StatusNote>
          ) : (
            <button
              type="button"
              onClick={() => emitDuelLock(gameId)}
              className="w-full h-12 rounded-2xl font-display font-black text-base border-2.5 border-[#1A1A1A] bg-[#F86041] text-white shadow-[2.5px_2.5px_0px_#1A1A1A] cursor-pointer flex items-center justify-center gap-2"
            >
              <Lock className="w-4 h-4" /> ثبّت على {moveMeta(myMove)?.label ?? '...'}
            </button>
          )}
        </ParchmentPanel>
      )}

      {/* Spectators */}
      {!iDuel && state.phase === 'PREP' && <StatusNote>{name(aId)} و{name(bId)} بيجهّزوا... جهّز فيشاتك للرهان</StatusNote>}
      {!iDuel && me && state.phase === 'STANDOFF' && (
        myBet !== undefined ? (
          <StatusNote tone="success">{myBet === 'skip' ? 'عدّيت المرة دي' : `راهنت بـ ${myBet.amount} على ${name(myBet.on)}`}</StatusNote>
        ) : (
          <ParchmentPanel>
            <span style={{ fontWeight: 900, color: '#3D180A' }}>راهن على مين هيكسب</span>
            <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))' }}>
              {state.duelistIds.map((id) => (
                <div key={id} className="flex flex-col gap-2 p-3 rounded-2xl border-2 border-[#D4A373] bg-white/70">
                  <div className="flex items-center gap-2">
                    <Avatar avatarId={playersById[id]?.avatarId} size="xs" ring="none" />
                    <span className="font-display font-black">{name(id)}</span>
                    <span className="text-xs font-black text-[#78350F] mr-auto">بيقول: {moveMeta(state.claims[id])?.claim ?? 'ساكت'}</span>
                  </div>
                  <div className="flex gap-2 justify-center">
                    {state.betOptions.map((amt) => (
                      <button
                        key={amt}
                        type="button"
                        disabled={amt > myChips}
                        onClick={() => emitDuelBet(gameId, id, amt)}
                        className="cursor-pointer disabled:cursor-not-allowed disabled:opacity-40 transition-transform hover:-translate-y-0.5"
                        aria-label={`راهن بـ ${amt} على ${name(id)}`}
                      >
                        <Chip amount={amt} />
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
            <button
              type="button"
              onClick={() => emitDuelSkipBet(gameId)}
              className="self-center px-5 h-10 rounded-xl border-2 border-[#1C1917] font-display font-black text-sm cursor-pointer bg-[#FFF6E5] shadow-[2px_2px_0px_#1C1917]"
            >
              مش هراهن المرة دي
            </button>
          </ParchmentPanel>
        )
      )}

      <div className="text-center text-xs sm:text-sm font-display font-black text-[#FFF6E5] drop-shadow-[1px_1px_0px_#1A1A1A]">
        اسحب يغلب استنى • استنى يغلب اعمل نفسك • اعمل نفسك يغلب اسحب
      </div>

      {isHost && (
        <button
          type="button"
          onClick={() => emitDuelNext(gameId)}
          className="w-full sm:w-auto px-5 sm:px-6 h-11 rounded-xl sm:rounded-2xl font-display font-black text-sm sm:text-base border-2.5 border-[#1A1A1A] shadow-[2.5px_2.5px_0px_#1A1A1A] cursor-pointer flex items-center justify-center gap-2 bg-[#FFA646] text-[#1A1A1A] hover:bg-[#F59A33] active:translate-y-0.5"
        >
          <SkipForward className="w-4 h-4" />
          {state.phase === 'PREP' ? 'ابدأ المواجهة' : 'اكشف الحركات'}
        </button>
      )}
    </div>
  );
}
