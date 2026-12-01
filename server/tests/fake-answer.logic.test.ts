import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  validateLie,
  createWritingRound,
  startChoosing,
  canChoose,
  scoreRound,
  revealRound,
  pickBotLie,
  allDone,
  FAKE_ANSWER_MIN_OPTIONS,
  type FakeAnswerState,
} from '../src/modules/hub/games/fake-answer/fake-answer.logic.js';
import { FAKE_ANSWER_QUESTIONS, type FakeAnswerQuestion } from '../src/modules/hub/games/fake-answer/questions.js';
import { normalizeArabicText } from '../src/utils/arabic.nlp.js';

const octopus: FakeAnswerQuestion = {
  text: 'الأخطبوط عنده ____ قلوب',
  answer: '3',
  alternates: ['ثلاثة', 'تلاته', 'three'],
  houseLies: ['5', '2', '8'],
};
const sudan: FakeAnswerQuestion = {
  text: 'أكتر بلد فيها أهرامات ____',
  answer: 'السودان',
  alternates: ['sudan'],
  houseLies: ['المكسيك', 'بيرو', 'الصين'],
};

test('validateLie rejects the truth in any spelling', () => {
  assert.equal(validateLie('3', octopus, []), 'IS_TRUTH');
  assert.equal(validateLie('٣', octopus, []), 'IS_TRUTH');
  assert.equal(validateLie('تلاتة', octopus, []), 'IS_TRUTH');
  assert.equal(validateLie('Three', octopus, []), 'IS_TRUTH');
  assert.equal(validateLie('سودان', sudan, []), 'IS_TRUTH');
  assert.equal(validateLie('السوداان', sudan, []), 'IS_TRUTH');
});

test('validateLie rejects duplicates of other lies, empty and too long', () => {
  assert.equal(validateLie('المكسيك', sudan, ['مكسيك']), 'TAKEN');
  assert.equal(validateLie('   ', sudan, []), 'EMPTY');
  assert.equal(validateLie('ا'.repeat(41), sudan, []), 'TOO_LONG');
  assert.equal(validateLie('مصر', sudan, ['المكسيك']), 'OK');
  assert.equal(validateLie('4', octopus, []), 'OK');
});

test('every question bank entry is internally consistent', () => {
  for (const q of FAKE_ANSWER_QUESTIONS) {
    assert.ok(q.text.includes('____'), `missing blank: ${q.text}`);
    assert.ok(normalizeArabicText(q.answer), `empty answer: ${q.text}`);
    assert.ok(q.houseLies.length >= 3, `needs 3 house lies: ${q.text}`);
    for (const lie of q.houseLies) {
      assert.equal(validateLie(lie, q, []), 'OK', `house lie "${lie}" is too close to the truth for: ${q.text}`);
    }
  }
});

const playing = (lies: Record<string, string>): FakeAnswerState => ({
  ...createWritingRound(null, 1, 3, 30, 10, 0, () => 0),
  lies,
});

test('startChoosing includes truth + every lie and tops up with house lies', () => {
  const s = startChoosing(playing({ a: '7', b: '4' }), octopus, 30, 0, () => 0.5);
  assert.equal(s.phase, 'CHOOSING');
  const texts = s.options.map((o) => o.text).sort();
  assert.ok(texts.includes('3') && texts.includes('7') && texts.includes('4'));
  assert.equal(s.options.length, FAKE_ANSWER_MIN_OPTIONS);
  assert.equal(new Set(s.options.map((o) => o.id)).size, s.options.length);
  assert.equal(s.options.filter((o) => o.kind === 'truth').length, 1);
});

test('house lies never duplicate a player lie', () => {
  const s = startChoosing(playing({ a: '5' }), octopus, 30, 0, () => 0);
  assert.equal(s.options.filter((o) => normalizeArabicText(o.text) === '5').length, 1);
});

test('canChoose blocks your own lie', () => {
  const s = startChoosing(playing({ a: '7', b: '4' }), octopus, 30, 0, () => 0.3);
  const aLie = s.options.find((o) => o.authorId === 'a')!;
  const truth = s.options.find((o) => o.kind === 'truth')!;
  assert.equal(canChoose(s, 'a', aLie.id), false);
  assert.equal(canChoose(s, 'b', aLie.id), true);
  assert.equal(canChoose(s, 'a', truth.id), true);
  assert.equal(canChoose(s, 'a', 'nope'), false);
});

test('scoring: +200 for the truth, +100 per player fooled', () => {
  const s0 = startChoosing(playing({ a: '7', b: '4', c: '9' }), octopus, 30, 0, () => 0.7);
  const id = (pred: (o: (typeof s0.options)[number]) => boolean) => s0.options.find(pred)!.id;
  const truth = id((o) => o.kind === 'truth');
  const aLie = id((o) => o.authorId === 'a');
  const s = { ...s0, choices: { a: truth, b: aLie, c: aLie, d: truth } };
  const r = scoreRound(s);
  assert.deepEqual(r.truthFinders.sort(), ['a', 'd']);
  assert.equal(r.points.a, 200 + 2 * 100);
  assert.equal(r.points.d, 200);
  assert.equal(r.points.b, undefined);
  assert.deepEqual(r.pickedBy[aLie].sort(), ['b', 'c']);

  const revealed = revealRound(s, 0);
  assert.equal(revealed.phase, 'RESULTS');
  assert.equal(revealed.lastResult?.truthOptionId, truth);
});

test('pickBotLie returns a valid house lie not already used', () => {
  const lie = pickBotLie(octopus, ['5', '2'], () => 0);
  assert.equal(lie, '8');
  assert.equal(pickBotLie(octopus, ['5', '2', '8']), null);
});

test('createWritingRound avoids repeating questions', () => {
  const r1 = createWritingRound(null, 1, 3, 30, 3, 0, () => 0);
  const r2 = createWritingRound(r1, 2, 3, 30, 3, 0, () => 0);
  const r3 = createWritingRound(r2, 3, 3, 30, 3, 0, () => 0);
  assert.equal(new Set([r1.questionIndex, r2.questionIndex, r3.questionIndex]).size, 3);
});

test('allDone', () => {
  assert.equal(allDone({ a: 'x', b: 'y' }, ['a', 'b']), true);
  assert.equal(allDone({ a: 'x' }, ['a', 'b']), false);
});
