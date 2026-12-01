/**
 * Pure game logic for "ادي الولاعة" (no DB / sockets).
 *
 * The lighter starts with the host. The holder gets a prompt ("ادي الولاعة لشخص ...") and gives
 * the lighter to a friend, who becomes the next holder. After the last pass everyone gets a Wrap:
 * the full chain of passes and a few fun awards.
 */

export const LIGHTER_PASSED_SEC = 4;
export const LIGHTER_MAX_TURNS = 40;

export type LighterPhase = 'HOLDING' | 'PASSED' | 'FINISHED';

export interface LighterPass {
  turn: number;
  fromId: string;
  toId: string;
  promptIndex: number;
  /** true when the timer ran out and the lighter went to someone at random */
  random: boolean;
}

export interface LighterState {
  gameType: 'lighter';
  turn: number;
  totalTurns: number;
  phase: LighterPhase;
  holderId: string;
  promptIndex: number;
  usedPromptIndexes: number[];
  deadline: number;
  turnSec: number;
  history: LighterPass[];
}

export interface LighterWrap {
  /** playerId -> times they received the lighter */
  receivedCounts: Record<string, number>;
  /** players who received it the most (ties included) */
  topReceiverIds: string[];
  /** the two players who passed it between each other the most (either direction) */
  closestPair: { aId: string; bId: string; count: number } | null;
  /** players who never received the lighter */
  neverReceivedIds: string[];
}

/** Number of passes for a game: rounds x players, at least 3, capped. */
export const totalTurnsFor = (rounds: number, playerCount: number) =>
  Math.min(LIGHTER_MAX_TURNS, Math.max(3, rounds * Math.max(1, playerCount)));

export const pickPromptIndex = (used: number[], count: number, rng: () => number = Math.random): number => {
  const usedSet = new Set(used);
  const all = Array.from({ length: count }, (_, i) => i);
  const fresh = all.filter((i) => !usedSet.has(i));
  const pool = fresh.length > 0 ? fresh : all;
  return pool[Math.floor(rng() * pool.length)];
};

export const createGame = (
  hostPlayerId: string,
  totalTurns: number,
  turnSec: number,
  promptCount: number,
  now: number = Date.now(),
  rng: () => number = Math.random
): LighterState => {
  const promptIndex = pickPromptIndex([], promptCount, rng);
  return {
    gameType: 'lighter',
    turn: 1,
    totalTurns,
    phase: 'HOLDING',
    holderId: hostPlayerId,
    promptIndex,
    usedPromptIndexes: [promptIndex],
    deadline: now + turnSec * 1000,
    turnSec,
    history: [],
  };
};

/** Can `fromId` (the holder) give the lighter to `toId`? */
export const canPass = (state: LighterState, fromId: string, toId: string, activeIds: string[]) =>
  state.phase === 'HOLDING' && fromId === state.holderId && toId !== fromId && activeIds.includes(toId);

/** A random receiver other than the holder (used when the timer runs out, and by bots). */
export const randomReceiver = (state: LighterState, activeIds: string[], rng: () => number = Math.random) => {
  const options = activeIds.filter((id) => id !== state.holderId);
  return options.length ? options[Math.floor(rng() * options.length)] : null;
};

/** HOLDING -> PASSED: records the pass; the receiver becomes the holder. */
export const passLighter = (state: LighterState, toId: string, random: boolean, now: number = Date.now()): LighterState => ({
  ...state,
  phase: 'PASSED',
  holderId: toId,
  deadline: now + LIGHTER_PASSED_SEC * 1000,
  history: [...state.history, { turn: state.turn, fromId: state.holderId, toId, promptIndex: state.promptIndex, random }],
});

/** PASSED -> next HOLDING turn (new prompt for the new holder), or FINISHED after the last pass. */
export const nextTurn = (
  state: LighterState,
  promptCount: number,
  now: number = Date.now(),
  rng: () => number = Math.random
): LighterState => {
  if (state.turn >= state.totalTurns) return { ...state, phase: 'FINISHED', deadline: now };
  const promptIndex = pickPromptIndex(state.usedPromptIndexes, promptCount, rng);
  return {
    ...state,
    turn: state.turn + 1,
    phase: 'HOLDING',
    promptIndex,
    usedPromptIndexes: [...state.usedPromptIndexes, promptIndex],
    deadline: now + state.turnSec * 1000,
  };
};

export const computeWrap = (history: LighterPass[], playerIds: string[]): LighterWrap => {
  const receivedCounts: Record<string, number> = Object.fromEntries(playerIds.map((id) => [id, 0]));
  const pairs = new Map<string, { aId: string; bId: string; count: number }>();
  for (const p of history) {
    receivedCounts[p.toId] = (receivedCounts[p.toId] ?? 0) + 1;
    const [aId, bId] = [p.fromId, p.toId].sort();
    const key = `${aId}|${bId}`;
    const entry = pairs.get(key) ?? { aId, bId, count: 0 };
    entry.count++;
    pairs.set(key, entry);
  }
  const max = Math.max(0, ...Object.values(receivedCounts));
  const topReceiverIds = max > 0 ? Object.keys(receivedCounts).filter((id) => receivedCounts[id] === max) : [];
  const bestPair = [...pairs.values()].sort((x, y) => y.count - x.count)[0];
  return {
    receivedCounts,
    topReceiverIds,
    closestPair: bestPair && bestPair.count >= 2 ? bestPair : null,
    neverReceivedIds: playerIds.filter((id) => (receivedCounts[id] ?? 0) === 0),
  };
};
