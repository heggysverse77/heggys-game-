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
  type VaultState,
  VAULT_MIN_PLAYERS,
  createVaultGame,
  activeIds,
  roleCounts,
  canPropose,
  propose,
  autoCrew,
  canApprove,
  approve,
  resolveApproval,
  canPlay,
  playCard,
  autoPlayMissing,
  playedValues,
  totalOf,
  isSuccess,
  revealHeist,
  canPeek,
  peek,
  afterReveal,
  canGuard,
  guard,
  canVote,
  vote,
  allActed,
  endNight,
  nextNight,
} from './vault.logic.js';

/**
 * "عصابة السطو الكبير" (The Big Heist): rotating boss, crew approval votes, secret specialties, hidden snitches.
 *
 * Socket events (client -> server):
 *   VAULT:GET_STATE { gameId }
 *   VAULT:PROPOSE   { gameId, crew: string[] }           (PROPOSE, boss only)
 *   VAULT:APPROVE   { gameId, yes: boolean }             (APPROVE)
 *   VAULT:PLAY      { gameId, cardId, forged?: boolean } (HEIST, crew only; forger once per game)
 *   VAULT:PEEK      { gameId, targetId }                 (REVEAL, expert once per game)
 *   VAULT:GUARD     { gameId, targetId }                 (VOTE, guard once per game)
 *   VAULT:VOTE      { gameId, targetId }                 (VOTE, a player id or 'skip')
 *   VAULT:NEXT      { gameId }                           (host: end the current phase early)
 * Server -> client:
 *   GAME:STARTED, VAULT:STATE (public), VAULT:PRIVATE (role, partners, hand, ability results)
 */

const GAME_TYPE = 'vault';
const PROPOSE_SEC = 40;
const APPROVE_SEC = 20;
const HEIST_SEC = 30;
const REVEAL_SEC = 25;
const VOTE_SEC = 35;
const NIGHT_END_SEC = 14;
const SECS = { propose: PROPOSE_SEC, heist: HEIST_SEC, result: NIGHT_END_SEC };
const timers = new GameTimers();

const isVaultState = (s: unknown): s is VaultState =>
  !!s && typeof s === 'object' && (s as VaultState).gameType === GAME_TYPE && Array.isArray((s as VaultState).snitchIds);

/* ------------------------------------------------------------------ */
/* Views                                                               */
/* ------------------------------------------------------------------ */

const buildView = (gameId: string, state: VaultState, hostUserId: string, players: HubPlayer[]) => {
  const view: Record<string, unknown> = {
    gameId,
    gameType: GAME_TYPE,
    hostUserId,
    phase: state.phase,
    round: state.round,
    totalRounds: state.totalRounds,
    playerIds: state.playerIds,
    bossId: state.bossId,
    crew: state.crew,
    crewSize: state.crewSize,
    rejections: state.rejections,
    proposals: state.proposals,
    target: state.target,
    successes: state.successes,
    alarms: state.alarms,
    jailed: state.jailed,
    snitchCount: state.snitchIds.length,
    roleCounts: roleCounts(state.roles),
    secondsLeft: Math.max(0, Math.ceil((state.deadline - Date.now()) / 1000)),
    players,
    approvedPlayerIds: Object.keys(state.approvals),
    playedPlayerIds: Object.keys(state.plays),
    votedPlayerIds: Object.keys(state.votes),
    history: state.history,
  };
  if (state.phase === 'REVEAL' || state.phase === 'VOTE') {
    view.reveal = { playedValues: playedValues(state), total: totalOf(state), success: isSuccess(state) };
  }
  if (state.winner) {
    view.winner = state.winner;
    view.winReason = state.winReason;
  }
  if (state.phase === 'FINISHED') {
    view.snitchIds = state.snitchIds;
    view.roles = state.roles;
  }
  return view;
};

const privateFor = (state: VaultState, playerId: string) => {
  const role = state.roles[playerId];
  return {
    role,
    partners: role === 'snitch' ? state.snitchIds.filter((id) => id !== playerId) : [],
    hand: state.hands[playerId] ?? [],
    myPlay: state.plays[playerId] ?? null,
    myApproval: state.approvals[playerId] ?? null,
    myVote: state.votes[playerId] ?? null,
    abilityUsed: state.usedAbilities.includes(playerId),
    peek: state.peeks[playerId] ?? null,
    protectedId: role === 'guard' && state.phase === 'VOTE' ? state.protectedId : null,
  };
};

const loadState = async (gameId: string) => {
  const res = await pool.query('SELECT state, host_user_id FROM games WHERE id = $1;', [gameId]);
  const state = res.rows[0]?.state;
  return isVaultState(state) ? { state, hostUserId: res.rows[0].host_user_id as string } : null;
};

/** Public state to the room + each player's private role/hand to their own sockets. */
const broadcastState = async (io: Server, gameId: string) => {
  const loaded = await loadState(gameId);
  if (!loaded) return;
  const { state, hostUserId } = loaded;
  const players = await getActivePlayers(gameId);
  io.to(roomChannel(gameId)).emit('VAULT:STATE', buildView(gameId, state, hostUserId, players));
  const byUser = new Map(players.map((p) => [p.userId, p.id]));
  for (const s of await io.in(roomChannel(gameId)).fetchSockets()) {
    const playerId = byUser.get(s.data?.userId);
    if (playerId && state.playerIds.includes(playerId)) s.emit('VAULT:PRIVATE', { gameId, ...privateFor(state, playerId) });
  }
};

/* ------------------------------------------------------------------ */
/* Timers & bots                                                       */
/* ------------------------------------------------------------------ */

const pickRandom = <T,>(arr: T[]) => arr[Math.floor(Math.random() * arr.length)];

const schedule = async (io: Server, gameId: string, state: VaultState) => {
  timers.clearBots(gameId);
  if (state.phase === 'FINISHED') {
    timers.clear(gameId);
    return;
  }
  const { round, phase, rejections } = state;
  timers.schedulePhase(gameId, state.deadline, () => advance(io, gameId, round, phase, rejections));

  const active = activeIds(state);
  const bots = (await getActivePlayers(gameId)).filter((p) => p.isBot && active.includes(p.id));
  const mid = (state.target.min + state.target.max) / 2;
  const isSnitch = (id: string) => state.snitchIds.includes(id);

  for (const bot of bots) {
    const delay = 1500 + Math.random() * 3500;
    const snitch = isSnitch(bot.id);
    if (phase === 'PROPOSE' && bot.id === state.bossId) {
      timers.addBotTimer(gameId, delay, async () => {
        const others = active.filter((id) => id !== bot.id);
        // snitch bosses like to bring a partner; gang bosses pick at random
        const preferred = snitch ? others.filter(isSnitch) : [];
        const rest = others.filter((id) => !preferred.includes(id)).sort(() => Math.random() - 0.5);
        const crew = [bot.id, ...preferred, ...rest].slice(0, Math.min(state.crewSize, active.length));
        await act(io, gameId, bot.id, 'PROPOSE', crew, round);
      });
    } else if (phase === 'APPROVE') {
      timers.addBotTimer(gameId, delay, async () => {
        const yes = snitch ? state.crew.some(isSnitch) || Math.random() < 0.4 : Math.random() < 0.75;
        await act(io, gameId, bot.id, 'APPROVE', yes, round);
      });
    } else if (phase === 'HEIST' && state.crew.includes(bot.id)) {
      timers.addBotTimer(gameId, delay, async () => {
        const hand = state.hands[bot.id] ?? [];
        if (!hand.length) return;
        const ideal = mid / state.crew.length;
        const best = [...hand].sort((a, b) => Math.abs(a.value - ideal) - Math.abs(b.value - ideal))[0];
        const sabotage = [...hand].sort((a, b) => Math.abs(b.value - ideal) - Math.abs(a.value - ideal))[0];
        const pick = snitch && Math.random() < 0.7 ? sabotage : best;
        await act(io, gameId, bot.id, 'PLAY', { cardId: pick.id, forged: false }, round);
      });
    } else if (phase === 'VOTE') {
      timers.addBotTimer(gameId, delay, async () => {
        const suspects = (snitch ? state.crew.filter((id) => !isSnitch(id)) : state.crew).filter((id) => id !== bot.id);
        const target = Math.random() < 0.3 || !suspects.length ? 'skip' : pickRandom(suspects);
        await act(io, gameId, bot.id, 'VOTE', target, round);
      });
    }
  }
};

/* ------------------------------------------------------------------ */
/* Core transitions                                                    */
/* ------------------------------------------------------------------ */

/** Moves the game on from (round, phase, rejections) if it is still there. */
const advance = async (io: Server, gameId: string, round: number, phase: string, rejections?: number) => {
  const next = await withGameLock<VaultState, VaultState | null>(gameId, async (client, game) => {
    const state = game.state;
    if (game.status !== 'IN_PROGRESS' || !isVaultState(state)) return null;
    if (state.round !== round || state.phase !== phase) return null;
    if (rejections !== undefined && state.rejections !== rejections) return null;

    let updated: VaultState | null = null;
    if (state.phase === 'PROPOSE') updated = propose(state, autoCrew(state), APPROVE_SEC);
    else if (state.phase === 'APPROVE') updated = resolveApproval(state, SECS);
    else if (state.phase === 'HEIST') updated = revealHeist(autoPlayMissing(state), REVEAL_SEC);
    else if (state.phase === 'REVEAL') updated = afterReveal(state, VOTE_SEC, NIGHT_END_SEC);
    else if (state.phase === 'VOTE') updated = endNight(state, NIGHT_END_SEC);
    else if (state.phase === 'NIGHT_END') updated = nextNight(state, PROPOSE_SEC);
    if (!updated) return null;

    // Score a night as soon as it closes
    if (updated.history.length > state.history.length) {
      for (const [playerId, pts] of Object.entries(updated.history[updated.history.length - 1].points)) {
        await addPlayerScore(client, playerId, pts);
      }
    }
    if (updated.phase === 'FINISHED') await finishGame(client, gameId);
    await saveGameState(client, gameId, updated);
    return updated;
  });

  if (!next) return;
  await schedule(io, gameId, next);
  await broadcastState(io, gameId);
};

type ActKind = 'PROPOSE' | 'APPROVE' | 'PLAY' | 'PEEK' | 'GUARD' | 'VOTE';
const PHASE_OF: Record<ActKind, VaultState['phase']> = {
  PROPOSE: 'PROPOSE',
  APPROVE: 'APPROVE',
  PLAY: 'HEIST',
  PEEK: 'REVEAL',
  GUARD: 'VOTE',
  VOTE: 'VOTE',
};

interface ActOutcome {
  round: number;
  phase: string;
  rejections: number;
  all: boolean;
  moved: boolean;
}

/** A player's action in the current phase; advances early when everyone needed has acted. */
const act = async (io: Server, gameId: string, playerId: string, kind: ActKind, payload: unknown, expectedRound?: number) => {
  const outcome = await withGameLock<VaultState, ActOutcome>(gameId, async (client, game) => {
    const state = game.state;
    if (game.status !== 'IN_PROGRESS' || !isVaultState(state) || state.phase !== PHASE_OF[kind]) throw new Error('WRONG_PHASE');
    if (expectedRound !== undefined && state.round !== expectedRound) throw new Error('WRONG_PHASE');
    if (!state.playerIds.includes(playerId)) throw new Error('NOT_A_PLAYER');

    let updated: VaultState;
    let all = false;
    let moved = false;
    if (kind === 'PROPOSE') {
      const crew = Array.isArray(payload) ? payload.map(String) : [];
      if (playerId !== state.bossId) throw new Error('NOT_BOSS');
      if (!canPropose(state, playerId, crew)) throw new Error('INVALID_CREW');
      updated = propose(state, crew, APPROVE_SEC);
      moved = true;
    } else if (kind === 'APPROVE') {
      if (!canApprove(state, playerId)) throw new Error('ALREADY_ACTED');
      updated = approve(state, playerId, !!payload);
      all = allActed(updated.approvals, activeIds(updated));
    } else if (kind === 'PLAY') {
      const p = (payload ?? {}) as { cardId?: string; forged?: boolean };
      if (!canPlay(state, playerId, String(p.cardId), !!p.forged)) throw new Error('INVALID_CARD');
      updated = playCard(state, playerId, String(p.cardId), !!p.forged);
      all = allActed(updated.plays, updated.crew);
    } else if (kind === 'PEEK') {
      if (!canPeek(state, playerId, String(payload))) throw new Error('INVALID_ABILITY');
      updated = peek(state, playerId, String(payload));
    } else if (kind === 'GUARD') {
      if (!canGuard(state, playerId, String(payload))) throw new Error('INVALID_ABILITY');
      updated = guard(state, playerId, String(payload));
    } else {
      if (!canVote(state, playerId, String(payload))) throw new Error('INVALID_VOTE');
      updated = vote(state, playerId, String(payload));
      all = allActed(updated.votes, activeIds(updated));
    }
    await saveGameState(client, gameId, updated);
    return { round: updated.round, phase: updated.phase, rejections: updated.rejections, all, moved };
  });

  if (outcome.moved) {
    const loaded = await loadState(gameId);
    if (loaded) await schedule(io, gameId, loaded.state);
  }
  if (outcome.all) await advance(io, gameId, outcome.round, outcome.phase, outcome.rejections);
  else await broadcastState(io, gameId);
};

const start = async ({ io, gameId, hostUserId }: GameStartContext) => {
  const players = await getActivePlayers(gameId);
  const state = await withGameLock<VaultState, VaultState>(gameId, async (client, game) => {
    await assertCanStartAndReset(client, game, hostUserId, players.length, VAULT_MIN_PLAYERS);
    const first = createVaultGame(
      players.map((p) => p.id),
      PROPOSE_SEC
    );
    await saveGameState(client, gameId, first);
    return first;
  });

  timers.clear(gameId);
  emitGameStarted(io, gameId, GAME_TYPE);
  await schedule(io, gameId, state);
  await broadcastState(io, gameId);
  console.log(`🎮 [vault] Game [${gameId}] started with ${players.length} players.`);
};

/* ------------------------------------------------------------------ */
/* Socket handlers                                                     */
/* ------------------------------------------------------------------ */

const ERROR_MESSAGES: Record<string, string> = {
  ...COMMON_ERROR_MESSAGES,
  WRONG_PHASE: 'الوقت ده خلص',
  INVALID_CARD: 'مينفعش تلعب الكارت ده دلوقتي',
  INVALID_CREW: 'اختار العدد المطلوب بالظبط',
  NOT_BOSS: 'الزعيم بس اللي يختار الفريق',
  ALREADY_ACTED: 'إنت صوّت خلاص',
  INVALID_ABILITY: 'مينفعش تستخدم قدرتك كده',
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

  socket.on('VAULT:GET_STATE', async (payload: { gameId: string }) => {
    try {
      if (!payload?.gameId) return;
      const loaded = await loadState(payload.gameId);
      if (!loaded) return;
      const players = await getActivePlayers(payload.gameId);
      socket.emit('VAULT:STATE', buildView(payload.gameId, loaded.state, loaded.hostUserId, players));
      const playerId = await getPlayerIdForUser(payload.gameId, user.userId);
      if (playerId && loaded.state.playerIds.includes(playerId)) {
        socket.emit('VAULT:PRIVATE', { gameId: payload.gameId, ...privateFor(loaded.state, playerId) });
      }
      if (!timers.has(payload.gameId) && loaded.state.phase !== 'FINISHED') await schedule(io, payload.gameId, loaded.state);
    } catch (err) {
      fail(err);
    }
  });

  const on = (event: string, kind: Parameters<typeof act>[3], read: (p: Record<string, unknown>) => unknown) =>
    socket.on(event, async (payload: Record<string, unknown> & { gameId?: string }) => {
      try {
        if (!payload?.gameId) return;
        await act(io, payload.gameId, await withPlayer(payload.gameId), kind, read(payload));
      } catch (err) {
        fail(err);
      }
    });

  on('VAULT:PROPOSE', 'PROPOSE', (p) => p.crew);
  on('VAULT:APPROVE', 'APPROVE', (p) => !!p.yes);
  on('VAULT:PLAY', 'PLAY', (p) => ({ cardId: p.cardId, forged: !!p.forged }));
  on('VAULT:PEEK', 'PEEK', (p) => p.targetId);
  on('VAULT:GUARD', 'GUARD', (p) => p.targetId);
  on('VAULT:VOTE', 'VOTE', (p) => p.targetId);

  socket.on('VAULT:NEXT', async (payload: { gameId: string }) => {
    try {
      if (!payload?.gameId) return;
      const loaded = await loadState(payload.gameId);
      if (!loaded) return;
      if (loaded.hostUserId !== user.userId) throw new Error('NOT_HOST');
      await advance(io, payload.gameId, loaded.state.round, loaded.state.phase, loaded.state.rejections);
    } catch (err) {
      fail(err);
    }
  });
};

export const vaultGame: GameDefinition = {
  id: GAME_TYPE,
  nameAr: 'عصابة السطو الكبير',
  nameEn: 'The Big Heist',
  descriptionAr: 'زعيم بيختار فريق السرقة كل ليلة والكل بيوافق أو يرفض. كل واحد معاه قدرة سرية، وفي واشي (أو اتنين) متخفيين بيبوّظوا الخطة',
  minPlayers: VAULT_MIN_PLAYERS,
  maxPlayers: 10,
  available: true,
  start,
  registerSocketHandlers,
};
