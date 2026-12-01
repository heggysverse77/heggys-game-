/**
 * Pure rules for "عصابة السطو الكبير" (The Big Heist): a heist crew with hidden snitches and secret specialties.
 *
 * Night flow:
 *   PROPOSE  (the boss picks a crew of the night's size)
 *   APPROVE  (everyone votes yes/no in public; a rejection passes the boss role on; 3 rejections in a night = alarm)
 *   HEIST    (crew members secretly play a number card; the forger may flip theirs once: v -> 10 - v)
 *   REVEAL   (sorted values + total are public; the expert may peek once at one crew member's card)
 *   VOTE     (only after a failed heist: accuse someone or skip; the guard may protect one player once)
 *   NIGHT_END -> next night ... -> FINISHED
 *
 * Gang wins with 3 heists or by jailing every snitch. Snitches win with 3 alarms or when the nights run out.
 */

export const VAULT_NIGHTS = 5;
export const VAULT_HAND_SIZE = 6;
export const VAULT_WIN_HEISTS = 3;
export const VAULT_LOSE_ALARMS = 3;
export const VAULT_MAX_REJECTIONS = 3;
export const VAULT_MIN_PLAYERS = 4;

export const VAULT_POINTS = {
  heistSuccessPerGangMember: 100,
  heistFailPerSnitch: 150,
  correctVote: 100,
  wrongAccusationPerSnitch: 100,
  winningSide: 200,
};

export const VAULT_SUITS = ['♠', '♥', '♦', '♣'] as const;

export type VaultRole = 'expert' | 'forger' | 'guard' | 'member' | 'snitch';
export const GANG_ROLE_ORDER: VaultRole[] = ['expert', 'forger', 'guard', 'member', 'expert', 'member', 'guard', 'member'];

export type VaultPhase = 'PROPOSE' | 'APPROVE' | 'HEIST' | 'REVEAL' | 'VOTE' | 'NIGHT_END' | 'FINISHED';

export interface VaultCard {
  id: string;
  value: number; // 1..9 (1 shows as A)
  suit: (typeof VAULT_SUITS)[number];
}

export interface VaultTarget {
  min: number;
  max: number;
}

export interface VaultPlay {
  cardId: string;
  forged: boolean;
}

export interface VaultProposal {
  bossId: string;
  crew: string[];
  approvals: Record<string, boolean>;
  approved: boolean;
}

export interface VaultNightResult {
  night: number;
  target: VaultTarget;
  bossId: string | null;
  crew: string[];
  proposals: VaultProposal[];
  /** 3 crews rejected: no heist, automatic alarm */
  autoFail: boolean;
  /** effective played values, sorted (who played what stays secret) */
  playedValues: number[];
  total: number;
  success: boolean;
  votes: Record<string, string>;
  protectedId: string | null;
  accusedId: string | null;
  accusedWasSnitch: boolean | null;
  points: Record<string, number>;
}

export type VaultWinner = 'gang' | 'snitch';

export interface VaultPeek {
  targetId: string;
  value: number;
  forged: boolean;
}

export interface VaultState {
  gameType: 'vault';
  round: number; // night number
  totalRounds: number;
  phase: VaultPhase;
  playerIds: string[];
  roles: Record<string, VaultRole>;
  snitchIds: string[];
  jailed: string[];
  hands: Record<string, VaultCard[]>;
  crewSize: number;
  target: VaultTarget;
  bossId: string;
  rejections: number;
  proposals: VaultProposal[];
  crew: string[];
  approvals: Record<string, boolean>;
  plays: Record<string, VaultPlay>;
  usedAbilities: string[];
  /** expertId -> what they saw (this night only) */
  peeks: Record<string, VaultPeek>;
  protectedId: string | null;
  votes: Record<string, string>;
  successes: number;
  alarms: number;
  deadline: number;
  history: VaultNightResult[];
  winner: VaultWinner | null;
  winReason: string | null;
}

type Rng = () => number;

const randInt = (min: number, max: number, rng: Rng) => min + Math.floor(rng() * (max - min + 1));
const shuffle = <T,>(arr: T[], rng: Rng) => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

let cardSeq = 0;
export const drawCard = (playerId: string, rng: Rng = Math.random): VaultCard => ({
  id: `${playerId.slice(0, 8)}-${++cardSeq}-${Math.floor(rng() * 1e6)}`,
  value: randInt(1, 9, rng),
  suit: VAULT_SUITS[randInt(0, 3, rng)],
});

export const dealHand = (playerId: string, rng: Rng = Math.random): VaultCard[] =>
  Array.from({ length: VAULT_HAND_SIZE }, () => drawCard(playerId, rng));

export const snitchCountFor = (players: number) => (players >= 6 ? 2 : 1);

/** Crew size for a night: grows with the table, alternating small/large nights. */
export const crewSizeFor = (players: number, night: number) => {
  const base = players <= 5 ? 2 : players <= 7 ? 3 : 4;
  const bump = [0, 1, 0, 1, 1][(night - 1) % 5];
  return Math.min(players - 1, base + bump);
};

/** Target range for a crew of k: around 5 per card. */
export const makeTarget = (crewSize: number, rng: Rng = Math.random): VaultTarget => {
  const width = crewSize <= 2 ? 3 : crewSize <= 3 ? 4 : 5;
  const mid = 5 * crewSize + randInt(-crewSize, crewSize, rng);
  const min = Math.max(crewSize, mid - Math.floor(width / 2));
  return { min, max: min + width };
};

export const assignRoles = (playerIds: string[], rng: Rng = Math.random) => {
  const order = shuffle(playerIds, rng);
  const snitchIds = order.slice(0, snitchCountFor(playerIds.length));
  const roles: Record<string, VaultRole> = {};
  snitchIds.forEach((id) => (roles[id] = 'snitch'));
  order.slice(snitchIds.length).forEach((id, i) => (roles[id] = GANG_ROLE_ORDER[i % GANG_ROLE_ORDER.length]));
  return { roles, snitchIds };
};

/** Public: how many of each specialty are at the table (lets snitches bluff a role). */
export const roleCounts = (roles: Record<string, VaultRole>) => {
  const counts: Partial<Record<VaultRole, number>> = {};
  Object.values(roles).forEach((r) => (counts[r] = (counts[r] ?? 0) + 1));
  return counts;
};

export const activeIds = (s: VaultState) => s.playerIds.filter((id) => !s.jailed.includes(id));
const isActive = (s: VaultState, id: string) => s.playerIds.includes(id) && !s.jailed.includes(id);

/** Next active player after `fromId` in seat order. */
export const nextBoss = (s: VaultState, fromId: string) => {
  const n = s.playerIds.length;
  const start = s.playerIds.indexOf(fromId);
  for (let i = 1; i <= n; i++) {
    const id = s.playerIds[(start + i) % n];
    if (!s.jailed.includes(id)) return id;
  }
  return fromId;
};

export const createVaultGame = (
  playerIds: string[],
  proposeSec: number,
  now: number = Date.now(),
  rng: Rng = Math.random
): VaultState => {
  const { roles, snitchIds } = assignRoles(playerIds, rng);
  const crewSize = crewSizeFor(playerIds.length, 1);
  return {
    gameType: 'vault',
    round: 1,
    totalRounds: VAULT_NIGHTS,
    phase: 'PROPOSE',
    playerIds: [...playerIds],
    roles,
    snitchIds,
    jailed: [],
    hands: Object.fromEntries(playerIds.map((id) => [id, dealHand(id, rng)])),
    crewSize,
    target: makeTarget(crewSize, rng),
    bossId: playerIds[Math.floor(rng() * playerIds.length)],
    rejections: 0,
    proposals: [],
    crew: [],
    approvals: {},
    plays: {},
    usedAbilities: [],
    peeks: {},
    protectedId: null,
    votes: {},
    successes: 0,
    alarms: 0,
    deadline: now + proposeSec * 1000,
    history: [],
    winner: null,
    winReason: null,
  };
};

/* ---------------- PROPOSE ---------------- */

export const canPropose = (s: VaultState, bossId: string, crew: string[]) =>
  s.phase === 'PROPOSE' &&
  bossId === s.bossId &&
  Array.isArray(crew) &&
  crew.length === Math.min(s.crewSize, activeIds(s).length) &&
  new Set(crew).size === crew.length &&
  crew.every((id) => isActive(s, id));

export const propose = (s: VaultState, crew: string[], approveSec: number, now: number = Date.now()): VaultState => ({
  ...s,
  phase: 'APPROVE',
  crew: [...crew],
  approvals: {},
  deadline: now + approveSec * 1000,
});

/** Timeout: the boss takes themself plus random players. */
export const autoCrew = (s: VaultState, rng: Rng = Math.random) => {
  const size = Math.min(s.crewSize, activeIds(s).length);
  const others = shuffle(activeIds(s).filter((id) => id !== s.bossId), rng);
  return [s.bossId, ...others].slice(0, size);
};

/* ---------------- APPROVE ---------------- */

export const canApprove = (s: VaultState, id: string) => s.phase === 'APPROVE' && isActive(s, id) && s.approvals[id] === undefined;

export const approve = (s: VaultState, id: string, yes: boolean): VaultState => ({ ...s, approvals: { ...s.approvals, [id]: !!yes } });

/**
 * Closes the approval vote (silence counts as yes). Approved -> HEIST.
 * Rejected -> boss passes on; the 3rd rejection of a night is an automatic alarm.
 */
export const resolveApproval = (
  s: VaultState,
  secs: { propose: number; heist: number; result: number },
  now: number = Date.now(),
  rng: Rng = Math.random
): VaultState => {
  const ids = activeIds(s);
  const approvals = Object.fromEntries(ids.map((id) => [id, s.approvals[id] ?? true]));
  const yes = Object.values(approvals).filter(Boolean).length;
  const approved = yes > ids.length / 2;
  const record: VaultProposal = { bossId: s.bossId, crew: s.crew, approvals, approved };
  const proposals = [...s.proposals, record];

  if (approved) return { ...s, phase: 'HEIST', approvals, proposals, plays: {}, deadline: now + secs.heist * 1000 };

  const rejections = s.rejections + 1;
  const base = { ...s, approvals, proposals, rejections };
  if (rejections >= VAULT_MAX_REJECTIONS) return endNight({ ...base, crew: [] }, secs.result, now, rng, true);
  return { ...base, phase: 'PROPOSE', bossId: nextBoss(s, s.bossId), crew: [], approvals: {}, deadline: now + secs.propose * 1000 };
};

/* ---------------- HEIST ---------------- */

export const canUseAbility = (s: VaultState, id: string, role: VaultRole) => s.roles[id] === role && !s.usedAbilities.includes(id);

export const canPlay = (s: VaultState, id: string, cardId: string, forged = false) =>
  s.phase === 'HEIST' &&
  s.crew.includes(id) &&
  !s.plays[id] &&
  (s.hands[id] ?? []).some((c) => c.id === cardId) &&
  (!forged || canUseAbility(s, id, 'forger'));

export const playCard = (s: VaultState, id: string, cardId: string, forged = false): VaultState => ({
  ...s,
  plays: { ...s.plays, [id]: { cardId, forged } },
  usedAbilities: forged ? [...s.usedAbilities, id] : s.usedAbilities,
});

/** Timeout: missing crew members play a random card. */
export const autoPlayMissing = (s: VaultState, rng: Rng = Math.random): VaultState => {
  const plays = { ...s.plays };
  for (const id of s.crew) {
    if (plays[id]) continue;
    const hand = s.hands[id] ?? [];
    if (hand.length) plays[id] = { cardId: hand[Math.floor(rng() * hand.length)].id, forged: false };
  }
  return { ...s, plays };
};

export const effectiveValue = (value: number, forged: boolean) => (forged ? 10 - value : value);

export const playedValueOf = (s: VaultState, id: string): number | null => {
  const p = s.plays[id];
  const card = p && s.hands[id]?.find((c) => c.id === p.cardId);
  return card ? effectiveValue(card.value, p.forged) : null;
};

export const playedValues = (s: VaultState) =>
  s.crew
    .map((id) => playedValueOf(s, id))
    .filter((v): v is number => v !== null)
    .sort((a, b) => a - b);

export const totalOf = (s: VaultState) => playedValues(s).reduce((a, b) => a + b, 0);

export const isSuccess = (s: VaultState) => {
  const t = totalOf(s);
  return s.crew.length > 0 && t >= s.target.min && t <= s.target.max;
};

export const revealHeist = (s: VaultState, revealSec: number, now: number = Date.now()): VaultState => ({
  ...s,
  phase: 'REVEAL',
  deadline: now + revealSec * 1000,
});

/* ---------------- REVEAL (expert peek) ---------------- */

export const canPeek = (s: VaultState, id: string, targetId: string) =>
  s.phase === 'REVEAL' && isActive(s, id) && canUseAbility(s, id, 'expert') && s.crew.includes(targetId) && targetId !== id;

export const peek = (s: VaultState, id: string, targetId: string): VaultState => ({
  ...s,
  usedAbilities: [...s.usedAbilities, id],
  peeks: { ...s.peeks, [id]: { targetId, value: playedValueOf(s, targetId) ?? 0, forged: !!s.plays[targetId]?.forged } },
});

/** REVEAL -> VOTE (failed heist) or straight to NIGHT_END (success). */
export const afterReveal = (s: VaultState, voteSec: number, resultSec: number, now: number = Date.now(), rng: Rng = Math.random): VaultState =>
  isSuccess(s) ? endNight(s, resultSec, now, rng) : { ...s, phase: 'VOTE', votes: {}, protectedId: null, deadline: now + voteSec * 1000 };

/* ---------------- VOTE (guard protect) ---------------- */

export const canGuard = (s: VaultState, id: string, targetId: string) =>
  s.phase === 'VOTE' && isActive(s, id) && canUseAbility(s, id, 'guard') && s.protectedId === null && isActive(s, targetId);

export const guard = (s: VaultState, id: string, targetId: string): VaultState => ({
  ...s,
  usedAbilities: [...s.usedAbilities, id],
  protectedId: targetId,
});

export const canVote = (s: VaultState, voterId: string, targetId: string) =>
  s.phase === 'VOTE' && isActive(s, voterId) && (targetId === 'skip' || (isActive(s, targetId) && targetId !== voterId));

export const vote = (s: VaultState, voterId: string, targetId: string): VaultState => ({ ...s, votes: { ...s.votes, [voterId]: targetId } });

/** The accused player if more than half of the voters agree (votes on the protected player don't count). */
export const majorityAccused = (votes: Record<string, string>, voterCount: number, protectedId: string | null = null): string | null => {
  const counts = new Map<string, number>();
  for (const t of Object.values(votes)) if (t !== 'skip' && t !== protectedId) counts.set(t, (counts.get(t) ?? 0) + 1);
  for (const [id, n] of counts) if (n > voterCount / 2) return id;
  return null;
};

export const allActed = (done: Record<string, unknown>, ids: string[]) => ids.length > 0 && ids.every((id) => done[id] !== undefined);

/* ---------------- Night end ---------------- */

export const endNight = (s: VaultState, resultSec: number, now: number = Date.now(), rng: Rng = Math.random, autoFail = false): VaultState => {
  const played = autoFail ? [] : playedValues(s);
  const total = played.reduce((a, b) => a + b, 0);
  const success = !autoFail && isSuccess(s);
  const gang = s.playerIds.filter((id) => !s.snitchIds.includes(id));
  const freeSnitches = s.snitchIds.filter((id) => !s.jailed.includes(id));
  const points: Record<string, number> = {};
  const add = (id: string, n: number) => (points[id] = (points[id] ?? 0) + n);

  let successes = s.successes;
  let alarms = s.alarms;
  if (success) {
    successes++;
    gang.forEach((id) => add(id, VAULT_POINTS.heistSuccessPerGangMember));
  } else {
    alarms++;
    freeSnitches.forEach((id) => add(id, VAULT_POINTS.heistFailPerSnitch));
  }

  const accusedId = success || autoFail ? null : majorityAccused(s.votes, activeIds(s).length, s.protectedId);
  const accusedWasSnitch = accusedId ? s.snitchIds.includes(accusedId) : null;
  let jailed = s.jailed;
  let winner: VaultWinner | null = null;
  let winReason: string | null = null;

  if (accusedId) {
    if (accusedWasSnitch) {
      jailed = [...jailed, accusedId];
      Object.entries(s.votes)
        .filter(([, t]) => t === accusedId)
        .forEach(([voter]) => add(voter, VAULT_POINTS.correctVote));
      if (s.snitchIds.every((id) => jailed.includes(id))) {
        winner = 'gang';
        winReason = 'SNITCHES_CAUGHT';
      }
    } else {
      alarms++; // wrong accusation costs the gang
      freeSnitches.forEach((id) => add(id, VAULT_POINTS.wrongAccusationPerSnitch));
    }
  }

  if (!winner && successes >= VAULT_WIN_HEISTS) {
    winner = 'gang';
    winReason = 'HEISTS_DONE';
  } else if (!winner && alarms >= VAULT_LOSE_ALARMS) {
    winner = 'snitch';
    winReason = 'TOO_MANY_ALARMS';
  } else if (!winner && s.round >= s.totalRounds) {
    winner = 'snitch';
    winReason = 'NIGHTS_OVER';
  }

  if (winner) (winner === 'gang' ? gang : s.snitchIds).forEach((id) => add(id, VAULT_POINTS.winningSide));

  const approvedProposal = [...s.proposals].reverse().find((p) => p.approved);
  const result: VaultNightResult = {
    night: s.round,
    target: s.target,
    bossId: autoFail ? null : approvedProposal?.bossId ?? s.bossId,
    crew: autoFail ? [] : [...s.crew],
    proposals: s.proposals,
    autoFail,
    playedValues: played,
    total,
    success,
    votes: { ...s.votes },
    protectedId: s.protectedId,
    accusedId,
    accusedWasSnitch,
    points,
  };

  // Played cards leave the hands; each crew member draws a replacement
  const hands = Object.fromEntries(
    Object.entries(s.hands).map(([id, hand]) => {
      const p = s.plays[id];
      if (!p || autoFail) return [id, hand];
      return [id, [...hand.filter((c) => c.id !== p.cardId), drawCard(id, rng)]];
    })
  );

  return {
    ...s,
    phase: 'NIGHT_END',
    hands,
    jailed,
    successes,
    alarms,
    deadline: now + resultSec * 1000,
    history: [...s.history, result],
    winner,
    winReason,
  };
};

/** NIGHT_END -> next night PROPOSE (boss passes on), or FINISHED if someone won. */
export const nextNight = (s: VaultState, proposeSec: number, now: number = Date.now(), rng: Rng = Math.random): VaultState => {
  if (s.winner) return { ...s, phase: 'FINISHED', deadline: now };
  const round = s.round + 1;
  const crewSize = crewSizeFor(activeIds(s).length, round);
  return {
    ...s,
    round,
    phase: 'PROPOSE',
    crewSize,
    target: makeTarget(crewSize, rng),
    bossId: nextBoss(s, s.bossId),
    rejections: 0,
    proposals: [],
    crew: [],
    approvals: {},
    plays: {},
    peeks: {},
    protectedId: null,
    votes: {},
    deadline: now + proposeSec * 1000,
  };
};
