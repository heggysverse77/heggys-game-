import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  areNeighbors,
  nameLength,
  fits,
  matching,
  trueClue,
  fakeOptions,
  createWillGame,
  canShare,
  share,
  allShared,
  endClueRound,
  canVote,
  vote,
  allVoted,
  revealHeir,
  nextWill,
  totalWillsFor,
  primeSuspects,
  type WillContext,
} from '../src/modules/hub/games/will/will.logic.js';

const ctx: WillContext = {
  order: ['a', 'b', 'c', 'd', 'e'],
  names: { a: 'منى', b: 'كريم', c: 'سارة', d: 'Omar', e: 'عبدالرحمن' },
  hostId: 'a',
};

test('seating and names', () => {
  assert.equal(areNeighbors(ctx.order, 'a', 'b'), true);
  assert.equal(areNeighbors(ctx.order, 'a', 'e'), true, 'the table is round');
  assert.equal(areNeighbors(ctx.order, 'a', 'c'), false);
  assert.equal(nameLength('عبد الرحمن'), 9);
  assert.equal(nameLength('Omar'), 4);
});

test('clue evaluation', () => {
  assert.equal(fits({ kind: 'notPlayer', playerId: 'b' }, 'b', ctx), false);
  assert.equal(fits({ kind: 'neighbor', playerId: 'c' }, 'b', ctx), true);
  assert.equal(fits({ kind: 'nameHas', letter: 'ر' }, 'b', ctx), true);
  assert.equal(fits({ kind: 'nameHas', letter: 'o' }, 'd', ctx), true, 'case-insensitive');
  assert.equal(fits({ kind: 'nameLonger', n: 4 }, 'e', ctx), true);
  assert.equal(fits({ kind: 'nameShorterEq', n: 3 }, 'a', ctx), true);
  assert.equal(fits({ kind: 'isHost', value: true }, 'a', ctx), true);
  assert.deepEqual(matching({ kind: 'nameHas', letter: 'ر' }, ctx).sort(), ['b', 'c', 'e']);
});

test('true clues always fit the heir; fake clues never do and always frame someone', () => {
  for (const heir of ctx.order) {
    for (let i = 0; i < 40; i++) {
      const t = trueClue(heir, ctx, []);
      assert.equal(fits(t, heir, ctx), true, `true clue ${JSON.stringify(t)} misses heir ${heir}`);
      const fakes = fakeOptions(heir, ctx);
      assert.equal(fakes.length, 3);
      for (const f of fakes) {
        assert.equal(fits(f, heir, ctx), false, `fake ${JSON.stringify(f)} fits heir ${heir}`);
        assert.ok(matching(f, ctx).length >= 1, 'a fake clue must point at somebody');
      }
    }
  }
});

test('true clues prefer not to give the heir away alone', () => {
  let giveaways = 0;
  for (let i = 0; i < 200; i++) if (matching(trueClue('c', ctx, []), ctx).length === 1) giveaways++;
  assert.equal(giveaways, 0);
});

test('a will: two clue rounds, heir picks a fake, everyone else reads a true clue', () => {
  let s = createWillGame(ctx, 2, 30, 0, () => 0.5);
  const heir = s.heirId;
  const innocent = ctx.order.find((id) => id !== heir)!;
  assert.equal(Object.keys(s.privateClues).length, 4, 'everyone but the heir gets a clue');
  assert.ok(!(heir in s.privateClues));
  assert.equal(canShare(s, heir), false, 'the heir must pick an option');
  assert.equal(canShare(s, heir, 2), true);
  assert.equal(canShare(s, innocent), true);
  s = share(s, heir, 1);
  assert.equal(canShare(s, heir, 0), false, 'one clue per round');
  assert.equal(fits(s.shared[0].clue, heir, ctx), false, 'heir shared a fake');
  for (const id of ctx.order) if (id !== heir) s = share(s, id);
  assert.equal(allShared(s), true);
  assert.ok(s.shared.filter((x) => x.by !== heir).every((x) => fits(x.clue, heir, ctx)));

  s = endClueRound(s, 30, 30, 0);
  assert.equal(s.clueRound, 2);
  assert.equal(s.phase, 'CLUE');
  s = endClueRound(s, 30, 30, 0); // nobody shared: everyone auto-shares
  assert.equal(s.phase, 'VOTE');
  assert.equal(s.shared.length, 10);
});

test('voting and scoring', () => {
  let s = createWillGame(ctx, 2, 30, 0, () => 0.1);
  s = endClueRound(endClueRound(s, 30, 30, 0), 30, 30, 0);
  const heir = s.heirId;
  const others = ctx.order.filter((id) => id !== heir);
  assert.equal(canVote(s, heir, heir), false, 'no self-vote');
  // 3 of 4 find the heir, one is fooled; the heir votes someone
  s = vote(s, others[0], heir);
  s = vote(s, others[1], heir);
  s = vote(s, others[2], heir);
  s = vote(s, others[3], others[0]);
  s = vote(s, heir, others[0]);
  assert.equal(allVoted(s), true);
  s = revealHeir(s, 10, 0);
  const r = s.history[0];
  assert.deepEqual(r.correctVoters.sort(), [others[0], others[1], others[2]].sort());
  assert.equal(r.points[others[0]], 100);
  assert.equal(r.points[others[3]], undefined);
  assert.equal(r.points[heir], 50, 'one wrong vote, but most found them');

  let fooled = createWillGame(ctx, 2, 30, 0, () => 0.1);
  fooled = endClueRound(endClueRound(fooled, 30, 30, 0), 30, 30, 0);
  const h2 = fooled.heirId;
  const o2 = ctx.order.filter((id) => id !== h2);
  // only the first player finds the heir; the other three accuse an innocent (never themselves)
  o2.forEach((id, i) => {
    const target = i === 0 ? h2 : o2.find((x) => x !== id)!;
    fooled = vote(fooled, id, target);
  });
  fooled = revealHeir(fooled, 10, 0);
  assert.equal(fooled.history[0].points[h2], 3 * 50 + 150, 'heir escaped: 3 wrong votes + escape bonus');
});

test('wills count and the game ends after the last will', () => {
  assert.equal(totalWillsFor(5), 3);
  assert.equal(totalWillsFor(1), 2);
  assert.equal(totalWillsFor(10), 4);
  let s = createWillGame(ctx, 2, 30, 0);
  s = revealHeir(endClueRound(endClueRound(s, 30, 30, 0), 30, 30, 0), 10, 0);
  const n = nextWill(s, 30, 0);
  assert.equal(n.round, 2);
  assert.equal(n.clueRound, 1);
  assert.deepEqual(n.shared, []);
  assert.equal(n.history.length, 1);
  assert.equal(nextWill({ ...s, round: 2 }, 30, 0).phase, 'FINISHED');
});

test('bots suspect the players who fit the most clues', () => {
  let s = createWillGame(ctx, 2, 30, 0);
  s = { ...s, shared: [{ by: 'x', clueRound: 1, clue: { kind: 'nameHas', letter: 'ر' } }, { by: 'y', clueRound: 1, clue: { kind: 'nameLonger', n: 4 } }] };
  assert.deepEqual(primeSuspects(s, 'a'), ['e']);
});
