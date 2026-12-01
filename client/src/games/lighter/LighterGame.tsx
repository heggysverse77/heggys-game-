import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Clock, Home, RefreshCw, Shuffle, Sparkles } from 'lucide-react';
import Button from '../../components/Button/Button';
import { Spinner } from '../../components/ui';
import CircularGameTable, { type TablePlayer } from '../../components/game/CircularGameTable';
import { useAuth } from '../../hooks/useAuth';
import { useSocket } from '../../hooks/useSocket';
import { useSound } from '../../hooks/useSound';
import { useConfetti } from '../../hooks/useConfetti';
import { emitRematch } from '../../socket/lobby.events';
import {
  PlayingCard,
  RoundProgress,
  TimerPill,
  StatusNote,
  SectionHeader,
  ParchmentPanel,
  PlayerChip,
  RankBoard,
  PhaseTabs,
  type HubPlayer,
} from '../shared/western';
import WesternLighter from './WesternLighter';
import { emitLighterGetState, emitLighterPass, emitLighterSkip, onLighterState, type LighterStatePayload } from './lighter.events';

interface LighterGameProps {
  gameId: string;
  onLeaveGame?: () => void;
}

/**
 * "ادي الولاعة": the holder gives the lighter to a friend for each question; ends with a Wrap.
 * The holder is the highlighted seat at the poker table.
 */
export default function LighterGame({ gameId, onLeaveGame }: LighterGameProps) {
  const { user } = useAuth();
  const { socket, status } = useSocket();
  const { play } = useSound();

  const [state, setState] = useState<LighterStatePayload | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const phaseKey = useRef('');

  useEffect(() => {
    if (!socket || status !== 'connected') return;
    const off = onLighterState((p) => {
      if (p.gameId !== gameId) return;
      const key = `${p.turn}:${p.phase}`;
      if (key !== phaseKey.current) {
        if (p.phase === 'PASSED') play('submit');
        if (p.phase === 'HOLDING' && p.players.find((x) => x.id === p.holderId)?.userId === user?.id) play('round_start');
        phaseKey.current = key;
      }
      setState(p);
      setSecondsLeft(p.secondsLeft);
    });
    emitLighterGetState(gameId);
    return off;
  }, [socket, status, gameId, play, user?.id]);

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
  const name = (id: string) => playersById[id]?.nickname ?? 'لاعب مشي';

  if (state.phase === 'FINISHED') {
    return <WrapView state={state} playersById={playersById} myId={me?.id ?? null} isHost={isHost} gameId={gameId} onLeave={onLeaveGame} />;
  }

  const holder = playersById[state.holderId];
  const iHold = !!me && me.id === state.holderId && state.phase === 'HOLDING';

  const tablePlayers: TablePlayer[] = state.players.map((p) => {
    const isHolder = p.id === state.holderId;
    return {
      id: p.id,
      nickname: p.nickname,
      avatarId: p.avatarId,
      isMe: p.id === me?.id,
      isSelected: isHolder,
      hasActed: false,
      hideStatus: !isHolder,
      statusText: 'معاه الولاعة',
      isDisabled: !iHold || p.id === me?.id,
    };
  });

  return (
    <div className="flex flex-col items-center w-full max-w-4xl mx-auto px-3 sm:px-6 py-2 sm:py-4 gap-3 sm:gap-5" dir="rtl">
      <RoundProgress current={state.turn} total={state.totalTurns} label="الدور" />

      <CircularGameTable
        players={tablePlayers}
        activePlayerId={state.holderId}
        onPlayerClick={iHold ? (p) => emitLighterPass(gameId, p.id) : undefined}
        footerBadge={state.phase === 'HOLDING' ? <TimerPill seconds={secondsLeft} /> : undefined}
      >
        {state.phase === 'HOLDING' ? (
          <PlayingCard fill rank="K" suit="♦" suitColor="#DC2626" label={`ادي الولاعة • ${state.turn} من ${state.totalTurns}`}>
            <WesternLighter size={58} lit className="mb-1 sm:mb-2" />
            <h1 className="text-xs sm:text-base md:text-lg font-display font-black text-[#1C1917] leading-snug break-words m-0">{state.prompt}</h1>
          </PlayingCard>
        ) : (
          state.lastPass && (
            <PlayingCard fill rank="K" suit="♦" suitColor="#DC2626" label="الولاعة اتنقلت">
              <div className="flex flex-col items-center gap-1.5">
                <span className="text-sm sm:text-lg font-display font-black text-[#1C1917] leading-snug">{name(state.lastPass.fromId)}</span>
                <WesternLighter key={state.turn} size={38} lit={false} className="hv-lighter-pass" label="ادّى الولاعة لـ" />
                <span className="text-sm sm:text-lg font-display font-black text-[#B45309] leading-snug">{name(state.lastPass.toId)}</span>
                {state.lastPass.random && (
                  <span className="inline-flex items-center gap-1 text-[10px] sm:text-xs font-black text-[#78350F]">
                    <Clock className="w-3 h-3" /> الوقت خلص، اتنقلت عشوائي
                  </span>
                )}
              </div>
            </PlayingCard>
          )
        )}
      </CircularGameTable>

      <div className="w-full max-w-lg flex flex-col items-center gap-2.5">
        <StatusNote tone={iHold ? 'warn' : 'parchment'}>
          {iHold
            ? 'الولاعة معاك! دوس على الشخص اللي هتديهاله'
            : state.phase === 'HOLDING'
              ? `${holder?.nickname ?? ''} ماسك الولاعة وبيفكر...`
              : state.lastPass
                ? `${name(state.lastPass.fromId)} ادّى الولاعة لـ ${name(state.lastPass.toId)}`
                : ''}
        </StatusNote>

        {isHost && !iHold && (
          <button
            type="button"
            onClick={() => emitLighterSkip(gameId)}
            className="w-full sm:w-auto px-5 sm:px-6 h-11 sm:h-12 rounded-xl sm:rounded-2xl font-display font-black text-sm sm:text-base border-2.5 border-[#1A1A1A] shadow-[2.5px_2.5px_0px_#1A1A1A] transition-all cursor-pointer flex items-center justify-center gap-2 bg-[#FFA646] text-[#1A1A1A] hover:bg-[#F59A33] active:translate-y-0.5"
          >
            <Shuffle className="w-4 h-4" />
            {state.phase === 'HOLDING' ? 'انقل الولاعة عشوائي' : 'كمّل'}
          </button>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */

function WrapView({
  state,
  playersById,
  myId,
  isHost,
  gameId,
  onLeave,
}: {
  state: LighterStatePayload;
  playersById: Record<string, HubPlayer>;
  myId: string | null;
  isHost: boolean;
  gameId: string;
  onLeave?: () => void;
}) {
  const { celebrate } = useConfetti();
  const { play } = useSound();
  const [tab, setTab] = useState<'chain' | 'rank'>('chain');
  useEffect(() => {
    celebrate();
    play('win');
  }, [celebrate, play]);

  const wrap = state.wrap;
  const name = (id: string) => playersById[id]?.nickname ?? 'لاعب مشي';
  const chip = (id: string) => <PlayerChip key={id} player={{ nickname: name(id), avatarId: playersById[id]?.avatarId }} />;

  const awards = [
    wrap && wrap.topReceiverIds.length > 0 && {
      rank: 'A',
      suit: '♠',
      color: '#1C1917',
      title: 'مغناطيس الولاعة',
      body: (
        <>
          <div className="flex flex-wrap gap-1.5 justify-center">{wrap.topReceiverIds.map(chip)}</div>
          <span className="text-xs font-black text-[#78350F]">جاتله {wrap.receivedCounts[wrap.topReceiverIds[0]]} مرات</span>
        </>
      ),
    },
    wrap?.closestPair && {
      rank: 'K',
      suit: '♦',
      color: '#DC2626',
      title: 'أقرب اتنين',
      body: (
        <>
          <div className="flex flex-wrap gap-1.5 justify-center">
            {chip(wrap.closestPair.aId)}
            {chip(wrap.closestPair.bId)}
          </div>
          <span className="text-xs font-black text-[#78350F]">اتبادلوها {wrap.closestPair.count} مرات</span>
        </>
      ),
    },
    wrap && wrap.neverReceivedIds.length > 0 && {
      rank: 'Q',
      suit: '♥',
      color: '#DC2626',
      title: 'محدش اداله الولاعة',
      body: <div className="flex flex-wrap gap-1.5 justify-center">{wrap.neverReceivedIds.map(chip)}</div>,
    },
  ].filter(Boolean) as { rank: string; suit: string; color: string; title: string; body: React.ReactNode }[];

  return (
    <div className="hv-container" dir="rtl" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 20, maxWidth: 740, paddingBlock: 12, width: '100%' }}>
      <SectionHeader
        chip={<><Sparkles style={{ width: 16, height: 16, color: '#D97706' }} /> انتهت اللعبة</>}
        title="الـ Wrap"
        subtitle={`الولاعة اتنقلت ${state.history.length} مرة، شوفوا عملتوا إيه`}
      />

      {awards.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 14, width: '100%' }}>
          {awards.map((a) => (
            <PlayingCard key={a.title} rank={a.rank} suit={a.suit} suitColor={a.color} label={a.title} style={{ minHeight: 150 }}>
              <div className="flex flex-col items-center gap-2 pt-1">{a.body}</div>
            </PlayingCard>
          ))}
        </div>
      )}

      <PhaseTabs
        tabs={[
          { id: 'chain', label: 'رحلة الولاعة' },
          { id: 'rank', label: 'جدول الترتيب' },
        ]}
        value={tab}
        onChange={setTab}
      />

      {tab === 'chain' ? (
        <ParchmentPanel>
          <ol style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
            {state.history.map((h) => (
              <li key={h.turn} style={{ display: 'flex', flexDirection: 'column', gap: 6, paddingBottom: 10, borderBottom: '1px dashed rgba(212,163,115,0.6)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <span className="font-mono" style={{ fontWeight: 900, color: '#B45309', minWidth: 24 }}>
                    {h.turn}
                  </span>
                  {chip(h.fromId)}
                  <ArrowLeft className="w-4 h-4 text-[#D97706]" aria-label="ادّى الولاعة لـ" />
                  {chip(h.toId)}
                  {h.random && (
                    <span className="inline-flex items-center gap-1 text-xs font-black text-[#78350F]" title="الوقت خلص">
                      <Clock className="w-3.5 h-3.5" /> عشوائي
                    </span>
                  )}
                </div>
                <span style={{ fontSize: 14, fontWeight: 800, color: '#3D180A', paddingInlineStart: 32 }}>{h.prompt}</span>
              </li>
            ))}
          </ol>
        </ParchmentPanel>
      ) : (
        <RankBoard players={state.players} myId={myId} unit="مرة" />
      )}

      <div style={{ display: 'flex', gap: 16, width: '100%', maxWidth: 520, flexWrap: 'wrap', marginTop: 4 }}>
        {isHost && (
          <div style={{ flex: 1, minWidth: 200 }}>
            <Button variant="secondary" fullWidth size="lg" icon={<RefreshCw style={{ width: 18, height: 18 }} />} onClick={() => emitRematch({ gameId })}>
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
