import type { Server } from 'socket.io';
import { pool } from '../../../../config/db.js';
import type { AuthenticatedSocket } from '../../../../sockets/lobby.handler.js';
import type { GameDefinition, GameStartContext } from '../../game.registry.js';
import {
  GameTimers,
  withGameLock,
  saveGameState,
  addPlayerScore,
  getActivePlayers,
  getPlayerIdForUser,
  roomChannel,
  makeSocketErrorReply,
  COMMON_ERROR_MESSAGES,
  assertCanStartAndReset,
  finishGame,
  emitGameStarted,
} from '../../shared.js';
import { FAKE_ANSWER_QUESTIONS } from './questions.js';
import {
  type FakeAnswerState,
  FAKE_ANSWER_MAX_LIE_LENGTH,
  validateLie,
  createWritingRound,
  startChoosing,
  canChoose,
  revealRound,
  pickBotLie,
  allDone,
} from './fake-answer.logic.js';

/**
 * "اكدب صح" (Fake Answer, Fibbage-style)
 *
 * Socket events (client -> server):
 *   FAKE_ANSWER:GET_STATE   { gameId }
 *   FAKE_ANSWER:SUBMIT_LIE  { gameId, text }
 *   FAKE_ANSWER:CHOOSE      { gameId, optionId }
 *   FAKE_ANSWER:NEXT        { gameId }       (host: end the current phase early)
 * Server -> client:
 *   GAME:STARTED            { gameId, status, gameType }
 *   FAKE_ANSWER:STATE       public view (+ myPlayerId / myLie / myChoice when sent to one socket)
 *   FAKE_ANSWER:LIE_ACCEPTED { text }
 */

const GAME_TYPE = 'fake_answer';
const MIN_PLAYERS = 3;
const timers = new GameTimers();

const isFakeAnswerState = (s: unknown): s is FakeAnswerState =>
  !!s && typeof s === 'object' && (s as FakeAnswerState).gameType === GAME_TYPE;

const questionOf = (state: FakeAnswerState) => FAKE_ANSWER_QUESTIONS[state.questionIndex];

const writingSec = (game: { answering_timer_sec: number }) => Math.max(30, game.answering_timer_sec || 45);
const choosingSec = (game: { matching_timer_sec: number }) => Math.min(45, Math.max(20, game.matching_timer_sec || 30));

/* ------------------------------------------------------------------ */
/* State broadcast                                                     */
/* ------------------------------------------------------------------ */

const buildView = async (gameId: string, state: FakeAnswerState, hostUserId: string) => {
  const players = await getActivePlayers(gameId);
  const question = questionOf(state);
  const view: Record<string, unknown> = {
    gameId,
    gameType: GAME_TYPE,
    hostUserId,
    phase: state.phase,
    round: state.round,
    totalRounds: state.totalRounds,
    question: question?.text ?? '',
    maxLieLength: FAKE_ANSWER_MAX_LIE_LENGTH,
    secondsLeft: Math.max(0, Math.ceil((state.deadline - Date.now()) / 1000)),
    players,
    wrotePlayerIds: Object.keys(state.lies),
    chosePlayerIds: Object.keys(state.choices),
  };
  if (state.phase === 'CHOOSING') {
    // Options without authorship
    view.options = state.options.map(({ id, text }) => ({ id, text }));
  }
  if ((state.phase === 'RESULTS' || state.phase === 'FINISHED') && state.lastResult) {
    view.result = state.lastResult;
    view.answer = question?.answer ?? '';
  }
  return view;
};

const broadcastState = async (io: Server, gameId: string) => {
  const res = await pool.query('SELECT state, host_user_id FROM games WHERE id = $1;', [gameId]);
  const state = res.rows[0]?.state;
  if (!isFakeAnswerState(state)) return;
  io.to(roomChannel(gameId)).emit('FAKE_ANSWER:STATE', await buildView(gameId, state, res.rows[0].host_user_id));
};

/* ------------------------------------------------------------------ */
/* Timers & bots                                                       */
/* ------------------------------------------------------------------ */

const schedulePhaseTimer = (io: Server, gameId: string, state: FakeAnswerState) => {
  if (state.phase === 'FINISHED') return;
  const { round, phase } = state;
  timers.schedulePhase(gameId, state.deadline, () => advance(io, gameId, round, phase));
};

const scheduleBots = async (io: Server, gameId: string, state: FakeAnswerState) => {
  timers.clearBots(gameId);
  const bots = (await getActivePlayers(gameId)).filter((p) => p.isBot);
  const { round } = state;

  for (const bot of bots) {
    if (state.phase === 'WRITING') {
      timers.addBotTimer(gameId, 3000 + Math.random() * 5000, async () => {
        const res = await pool.query('SELECT state FROM games WHERE id = $1;', [gameId]);
        const current = res.rows[0]?.state;
        if (!isFakeAnswerState(current) || current.phase !== 'WRITING' || current.round !== round) return;
        const others = Object.entries(current.lies).filter(([id]) => id !== bot.id).map(([, l]) => l);
        const lie = pickBotLie(questionOf(current), others);
        if (lie) await submitLie(io, gameId, bot.id, lie, round);
      });
    } else if (state.phase === 'CHOOSING') {
      timers.addBotTimer(gameId, 2000 + Math.random() * 4000, async () => {
        const allowed = state.options.filter((o) => o.authorId !== bot.id);
        const pick = allowed[Math.floor(Math.random() * allowed.length)];
        if (pick) await choose(io, gameId, bot.id, pick.id, round);
      });
    }
  }
};

/* ------------------------------------------------------------------ */
/* Core transitions                                                    */
/* ------------------------------------------------------------------ */

/** Moves on from (round, phase) if the game is still there. */
const advance = async (io: Server, gameId: string, round: number, phase: string) => {
  const next = await withGameLock<FakeAnswerState, FakeAnswerState | null>(gameId, async (client, game) => {
    const state = game.state;
    if (game.status !== 'IN_PROGRESS' || !isFakeAnswerState(state)) return null;
    if (state.round !== round || state.phase !== phase) return null;

    let updated: FakeAnswerState | null = null;
    if (state.phase === 'WRITING') {
      updated = startChoosing(state, questionOf(state), choosingSec(game));
    } else if (state.phase === 'CHOOSING') {
      updated = revealRound(state);
      for (const [playerId, points] of Object.entries(updated.lastResult?.points ?? {})) {
        await addPlayerScore(client, playerId, points);
      }
    } else if (state.phase === 'RESULTS') {
      if (state.round >= state.totalRounds) {
        updated = { ...state, phase: 'FINISHED', deadline: Date.now() };
        await finishGame(client, gameId);
      } else {
        updated = createWritingRound(
          state,
          state.round + 1,
          state.totalRounds,
          writingSec(game),
          FAKE_ANSWER_QUESTIONS.length
        );
      }
    }
    if (updated) await saveGameState(client, gameId, updated);
    return updated;
  });

  if (!next) return;
  if (next.phase === 'FINISHED') timers.clear(gameId);
  else schedulePhaseTimer(io, gameId, next);
  await scheduleBots(io, gameId, next);
  await broadcastState(io, gameId);
};

const submitLie = async (io: Server, gameId: string, playerId: string, rawText: string, expectedRound?: number) => {
  const players = await getActivePlayers(gameId);
  const eligibleIds = players.map((p) => p.id);
  if (!eligibleIds.includes(playerId)) throw new Error('NOT_A_PLAYER');
  const text = String(rawText ?? '').trim();

  const outcome = await withGameLock<FakeAnswerState, { round: number; allWrote: boolean }>(
    gameId,
    async (client, game) => {
      const state = game.state;
      if (game.status !== 'IN_PROGRESS' || !isFakeAnswerState(state) || state.phase !== 'WRITING') {
        throw new Error('NOT_WRITING');
      }
      if (expectedRound !== undefined && state.round !== expectedRound) throw new Error('NOT_WRITING');
      const otherLies = Object.entries(state.lies)
        .filter(([id]) => id !== playerId)
        .map(([, lie]) => lie);
      const verdict = validateLie(text, questionOf(state), otherLies);
      if (verdict !== 'OK') throw new Error(`LIE_${verdict}`);
      const updated: FakeAnswerState = { ...state, lies: { ...state.lies, [playerId]: text } };
      await saveGameState(client, gameId, updated);
      return { round: updated.round, allWrote: allDone(updated.lies, eligibleIds) };
    }
  );

  if (outcome.allWrote) await advance(io, gameId, outcome.round, 'WRITING');
  else await broadcastState(io, gameId);
  return text;
};

const choose = async (io: Server, gameId: string, playerId: string, optionId: string, expectedRound?: number) => {
  const players = await getActivePlayers(gameId);
  const eligibleIds = players.map((p) => p.id);
  if (!eligibleIds.includes(playerId)) throw new Error('NOT_A_PLAYER');

  const outcome = await withGameLock<FakeAnswerState, { round: number; allChose: boolean }>(
    gameId,
    async (client, game) => {
      const state = game.state;
      if (game.status !== 'IN_PROGRESS' || !isFakeAnswerState(state) || state.phase !== 'CHOOSING') {
        throw new Error('NOT_CHOOSING');
      }
      if (expectedRound !== undefined && state.round !== expectedRound) throw new Error('NOT_CHOOSING');
      if (!canChoose(state, playerId, optionId)) throw new Error('INVALID_OPTION');
      const updated: FakeAnswerState = { ...state, choices: { ...state.choices, [playerId]: optionId } };
      await saveGameState(client, gameId, updated);
      return { round: updated.round, allChose: allDone(updated.choices, eligibleIds) };
    }
  );

  if (outcome.allChose) await advance(io, gameId, outcome.round, 'CHOOSING');
  else await broadcastState(io, gameId);
};

const start = async ({ io, gameId, hostUserId }: GameStartContext) => {
  const players = await getActivePlayers(gameId);

  const state = await withGameLock<FakeAnswerState, FakeAnswerState>(gameId, async (client, game) => {
    await assertCanStartAndReset(client, game, hostUserId, players.length, MIN_PLAYERS);
    const first = createWritingRound(null, 1, game.total_rounds || 5, writingSec(game), FAKE_ANSWER_QUESTIONS.length);
    await saveGameState(client, gameId, first);
    return first;
  });

  timers.clear(gameId);
  emitGameStarted(io, gameId, GAME_TYPE);
  schedulePhaseTimer(io, gameId, state);
  await scheduleBots(io, gameId, state);
  await broadcastState(io, gameId);
  console.log(`🎮 [fake_answer] Game [${gameId}] started with ${players.length} players.`);
};

/* ------------------------------------------------------------------ */
/* Socket handlers                                                     */
/* ------------------------------------------------------------------ */

const ERROR_MESSAGES: Record<string, string> = {
  ...COMMON_ERROR_MESSAGES,
  NOT_WRITING: 'وقت الكتابة خلص',
  NOT_CHOOSING: 'وقت الاختيار خلص',
  INVALID_OPTION: 'مينفعش تختار الإجابة دي',
  LIE_EMPTY: 'اكتب كدبة الأول',
  LIE_TOO_LONG: `الكدبة طويلة أوي، الحد الأقصى ${FAKE_ANSWER_MAX_LIE_LENGTH} حرف`,
  LIE_IS_TRUTH: 'دي الإجابة الصح! اكتب كدبة تانية عشان تضحك عليهم',
  LIE_TAKEN: 'حد تاني كتب الكدبة دي، اكتب حاجة مختلفة',
};

const registerSocketHandlers = (io: Server, socket: AuthenticatedSocket) => {
  const user = socket.user;
  if (!user) return;
  const fail = makeSocketErrorReply(socket, ERROR_MESSAGES, GAME_TYPE);

  socket.on('FAKE_ANSWER:GET_STATE', async (payload: { gameId: string }) => {
    try {
      if (!payload?.gameId) return;
      const res = await pool.query('SELECT state, host_user_id FROM games WHERE id = $1;', [payload.gameId]);
      const state = res.rows[0]?.state;
      if (!isFakeAnswerState(state)) return;
      const myPlayerId = await getPlayerIdForUser(payload.gameId, user.userId);
      const view = await buildView(payload.gameId, state, res.rows[0].host_user_id);
      socket.emit('FAKE_ANSWER:STATE', {
        ...view,
        myPlayerId,
        myLie: myPlayerId ? state.lies[myPlayerId] ?? null : null,
        myChoice: myPlayerId ? state.choices[myPlayerId] ?? null : null,
      });
      if (!timers.has(payload.gameId)) schedulePhaseTimer(io, payload.gameId, state);
    } catch (err) {
      fail(err);
    }
  });

  socket.on('FAKE_ANSWER:SUBMIT_LIE', async (payload: { gameId: string; text: string }) => {
    try {
      if (!payload?.gameId) return;
      if (typeof payload.text !== 'string') throw new Error('LIE_EMPTY');
      const playerId = await getPlayerIdForUser(payload.gameId, user.userId);
      if (!playerId) throw new Error('NOT_A_PLAYER');
      const text = await submitLie(io, payload.gameId, playerId, payload.text.slice(0, 200));
      socket.emit('FAKE_ANSWER:LIE_ACCEPTED', { text });
    } catch (err) {
      fail(err);
    }
  });

  socket.on('FAKE_ANSWER:CHOOSE', async (payload: { gameId: string; optionId: string }) => {
    try {
      if (!payload?.gameId || !payload?.optionId) return;
      const playerId = await getPlayerIdForUser(payload.gameId, user.userId);
      if (!playerId) throw new Error('NOT_A_PLAYER');
      await choose(io, payload.gameId, playerId, payload.optionId);
    } catch (err) {
      fail(err);
    }
  });

  socket.on('FAKE_ANSWER:NEXT', async (payload: { gameId: string }) => {
    try {
      if (!payload?.gameId) return;
      const res = await pool.query('SELECT state, host_user_id FROM games WHERE id = $1;', [payload.gameId]);
      if (res.rows[0]?.host_user_id !== user.userId) throw new Error('NOT_HOST');
      const state = res.rows[0]?.state;
      if (!isFakeAnswerState(state)) return;
      await advance(io, payload.gameId, state.round, state.phase);
    } catch (err) {
      fail(err);
    }
  });
};

export const fakeAnswerGame: GameDefinition = {
  id: GAME_TYPE,
  nameAr: 'اكدب صح',
  nameEn: 'Fake Answer',
  descriptionAr: 'اكتب إجابة كدابة مقنعة لسؤال غريب، وحاول تلاقي الإجابة الحقيقية وسط كدب أصحابك',
  minPlayers: MIN_PLAYERS,
  maxPlayers: 10,
  available: true,
  start,
  registerSocketHandlers,
};
