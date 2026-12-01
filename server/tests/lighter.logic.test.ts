import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  totalTurnsFor,
  pickPromptIndex,
  createGame,
  canPass,
  randomReceiver,
  passLighter,
  nextTurn,
  computeWrap,
  LIGHTER_MAX_TURNS,
} from '../src/modules/hub/games/lighter/lighter.logic.js';
import { LIGHTER_PROMPTS } from '../src/modules/hub/games/lighter/prompts.js';

test('totalTurnsFor = rounds x players, clamped', () => {
  assert.equal(totalTurnsFor(5, 4), 20);
  assert.equal(totalTurnsFor(1, 2), 3);
  assert.equal(totalTurnsFor(10, 10), LIGHTER_MAX_TURNS);
});

test('pickPromptIndex avoids used prompts', () => {
  for (let i = 0; i < 30; i++) assert.equal(pickPromptIndex([0, 1, 2], 4), 3);
});

test('prompts are unique and non-empty', () => {
  assert.ok(LIGHTER_PROMPTS.length >= 40);
  assert.equal(new Set(LIGHTER_PROMPTS).size, LIGHTER_PROMPTS.length);
});

test('the lighter starts with the host and moves to whoever it is given to', () => {
  const now = 1_000;
  const s = createGame('host', 3, 30, 10, now, () => 0);
  assert.equal(s.holderId, 'host');
  assert.equal(s.phase, 'HOLDING');
  assert.equal(s.deadline, now + 30_000);

  const ids = ['host', 'a', 'b'];
  assert.equal(canPass(s, 'host', 'a', ids), true);
  assert.equal(canPass(s, 'a', 'b', ids), false, 'only the holder can pass');
  assert.equal(canPass(s, 'host', 'host', ids), false, 'not to yourself');
  assert.equal(canPass(s, 'host', 'ghost', ids), false, 'only to players in the room');

  const p = passLighter(s, 'a', false, now);
  assert.equal(p.phase, 'PASSED');
  assert.equal(p.holderId, 'a');
  assert.deepEqual(p.history, [{ turn: 1, fromId: 'host', toId: 'a', promptIndex: s.promptIndex, random: false }]);
  assert.equal(canPass(p, 'a', 'b', ids), false, 'no passing during the PASSED reveal');

  const t2 = nextTurn(p, 10, now, () => 0);
  assert.equal(t2.turn, 2);
  assert.equal(t2.phase, 'HOLDING');
  assert.equal(t2.holderId, 'a');
  assert.notEqual(t2.promptIndex, s.promptIndex);
  assert.equal(canPass(t2, 'a', 'host', ids), true, 'can give it straight back');
});

test('the game finishes after the last pass', () => {
  let s = createGame('h', 2, 30, 10, 0);
  s = nextTurn(passLighter(s, 'a', false, 0), 10, 0);
  s = nextTurn(passLighter(s, 'h', true, 0), 10, 0);
  assert.equal(s.phase, 'FINISHED');
  assert.equal(s.history.length, 2);
  assert.equal(s.history[1].random, true);
});

test('randomReceiver never picks the holder', () => {
  const s = createGame('h', 3, 30, 10);
  for (let i = 0; i < 30; i++) assert.notEqual(randomReceiver(s, ['h', 'a', 'b']), 'h');
  assert.equal(randomReceiver(s, ['h']), null);
});

test('computeWrap: counts, top receiver, closest pair, never received', () => {
  const pass = (fromId: string, toId: string, turn: number) => ({ turn, fromId, toId, promptIndex: 0, random: false });
  const w = computeWrap([pass('h', 'a', 1), pass('a', 'h', 2), pass('h', 'a', 3), pass('a', 'b', 4)], ['h', 'a', 'b', 'c']);
  assert.deepEqual(w.receivedCounts, { h: 1, a: 2, b: 1, c: 0 });
  assert.deepEqual(w.topReceiverIds, ['a']);
  assert.deepEqual(w.closestPair, { aId: 'a', bId: 'h', count: 3 });
  assert.deepEqual(w.neverReceivedIds, ['c']);

  const none = computeWrap([], ['h']);
  assert.deepEqual(none.topReceiverIds, []);
  assert.equal(none.closestPair, null);
});
