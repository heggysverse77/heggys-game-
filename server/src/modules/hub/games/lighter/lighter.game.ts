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
import { LIGHTER_PROMPTS } from './prompts.js';
import {
  type LighterState,
  totalTurnsFor,
  createGame,
  canPass,
  randomReceiver,
  passLighter,
  nextTurn,
  computeWrap,
} from './lighter.logic.js';

/**
 * "ادي الولاعة" (Give the Lighter)
 * The lighter starts with the host; the holder gets a prompt ("ادي الولاعة لشخص ...") and gives it
 * to a friend, who becomes the next holder. Ends with a Wrap of every pass.
 *
 * Socket events (client -> server):
 *   LIGHTER:GET_STATE { gameId }
 *   LIGHTER:PASS      { gameId, toPlayerId }   (holder only)
 *   LIGHTER:SKIP      { gameId }               (host: pass at random for an AFK holder)
 * Server -> client:
 *   GAME:STARTED, LIGHTER:STATE (public view; history/wrap included)
 */

const GAME_TYPE = 'lighter';
const MIN_PLAYERS = 3;
const timers = new GameTimers();

const isLighterState = (s: unknown): s is LighterState =>
  !!s && typeof s === 'object' && (s as LighterState).gameType === GAME_TYPE;

/* ------------------------------------------------------------------ */
/* State broadcast                                                     */
/* ------------------------------------------------------------------ */

const buildView = async (gameId: string, state: LighterState, hostUserId: string) => {
  const players = await getActivePlayers(gameId);
  const history = state.history.map((p) => ({ ...p, prompt: LIGHTER_PROMPTS[p.promptIndex] ?? '' }));
  const view: Record<string, unknown> = {
    gameId,
    gameType: GAME_TYPE,
    hostUserId,
    phase: state.phase,
    turn: state.turn,
    totalTurns: state.totalTurns,
    holderId: state.holderId,
    prompt: LIGHTER_PROMPTS[state.promptIndex] ?? '',
    secondsLeft: Math.max(0, Math.ceil((state.deadline - Date.now()) / 1000)),
    players,
    lastPass: history[history.length - 1] ?? null,
    history,
  };
  if (state.phase === 'FINISHED') {
    // Include players who left during the game so the wrap still makes sense
    const ids = [...new Set([...players.map((p) => p.id), ...state.history.flatMap((h) => [h.fromId, h.toId])])];
    view.wrap = computeWrap(state.history, ids);
  }
  return view;
};

const broadcastState = async (io: Server, gameId: string) => {
  const res = await pool.query('SELECT state, host_user_id FROM games WHERE id = $1;', [gameId]);
  const state = res.rows[0]?.state;
  if (!isLighterState(state)) return;
  io.to(roomChannel(gameId)).emit('LIGHTER:STATE', await buildView(gameId, state, res.rows[0].host_user_id));
};

/* ------------------------------------------------------------------ */
/* Timers & bots                                                       */
/* ------------------------------------------------------------------ */

const schedule = async (io: Server, gameId: string, state: LighterState) => {
  timers.clearBots(gameId);
  if (state.phase === 'FINISHED') {
    timers.clear(gameId);
    return;
  }
  const { turn, phase } = state;
  timers.schedulePhase(gameId, state.deadline, () =>
    phase === 'HOLDING' ? pass(io, gameId, null, null, turn) : advanceAfterPass(io, gameId, turn)
  );
  if (phase === 'HOLDING') {
    const holder = (await getActivePlayers(gameId)).find((p) => p.id === state.holderId);
    if (holder?.isBot) {
      timers.addBotTimer(gameId, 2500 + Math.random() * 2500, () => pass(io, gameId, holder.id, null, turn));
    }
  }
};

/* ------------------------------------------------------------------ */
/* Core transitions                                                    */
/* ------------------------------------------------------------------ */

/**
 * Gives the lighter away.
 * fromId = null means the timer / host forced it (random receiver);
 * toId = null means "pick a random receiver" (timeout, host skip, bots).
 */
const pass = async (io: Server, gameId: string, fromId: string | null, toId: string | null, expectedTurn?: number) => {
  const activeIds = (await getActivePlayers(gameId)).map((p) => p.id);

  const next = await withGameLock<LighterState, LighterState | null>(gameId, async (client, game) => {
    const state = game.state;
    if (game.status !== 'IN_PROGRESS' || !isLighterState(state) || state.phase !== 'HOLDING') {
      if (fromId && toId) throw new Error('NOT_YOUR_TURN');
      return null;
    }
    if (expectedTurn !== undefined && state.turn !== expectedTurn) return null;
    if (fromId && fromId !== state.holderId) throw new Error('NOT_YOUR_TURN');

    const random = !toId;
    const receiver = toId ?? randomReceiver(state, activeIds);
    if (!receiver) return null;
    if (!canPass(state, state.holderId, receiver, activeIds)) throw new Error('INVALID_TARGET');

    const updated = passLighter(state, receiver, random && !fromId);
    await addPlayerScore(client, receiver, 1); // score = times received
    await saveGameState(client, gameId, { ...updated, round: updated.turn });
    return updated;
  });

  if (!next) return;
  await schedule(io, gameId, next);
  await broadcastState(io, gameId);
};

/** PASSED -> next holder's turn, or FINISHED. */
const advanceAfterPass = async (io: Server, gameId: string, turn: number) => {
  const next = await withGameLock<LighterState, LighterState | null>(gameId, async (client, game) => {
    const state = game.state;
    if (game.status !== 'IN_PROGRESS' || !isLighterState(state)) return null;
    if (state.phase !== 'PASSED' || state.turn !== turn) return null;
    const updated = nextTurn(state, LIGHTER_PROMPTS.length);
    await saveGameState(client, gameId, { ...updated, round: updated.turn });
    if (updated.phase === 'FINISHED') await finishGame(client, gameId);
    return updated;
  });
  if (!next) return;
  await schedule(io, gameId, next);
  await broadcastState(io, gameId);
};

const start = async ({ io, gameId, hostUserId }: GameStartContext) => {
  const players = await getActivePlayers(gameId);
  const host = players.find((p) => p.userId === hostUserId);

  const state = await withGameLock<LighterState, LighterState>(gameId, async (client, game) => {
    await assertCanStartAndReset(client, game, hostUserId, players.length, MIN_PLAYERS);
    if (!host) throw new Error('NOT_A_PLAYER');
    const first = createGame(
      host.id,
      totalTurnsFor(game.total_rounds || 5, players.length),
      Math.max(15, game.answering_timer_sec || 30),
      LIGHTER_PROMPTS.length
    );
    await saveGameState(client, gameId, { ...first, round: first.turn });
    return first;
  });

  timers.clear(gameId);
  emitGameStarted(io, gameId, GAME_TYPE);
  await schedule(io, gameId, state);
  await broadcastState(io, gameId);
  console.log(`🎮 [lighter] Game [${gameId}] started with ${players.length} players, ${state.totalTurns} passes.`);
};

/* ------------------------------------------------------------------ */
/* Socket handlers                                                     */
/* ------------------------------------------------------------------ */

const ERROR_MESSAGES: Record<string, string> = {
  ...COMMON_ERROR_MESSAGES,
  NOT_YOUR_TURN: 'الولاعة مش معاك دلوقتي',
  INVALID_TARGET: 'مينفعش تدي الولاعة للشخص ده',
};

const registerSocketHandlers = (io: Server, socket: AuthenticatedSocket) => {
  const user = socket.user;
  if (!user) return;
  const fail = makeSocketErrorReply(socket, ERROR_MESSAGES, GAME_TYPE);

  socket.on('LIGHTER:GET_STATE', async (payload: { gameId: string }) => {
    try {
      if (!payload?.gameId) return;
      const res = await pool.query('SELECT state, host_user_id FROM games WHERE id = $1;', [payload.gameId]);
      const state = res.rows[0]?.state;
      if (!isLighterState(state)) return;
      socket.emit('LIGHTER:STATE', await buildView(payload.gameId, state, res.rows[0].host_user_id));
      // Server restarted mid-game? Make sure the timer is running again.
      if (!timers.has(payload.gameId) && state.phase !== 'FINISHED') await schedule(io, payload.gameId, state);
    } catch (err) {
      fail(err);
    }
  });

  socket.on('LIGHTER:PASS', async (payload: { gameId: string; toPlayerId: string }) => {
    try {
      if (!payload?.gameId || !payload?.toPlayerId) return;
      const playerId = await getPlayerIdForUser(payload.gameId, user.userId);
      if (!playerId) throw new Error('NOT_A_PLAYER');
      await pass(io, payload.gameId, playerId, payload.toPlayerId);
    } catch (err) {
      fail(err);
    }
  });

  socket.on('LIGHTER:SKIP', async (payload: { gameId: string }) => {
    try {
      if (!payload?.gameId) return;
      const res = await pool.query('SELECT state, host_user_id FROM games WHERE id = $1;', [payload.gameId]);
      if (res.rows[0]?.host_user_id !== user.userId) throw new Error('NOT_HOST');
      const state = res.rows[0]?.state;
      if (!isLighterState(state)) return;
      if (state.phase === 'HOLDING') await pass(io, payload.gameId, null, null, state.turn);
      else if (state.phase === 'PASSED') await advanceAfterPass(io, payload.gameId, state.turn);
    } catch (err) {
      fail(err);
    }
  });
};

export const lighterGame: GameDefinition = {
  id: GAME_TYPE,
  nameAr: 'ادي الولاعة',
  nameEn: 'Pass the Lighter',
  descriptionAr: 'الولاعة بتبدأ مع الهوست، وكل سؤال تديها لشخص من القعدة... وفي الآخر Wrap بكل اللي حصل',
  minPlayers: MIN_PLAYERS,
  maxPlayers: 10,
  available: true,
  start,
  registerSocketHandlers,
};
