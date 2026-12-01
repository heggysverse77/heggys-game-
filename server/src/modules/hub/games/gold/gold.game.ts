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
import {
  type GoldState,
  type GoldSignal,
  GOLD_START,
  GOLD_MIN_PLAYERS,
  totalMinesFor,
  createGoldGame,
  canSignal,
  giveSignal,
  startBidding,
  canBid,
  placeBid,
  allActed,
  reveal,
  nextMine,
  estimateFromHint,
} from './gold.logic.js';

/**
 * "حمى الدهب" (Gold Rush): private hints (one is fake), public signals, sealed-bid auction.
 *
 * Socket events (client -> server):
 *   GOLD:GET_STATE { gameId }
 *   GOLD:SIGNAL    { gameId, signal }   (SCOUT: 'rich' | 'poor' | 'unsure')
 *   GOLD:BID       { gameId, amount }   (BID: 0..your gold)
 *   GOLD:NEXT      { gameId }           (host: end the current phase)
 * Server -> client: GAME:STARTED, GOLD:STATE (public), GOLD:PRIVATE (your hint + bid)
 */

const GAME_TYPE = 'gold';
const SCOUT_SEC = 20;
const BID_SEC = 20;
const REVEAL_SEC = 10;
const timers = new GameTimers();

const isGoldState = (s: unknown): s is GoldState => !!s && typeof s === 'object' && (s as GoldState).gameType === GAME_TYPE;

const buildView = (gameId: string, s: GoldState, hostUserId: string, players: HubPlayer[]) => ({
  gameId,
  gameType: GAME_TYPE,
  hostUserId,
  phase: s.phase,
  round: s.round,
  totalRounds: s.totalRounds,
  gold: s.gold,
  signals: s.signals,
  biddedPlayerIds: Object.keys(s.bids),
  secondsLeft: Math.max(0, Math.ceil((s.deadline - Date.now()) / 1000)),
  players,
  history: s.history,
});

const privateFor = (s: GoldState, id: string) => ({
  round: s.round,
  hint: s.hints[id] ?? null,
  myBid: s.bids[id]?.amount ?? null,
  mySignal: s.signals[id] ?? null,
});

const loadState = async (gameId: string) => {
  const res = await pool.query('SELECT state, host_user_id FROM games WHERE id = $1;', [gameId]);
  const state = res.rows[0]?.state;
  return isGoldState(state) ? { state, hostUserId: res.rows[0].host_user_id as string } : null;
};

const broadcastState = async (io: Server, gameId: string) => {
  const loaded = await loadState(gameId);
  if (!loaded) return;
  const { state, hostUserId } = loaded;
  const players = await getActivePlayers(gameId);
  io.to(roomChannel(gameId)).emit('GOLD:STATE', buildView(gameId, state, hostUserId, players));
  const byUser = new Map(players.map((p) => [p.userId, p.id]));
  for (const sock of await io.in(roomChannel(gameId)).fetchSockets()) {
    const playerId = byUser.get(sock.data?.userId);
    if (playerId && state.playerIds.includes(playerId)) sock.emit('GOLD:PRIVATE', { gameId, ...privateFor(state, playerId) });
  }
};

/* ------------------------------------------------------------------ */
/* Timers & bots                                                       */
/* ------------------------------------------------------------------ */

const schedule = async (io: Server, gameId: string, s: GoldState) => {
  timers.clearBots(gameId);
  if (s.phase === 'FINISHED') {
    timers.clear(gameId);
    return;
  }
  const { round, phase } = s;
  timers.schedulePhase(gameId, s.deadline, () => advance(io, gameId, round, phase));

  const bots = (await getActivePlayers(gameId)).filter((p) => p.isBot && s.playerIds.includes(p.id));
  for (const b of bots) {
    const estimate = estimateFromHint(s.hints[b.id]);
    const delay = 2000 + Math.random() * 6000;
    if (phase === 'SCOUT') {
      timers.addBotTimer(gameId, delay, () => {
        let signal: GoldSignal = estimate >= 60 ? 'rich' : estimate <= 40 ? 'poor' : 'unsure';
        if (Math.random() < 0.25) signal = signal === 'rich' ? 'poor' : 'rich'; // bluff
        return act(io, gameId, b.id, 'SIGNAL', signal, round);
      });
    } else if (phase === 'BID') {
      timers.addBotTimer(gameId, delay, () => {
        const gold = s.gold[b.id] ?? 0;
        const wanted = Math.random() < 0.25 ? 0 : Math.round((estimate * 0.7 + (Math.random() * 20 - 10)) / 5) * 5;
        return act(io, gameId, b.id, 'BID', Math.max(0, Math.min(gold, wanted)), round);
      });
    }
  }
};

/* ------------------------------------------------------------------ */
/* Core transitions                                                    */
/* ------------------------------------------------------------------ */

const advance = async (io: Server, gameId: string, round: number, phase: string) => {
  const next = await withGameLock<GoldState, GoldState | null>(gameId, async (client, game) => {
    const s = game.state;
    if (game.status !== 'IN_PROGRESS' || !isGoldState(s)) return null;
    if (s.round !== round || s.phase !== phase) return null;
    let u: GoldState | null = null;
    if (s.phase === 'SCOUT') u = startBidding(s, BID_SEC);
    else if (s.phase === 'BID') {
      u = reveal(s, REVEAL_SEC);
      for (const [id, delta] of Object.entries(u.history[u.history.length - 1].deltas)) {
        if (delta) await addPlayerScore(client, id, delta);
      }
    } else if (s.phase === 'REVEAL') {
      u = nextMine(s, SCOUT_SEC);
      if (u.phase === 'FINISHED') await finishGame(client, gameId);
    }
    if (u) await saveGameState(client, gameId, u);
    return u;
  });
  if (!next) return;
  await schedule(io, gameId, next);
  await broadcastState(io, gameId);
};

const act = async (io: Server, gameId: string, playerId: string, kind: 'SIGNAL' | 'BID', payload: string | number, expectedRound?: number) => {
  const outcome = await withGameLock<GoldState, { round: number; phase: string; all: boolean }>(gameId, async (client, game) => {
    const s = game.state;
    if (game.status !== 'IN_PROGRESS' || !isGoldState(s)) throw new Error('WRONG_PHASE');
    if (expectedRound !== undefined && s.round !== expectedRound) throw new Error('WRONG_PHASE');
    let u: GoldState;
    let done: Record<string, unknown>;
    if (kind === 'SIGNAL') {
      if (s.phase !== 'SCOUT') throw new Error('WRONG_PHASE');
      if (!canSignal(s, playerId, String(payload))) throw new Error('INVALID_SIGNAL');
      u = giveSignal(s, playerId, payload as GoldSignal);
      done = u.signals;
    } else {
      if (s.phase !== 'BID') throw new Error('WRONG_PHASE');
      if (!canBid(s, playerId, Number(payload))) throw new Error('INVALID_BID');
      u = placeBid(s, playerId, Number(payload));
      done = u.bids;
    }
    await saveGameState(client, gameId, u);
    return { round: u.round, phase: u.phase, all: allActed(done, u.playerIds) };
  });
  if (outcome.all) await advance(io, gameId, outcome.round, outcome.phase);
  else await broadcastState(io, gameId);
};

const start = async ({ io, gameId, hostUserId }: GameStartContext) => {
  const players = await getActivePlayers(gameId);
  const state = await withGameLock<GoldState, GoldState>(gameId, async (client, game) => {
    await assertCanStartAndReset(client, game, hostUserId, players.length, GOLD_MIN_PLAYERS);
    for (const p of players) await addPlayerScore(client, p.id, GOLD_START); // score = gold
    const first = createGoldGame(
      players.map((p) => p.id),
      totalMinesFor(game.total_rounds || 5),
      SCOUT_SEC
    );
    await saveGameState(client, gameId, first);
    return first;
  });
  timers.clear(gameId);
  emitGameStarted(io, gameId, GAME_TYPE);
  await schedule(io, gameId, state);
  await broadcastState(io, gameId);
  console.log(`🎮 [gold] Game [${gameId}] started with ${players.length} players, ${state.totalRounds} mines.`);
};

/* ------------------------------------------------------------------ */
/* Socket handlers                                                     */
/* ------------------------------------------------------------------ */

const ERROR_MESSAGES: Record<string, string> = {
  ...COMMON_ERROR_MESSAGES,
  WRONG_PHASE: 'الوقت ده خلص',
  INVALID_SIGNAL: 'اختار إشارة من الموجودين',
  INVALID_BID: 'المزايدة لازم تكون من 0 لحد الدهب اللي معاك',
};

const registerSocketHandlers = (io: Server, socket: AuthenticatedSocket) => {
  const user = socket.user;
  if (!user) return;
  socket.data.userId = user.userId;
  const fail = makeSocketErrorReply(socket, ERROR_MESSAGES, GAME_TYPE);

  const withPlayer = async (gameId: string) => {
    const playerId = await getPlayerIdForUser(gameId, user.userId);
    if (!playerId) throw new Error('NOT_A_PLAYER');
    return playerId;
  };

  socket.on('GOLD:GET_STATE', async (payload: { gameId: string }) => {
    try {
      if (!payload?.gameId) return;
      const loaded = await loadState(payload.gameId);
      if (!loaded) return;
      const players = await getActivePlayers(payload.gameId);
      socket.emit('GOLD:STATE', buildView(payload.gameId, loaded.state, loaded.hostUserId, players));
      const playerId = await getPlayerIdForUser(payload.gameId, user.userId);
      if (playerId && loaded.state.playerIds.includes(playerId)) socket.emit('GOLD:PRIVATE', { gameId: payload.gameId, ...privateFor(loaded.state, playerId) });
      if (!timers.has(payload.gameId) && loaded.state.phase !== 'FINISHED') await schedule(io, payload.gameId, loaded.state);
    } catch (err) {
      fail(err);
    }
  });

  socket.on('GOLD:SIGNAL', async (payload: { gameId: string; signal: string }) => {
    try {
      if (!payload?.gameId) return;
      await act(io, payload.gameId, await withPlayer(payload.gameId), 'SIGNAL', String(payload.signal));
    } catch (err) {
      fail(err);
    }
  });

  socket.on('GOLD:BID', async (payload: { gameId: string; amount: number }) => {
    try {
      if (!payload?.gameId) return;
      await act(io, payload.gameId, await withPlayer(payload.gameId), 'BID', Number(payload.amount));
    } catch (err) {
      fail(err);
    }
  });

  socket.on('GOLD:NEXT', async (payload: { gameId: string }) => {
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

export const goldGame: GameDefinition = {
  id: GAME_TYPE,
  nameAr: 'حمى الدهب',
  nameEn: 'Gold Rush',
  descriptionAr: 'كل واحد معاه تلميحة عن قيمة المنجم، وواحدة منهم مضروبة. زايدوا في السر واللي يكسب يا يكسب دهب يا يتخرب',
  minPlayers: GOLD_MIN_PLAYERS,
  maxPlayers: 10,
  available: true,
  start,
  registerSocketHandlers,
};
