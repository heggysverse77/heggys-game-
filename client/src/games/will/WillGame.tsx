import { useEffect, useMemo, useRef, useState } from 'react';
import { Eye, EyeOff, NotebookPen, ScrollText, Search, SkipForward, UserX } from 'lucide-react';
import { Avatar, Spinner } from '../../components/ui';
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
  INK,
  type HubPlayer,
} from '../shared/western';
import {
  clueText,
  emitWillGetState,
  emitWillNext,
  emitWillShare,
  emitWillVote,
  onWillPrivate,
  onWillState,
  type WillPrivatePayload,
  type WillStatePayload,
} from './will.events';

interface WillGameProps {
  gameId: string;
  onLeaveGame?: () => void;
}

/**
 * "الوصية": find the secret heir; everyone reads a true clue except the heir, who reads a fake one.
 */
export default function WillGame({ gameId, onLeaveGame }: WillGameProps) {
  const { user } = useAuth();
  const { socket, status } = useSocket();
  const { play } = useSound();

  const [state, setState] = useState<WillStatePayload | null>(null);
  const [priv, setPriv] = useState<WillPrivatePayload | null>(null);
  const [showRole, setShowRole] = useState(false);
  const [crossed, setCrossed] = useState<Set<string>>(new Set());
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [tab, setTab] = useState<'will' | 'rank'>('will');
  const phaseKey = useRef('');
  const willRef = useRef(0);

  useEffect(() => {
    if (!socket || status !== 'connected') return;
    const offs = [
      onWillState((p) => {
        if (p.gameId !== gameId) return;
        const key = `${p.round}:${p.phase}:${p.clueRound}`;
        if (key !== phaseKey.current) {
          if (p.round !== willRef.current) {
            setCrossed(new Set()); // a new will: clear your notebook
            setShowRole(false);
          }
          if (p.phase === 'CLUE') play('round_start');
          if (p.phase === 'RESULT') {
            setTab('will');
            play('correct');
          }
          phaseKey.current = key;
          willRef.current = p.round;
        }
        setState(p);
        setSecondsLeft(p.secondsLeft);
      }),
      onWillPrivate((p) => {
        if (p.gameId === gameId) setPriv(p);
      }),
    ];
    emitWillGetState(gameId);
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
  const text = (c: Parameters<typeof clueText>[0]) => clueText(c, name);
  // Seat order = the order the clues talk about
  const seated = state.order.map((id) => playersById[id]).filter(Boolean);

  if (state.phase === 'FINISHED') {
    return (
      <FinalStandings
        players={state.players}
        isHost={isHost}
        myId={me?.id ?? null}
        subtitle={`بعد ${state.totalRounds} وصايا`}
        onRematch={() => emitRematch({ gameId })}
        onLeave={onLeaveGame}
      />
    );
  }

  const last = state.history[state.history.length - 1];
  const isLast = state.round >= state.totalRounds;

  /* ---------------- RESULT ---------------- */
  if (state.phase === 'RESULT' && last) {
    const heir = playersById[last.heirId];
    const found = last.correctVoters.length;
    const voters = state.order.length - 1;
    return (
      <div className="hv-container" dir="rtl" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 18, maxWidth: 740, paddingBlock: 12, width: '100%' }}>
        <RoundProgress current={state.round} total={state.totalRounds} label="الوصية" />
        <PhaseTabs
          tabs={[
            { id: 'will', label: 'فتح الوصية' },
            { id: 'rank', label: 'جدول الترتيب' },
          ]}
          value={tab}
          onChange={setTab}
        />
        {tab === 'will' ? (
          <>
            <PlayingCard rank="6" suit="♠" label="الوريث الحقيقي كان">
              <div className="flex flex-col items-center gap-2 py-2">
                {heir && (
                  <div style={{ border: `2.5px solid ${INK}`, borderRadius: 9999, overflow: 'hidden', boxShadow: `2px 2px 0px ${INK}` }}>
                    <Avatar avatarId={heir.avatarId} size="lg" ring="gold" />
                  </div>
                )}
                <span className="text-2xl font-display font-black text-[#B45309]">{name(last.heirId)}</span>
                <span className="text-sm font-black" style={{ color: found >= voters / 2 ? '#15803D' : '#B91C1C' }}>
                  {found >= voters / 2 ? `${found} من ${voters} كشفوه` : `ضحك على الترابيزة: ${found} بس من ${voters} عرفوه`}
                </span>
              </div>
            </PlayingCard>
            <ParchmentPanel>
              <span style={{ fontWeight: 900, color: '#3D180A' }}>التلميحات اللي اتقالت</span>
              <div className="flex flex-col gap-2">
                {last.shared.map((x, i) => {
                  const fake = x.by === last.heirId;
                  return (
                    <div key={i} className="flex items-center gap-2 flex-wrap">
                      <PlayerChip player={{ nickname: name(x.by), avatarId: playersById[x.by]?.avatarId }} />
                      <span className="text-sm font-bold" style={{ color: fake ? '#B91C1C' : '#3D180A', textDecoration: fake ? 'line-through' : 'none' }}>
                        {text(x.clue)}
                      </span>
                      {fake && <span className="text-xs font-black text-[#B91C1C]">كدب الوريث</span>}
                    </div>
                  );
                })}
              </div>
            </ParchmentPanel>
            <ParchmentPanel>
              <span style={{ fontWeight: 900, color: '#3D180A' }}>التصويت</span>
              <div className="flex flex-wrap gap-2">
                {Object.entries(last.votes).map(([voter, target]) => (
                  <PlayerChip
                    key={voter}
                    player={{ nickname: name(voter), avatarId: playersById[voter]?.avatarId }}
                    trailing={<span style={{ color: target === last.heirId ? '#15803D' : '#B91C1C' }}>اتهم {name(target)}</span>}
                  />
                ))}
              </div>
            </ParchmentPanel>
          </>
        ) : (
          <RankBoard players={state.players} gained={last.points} myId={me?.id ?? null} />
        )}
        <HostAction
          isHost={isHost}
          final={isLast}
          label={isLast ? 'التتويج النهائي' : 'الوصية اللي بعدها'}
          waitingText={isLast ? 'في انتظار المضيف لإعلان الفائز...' : 'في انتظار المضيف يفتح الوصية اللي بعدها...'}
          onClick={() => emitWillNext(gameId)}
        />
      </div>
    );
  }

  /* ---------------- CLUE / VOTE ---------------- */
  const sharedNow = new Set(state.sharedPlayerIds);
  const voted = new Set(state.votedPlayerIds);
  const tablePlayers: TablePlayer[] = seated.map((p) => ({
    id: p.id,
    nickname: p.nickname + (p.id === state.hostPlayerId ? ' (المضيف)' : ''),
    avatarId: p.avatarId,
    isMe: p.id === me?.id,
    hasActed: state.phase === 'CLUE' ? sharedNow.has(p.id) : voted.has(p.id),
    statusText: state.phase === 'CLUE' ? 'بيقرا...' : 'بيصوّت...',
  }));
  const isHeir = priv?.role === 'heir';
  const iShared = priv?.shared && priv.round === state.round && priv.clueRound === state.clueRound;
  const toggleCrossed = (id: string) =>
    setCrossed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <div className="flex flex-col items-center w-full max-w-4xl mx-auto px-3 sm:px-6 py-2 sm:py-4 gap-3 sm:gap-4" dir="rtl">
      <RoundProgress current={state.round} total={state.totalRounds} label="الوصية" />

      {priv && (
        <button
          type="button"
          onClick={() => setShowRole((v) => !v)}
          className="inline-flex items-center gap-2 px-4 h-10 rounded-full border-2.5 border-[#1A1A1A] shadow-[2.5px_2.5px_0px_#1A1A1A] font-display font-black text-sm cursor-pointer"
          style={{ background: showRole ? (isHeir ? '#FEF3C7' : '#DCFCE7') : '#FFF6E5', color: INK }}
        >
          {showRole ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
          {showRole ? (isHeir ? 'إنت الوريث الحقيقي! اقرا تلميحات كدب ومتتكشفش' : 'إنت مش الوريث: اكتشفوا مين') : 'اضغط عشان تشوف دورك'}
        </button>
      )}

      <CircularGameTable players={tablePlayers} footerBadge={<TimerPill seconds={secondsLeft} />}>
        <PlayingCard fill rank="6" suit="♠" label={state.phase === 'CLUE' ? `التلميحات ${state.clueRound} من 2` : 'وقت الاتهام'}>
          <div className="flex flex-col items-center gap-1">
            <ScrollText className="w-6 h-6 sm:w-8 sm:h-8 text-[#78350F]" />
            <span className="text-sm sm:text-lg font-display font-black text-[#1C1917]">وصية صاحب المزرعة</span>
            <span className="text-[10px] sm:text-xs font-black text-[#78350F]">مين الوريث؟</span>
          </div>
        </PlayingCard>
      </CircularGameTable>

      {/* Your clue (or the heir's fake options) */}
      {state.phase === 'CLUE' && priv && priv.round === state.round && priv.clueRound === state.clueRound && (
        iShared ? (
          <StatusNote tone="success">قريت تلميحتك للترابيزة. مستنيين الباقي...</StatusNote>
        ) : isHeir ? (
          <ParchmentPanel>
            <span style={{ fontWeight: 900, color: '#B45309' }}>إنت الوريث: اختار تلميحة كدب تقراها وتلبّسها لحد تاني</span>
            <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))' }}>
              {priv.heirOptions.map((c, i) => (
                <OptionCard key={i} index={i} text={text(c)} onClick={() => emitWillShare(gameId, i)} />
              ))}
            </div>
          </ParchmentPanel>
        ) : (
          priv.myClue && (
            <PlayingCard rank="6" suit="♠" label="تلميحتك (صح)">
              <span className="text-base sm:text-xl font-display font-black text-[#1C1917] py-1">{text(priv.myClue)}</span>
              <button
                type="button"
                onClick={() => emitWillShare(gameId)}
                className="mt-2 px-6 h-11 rounded-2xl font-display font-black text-base border-2.5 border-[#1A1A1A] bg-[#F86041] text-white shadow-[2.5px_2.5px_0px_#1A1A1A] cursor-pointer"
              >
                اقراها للترابيزة
              </button>
            </PlayingCard>
          )
        )
      )}

      {/* Public clues so far */}
      {state.shared.length > 0 && (
        <ParchmentPanel>
          <span className="inline-flex items-center gap-2" style={{ fontWeight: 900, color: '#3D180A' }}>
            <Search className="w-4 h-4" /> التلميحات اللي اتقالت (واحد منهم كداب)
          </span>
          <div className="flex flex-col gap-2">
            {state.shared.map((x, i) => (
              <div key={i} className="flex items-center gap-2 flex-wrap">
                <span className="font-mono text-xs font-black text-[#B45309]">{x.clueRound}</span>
                <PlayerChip player={{ nickname: name(x.by), avatarId: playersById[x.by]?.avatarId }} />
                <span className="text-sm font-bold text-[#3D180A]">{text(x.clue)}</span>
              </div>
            ))}
          </div>
        </ParchmentPanel>
      )}

      {/* Suspect notebook (only on your screen) */}
      <ParchmentPanel>
        <span className="inline-flex items-center gap-2" style={{ fontWeight: 900, color: '#3D180A' }}>
          <NotebookPen className="w-4 h-4" /> دفترك: دوس على اللي استبعدته
        </span>
        <div className="flex flex-wrap gap-2">
          {seated.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => toggleCrossed(p.id)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border-2 border-[#1C1917] font-display font-black text-sm cursor-pointer"
              style={{ background: crossed.has(p.id) ? '#E5E7EB' : '#FFFFFF', textDecoration: crossed.has(p.id) ? 'line-through' : 'none', opacity: crossed.has(p.id) ? 0.6 : 1 }}
            >
              <Avatar avatarId={p.avatarId} size="xs" ring="none" />
              {p.nickname}
            </button>
          ))}
        </div>
      </ParchmentPanel>

      {/* Vote */}
      {state.phase === 'VOTE' && me && (
        <ParchmentPanel>
          <span className="inline-flex items-center gap-2" style={{ fontWeight: 900, color: '#B91C1C' }}>
            <UserX className="w-4 h-4" /> مين الوريث الحقيقي؟
          </span>
          <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
            {seated
              .filter((p) => p.id !== me.id)
              .map((p) => {
                const selected = priv?.myVote === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => emitWillVote(gameId, p.id)}
                    className="flex items-center gap-2 p-2 rounded-xl border-2 border-[#1C1917] font-display font-black text-sm cursor-pointer"
                    style={{ background: selected ? '#FECACA' : '#FFFFFF', boxShadow: selected ? 'none' : '2px 2px 0px #1C1917', opacity: crossed.has(p.id) ? 0.55 : 1 }}
                  >
                    <Avatar avatarId={p.avatarId} size="xs" ring="none" />
                    <span className="flex-1 text-right truncate">{p.nickname}</span>
                  </button>
                );
              })}
          </div>
        </ParchmentPanel>
      )}

      {isHost && (
        <button
          type="button"
          onClick={() => emitWillNext(gameId)}
          className="w-full sm:w-auto px-5 sm:px-6 h-11 rounded-xl sm:rounded-2xl font-display font-black text-sm sm:text-base border-2.5 border-[#1A1A1A] shadow-[2.5px_2.5px_0px_#1A1A1A] cursor-pointer flex items-center justify-center gap-2 bg-[#FFA646] text-[#1A1A1A] hover:bg-[#F59A33] active:translate-y-0.5"
        >
          <SkipForward className="w-4 h-4" />
          {state.phase === 'CLUE' ? 'كفاية تلميحات' : 'افتح الوصية'}
        </button>
      )}
    </div>
  );
}
