import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  splitTeams,
  pickScouts,
  buildBoard,
  createMapGame,
  guessersOf,
  clueProblem,
  canGiveClue,
  giveClue,
  passTurn,
  canMark,
  mark,
  canOpen,
  canEndTurn,
  openCard,
  nextMap,
  totalMapsFor,
  botClue,
  botGuess,
  MAP_TEAM_GOLD,
  MAP_GOLD_TARGET,
  MAP_POINTS,
  type MapCard,
  type MapState,
} from '../src/modules/hub/games/map/map.logic.js';
import { MAP_THEMES, MAP_WORDS } from '../src/modules/hub/games/map/map.words.js';

const SECS = { clue: 60, result: 10 };
const ids = ['a', 'b', 'c', 'd', 'e'];

const card = (word: string, owner: MapCard['owner'], gold = 0, theme = 'x'): MapCard => ({ word, theme, owner, gold, revealed: false, revealedBy: null });

/** A small known board; team A = a, c, e (scout a); team B = b, d (scout b); A starts. */
const fixed = (board: MapCard[]): MapState => ({ ...createMapGame(ids, 2, 60, 0), board, startTeam: 'A', turn: 'A', scouts: { A: 'a', B: 'b' } });

test('word bank: no duplicate words and no theme name used as a board word', () => {
  const words = MAP_WORDS.map((w) => w.word);
  assert.equal(new Set(words).size, words.length);
  for (const theme of Object.keys(MAP_THEMES)) assert.ok(!words.includes(theme), theme);
});

test('teams, scouts and the board', () => {
  const teams = splitTeams(ids);
  assert.deepEqual(teams, { a: 'A', b: 'B', c: 'A', d: 'B', e: 'A' });
  assert.deepEqual(pickScouts(teams, ids, 1), { A: 'a', B: 'b' });
  assert.deepEqual(pickScouts(teams, ids, 2), { A: 'c', B: 'd' }, 'scouts rotate each map');
  const board = buildBoard();
  assert.equal(board.length, 20);
  assert.equal(board.filter((c) => c.owner === 'dynamite').length, 1);
  for (const t of ['A', 'B'] as const) {
    const own = board.filter((c) => c.owner === t);
    assert.equal(own.length, MAP_TEAM_GOLD.length);
    assert.deepEqual(own.map((c) => c.gold).sort(), [...MAP_TEAM_GOLD].sort());
  }
  assert.ok(board.filter((c) => c.owner === 'neutral').every((c) => c.gold === 0));
  assert.equal(totalMapsFor(5), 2);
  assert.equal(totalMapsFor(1), 1);
  assert.equal(totalMapsFor(20), 3);
});

test('clue rules: one word, never a word on the map (or close to it)', () => {
  const s = fixed([card('سمكة', 'A', 3), card('قمر', 'B', 1), card('مركب', 'neutral'), card('الشمس', 'dynamite')]);
  assert.equal(clueProblem(s, ''), 'EMPTY');
  assert.equal(clueProblem(s, 'بحر واسع'), 'MULTI_WORD');
  assert.equal(clueProblem(s, 'سمكه'), 'ON_BOARD', 'normalized match');
  assert.equal(clueProblem(s, 'سمكات'), 'ON_BOARD', 'contains a board word');
  assert.equal(clueProblem(s, 'شمس'), 'ON_BOARD', 'article stripped');
  assert.equal(clueProblem(s, 'بحر'), null);
  const revealed = { ...s, board: s.board.map((c, i) => (i === 0 ? { ...c, revealed: true } : c)) };
  assert.equal(clueProblem(revealed, 'سمكة'), null, 'opened words are free to use');

  assert.equal(canGiveClue(s, 'b', 'بحر', 2), false, 'not your turn');
  assert.equal(canGiveClue(s, 'c', 'بحر', 2), false, 'only the scout');
  assert.equal(canGiveClue(s, 'a', 'بحر', 0), false);
  assert.equal(canGiveClue(s, 'a', 'بحر', 7), false);
  assert.equal(canGiveClue(s, 'a', 'بحر', 2), true);
});

test('guessing: own gold continues, up to count + 1; neutral and enemy cards end the turn', () => {
  let s = fixed([card('w0', 'A', 1), card('w1', 'A', 2), card('w2', 'B', 3), card('w3', 'neutral'), card('w4', 'A', 1), card('w5', 'dynamite')]);
  s = giveClue(s, 'كلمة', 1, 90, 0);
  assert.equal(s.phase, 'GUESS');
  assert.deepEqual(guessersOf(s, 'A'), ['c', 'e']);
  assert.equal(canOpen(s, 'a', 0), false, 'the scout does not guess');
  assert.equal(canOpen(s, 'b', 0), false, 'other team waits');
  assert.equal(canMark(s, 'c', 1), true);
  s = mark(s, 'c', 1);
  assert.equal(s.marks.c, 1);
  s = openCard(s, 0, SECS, 0);
  assert.equal(s.gold.A, 1);
  assert.equal(s.phase, 'GUESS', 'count 1 => 2 guesses');
  s = openCard(s, 1, SECS, 0);
  assert.equal(s.gold.A, 3);
  assert.equal(s.marks.c, undefined, 'marks on an opened card are cleared');
  assert.equal(s.phase, 'CLUE');
  assert.equal(s.turn, 'B', 'guesses used up');

  s = giveClue(s, 'تانية', 2, 90, 0);
  assert.equal(canEndTurn(s, 'd'), true);
  s = openCard(s, 4, SECS, 0); // B opens an A card
  assert.equal(s.gold.A, 4, 'gold goes to the card owner');
  assert.equal(s.turn, 'A');

  s = giveClue(s, 'تالتة', 1, 90, 0);
  s = openCard(s, 3, SECS, 0);
  assert.equal(s.turn, 'B', 'empty land ends the turn');
  assert.equal(s.log.length, 3);
  assert.deepEqual(s.log[0].opened, [0, 1]);

  const skipped = passTurn({ ...s, phase: 'CLUE' }, 60, 0);
  assert.equal(skipped.log[skipped.log.length - 1].word, null, 'scout timed out');
});

test('dynamite loses the map and wipes the team gold', () => {
  let s = fixed([card('w0', 'A', 3), card('w1', 'B', 2), card('w2', 'dynamite')]);
  s = giveClue(s, 'كلمة', 2, 90, 0);
  s = openCard(s, 0, SECS, 0);
  s = openCard(s, 2, SECS, 0);
  assert.equal(s.phase, 'MAP_END');
  const r = s.history[0];
  assert.equal(r.winner, 'B');
  assert.equal(r.reason, 'DYNAMITE');
  assert.equal(r.gold.A, 0);
  assert.equal(r.points.a, undefined);
  assert.equal(r.points.b, MAP_POINTS.mapWinBonus);
});

test('reaching the gold target wins the map; next map rotates scouts and starting team', () => {
  const board = [card('w0', 'A', 3), card('w1', 'A', 3), card('w2', 'A', 3), card('w3', 'B', 1), card('w4', 'neutral')];
  let s = fixed(board);
  s = giveClue(s, 'كلمة', 3, 90, 0);
  s = openCard(openCard(openCard(s, 0, SECS, 0), 1, SECS, 0), 2, SECS, 0);
  assert.equal(s.gold.A, MAP_GOLD_TARGET);
  assert.equal(s.phase, 'MAP_END');
  assert.equal(s.history[0].winner, 'A');
  assert.equal(s.history[0].points.c, 9 * MAP_POINTS.perGold + MAP_POINTS.mapWinBonus);
  assert.deepEqual(s.totalGold, { A: 9, B: 0 });

  const n = nextMap(s, 60, 0);
  assert.equal(n.round, 2);
  assert.equal(n.turn, 'B');
  assert.deepEqual(n.scouts, { A: 'c', B: 'd' });
  assert.deepEqual(n.gold, { A: 0, B: 0 });
  assert.equal(n.board.length, 20);
  assert.equal(nextMap({ ...n, phase: 'MAP_END' }, 60, 0).phase, 'FINISHED');
});

test('bots: scout names a safe theme with its own cards; guesser follows the theme', () => {
  const s = fixed([
    card('كشري', 'A', 3, 'أكل'),
    card('فول', 'A', 2, 'أكل'),
    card('أسد', 'A', 1, 'حيوانات'),
    card('جمل', 'dynamite', 0, 'حيوانات'),
    card('قمر', 'B', 2, 'فضاء'),
  ]);
  assert.deepEqual(botClue(s), { word: 'أكل', count: 2 });
  const g = giveClue(s, 'أكل', 2, 90, 0);
  for (let i = 0; i < 20; i++) assert.ok([0, 1].includes(botGuess(g)!));
  assert.equal(botGuess(giveClue(s, 'شي', 1, 90, 0)), null);
});
