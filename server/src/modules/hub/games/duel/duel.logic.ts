/**
 * Pure rules for "المواجهة" (High Noon): a two-player standoff with public bluffs and spectator bets.
 *
 * Duel flow: PREP (both duelists secretly pick a move + publicly declare one, lies allowed)
 *         -> STANDOFF (declarations public; spectators bet; duelists may still change their move)
 *         -> SHOWDOWN (moves revealed, chips paid) -> next duel ... -> FINISHED (ranked by chips)
 */

export const DUEL_START_CHIPS = 100;
export const DUEL_STAKE = 30;
export const DUEL_BLUFF_BONUS = 10;
export const DUEL_BET_OPTIONS = [10, 25, 50] as const;
export const DUEL_MIN_PLAYERS = 3;
export const DUEL_MAX_DUELS = 12;

export const DUEL_MOVES = ['draw', 'wait', 'feint'] as const;
export type DuelMove = (typeof DUEL_MOVES)[number];

/** draw beats wait, wait beats feint, feint beats draw */
export const BEATS: Record<DuelMove, DuelMove> = { draw: 'wait', wait: 'feint', feint: 'draw' };

export type DuelPhase = 'PREP' | 'STANDOFF' | 'SHOWDOWN' | 'FINISHED';

export interface DuelBet {
  on: string;
  amount: number;
}

export interface DuelResult {
  round: number;
  duelistIds: [string, string];
  moves: Record<string, DuelMove>;
  claims: Record<string, DuelMove | null>;
  winnerId: string | null;
  /** the winner had declared a different move than the one they played */
  bluffWin: boolean;
  bets: Record<string, DuelBet>;
  /** net chip change per player this duel */
  deltas: Record<string, number>;
}

export interface DuelState {
  gameType: 'duel';
  round: number;
  totalRounds: number;
  phase: DuelPhase;
  playerIds: string[];
  chips: Record<string, number>;
  duelCounts: Record<string, number>;
  duelistIds: [string, string];
  moves: Record<string, DuelMove>;
  claims: Record<string, DuelMove | null>;
  ready: Record<string, boolean>;
  bets: Record<string, DuelBet | 'skip'>;
  deadline: number;
  history: DuelResult[];
}

type Rng = () => number;

export const totalDuelsFor = (rounds: number, players: number) => Math.min(DUEL_MAX_DUELS, Math.max(rounds, players));

/** Two players who have dueled least (random among ties), never the exact same pair twice in a row. */
export const pickDuelists = (
  playerIds: string[],
  duelCounts: Record<string, number>,
  lastPair: string[] | null,
  rng: Rng = Math.random
): [string, string] => {
  const shuffled = [...playerIds].sort(() => rng() - 0.5);
  const order = shuffled.sort((a, b) => (duelCounts[a] ?? 0) - (duelCounts[b] ?? 0));
  const isLast = (a: string, b: string) => !!lastPair && lastPair.includes(a) && lastPair.includes(b);
  for (let i = 0; i < order.length; i++) {
    for (let j = i + 1; j < order.length; j++) {
      if (!isLast(order[i], order[j]) || order.length === 2) return [order[i], order[j]];
    }
  }
  return [order[0], order[1]];
};

export const createDuelGame = (
  playerIds: string[],
  totalRounds: number,
  prepSec: number,
  now: number = Date.now(),
  rng: Rng = Math.random
): DuelState => {
  const duelCounts = Object.fromEntries(playerIds.map((id) => [id, 0]));
  return {
    gameType: 'duel',
    round: 1,
    totalRounds,
    phase: 'PREP',
    playerIds: [...playerIds],
    chips: Object.fromEntries(playerIds.map((id) => [id, DUEL_START_CHIPS])),
    duelCounts,
    duelistIds: pickDuelists(playerIds, duelCounts, null, rng),
    moves: {},
    claims: {},
    ready: {},
    bets: {},
    deadline: now + prepSec * 1000,
    history: [],
  };
};

export const isDuelist = (s: DuelState, id: string) => s.duelistIds.includes(id);
export const spectators = (s: DuelState) => s.playerIds.filter((id) => !isDuelist(s, id));

/** PREP: secret move + public declaration (null = says nothing). */
export const canPrepare = (s: DuelState, id: string, move: string, claim: string | null) =>
  s.phase === 'PREP' && isDuelist(s, id) && (DUEL_MOVES as readonly string[]).includes(move) && (claim === null || (DUEL_MOVES as readonly string[]).includes(claim));

export const prepare = (s: DuelState, id: string, move: DuelMove, claim: DuelMove | null): DuelState => ({
  ...s,
  moves: { ...s.moves, [id]: move },
  claims: { ...s.claims, [id]: claim },
});

export const bothPrepared = (s: DuelState) => s.duelistIds.every((id) => s.moves[id] && id in s.claims);

/** PREP -> STANDOFF (random move for anyone who didn't pick). */
export const startStandoff = (s: DuelState, standoffSec: number, now: number = Date.now(), rng: Rng = Math.random): DuelState => {
  const moves = { ...s.moves };
  const claims = { ...s.claims };
  for (const id of s.duelistIds) {
    if (!moves[id]) moves[id] = DUEL_MOVES[Math.floor(rng() * 3)];
    if (!(id in claims)) claims[id] = null;
  }
  return { ...s, phase: 'STANDOFF', moves, claims, ready: {}, bets: {}, deadline: now + standoffSec * 1000 };
};

/** STANDOFF: a duelist may still change their real move. */
export const canChangeMove = (s: DuelState, id: string, move: string) =>
  s.phase === 'STANDOFF' && isDuelist(s, id) && !s.ready[id] && (DUEL_MOVES as readonly string[]).includes(move);

export const changeMove = (s: DuelState, id: string, move: DuelMove): DuelState => ({ ...s, moves: { ...s.moves, [id]: move } });

export const lockIn = (s: DuelState, id: string): DuelState => ({ ...s, ready: { ...s.ready, [id]: true } });

/** STANDOFF: spectators bet on a duelist (or skip); amount limited by their chips. */
export const canBet = (s: DuelState, id: string, on: string, amount: number) =>
  s.phase === 'STANDOFF' &&
  s.playerIds.includes(id) &&
  !isDuelist(s, id) &&
  isDuelist(s, on) &&
  (DUEL_BET_OPTIONS as readonly number[]).includes(amount) &&
  amount <= (s.chips[id] ?? 0);

export const bet = (s: DuelState, id: string, on: string, amount: number): DuelState => ({ ...s, bets: { ...s.bets, [id]: { on, amount } } });
export const skipBet = (s: DuelState, id: string): DuelState => ({ ...s, bets: { ...s.bets, [id]: 'skip' } });

/** Everyone has decided: both duelists locked in and every spectator bet or skipped. */
export const standoffSettled = (s: DuelState) =>
  s.duelistIds.every((id) => s.ready[id]) && spectators(s).every((id) => s.bets[id] !== undefined);

export const winnerOf = (moves: Record<string, DuelMove>, [a, b]: [string, string]): string | null => {
  if (moves[a] === moves[b]) return null;
  return BEATS[moves[a]] === moves[b] ? a : b;
};

/** STANDOFF -> SHOWDOWN: reveal, pay out, record the duel. */
export const showdown = (s: DuelState, showdownSec: number, now: number = Date.now()): DuelState => {
  const [a, b] = s.duelistIds;
  const winnerId = winnerOf(s.moves, s.duelistIds);
  const deltas: Record<string, number> = {};
  const chips = { ...s.chips };
  const change = (id: string, n: number) => {
    const applied = Math.max(-(chips[id] ?? 0), n); // never below zero
    chips[id] = (chips[id] ?? 0) + applied;
    deltas[id] = (deltas[id] ?? 0) + applied;
  };

  let bluffWin = false;
  if (winnerId) {
    const loserId = winnerId === a ? b : a;
    const stake = Math.min(DUEL_STAKE, chips[loserId] ?? 0);
    change(loserId, -stake);
    change(winnerId, stake);
    const claimed = s.claims[winnerId];
    bluffWin = claimed !== null && claimed !== undefined && claimed !== s.moves[winnerId];
    if (bluffWin) change(winnerId, DUEL_BLUFF_BONUS);
  }

  const placed: Record<string, DuelBet> = {};
  for (const [id, b2] of Object.entries(s.bets)) {
    if (b2 === 'skip') continue;
    placed[id] = b2;
    if (!winnerId) continue; // tie: bets returned
    change(id, b2.on === winnerId ? b2.amount : -b2.amount);
  }

  const result: DuelResult = {
    round: s.round,
    duelistIds: s.duelistIds,
    moves: { ...s.moves },
    claims: { ...s.claims },
    winnerId,
    bluffWin,
    bets: placed,
    deltas,
  };
  const duelCounts = { ...s.duelCounts, [a]: (s.duelCounts[a] ?? 0) + 1, [b]: (s.duelCounts[b] ?? 0) + 1 };
  return { ...s, phase: 'SHOWDOWN', chips, duelCounts, history: [...s.history, result], deadline: now + showdownSec * 1000 };
};

/** SHOWDOWN -> next duel PREP, or FINISHED. */
export const nextDuel = (s: DuelState, prepSec: number, activeIds: string[], now: number = Date.now(), rng: Rng = Math.random): DuelState => {
  const eligible = s.playerIds.filter((id) => activeIds.includes(id));
  if (s.round >= s.totalRounds || eligible.length < 2) return { ...s, phase: 'FINISHED', deadline: now };
  return {
    ...s,
    round: s.round + 1,
    phase: 'PREP',
    duelistIds: pickDuelists(eligible, s.duelCounts, s.duelistIds, rng),
    moves: {},
    claims: {},
    ready: {},
    bets: {},
    deadline: now + prepSec * 1000,
  };
};
