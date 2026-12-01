/**
 * Pure game logic for "تحدي المعلومات" (no DB / sockets).
 *
 * Round flow: CATEGORY (a rotating player picks 1 of 3 categories)
 *          -> QUESTION (everyone answers a 4-choice question against the clock)
 *          -> REVEAL   (correct answer + who picked what) -> ... -> FINISHED
 */
import type { TriviaCategoryId, TriviaQuestion } from './questions.js';

export const TRIVIA_CATEGORY_SEC = 10;
export const TRIVIA_REVEAL_SEC = 6;
export const TRIVIA_CATEGORY_CHOICES = 3;
export const TRIVIA_BASE_POINTS = 100;
export const TRIVIA_SPEED_POINTS = 100;
export const TRIVIA_MAX_QUESTIONS = 20;

export type TriviaPhase = 'CATEGORY' | 'QUESTION' | 'REVEAL' | 'FINISHED';

export interface TriviaOption {
  id: string;
  text: string;
}

export interface TriviaAnswer {
  optionId: string;
  at: number;
}

export interface TriviaRoundResult {
  correctOptionId: string;
  answers: Record<string, TriviaAnswer>;
  points: Record<string, number>;
}

export interface TriviaState {
  gameType: 'trivia';
  round: number;
  totalRounds: number;
  phase: TriviaPhase;
  /** players in category-picking order */
  order: string[];
  chooserId: string;
  categoryChoices: TriviaCategoryId[];
  category: TriviaCategoryId | null;
  questionIndex: number | null;
  options: TriviaOption[];
  correctOptionId: string | null;
  usedQuestionIndexes: number[];
  deadline: number;
  questionSec: number;
  answers: Record<string, TriviaAnswer>;
  lastResult?: TriviaRoundResult;
}

export const totalQuestionsFor = (rounds: number) => Math.min(TRIVIA_MAX_QUESTIONS, Math.max(3, rounds * 2));

const shuffle = <T>(items: T[], rng: () => number): T[] => {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

/** Categories that still have unused questions (falls back to all categories). */
export const availableCategories = (
  questions: TriviaQuestion[],
  used: number[],
  allCategories: TriviaCategoryId[]
): TriviaCategoryId[] => {
  const usedSet = new Set(used);
  const withQuestions = allCategories.filter((c) => questions.some((q, i) => q.category === c && !usedSet.has(i)));
  return withQuestions.length > 0 ? withQuestions : allCategories;
};

export const pickCategoryChoices = (available: TriviaCategoryId[], rng: () => number = Math.random): TriviaCategoryId[] =>
  shuffle(available, rng).slice(0, TRIVIA_CATEGORY_CHOICES);

/** Unused question in a category (reuses old ones if the category is exhausted). */
export const pickQuestionIndex = (
  questions: TriviaQuestion[],
  category: TriviaCategoryId,
  used: number[],
  rng: () => number = Math.random
): number => {
  const usedSet = new Set(used);
  const inCategory = questions.map((q, i) => [q, i] as const).filter(([q]) => q.category === category).map(([, i]) => i);
  const fresh = inCategory.filter((i) => !usedSet.has(i));
  const pool = fresh.length ? fresh : inCategory;
  return pool[Math.floor(rng() * pool.length)];
};

export const chooserForRound = (order: string[], round: number, activeIds: Set<string>): string | null => {
  for (let i = 0; i < order.length; i++) {
    const id = order[(round - 1 + i) % order.length];
    if (activeIds.has(id)) return id;
  }
  return null;
};

export const createCategoryRound = (
  previous: Pick<TriviaState, 'usedQuestionIndexes'> | null,
  order: string[],
  chooserId: string,
  round: number,
  totalRounds: number,
  questionSec: number,
  categoryChoices: TriviaCategoryId[],
  now: number = Date.now()
): TriviaState => ({
  gameType: 'trivia',
  round,
  totalRounds,
  phase: 'CATEGORY',
  order,
  chooserId,
  categoryChoices,
  category: null,
  questionIndex: null,
  options: [],
  correctOptionId: null,
  usedQuestionIndexes: previous?.usedQuestionIndexes ?? [],
  deadline: now + TRIVIA_CATEGORY_SEC * 1000,
  questionSec,
  answers: {},
});

/** CATEGORY -> QUESTION with shuffled options. */
export const startQuestion = (
  state: TriviaState,
  category: TriviaCategoryId,
  questions: TriviaQuestion[],
  now: number = Date.now(),
  rng: () => number = Math.random
): TriviaState => {
  const questionIndex = pickQuestionIndex(questions, category, state.usedQuestionIndexes, rng);
  const q = questions[questionIndex];
  const options = shuffle(
    q.options.map((text, i) => ({ text, correct: i === 0 })),
    rng
  ).map((o, i) => ({ id: `o${i + 1}`, text: o.text, correct: o.correct }));
  return {
    ...state,
    phase: 'QUESTION',
    category,
    questionIndex,
    options: options.map(({ id, text }) => ({ id, text })),
    correctOptionId: options.find((o) => o.correct)!.id,
    usedQuestionIndexes: [...state.usedQuestionIndexes, questionIndex],
    deadline: now + state.questionSec * 1000,
    answers: {},
  };
};

export const canAnswer = (state: TriviaState, playerId: string, optionId: string) =>
  state.phase === 'QUESTION' && !state.answers[playerId] && state.options.some((o) => o.id === optionId);

export const recordAnswer = (state: TriviaState, playerId: string, optionId: string, now: number = Date.now()): TriviaState => ({
  ...state,
  answers: { ...state.answers, [playerId]: { optionId, at: now } },
});

/** Points for a correct answer given at `at`: base + speed bonus. */
export const answerPoints = (state: TriviaState, at: number): number => {
  const total = state.questionSec * 1000;
  const remaining = Math.max(0, state.deadline - at);
  return TRIVIA_BASE_POINTS + Math.round((TRIVIA_SPEED_POINTS * remaining) / total);
};

/** QUESTION -> REVEAL */
export const revealRound = (state: TriviaState, now: number = Date.now()): TriviaState => {
  const points: Record<string, number> = {};
  for (const [playerId, a] of Object.entries(state.answers)) {
    if (a.optionId === state.correctOptionId) points[playerId] = answerPoints(state, a.at);
  }
  return {
    ...state,
    phase: 'REVEAL',
    deadline: now + TRIVIA_REVEAL_SEC * 1000,
    lastResult: { correctOptionId: state.correctOptionId!, answers: { ...state.answers }, points },
  };
};

export const everyoneAnswered = (state: TriviaState, activeIds: string[]) =>
  activeIds.length > 0 && activeIds.every((id) => state.answers[id]);
