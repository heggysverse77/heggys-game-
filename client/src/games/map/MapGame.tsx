import { useEffect, useMemo, useRef, useState } from 'react';
import { Bomb, Coins, Compass, Pickaxe, Send, SkipForward } from 'lucide-react';
import { Spinner } from '../../components/ui';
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
  TEAM_INFO,
  emitMapClue,
  emitMapEndTurn,
  emitMapGetState,
  emitMapMark,
  emitMapNext,
  emitMapOpen,
  onMapPrivate,
  onMapState,
  type MapBoardCard,
  type MapOwner,
  type MapPrivatePayload,
  type MapStatePayload,
  type MapTeam,
} from './map.events';

interface MapGameProps {
  gameId: string;
  onLeaveGame?: () => void;
}

const NEUTRAL = { color: '#A8A29E', soft: '#E7E5E4' };

/** Gold pips (1-3 coins). */
function GoldPips({ n, color }: { n: number; color: string }) {
  return (
    <span className="inline-flex items-center gap-0.5" aria-label={`${n} دهب`}>
      {Array.from({ length: n }, (_, i) => (
        <span key={i} className="w-2.5 h-2.5 sm:w-3 sm:h-3 rounded-full border border-[#1C1917]" style={{ background: color }} />
      ))}
    </span>
  );
}

/** One word card on the map. */
function WordCard({
  card,
  keyInfo,
  markers,
  markedByMe,
  interactive,
  onClick,
}: {
  card: MapBoardCard;
  keyInfo?: { owner: MapOwner; gold: number } | null;
  markers: string[];
  markedByMe: boolean;
  interactive: boolean;
  onClick: () => void;
}) {
  const owner = card.owner ?? keyInfo?.owner ?? null;
  const gold = card.gold ?? keyInfo?.gold ?? 0;
  const team = owner === 'A' || owner === 'B' ? TEAM_INFO[owner] : null;
  const revealed = card.revealed;
  // the scout's key, or the whole map once it is over (unopened cards then come with their owner)
  const scoutTint = !revealed && (!!keyInfo || card.owner !== null);

  let bg = '#FFFDF8';
  let border = INK;
  if (revealed) bg = owner === 'dynamite' ? '#1C1917' : team ? team.color : NEUTRAL.color;
  else if (scoutTint) {
    bg = owner === 'dynamite' ? '#44403C' : team ? team.soft : NEUTRAL.soft;
    border = owner === 'dynamite' ? '#1C1917' : team ? team.color : INK;
  }
  if (markedByMe) bg = '#FDE68A';
  const textColor = !markedByMe && (revealed || (scoutTint && owner === 'dynamite')) ? '#FFFFFF' : INK;

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!interactive}
      aria-pressed={markedByMe}
      aria-label={`${card.word}${revealed ? ' (اتفتح)' : ''}`}
      className="relative rounded-lg sm:rounded-xl flex flex-col items-center justify-center text-center px-1 transition-transform duration-150 disabled:cursor-default"
      style={{
        minHeight: 58,
        background: bg,
        border: `2px solid ${border}`,
        boxShadow: interactive ? `2px 2px 0px ${INK}` : 'none',
        transform: markedByMe ? 'translateY(-3px)' : 'none',
        cursor: interactive ? 'pointer' : 'default',
        opacity: revealed && owner === 'neutral' ? 0.75 : 1,
      }}
    >
      {team && (revealed || scoutTint) && (
        <span className="absolute top-0.5 right-1 text-[11px] font-black" style={{ color: revealed ? '#FFFFFF' : team.color }}>
          {team.suit}
        </span>
      )}
      {owner === 'dynamite' && (revealed || scoutTint) && <Bomb className="absolute top-1 left-1 w-3.5 h-3.5 text-[#FCA5A5]" />}
      <span className="font-display font-black text-[13px] sm:text-base leading-tight break-words" style={{ color: textColor }}>
        {card.word}
      </span>
      {gold > 0 && (revealed || scoutTint) && (
        <span className="mt-0.5">
          <GoldPips n={gold} color={revealed ? '#FDE68A' : '#F59E0B'} />
        </span>
      )}
      {markers.length > 0 && !revealed && (
        <span className="absolute -bottom-2 left-1/2 -translate-x-1/2 px-1.5 rounded-full bg-[#1C1917] text-[#FDE68A] text-[9px] font-black whitespace-nowrap max-w-full truncate">
          {markers.join('، ')}
        </span>
      )}
    </button>
  );
}

/** Team gold race toward the target. */
function GoldRace({ gold, target, turn }: { gold: Record<MapTeam, number>; target: number; turn: MapTeam }) {
  return (
    <div className="w-full grid grid-cols-2 gap-2 sm:gap-3">
      {(['A', 'B'] as const).map((t) => {
        const info = TEAM_INFO[t];
        const active = turn === t;
        return (
          <div
            key={t}
            className="rounded-xl border-2.5 border-[#1C1917] p-2 flex flex-col gap-1"
            style={{ background: active ? info.soft : '#FFF8EB', boxShadow: active ? `3px 3px 0px ${info.color}` : '2px 2px 0px #1C1917' }}
          >
            <div className="flex items-center justify-between font-display font-black text-sm" style={{ color: info.color }}>
              <span>
                {info.suit} {info.name}
              </span>
              <span className="inline-flex items-center gap-1 font-mono text-[#1C1917]">
                <Coins className="w-4 h-4 text-[#B45309]" /> {gold[t]}/{target}
              </span>
            </div>
            <div className="h-2.5 rounded-full border border-[#1C1917] bg-white overflow-hidden">
              <div className="h-full transition-all duration-500" style={{ width: `${Math.min(100, (gold[t] / target) * 100)}%`, background: info.color }} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

/**
 * "خريطة الكنز": two teams, a word map on the felt, scouts who know where the gold is.
 */
export default function MapGame({ gameId, onLeaveGame }: MapGameProps) {
  const { user } = useAuth();
  const { socket, status } = useSocket();
  const { play } = useSound();

  const [state, setState] = useState<MapStatePayload | null>(null);
  const [priv, setPriv] = useState<MapPrivatePayload | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [tab, setTab] = useState<'map' | 'rank'>('map');
  const [clueWord, setClueWord] = useState('');
  const [clueCount, setClueCount] = useState(2);
  const [showKey, setShowKey] = useState(true);
  const phaseKey = useRef('');
  const revealedCount = useRef(0);

  useEffect(() => {
    if (!socket || status !== 'connected') return;
    const offs = [
      onMapState((p) => {
        if (p.gameId !== gameId) return;
        const key = `${p.round}:${p.phase}:${p.log.length}`;
        if (key !== phaseKey.current) {
          if (p.phase === 'CLUE') setClueWord('');
          if (p.phase === 'MAP_END') setTab('map');
          phaseKey.current = key;
        }
        const opened = p.board.filter((c) => c.revealed).length;
        if (opened > revealedCount.current) {
          const lastLog = p.log[p.log.length - 1];
          const last = lastLog?.opened[lastLog.opened.length - 1];
          const card = last !== undefined ? p.board[last] : null;
          if (card && lastLog) play(card.owner === lastLog.team ? 'correct' : 'wrong');
        }
        revealedCount.current = opened;
        setState(p);
        setSecondsLeft(p.secondsLeft);
      }),
      onMapPrivate((p) => {
        if (p.gameId === gameId) setPriv(p);
      }),
    ];
    emitMapGetState(gameId);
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
  const myTeam = me ? state.teams[me.id] : undefined;

  /* ---------------- FINISHED ---------------- */
  if (state.phase === 'FINISHED') {
    const winner: MapTeam | null = state.totalGold.A === state.totalGold.B ? null : state.totalGold.A > state.totalGold.B ? 'A' : 'B';
    return (
      <FinalStandings
        players={state.players}
        isHost={isHost}
        myId={me?.id ?? null}
        subtitle={`بعد ${state.totalRounds} ${state.totalRounds > 1 ? 'خرايط' : 'خريطة'} • ${winner ? `${TEAM_INFO[winner].name} جمع دهب أكتر` : 'الفريقين متعادلين في الدهب'}`}
        onRematch={() => emitRematch({ gameId })}
        onLeave={onLeaveGame}
        extra={
          <ParchmentPanel>
            <span style={{ fontWeight: 900, color: '#3D180A' }}>الدهب في كل الخرايط</span>
            <div className="grid grid-cols-2 gap-2">
              {(['A', 'B'] as const).map((t) => (
                <div key={t} className="rounded-xl border-2 border-[#1C1917] p-2 text-center" style={{ background: TEAM_INFO[t].soft }}>
                  <div className="font-display font-black" style={{ color: TEAM_INFO[t].color }}>
                    {TEAM_INFO[t].suit} {TEAM_INFO[t].name}
                  </div>
                  <div className="font-mono font-black text-2xl">{state.totalGold[t]}</div>
                </div>
              ))}
            </div>
          </ParchmentPanel>
        }
      />
    );
  }

  const isActiveScout = !!me && state.scouts[state.turn] === me.id;
  const isActiveGuesser = !!me && !!myTeam && state.phase === 'GUESS' && myTeam === state.turn && state.scouts[myTeam] !== me.id;
  const myMark = me ? state.marks[me.id] : undefined;
  const markersOf = (i: number) => Object.entries(state.marks).filter(([, v]) => v === i).map(([id]) => name(id));
  const lastResult = state.history[state.history.length - 1];
  const showKeyNow = !!priv?.key && showKey && state.phase !== 'MAP_END';

  const board = (
    <div
      className="w-full rounded-[28px] border-[3px] border-[#1C1917] p-2.5 sm:p-4"
      style={{ background: 'radial-gradient(ellipse at center, #1F7A4D 0%, #14532D 75%)', boxShadow: 'inset 0 0 0 6px #7C2D12, 4px 4px 0px #1C1917' }}
    >
      <div className="grid grid-cols-4 gap-1.5 sm:gap-2.5">
        {state.board.map((c, i) => (
          <WordCard
            key={i}
            card={c}
            keyInfo={showKeyNow ? priv?.key?.[i] : null}
            markers={markersOf(i)}
            markedByMe={myMark === i}
            interactive={isActiveGuesser && !c.revealed}
            onClick={() => emitMapMark(gameId, i)}
          />
        ))}
      </div>
    </div>
  );

  /* ---------------- MAP_END ---------------- */
  if (state.phase === 'MAP_END' && lastResult) {
    const isLast = state.round >= state.totalRounds;
    const w = TEAM_INFO[lastResult.winner];
    const loser = TEAM_INFO[lastResult.winner === 'A' ? 'B' : 'A'];
    return (
      <div className="hv-container" dir="rtl" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 16, maxWidth: 740, paddingBlock: 12, width: '100%' }}>
        <RoundProgress current={state.round} total={state.totalRounds} label="الخريطة" />
        <PhaseTabs
          tabs={[
            { id: 'map', label: 'الخريطة مكشوفة' },
            { id: 'rank', label: 'جدول الترتيب' },
          ]}
          value={tab}
          onChange={setTab}
        />
        {tab === 'map' ? (
          <>
            <PlayingCard rank="A" suit={w.suit} suitColor={w.color} label={`الخريطة ${lastResult.round}`}>
              <div className="flex flex-col items-center gap-1 py-1">
                <span className="text-2xl sm:text-3xl font-display font-black" style={{ color: w.color }}>
                  {w.name} كسب الخريطة
                </span>
                <span className="text-sm font-black text-[#78350F]">
                  {lastResult.reason === 'DYNAMITE' ? `${loser.name} فتح الديناميت وخسر دهبه كله` : `وصل لـ ${state.goldTarget} دهب الأول`}
                </span>
                <span className="font-mono font-black text-sm">
                  {TEAM_INFO.A.name} {lastResult.gold.A} • {TEAM_INFO.B.name} {lastResult.gold.B}
                </span>
              </div>
            </PlayingCard>
            {board}
          </>
        ) : (
          <RankBoard players={state.players} gained={lastResult.points} myId={me?.id ?? null} />
        )}
        <HostAction
          isHost={isHost}
          final={isLast}
          label={isLast ? 'التتويج النهائي' : 'الخريطة اللي بعدها'}
          waitingText={isLast ? 'في انتظار المضيف يعلن الفائز...' : 'في انتظار المضيف يفرد الخريطة اللي بعدها...'}
          onClick={() => emitMapNext(gameId)}
        />
      </div>
    );
  }

  /* ---------------- CLUE / GUESS ---------------- */
  const turnInfo = TEAM_INFO[state.turn];
  const teamList = (t: MapTeam) => state.players.filter((p) => state.teams[p.id] === t);

  return (
    <div className="flex flex-col items-center w-full max-w-3xl mx-auto px-3 sm:px-6 py-2 sm:py-4 gap-3" dir="rtl">
      <div className="w-full flex items-center justify-between gap-2">
        <RoundProgress current={state.round} total={state.totalRounds} label="الخريطة" />
        <TimerPill seconds={secondsLeft} />
      </div>
      <GoldRace gold={state.gold} target={state.goldTarget} turn={state.turn} />

      {myTeam && (
        <div className="flex flex-wrap items-center justify-center gap-2 text-sm font-black">
          <span className="px-3 py-1 rounded-full border-2 border-[#1C1917]" style={{ background: TEAM_INFO[myTeam].soft, color: TEAM_INFO[myTeam].color }}>
            إنت مع {TEAM_INFO[myTeam].name}
            {priv?.isScout ? ' • إنت الدليل' : ''}
          </span>
          {priv?.key && (
            <button
              type="button"
              onClick={() => setShowKey((v) => !v)}
              className="inline-flex items-center gap-1 px-3 py-1 rounded-full border-2 border-[#1C1917] bg-[#FFF6E5] cursor-pointer"
              aria-pressed={showKey}
            >
              <Compass className="w-4 h-4" /> {showKey ? 'اخفي المفتاح' : 'اظهر المفتاح'}
            </button>
          )}
        </div>
      )}

      {state.phase === 'GUESS' && state.clue && (
        <div
          className="w-full rounded-2xl border-2.5 border-[#1C1917] px-4 py-2 flex items-center justify-between gap-3"
          style={{ background: turnInfo.soft, boxShadow: `3px 3px 0px ${turnInfo.color}` }}
        >
          <div className="flex flex-col">
            <span className="text-xs font-black text-[#78350F]">
              تلميح {name(state.clue.scoutId)} لـ{turnInfo.name}
            </span>
            <span className="font-display font-black text-2xl" style={{ color: turnInfo.color }}>
              {state.clue.word} × {state.clue.count}
            </span>
          </div>
          <span className="text-sm font-black text-[#1C1917]">
            فاضل {state.clue.guessesLeft} {state.clue.guessesLeft === 1 ? 'حفرة' : 'حفر'}
          </span>
        </div>
      )}

      {board}

      {state.phase === 'CLUE' &&
        (isActiveScout ? (
          <ParchmentPanel>
            <span style={{ fontWeight: 900, color: '#3D180A' }}>إنت الدليل. اكتب كلمة واحدة تربط كروت فريقك، والرقم = كام كارت</span>
            <form
              className="flex flex-col gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (clueWord.trim()) emitMapClue(gameId, clueWord.trim(), clueCount);
              }}
            >
              <input
                value={clueWord}
                onChange={(e) => setClueWord(e.target.value.replace(/\s/g, ''))}
                maxLength={20}
                placeholder="مثلاً: بحر"
                aria-label="كلمة التلميح"
                className="w-full h-12 rounded-xl border-2.5 border-[#1C1917] px-3 font-display font-black text-lg bg-white"
              />
              <div className="flex flex-wrap gap-1.5 justify-center" role="group" aria-label="عدد الكروت">
                {[1, 2, 3, 4, 5, 6].map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setClueCount(n)}
                    aria-pressed={clueCount === n}
                    className="w-10 h-10 rounded-lg border-2 border-[#1C1917] font-mono font-black cursor-pointer"
                    style={{ background: clueCount === n ? '#FDE68A' : '#FFFFFF', boxShadow: clueCount === n ? 'none' : '2px 2px 0px #1C1917' }}
                  >
                    {n}
                  </button>
                ))}
              </div>
              <button
                type="submit"
                disabled={!clueWord.trim()}
                className="self-center inline-flex items-center gap-2 px-6 h-11 rounded-xl border-2.5 border-[#1C1917] font-display font-black cursor-pointer disabled:opacity-50 bg-[#FFA646] shadow-[2.5px_2.5px_0px_#1C1917]"
              >
                <Send className="w-4 h-4" /> ادي التلميح
              </button>
            </form>
            <span className="text-xs font-black text-[#78350F] text-center">الكروت اللي عليها دهب أكتر أهم. أوعى تلميحك يوصّل فريقك للديناميت</span>
          </ParchmentPanel>
        ) : (
          <StatusNote>
            دليل {turnInfo.name} ({name(state.scouts[state.turn])}) بيفكر في تلميح...
          </StatusNote>
        ))}

      {state.phase === 'GUESS' &&
        (isActiveGuesser ? (
          <div className="w-full flex flex-col items-center gap-2">
            <StatusNote>دوس على كارت عشان تعلّم عليه لفريقك، وبعدين احفر</StatusNote>
            <div className="flex flex-wrap gap-2 justify-center">
              <button
                type="button"
                disabled={myMark === undefined}
                onClick={() => myMark !== undefined && emitMapOpen(gameId, myMark)}
                className="inline-flex items-center gap-2 px-5 h-11 rounded-xl border-2.5 border-[#1C1917] font-display font-black cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed bg-[#FFA646] shadow-[2.5px_2.5px_0px_#1C1917]"
              >
                <Pickaxe className="w-4 h-4" /> {myMark !== undefined ? `احفر: ${state.board[myMark]?.word}` : 'اختار كارت الأول'}
              </button>
              <button
                type="button"
                onClick={() => emitMapEndTurn(gameId)}
                className="px-5 h-11 rounded-xl border-2.5 border-[#1C1917] font-display font-black cursor-pointer bg-[#FFF6E5] shadow-[2.5px_2.5px_0px_#1C1917]"
              >
                كفاية، الدور عليهم
              </button>
            </div>
          </div>
        ) : (
          <StatusNote>{myTeam === state.turn && priv?.isScout ? 'فريقك بيحفر. ممنوع تلمّح ولا تتكلم!' : `${turnInfo.name} بيحفروا دلوقتي`}</StatusNote>
        ))}

      <ParchmentPanel>
        <div className="grid grid-cols-2 gap-2">
          {(['A', 'B'] as const).map((t) => (
            <div key={t} className="flex flex-col gap-1">
              <span className="font-display font-black text-sm" style={{ color: TEAM_INFO[t].color }}>
                {TEAM_INFO[t].suit} {TEAM_INFO[t].name}
              </span>
              <div className="flex flex-wrap gap-1">
                {teamList(t).map((p) => (
                  <PlayerChip
                    key={p.id}
                    player={{ nickname: p.nickname, avatarId: p.avatarId }}
                    trailing={state.scouts[t] === p.id ? <Compass className="w-3.5 h-3.5 text-[#B45309]" aria-label="الدليل" /> : undefined}
                  />
                ))}
              </div>
            </div>
          ))}
        </div>
        {state.log.length > 0 && (
          <div className="flex flex-col gap-1 text-sm font-black">
            <span style={{ color: '#3D180A' }}>التلميحات</span>
            {state.log.map((l, i) => (
              <span key={i} style={{ color: TEAM_INFO[l.team].color }}>
                {TEAM_INFO[l.team].suit} {l.word ? `${l.word} × ${l.count}` : 'الدليل معرفش يلمّح'}
                {l.opened.length > 0 && <span className="text-[#57534E]"> ← {l.opened.map((o) => state.board[o]?.word).join('، ')}</span>}
              </span>
            ))}
          </div>
        )}
      </ParchmentPanel>

      {isHost && (
        <button
          type="button"
          onClick={() => emitMapNext(gameId)}
          className="w-full sm:w-auto px-5 sm:px-6 h-11 rounded-xl sm:rounded-2xl font-display font-black text-sm sm:text-base border-2.5 border-[#1A1A1A] shadow-[2.5px_2.5px_0px_#1A1A1A] cursor-pointer flex items-center justify-center gap-2 bg-[#FFF6E5] text-[#1A1A1A] active:translate-y-0.5"
        >
          <SkipForward className="w-4 h-4" /> عدّي الدور
        </button>
      )}
    </div>
  );
}
