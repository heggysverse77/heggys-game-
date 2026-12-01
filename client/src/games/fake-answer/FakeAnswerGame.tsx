import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Check, SkipForward } from 'lucide-react';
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
  ParchmentPanel,
  PlayerChip,
  RankBoard,
  PhaseTabs,
  HostAction,
  FinalStandings,
  type HubPlayer,
} from '../shared/western';
import {
  emitFakeAnswerChoose,
  emitFakeAnswerGetState,
  emitFakeAnswerNext,
  emitFakeAnswerSubmitLie,
  onFakeAnswerLieAccepted,
  onFakeAnswerState,
  type FakeAnswerStatePayload,
} from './fakeAnswer.events';

interface FakeAnswerGameProps {
  gameId: string;
  onLeaveGame?: () => void;
}

/** Renders a question with its blank (and the answer in the blank after the reveal). */
function QuestionText({ question, answer, small }: { question: string; answer?: string; small?: boolean }) {
  const [before, after] = question.split('____');
  return (
    <h1 className={`${small ? 'text-xs sm:text-base md:text-lg' : 'text-base sm:text-xl'} font-display font-black text-[#1C1917] leading-relaxed break-words m-0`}>
      {before}
      <span
        className="inline-block mx-1 px-2 min-w-[64px] border-b-[3px] border-dashed border-[#1C1917]"
        style={{ color: answer ? '#15803D' : 'transparent' }}
      >
        {answer ?? '؟'}
      </span>
      {after ?? ''}
    </h1>
  );
}

/**
 * "اكدب صح": write a believable lie, find the truth among everyone's lies, rank board after each round.
 */
export default function FakeAnswerGame({ gameId, onLeaveGame }: FakeAnswerGameProps) {
  const { user } = useAuth();
  const { socket, status } = useSocket();
  const { play } = useSound();

  const [state, setState] = useState<FakeAnswerStatePayload | null>(null);
  const [draft, setDraft] = useState('');
  const [myLie, setMyLie] = useState<string | null>(null);
  const [myChoice, setMyChoice] = useState<string | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [tab, setTab] = useState<'reveal' | 'rank'>('reveal');
  const phaseKey = useRef('');

  useEffect(() => {
    if (!socket || status !== 'connected') return;
    const offState = onFakeAnswerState((p) => {
      if (p.gameId !== gameId) return;
      const key = `${p.round}:${p.phase}`;
      if (key !== phaseKey.current) {
        if (p.phase === 'WRITING') {
          setMyLie(p.myLie ?? null);
          setDraft(p.myLie ?? '');
          play('round_start');
        }
        if (p.phase === 'CHOOSING') setMyChoice(p.myChoice ?? null);
        if (p.phase === 'RESULTS') {
          setTab('reveal');
          play('correct');
        }
        phaseKey.current = key;
      }
      if (p.myLie !== undefined) {
        setMyLie(p.myLie ?? null);
        if (p.myLie) setDraft(p.myLie);
      }
      if (p.myChoice !== undefined) setMyChoice(p.myChoice ?? null);
      setState(p);
      setSecondsLeft(p.secondsLeft);
    });
    const offAccepted = onFakeAnswerLieAccepted(({ text }) => {
      setMyLie(text);
      play('submit');
    });
    emitFakeAnswerGetState(gameId);
    return () => {
      offState();
      offAccepted();
    };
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

  if (state.phase === 'FINISHED') {
    return (
      <FinalStandings
        players={state.players}
        isHost={isHost}
        myId={me?.id ?? null}
        subtitle={`بعد ${state.totalRounds} جولات من الكدب`}
        onRematch={() => emitRematch({ gameId })}
        onLeave={onLeaveGame}
      />
    );
  }

  const isLast = state.round >= state.totalRounds;

  /* ---------------- RESULTS ---------------- */
  if (state.phase === 'RESULTS' && state.result) {
    const result = state.result;
    const truth = result.options.find((o) => o.id === result.truthOptionId)!;
    const lies = result.options
      .filter((o) => o.id !== result.truthOptionId)
      .sort((a, b) => (result.pickedBy[b.id]?.length ?? 0) - (result.pickedBy[a.id]?.length ?? 0));
    const myPoints = me ? result.points[me.id] ?? 0 : 0;
    const chips = (ids: string[] = []) => ids.map((id) => playersById[id]).filter(Boolean).map((p) => <PlayerChip key={p.id} player={p} />);

    return (
      <div className="hv-container" dir="rtl" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 18, maxWidth: 740, paddingBlock: 12, width: '100%' }}>
        <RoundProgress current={state.round} total={state.totalRounds} />
        <PhaseTabs
          tabs={[
            { id: 'reveal', label: 'كشف الكدب' },
            { id: 'rank', label: 'جدول الترتيب' },
          ]}
          value={tab}
          onChange={setTab}
        />
        {tab === 'reveal' ? (
          <>
            <PlayingCard rank="Q" suit="♥" suitColor="#DC2626" label={`الجولة ${state.round}`}>
              <div className="py-2">
                <QuestionText question={state.question} answer={state.answer} />
              </div>
            </PlayingCard>

            <div style={{ width: '100%' }}>
              <OptionCard
                index={0}
                text={truth.text}
                state="correct"
                sublabel={result.truthFinders.length ? 'الإجابة الحقيقية • +200 لكل واحد عرفها' : 'الإجابة الحقيقية • محدش عرفها'}
                footer={chips(result.truthFinders)}
              />
            </div>

            {lies.map((o) => {
              const author = o.authorId ? playersById[o.authorId] : null;
              const fooled = (result.pickedBy[o.id] ?? []).filter((id) => id !== o.authorId);
              return (
                <ParchmentPanel key={o.id}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                    <div style={{ display: 'flex', flexDirection: 'column' }}>
                      <span style={{ fontSize: 11, fontWeight: 800, color: '#8C4300' }}>{author ? 'صاحب الكدبة' : 'كدبة من اللعبة'}</span>
                      {author ? <PlayerChip player={author} /> : <span style={{ fontWeight: 900, color: '#3D180A' }}>اللعبة</span>}
                    </div>
                    {author && fooled.length > 0 && (
                      <span style={{ fontSize: 13, fontWeight: 900, padding: '4px 12px', borderRadius: 9999, background: '#FEF3C7', color: '#B45309', border: '1.5px solid #3D180A', boxShadow: '1.5px 1.5px 0px #3D180A' }}>
                        +{fooled.length * 100} • ضحك على {fooled.length}
                      </span>
                    )}
                  </div>
                  <div style={{ background: '#FFFDF9', borderRadius: 14, border: '2px solid #D4A373', padding: '12px 16px', fontSize: 'clamp(16px, 4vw, 19px)', fontWeight: 900, color: '#3D180A' }}>
                    “{o.text}”
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                    <span style={{ fontSize: 13, fontWeight: 900, color: fooled.length ? '#B91C1C' : '#15803D' }}>
                      {fooled.length ? 'صدّقها:' : 'محدش صدّقها'}
                    </span>
                    {chips(fooled)}
                  </div>
                </ParchmentPanel>
              );
            })}

            {me && <StatusNote tone={myPoints ? 'success' : 'parchment'}>{myPoints ? `+${myPoints} نقطة الجولة دي` : 'ولا نقطة الجولة دي'}</StatusNote>}
          </>
        ) : (
          <RankBoard players={state.players} gained={result.points} myId={me?.id ?? null} />
        )}
        <HostAction
          isHost={isHost}
          final={isLast}
          label={isLast ? 'التتويج النهائي' : 'الجولة التالية'}
          waitingText={isLast ? 'في انتظار المضيف لإعلان الفائز...' : 'في انتظار المضيف يبدأ الجولة التالية...'}
          onClick={() => emitFakeAnswerNext(gameId)}
        />
      </div>
    );
  }

  /* ---------------- WRITING / CHOOSING ---------------- */
  const done = new Set(state.phase === 'WRITING' ? state.wrotePlayerIds : state.chosePlayerIds);
  const tablePlayers: TablePlayer[] = state.players.map((p) => ({
    id: p.id,
    nickname: p.nickname,
    avatarId: p.avatarId,
    isMe: p.id === me?.id,
    hasActed: done.has(p.id),
    statusText: state.phase === 'WRITING' ? 'بيكتب...' : 'بيختار...',
  }));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (text && text !== myLie) emitFakeAnswerSubmitLie(gameId, text);
  };

  return (
    <div className="flex flex-col items-center w-full max-w-4xl mx-auto px-3 sm:px-6 py-2 sm:py-4 gap-3 sm:gap-5" dir="rtl">
      <RoundProgress current={state.round} total={state.totalRounds} />

      <CircularGameTable players={tablePlayers} footerBadge={<TimerPill seconds={secondsLeft} />}>
        <PlayingCard fill rank="Q" suit="♥" suitColor="#DC2626" label={state.phase === 'WRITING' ? 'اكتب كدبة مقنعة' : 'فين الإجابة الحقيقية؟'}>
          <QuestionText question={state.question} small />
        </PlayingCard>
      </CircularGameTable>

      {state.phase === 'WRITING' && (
        <div className="w-full max-w-lg flex flex-col items-center gap-2.5">
          <form onSubmit={submit} className="w-full flex flex-col sm:flex-row items-center gap-2.5">
            <input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              maxLength={state.maxLieLength}
              placeholder="اكتب كدبتك هنا..."
              aria-label="الكدبة بتاعتك"
              autoComplete="off"
              spellCheck={false}
              style={{ fontSize: '16px' }}
              className="flex-1 w-full h-11 sm:h-12 rounded-xl sm:rounded-2xl bg-[#FFF6E5] border-2.5 border-[#1A1A1A] text-[#1A1A1A] placeholder:text-[#1A1A1A]/40 font-body font-bold px-4 outline-none shadow-[2.5px_2.5px_0px_#1A1A1A] text-center sm:text-right focus:ring-3 focus:ring-[#FFA646]/50"
            />
            <button
              type="submit"
              disabled={!draft.trim() || draft.trim() === myLie}
              className={[
                'w-full sm:w-auto px-6 h-11 sm:h-12 rounded-xl sm:rounded-2xl font-display font-black text-sm sm:text-base border-2.5 border-[#1A1A1A] shadow-[2.5px_2.5px_0px_#1A1A1A] whitespace-nowrap',
                draft.trim() && draft.trim() !== myLie ? 'bg-[#F86041] text-white hover:bg-[#E85536] cursor-pointer' : 'bg-white/20 text-white/50 border-white/20 shadow-none cursor-not-allowed',
              ].join(' ')}
            >
              {myLie ? 'تعديل الكدبة' : 'إرسال الكدبة'}
            </button>
          </form>
          {myLie && (
            <StatusNote tone="success">
              <span className="inline-flex items-center gap-2">
                <Check className="w-4 h-4" /> كدبتك: «{myLie}»
              </span>
            </StatusNote>
          )}
        </div>
      )}

      {state.phase === 'CHOOSING' && state.options && (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12, width: '100%', maxWidth: 680 }}>
            {state.options.map((o, i) => {
              const isMine = !!myLie && o.text === myLie;
              return (
                <OptionCard
                  key={o.id}
                  index={i}
                  text={o.text}
                  selected={myChoice === o.id}
                  disabled={isMine}
                  state={isMine ? 'dim' : undefined}
                  sublabel={isMine ? 'دي كدبتك' : undefined}
                  onClick={() => {
                    setMyChoice(o.id);
                    play('submit');
                    emitFakeAnswerChoose(gameId, o.id);
                  }}
                />
              );
            })}
          </div>
          <StatusNote>{myChoice ? 'اختيارك اتسجل، تقدر تغيّره لحد ما الوقت يخلص' : 'اختار الإجابة اللي شايفها حقيقية'}</StatusNote>
        </>
      )}

      {isHost && (
        <button
          type="button"
          onClick={() => emitFakeAnswerNext(gameId)}
          className="w-full sm:w-auto px-5 sm:px-6 h-11 rounded-xl sm:rounded-2xl font-display font-black text-sm sm:text-base border-2.5 border-[#1A1A1A] shadow-[2.5px_2.5px_0px_#1A1A1A] cursor-pointer flex items-center justify-center gap-2 bg-[#FFA646] text-[#1A1A1A] hover:bg-[#F59A33] active:translate-y-0.5"
        >
          <SkipForward className="w-4 h-4" />
          {state.phase === 'WRITING' ? 'إنهاء الكتابة' : 'إنهاء الاختيار'}
        </button>
      )}
    </div>
  );
}
