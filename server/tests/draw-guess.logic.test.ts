import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  checkGuess,
  wordMask,
  pickWordChoices,
  drawerForRound,
  createPickingRound,
  startDrawing,
  guessPoints,
  recordCorrectGuess,
  revealRound,
  everyoneGuessed,
  sanitizeSegment,
  DRAW_WORD_CHOICES,
} from '../src/modules/hub/games/draw-guess/draw-guess.logic.js';
import { DRAW_WORDS } from '../src/modules/hub/games/draw-guess/words.js';
import { normalizeArabicText } from '../src/utils/arabic.nlp.js';

const cat = { word: 'قطة', alternates: ['cat', 'قط', 'بسة'] };
const rainbow = { word: 'قوس قزح', alternates: ['rainbow'] };
const giraffe = { word: 'زرافة', alternates: ['giraffe', 'زرافه'] };

test('checkGuess accepts spelling variants, English and guesses inside a sentence', () => {
  assert.equal(checkGuess('قطه', cat), 'CORRECT');
  assert.equal(checkGuess('القطة', cat), 'CORRECT');
  assert.equal(checkGuess('Cat', cat), 'CORRECT');
  assert.equal(checkGuess('دي قطة', cat), 'CORRECT');
  assert.equal(checkGuess('قوس قزح', rainbow), 'CORRECT');
  assert.equal(checkGuess('rainbow', rainbow), 'CORRECT');
  assert.equal(checkGuess('زرااافة', giraffe), 'CORRECT');
});

test('checkGuess rejects wrong guesses', () => {
  assert.equal(checkGuess('كلب', cat), 'WRONG');
  assert.equal(checkGuess('قلب', cat), 'WRONG');
  assert.equal(checkGuess('   ', cat), 'WRONG');
  assert.equal(checkGuess('قوس', rainbow), 'WRONG');
});

test('word bank: every word is guessable by its own spelling and has no duplicates', () => {
  const seen = new Set<string>();
  for (const w of DRAW_WORDS) {
    assert.equal(checkGuess(w.word, w), 'CORRECT', w.word);
    for (const a of w.alternates) assert.equal(checkGuess(a, w), 'CORRECT', `${w.word} / ${a}`);
    const key = normalizeArabicText(w.word);
    assert.ok(!seen.has(key), `duplicate word ${w.word}`);
    seen.add(key);
  }
});

test('wordMask', () => {
  assert.deepEqual(wordMask('قطة'), [3]);
  assert.deepEqual(wordMask('قوس قزح'), [3, 3]);
});

test('pickWordChoices returns distinct unused words', () => {
  const c = pickWordChoices([0, 1, 2], 10, () => 0.1);
  assert.equal(c.length, DRAW_WORD_CHOICES);
  assert.equal(new Set(c).size, DRAW_WORD_CHOICES);
  assert.ok(c.every((i) => i > 2));
});

test('drawerForRound rotates and skips missing players', () => {
  const order = ['a', 'b', 'c'];
  const all = new Set(order);
  assert.equal(drawerForRound(order, 1, all), 'a');
  assert.equal(drawerForRound(order, 2, all), 'b');
  assert.equal(drawerForRound(order, 4, all), 'a');
  assert.equal(drawerForRound(order, 2, new Set(['a', 'c'])), 'c');
  assert.equal(drawerForRound(order, 1, new Set()), null);
});

test('turn lifecycle and scoring', () => {
  const now = 1_000_000;
  const p = createPickingRound(null, ['a', 'b'], 'a', 1, 2, 60, 10, now, () => 0.2);
  assert.equal(p.phase, 'PICKING');
  const d = startDrawing(p, 1, now);
  assert.equal(d.phase, 'DRAWING');
  assert.equal(d.wordIndex, p.wordChoices[1]);
  assert.deepEqual(d.usedWordIndexes, [p.wordChoices[1]]);
  assert.equal(guessPoints(d, now), 300); // instant guess = max
  assert.equal(guessPoints(d, now + 60_000), 100); // last second = base
  const g = recordCorrectGuess(d, 'b', now + 30_000);
  assert.equal(g.correct.b.points, 200);
  assert.equal(everyoneGuessed(g, ['a', 'b']), true);
  assert.equal(everyoneGuessed(g, ['a', 'b', 'c']), false);
  const r = revealRound(g, DRAW_WORDS, now);
  assert.equal(r.phase, 'RESULTS');
  assert.equal(r.lastResult?.drawerPoints, 50);
  assert.equal(r.lastResult?.word, DRAW_WORDS[d.wordIndex!].word);
});

test('sanitizeSegment validates and clamps', () => {
  assert.deepEqual(sanitizeSegment({ strokeId: 's1', color: '#ff0000', size: 99, points: [[1.5, -1], [0.5, 0.5]] }), {
    strokeId: 's1',
    color: '#ff0000',
    size: 40,
    points: [
      [1, 0],
      [0.5, 0.5],
    ],
  });
  assert.equal(sanitizeSegment({ strokeId: 's1', color: 'red', size: 4, points: [[0, 0]] }), null);
  assert.equal(sanitizeSegment({ strokeId: 's1', color: '#000000', size: 4, points: [] }), null);
  assert.equal(sanitizeSegment({ strokeId: 's1', color: '#000000', size: 4, points: [['x', 0]] }), null);
  assert.equal(sanitizeSegment(null), null);
});
