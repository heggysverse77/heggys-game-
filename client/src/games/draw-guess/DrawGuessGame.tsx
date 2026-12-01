import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Check, Eraser, Pencil, Send, SkipForward, Trash2 } from 'lucide-react';
import { Avatar, Spinner } from '../../components/ui';
import { useAuth } from '../../hooks/useAuth';
import { useSocket } from '../../hooks/useSocket';
import { useSound } from '../../hooks/useSound';
import { emitRematch } from '../../socket/lobby.events';
import {
  RoundProgress,
  TimerPill,
  StatusNote,
  ParchmentPanel,
  PlayerChip,
  PlayingCard,
  RankBoard,
  PhaseTabs,
  HostAction,
  FinalStandings,
  INK,
  type HubPlayer,
} from '../shared/western';
import DrawingCanvas, { type DrawingCanvasHandle } from './DrawingCanvas';
import {
  emitDrawClear,
  emitDrawGetState,
  emitDrawGuess,
  emitDrawNext,
  emitDrawPickWord,
  emitDrawStroke,
  onDrawClear,
  onDrawFeed,
  onDrawGuessResult,
  onDrawSecret,
  onDrawState,
  onDrawStroke,
  type DrawFeedItem,
  type DrawSecretPayload,
  type DrawStatePayload,
  type StrokeSegment,
} from './drawGuess.events';

interface DrawGuessGameProps {
  gameId: string;
  onLeaveGame?: () => void;
}

const COLORS = ['#1C1917', '#DC2626', '#EA580C', '#D97706', '#15803D', '#0D9488', '#1D4ED8', '#7C3AED', '#78350F'];
const SIZES = [4, 9, 18];
const ERASER = '#FFFFFF';

/** Green felt rail with the players' seats (the edge of the poker table). */
function SeatRail({ players, drawerId, correctIds, myId }: { players: HubPlayer[]; drawerId: string; correctIds: Set<string>; myId: string | null }) {
  return (
    <div
      style={{
        width: '100%',
        borderRadius: 9999,
        padding: '10px 14px',
        background: 'radial-gradient(ellipse at 50% 40%, #155E45 0%, #0D4432 60%, #082E22 100%)',
        border: '4px solid #54280E',
        boxShadow: '0 0 0 3px #1C1917, 4px 6px 0px #1C1917',
        display: 'flex',
        gap: 12,
        justifyContent: 'center',
        flexWrap: 'wrap',
      }}
    >
      {players.map((p) => {
        const drawer = p.id === drawerId;
        const got = correctIds.has(p.id);
        return (
          <div key={p.id} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, position: 'relative' }} title={p.nickname}>
            <div
              className={[
                'rounded-full p-0.5 border-2 shadow-[2px_2px_0px_#1C1917]',
                drawer ? 'bg-[#F59E0B] border-[#1C1917] ring-3 ring-[#F59E0B]' : got ? 'bg-[#155E45] border-[#F59E0B]' : 'bg-[#FFF8EB] border-[#1C1917]',
              ].join(' ')}
            >
              <Avatar avatarId={p.avatarId} nickname={p.nickname} size="sm" ring="none" />
            </div>
            {got && (
              <span className="absolute -top-1 -right-1 w-5 h-5 rounded-full bg-[#10B981] border-2 border-[#1C1917] text-white flex items-center justify-center">
                <Check className="w-3 h-3 stroke-[3.5]" />
              </span>
            )}
            {drawer && (
              <span className="absolute -top-1 -right-1 w-5 h-5 rounded-full bg-[#F59E0B] border-2 border-[#1C1917] text-[#1C1917] flex items-center justify-center">
                <Pencil className="w-3 h-3 stroke-[3]" />
              </span>
            )}
            <span
              className="px-2 py-0.5 rounded-full text-[11px] font-display font-black border-1.5 border-[#1C1917] max-w-[84px] truncate"
              style={{ background: drawer ? '#F59E0B' : '#FFF8EB', color: INK }}
            >
              {p.nickname}
              {p.id === myId ? ' (إنت)' : ''}
            </span>
          </div>
        );
      })}
    </div>
  );
}

/**
 * "ارسم وخمّن": one player draws the secret word, everyone else races to guess it.
 */
export default function DrawGuessGame({ gameId, onLeaveGame }: DrawGuessGameProps) {
  const { user } = useAuth();
  const { socket, status } = useSocket();
  const { play } = useSound();

  const [state, setState] = useState<DrawStatePayload | null>(null);
  const [secret, setSecret] = useState<DrawSecretPayload | null>(null);
  const [feed, setFeed] = useState<DrawFeedItem[]>([]);
  const [guess, setGuess] = useState('');
  const [hint, setHint] = useState<string | null>(null);
  const [color, setColor] = useState(COLORS[0]);
  const [size, setSize] = useState(SIZES[1]);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [tab, setTab] = useState<'word' | 'rank'>('word');
  const canvas = useRef<DrawingCanvasHandle | null>(null);
  const roundRef = useRef(0);
  const phaseKey = useRef('');
  const pendingStrokes = useRef<StrokeSegment[] | null>(null);

  useEffect(() => {
    if (!socket || status !== 'connected') return;
    const offs = [
      onDrawState((p) => {
        if (p.gameId !== gameId) return;
        const key = `${p.round}:${p.phase}`;
        if (key !== phaseKey.current) {
          if (p.round !== roundRef.current) {
            setFeed([]);
            setSecret((s) => (s && s.round === p.round ? s : null));
            setHint(null);
            setGuess('');
          }
          if (p.phase === 'DRAWING') play('round_start');
          if (p.phase === 'RESULTS') {
            setTab('word');
            play('correct');
          }
          phaseKey.current = key;
        }
        roundRef.current = p.round;
        if (p.strokes) {
          if (canvas.current) canvas.current.load(p.strokes);
          else pendingStrokes.current = p.strokes;
        }
        setState(p);
        setSecondsLeft(p.secondsLeft);
      }),
      onDrawSecret((s) => setSecret(s)),
      onDrawStroke(({ round, segment }) => {
        if (round === roundRef.current) canvas.current?.addSegment(segment);
      }),
      onDrawClear(() => canvas.current?.clear()),
      onDrawFeed((item) => setFeed((f) => [...f.slice(-29), item])),
      onDrawGuessResult(({ verdict }) => {
        if (verdict === 'CORRECT') {
          play('correct');
          setHint(null);
          setGuess('');
        } else if (verdict === 'CLOSE') {
          setHint('قربت أوي!');
        } else {
          play('wrong');
          setHint(null);
        }
      }),
    ];
    emitDrawGetState(gameId);
    return () => offs.forEach((off) => off());
  }, [socket, status, gameId, play]);

  useEffect(() => {
    if (!state || state.phase === 'FINISHED') return;
    const t = setInterval(() => setSecondsLeft((s) => Math.max(0, s - 1)), 1000);
    return () => clearInterval(t);
  }, [state]);

  // Strokes that arrived before the canvas mounted
  const setCanvas = useCallback((handle: DrawingCanvasHandle | null) => {
    canvas.current = handle;
    if (handle && pendingStrokes.current) {
      handle.load(pendingStrokes.current);
      pendingStrokes.current = null;
    }
  }, []);

  const playersById = useMemo(
    () => Object.fromEntries((state?.players ?? []).map((p) => [p.id, p])) as Record<string, HubPlayer>,
    [state]
  );
  const onSegment = useCallback((seg: StrokeSegment) => emitDrawStroke(gameId, seg), [gameId]);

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
        subtitle={`بعد ${state.totalRounds} أدوار رسم`}
        onRematch={() => emitRematch({ gameId })}
        onLeave={onLeaveGame}
      />
    );
  }

  const isDrawer = !!me && me.id === state.drawerId;
  const drawer = playersById[state.drawerId];
  const iGuessed = !!me && state.correctPlayerIds.includes(me.id);
  const secretWord = secret?.round === state.round ? secret.word : undefined;
  const choices = secret?.round === state.round ? secret.choices : undefined;
  const correctIds = new Set(state.correctPlayerIds);
  const isLast = state.round >= state.totalRounds;

  const submitGuess = (e: FormEvent) => {
    e.preventDefault();
    const text = guess.trim();
    if (!text) return;
    emitDrawGuess(gameId, text);
    setGuess('');
  };

  const statusLine =
    state.phase === 'PICKING'
      ? isDrawer
        ? 'دورك ترسم! اختار كلمة من الكروت'
        : `${drawer?.nickname ?? ''} بيختار كلمة...`
      : state.phase === 'DRAWING'
        ? isDrawer
          ? `ارسم: ${secretWord ?? ''}`
          : iGuessed
            ? `عرفتها! الكلمة: ${secretWord ?? ''}`
            : `${drawer?.nickname ?? ''} بيرسم، خمّن الكلمة`
        : state.result
          ? `الكلمة كانت: ${state.result.word}`
          : '';

  return (
    <div className="flex flex-col items-center w-full max-w-3xl mx-auto px-3 sm:px-6 py-2 sm:py-4 gap-3 sm:gap-4" dir="rtl">
      <RoundProgress current={state.round} total={state.totalRounds} label="الدور" />

      <SeatRail players={state.players} drawerId={state.drawerId} correctIds={correctIds} myId={me?.id ?? null} />

      <div className="flex items-center justify-between gap-3 w-full">
        <div
          className="flex-1 px-4 py-2.5 rounded-2xl border-2.5 border-[#1A1A1A] shadow-[3px_3px_0px_#1A1A1A] font-display font-black text-[#1C1917] text-sm sm:text-lg"
          style={{ background: state.phase === 'DRAWING' && (isDrawer || iGuessed) ? '#FEF3C7' : '#FFF6E5' }}
        >
          {statusLine}
          {state.phase === 'DRAWING' && !isDrawer && !iGuessed && state.mask && (
            <span className="font-mono mr-3 tracking-[0.3em]" aria-label={`عدد الحروف ${state.mask.join(' و ')}`}>
              {state.mask.map((n) => '_'.repeat(n)).join('   ')}
            </span>
          )}
        </div>
        {state.phase !== 'RESULTS' && <TimerPill seconds={secondsLeft} />}
      </div>

      {/* Word choice cards for the drawer */}
      {state.phase === 'PICKING' && isDrawer && choices && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12, width: '100%' }}>
          {choices.map((w, i) => (
            <button
              key={w}
              type="button"
              onClick={() => emitDrawPickWord(gameId, i)}
              className="relative overflow-hidden cursor-pointer transition-transform hover:-translate-y-0.5"
              style={{ background: 'linear-gradient(180deg, #FFFDF8 0%, #FFF8EB 100%)', border: '2.5px solid #1C1917', borderRadius: 18, boxShadow: '3.5px 3.5px 0px #1C1917', padding: '20px 12px', fontFamily: 'inherit', fontWeight: 900, fontSize: 20, color: INK }}
            >
              <div className="pointer-events-none absolute inset-1.5 rounded-xl border border-[#1C1917]/15 border-dashed" />
              {w}
            </button>
          ))}
        </div>
      )}

      {/* Drawing board framed as a playing card */}
      {state.phase === 'RESULTS' && state.result ? (
        <PhaseTabs
          tabs={[
            { id: 'word', label: 'الرسمة والكلمة' },
            { id: 'rank', label: 'جدول الترتيب' },
          ]}
          value={tab}
          onChange={setTab}
        />
      ) : null}

      <div style={{ width: '100%', display: state.phase === 'RESULTS' && tab === 'rank' ? 'none' : 'block' }}>
        <div className="relative w-full rounded-3xl p-2.5 sm:p-3 border-3 border-[#1C1917] shadow-[5px_5px_0px_#1C1917]" style={{ background: 'linear-gradient(180deg, #FFFDF8 0%, #FFF3DC 100%)' }}>
          <div className="pointer-events-none absolute top-1 right-2.5 flex flex-col items-center leading-none opacity-70 z-10">
            <span className="font-mono font-black text-xs">J</span>
            <span className="text-xs">♣</span>
          </div>
          <div className="pointer-events-none absolute bottom-1 left-2.5 flex flex-col items-center leading-none opacity-70 rotate-180 z-10">
            <span className="font-mono font-black text-xs">J</span>
            <span className="text-xs">♣</span>
          </div>
          <div className="relative">
            <DrawingCanvas ref={setCanvas} canDraw={isDrawer && state.phase === 'DRAWING'} color={color} size={size} onSegment={onSegment} />
            {state.phase === 'PICKING' && !isDrawer && (
              <div className="absolute inset-0 flex items-center justify-center">
                <StatusNote>استنى الرسمة...</StatusNote>
              </div>
            )}
          </div>
        </div>
      </div>

      {isDrawer && state.phase === 'DRAWING' && (
        <div className="w-full flex flex-wrap gap-2 items-center justify-center p-2.5 rounded-2xl border-2.5 border-[#1A1A1A] shadow-[3px_3px_0px_#1A1A1A]" style={{ background: '#FFF6E5' }}>
          {COLORS.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setColor(c)}
              aria-label={`لون ${c}`}
              aria-pressed={color === c}
              className="w-8 h-8 rounded-full border-2 border-[#1C1917] cursor-pointer"
              style={{ background: c, outline: color === c ? '3px solid #D97706' : 'none', outlineOffset: 2 }}
            />
          ))}
          <button
            type="button"
            onClick={() => setColor(ERASER)}
            aria-label="أستيكة"
            aria-pressed={color === ERASER}
            className="w-8 h-8 rounded-full border-2 border-[#1C1917] bg-white flex items-center justify-center cursor-pointer"
            style={{ outline: color === ERASER ? '3px solid #D97706' : 'none', outlineOffset: 2 }}
          >
            <Eraser className="w-4 h-4" />
          </button>
          <span className="w-0.5 h-7 bg-[#D4A373]" aria-hidden />
          {SIZES.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setSize(s)}
              aria-label={`سُمك ${s}`}
              aria-pressed={size === s}
              className="w-8 h-8 rounded-lg border-2 border-[#1C1917] flex items-center justify-center cursor-pointer"
              style={{ background: size === s ? '#FDE68A' : '#FFFFFF' }}
            >
              <span className="rounded-full bg-[#1C1917]" style={{ width: Math.min(20, s + 2), height: Math.min(20, s + 2) }} />
            </button>
          ))}
          <span className="w-0.5 h-7 bg-[#D4A373]" aria-hidden />
          <button
            type="button"
            onClick={() => {
              canvas.current?.clear();
              emitDrawClear(gameId);
            }}
            className="px-3 h-8 rounded-lg border-2 border-[#1C1917] bg-white font-display font-black text-sm flex items-center gap-1.5 cursor-pointer"
          >
            <Trash2 className="w-4 h-4" /> امسح
          </button>
        </div>
      )}

      {state.phase === 'DRAWING' && !isDrawer && !iGuessed && (
        <form onSubmit={submitGuess} className="w-full flex items-center gap-2.5">
          <input
            value={guess}
            onChange={(e) => setGuess(e.target.value)}
            maxLength={state.maxGuessLength}
            placeholder="اكتب تخمينك..."
            aria-label="تخمينك"
            autoComplete="off"
            style={{ fontSize: '16px' }}
            className="flex-1 min-w-0 h-11 sm:h-12 rounded-xl sm:rounded-2xl bg-[#FFF6E5] border-2.5 border-[#1A1A1A] text-[#1A1A1A] placeholder:text-[#1A1A1A]/40 font-body font-bold px-4 outline-none shadow-[2.5px_2.5px_0px_#1A1A1A] focus:ring-3 focus:ring-[#FFA646]/50"
          />
          <button
            type="submit"
            disabled={!guess.trim()}
            className={[
              'px-5 h-11 sm:h-12 rounded-xl sm:rounded-2xl font-display font-black text-sm sm:text-base border-2.5 border-[#1A1A1A] shadow-[2.5px_2.5px_0px_#1A1A1A] flex items-center gap-2 whitespace-nowrap',
              guess.trim() ? 'bg-[#F86041] text-white cursor-pointer' : 'bg-white/20 text-white/50 border-white/20 shadow-none cursor-not-allowed',
            ].join(' ')}
          >
            <Send className="w-4 h-4" /> خمّن
          </button>
        </form>
      )}
      {hint && state.phase === 'DRAWING' && <StatusNote tone="warn">{hint}</StatusNote>}

      {state.phase === 'RESULTS' && state.result && tab === 'word' && (
        <ParchmentPanel>
          <PlayingCard rank="J" suit="♣" label="الكلمة">
            <span className="text-xl sm:text-2xl font-display font-black text-[#15803D] py-1">{state.result.word}</span>
          </PlayingCard>
          {Object.keys(state.result.correct).length === 0 ? (
            <span style={{ fontWeight: 900, color: '#B91C1C' }}>محدش عرفها</span>
          ) : (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {Object.entries(state.result.correct)
                .sort((a, b) => a[1].at - b[1].at)
                .map(([id, g]) => playersById[id] && <PlayerChip key={id} player={playersById[id]} trailing={<span style={{ color: '#15803D' }}>+{g.points}</span>} />)}
            </div>
          )}
          {state.result.drawerPoints > 0 && playersById[state.result.drawerId] && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 800, color: '#3D180A' }}>
              الرسام: <PlayerChip player={playersById[state.result.drawerId]} trailing={<span style={{ color: '#15803D' }}>+{state.result.drawerPoints}</span>} />
            </div>
          )}
        </ParchmentPanel>
      )}
      {state.phase === 'RESULTS' && state.result && tab === 'rank' && (
        <RankBoard
          players={state.players}
          gained={{
            ...Object.fromEntries(Object.entries(state.result.correct).map(([id, g]) => [id, g.points])),
            ...(state.result.drawerPoints ? { [state.result.drawerId]: state.result.drawerPoints } : {}),
          }}
          myId={me?.id ?? null}
        />
      )}

      {feed.length > 0 && state.phase !== 'PICKING' && !(state.phase === 'RESULTS' && tab === 'rank') && <Feed items={feed} />}

      {state.phase === 'RESULTS' ? (
        <HostAction
          isHost={isHost}
          final={isLast}
          label={isLast ? 'التتويج النهائي' : 'الدور اللي بعده'}
          waitingText={isLast ? 'في انتظار المضيف لإعلان الفائز...' : 'في انتظار المضيف يبدأ الدور اللي بعده...'}
          onClick={() => emitDrawNext(gameId)}
        />
      ) : (
        isHost && (
          <button
            type="button"
            onClick={() => emitDrawNext(gameId)}
            className="w-full sm:w-auto px-5 sm:px-6 h-11 rounded-xl sm:rounded-2xl font-display font-black text-sm sm:text-base border-2.5 border-[#1A1A1A] shadow-[2.5px_2.5px_0px_#1A1A1A] cursor-pointer flex items-center justify-center gap-2 bg-[#FFA646] text-[#1A1A1A] hover:bg-[#F59A33] active:translate-y-0.5"
          >
            <SkipForward className="w-4 h-4" />
            {state.phase === 'PICKING' ? 'اختار كلمة عشوائي' : 'إنهاء الرسم'}
          </button>
        )
      )}
    </div>
  );
}

function Feed({ items }: { items: DrawFeedItem[] }) {
  const listRef = useRef<HTMLUListElement>(null);
  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [items]);
  return (
    <ul
      ref={listRef}
      aria-live="polite"
      className="w-full m-0 p-3 list-none flex flex-col gap-1 overflow-y-auto rounded-2xl border-2.5 border-[#D4A373] shadow-[0_3px_0px_#3D180A]"
      style={{ maxHeight: 150, background: 'linear-gradient(145deg, #FFFDF8 0%, #FFF3DC 100%)' }}
    >
      {items.map((it, i) => (
        <li key={i} style={{ fontSize: 14, fontWeight: 700, color: it.correct ? '#15803D' : '#3D180A' }}>
          <strong>{it.nickname}:</strong> {it.correct ? 'عرف الكلمة!' : it.text}
        </li>
      ))}
    </ul>
  );
}
