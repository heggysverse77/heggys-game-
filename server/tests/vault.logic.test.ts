import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  snitchCountFor,
  crewSizeFor,
  makeTarget,
  assignRoles,
  roleCounts,
  createVaultGame,
  nextBoss,
  canPropose,
  propose,
  autoCrew,
  canApprove,
  approve,
  resolveApproval,
  canPlay,
  playCard,
  autoPlayMissing,
  playedValues,
  effectiveValue,
  revealHeist,
  canPeek,
  peek,
  afterReveal,
  canGuard,
  guard,
  canVote,
  vote,
  majorityAccused,
  endNight,
  nextNight,
  VAULT_POINTS,
  type VaultState,
  type VaultCard,
} from '../src/modules/hub/games/vault/vault.logic.js';

const SECS = { propose: 30, heist: 30, result: 10 };
const five = ['a', 'b', 'c', 'd', 'e'];

/** A game with fixed roles: a = snitch, b = expert, c = forger, d = guard, e = member. */
const fixed = (): VaultState => {
  const s = createVaultGame(five, 30, 0, () => 0.3);
  return {
    ...s,
    roles: { a: 'snitch', b: 'expert', c: 'forger', d: 'guard', e: 'member' },
    snitchIds: ['a'],
    bossId: 'b',
    crewSize: 2,
    target: { min: 9, max: 12 },
  };
};

const card = (id: string, value: number): VaultCard => ({ id, value, suit: '♠' });
const withHands = (s: VaultState, values: Record<string, number>): VaultState => ({
  ...s,
  hands: Object.fromEntries(Object.entries(values).map(([id, v]) => [id, [card(`${id}1`, v), card(`${id}2`, 5)]])),
});

test('table setup: snitch count, crew sizes, targets, roles', () => {
  assert.equal(snitchCountFor(4), 1);
  assert.equal(snitchCountFor(5), 1);
  assert.equal(snitchCountFor(6), 2);
  assert.deepEqual([1, 2, 3, 4, 5].map((n) => crewSizeFor(5, n)), [2, 3, 2, 3, 3]);
  assert.deepEqual([1, 2, 3, 4, 5].map((n) => crewSizeFor(8, n)), [4, 5, 4, 5, 5]);
  assert.ok(crewSizeFor(4, 2) <= 3, 'crew never includes everyone');
  for (let i = 0; i < 50; i++) {
    const t = makeTarget(3);
    assert.ok(t.min >= 3 && t.max - t.min === 4);
  }
  const { roles, snitchIds } = assignRoles(['a', 'b', 'c', 'd', 'e', 'f', 'g']);
  assert.equal(snitchIds.length, 2);
  const counts = roleCounts(roles);
  assert.equal(counts.snitch, 2);
  assert.equal(counts.expert, 2, '5 gang members: expert, forger, guard, member, expert');
  assert.equal(counts.forger, 1);
});

test('boss proposes a crew of the right size; boss rotates in seat order', () => {
  const s = fixed();
  assert.equal(canPropose(s, 'c', ['c', 'd']), false, 'only the boss');
  assert.equal(canPropose(s, 'b', ['b']), false, 'wrong size');
  assert.equal(canPropose(s, 'b', ['b', 'b']), false, 'no duplicates');
  assert.equal(canPropose(s, 'b', ['b', 'e']), true);
  assert.deepEqual(autoCrew(s).length, 2);
  assert.ok(autoCrew(s).includes('b'));
  assert.equal(nextBoss(s, 'e'), 'a', 'the table is round');
  assert.equal(nextBoss({ ...s, jailed: ['c'] }, 'b'), 'd', 'jailed players are skipped');
});

test('approval: majority yes starts the heist, silence counts as yes', () => {
  let s = propose(fixed(), ['b', 'e'], 20, 0);
  assert.equal(s.phase, 'APPROVE');
  s = approve(s, 'a', false);
  s = approve(s, 'c', false);
  assert.equal(canApprove(s, 'a'), false, 'one vote each');
  const r = resolveApproval(s, SECS, 0); // b, d, e silent = yes
  assert.equal(r.phase, 'HEIST');
  assert.equal(r.proposals[0].approved, true);
  assert.equal(r.proposals[0].approvals.a, false);
});

test('rejections pass the boss on; the third rejection is an automatic alarm', () => {
  let s = fixed();
  for (let i = 0; i < 3; i++) {
    const boss = s.bossId;
    s = propose(s, autoCrew(s), 20, 0);
    for (const id of ['a', 'b', 'c']) s = approve(s, id, false);
    s = resolveApproval(s, SECS, 0);
    if (i < 2) {
      assert.equal(s.phase, 'PROPOSE');
      assert.equal(s.bossId, nextBoss(fixed(), boss));
      assert.equal(s.rejections, i + 1);
    }
  }
  assert.equal(s.phase, 'NIGHT_END');
  assert.equal(s.alarms, 1);
  assert.equal(s.history[0].autoFail, true);
  assert.equal(s.history[0].proposals.length, 3);
  assert.equal(s.history[0].points.a, VAULT_POINTS.heistFailPerSnitch);
});

test('heist: only crew plays, forger flips once, values are effective', () => {
  let s = withHands(fixed(), { a: 9, b: 4, c: 3, d: 5, e: 6 });
  s = resolveApproval(propose(s, ['b', 'c'], 20, 0), SECS, 0);
  assert.equal(canPlay(s, 'a', 'a1'), false, 'not on the crew');
  assert.equal(canPlay(s, 'b', 'b1', true), false, 'only the forger can forge');
  assert.equal(canPlay(s, 'c', 'c1', true), true);
  s = playCard(s, 'c', 'c1', true); // 3 -> 7
  assert.equal(canPlay(s, 'c', 'c2'), false, 'one card per heist');
  s = playCard(s, 'b', 'b1');
  assert.equal(effectiveValue(3, true), 7);
  assert.deepEqual(playedValues(s), [4, 7]);
  s = revealHeist(s, 20, 0);
  assert.equal(s.phase, 'REVEAL');
  s = afterReveal(s, 30, 10, 0);
  assert.equal(s.phase, 'NIGHT_END', '11 is inside 9..12');
  assert.equal(s.successes, 1);
  assert.equal(s.history[0].points.b, VAULT_POINTS.heistSuccessPerGangMember);
  assert.equal(s.history[0].points.a, undefined);
  assert.equal(s.hands.c.length, 2, 'played card replaced by a new one');
  assert.ok(!s.hands.c.some((x) => x.id === 'c1'));
  assert.ok(s.usedAbilities.includes('c'));
});

test('expert peeks once at a crew member; guard protects once; protected votes do not count', () => {
  let s = withHands(fixed(), { a: 9, b: 4, c: 3, d: 5, e: 6 });
  s = resolveApproval(propose(s, ['a', 'e'], 20, 0), SECS, 0);
  s = playCard(playCard(s, 'a', 'a1'), 'e', 'e1'); // 9 + 6 = 15 -> fail
  s = revealHeist(s, 20, 0);
  assert.equal(canPeek(s, 'c', 'a'), false, 'not an expert');
  assert.equal(canPeek(s, 'b', 'c'), false, 'target must be on the crew');
  s = peek(s, 'b', 'a');
  assert.deepEqual(s.peeks.b, { targetId: 'a', value: 9, forged: false });
  assert.equal(canPeek(s, 'b', 'e'), false, 'once per game');

  s = afterReveal(s, 30, 10, 0);
  assert.equal(s.phase, 'VOTE');
  assert.equal(canGuard(s, 'd', 'e'), true);
  s = guard(s, 'd', 'e');
  assert.equal(canGuard(s, 'd', 'b'), false);
  assert.equal(canVote(s, 'a', 'a'), false);
  assert.equal(majorityAccused({ b: 'e', c: 'e', d: 'e', a: 'e' }, 5, 'e'), null);

  s = vote(s, 'a', 'e');
  s = vote(s, 'b', 'a');
  s = vote(s, 'c', 'a');
  s = vote(s, 'd', 'a');
  s = vote(s, 'e', 'a');
  s = endNight(s, 10, 0);
  const r = s.history[0];
  assert.equal(r.accusedId, 'a');
  assert.equal(r.accusedWasSnitch, true);
  assert.equal(r.protectedId, 'e');
  assert.deepEqual(s.jailed, ['a']);
  assert.equal(s.winner, 'gang');
  assert.equal(s.winReason, 'SNITCHES_CAUGHT');
  assert.equal(r.points.b, VAULT_POINTS.correctVote + VAULT_POINTS.winningSide);
});

test('two snitches: jailing one keeps the game going; a wrong accusation is an alarm', () => {
  const six = ['a', 'b', 'c', 'd', 'e', 'f'];
  let s: VaultState = {
    ...createVaultGame(six, 30, 0),
    roles: { a: 'snitch', f: 'snitch', b: 'expert', c: 'forger', d: 'guard', e: 'member' },
    snitchIds: ['a', 'f'],
    bossId: 'b',
    crewSize: 3,
    target: { min: 100, max: 101 }, // impossible: always fails
  };
  s = resolveApproval(propose(s, ['a', 'b', 'c'], 20, 0), SECS, 0);
  s = afterReveal(revealHeist(autoPlayMissing(s), 20, 0), 30, 10, 0);
  for (const id of ['b', 'c', 'd', 'e']) s = vote(s, id, 'a');
  s = endNight(s, 10, 0);
  assert.deepEqual(s.jailed, ['a']);
  assert.equal(s.winner, null);
  assert.equal(s.history[0].points.f, VAULT_POINTS.heistFailPerSnitch, 'free snitch scores the failure');

  s = nextNight(s, 30, 0);
  assert.equal(s.phase, 'PROPOSE');
  assert.equal(s.bossId, 'c');
  assert.equal(canPropose(s, 'c', ['c', 'a', 'b'].slice(0, s.crewSize)), false, 'jailed players cannot join');
  s = { ...s, target: { min: 100, max: 101 } };
  s = resolveApproval(propose(s, autoCrew(s), 20, 0), SECS, 0);
  s = afterReveal(revealHeist(autoPlayMissing(s), 20, 0), 30, 10, 0);
  assert.equal(canVote(s, 'a', 'b'), false, 'jailed players do not vote');
  for (const id of ['b', 'c', 'd', 'f']) s = vote(s, id, 'e');
  s = endNight(s, 10, 0);
  assert.equal(s.history[1].accusedWasSnitch, false);
  assert.equal(s.alarms, 3, 'two failed heists + one wrong accusation');
  assert.equal(s.winner, 'snitch');
  assert.equal(s.history[1].points.f, VAULT_POINTS.heistFailPerSnitch + VAULT_POINTS.wrongAccusationPerSnitch + VAULT_POINTS.winningSide);
  assert.equal(s.history[1].points.a, VAULT_POINTS.winningSide, 'jailed snitch still wins with the side');
  assert.equal(nextNight(s, 30, 0).phase, 'FINISHED');
});

test('gang wins with three heists', () => {
  let s = fixed();
  for (let night = 1; night <= 3; night++) {
    s = { ...s, target: { min: 0, max: 99 } };
    s = resolveApproval(propose(s, autoCrew(s), 20, 0), SECS, 0);
    s = afterReveal(revealHeist(autoPlayMissing(s), 20, 0), 30, 10, 0);
    if (night < 3) s = nextNight(s, 30, 0);
  }
  assert.equal(s.successes, 3);
  assert.equal(s.winner, 'gang');
  assert.equal(s.winReason, 'HEISTS_DONE');
});
