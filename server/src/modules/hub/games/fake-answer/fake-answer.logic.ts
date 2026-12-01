/**
 * Pure game logic for "اكدب صح" (Fibbage-style), no DB / sockets.
 *
 * Round flow: WRITING (everyone writes a believable lie for the blank)
 *          -> CHOOSING (pick the real answer among the truth + everyone's lies)
 *          -> RESULTS  (truth revealed, who wrote each lie and who fell for it)
 */
import { isSemanticDuplicate, normalizeArabicText } from '../../../../utils/arabic.nlp.js';
import type { FakeAnswerQuestion } from './questions.js';

export const FAKE_ANSWER_POINTS_FOR_TRUTH = 200;
export const FAKE_ANSWER_POINTS_PER_FOOLED = 100;
export const FAKE_ANSWER_RESULTS_SEC = 12;
export const FAKE_ANSWER_MAX_LIE_LENGTH = 40;
/** Options shown in CHOOSING are topped up with house lies to at least this many. */
export const FAKE_ANSWER_MIN_OPTIONS = 4;

export type FakeAnswerPhase = 'WRITING' | 'CHOOSING' | 'RESULTS' | 'FINISHED';

export interface FakeAnswerOption {
  id: string;
  text: string;
  kind: 'truth' | 'lie' | 'house';
  authorId?: string;
}

export interface FakeAnswerRoundResult {
  truthOptionId: string;
  options: FakeAnswerOption[];
  /** playerId -> optionId */
  choices: Record<string, string>;
  /** players who found the truth */
  truthFinders: string[];
  /** optionId -> players who picked it */
  pickedBy: Record<string, string[]>;
  /** points earned this round */
  points: Record<string, number>;
}

export interface FakeAnswerState {
  gameType: 'fake_answer';
  round: number;
  totalRounds: number;
  phase: FakeAnswerPhase;
  questionIndex: number;
  usedQuestionIndexes: number[];
  deadline: number;
  /** playerId -> lie text */
  lies: Record<string, string>;
  options: FakeAnswerOption[];
  /** playerId -> optionId */
  choices: Record<string, string>;
  lastResult?: FakeAnswerRoundResult;
}

export type LieValidation = 'OK' | 'EMPTY' | 'TOO_LONG' | 'IS_TRUTH' | 'TAKEN';

export const truthsOf = (q: FakeAnswerQuestion) => [q.answer, ...q.alternates];

/** Checks a submitted lie against the real answer(s) and other players' lies. */
export const validateLie = (raw: string, question: FakeAnswerQuestion, otherLies: string[]): LieValidation => {
  const text = (raw ?? '').trim();
  if (!text || !normalizeArabicText(text)) return 'EMPTY';
  if (text.length > FAKE_ANSWER_MAX_LIE_LENGTH) return 'TOO_LONG';
  if (truthsOf(question).some((t) => isSemanticDuplicate(text, t))) return 'IS_TRUTH';
  if (otherLies.some((l) => isSemanticDuplicate(text, l))) return 'TAKEN';
  return 'OK';
};

const shuffle = <T>(items: T[], rng: () => number): T[] => {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

export const pickQuestionIndex = (used: number[], count: number, rng: () => number = Math.random): number => {
  const usedSet = new Set(used);
  const all = Array.from({ length: count }, (_, i) => i);
  const available = all.filter((i) => !usedSet.has(i));
  const pool = available.length > 0 ? available : all;
  return pool[Math.floor(rng() * pool.length)];
};

/** A house lie for a bot that isn't the truth or already written. */
export const pickBotLie = (
  question: FakeAnswerQuestion,
  existingLies: string[],
  rng: () => number = Math.random
): string | null => {
  const candidates = shuffle(question.houseLies, rng);
  return candidates.find((l) => validateLie(l, question, existingLies) === 'OK') ?? null;
};

export const createWritingRound = (
  previous: Pick<FakeAnswerState, 'usedQuestionIndexes'> | null,
  round: number,
  totalRounds: number,
  writingSec: number,
  questionCount: number,
  now: number = Date.now(),
  rng: () => number = Math.random
): FakeAnswerState => {
  const used = previous?.usedQuestionIndexes ?? [];
  const questionIndex = pickQuestionIndex(used, questionCount, rng);
  return {
    gameType: 'fake_answer',
    round,
    totalRounds,
    phase: 'WRITING',
    questionIndex,
    usedQuestionIndexes: [...used, questionIndex],
    deadline: now + writingSec * 1000,
    lies: {},
    options: [],
    choices: {},
  };
};

/** WRITING -> CHOOSING: builds the shuffled option list (truth + lies + house lies). */
export const startChoosing = (
  state: FakeAnswerState,
  question: FakeAnswerQuestion,
  choosingSec: number,
  now: number = Date.now(),
  rng: () => number = Math.random
): FakeAnswerState => {
  const options: Omit<FakeAnswerOption, 'id'>[] = [{ text: question.answer, kind: 'truth' }];
  for (const [authorId, text] of Object.entries(state.lies)) {
    options.push({ text, kind: 'lie', authorId });
  }
  for (const house of shuffle(question.houseLies, rng)) {
    if (options.length >= FAKE_ANSWER_MIN_OPTIONS) break;
    if (!options.some((o) => isSemanticDuplicate(o.text, house))) {
      options.push({ text: house, kind: 'house' });
    }
  }
  return {
    ...state,
    phase: 'CHOOSING',
    deadline: now + choosingSec * 1000,
    options: shuffle(options, rng).map((o, i) => ({ ...o, id: `o${i + 1}` })),
    choices: {},
  };
};

/** A player may pick any option except their own lie. */
export const canChoose = (state: FakeAnswerState, playerId: string, optionId: string): boolean => {
  const option = state.options.find((o) => o.id === optionId);
  return !!option && option.authorId !== playerId;
};

export const scoreRound = (state: FakeAnswerState): FakeAnswerRoundResult => {
  const truth = state.options.find((o) => o.kind === 'truth')!;
  const pickedBy: Record<string, string[]> = {};
  for (const [playerId, optionId] of Object.entries(state.choices)) {
    (pickedBy[optionId] ??= []).push(playerId);
  }
  const points: Record<string, number> = {};
  const add = (id: string, n: number) => {
    points[id] = (points[id] ?? 0) + n;
  };
  const truthFinders = pickedBy[truth.id] ?? [];
  for (const id of truthFinders) add(id, FAKE_ANSWER_POINTS_FOR_TRUTH);
  for (const option of state.options) {
    if (option.kind === 'lie' && option.authorId) {
      const fooled = (pickedBy[option.id] ?? []).filter((id) => id !== option.authorId);
      if (fooled.length) add(option.authorId, fooled.length * FAKE_ANSWER_POINTS_PER_FOOLED);
    }
  }
  return {
    truthOptionId: truth.id,
    options: state.options,
    choices: { ...state.choices },
    truthFinders,
    pickedBy,
    points,
  };
};

/** CHOOSING -> RESULTS */
export const revealRound = (state: FakeAnswerState, now: number = Date.now()): FakeAnswerState => ({
  ...state,
  phase: 'RESULTS',
  deadline: now + FAKE_ANSWER_RESULTS_SEC * 1000,
  lastResult: scoreRound(state),
});

export const allDone = (done: Record<string, unknown>, eligiblePlayerIds: string[]): boolean =>
  eligiblePlayerIds.length > 0 && eligiblePlayerIds.every((id) => done[id] !== undefined);
