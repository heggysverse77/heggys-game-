import { useEffect, useMemo, useRef, useState } from 'react';
import { Shuffle } from 'lucide-react';
import { Spinner } from '../../components/ui';
import CircularGameTable, { type TablePlayer } from '../../components/game/CircularGameTable';
import { useAuth } from '../../hooks/useAuth';
import { useSocket } from '../../hooks/useSocket';
import { useSound } from '../../hooks/useSound';
import { emitRematch } from '../../socket/lobby.events';
import {
  PlayingCard,
  OptionCard,
  RoundProgress,
  TimerPill,
  StatusNote,
  PlayerChip,
  RankBoard,
  PhaseTabs,
  HostAction,
  FinalStandings,
  type HubPlayer,
} from '../shared/western';
import {
  emitTriviaAnswer,
  emitTriviaGetState,
  emitTriviaNext,
  emitTriviaPickCategory,
  onTriviaState,
  type TriviaStatePayload,
} from './trivia.events';

interface TriviaGameProps {
  gameId: string;
  onLeaveGame?: () => void;
}

/**
 * "تحدي المعلومات": a rotating player picks the category, everyone answers fast, rank board between questions.
 */
export default function TriviaGame({ gameId, onLeaveGame }: TriviaGameProps) {
  const { user } = useAuth();
  const { socket, status } = useSocket();
  const { play } = useSound();

  const [state, setState] = useState<TriviaStatePayload | null>(null);
  const [myAnswer, setMyAnswer] = useState<string | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [tab, setTab] = useState<'answer' | 'rank'>('answer');
  const phaseKey = useRef('');

  useEffect(() => {
    if (!socket || status !== 'connected') return;
    const off = onTriviaState((p) => {
      if (p.gameId !== gameId) return;
      const myId = p.players.find((x) => x.userId === user?.id)?.id ?? null;
      const key = `${p.round}:${p.phase}`;
      if (key !== phaseKey.current) {
        if (p.phase === 'QUESTION') {
          setMyAnswer(p.myAnswer ?? null);
          play('round_start');
        }
        if (p.phase === 'REVEAL') {
          setTab('answer');
          if (myId && p.result) play(p.result.points[myId] ? 'correct' : 'wrong');
        }
        phaseKey.current = key;
      }
      if (p.myAnswer !== undefined) setMyAnswer(p.myAnswer ?? null);
      setState(p);
      setSecondsLeft(p.secondsLeft);
    });
    emitTriviaGetState(gameId);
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

  if (state.phase === 'FINISHED') {
    return (
      <FinalStandings
        players={state.players}
        isHost={isHost}
        myId={me?.id ?? null}
        subtitle={`بعد ${state.totalRounds} أسئلة`}
        onRematch={() => emitRematch({ gameId })}
        onLeave={onLeaveGame}
      />
    );
  }

  const category = state.categories.find((c) => c.id === state.category);
  const chooser = playersById[state.chooserId];
  const iChoose = !!me && me.id === state.chooserId;
  const reveal = state.phase === 'REVEAL' ? state.result : undefined;
  const isLast = state.round >= state.totalRounds;
  const answered = new Set(state.answeredPlayerIds);

  const tablePlayers: TablePlayer[] = state.players.map((p) => ({
    id: p.id,
    nickname: p.nickname,
    avatarId: p.avatarId,
    isMe: p.id === me?.id,
    isSelected: state.phase === 'CATEGORY' && p.id === state.chooserId,
    hasActed: state.phase === 'QUESTION' && answered.has(p.id),
    hideStatus: state.phase === 'CATEGORY' ? p.id !== state.chooserId : state.phase !== 'QUESTION',
    statusText: state.phase === 'CATEGORY' ? 'بيختار الفئة' : 'بيفكر...',
  }));

  /* ---------------- REVEAL ---------------- */
  if (reveal) {
    const myPoints = me ? reveal.points[me.id] ?? 0 : 0;
    return (
      <div className="hv-container" dir="rtl" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 18, maxWidth: 740, paddingBlock: 12, width: '100%' }}>
        <RoundProgress current={state.round} total={state.totalRounds} label="السؤال" />
        <PhaseTabs
          tabs={[
            { id: 'answer', label: 'الإجابة الصح' },
            { id: 'rank', label: 'جدول الترتيب' },
          ]}
          value={tab}
          onChange={setTab}
        />
        {tab === 'answer' ? (
          <>
            <PlayingCard rank={category?.rank} suit={category?.suit} suitColor={category?.suit === '♥' || category?.suit === '♦' ? '#DC2626' : '#1C1917'} label={category?.nameAr}>
              <h2 className="text-base sm:text-xl font-display font-black text-[#1C1917] leading-snug m-0 py-2">{state.question}</h2>
            </PlayingCard>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12, width: '100%' }}>
              {state.options.map((o, i) => {
                const pickers = Object.entries(reveal.answers)
                  .filter(([, a]) => a.optionId === o.id)
                  .map(([id]) => playersById[id])
                  .filter(Boolean);
                const correct = o.id === reveal.correctOptionId;
                return (
                  <OptionCard
                    key={o.id}
                    index={i}
                    text={o.text}
                    state={correct ? 'correct' : myAnswer === o.id ? 'wrong' : 'dim'}
                    sublabel={correct ? 'الإجابة الصح' : myAnswer === o.id ? 'إجابتك' : undefined}
                    footer={pickers.map((p) => <PlayerChip key={p.id} player={p} />)}
                  />
                );
              })}
            </div>
            {me && (
              <StatusNote tone={myPoints ? 'success' : 'parchment'}>
                {myPoints ? `برافو! +${myPoints} نقطة` : reveal.answers[me.id] ? 'إجابة غلط المرة دي' : 'ملحقتش تجاوب'}
              </StatusNote>
            )}
          </>
        ) : (
          <RankBoard players={state.players} gained={reveal.points} myId={me?.id ?? null} />
        )}
        <HostAction
          isHost={isHost}
          final={isLast}
          label={isLast ? 'التتويج النهائي' : 'السؤال اللي بعده'}
          waitingText={isLast ? 'في انتظار المضيف لإعلان الفائز...' : 'في انتظار المضيف يبدأ السؤال اللي بعده...'}
          onClick={() => emitTriviaNext(gameId)}
        />
      </div>
    );
  }

  /* ---------------- CATEGORY / QUESTION ---------------- */
  return (
    <div className="flex flex-col items-center w-full max-w-4xl mx-auto px-3 sm:px-6 py-2 sm:py-4 gap-3 sm:gap-5" dir="rtl">
      <RoundProgress current={state.round} total={state.totalRounds} label="السؤال" />

      <CircularGameTable players={tablePlayers} footerBadge={<TimerPill seconds={secondsLeft} />}>
        {state.phase === 'CATEGORY' ? (
          <PlayingCard fill label={`سؤال ${state.round} من ${state.totalRounds}`}>
            <h1 className="text-xs sm:text-base md:text-lg font-display font-black text-[#1C1917] leading-snug m-0">
              {iChoose ? 'دورك تختار الفئة' : `${chooser?.nickname ?? ''} بيختار الفئة`}
            </h1>
          </PlayingCard>
        ) : (
          <PlayingCard
            fill
            rank={category?.rank}
            suit={category?.suit}
            suitColor={category?.suit === '♥' || category?.suit === '♦' ? '#DC2626' : '#1C1917'}
            label={category?.nameAr}
          >
            <h1 className="text-xs sm:text-base md:text-lg font-display font-black text-[#1C1917] leading-snug break-words m-0">{state.question}</h1>
          </PlayingCard>
        )}
      </CircularGameTable>

      {state.phase === 'CATEGORY' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12, width: '100%', maxWidth: 640 }}>
          {state.categoryChoices.map((id) => {
            const c = state.categories.find((x) => x.id === id);
            if (!c) return null;
            const red = c.suit === '♥' || c.suit === '♦';
            return (
              <button
                key={id}
                type="button"
                disabled={!iChoose}
                onClick={() => emitTriviaPickCategory(gameId, id)}
                className="relative overflow-hidden"
                style={{
                  background: 'linear-gradient(180deg, #FFFDF8 0%, #FFF8EB 100%)',
                  border: '2.5px solid #1C1917',
                  borderRadius: 18,
                  boxShadow: iChoose ? '3.5px 3.5px 0px #1C1917' : 'none',
                  opacity: iChoose ? 1 : 0.7,
                  padding: '16px 12px',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 6,
                  cursor: iChoose ? 'pointer' : 'default',
                  fontFamily: 'inherit',
                  color: '#1C1917',
                }}
              >
                <div className="pointer-events-none absolute inset-1.5 rounded-xl border border-[#1C1917]/15 border-dashed" />
                <span className="font-mono font-black" style={{ fontSize: 22, lineHeight: 1 }}>
                  {c.rank}
                </span>
                <span style={{ fontSize: 22, lineHeight: 1, color: red ? '#DC2626' : '#1C1917' }}>{c.suit}</span>
                <span style={{ fontWeight: 900, fontSize: 17 }}>{c.nameAr}</span>
              </button>
            );
          })}
        </div>
      )}

      {state.phase === 'QUESTION' && (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12, width: '100%', maxWidth: 680 }}>
            {state.options.map((o, i) => (
              <OptionCard
                key={o.id}
                index={i}
                text={o.text}
                selected={myAnswer === o.id}
                disabled={!!myAnswer}
                state={myAnswer && myAnswer !== o.id ? 'dim' : undefined}
                onClick={() => {
                  setMyAnswer(o.id);
                  play('submit');
                  emitTriviaAnswer(gameId, o.id);
                }}
              />
            ))}
          </div>
          {myAnswer && (
            <StatusNote>
              إجابتك اتسجلت. مستنيين الباقي ({state.answeredPlayerIds.length}/{state.players.length})
            </StatusNote>
          )}
        </>
      )}

      {isHost && (
        <button
          type="button"
          onClick={() => emitTriviaNext(gameId)}
          className="w-full sm:w-auto px-5 sm:px-6 h-11 rounded-xl sm:rounded-2xl font-display font-black text-sm sm:text-base border-2.5 border-[#1A1A1A] shadow-[2.5px_2.5px_0px_#1A1A1A] transition-all cursor-pointer flex items-center justify-center gap-2 bg-[#FFA646] text-[#1A1A1A] hover:bg-[#F59A33] active:translate-y-0.5"
        >
          <Shuffle className="w-4 h-4" />
          {state.phase === 'CATEGORY' ? 'فئة عشوائي' : 'إنهاء السؤال'}
        </button>
      )}
    </div>
  );
}
