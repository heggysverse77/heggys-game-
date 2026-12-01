/**
 * Pure game logic for "ارسم وخمّن" (no DB / sockets).
 *
 * Turn flow: PICKING (the drawer picks 1 of 3 words) -> DRAWING (others type guesses)
 *         -> RESULTS (word revealed) -> next drawer ... -> FINISHED
 */
import { calculateSimilarity, isSemanticDuplicate, normalizeArabicText } from '../../../../utils/arabic.nlp.js';
import type { DrawWord } from './words.js';

export const DRAW_PICK_SEC = 12;
export const DRAW_RESULTS_SEC = 7;
export const DRAW_WORD_CHOICES = 3;
export const DRAW_GUESS_BASE_POINTS = 100;
export const DRAW_GUESS_SPEED_POINTS = 200;
export const DRAW_DRAWER_POINTS_PER_GUESS = 50;
export const DRAW_MAX_GUESS_LENGTH = 40;
/** Similarity at or above this (but not a match) gets a private "close!" hint. */
export const DRAW_CLOSE_THRESHOLD = 0.6;

export type DrawPhase = 'PICKING' | 'DRAWING' | 'RESULTS' | 'FINISHED';

export interface DrawCorrectGuess {
  /** epoch ms of the correct guess */
  at: number;
  points: number;
}

export interface DrawRoundResult {
  word: string;
  drawerId: string;
  /** playerId -> correct guess */
  correct: Record<string, DrawCorrectGuess>;
  drawerPoints: number;
}

export interface DrawGuessState {
  gameType: 'draw_guess';
  round: number;
  totalRounds: number;
  phase: DrawPhase;
  /** human players in drawing order (bots never draw) */
  order: string[];
  drawerId: string;
  wordChoices: number[];
  wordIndex: number | null;
  usedWordIndexes: number[];
  deadline: number;
  drawStartedAt: number;
  drawSec: number;
  correct: Record<string, DrawCorrectGuess>;
  lastResult?: DrawRoundResult;
}

export type GuessVerdict = 'CORRECT' | 'CLOSE' | 'WRONG';

const truthsOf = (w: DrawWord) => [w.word, ...w.alternates];

/**
 * Checks a guess against the word: NLP match on the whole guess, or on any single word of it
 * ("دي قطة" counts for "قطة").
 */
export const checkGuess = (rawGuess: string, word: DrawWord): GuessVerdict => {
  const guess = (rawGuess ?? '').trim();
  if (!normalizeArabicText(guess)) return 'WRONG';
  const truths = truthsOf(word);
  if (truths.some((t) => isSemanticDuplicate(guess, t))) return 'CORRECT';

  const tokens = normalizeArabicText(guess).split(' ').filter(Boolean);
  if (tokens.length > 1) {
    const singleWordTruths = truths.filter((t) => normalizeArabicText(t).split(' ').length === 1);
    if (tokens.some((tok) => singleWordTruths.some((t) => isSemanticDuplicate(tok, t)))) return 'CORRECT';
  }

  const best = Math.max(0, ...truths.map((t) => calculateSimilarity(guess, t)));
  return best >= DRAW_CLOSE_THRESHOLD ? 'CLOSE' : 'WRONG';
};

/** "قوس قزح" -> "_ _ _   _ _ _" style mask lengths: one number per word. */
export const wordMask = (word: string): number[] => word.trim().split(/\s+/).map((w) => [...w].length);

const shuffle = <T>(items: T[], rng: () => number): T[] => {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

export const pickWordChoices = (used: number[], count: number, rng: () => number = Math.random): number[] => {
  const usedSet = new Set(used);
  const all = Array.from({ length: count }, (_, i) => i);
  const fresh = all.filter((i) => !usedSet.has(i));
  const pool = fresh.length >= DRAW_WORD_CHOICES ? fresh : all;
  return shuffle(pool, rng).slice(0, DRAW_WORD_CHOICES);
};

/** Drawer for a round: rotates through `order`, skipping players who are gone. */
export const drawerForRound = (order: string[], round: number, activeIds: Set<string>): string | null => {
  if (order.length === 0) return null;
  for (let i = 0; i < order.length; i++) {
    const id = order[(round - 1 + i) % order.length];
    if (activeIds.has(id)) return id;
  }
  return null;
};

export const createPickingRound = (
  previous: Pick<DrawGuessState, 'usedWordIndexes' | 'order'> | null,
  order: string[],
  drawerId: string,
  round: number,
  totalRounds: number,
  drawSec: number,
  wordCount: number,
  now: number = Date.now(),
  rng: () => number = Math.random
): DrawGuessState => ({
  gameType: 'draw_guess',
  round,
  totalRounds,
  phase: 'PICKING',
  order,
  drawerId,
  wordChoices: pickWordChoices(previous?.usedWordIndexes ?? [], wordCount, rng),
  wordIndex: null,
  usedWordIndexes: previous?.usedWordIndexes ?? [],
  deadline: now + DRAW_PICK_SEC * 1000,
  drawStartedAt: 0,
  drawSec,
  correct: {},
});

/** PICKING -> DRAWING with the chosen word (choice index 0..2; out of range = first). */
export const startDrawing = (state: DrawGuessState, choice: number, now: number = Date.now()): DrawGuessState => {
  const idx = state.wordChoices[choice] ?? state.wordChoices[0];
  return {
    ...state,
    phase: 'DRAWING',
    wordIndex: idx,
    usedWordIndexes: [...state.usedWordIndexes, idx],
    drawStartedAt: now,
    deadline: now + state.drawSec * 1000,
    correct: {},
  };
};

/** Points for a correct guess: base + bonus for speed. */
export const guessPoints = (state: DrawGuessState, now: number = Date.now()): number => {
  const total = state.drawSec * 1000;
  const remaining = Math.max(0, state.deadline - now);
  return DRAW_GUESS_BASE_POINTS + Math.round((DRAW_GUESS_SPEED_POINTS * remaining) / total);
};

export const recordCorrectGuess = (state: DrawGuessState, playerId: string, now: number = Date.now()): DrawGuessState => ({
  ...state,
  correct: { ...state.correct, [playerId]: { at: now, points: guessPoints(state, now) } },
});

/** DRAWING -> RESULTS */
export const revealRound = (state: DrawGuessState, words: DrawWord[], now: number = Date.now()): DrawGuessState => {
  const word = state.wordIndex !== null ? words[state.wordIndex]?.word ?? '' : '';
  return {
    ...state,
    phase: 'RESULTS',
    deadline: now + DRAW_RESULTS_SEC * 1000,
    lastResult: {
      word,
      drawerId: state.drawerId,
      correct: { ...state.correct },
      drawerPoints: Object.keys(state.correct).length * DRAW_DRAWER_POINTS_PER_GUESS,
    },
  };
};

/** Everyone except the drawer has guessed. */
export const everyoneGuessed = (state: DrawGuessState, activeIds: string[]): boolean => {
  const guessers = activeIds.filter((id) => id !== state.drawerId);
  return guessers.length > 0 && guessers.every((id) => state.correct[id]);
};

/* ------------------------------------------------------------------ */
/* Strokes (kept in memory by the server, relayed to clients)          */
/* ------------------------------------------------------------------ */

export interface StrokeSegment {
  strokeId: string;
  color: string;
  size: number;
  /** normalized [x, y] in 0..1 */
  points: [number, number][];
}

export const DRAW_MAX_POINTS_PER_SEGMENT = 200;
export const DRAW_MAX_POINTS_PER_ROUND = 30000;
const COLOR_RE = /^#[0-9a-f]{6}$/i;

/** Validates / clamps a stroke segment from a client; returns null if unusable. */
export const sanitizeSegment = (raw: unknown): StrokeSegment | null => {
  if (!raw || typeof raw !== 'object') return null;
  const s = raw as Record<string, unknown>;
  if (typeof s.strokeId !== 'string' || s.strokeId.length > 40) return null;
  if (typeof s.color !== 'string' || !COLOR_RE.test(s.color)) return null;
  const size = Number(s.size);
  if (!Number.isFinite(size)) return null;
  if (!Array.isArray(s.points) || s.points.length === 0 || s.points.length > DRAW_MAX_POINTS_PER_SEGMENT) return null;
  const points: [number, number][] = [];
  for (const p of s.points) {
    if (!Array.isArray(p) || p.length !== 2) return null;
    const [x, y] = p.map(Number);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    points.push([Math.min(1, Math.max(0, x)), Math.min(1, Math.max(0, y))]);
  }
  return { strokeId: s.strokeId, color: s.color, size: Math.min(40, Math.max(1, size)), points };
};
