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
  type WillState,
  WILL_MIN_PLAYERS,
  totalWillsFor,
  createWillGame,
  canShare,
  share,
  allShared,
  endClueRound,
  canVote,
  vote,
  allVoted,
  revealHeir,
  nextWill,
  primeSuspects,
} from './will.logic.js';

/**
 * "الوصية" (The Rancher's Will): find the secret heir from clues; the heir reads fake clues.
 *
 * Socket events (client -> server):
 *   WILL:GET_STATE { gameId }
 *   WILL:SHARE     { gameId, optionIndex? }  (CLUE: read your clue; the heir picks a fake option)
 *   WILL:VOTE      { gameId, targetId }      (VOTE)
 *   WILL:NEXT      { gameId }                (host: end the current phase)
 * Server -> client: GAME:STARTED, WILL:STATE (public), WILL:PRIVATE (your role + clue/options)
 */

const GAME_TYPE = 'will';
const CLUE_SEC = 35;
const VOTE_SEC = 30;
const RESULT_SEC = 12;
const timers = new GameTimers();

const isWillState = (s: unknown): s is WillState => !!s && typeof s === 'object' && (s as WillState).gameType === GAME_TYPE;

const buildView = (gameId: string, s: WillState, hostUserId: string, players: HubPlayer[]) => ({
  gameId,
  gameType: GAME_TYPE,
  hostUserId,
  phase: s.phase,
  round: s.round,
  totalRounds: s.totalRounds,
  clueRound: s.clueRound,
  order: s.ctx.order,
  hostPlayerId: s.ctx.hostId,
  shared: s.shared,
  sharedPlayerIds: Object.keys(s.sharedThisRound),
  votedPlayerIds: Object.keys(s.votes),
  secondsLeft: Math.max(0, Math.ceil((s.deadline - Date.now()) / 1000)),
  players,
  history: s.history,
});

const privateFor = (s: WillState, id: string) => ({
  round: s.round,
  clueRound: s.clueRound,
  role: id === s.heirId ? 'heir' : 'innocent',
  myClue: id === s.heirId ? null : s.privateClues[id] ?? null,
  heirOptions: id === s.heirId ? s.heirOptions : [],
  shared: !!s.sharedThisRound[id],
  myVote: s.votes[id] ?? null,
});

const loadState = async (gameId: string) => {
  const res = await pool.query('SELECT state, host_user_id FROM games WHERE id = $1;', [gameId]);
  const state = res.rows[0]?.state;
  return isWillState(state) ? { state, hostUserId: res.rows[0].host_user_id as string } : null;
};

const broadcastState = async (io: Server, gameId: string) => {
  const loaded = await loadState(gameId);
  if (!loaded) return;
  const { state, hostUserId } = loaded;
  const players = await getActivePlayers(gameId);
  io.to(roomChannel(gameId)).emit('WILL:STATE', buildView(gameId, state, hostUserId, players));
  const byUser = new Map(players.map((p) => [p.userId, p.id]));
  for (const sock of await io.in(roomChannel(gameId)).fetchSockets()) {
    const playerId = byUser.get(sock.data?.userId);
    if (playerId && state.ctx.order.includes(playerId)) sock.emit('WILL:PRIVATE', { gameId, ...privateFor(state, playerId) });
  }
};

/* ------------------------------------------------------------------ */
/* Timers & bots                                                       */
/* ------------------------------------------------------------------ */

const schedule = async (io: Server, gameId: string, s: WillState) => {
  timers.clearBots(gameId);
  if (s.phase === 'FINISHED') {
    timers.clear(gameId);
    return;
  }
  const { round, phase, clueRound } = s;
  timers.schedulePhase(gameId, s.deadline, () => advance(io, gameId, round, phase, clueRound));

  const bots = (await getActivePlayers(gameId)).filter((p) => p.isBot && s.ctx.order.includes(p.id));
  for (const b of bots) {
    const delay = 2500 + Math.random() * 6000;
    if (phase === 'CLUE') {
      timers.addBotTimer(gameId, delay, () =>
        act(io, gameId, b.id, { kind: 'SHARE', optionIndex: Math.floor(Math.random() * Math.max(1, s.heirOptions.length)) }, round)
      );
    } else if (phase === 'VOTE') {
      timers.addBotTimer(gameId, delay, () => {
        const suspects = b.id === s.heirId ? s.ctx.order.filter((id) => id !== b.id) : primeSuspects(s, b.id);
        return act(io, gameId, b.id, { kind: 'VOTE', targetId: suspects[Math.floor(Math.random() * suspects.length)] }, round);
      });
    }
  }
};

/* ------------------------------------------------------------------ */
/* Core transitions                                                    */
/* ------------------------------------------------------------------ */

const advance = async (io: Server, gameId: string, round: number, phase: string, clueRound?: number) => {
  const next = await withGameLock<WillState, WillState | null>(gameId, async (client, game) => {
    const s = game.state;
    if (game.status !== 'IN_PROGRESS' || !isWillState(s)) return null;
    if (s.round !== round || s.phase !== phase) return null;
    if (clueRound !== undefined && s.phase === 'CLUE' && s.clueRound !== clueRound) return null;
    let u: WillState | null = null;
    if (s.phase === 'CLUE') u = endClueRound(s, CLUE_SEC, VOTE_SEC);
    else if (s.phase === 'VOTE') {
      u = revealHeir(s, RESULT_SEC);
      for (const [id, pts] of Object.entries(u.history[u.history.length - 1].points)) await addPlayerScore(client, id, pts);
    } else if (s.phase === 'RESULT') {
      u = nextWill(s, CLUE_SEC);
      if (u.phase === 'FINISHED') await finishGame(client, gameId);
    }
    if (u) await saveGameState(client, gameId, u);
    return u;
  });
  if (!next) return;
  await schedule(io, gameId, next);
  await broadcastState(io, gameId);
};

type Action = { kind: 'SHARE'; optionIndex?: number } | { kind: 'VOTE'; targetId: string };

const act = async (io: Server, gameId: string, playerId: string, a: Action, expectedRound?: number) => {
  const outcome = await withGameLock<WillState, { round: number; phase: string; clueRound: number; done: boolean }>(gameId, async (client, game) => {
    const s = game.state;
    if (game.status !== 'IN_PROGRESS' || !isWillState(s)) throw new Error('WRONG_PHASE');
    if (expectedRound !== undefined && s.round !== expectedRound) throw new Error('WRONG_PHASE');
    let u: WillState;
    if (a.kind === 'SHARE') {
      if (s.phase !== 'CLUE') throw new Error('WRONG_PHASE');
      const idx = playerId === s.heirId ? a.optionIndex : undefined;
      if (!canShare(s, playerId, idx)) throw new Error(s.sharedThisRound[playerId] ? 'ALREADY_SHARED' : 'INVALID_SHARE');
      u = share(s, playerId, idx ?? 0);
    } else {
      if (s.phase !== 'VOTE') throw new Error('WRONG_PHASE');
      if (!canVote(s, playerId, a.targetId)) throw new Error('INVALID_VOTE');
      u = vote(s, playerId, a.targetId);
    }
    await saveGameState(client, gameId, u);
    const done = u.phase === 'CLUE' ? allShared(u) : allVoted(u);
    return { round: u.round, phase: u.phase, clueRound: u.clueRound, done };
  });
  if (outcome.done) await advance(io, gameId, outcome.round, outcome.phase, outcome.clueRound);
  else await broadcastState(io, gameId);
};

const start = async ({ io, gameId, hostUserId }: GameStartContext) => {
  const players = await getActivePlayers(gameId);
  const host = players.find((p) => p.userId === hostUserId);
  const state = await withGameLock<WillState, WillState>(gameId, async (client, game) => {
    await assertCanStartAndReset(client, game, hostUserId, players.length, WILL_MIN_PLAYERS);
    if (!host) throw new Error('NOT_A_PLAYER');
    const ctx = {
      order: players.map((p) => p.id),
      names: Object.fromEntries(players.map((p) => [p.id, p.nickname])),
      hostId: host.id,
    };
    const first = createWillGame(ctx, totalWillsFor(game.total_rounds || 5), CLUE_SEC);
    await saveGameState(client, gameId, first);
    return first;
  });
  timers.clear(gameId);
  emitGameStarted(io, gameId, GAME_TYPE);
  await schedule(io, gameId, state);
  await broadcastState(io, gameId);
  console.log(`🎮 [will] Game [${gameId}] started with ${players.length} players, ${state.totalRounds} wills.`);
};

/* ------------------------------------------------------------------ */
/* Socket handlers                                                     */
/* ------------------------------------------------------------------ */

const ERROR_MESSAGES: Record<string, string> = {
  ...COMMON_ERROR_MESSAGES,
  WRONG_PHASE: 'الوقت ده خلص',
  ALREADY_SHARED: 'إنت قريت تلميحتك خلاص',
  INVALID_SHARE: 'اختار تلميحة من اللي قدامك',
  INVALID_VOTE: 'مينفعش تصوّت على نفسك',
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

  socket.on('WILL:GET_STATE', async (payload: { gameId: string }) => {
    try {
      if (!payload?.gameId) return;
      const loaded = await loadState(payload.gameId);
      if (!loaded) return;
      const players = await getActivePlayers(payload.gameId);
      socket.emit('WILL:STATE', buildView(payload.gameId, loaded.state, loaded.hostUserId, players));
      const playerId = await getPlayerIdForUser(payload.gameId, user.userId);
      if (playerId && loaded.state.ctx.order.includes(playerId)) socket.emit('WILL:PRIVATE', { gameId: payload.gameId, ...privateFor(loaded.state, playerId) });
      if (!timers.has(payload.gameId) && loaded.state.phase !== 'FINISHED') await schedule(io, payload.gameId, loaded.state);
    } catch (err) {
      fail(err);
    }
  });

  socket.on('WILL:SHARE', async (payload: { gameId: string; optionIndex?: number }) => {
    try {
      if (!payload?.gameId) return;
      const idx = payload.optionIndex === undefined ? undefined : Number(payload.optionIndex);
      await act(io, payload.gameId, await withPlayer(payload.gameId), { kind: 'SHARE', optionIndex: idx });
    } catch (err) {
      fail(err);
    }
  });

  socket.on('WILL:VOTE', async (payload: { gameId: string; targetId: string }) => {
    try {
      if (!payload?.gameId || !payload?.targetId) return;
      await act(io, payload.gameId, await withPlayer(payload.gameId), { kind: 'VOTE', targetId: String(payload.targetId) });
    } catch (err) {
      fail(err);
    }
  });

  socket.on('WILL:NEXT', async (payload: { gameId: string }) => {
    try {
      if (!payload?.gameId) return;
      const loaded = await loadState(payload.gameId);
      if (!loaded) return;
      if (loaded.hostUserId !== user.userId) throw new Error('NOT_HOST');
      await advance(io, payload.gameId, loaded.state.round, loaded.state.phase, loaded.state.clueRound);
    } catch (err) {
      fail(err);
    }
  });
};

export const willGame: GameDefinition = {
  id: GAME_TYPE,
  nameAr: 'الوصية',
  nameEn: "The Rancher's Will",
  descriptionAr: 'صاحب المزرعة مات وساب وصية لواحد منكم في السر. كل واحد معاه تلميحة صح، إلا الوريث بيقرا تلميحة كدب. اكشفوه',
  minPlayers: WILL_MIN_PLAYERS,
  maxPlayers: 10,
  available: true,
  start,
  registerSocketHandlers,
};
