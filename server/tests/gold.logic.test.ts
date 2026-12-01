import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  totalMinesFor,
  randomMineValue,
  hintHolds,
  isPlausible,
  trueHint,
  falseHint,
  dealMine,
  createGoldGame,
  canSignal,
  giveSignal,
  startBidding,
  canBid,
  placeBid,
  auctionWinner,
  reveal,
  nextMine,
  estimateFromHint,
  GOLD_START,
  type GoldState,
} from '../src/modules/hub/games/gold/gold.logic.js';

const ids = ['a', 'b', 'c'];

test('mine values are multiples of 5 between 10 and 100', () => {
  for (let i = 0; i < 200; i++) {
    const v = randomMineValue();
    assert.ok(v >= 10 && v <= 100 && v % 5 === 0, `bad value ${v}`);
  }
  assert.equal(totalMinesFor(5), 5);
  assert.equal(totalMinesFor(1), 3);
  assert.equal(totalMinesFor(10), 8);
});

test('true hints always hold, false hints never do, and every hint is plausible (for every value)', () => {
  for (let v = 10; v <= 100; v += 5) {
    for (let i = 0; i < 60; i++) {
      const t = trueHint(v);
      const f = falseHint(v);
      assert.equal(hintHolds(t, v), true, `true hint ${JSON.stringify(t)} fails for ${v}`);
      assert.equal(hintHolds(f, v), false, `false hint ${JSON.stringify(f)} holds for ${v}`);
      assert.ok(isPlausible(t), `useless true hint ${JSON.stringify(t)} for ${v}`);
      assert.ok(isPlausible(f), `give-away fake hint ${JSON.stringify(f)} for ${v}`);
    }
  }
  assert.equal(isPlausible({ kind: 'below', n: 115 }), false);
  assert.equal(isPlausible({ kind: 'above', n: 100 }), false);
  assert.equal(isPlausible({ kind: 'above', n: 50 }), true);
});

test('dealing: exactly one fake hint per mine', () => {
  for (let i = 0; i < 50; i++) {
    const d = dealMine(ids);
    const fakes = ids.filter((id) => !hintHolds(d.hints[id], d.mineValue));
    assert.deepEqual(fakes, [d.fakeHolderId]);
  }
});

const game = (): GoldState => ({ ...createGoldGame(ids, 3, 20, 0), mineValue: 60 });

test('new game: everyone has 100 gold; signals only in scouting', () => {
  const s = game();
  assert.ok(ids.every((id) => s.gold[id] === GOLD_START));
  assert.equal(canSignal(s, 'a', 'rich'), true);
  assert.equal(canSignal(s, 'a', 'gold!!'), false);
  assert.equal(canSignal(s, 'zz', 'rich'), false);
  assert.equal(canBid(s, 'a', 10), false, 'no bidding while scouting');
  assert.equal(giveSignal(s, 'a', 'poor').signals.a, 'poor');
});

test('bids: 0..your gold, integers only', () => {
  const s = startBidding(game(), 20, 0);
  assert.equal(canBid(s, 'a', 0), true);
  assert.equal(canBid(s, 'a', 100), true);
  assert.equal(canBid(s, 'a', 101), false);
  assert.equal(canBid(s, 'a', 12.5), false);
  assert.equal(canBid(s, 'a', -5), false);
});

test('auction: highest wins, earliest on a tie, zero never wins', () => {
  assert.equal(auctionWinner({ a: { amount: 30, at: 5 }, b: { amount: 50, at: 9 } }), 'b');
  assert.equal(auctionWinner({ a: { amount: 50, at: 5 }, b: { amount: 50, at: 2 } }), 'b');
  assert.equal(auctionWinner({ a: { amount: 0, at: 1 } }), null);
  assert.equal(auctionWinner({}), null);
});

test('reveal: winner pays and digs up the value (profit or loss)', () => {
  let s = startBidding(game(), 20, 0);
  s = placeBid(placeBid(placeBid(s, 'a', 40, 1), 'b', 75, 2), 'c', 0, 3);
  s = reveal(s, 10, 0);
  const r = s.history[0];
  assert.equal(r.winnerId, 'b');
  assert.equal(r.price, 75);
  assert.equal(r.profit, -15, 'paid 75 for a 60 mine');
  assert.equal(s.gold.b, 85);
  assert.equal(s.gold.a, 100);
  assert.deepEqual(r.bids, { a: 40, b: 75, c: 0 });
  assert.equal(r.fakeHolderId, s.fakeHolderId);

  let cheap = startBidding(game(), 20, 0);
  cheap = reveal(placeBid(cheap, 'c', 20, 1), 10, 0);
  assert.equal(cheap.gold.c, 140, 'paid 20 for 60');
});

test('changing a bid keeps the timestamp only if the amount is the same', () => {
  let s = startBidding(game(), 20, 0);
  s = placeBid(s, 'a', 30, 1);
  assert.equal(placeBid(s, 'a', 30, 9).bids.a.at, 1);
  assert.equal(placeBid(s, 'a', 35, 9).bids.a.at, 9);
});

test('next mine deals fresh hints; game ends after the last mine', () => {
  let s = reveal(startBidding(game(), 20, 0), 10, 0);
  const n = nextMine(s, 20, 0);
  assert.equal(n.round, 2);
  assert.equal(n.phase, 'SCOUT');
  assert.deepEqual(n.bids, {});
  assert.equal(Object.keys(n.hints).length, 3);
  assert.equal(nextMine({ ...s, round: 3 }, 20, 0).phase, 'FINISHED');
});

test('bot estimates are within the value range', () => {
  assert.equal(estimateFromHint({ kind: 'between', lo: 30, hi: 60 }), 45);
  assert.equal(estimateFromHint({ kind: 'above', n: 95 }), 100);
  assert.equal(estimateFromHint({ kind: 'below', n: 15 }), 10);
});
