import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, Coins, Gavel, Pickaxe, SkipForward, X } from 'lucide-react';
import { Spinner } from '../../components/ui';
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
  type HubPlayer,
} from '../shared/western';
import {
  emitGoldBid,
  emitGoldGetState,
  emitGoldNext,
  emitGoldSignal,
  hintHolds,
  hintText,
  onGoldPrivate,
  onGoldState,
  SIGNAL_LABELS,
  type GoldPrivatePayload,
  type GoldSignal,
  type GoldStatePayload,
} from './gold.events';

interface GoldGameProps {
  gameId: string;
  onLeaveGame?: () => void;
}

function GoldPill({ amount, label }: { amount: number; label?: string }) {
  return (
    <span className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-[#1A1A1A]/70 border-1.5 border-[#FFA646] font-display font-black text-[#FFF6E5] text-sm">
      <span className="w-7 h-7 rounded-full bg-[#F59E0B] border-2 border-[#1C1917] flex items-center justify-center shadow-[1.5px_1.5px_0px_#1C1917]">
        <Coins className="w-4 h-4 text-[#1C1917]" />
      </span>
      <span className="font-mono">{amount}</span> {label}
    </span>
  );
}

/**
 * "حمى الدهب": private hints (one is fake), public signals, sealed-bid auction for a mine.
 */
export default function GoldGame({ gameId, onLeaveGame }: GoldGameProps) {
  const { user } = useAuth();
  const { socket, status } = useSocket();
  const { play } = useSound();

  const [state, setState] = useState<GoldStatePayload | null>(null);
  const [priv, setPriv] = useState<GoldPrivatePayload | null>(null);
  const [draftBid, setDraftBid] = useState(0);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [tab, setTab] = useState<'auction' | 'rank'>('auction');
  const phaseKey = useRef('');

  useEffect(() => {
    if (!socket || status !== 'connected') return;
    const offs = [
      onGoldState((p) => {
        if (p.gameId !== gameId) return;
        const key = `${p.round}:${p.phase}`;
        if (key !== phaseKey.current) {
          if (p.phase === 'SCOUT') play('round_start');
          if (p.phase === 'BID') setDraftBid(0);
          if (p.phase === 'REVEAL') {
            setTab('auction');
            play('correct');
          }
          phaseKey.current = key;
        }
        setState(p);
        setSecondsLeft(p.secondsLeft);
      }),
      onGoldPrivate((p) => {
        if (p.gameId === gameId) setPriv(p);
      }),
    ];
    emitGoldGetState(gameId);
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
  const goldPlayers = state.players.map((p) => ({ ...p, totalScore: state.gold[p.id] ?? p.totalScore }));
  const myGold = me ? state.gold[me.id] ?? 0 : 0;

  if (state.phase === 'FINISHED') {
    return (
      <FinalStandings
        players={goldPlayers}
        isHost={isHost}
        myId={me?.id ?? null}
        winnerLabel="دهبة"
        subtitle={`بعد ${state.totalRounds} مناجم`}
        onRematch={() => emitRematch({ gameId })}
        onLeave={onLeaveGame}
      />
    );
  }

  const last = state.history[state.history.length - 1];
  const isLast = state.round >= state.totalRounds;

  /* ---------------- REVEAL ---------------- */
  if (state.phase === 'REVEAL' && last) {
    const bids = Object.entries(last.bids).sort((a, b) => b[1] - a[1]);
    return (
      <div className="hv-container" dir="rtl" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 18, maxWidth: 740, paddingBlock: 12, width: '100%' }}>
        <RoundProgress current={state.round} total={state.totalRounds} label="المنجم" />
        <PhaseTabs
          tabs={[
            { id: 'auction', label: 'نتيجة المزاد' },
            { id: 'rank', label: 'جدول الدهب' },
          ]}
          value={tab}
          onChange={setTab}
        />
        {tab === 'auction' ? (
          <>
            <PlayingCard rank="7" suit="♥" suitColor="#DC2626" label={`قيمة المنجم ${last.round}`}>
              <div className="flex flex-col items-center gap-1 py-2">
                <span className="text-4xl sm:text-5xl font-mono font-black text-[#B45309]">{last.value}</span>
                {last.winnerId ? (
                  <span className="text-sm sm:text-base font-display font-black" style={{ color: last.profit >= 0 ? '#15803D' : '#B91C1C' }}>
                    {name(last.winnerId)} اشتراه بـ {last.price} و{last.profit >= 0 ? `كسب ${last.profit}` : `خسر ${-last.profit}`}
                  </span>
                ) : (
                  <span className="text-sm font-display font-black text-[#78350F]">محدش زايد، المنجم فضل في الأرض</span>
                )}
              </div>
            </PlayingCard>

            <ParchmentPanel>
              <span className="inline-flex items-center gap-2" style={{ fontWeight: 900, color: '#3D180A' }}>
                <Gavel className="w-4 h-4" /> المزايدات
              </span>
              <div className="flex flex-col gap-2">
                {bids.map(([id, amount]) => (
                  <div key={id} className="flex items-center gap-2">
                    <PlayerChip player={{ nickname: name(id), avatarId: playersById[id]?.avatarId }} />
                    <span className="mr-auto font-mono font-black" style={{ color: id === last.winnerId ? '#15803D' : '#3D180A' }}>
                      {amount}
                    </span>
                    {id === last.winnerId && <span className="text-xs font-black text-[#15803D]">كسب المزاد</span>}
                  </div>
                ))}
              </div>
            </ParchmentPanel>

            <ParchmentPanel>
              <span className="inline-flex items-center gap-2" style={{ fontWeight: 900, color: '#B91C1C' }}>
                <AlertTriangle className="w-4 h-4" /> التلميحة المضروبة كانت مع {name(last.fakeHolderId)}
              </span>
              <div className="flex flex-col gap-2">
                {Object.entries(last.hints).map(([id, h]) => {
                  const ok = hintHolds(h, last.value);
                  return (
                    <div key={id} className="flex items-center gap-2 flex-wrap">
                      <PlayerChip player={{ nickname: name(id), avatarId: playersById[id]?.avatarId }} />
                      <span className="text-sm font-bold text-[#3D180A]">{hintText(h)}</span>
                      {ok ? <Check className="w-4 h-4 text-[#15803D]" aria-label="صح" /> : <X className="w-4 h-4 text-[#B91C1C]" aria-label="مضروبة" />}
                      {last.signals[id] && <span className="mr-auto text-xs font-black text-[#78350F]">قال: {SIGNAL_LABELS[last.signals[id]]}</span>}
                    </div>
                  );
                })}
              </div>
            </ParchmentPanel>
          </>
        ) : (
          <RankBoard players={goldPlayers} gained={last.deltas} myId={me?.id ?? null} unit="دهبة" />
        )}
        <HostAction
          isHost={isHost}
          final={isLast}
          label={isLast ? 'التتويج النهائي' : 'المنجم اللي بعده'}
          waitingText={isLast ? 'في انتظار المضيف لإعلان الفائز...' : 'في انتظار المضيف يفتح المنجم اللي بعده...'}
          onClick={() => emitGoldNext(gameId)}
        />
      </div>
    );
  }

  /* ---------------- SCOUT / BID ---------------- */
  const bidded = new Set(state.biddedPlayerIds);
  const tablePlayers: TablePlayer[] = state.players.map((p) => {
    const sig = state.signals[p.id];
    if (state.phase === 'SCOUT') {
      return { id: p.id, nickname: p.nickname, avatarId: p.avatarId, isMe: p.id === me?.id, hasActed: false, statusText: sig ? `بيقول: ${SIGNAL_LABELS[sig]}` : 'بيفكر...' };
    }
    return { id: p.id, nickname: p.nickname, avatarId: p.avatarId, isMe: p.id === me?.id, hasActed: bidded.has(p.id), statusText: 'بيزايد...' };
  });
  const quick = [0, 10, 25, 50, myGold].filter((v, i, a) => v <= myGold && a.indexOf(v) === i);

  return (
    <div className="flex flex-col items-center w-full max-w-4xl mx-auto px-3 sm:px-6 py-2 sm:py-4 gap-3 sm:gap-4" dir="rtl">
      <RoundProgress current={state.round} total={state.totalRounds} label="المنجم" />
      {me && <GoldPill amount={myGold} label="دهبك" />}

      <CircularGameTable players={tablePlayers} footerBadge={<TimerPill seconds={secondsLeft} />}>
        <PlayingCard fill rank="7" suit="♥" suitColor="#DC2626" label={`منجم ${state.round} • ${state.phase === 'SCOUT' ? 'استكشاف' : 'مزاد سري'}`}>
          <div className="flex flex-col items-center gap-1">
            <Pickaxe className="w-6 h-6 sm:w-8 sm:h-8 text-[#78350F]" />
            <span className="text-3xl sm:text-5xl font-mono font-black text-[#1C1917]">؟</span>
            <span className="text-[10px] sm:text-xs font-black text-[#78350F]">القيمة من 10 لـ 100</span>
          </div>
        </PlayingCard>
      </CircularGameTable>

      {/* Private hint */}
      {priv?.hint && priv.round === state.round && (
        <PlayingCard rank="7" suit="♥" suitColor="#DC2626" label="تلميحتك (سر)">
          <span className="text-base sm:text-xl font-display font-black text-[#1C1917] py-1">{hintText(priv.hint)}</span>
          <span className="text-[11px] sm:text-xs font-black text-[#B91C1C]">خلي بالك: تلميحة واحد فيكم مضروبة، ممكن تكون تلميحتك</span>
        </PlayingCard>
      )}

      {state.phase === 'SCOUT' && (
        <ParchmentPanel>
          <span style={{ fontWeight: 900, color: '#3D180A' }}>قول للترابيزة المنجم ده إيه (ممكن تكدب)</span>
          <div className="flex gap-2 flex-wrap">
            {(['rich', 'poor', 'unsure'] as GoldSignal[]).map((sig) => (
              <button
                key={sig}
                type="button"
                onClick={() => emitGoldSignal(gameId, sig)}
                className="flex-1 min-w-[90px] h-11 rounded-xl border-2 border-[#1C1917] font-display font-black text-base cursor-pointer"
                style={{ background: priv?.mySignal === sig ? '#FDE68A' : '#FFFFFF', boxShadow: priv?.mySignal === sig ? 'none' : '2px 2px 0px #1C1917' }}
              >
                {SIGNAL_LABELS[sig]}
              </button>
            ))}
          </div>
        </ParchmentPanel>
      )}

      {state.phase === 'BID' && me && (
        <ParchmentPanel>
          <span className="inline-flex items-center gap-2" style={{ fontWeight: 900, color: '#3D180A' }}>
            <Gavel className="w-4 h-4" /> مزايدتك السرية (من 0 لـ {myGold})
          </span>
          <div className="flex items-center justify-center gap-3">
            <span className="text-4xl font-mono font-black text-[#B45309]">{draftBid}</span>
          </div>
          <input
            type="range"
            min={0}
            max={myGold}
            step={5}
            value={Math.min(draftBid, myGold)}
            onChange={(e) => setDraftBid(Number(e.target.value))}
            aria-label="قيمة المزايدة"
            className="w-full accent-[#D97706]"
          />
          <div className="flex gap-2 flex-wrap justify-center">
            {quick.map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => setDraftBid(v)}
                className="px-3 h-9 rounded-full border-2 border-[#1C1917] font-mono font-black text-sm cursor-pointer"
                style={{ background: draftBid === v ? '#FDE68A' : '#FFFFFF' }}
              >
                {v === myGold && v > 0 ? `الكل (${v})` : v}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => emitGoldBid(gameId, draftBid)}
            className="w-full h-12 rounded-2xl font-display font-black text-base border-2.5 border-[#1A1A1A] bg-[#F86041] text-white shadow-[2.5px_2.5px_0px_#1A1A1A] cursor-pointer"
          >
            {priv?.myBid !== null && priv?.myBid !== undefined ? `غيّر المزايدة (حالياً ${priv.myBid})` : 'ثبّت المزايدة'}
          </button>
          {Object.keys(state.signals).length > 0 && (
            <div className="flex flex-wrap gap-2 justify-center">
              {Object.entries(state.signals).map(([id, sig]) => (
                <PlayerChip key={id} player={{ nickname: name(id), avatarId: playersById[id]?.avatarId }} trailing={<span style={{ color: '#B45309' }}>{SIGNAL_LABELS[sig]}</span>} />
              ))}
            </div>
          )}
        </ParchmentPanel>
      )}

      {isHost && (
        <button
          type="button"
          onClick={() => emitGoldNext(gameId)}
          className="w-full sm:w-auto px-5 sm:px-6 h-11 rounded-xl sm:rounded-2xl font-display font-black text-sm sm:text-base border-2.5 border-[#1A1A1A] shadow-[2.5px_2.5px_0px_#1A1A1A] cursor-pointer flex items-center justify-center gap-2 bg-[#FFA646] text-[#1A1A1A] hover:bg-[#F59A33] active:translate-y-0.5"
        >
          <SkipForward className="w-4 h-4" />
          {state.phase === 'SCOUT' ? 'ابدأ المزاد' : 'اقفل المزاد'}
        </button>
      )}
    </div>
  );
}
