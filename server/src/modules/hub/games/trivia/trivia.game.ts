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
import { TRIVIA_QUESTIONS, TRIVIA_CATEGORIES, type TriviaCategoryId } from './questions.js';
import {
  type TriviaState,
  totalQuestionsFor,
  availableCategories,
  pickCategoryChoices,
  chooserForRound,
  createCategoryRound,
  startQuestion,
  canAnswer,
  recordAnswer,
  revealRound,
  everyoneAnswered,
} from './trivia.logic.js';

/**
 * "تحدي المعلومات" (Trivia)
 *
 * Socket events (client -> server):
 *   TRIVIA:GET_STATE      { gameId }
 *   TRIVIA:PICK_CATEGORY  { gameId, category }   (current chooser)
 *   TRIVIA:ANSWER         { gameId, optionId }   (one answer per player)
 *   TRIVIA:NEXT           { gameId }             (host: skip the current phase)
 * Server -> client:
 *   GAME:STARTED, TRIVIA:STATE (public view; the correct answer only after the reveal)
 */

const GAME_TYPE = 'trivia';
const MIN_PLAYERS = 2;
const ALL_CATEGORIES = TRIVIA_CATEGORIES.map((c) => c.id);
const timers = new GameTimers();

const isTriviaState = (s: unknown): s is TriviaState =>
  !!s && typeof s === 'object' && (s as TriviaState).gameType === GAME_TYPE;

const questionSecFor = (game: { answering_timer_sec: number }) => Math.min(30, Math.max(12, game.answering_timer_sec || 20));

/* ------------------------------------------------------------------ */
/* State broadcast                                                     */
/* ------------------------------------------------------------------ */

const buildView = async (gameId: string, state: TriviaState, hostUserId: string) => {
  const players = await getActivePlayers(gameId);
  const q = state.questionIndex !== null ? TRIVIA_QUESTIONS[state.questionIndex] : null;
  const view: Record<string, unknown> = {
    gameId,
    gameType: GAME_TYPE,
    hostUserId,
    phase: state.phase,
    round: state.round,
    totalRounds: state.totalRounds,
    chooserId: state.chooserId,
    categories: TRIVIA_CATEGORIES,
    categoryChoices: state.categoryChoices,
    category: state.category,
    question: state.phase === 'QUESTION' || state.phase === 'REVEAL' ? q?.text ?? '' : '',
    options: state.phase === 'QUESTION' || state.phase === 'REVEAL' ? state.options : [],
    secondsLeft: Math.max(0, Math.ceil((state.deadline - Date.now()) / 1000)),
    players,
    answeredPlayerIds: Object.keys(state.answers),
  };
  if ((state.phase === 'REVEAL' || state.phase === 'FINISHED') && state.lastResult) {
    view.result = state.lastResult;
  }
  return view;
};

const broadcastState = async (io: Server, gameId: string) => {
  const res = await pool.query('SELECT state, host_user_id FROM games WHERE id = $1;', [gameId]);
  const state = res.rows[0]?.state;
  if (!isTriviaState(state)) return;
  io.to(roomChannel(gameId)).emit('TRIVIA:STATE', await buildView(gameId, state, res.rows[0].host_user_id));
};

/* ------------------------------------------------------------------ */
/* Timers & bots                                                       */
/* ------------------------------------------------------------------ */

const schedule = async (io: Server, gameId: string, state: TriviaState) => {
  timers.clearBots(gameId);
  if (state.phase === 'FINISHED') {
    timers.clear(gameId);
    return;
  }
  const { round, phase } = state;
  timers.schedulePhase(gameId, state.deadline, () => advance(io, gameId, round, phase));

  const bots = (await getActivePlayers(gameId)).filter((p) => p.isBot);
  if (phase === 'CATEGORY' && bots.some((b) => b.id === state.chooserId)) {
    timers.addBotTimer(gameId, 2000 + Math.random() * 2000, () => {
      const pick = state.categoryChoices[Math.floor(Math.random() * state.categoryChoices.length)];
      return advance(io, gameId, round, 'CATEGORY', pick);
    });
  }
  if (phase === 'QUESTION') {
    const total = state.questionSec * 1000;
    for (const bot of bots) {
      timers.addBotTimer(gameId, total * (0.2 + Math.random() * 0.6), () => {
        const correct = Math.random() < 0.55;
        const options = correct ? state.options.filter((o) => o.id === state.correctOptionId) : state.options.filter((o) => o.id !== state.correctOptionId);
        const pick = options[Math.floor(Math.random() * options.length)];
        return answer(io, gameId, bot.id, pick.id, round);
      });
    }
  }
};

/* ------------------------------------------------------------------ */
/* Core transitions                                                    */
/* ------------------------------------------------------------------ */

const advance = async (io: Server, gameId: string, round: number, phase: string, category?: TriviaCategoryId) => {
  const activeIds = new Set((await getActivePlayers(gameId)).map((p) => p.id));

  const next = await withGameLock<TriviaState, TriviaState | null>(gameId, async (client, game) => {
    const state = game.state;
    if (game.status !== 'IN_PROGRESS' || !isTriviaState(state)) return null;
    if (state.round !== round || state.phase !== phase) return null;

    let updated: TriviaState | null = null;
    if (state.phase === 'CATEGORY') {
      const chosen =
        category && state.categoryChoices.includes(category)
          ? category
          : state.categoryChoices[Math.floor(Math.random() * state.categoryChoices.length)];
      updated = startQuestion(state, chosen, TRIVIA_QUESTIONS);
    } else if (state.phase === 'QUESTION') {
      updated = revealRound(state);
      for (const [playerId, points] of Object.entries(updated.lastResult?.points ?? {})) {
        await addPlayerScore(client, playerId, points);
      }
    } else if (state.phase === 'REVEAL') {
      const chooserId = state.round < state.totalRounds ? chooserForRound(state.order, state.round + 1, activeIds) : null;
      if (chooserId) {
        const choices = pickCategoryChoices(availableCategories(TRIVIA_QUESTIONS, state.usedQuestionIndexes, ALL_CATEGORIES));
        updated = createCategoryRound(state, state.order, chooserId, state.round + 1, state.totalRounds, state.questionSec, choices);
      } else {
        updated = { ...state, phase: 'FINISHED', deadline: Date.now() };
        await finishGame(client, gameId);
      }
    }
    if (updated) await saveGameState(client, gameId, updated);
    return updated;
  });

  if (!next) return;
  await schedule(io, gameId, next);
  await broadcastState(io, gameId);
};

const answer = async (io: Server, gameId: string, playerId: string, optionId: string, expectedRound?: number) => {
  const activeIds = (await getActivePlayers(gameId)).map((p) => p.id);
  if (!activeIds.includes(playerId)) throw new Error('NOT_A_PLAYER');

  const outcome = await withGameLock<TriviaState, { round: number; all: boolean }>(gameId, async (client, game) => {
    const state = game.state;
    if (game.status !== 'IN_PROGRESS' || !isTriviaState(state) || state.phase !== 'QUESTION') throw new Error('NOT_QUESTION');
    if (expectedRound !== undefined && state.round !== expectedRound) throw new Error('NOT_QUESTION');
    if (state.answers[playerId]) throw new Error('ALREADY_ANSWERED');
    if (!canAnswer(state, playerId, optionId)) throw new Error('INVALID_OPTION');
    const updated = recordAnswer(state, playerId, optionId);
    await saveGameState(client, gameId, updated);
    return { round: updated.round, all: everyoneAnswered(updated, activeIds) };
  });

  if (outcome.all) await advance(io, gameId, outcome.round, 'QUESTION');
  else await broadcastState(io, gameId);
};

const start = async ({ io, gameId, hostUserId }: GameStartContext) => {
  const players = await getActivePlayers(gameId);
  // Humans pick categories first (host first), bots after
  const order = [
    ...players.filter((p) => p.userId === hostUserId),
    ...players.filter((p) => p.userId !== hostUserId && !p.isBot),
    ...players.filter((p) => p.isBot),
  ].map((p) => p.id);

  const state = await withGameLock<TriviaState, TriviaState>(gameId, async (client, game) => {
    await assertCanStartAndReset(client, game, hostUserId, players.length, MIN_PLAYERS);
    const first = createCategoryRound(
      null,
      order,
      order[0],
      1,
      totalQuestionsFor(game.total_rounds || 5),
      questionSecFor(game),
      pickCategoryChoices(ALL_CATEGORIES)
    );
    await saveGameState(client, gameId, first);
    return first;
  });

  timers.clear(gameId);
  emitGameStarted(io, gameId, GAME_TYPE);
  await schedule(io, gameId, state);
  await broadcastState(io, gameId);
  console.log(`🎮 [trivia] Game [${gameId}] started with ${players.length} players, ${state.totalRounds} questions.`);
};

/* ------------------------------------------------------------------ */
/* Socket handlers                                                     */
/* ------------------------------------------------------------------ */

const ERROR_MESSAGES: Record<string, string> = {
  ...COMMON_ERROR_MESSAGES,
  NOT_CHOOSER: 'مش دورك تختار الفئة',
  NOT_QUESTION: 'وقت الإجابة خلص',
  ALREADY_ANSWERED: 'إنت جاوبت خلاص',
  INVALID_OPTION: 'الاختيار ده مش موجود',
};

const loadState = async (gameId: string) => {
  const res = await pool.query('SELECT state, host_user_id FROM games WHERE id = $1;', [gameId]);
  const state = res.rows[0]?.state;
  return isTriviaState(state) ? { state, hostUserId: res.rows[0].host_user_id as string } : null;
};

const registerSocketHandlers = (io: Server, socket: AuthenticatedSocket) => {
  const user = socket.user;
  if (!user) return;
  const fail = makeSocketErrorReply(socket, ERROR_MESSAGES, GAME_TYPE);

  socket.on('TRIVIA:GET_STATE', async (payload: { gameId: string }) => {
    try {
      if (!payload?.gameId) return;
      const loaded = await loadState(payload.gameId);
      if (!loaded) return;
      const myPlayerId = await getPlayerIdForUser(payload.gameId, user.userId);
      socket.emit('TRIVIA:STATE', {
        ...(await buildView(payload.gameId, loaded.state, loaded.hostUserId)),
        myPlayerId,
        myAnswer: myPlayerId ? loaded.state.answers[myPlayerId]?.optionId ?? null : null,
      });
      if (!timers.has(payload.gameId) && loaded.state.phase !== 'FINISHED') await schedule(io, payload.gameId, loaded.state);
    } catch (err) {
      fail(err);
    }
  });

  socket.on('TRIVIA:PICK_CATEGORY', async (payload: { gameId: string; category: TriviaCategoryId }) => {
    try {
      if (!payload?.gameId) return;
      const loaded = await loadState(payload.gameId);
      if (!loaded || loaded.state.phase !== 'CATEGORY') return;
      const playerId = await getPlayerIdForUser(payload.gameId, user.userId);
      if (playerId !== loaded.state.chooserId) throw new Error('NOT_CHOOSER');
      await advance(io, payload.gameId, loaded.state.round, 'CATEGORY', payload.category);
    } catch (err) {
      fail(err);
    }
  });

  socket.on('TRIVIA:ANSWER', async (payload: { gameId: string; optionId: string }) => {
    try {
      if (!payload?.gameId || !payload?.optionId) return;
      const playerId = await getPlayerIdForUser(payload.gameId, user.userId);
      if (!playerId) throw new Error('NOT_A_PLAYER');
      await answer(io, payload.gameId, playerId, payload.optionId);
    } catch (err) {
      fail(err);
    }
  });

  socket.on('TRIVIA:NEXT', async (payload: { gameId: string }) => {
    try {
      if (!payload?.gameId) return;
      const loaded = await loadState(payload.gameId);
      if (!loaded) return;
      if (loaded.hostUserId !== user.userId) throw new Error('NOT_HOST');
      await advance(io, payload.gameId, loaded.state.round, loaded.state.phase);
    } catch (err) {
      fail(err);
    }
  });
};

export const triviaGame: GameDefinition = {
  id: GAME_TYPE,
  nameAr: 'تحدي المعلومات',
  nameEn: 'Trivia',
  descriptionAr: 'أسئلة كورة وأنمي وفن ومعلومات عامة، الأسرع والأصح يكسب',
  minPlayers: MIN_PLAYERS,
  maxPlayers: 10,
  available: true,
  start,
  registerSocketHandlers,
};
