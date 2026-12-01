/**
 * Pure rules for "حمى الدهب" (Gold Rush): a sealed-bid auction where everyone holds a private hint
 * about the mine's value — and one random player's hint is fake (nobody knows whose).
 *
 * Round flow: SCOUT (read your hint, give a public signal, lies allowed)
 *          -> BID (sealed bid 0..your gold)
 *          -> REVEAL (value, all bids, the fake hint) -> next mine ... -> FINISHED (ranked by gold)
 */

export const GOLD_START = 100;
export const GOLD_MIN_PLAYERS = 3;
export const GOLD_MAX_MINES = 8;
export const GOLD_VALUE_MIN = 10;
export const GOLD_VALUE_MAX = 100;

export type GoldPhase = 'SCOUT' | 'BID' | 'REVEAL' | 'FINISHED';
export type GoldSignal = 'rich' | 'poor' | 'unsure';
export const GOLD_SIGNALS: GoldSignal[] = ['rich', 'poor', 'unsure'];

export type GoldHint =
  | { kind: 'above'; n: number } // value > n
  | { kind: 'below'; n: number } // value < n
  | { kind: 'between'; lo: number; hi: number } // lo <= value <= hi
  | { kind: 'ends'; digit: 0 | 5 }; // value ends with digit

export interface GoldBid {
  amount: number;
  at: number;
}

export interface GoldResult {
  round: number;
  value: number;
  bids: Record<string, number>;
  winnerId: string | null;
  price: number;
  profit: number;
  fakeHolderId: string;
  hints: Record<string, GoldHint>;
  signals: Record<string, GoldSignal>;
  deltas: Record<string, number>;
}

export interface GoldState {
  gameType: 'gold';
  round: number;
  totalRounds: number;
  phase: GoldPhase;
  playerIds: string[];
  gold: Record<string, number>;
  mineValue: number;
  hints: Record<string, GoldHint>;
  fakeHolderId: string;
  signals: Record<string, GoldSignal>;
  bids: Record<string, GoldBid>;
  deadline: number;
  history: GoldResult[];
}

type Rng = () => number;

const step5 = (min: number, max: number, rng: Rng) => 5 * (Math.floor(min / 5) + Math.floor(rng() * (Math.floor(max / 5) - Math.floor(min / 5) + 1)));

export const totalMinesFor = (rounds: number) => Math.min(GOLD_MAX_MINES, Math.max(3, rounds));

export const randomMineValue = (rng: Rng = Math.random) => step5(GOLD_VALUE_MIN, GOLD_VALUE_MAX, rng);

/** Is the hint true for this value? */
export const hintHolds = (h: GoldHint, value: number): boolean => {
  switch (h.kind) {
    case 'above':
      return value > h.n;
    case 'below':
      return value < h.n;
    case 'between':
      return value >= h.lo && value <= h.hi;
    case 'ends':
      return value % 10 === h.digit;
  }
};

const KINDS: GoldHint['kind'][] = ['above', 'below', 'between', 'ends'];
const ALL_VALUES = Array.from({ length: (GOLD_VALUE_MAX - GOLD_VALUE_MIN) / 5 + 1 }, (_, i) => GOLD_VALUE_MIN + i * 5);

/**
 * A hint is plausible when some possible mine values satisfy it and some don't — so it carries
 * information and a fake hint can't give itself away (no "أكبر من 100" or "أقل من 115").
 */
export const isPlausible = (h: GoldHint) => ALL_VALUES.some((v) => hintHolds(h, v)) && ALL_VALUES.some((v) => !hintHolds(h, v));

/** Candidate hint near the value (tighter hints are more useful / more tempting). */
const candidate = (value: number, rng: Rng): GoldHint => {
  const kind = KINDS[Math.floor(rng() * KINDS.length)];
  const offset = step5(0, 30, rng);
  if (kind === 'above') return { kind, n: value + (rng() < 0.5 ? -offset : offset) };
  if (kind === 'below') return { kind, n: value + (rng() < 0.5 ? -offset : offset) };
  if (kind === 'between') {
    const lo = value - step5(0, 60, rng);
    return { kind, lo, hi: lo + 30 };
  }
  return { kind: 'ends', digit: rng() < 0.5 ? 0 : 5 };
};

const pickHint = (value: number, wantTrue: boolean, rng: Rng): GoldHint => {
  for (let i = 0; i < 200; i++) {
    const h = candidate(value, rng);
    if (hintHolds(h, value) === wantTrue && isPlausible(h)) return h;
  }
  // "ends with" is always plausible and can be made true or false for any value
  const real: 0 | 5 = value % 10 === 0 ? 0 : 5;
  return { kind: 'ends', digit: wantTrue ? real : real === 0 ? 5 : 0 };
};

export const trueHint = (value: number, rng: Rng = Math.random): GoldHint => pickHint(value, true, rng);

export const falseHint = (value: number, rng: Rng = Math.random): GoldHint => pickHint(value, false, rng);

export const dealMine = (playerIds: string[], rng: Rng = Math.random) => {
  const mineValue = randomMineValue(rng);
  const fakeHolderId = playerIds[Math.floor(rng() * playerIds.length)];
  const hints = Object.fromEntries(playerIds.map((id) => [id, id === fakeHolderId ? falseHint(mineValue, rng) : trueHint(mineValue, rng)]));
  return { mineValue, fakeHolderId, hints };
};

export const createGoldGame = (playerIds: string[], totalRounds: number, scoutSec: number, now: number = Date.now(), rng: Rng = Math.random): GoldState => ({
  gameType: 'gold',
  round: 1,
  totalRounds,
  phase: 'SCOUT',
  playerIds: [...playerIds],
  gold: Object.fromEntries(playerIds.map((id) => [id, GOLD_START])),
  ...dealMine(playerIds, rng),
  signals: {},
  bids: {},
  deadline: now + scoutSec * 1000,
  history: [],
});

export const canSignal = (s: GoldState, id: string, signal: string) =>
  s.phase === 'SCOUT' && s.playerIds.includes(id) && (GOLD_SIGNALS as string[]).includes(signal);

export const giveSignal = (s: GoldState, id: string, signal: GoldSignal): GoldState => ({ ...s, signals: { ...s.signals, [id]: signal } });

export const startBidding = (s: GoldState, bidSec: number, now: number = Date.now()): GoldState => ({
  ...s,
  phase: 'BID',
  bids: {},
  deadline: now + bidSec * 1000,
});

export const canBid = (s: GoldState, id: string, amount: number) =>
  s.phase === 'BID' && s.playerIds.includes(id) && Number.isInteger(amount) && amount >= 0 && amount <= (s.gold[id] ?? 0);

export const placeBid = (s: GoldState, id: string, amount: number, now: number = Date.now()): GoldState => ({
  ...s,
  bids: { ...s.bids, [id]: { amount, at: s.bids[id]?.amount === amount ? s.bids[id].at : now } },
});

export const allActed = (done: Record<string, unknown>, ids: string[]) => ids.length > 0 && ids.every((id) => done[id] !== undefined);

/** Highest bid wins (earliest on a tie); a zero bid never wins. */
export const auctionWinner = (bids: Record<string, GoldBid>): string | null => {
  const entries = Object.entries(bids).filter(([, b]) => b.amount > 0);
  if (!entries.length) return null;
  entries.sort((x, y) => y[1].amount - x[1].amount || x[1].at - y[1].at);
  return entries[0][0];
};

/** BID -> REVEAL: the winner pays their bid and digs up the mine's value. */
export const reveal = (s: GoldState, revealSec: number, now: number = Date.now()): GoldState => {
  const winnerId = auctionWinner(s.bids);
  const price = winnerId ? s.bids[winnerId].amount : 0;
  const profit = winnerId ? s.mineValue - price : 0;
  const gold = { ...s.gold };
  const deltas: Record<string, number> = {};
  if (winnerId) {
    gold[winnerId] = (gold[winnerId] ?? 0) + profit;
    deltas[winnerId] = profit;
  }
  const result: GoldResult = {
    round: s.round,
    value: s.mineValue,
    bids: Object.fromEntries(Object.entries(s.bids).map(([id, b]) => [id, b.amount])),
    winnerId,
    price,
    profit,
    fakeHolderId: s.fakeHolderId,
    hints: { ...s.hints },
    signals: { ...s.signals },
    deltas,
  };
  return { ...s, phase: 'REVEAL', gold, history: [...s.history, result], deadline: now + revealSec * 1000 };
};

/** REVEAL -> next mine (SCOUT), or FINISHED. */
export const nextMine = (s: GoldState, scoutSec: number, now: number = Date.now(), rng: Rng = Math.random): GoldState => {
  if (s.round >= s.totalRounds) return { ...s, phase: 'FINISHED', deadline: now };
  return {
    ...s,
    round: s.round + 1,
    phase: 'SCOUT',
    ...dealMine(s.playerIds, rng),
    signals: {},
    bids: {},
    deadline: now + scoutSec * 1000,
  };
};

/** Rough value estimate from a hint (used by bots). */
export const estimateFromHint = (h: GoldHint): number => {
  switch (h.kind) {
    case 'above':
      return Math.min(GOLD_VALUE_MAX, h.n + 20);
    case 'below':
      return Math.max(GOLD_VALUE_MIN, h.n - 20);
    case 'between':
      return (h.lo + h.hi) / 2;
    case 'ends':
      return 55;
  }
};
