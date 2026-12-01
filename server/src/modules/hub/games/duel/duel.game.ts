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
  type DuelState,
  type DuelMove,
  DUEL_MIN_PLAYERS,
  DUEL_MOVES,
  DUEL_BET_OPTIONS,
  DUEL_START_CHIPS,
  totalDuelsFor,
  createDuelGame,
  canPrepare,
  prepare,
  bothPrepared,
  startStandoff,
  canChangeMove,
  changeMove,
  lockIn,
  canBet,
  bet,
  skipBet,
  standoffSettled,
  showdown,
  nextDuel,
  isDuelist,
} from './duel.logic.js';

/**
 * "المواجهة" (High Noon): two players face off, everyone else bets chips.
 *
 * Socket events (client -> server):
 *   DUEL:GET_STATE { gameId }
 *   DUEL:PREPARE   { gameId, move, claim }   (duelist, PREP; claim may be null or a lie)
 *   DUEL:CHANGE    { gameId, move }          (duelist, STANDOFF, until locked)
 *   DUEL:LOCK      { gameId }                (duelist, STANDOFF)
 *   DUEL:BET       { gameId, on, amount }    (spectator, STANDOFF)
 *   DUEL:SKIP_BET  { gameId }                (spectator, STANDOFF)
 *   DUEL:NEXT      { gameId }                (host: end the current phase)
 * Server -> client: GAME:STARTED, DUEL:STATE (public), DUEL:PRIVATE (your secret move)
 */

const GAME_TYPE = 'duel';
const PREP_SEC = 15;
const STANDOFF_SEC = 15;
const SHOWDOWN_SEC = 9;
const timers = new GameTimers();

const isDuelState = (s: unknown): s is DuelState => !!s && typeof s === 'object' && (s as DuelState).gameType === GAME_TYPE;

const buildView = (gameId: string, s: DuelState, hostUserId: string, players: HubPlayer[]) => {
  const claimsPublic = s.phase !== 'PREP';
  return {
    gameId,
    gameType: GAME_TYPE,
    hostUserId,
    phase: s.phase,
    round: s.round,
    totalRounds: s.totalRounds,
    duelistIds: s.duelistIds,
    preparedIds: s.duelistIds.filter((id) => s.moves[id]),
    claims: claimsPublic ? s.claims : {},
    readyIds: Object.keys(s.ready),
    bets: claimsPublic ? s.bets : {},
    chips: s.chips,
    betOptions: DUEL_BET_OPTIONS,
    secondsLeft: Math.max(0, Math.ceil((s.deadline - Date.now()) / 1000)),
    players,
    history: s.history,
  };
};

const loadState = async (gameId: string) => {
  const res = await pool.query('SELECT state, host_user_id FROM games WHERE id = $1;', [gameId]);
  const state = res.rows[0]?.state;
  return isDuelState(state) ? { state, hostUserId: res.rows[0].host_user_id as string } : null;
};

const broadcastState = async (io: Server, gameId: string) => {
  const loaded = await loadState(gameId);
  if (!loaded) return;
  const { state, hostUserId } = loaded;
  const players = await getActivePlayers(gameId);
  io.to(roomChannel(gameId)).emit('DUEL:STATE', buildView(gameId, state, hostUserId, players));
  const byUser = new Map(players.map((p) => [p.userId, p.id]));
  for (const sock of await io.in(roomChannel(gameId)).fetchSockets()) {
    const playerId = byUser.get(sock.data?.userId);
    if (playerId && isDuelist(state, playerId)) {
      sock.emit('DUEL:PRIVATE', { gameId, round: state.round, myMove: state.moves[playerId] ?? null });
    }
  }
};

/* ------------------------------------------------------------------ */
/* Timers & bots                                                       */
/* ------------------------------------------------------------------ */

const randomMove = (): DuelMove => DUEL_MOVES[Math.floor(Math.random() * 3)];

const schedule = async (io: Server, gameId: string, s: DuelState) => {
  timers.clearBots(gameId);
  if (s.phase === 'FINISHED') {
    timers.clear(gameId);
    return;
  }
  const { round, phase } = s;
  timers.schedulePhase(gameId, s.deadline, () => advance(io, gameId, round, phase));

  const bots = (await getActivePlayers(gameId)).filter((p) => p.isBot && s.playerIds.includes(p.id));
  for (const b of bots) {
    const delay = 2000 + Math.random() * 5000;
    if (phase === 'PREP' && isDuelist(s, b.id)) {
      timers.addBotTimer(gameId, delay, () => {
        const move = randomMove();
        const r = Math.random();
        const claim = r < 0.15 ? null : r < 0.6 ? move : randomMove();
        return act(io, gameId, b.id, { kind: 'PREPARE', move, claim }, round);
      });
    } else if (phase === 'STANDOFF' && isDuelist(s, b.id)) {
      timers.addBotTimer(gameId, delay, async () => {
        if (Math.random() < 0.3) await act(io, gameId, b.id, { kind: 'CHANGE', move: randomMove() }, round).catch(() => {});
        await act(io, gameId, b.id, { kind: 'LOCK' }, round);
      });
    } else if (phase === 'STANDOFF') {
      timers.addBotTimer(gameId, delay, () => {
        const options = DUEL_BET_OPTIONS.filter((a) => a <= (s.chips[b.id] ?? 0));
        if (Math.random() < 0.3 || options.length === 0) return act(io, gameId, b.id, { kind: 'SKIP_BET' }, round);
        const on = s.duelistIds[Math.floor(Math.random() * 2)];
        return act(io, gameId, b.id, { kind: 'BET', on, amount: options[Math.floor(Math.random() * options.length)] }, round);
      });
    }
  }
};

/* ------------------------------------------------------------------ */
/* Core transitions                                                    */
/* ------------------------------------------------------------------ */

const advance = async (io: Server, gameId: string, round: number, phase: string) => {
  const activeIds = (await getActivePlayers(gameId)).map((p) => p.id);
  const next = await withGameLock<DuelState, DuelState | null>(gameId, async (client, game) => {
    const s = game.state;
    if (game.status !== 'IN_PROGRESS' || !isDuelState(s)) return null;
    if (s.round !== round || s.phase !== phase) return null;

    let updated: DuelState | null = null;
    if (s.phase === 'PREP') updated = startStandoff(s, STANDOFF_SEC);
    else if (s.phase === 'STANDOFF') {
      updated = showdown(s, SHOWDOWN_SEC);
      for (const [id, delta] of Object.entries(updated.history[updated.history.length - 1].deltas)) {
        if (delta) await addPlayerScore(client, id, delta);
      }
    } else if (s.phase === 'SHOWDOWN') {
      updated = nextDuel(s, PREP_SEC, activeIds);
      if (updated.phase === 'FINISHED') await finishGame(client, gameId);
    }
    if (updated) await saveGameState(client, gameId, updated);
    return updated;
  });
  if (!next) return;
  await schedule(io, gameId, next);
  await broadcastState(io, gameId);
};

type Action =
  | { kind: 'PREPARE'; move: string; claim: string | null }
  | { kind: 'CHANGE'; move: string }
  | { kind: 'LOCK' }
  | { kind: 'BET'; on: string; amount: number }
  | { kind: 'SKIP_BET' };

const act = async (io: Server, gameId: string, playerId: string, a: Action, expectedRound?: number) => {
  const outcome = await withGameLock<DuelState, { round: number; phase: string; done: boolean }>(gameId, async (client, game) => {
    const s = game.state;
    if (game.status !== 'IN_PROGRESS' || !isDuelState(s)) throw new Error('WRONG_PHASE');
    if (expectedRound !== undefined && s.round !== expectedRound) throw new Error('WRONG_PHASE');
    let u: DuelState;
    switch (a.kind) {
      case 'PREPARE':
        if (!canPrepare(s, playerId, a.move, a.claim)) throw new Error(s.phase !== 'PREP' ? 'WRONG_PHASE' : 'NOT_DUELIST');
        u = prepare(s, playerId, a.move as DuelMove, a.claim as DuelMove | null);
        break;
      case 'CHANGE':
        if (!canChangeMove(s, playerId, a.move)) throw new Error(s.phase !== 'STANDOFF' ? 'WRONG_PHASE' : 'LOCKED');
        u = changeMove(s, playerId, a.move as DuelMove);
        break;
      case 'LOCK':
        if (s.phase !== 'STANDOFF' || !isDuelist(s, playerId)) throw new Error('WRONG_PHASE');
        u = lockIn(s, playerId);
        break;
      case 'BET':
        if (!canBet(s, playerId, a.on, Number(a.amount))) throw new Error(s.phase !== 'STANDOFF' ? 'WRONG_PHASE' : 'INVALID_BET');
        u = bet(s, playerId, a.on, Number(a.amount));
        break;
      case 'SKIP_BET':
        if (s.phase !== 'STANDOFF' || isDuelist(s, playerId) || !s.playerIds.includes(playerId)) throw new Error('WRONG_PHASE');
        u = skipBet(s, playerId);
        break;
    }
    await saveGameState(client, gameId, u);
    const done = u.phase === 'PREP' ? bothPrepared(u) : u.phase === 'STANDOFF' ? standoffSettled(u) : false;
    return { round: u.round, phase: u.phase, done };
  });
  if (outcome.done) await advance(io, gameId, outcome.round, outcome.phase);
  else await broadcastState(io, gameId);
};

const start = async ({ io, gameId, hostUserId }: GameStartContext) => {
  const players = await getActivePlayers(gameId);
  const state = await withGameLock<DuelState, DuelState>(gameId, async (client, game) => {
    await assertCanStartAndReset(client, game, hostUserId, players.length, DUEL_MIN_PLAYERS);
    for (const p of players) await addPlayerScore(client, p.id, DUEL_START_CHIPS); // score = chips
    const first = createDuelGame(
      players.map((p) => p.id),
      totalDuelsFor(game.total_rounds || 5, players.length),
      PREP_SEC
    );
    await saveGameState(client, gameId, first);
    return first;
  });
  timers.clear(gameId);
  emitGameStarted(io, gameId, GAME_TYPE);
  await schedule(io, gameId, state);
  await broadcastState(io, gameId);
  console.log(`🎮 [duel] Game [${gameId}] started with ${players.length} players, ${state.totalRounds} duels.`);
};

/* ------------------------------------------------------------------ */
/* Socket handlers                                                     */
/* ------------------------------------------------------------------ */

const ERROR_MESSAGES: Record<string, string> = {
  ...COMMON_ERROR_MESSAGES,
  WRONG_PHASE: 'الوقت ده خلص',
  NOT_DUELIST: 'إنت مش في المواجهة دي',
  LOCKED: 'إنت ثبّت اختيارك خلاص',
  INVALID_BET: 'الرهان ده مش متاح',
};

const registerSocketHandlers = (io: Server, socket: AuthenticatedSocket) => {
  const user = socket.user;
  if (!user) return;
  socket.data.userId = user.userId;
  const fail = makeSocketErrorReply(socket, ERROR_MESSAGES, GAME_TYPE);

  const handle = (event: string, toAction: (p: any) => Action) =>
    socket.on(event, async (payload: any) => {
      try {
        if (!payload?.gameId) return;
        const playerId = await getPlayerIdForUser(payload.gameId, user.userId);
        if (!playerId) throw new Error('NOT_A_PLAYER');
        await act(io, payload.gameId, playerId, toAction(payload));
      } catch (err) {
        fail(err);
      }
    });

  handle('DUEL:PREPARE', (p) => ({ kind: 'PREPARE', move: String(p.move), claim: p.claim == null ? null : String(p.claim) }));
  handle('DUEL:CHANGE', (p) => ({ kind: 'CHANGE', move: String(p.move) }));
  handle('DUEL:LOCK', () => ({ kind: 'LOCK' }));
  handle('DUEL:BET', (p) => ({ kind: 'BET', on: String(p.on), amount: Number(p.amount) }));
  handle('DUEL:SKIP_BET', () => ({ kind: 'SKIP_BET' }));

  socket.on('DUEL:GET_STATE', async (payload: { gameId: string }) => {
    try {
      if (!payload?.gameId) return;
      const loaded = await loadState(payload.gameId);
      if (!loaded) return;
      const players = await getActivePlayers(payload.gameId);
      socket.emit('DUEL:STATE', buildView(payload.gameId, loaded.state, loaded.hostUserId, players));
      const playerId = await getPlayerIdForUser(payload.gameId, user.userId);
      if (playerId && isDuelist(loaded.state, playerId)) {
        socket.emit('DUEL:PRIVATE', { gameId: payload.gameId, round: loaded.state.round, myMove: loaded.state.moves[playerId] ?? null });
      }
      if (!timers.has(payload.gameId) && loaded.state.phase !== 'FINISHED') await schedule(io, payload.gameId, loaded.state);
    } catch (err) {
      fail(err);
    }
  });

  socket.on('DUEL:NEXT', async (payload: { gameId: string }) => {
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

export const duelGame: GameDefinition = {
  id: GAME_TYPE,
  nameAr: 'المواجهة',
  nameEn: 'High Noon',
  descriptionAr: 'اتنين في مواجهة وكل واحد يقول هيعمل إيه، ممكن يكون بيكدب. والباقي يراهنوا بالفيشات على مين هيكسب',
  minPlayers: DUEL_MIN_PLAYERS,
  maxPlayers: 10,
  available: true,
  start,
  registerSocketHandlers,
};
