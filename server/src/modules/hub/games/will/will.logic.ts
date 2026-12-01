/**
 * Pure rules for "الوصية" (The Rancher's Will): find the secret heir from clues about public facts
 * (names, seats, host). Everyone gets a TRUE clue except the heir, who picks one of three FAKE clues
 * to read out and frame someone else.
 *
 * Will flow: CLUE (round 1) -> CLUE (round 2) -> VOTE -> RESULT -> next will ... -> FINISHED
 */

export const WILL_MIN_PLAYERS = 4;
export const WILL_CLUE_ROUNDS = 2;
export const WILL_FAKE_OPTIONS = 3;
export const WILL_POINTS = { correctVote: 100, heirPerWrongVote: 50, heirEscaped: 150 };

export type WillPhase = 'CLUE' | 'VOTE' | 'RESULT' | 'FINISHED';

export type Clue =
  | { kind: 'notPlayer'; playerId: string }
  | { kind: 'neighbor'; playerId: string }
  | { kind: 'nameHas'; letter: string }
  | { kind: 'nameLonger'; n: number }
  | { kind: 'nameShorterEq'; n: number }
  | { kind: 'isHost'; value: boolean };

export interface WillContext {
  /** seating order around the table */
  order: string[];
  names: Record<string, string>;
  hostId: string;
}

export interface SharedClue {
  by: string;
  clueRound: number;
  clue: Clue;
}

export interface WillResult {
  round: number;
  heirId: string;
  shared: SharedClue[];
  votes: Record<string, string>;
  correctVoters: string[];
  points: Record<string, number>;
}

export interface WillState {
  gameType: 'will';
  round: number; // will number
  totalRounds: number;
  clueRound: number;
  phase: WillPhase;
  ctx: WillContext;
  heirId: string;
  /** this clue round: the true clue of each non-heir */
  privateClues: Record<string, Clue>;
  /** this clue round: the heir's fake choices */
  heirOptions: Clue[];
  shared: SharedClue[];
  sharedThisRound: Record<string, boolean>;
  votes: Record<string, string>;
  deadline: number;
  history: WillResult[];
}

type Rng = () => number;

/* ------------------------------------------------------------------ */
/* Clue evaluation                                                     */
/* ------------------------------------------------------------------ */

const lettersOf = (name: string) =>
  new Set(
    [...name.toLowerCase()].filter((ch) => /\p{L}/u.test(ch))
  );
export const nameLength = (name: string) => [...name].filter((ch) => /\p{L}/u.test(ch)).length;

export const areNeighbors = (order: string[], a: string, b: string) => {
  const n = order.length;
  const i = order.indexOf(a);
  const j = order.indexOf(b);
  if (i < 0 || j < 0 || a === b || n < 3) return false;
  return (i + 1) % n === j || (j + 1) % n === i;
};

/** Does `candidateId` fit the clue? */
export const fits = (clue: Clue, candidateId: string, ctx: WillContext): boolean => {
  const name = ctx.names[candidateId] ?? '';
  switch (clue.kind) {
    case 'notPlayer':
      return candidateId !== clue.playerId;
    case 'neighbor':
      return areNeighbors(ctx.order, candidateId, clue.playerId);
    case 'nameHas':
      return lettersOf(name).has(clue.letter);
    case 'nameLonger':
      return nameLength(name) > clue.n;
    case 'nameShorterEq':
      return nameLength(name) <= clue.n;
    case 'isHost':
      return (candidateId === ctx.hostId) === clue.value;
  }
};

export const matching = (clue: Clue, ctx: WillContext) => ctx.order.filter((id) => fits(clue, id, ctx));

const sameClue = (a: Clue, b: Clue) => JSON.stringify(a) === JSON.stringify(b);

/** Every clue that can be stated about this table. */
export const allClues = (ctx: WillContext): Clue[] => {
  const clues: Clue[] = [];
  for (const id of ctx.order) {
    clues.push({ kind: 'notPlayer', playerId: id });
    clues.push({ kind: 'neighbor', playerId: id });
  }
  const letters = new Set<string>();
  ctx.order.forEach((id) => lettersOf(ctx.names[id] ?? '').forEach((l) => letters.add(l)));
  letters.forEach((letter) => clues.push({ kind: 'nameHas', letter }));
  const lengths = [...new Set(ctx.order.map((id) => nameLength(ctx.names[id] ?? '')))];
  for (const len of lengths) {
    clues.push({ kind: 'nameLonger', n: len });
    clues.push({ kind: 'nameShorterEq', n: len });
  }
  clues.push({ kind: 'isHost', value: true }, { kind: 'isHost', value: false });
  return clues;
};

const pick = <T,>(items: T[], rng: Rng) => items[Math.floor(rng() * items.length)];

/**
 * A true clue about the heir. Prefers clues that fit 2..n-2 players (useful but not a giveaway),
 * avoiding clues already handed out.
 */
export const trueClue = (heirId: string, ctx: WillContext, used: Clue[], rng: Rng = Math.random): Clue => {
  const n = ctx.order.length;
  const valid = allClues(ctx).filter((c) => fits(c, heirId, ctx) && !used.some((u) => sameClue(u, c)));
  const count = (c: Clue) => matching(c, ctx).length;
  const good = valid.filter((c) => count(c) >= 2 && count(c) <= Math.max(2, n - 2));
  const ok = valid.filter((c) => count(c) >= 2);
  return pick(good.length ? good : ok.length ? ok : valid.length ? valid : [{ kind: 'notPlayer', playerId: ctx.order.find((id) => id !== heirId)! }], rng);
};

/** Fake clues for the heir: false about the heir, true about at least one other player. */
export const fakeOptions = (heirId: string, ctx: WillContext, rng: Rng = Math.random, k = WILL_FAKE_OPTIONS): Clue[] => {
  const valid = allClues(ctx).filter((c) => !fits(c, heirId, ctx) && matching(c, ctx).length >= 1);
  const out: Clue[] = [];
  const pool = [...valid];
  while (out.length < k && pool.length) {
    const i = Math.floor(rng() * pool.length);
    out.push(pool.splice(i, 1)[0]);
  }
  return out;
};

/* ------------------------------------------------------------------ */
/* State machine                                                       */
/* ------------------------------------------------------------------ */

const dealClueRound = (s: Pick<WillState, 'heirId' | 'ctx' | 'shared'>, rng: Rng) => {
  const used = s.shared.map((x) => x.clue);
  const privateClues: Record<string, Clue> = {};
  for (const id of s.ctx.order) {
    if (id === s.heirId) continue;
    const c = trueClue(s.heirId, s.ctx, [...used, ...Object.values(privateClues)], rng);
    privateClues[id] = c;
  }
  return { privateClues, heirOptions: fakeOptions(s.heirId, s.ctx, rng) };
};

export const totalWillsFor = (rounds: number) => Math.min(4, Math.max(2, Math.ceil(rounds / 2)));

export const newWill = (ctx: WillContext, round: number, totalRounds: number, history: WillResult[], clueSec: number, now: number, rng: Rng = Math.random): WillState => {
  const heirId = pick(ctx.order, rng);
  const base = { heirId, ctx, shared: [] as SharedClue[] };
  return {
    gameType: 'will',
    round,
    totalRounds,
    clueRound: 1,
    phase: 'CLUE',
    ctx,
    heirId,
    ...dealClueRound(base, rng),
    shared: [],
    sharedThisRound: {},
    votes: {},
    deadline: now + clueSec * 1000,
    history,
  };
};

export const createWillGame = (ctx: WillContext, totalRounds: number, clueSec: number, now: number = Date.now(), rng: Rng = Math.random) =>
  newWill(ctx, 1, totalRounds, [], clueSec, now, rng);

/** CLUE: read your clue to the table (the heir picks one of their fake options). */
export const canShare = (s: WillState, id: string, optionIndex?: number) => {
  if (s.phase !== 'CLUE' || !s.ctx.order.includes(id) || s.sharedThisRound[id]) return false;
  if (id === s.heirId) return Number.isInteger(optionIndex) && optionIndex! >= 0 && optionIndex! < s.heirOptions.length;
  return !!s.privateClues[id];
};

export const share = (s: WillState, id: string, optionIndex = 0): WillState => {
  const clue = id === s.heirId ? s.heirOptions[optionIndex] : s.privateClues[id];
  return {
    ...s,
    shared: [...s.shared, { by: id, clueRound: s.clueRound, clue }],
    sharedThisRound: { ...s.sharedThisRound, [id]: true },
  };
};

export const allShared = (s: WillState) => s.ctx.order.every((id) => s.sharedThisRound[id]);

/** End of a clue round: auto-share for anyone who didn't, then next clue round or VOTE. */
export const endClueRound = (s: WillState, clueSec: number, voteSec: number, now: number = Date.now(), rng: Rng = Math.random): WillState => {
  let u = s;
  for (const id of s.ctx.order) {
    if (!u.sharedThisRound[id]) u = share(u, id, id === s.heirId ? Math.floor(rng() * Math.max(1, s.heirOptions.length)) : 0);
  }
  if (u.clueRound < WILL_CLUE_ROUNDS) {
    return { ...u, clueRound: u.clueRound + 1, ...dealClueRound(u, rng), sharedThisRound: {}, deadline: now + clueSec * 1000 };
  }
  return { ...u, phase: 'VOTE', votes: {}, deadline: now + voteSec * 1000 };
};

export const canVote = (s: WillState, voter: string, target: string) =>
  s.phase === 'VOTE' && s.ctx.order.includes(voter) && s.ctx.order.includes(target) && voter !== target;

export const vote = (s: WillState, voter: string, target: string): WillState => ({ ...s, votes: { ...s.votes, [voter]: target } });

export const allVoted = (s: WillState) => s.ctx.order.every((id) => s.votes[id]);

/** VOTE -> RESULT */
export const revealHeir = (s: WillState, resultSec: number, now: number = Date.now()): WillState => {
  const voters = s.ctx.order.filter((id) => id !== s.heirId);
  const correctVoters = voters.filter((id) => s.votes[id] === s.heirId);
  const wrong = voters.length - correctVoters.length;
  const points: Record<string, number> = {};
  correctVoters.forEach((id) => (points[id] = WILL_POINTS.correctVote));
  let heirPts = wrong * WILL_POINTS.heirPerWrongVote;
  if (correctVoters.length < voters.length / 2) heirPts += WILL_POINTS.heirEscaped;
  if (heirPts) points[s.heirId] = heirPts;
  const result: WillResult = { round: s.round, heirId: s.heirId, shared: s.shared, votes: { ...s.votes }, correctVoters, points };
  return { ...s, phase: 'RESULT', history: [...s.history, result], deadline: now + resultSec * 1000 };
};

/** RESULT -> next will, or FINISHED */
export const nextWill = (s: WillState, clueSec: number, now: number = Date.now(), rng: Rng = Math.random): WillState =>
  s.round >= s.totalRounds ? { ...s, phase: 'FINISHED', deadline: now } : newWill(s.ctx, s.round + 1, s.totalRounds, s.history, clueSec, now, rng);

/** Players who fit the most public clues (used by bots to vote). */
export const primeSuspects =(s: WillState, exclude: string): string[] => {
  const scores = s.ctx.order
    .filter((id) => id !== exclude)
    .map((id) => [id, s.shared.filter((x) => fits(x.clue, id, s.ctx)).length] as const);
  const best = Math.max(...scores.map(([, n]) => n));
  return scores.filter(([, n]) => n === best).map(([id]) => id);
};
