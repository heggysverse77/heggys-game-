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
  type MapState,
  MAP_MIN_PLAYERS,
  MAP_GOLD_TARGET,
  totalMapsFor,
  createMapGame,
  clueProblem,
  canGiveClue,
  giveClue,
  passTurn,
  canMark,
  mark,
  canOpen,
  canEndTurn,
  openCard,
  nextMap,
  guessersOf,
  botClue,
  botGuess,
} from './map.logic.js';

/**
 * "خريطة الكنز" (Treasure Map): two teams race for hidden gold on a word map; each team's scout knows the key.
 *
 * Socket events (client -> server):
 *   MAP:GET_STATE { gameId }
 *   MAP:CLUE      { gameId, word, count }  (CLUE, active scout)
 *   MAP:MARK      { gameId, index }        (GUESS, active guessers: toggle a suggestion)
 *   MAP:OPEN      { gameId, index }        (GUESS, active guessers)
 *   MAP:END_TURN  { gameId }               (GUESS, active guessers: stop guessing)
 *   MAP:NEXT      { gameId }               (host: end the current phase)
 * Server -> client: GAME:STARTED, MAP:STATE (public), MAP:PRIVATE (the key, scouts only)
 */

const GAME_TYPE = 'map';
const CLUE_SEC = 75;
const GUESS_SEC = 90;
const RESULT_SEC = 15;
const SECS = { clue: CLUE_SEC, result: RESULT_SEC };
const timers = new GameTimers();

const isMapState = (s: unknown): s is MapState => !!s && typeof s === 'object' && (s as MapState).gameType === GAME_TYPE;

const buildView = (gameId: string, s: MapState, hostUserId: string, players: HubPlayer[]) => {
  const showAll = s.phase === 'MAP_END' || s.phase === 'FINISHED';
  return {
    gameId,
    gameType: GAME_TYPE,
    hostUserId,
    phase: s.phase,
    round: s.round,
    totalRounds: s.totalRounds,
    teams: s.teams,
    scouts: s.scouts,
    turn: s.turn,
    clue: s.clue,
    log: s.log,
    gold: s.gold,
    totalGold: s.totalGold,
    goldTarget: MAP_GOLD_TARGET,
    marks: s.marks,
    board: s.board.map((c) => ({
      word: c.word,
      revealed: c.revealed,
      revealedBy: c.revealedBy,
      owner: c.revealed || showAll ? c.owner : null,
      gold: c.revealed || showAll ? c.gold : null,
    })),
    secondsLeft: Math.max(0, Math.ceil((s.deadline - Date.now()) / 1000)),
    players,
    history: s.history,
  };
};

const privateFor = (s: MapState, playerId: string) => {
  const scout = s.scouts.A === playerId || s.scouts.B === playerId;
  return {
    team: s.teams[playerId],
    isScout: scout,
    key: scout && s.phase !== 'FINISHED' ? s.board.map((c) => ({ owner: c.owner, gold: c.gold })) : null,
  };
};

const loadState = async (gameId: string) => {
  const res = await pool.query('SELECT state, host_user_id FROM games WHERE id = $1;', [gameId]);
  const state = res.rows[0]?.state;
  return isMapState(state) ? { state, hostUserId: res.rows[0].host_user_id as string } : null;
};

const broadcastState = async (io: Server, gameId: string) => {
  const loaded = await loadState(gameId);
  if (!loaded) return;
  const { state, hostUserId } = loaded;
  const players = await getActivePlayers(gameId);
  io.to(roomChannel(gameId)).emit('MAP:STATE', buildView(gameId, state, hostUserId, players));
  const byUser = new Map(players.map((p) => [p.userId, p.id]));
  for (const sock of await io.in(roomChannel(gameId)).fetchSockets()) {
    const playerId = byUser.get(sock.data?.userId);
    if (playerId && state.playerIds.includes(playerId)) sock.emit('MAP:PRIVATE', { gameId, ...privateFor(state, playerId) });
  }
};

/* ------------------------------------------------------------------ */
/* Timers & bots                                                       */
/* ------------------------------------------------------------------ */

const schedule = async (io: Server, gameId: string, state: MapState) => {
  timers.clearBots(gameId);
  if (state.phase === 'FINISHED') {
    timers.clear(gameId);
    return;
  }
  const { round, phase } = state;
  const step = state.log.length;
  timers.schedulePhase(gameId, state.deadline, () => advance(io, gameId, round, phase, step));

  const players = await getActivePlayers(gameId);
  const botIds = new Set(players.filter((p) => p.isBot).map((p) => p.id));
  const delay = 2500 + Math.random() * 3000;

  if (phase === 'CLUE') {
    const scout = state.scouts[state.turn];
    if (!botIds.has(scout)) return;
    timers.addBotTimer(gameId, delay, async () => {
      const clue = botClue(state);
      if (clue) await act(io, gameId, scout, 'CLUE', clue, round);
      else await advance(io, gameId, round, phase, step);
    });
  } else if (phase === 'GUESS') {
    // Bots guess only for a team with no human guessers, one card at a time
    const guessers = guessersOf(state, state.turn);
    if (!guessers.length || guessers.some((id) => !botIds.has(id))) return;
    timers.addBotTimer(gameId, delay, async () => {
      const index = botGuess(state);
      if (index === null) await act(io, gameId, guessers[0], 'END_TURN', null, round);
      else await act(io, gameId, guessers[0], 'OPEN', index, round);
    });
  }
};

/* ------------------------------------------------------------------ */
/* Core transitions                                                    */
/* ------------------------------------------------------------------ */

/** Timeout / host skip: CLUE or GUESS passes the turn; MAP_END starts the next map. */
const advance = async (io: Server, gameId: string, round: number, phase: string, step?: number) => {
  const next = await withGameLock<MapState, MapState | null>(gameId, async (client, game) => {
    const s = game.state;
    if (game.status !== 'IN_PROGRESS' || !isMapState(s)) return null;
    if (s.round !== round || s.phase !== phase) return null;
    if (step !== undefined && s.log.length !== step) return null;

    let updated: MapState | null = null;
    if (s.phase === 'CLUE' || s.phase === 'GUESS') updated = passTurn(s, CLUE_SEC);
    else if (s.phase === 'MAP_END') updated = nextMap(s, CLUE_SEC);
    if (!updated) return null;
    if (updated.phase === 'FINISHED') await finishGame(client, gameId);
    await saveGameState(client, gameId, updated);
    return updated;
  });
  if (!next) return;
  await schedule(io, gameId, next);
  await broadcastState(io, gameId);
};

type ActKind = 'CLUE' | 'MARK' | 'OPEN' | 'END_TURN';

const act = async (io: Server, gameId: string, playerId: string, kind: ActKind, payload: unknown, expectedRound?: number) => {
  const updated = await withGameLock<MapState, MapState>(gameId, async (client, game) => {
    const s = game.state;
    if (game.status !== 'IN_PROGRESS' || !isMapState(s)) throw new Error('WRONG_PHASE');
    if (expectedRound !== undefined && s.round !== expectedRound) throw new Error('WRONG_PHASE');
    if (!s.playerIds.includes(playerId)) throw new Error('NOT_A_PLAYER');

    let next: MapState;
    if (kind === 'CLUE') {
      if (s.phase !== 'CLUE') throw new Error('WRONG_PHASE');
      const p = (payload ?? {}) as { word?: string; count?: number };
      const word = String(p.word ?? '');
      const count = Number(p.count);
      if (s.scouts[s.turn] !== playerId) throw new Error('NOT_SCOUT');
      const problem = clueProblem(s, word);
      if (problem) throw new Error(`CLUE_${problem}`);
      if (!canGiveClue(s, playerId, word, count)) throw new Error('INVALID_COUNT');
      next = giveClue(s, word, count, GUESS_SEC);
    } else if (kind === 'MARK') {
      if (!canMark(s, playerId, Number(payload))) throw new Error('INVALID_CARD');
      next = mark(s, playerId, Number(payload));
    } else if (kind === 'OPEN') {
      if (!canOpen(s, playerId, Number(payload))) throw new Error('INVALID_CARD');
      next = openCard(s, Number(payload), SECS);
    } else {
      if (!canEndTurn(s, playerId)) throw new Error('WRONG_PHASE');
      next = passTurn(s, CLUE_SEC);
    }

    if (next.history.length > s.history.length) {
      for (const [id, pts] of Object.entries(next.history[next.history.length - 1].points)) await addPlayerScore(client, id, pts);
    }
    await saveGameState(client, gameId, next);
    return next;
  });

  if (kind !== 'MARK') await schedule(io, gameId, updated);
  await broadcastState(io, gameId);
};

const start = async ({ io, gameId, hostUserId }: GameStartContext) => {
  const players = await getActivePlayers(gameId);
  const state = await withGameLock<MapState, MapState>(gameId, async (client, game) => {
    await assertCanStartAndReset(client, game, hostUserId, players.length, MAP_MIN_PLAYERS);
    const first = createMapGame(
      players.map((p) => p.id),
      totalMapsFor(game.total_rounds || 5),
      CLUE_SEC
    );
    await saveGameState(client, gameId, first);
    return first;
  });
  timers.clear(gameId);
  emitGameStarted(io, gameId, GAME_TYPE);
  await schedule(io, gameId, state);
  await broadcastState(io, gameId);
  console.log(`🎮 [map] Game [${gameId}] started with ${players.length} players, ${state.totalRounds} maps.`);
};

/* ------------------------------------------------------------------ */
/* Socket handlers                                                     */
/* ------------------------------------------------------------------ */

const ERROR_MESSAGES: Record<string, string> = {
  ...COMMON_ERROR_MESSAGES,
  WRONG_PHASE: 'مش دورك دلوقتي',
  NOT_SCOUT: 'الدليل بس اللي يدي التلميح',
  CLUE_EMPTY: 'اكتب كلمة',
  CLUE_MULTI_WORD: 'التلميح كلمة واحدة بس',
  CLUE_TOO_LONG: 'الكلمة طويلة أوي',
  CLUE_ON_BOARD: 'الكلمة دي على الخريطة أو قريبة من كلمة عليها',
  INVALID_COUNT: 'اختار رقم من 1 لـ 6',
  INVALID_CARD: 'مينفعش تفتح الكارت ده',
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

  socket.on('MAP:GET_STATE', async (payload: { gameId: string }) => {
    try {
      if (!payload?.gameId) return;
      const loaded = await loadState(payload.gameId);
      if (!loaded) return;
      const players = await getActivePlayers(payload.gameId);
      socket.emit('MAP:STATE', buildView(payload.gameId, loaded.state, loaded.hostUserId, players));
      const playerId = await getPlayerIdForUser(payload.gameId, user.userId);
      if (playerId && loaded.state.playerIds.includes(playerId)) {
        socket.emit('MAP:PRIVATE', { gameId: payload.gameId, ...privateFor(loaded.state, playerId) });
      }
      if (!timers.has(payload.gameId) && loaded.state.phase !== 'FINISHED') await schedule(io, payload.gameId, loaded.state);
    } catch (err) {
      fail(err);
    }
  });

  const on = (event: string, kind: ActKind, read: (p: Record<string, unknown>) => unknown) =>
    socket.on(event, async (payload: Record<string, unknown> & { gameId?: string }) => {
      try {
        if (!payload?.gameId) return;
        await act(io, payload.gameId, await withPlayer(payload.gameId), kind, read(payload));
      } catch (err) {
        fail(err);
      }
    });

  on('MAP:CLUE', 'CLUE', (p) => ({ word: p.word, count: p.count }));
  on('MAP:MARK', 'MARK', (p) => p.index);
  on('MAP:OPEN', 'OPEN', (p) => p.index);
  on('MAP:END_TURN', 'END_TURN', () => null);

  socket.on('MAP:NEXT', async (payload: { gameId: string }) => {
    try {
      if (!payload?.gameId) return;
      const loaded = await loadState(payload.gameId);
      if (!loaded) return;
      if (loaded.hostUserId !== user.userId) throw new Error('NOT_HOST');
      await advance(io, payload.gameId, loaded.state.round, loaded.state.phase, loaded.state.log.length);
    } catch (err) {
      fail(err);
    }
  });
};

export const mapGame: GameDefinition = {
  id: GAME_TYPE,
  nameAr: 'خريطة الكنز',
  nameEn: 'Treasure Map',
  descriptionAr: 'فريقين على خريطة كلمات، ودليل كل فريق عارف الدهب فين. يدي كلمة ورقم، والفريق يحفر. أوعى الديناميت',
  minPlayers: MAP_MIN_PLAYERS,
  maxPlayers: 10,
  available: true,
  start,
  registerSocketHandlers,
};
