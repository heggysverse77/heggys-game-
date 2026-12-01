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
  type HubPlayer,
} from '../../shared.js';
import { DRAW_WORDS } from './words.js';
import {
  type DrawGuessState,
  type StrokeSegment,
  DRAW_MAX_GUESS_LENGTH,
  DRAW_MAX_POINTS_PER_ROUND,
  checkGuess,
  wordMask,
  drawerForRound,
  createPickingRound,
  startDrawing,
  recordCorrectGuess,
  revealRound,
  everyoneGuessed,
  sanitizeSegment,
} from './draw-guess.logic.js';

/**
 * "ارسم وخمّن" (Draw & Guess)
 *
 * Socket events (client -> server):
 *   DRAW:GET_STATE  { gameId }
 *   DRAW:PICK_WORD  { gameId, choice }            (drawer, PICKING)
 *   DRAW:STROKE     { gameId, segment }           (drawer, DRAWING) -> relayed as DRAW:STROKE
 *   DRAW:CLEAR      { gameId }                    (drawer, DRAWING) -> relayed as DRAW:CLEAR
 *   DRAW:GUESS      { gameId, text }              (guessers, DRAWING)
 *   DRAW:NEXT       { gameId }                    (host: skip the current phase)
 * Server -> client:
 *   GAME:STARTED, DRAW:STATE (public view), DRAW:SECRET (word / choices, only to the drawer
 *   and to players who already guessed), DRAW:FEED (guess chat), DRAW:GUESS_RESULT (to guesser)
 */

const GAME_TYPE = 'draw_guess';
const MIN_PLAYERS = 3;
const timers = new GameTimers();

/** Strokes of the current drawing, per game (in memory; redrawn for players who refresh). */
const drawings = new Map<string, { round: number; strokes: StrokeSegment[]; points: number }>();

const isDrawState = (s: unknown): s is DrawGuessState =>
  !!s && typeof s === 'object' && (s as DrawGuessState).gameType === GAME_TYPE;

const drawSecFor = (game: { answering_timer_sec: number }) =>
  Math.min(120, Math.max(60, (game.answering_timer_sec || 30) * 2));

const wordOf = (state: DrawGuessState) => (state.wordIndex !== null ? DRAW_WORDS[state.wordIndex] : null);

/* ------------------------------------------------------------------ */
/* Views                                                               */
/* ------------------------------------------------------------------ */

const buildView = (gameId: string, state: DrawGuessState, hostUserId: string, players: HubPlayer[]) => {
  const word = wordOf(state);
  const view: Record<string, unknown> = {
    gameId,
    gameType: GAME_TYPE,
    hostUserId,
    phase: state.phase,
    round: state.round,
    totalRounds: state.totalRounds,
    drawerId: state.drawerId,
    secondsLeft: Math.max(0, Math.ceil((state.deadline - Date.now()) / 1000)),
    players,
    correctPlayerIds: Object.keys(state.correct),
    maxGuessLength: DRAW_MAX_GUESS_LENGTH,
    mask: word && state.phase === 'DRAWING' ? wordMask(word.word) : null,
  };
  if ((state.phase === 'RESULTS' || state.phase === 'FINISHED') && state.lastResult) {
    view.result = state.lastResult;
  }
  return view;
};

/** Secret for one player: choices/word for the drawer, the word for players who guessed it. */
const secretFor = (state: DrawGuessState, playerId: string | null) => {
  if (!playerId) return null;
  if (playerId === state.drawerId && state.phase === 'PICKING') {
    return { round: state.round, choices: state.wordChoices.map((i) => DRAW_WORDS[i].word) };
  }
  const word = wordOf(state);
  if (word && state.phase === 'DRAWING' && (playerId === state.drawerId || state.correct[playerId])) {
    return { round: state.round, word: word.word };
  }
  return null;
};

/** Sends DRAW:SECRET to every socket of the given user in the room. */
const emitSecretToUser = async (io: Server, gameId: string, userId: string, secret: unknown) => {
  if (!secret) return;
  const sockets = await io.in(roomChannel(gameId)).fetchSockets();
  for (const s of sockets) {
    if (s.data?.userId === userId) s.emit('DRAW:SECRET', secret);
  }
};

const broadcastState = async (io: Server, gameId: string) => {
  const res = await pool.query('SELECT state, host_user_id FROM games WHERE id = $1;', [gameId]);
  const state = res.rows[0]?.state;
  if (!isDrawState(state)) return;
  const players = await getActivePlayers(gameId);
  io.to(roomChannel(gameId)).emit('DRAW:STATE', buildView(gameId, state, res.rows[0].host_user_id, players));
  const drawer = players.find((p) => p.id === state.drawerId);
  if (drawer) await emitSecretToUser(io, gameId, drawer.userId, secretFor(state, drawer.id));
};

/* ------------------------------------------------------------------ */
/* Timers & bots                                                       */
/* ------------------------------------------------------------------ */

const schedulePhaseTimer = (io: Server, gameId: string, state: DrawGuessState) => {
  if (state.phase === 'FINISHED') return;
  const { round, phase } = state;
  timers.schedulePhase(gameId, state.deadline, () => advance(io, gameId, round, phase));
};

const BOT_WRONG_GUESSES = ['بيت', 'شجرة', 'عربية', 'قطة', 'سمكة', 'شمس', 'كورة', 'وردة', 'مش فاهم حاجة', 'ده إيه ده؟'];

/** Bots throw a couple of wrong guesses and sometimes get it right. */
const scheduleBots = async (io: Server, gameId: string, state: DrawGuessState) => {
  timers.clearBots(gameId);
  if (state.phase !== 'DRAWING') return;
  const word = wordOf(state);
  if (!word) return;
  const bots = (await getActivePlayers(gameId)).filter((p) => p.isBot && p.id !== state.drawerId);
  const total = state.drawSec * 1000;
  for (const bot of bots) {
    const wrong = BOT_WRONG_GUESSES.filter((g) => checkGuess(g, word) === 'WRONG');
    timers.addBotTimer(gameId, total * (0.15 + Math.random() * 0.2), () =>
      submitGuess(io, gameId, bot, wrong[Math.floor(Math.random() * wrong.length)] ?? '؟', state.round)
    );
    if (Math.random() < 0.7) {
      timers.addBotTimer(gameId, total * (0.4 + Math.random() * 0.45), () =>
        submitGuess(io, gameId, bot, word.word, state.round)
      );
    }
  }
};

/* ------------------------------------------------------------------ */
/* Core transitions                                                    */
/* ------------------------------------------------------------------ */

/** Builds the next PICKING turn, or null when nobody can draw. */
const nextTurn = (
  previous: DrawGuessState | null,
  order: string[],
  round: number,
  totalRounds: number,
  drawSec: number,
  activeIds: Set<string>
) => {
  const drawerId = drawerForRound(order, round, activeIds);
  if (!drawerId) return null;
  return createPickingRound(previous, order, drawerId, round, totalRounds, drawSec, DRAW_WORDS.length);
};

const advance = async (io: Server, gameId: string, round: number, phase: string, choice = 0) => {
  const players = await getActivePlayers(gameId);
  const activeIds = new Set(players.map((p) => p.id));

  const next = await withGameLock<DrawGuessState, DrawGuessState | null>(gameId, async (client, game) => {
    const state = game.state;
    if (game.status !== 'IN_PROGRESS' || !isDrawState(state)) return null;
    if (state.round !== round || state.phase !== phase) return null;

    let updated: DrawGuessState | null = null;
    if (state.phase === 'PICKING') {
      updated = startDrawing(state, choice);
    } else if (state.phase === 'DRAWING') {
      updated = revealRound(state, DRAW_WORDS);
      for (const [playerId, guess] of Object.entries(updated.lastResult?.correct ?? {})) {
        await addPlayerScore(client, playerId, guess.points);
      }
      if (updated.lastResult?.drawerPoints) {
        await addPlayerScore(client, state.drawerId, updated.lastResult.drawerPoints);
      }
    } else if (state.phase === 'RESULTS') {
      const turn =
        state.round < state.totalRounds
          ? nextTurn(state, state.order, state.round + 1, state.totalRounds, state.drawSec, activeIds)
          : null;
      if (turn) {
        updated = turn;
      } else {
        updated = { ...state, phase: 'FINISHED', deadline: Date.now() };
        await finishGame(client, gameId);
      }
    }
    if (updated) await saveGameState(client, gameId, updated);
    return updated;
  });

  if (!next) return;
  if (next.phase === 'PICKING') {
    // New turn: fresh canvas for everyone
    drawings.set(gameId, { round: next.round, strokes: [], points: 0 });
    io.to(roomChannel(gameId)).emit('DRAW:CLEAR', { round: next.round });
  }
  if (next.phase === 'FINISHED') {
    timers.clear(gameId);
    drawings.delete(gameId);
  } else {
    schedulePhaseTimer(io, gameId, next);
  }
  await scheduleBots(io, gameId, next);
  await broadcastState(io, gameId);
};

const submitGuess = async (io: Server, gameId: string, player: HubPlayer, rawText: string, expectedRound?: number) => {
  const text = String(rawText ?? '').trim().slice(0, DRAW_MAX_GUESS_LENGTH);
  if (!text) throw new Error('GUESS_EMPTY');
  const players = await getActivePlayers(gameId);

  const outcome = await withGameLock<
    DrawGuessState,
    { verdict: 'CORRECT' | 'CLOSE' | 'WRONG'; round: number; allGuessed: boolean; word: string }
  >(gameId, async (client, game) => {
    const state = game.state;
    if (game.status !== 'IN_PROGRESS' || !isDrawState(state) || state.phase !== 'DRAWING') throw new Error('NOT_DRAWING');
    if (expectedRound !== undefined && state.round !== expectedRound) throw new Error('NOT_DRAWING');
    if (player.id === state.drawerId) throw new Error('DRAWER_CANNOT_GUESS');
    if (state.correct[player.id]) throw new Error('ALREADY_GUESSED');
    const word = wordOf(state)!;
    const verdict = checkGuess(text, word);
    if (verdict !== 'CORRECT') return { verdict, round: state.round, allGuessed: false, word: '' };
    const updated = recordCorrectGuess(state, player.id);
    await saveGameState(client, gameId, updated);
    return {
      verdict,
      round: updated.round,
      allGuessed: everyoneGuessed(updated, players.map((p) => p.id)),
      word: word.word,
    };
  });

  // Correct guesses are hidden from the feed so they don't spoil the word
  io.to(roomChannel(gameId)).emit('DRAW:FEED', {
    playerId: player.id,
    nickname: player.nickname,
    text: outcome.verdict === 'CORRECT' ? null : text,
    correct: outcome.verdict === 'CORRECT',
  });

  if (outcome.verdict === 'CORRECT') {
    await emitSecretToUser(io, gameId, player.userId, { round: outcome.round, word: outcome.word });
    if (outcome.allGuessed) await advance(io, gameId, outcome.round, 'DRAWING');
    else await broadcastState(io, gameId);
  }
  return outcome.verdict;
};

const start = async ({ io, gameId, hostUserId }: GameStartContext) => {
  const players = await getActivePlayers(gameId);
  const humans = players.filter((p) => !p.isBot);

  const state = await withGameLock<DrawGuessState, DrawGuessState>(gameId, async (client, game) => {
    await assertCanStartAndReset(client, game, hostUserId, players.length, MIN_PLAYERS);
    if (humans.length === 0) throw new Error(`INSUFFICIENT_PLAYERS:${MIN_PLAYERS}`);
    const order = humans.map((p) => p.id);
    const first = nextTurn(null, order, 1, game.total_rounds || 5, drawSecFor(game), new Set(order))!;
    await saveGameState(client, gameId, first);
    return first;
  });

  timers.clear(gameId);
  drawings.set(gameId, { round: 1, strokes: [], points: 0 });
  emitGameStarted(io, gameId, GAME_TYPE);
  io.to(roomChannel(gameId)).emit('DRAW:CLEAR', { round: 1 });
  schedulePhaseTimer(io, gameId, state);
  await broadcastState(io, gameId);
  console.log(`🎮 [draw_guess] Game [${gameId}] started with ${players.length} players.`);
};

/* ------------------------------------------------------------------ */
/* Socket handlers                                                     */
/* ------------------------------------------------------------------ */

const ERROR_MESSAGES: Record<string, string> = {
  ...COMMON_ERROR_MESSAGES,
  NOT_DRAWING: 'الرسم خلص للجولة دي',
  NOT_PICKING: 'وقت اختيار الكلمة خلص',
  NOT_DRAWER: 'مش دورك ترسم',
  DRAWER_CANNOT_GUESS: 'إنت اللي بترسم',
  ALREADY_GUESSED: 'إنت عرفتها خلاص',
  GUESS_EMPTY: 'اكتب تخمينك الأول',
};

const loadState = async (gameId: string) => {
  const res = await pool.query('SELECT state, host_user_id FROM games WHERE id = $1;', [gameId]);
  const state = res.rows[0]?.state;
  return isDrawState(state) ? { state, hostUserId: res.rows[0].host_user_id as string } : null;
};

const registerSocketHandlers = (io: Server, socket: AuthenticatedSocket) => {
  const user = socket.user;
  if (!user) return;
  socket.data.userId = user.userId;
  const fail = makeSocketErrorReply(socket, ERROR_MESSAGES, GAME_TYPE);

  /** The caller must be the drawer of the current round and the phase must match. */
  const asDrawer = async (gameId: string, phase: 'PICKING' | 'DRAWING') => {
    const loaded = await loadState(gameId);
    if (!loaded) throw new Error('GAME_NOT_FOUND');
    const playerId = await getPlayerIdForUser(gameId, user.userId);
    if (!playerId || playerId !== loaded.state.drawerId) throw new Error('NOT_DRAWER');
    if (loaded.state.phase !== phase) throw new Error(phase === 'PICKING' ? 'NOT_PICKING' : 'NOT_DRAWING');
    return loaded.state;
  };

  socket.on('DRAW:GET_STATE', async (payload: { gameId: string }) => {
    try {
      if (!payload?.gameId) return;
      const loaded = await loadState(payload.gameId);
      if (!loaded) return;
      const { state, hostUserId } = loaded;
      const players = await getActivePlayers(payload.gameId);
      const myPlayerId = await getPlayerIdForUser(payload.gameId, user.userId);
      const drawing = drawings.get(payload.gameId);
      socket.emit('DRAW:STATE', {
        ...buildView(payload.gameId, state, hostUserId, players),
        myPlayerId,
        strokes: drawing && drawing.round === state.round ? drawing.strokes : [],
      });
      const secret = secretFor(state, myPlayerId);
      if (secret) socket.emit('DRAW:SECRET', secret);
      if (!timers.has(payload.gameId)) schedulePhaseTimer(io, payload.gameId, state);
    } catch (err) {
      fail(err);
    }
  });

  socket.on('DRAW:PICK_WORD', async (payload: { gameId: string; choice: number }) => {
    try {
      if (!payload?.gameId) return;
      const state = await asDrawer(payload.gameId, 'PICKING');
      const choice = Number.isInteger(payload.choice) ? payload.choice : 0;
      await advance(io, payload.gameId, state.round, 'PICKING', choice);
    } catch (err) {
      fail(err);
    }
  });

  socket.on('DRAW:STROKE', async (payload: { gameId: string; segment: unknown }) => {
    try {
      if (!payload?.gameId) return;
      const segment = sanitizeSegment(payload.segment);
      if (!segment) return;
      const state = await asDrawer(payload.gameId, 'DRAWING');
      const drawing = drawings.get(payload.gameId);
      if (!drawing || drawing.round !== state.round) {
        drawings.set(payload.gameId, { round: state.round, strokes: [segment], points: segment.points.length });
      } else {
        if (drawing.points + segment.points.length > DRAW_MAX_POINTS_PER_ROUND) return;
        drawing.strokes.push(segment);
        drawing.points += segment.points.length;
      }
      socket.to(roomChannel(payload.gameId)).emit('DRAW:STROKE', { round: state.round, segment });
    } catch (err) {
      fail(err);
    }
  });

  socket.on('DRAW:CLEAR', async (payload: { gameId: string }) => {
    try {
      if (!payload?.gameId) return;
      const state = await asDrawer(payload.gameId, 'DRAWING');
      drawings.set(payload.gameId, { round: state.round, strokes: [], points: 0 });
      socket.to(roomChannel(payload.gameId)).emit('DRAW:CLEAR', { round: state.round });
    } catch (err) {
      fail(err);
    }
  });

  socket.on('DRAW:GUESS', async (payload: { gameId: string; text: string }) => {
    try {
      if (!payload?.gameId || typeof payload.text !== 'string') return;
      const players = await getActivePlayers(payload.gameId);
      const me = players.find((p) => p.userId === user.userId);
      if (!me) throw new Error('NOT_A_PLAYER');
      const verdict = await submitGuess(io, payload.gameId, me, payload.text);
      socket.emit('DRAW:GUESS_RESULT', { verdict });
    } catch (err) {
      fail(err);
    }
  });

  socket.on('DRAW:NEXT', async (payload: { gameId: string }) => {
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

export const drawGuessGame: GameDefinition = {
  id: GAME_TYPE,
  nameAr: 'ارسم وخمّن',
  nameEn: 'Draw & Guess',
  descriptionAr: 'واحد يرسم كلمة والباقي يخمّنوا بأسرع وقت',
  minPlayers: MIN_PLAYERS,
  maxPlayers: 10,
  available: true,
  start,
  registerSocketHandlers,
};
