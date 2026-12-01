import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  totalDuelsFor,
  pickDuelists,
  createDuelGame,
  canPrepare,
  prepare,
  bothPrepared,
  startStandoff,
  canChangeMove,
  changeMove,
  lockIn,
  canBet,
  bet,
  skipBet,
  standoffSettled,
  winnerOf,
  showdown,
  nextDuel,
  spectators,
  DUEL_START_CHIPS,
  type DuelState,
} from '../src/modules/hub/games/duel/duel.logic.js';

const ids = ['a', 'b', 'c', 'd'];
const game = (): DuelState => ({ ...createDuelGame(ids, 5, 15, 0, () => 0.5), duelistIds: ['a', 'b'] });

test('number of duels and pairing', () => {
  assert.equal(totalDuelsFor(5, 4), 5);
  assert.equal(totalDuelsFor(3, 8), 8);
  assert.equal(totalDuelsFor(10, 10), 10);
  assert.equal(totalDuelsFor(20, 3), 12, 'capped');
  const pair = pickDuelists(ids, { a: 2, b: 2, c: 0, d: 0 }, null);
  assert.deepEqual([...pair].sort(), ['c', 'd'], 'players who dueled least go first');
  const next = pickDuelists(ids, { a: 0, b: 0, c: 5, d: 5 }, ['a', 'b']);
  assert.notDeepEqual([...next].sort(), ['a', 'b'], 'never the same pair twice in a row');
  assert.deepEqual([...pickDuelists(['x', 'y'], {}, ['x', 'y'])].sort(), ['x', 'y'], 'two players can repeat');
});

test('everyone starts with chips; spectators are everyone but the duelists', () => {
  const s = game();
  assert.ok(ids.every((id) => s.chips[id] === DUEL_START_CHIPS));
  assert.deepEqual(spectators(s), ['c', 'd']);
});

test('the move cycle', () => {
  const pair: [string, string] = ['a', 'b'];
  assert.equal(winnerOf({ a: 'draw', b: 'wait' }, pair), 'a');
  assert.equal(winnerOf({ a: 'wait', b: 'feint' }, pair), 'a');
  assert.equal(winnerOf({ a: 'feint', b: 'draw' }, pair), 'a');
  assert.equal(winnerOf({ a: 'wait', b: 'draw' }, pair), 'b');
  assert.equal(winnerOf({ a: 'draw', b: 'draw' }, pair), null);
});

test('prep: only duelists, valid moves; standoff fills missing moves', () => {
  let s = game();
  assert.equal(canPrepare(s, 'c', 'draw', null), false, 'spectators cannot duel');
  assert.equal(canPrepare(s, 'a', 'shoot', null), false);
  assert.equal(canPrepare(s, 'a', 'draw', 'feint'), true);
  s = prepare(s, 'a', 'draw', 'feint');
  assert.equal(bothPrepared(s), false);
  s = startStandoff(s, 15, 0, () => 0);
  assert.equal(s.phase, 'STANDOFF');
  assert.equal(s.moves.b, 'draw', 'random move for the duelist who did not pick');
  assert.equal(s.claims.b, null, 'silent declaration');
});

test('standoff: change move until locked; bets limited and only by spectators', () => {
  let s = startStandoff(prepare(prepare(game(), 'a', 'draw', 'draw'), 'b', 'wait', 'feint'), 15, 0);
  assert.equal(canChangeMove(s, 'a', 'feint'), true);
  s = lockIn(changeMove(s, 'a', 'feint'), 'a');
  assert.equal(canChangeMove(s, 'a', 'wait'), false, 'locked in');
  assert.equal(canBet(s, 'a', 'b', 10), false, 'duelists cannot bet');
  assert.equal(canBet(s, 'c', 'c', 10), false, 'bet on a duelist only');
  assert.equal(canBet(s, 'c', 'a', 15), false, 'fixed amounts');
  assert.equal(canBet(s, 'c', 'a', 50), true);
  assert.equal(canBet({ ...s, chips: { ...s.chips, c: 20 } }, 'c', 'a', 25), false, 'cannot bet more than you have');
  s = skipBet(bet(s, 'c', 'b', 25), 'd');
  assert.equal(standoffSettled(s), false, 'b has not locked in');
  assert.equal(standoffSettled(lockIn(s, 'b')), true);
});

test('showdown: stake, bluff bonus and bets', () => {
  // a declared "draw" but plays "feint" and beats b's real "draw": a bluff win
  let s = startStandoff(prepare(prepare(game(), 'a', 'feint', 'draw'), 'b', 'draw', 'draw'), 15, 0);
  s = bet(bet(s, 'c', 'a', 25), 'd', 'b', 50);
  s = showdown(s, 8, 0);
  const r = s.history[0];
  assert.equal(r.winnerId, 'a');
  assert.equal(r.bluffWin, true);
  assert.equal(r.deltas.a, 30 + 10);
  assert.equal(r.deltas.b, -30);
  assert.equal(r.deltas.c, 25);
  assert.equal(r.deltas.d, -50);
  assert.equal(s.chips.a, 140);
  assert.equal(s.chips.d, 50);
  assert.deepEqual(s.duelCounts, { a: 1, b: 1, c: 0, d: 0 });
});

test('tie returns everything; chips never go below zero', () => {
  let s = startStandoff(prepare(prepare(game(), 'a', 'wait', null), 'b', 'wait', null), 15, 0);
  s = showdown(bet(s, 'c', 'a', 50), 8, 0);
  assert.equal(s.history[0].winnerId, null);
  assert.ok(Object.values(s.chips).every((c) => c === 100));

  let poor = startStandoff(prepare(prepare({ ...game(), chips: { a: 100, b: 10, c: 100, d: 100 } }, 'a', 'draw', null), 'b', 'wait', null), 15, 0);
  poor = showdown(poor, 8, 0);
  assert.equal(poor.chips.b, 0);
  assert.equal(poor.history[0].deltas.a, 10, 'winner only takes what the loser had');
});

test('next duel rotates and the game finishes after the last duel', () => {
  let s = showdown(startStandoff(prepare(prepare(game(), 'a', 'draw', null), 'b', 'wait', null), 15, 0), 8, 0);
  s = nextDuel(s, 15, ids, 0);
  assert.equal(s.round, 2);
  assert.deepEqual([...s.duelistIds].sort(), ['c', 'd']);
  assert.equal(nextDuel({ ...s, round: 5 }, 15, ids, 0).phase, 'FINISHED');
  assert.equal(nextDuel(s, 15, ['a'], 0).phase, 'FINISHED', 'needs 2 players');
});
