import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  totalQuestionsFor,
  availableCategories,
  pickCategoryChoices,
  pickQuestionIndex,
  chooserForRound,
  createCategoryRound,
  startQuestion,
  canAnswer,
  recordAnswer,
  answerPoints,
  revealRound,
  everyoneAnswered,
  TRIVIA_CATEGORY_CHOICES,
} from '../src/modules/hub/games/trivia/trivia.logic.js';
import { TRIVIA_QUESTIONS, TRIVIA_CATEGORIES, type TriviaQuestion } from '../src/modules/hub/games/trivia/questions.js';
import { normalizeArabicText } from '../src/utils/arabic.nlp.js';

const ALL = TRIVIA_CATEGORIES.map((c) => c.id);

test('question bank: every category has questions, 4 distinct options, no duplicates', () => {
  for (const c of ALL) {
    assert.ok(TRIVIA_QUESTIONS.filter((q) => q.category === c).length >= 10, `category ${c} needs 10+ questions`);
  }
  const texts = new Set<string>();
  for (const q of TRIVIA_QUESTIONS) {
    assert.ok(ALL.includes(q.category), q.text);
    assert.equal(new Set(q.options.map(normalizeArabicText)).size, 4, `options must differ: ${q.text}`);
    assert.ok(!texts.has(q.text), `duplicate question: ${q.text}`);
    texts.add(q.text);
  }
});

test('totalQuestionsFor = rounds x 2, clamped', () => {
  assert.equal(totalQuestionsFor(5), 10);
  assert.equal(totalQuestionsFor(1), 3);
  assert.equal(totalQuestionsFor(10), 20);
});

const bank: TriviaQuestion[] = [
  { category: 'football', text: 'q0', options: ['A', 'B', 'C', 'D'] },
  { category: 'football', text: 'q1', options: ['A', 'B', 'C', 'D'] },
  { category: 'anime', text: 'q2', options: ['A', 'B', 'C', 'D'] },
];

test('categories with no unused questions are not offered', () => {
  assert.deepEqual(availableCategories(bank, [2], ['football', 'anime']), ['football']);
  assert.deepEqual(availableCategories(bank, [0, 1, 2], ['football', 'anime']), ['football', 'anime']);
  assert.equal(pickCategoryChoices(ALL).length, TRIVIA_CATEGORY_CHOICES);
});

test('pickQuestionIndex stays in the category and avoids used questions', () => {
  for (let i = 0; i < 20; i++) assert.equal(pickQuestionIndex(bank, 'football', [0]), 1);
  assert.equal(pickQuestionIndex(bank, 'anime', [2]), 2, 'reuses when exhausted');
});

test('chooser rotates and skips players who left', () => {
  assert.equal(chooserForRound(['a', 'b', 'c'], 2, new Set(['a', 'b', 'c'])), 'b');
  assert.equal(chooserForRound(['a', 'b', 'c'], 2, new Set(['a', 'c'])), 'c');
  assert.equal(chooserForRound(['a'], 1, new Set()), null);
});

test('question lifecycle and scoring', () => {
  const now = 10_000;
  const c = createCategoryRound(null, ['a', 'b'], 'a', 1, 3, 20, ['football', 'anime', 'arts'], now);
  assert.equal(c.phase, 'CATEGORY');
  const q = startQuestion(c, 'football', TRIVIA_QUESTIONS, now, () => 0.3);
  assert.equal(q.phase, 'QUESTION');
  assert.equal(q.options.length, 4);
  assert.ok(!('correct' in q.options[0]), 'options sent to clients must not reveal the answer');
  const correctText = q.options.find((o) => o.id === q.correctOptionId)!.text;
  assert.equal(correctText, TRIVIA_QUESTIONS[q.questionIndex!].options[0]);
  assert.equal(TRIVIA_QUESTIONS[q.questionIndex!].category, 'football');

  assert.equal(answerPoints(q, now), 200);
  assert.equal(answerPoints(q, now + 20_000), 100);

  const wrongId = q.options.find((o) => o.id !== q.correctOptionId)!.id;
  let s = recordAnswer(q, 'a', q.correctOptionId!, now + 10_000);
  assert.equal(canAnswer(s, 'a', wrongId), false, 'one answer per player');
  assert.equal(canAnswer(s, 'b', 'nope'), false);
  assert.equal(everyoneAnswered(s, ['a', 'b']), false);
  s = recordAnswer(s, 'b', wrongId, now + 1_000);
  assert.equal(everyoneAnswered(s, ['a', 'b']), true);

  const r = revealRound(s, now);
  assert.equal(r.phase, 'REVEAL');
  assert.deepEqual(r.lastResult?.points, { a: 150 });
  assert.equal(r.lastResult?.correctOptionId, q.correctOptionId);
});
