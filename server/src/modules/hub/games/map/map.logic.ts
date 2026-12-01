/**
 * Pure rules for "خريطة الكنز" (Treasure Map): two teams, a word map, one scout per team who knows the key.
 *
 * Map flow (repeats until a team wins the map):
 *   CLUE  (the active team's scout gives one word + a number)
 *   GUESS (the scout's teammates open cards; up to number + 1, can stop early)
 *   -> MAP_END (one team reached the gold target, or someone hit the dynamite) -> next map ... -> FINISHED
 *
 * Every team card hides gold worth 1-3 that only the scout can see. Opening the other team's card gives
 * them the gold; empty land ends the turn; the dynamite loses the map and wipes the team's gold.
 */
import { calculateSimilarity, normalizeArabicText } from '../../../../utils/arabic.nlp.js';
import { MAP_THEMES, MAP_WORDS } from './map.words.js';

export const MAP_BOARD_SIZE = 20;
export const MAP_TEAM_GOLD = [1, 1, 2, 2, 3, 3];
export const MAP_NEUTRALS = 7;
export const MAP_GOLD_TARGET = 9;
export const MAP_MAX_CLUE_COUNT = 6;
export const MAP_MIN_PLAYERS = 4;
export const MAP_POINTS = { perGold: 10, mapWinBonus: 50 };

export type MapTeam = 'A' | 'B';
export type MapOwner = MapTeam | 'neutral' | 'dynamite';
export type MapPhase = 'CLUE' | 'GUESS' | 'MAP_END' | 'FINISHED';

export interface MapCard {
  word: string;
  theme: string;
  owner: MapOwner;
  gold: number;
  revealed: boolean;
  revealedBy: MapTeam | null;
}

export interface MapClue {
  team: MapTeam;
  scoutId: string;
  word: string;
  count: number;
  guessesLeft: number;
}

export interface MapTurnLog {
  team: MapTeam;
  word: string | null;
  count: number;
  opened: number[];
}

export interface MapResult {
  round: number;
  winner: MapTeam;
  reason: 'GOLD' | 'DYNAMITE';
  gold: Record<MapTeam, number>;
  points: Record<string, number>;
}

export interface MapState {
  gameType: 'map';
  round: number;
  totalRounds: number;
  phase: MapPhase;
  playerIds: string[];
  teams: Record<string, MapTeam>;
  scouts: Record<MapTeam, string>;
  board: MapCard[];
  startTeam: MapTeam;
  turn: MapTeam;
  clue: MapClue | null;
  log: MapTurnLog[];
  gold: Record<MapTeam, number>;
  totalGold: Record<MapTeam, number>;
  marks: Record<string, number>;
  deadline: number;
  history: MapResult[];
}

type Rng = () => number;

const shuffle = <T,>(arr: T[], rng: Rng) => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

export const other = (t: MapTeam): MapTeam => (t === 'A' ? 'B' : 'A');

export const totalMapsFor = (rounds: number) => Math.min(3, Math.max(1, Math.floor(rounds / 2)));

/** Alternate seats between the two teams. */
export const splitTeams = (playerIds: string[]): Record<string, MapTeam> =>
  Object.fromEntries(playerIds.map((id, i) => [id, i % 2 === 0 ? 'A' : 'B'] as const));

export const membersOf = (teams: Record<string, MapTeam>, playerIds: string[], team: MapTeam) => playerIds.filter((id) => teams[id] === team);

/** The scout role rotates inside each team from one map to the next. */
export const pickScouts = (teams: Record<string, MapTeam>, playerIds: string[], round: number): Record<MapTeam, string> => {
  const a = membersOf(teams, playerIds, 'A');
  const b = membersOf(teams, playerIds, 'B');
  return { A: a[(round - 1) % a.length], B: b[(round - 1) % b.length] };
};

export const buildBoard = (rng: Rng = Math.random): MapCard[] => {
  const words = shuffle(MAP_WORDS, rng).slice(0, MAP_BOARD_SIZE);
  const owners: MapOwner[] = shuffle(
    [...MAP_TEAM_GOLD.map(() => 'A' as const), ...MAP_TEAM_GOLD.map(() => 'B' as const), ...Array(MAP_NEUTRALS).fill('neutral'), 'dynamite'],
    rng
  );
  const goldFor: Record<MapTeam, number[]> = { A: shuffle(MAP_TEAM_GOLD, rng), B: shuffle(MAP_TEAM_GOLD, rng) };
  return words.map(({ word, theme }, i) => {
    const owner = owners[i];
    return { word, theme, owner, gold: owner === 'A' || owner === 'B' ? goldFor[owner].pop()! : 0, revealed: false, revealedBy: null };
  });
};

export const createMapGame = (
  playerIds: string[],
  totalMaps: number,
  clueSec: number,
  now: number = Date.now(),
  rng: Rng = Math.random
): MapState => {
  const teams = splitTeams(playerIds);
  const startTeam: MapTeam = rng() < 0.5 ? 'A' : 'B';
  return {
    gameType: 'map',
    round: 1,
    totalRounds: totalMaps,
    phase: 'CLUE',
    playerIds: [...playerIds],
    teams,
    scouts: pickScouts(teams, playerIds, 1),
    board: buildBoard(rng),
    startTeam,
    turn: startTeam,
    clue: null,
    log: [],
    gold: { A: 0, B: 0 },
    totalGold: { A: 0, B: 0 },
    marks: {},
    deadline: now + clueSec * 1000,
    history: [],
  };
};

export const isScout = (s: MapState, id: string) => s.scouts.A === id || s.scouts.B === id;
export const guessersOf = (s: MapState, team: MapTeam) => membersOf(s.teams, s.playerIds, team).filter((id) => s.scouts[team] !== id);

/* ---------------- CLUE ---------------- */

export type ClueProblem = 'EMPTY' | 'MULTI_WORD' | 'TOO_LONG' | 'ON_BOARD';

/** A clue must be one word and must not be (or contain, or look like) a word still on the map. */
export const clueProblem = (s: MapState, raw: string): ClueProblem | null => {
  const word = (raw ?? '').trim();
  if (!word) return 'EMPTY';
  if (/\s/.test(word)) return 'MULTI_WORD';
  if (word.length > 20) return 'TOO_LONG';
  const norm = normalizeArabicText(word);
  for (const card of s.board) {
    if (card.revealed) continue;
    const cardNorm = normalizeArabicText(card.word);
    if (!norm || !cardNorm) continue;
    if (norm === cardNorm) return 'ON_BOARD';
    const shorter = norm.length <= cardNorm.length ? norm : cardNorm;
    const longer = shorter === norm ? cardNorm : norm;
    if (shorter.length >= 3 && longer.includes(shorter)) return 'ON_BOARD';
    if (calculateSimilarity(word, card.word) >= 0.85) return 'ON_BOARD';
  }
  return null;
};

export const canGiveClue = (s: MapState, id: string, word: string, count: number) =>
  s.phase === 'CLUE' &&
  s.scouts[s.turn] === id &&
  Number.isInteger(count) &&
  count >= 1 &&
  count <= MAP_MAX_CLUE_COUNT &&
  clueProblem(s, word) === null;

export const giveClue = (s: MapState, word: string, count: number, guessSec: number, now: number = Date.now()): MapState => ({
  ...s,
  phase: 'GUESS',
  clue: { team: s.turn, scoutId: s.scouts[s.turn], word: word.trim(), count, guessesLeft: count + 1 },
  log: [...s.log, { team: s.turn, word: word.trim(), count, opened: [] }],
  marks: {},
  deadline: now + guessSec * 1000,
});

/** The turn passes to the other team's scout. */
export const passTurn = (s: MapState, clueSec: number, now: number = Date.now()): MapState => ({
  ...s,
  phase: 'CLUE',
  turn: other(s.turn),
  clue: null,
  marks: {},
  log: s.phase === 'CLUE' ? [...s.log, { team: s.turn, word: null, count: 0, opened: [] }] : s.log,
  deadline: now + clueSec * 1000,
});

/* ---------------- GUESS ---------------- */

const canTouch = (s: MapState, id: string, index: number) =>
  s.phase === 'GUESS' &&
  s.teams[id] === s.turn &&
  s.scouts[s.turn] !== id &&
  Number.isInteger(index) &&
  index >= 0 &&
  index < s.board.length &&
  !s.board[index].revealed;

export const canMark = canTouch;
export const mark = (s: MapState, id: string, index: number): MapState => {
  const marks = { ...s.marks };
  if (marks[id] === index) delete marks[id];
  else marks[id] = index;
  return { ...s, marks };
};

export const canOpen = canTouch;
export const canEndTurn = (s: MapState, id: string) => s.phase === 'GUESS' && s.teams[id] === s.turn && s.scouts[s.turn] !== id;

/** Opens a card and applies its effect: gold, end of turn, or the end of the map. */
export const openCard = (
  s: MapState,
  index: number,
  secs: { clue: number; result: number },
  now: number = Date.now()
): MapState => {
  const team = s.turn;
  const card = s.board[index];
  const board = s.board.map((c, i) => (i === index ? { ...c, revealed: true, revealedBy: team } : c));
  const gold = { ...s.gold };
  if (card.owner === 'A' || card.owner === 'B') gold[card.owner] += card.gold;
  const log = s.log.map((l, i) => (i === s.log.length - 1 ? { ...l, opened: [...l.opened, index] } : l));
  const marks = Object.fromEntries(Object.entries(s.marks).filter(([, v]) => v !== index));
  let next: MapState = { ...s, board, gold, log, marks };

  if (card.owner === 'dynamite') return endMap(next, other(team), 'DYNAMITE', secs.result, now);
  for (const t of ['A', 'B'] as const) if (gold[t] >= MAP_GOLD_TARGET) return endMap(next, t, 'GOLD', secs.result, now);

  if (card.owner === team && s.clue) {
    const guessesLeft = s.clue.guessesLeft - 1;
    next = { ...next, clue: { ...s.clue, guessesLeft } };
    return guessesLeft > 0 ? next : passTurn(next, secs.clue, now);
  }
  return passTurn(next, secs.clue, now);
};

/* ---------------- Map end ---------------- */

export const endMap = (s: MapState, winner: MapTeam, reason: MapResult['reason'], resultSec: number, now: number = Date.now()): MapState => {
  const gold = { ...s.gold };
  if (reason === 'DYNAMITE') gold[other(winner)] = 0;
  const points: Record<string, number> = {};
  for (const id of s.playerIds) {
    const t = s.teams[id];
    const p = gold[t] * MAP_POINTS.perGold + (t === winner ? MAP_POINTS.mapWinBonus : 0);
    if (p) points[id] = p;
  }
  return {
    ...s,
    phase: 'MAP_END',
    gold,
    totalGold: { A: s.totalGold.A + gold.A, B: s.totalGold.B + gold.B },
    clue: null,
    marks: {},
    deadline: now + resultSec * 1000,
    history: [...s.history, { round: s.round, winner, reason, gold, points }],
  };
};

export const nextMap = (s: MapState, clueSec: number, now: number = Date.now(), rng: Rng = Math.random): MapState => {
  if (s.round >= s.totalRounds) return { ...s, phase: 'FINISHED', deadline: now };
  const round = s.round + 1;
  const startTeam = other(s.startTeam);
  return {
    ...s,
    round,
    phase: 'CLUE',
    scouts: pickScouts(s.teams, s.playerIds, round),
    board: buildBoard(rng),
    startTeam,
    turn: startTeam,
    clue: null,
    log: [],
    gold: { A: 0, B: 0 },
    marks: {},
    deadline: now + clueSec * 1000,
  };
};

/* ---------------- Bots ---------------- */

/** Bot scout: names the theme that covers the most of its team's hidden gold, avoiding the dynamite. */
export const botClue = (s: MapState): { word: string; count: number } | null => {
  const team = s.turn;
  let best: { word: string; count: number; score: number } | null = null;
  for (const theme of Object.keys(MAP_THEMES)) {
    const cards = s.board.filter((c) => !c.revealed && c.theme === theme);
    const own = cards.filter((c) => c.owner === team);
    if (!own.length || clueProblem(s, theme)) continue;
    const danger = cards.some((c) => c.owner === 'dynamite') ? 4 : 0;
    const score = own.reduce((a, c) => a + c.gold, 0) - danger - cards.filter((c) => c.owner === other(team)).length;
    if (!best || score > best.score) best = { word: theme, count: own.length, score };
  }
  return best ? { word: best.word, count: Math.min(best.count, MAP_MAX_CLUE_COUNT) } : null;
};

/** Bot guesser: a hidden card from the clue's theme, or null to stop. */
export const botGuess = (s: MapState, rng: Rng = Math.random): number | null => {
  if (!s.clue) return null;
  const options = s.board.map((c, i) => ({ c, i })).filter(({ c }) => !c.revealed && c.theme === s.clue!.word);
  if (!options.length) return null;
  return options[Math.floor(rng() * options.length)].i;
};
