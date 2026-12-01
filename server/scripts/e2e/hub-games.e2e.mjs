// How to run: create a throwaway DB with `node scripts/e2e/setup-db.mjs .` (local Postgres,
// postgres:postgres), start the server with DATABASE_URL=postgresql://postgres:postgres@localhost:5432/heggy_hub_test PORT=4555,
// then `node scripts/e2e/hub-games.e2e.mjs http://localhost:4555`. Never point it at production.
// End-to-end: plays every hub game (ادي الولاعة, اكدب صح, ارسم وخمّن, تحدي المعلومات, الخزنة, المواجهة, حمى الدهب, الوصية) with real sockets,
// and checks the classic game still starts.
import { io } from 'socket.io-client';

const BASE = process.argv[2];
const API = `${BASE}/api/v1`;
const fail = (msg) => { console.error('❌', msg); process.exit(1); };
const ok = (msg) => console.log('✅', msg);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const api = async (path, { method = 'GET', body, token } = {}) => {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) fail(`${method} ${path} -> ${res.status} ${JSON.stringify(json)}`);
  return json.data;
};

const guest = async (name) => {
  const data = await api('/auth/guest', { method: 'POST', body: { username: name, avatarId: 'avatar_1' } });
  const socket = io(BASE, { auth: { token: data.token }, transports: ['websocket'] });
  await new Promise((res, rej) => { socket.on('connect', res); socket.on('connect_error', rej); });
  socket.on('GAME:ERROR', (e) => console.log(`   [${name}] GAME:ERROR`, e.message));
  socket.on('LOBBY:ERROR', (e) => console.log(`   [${name}] LOBBY:ERROR`, e.message));
  return { name, token: data.token, userId: data.user.id, socket };
};

const waitFor = (socket, event, pred = () => true, timeoutMs = 60000) =>
  new Promise((resolve, reject) => {
    const t = setTimeout(() => { socket.off(event, h); reject(new Error(`timeout waiting for ${event}`)); }, timeoutMs);
    const h = (p) => { if (pred(p)) { clearTimeout(t); socket.off(event, h); resolve(p); } };
    socket.on(event, h);
  });

// ---------- catalog ----------
const types = await api('/games/types');
const lighterType = types.find((t) => t.id === 'lighter');
if (!lighterType?.available) fail('lighter not available in /games/types');
if (types.some((t) => t.id === 'most_likely')) fail('old most_likely game should be gone');
ok(`catalog lists ${types.length} games, "${lighterType.nameAr}" available`);

// ---------- unknown game type rejected ----------
const [host, p2, p3] = [await guest('Host'), await guest('Mona'), await guest('Karim')];
const rej = await fetch(`${API}/games`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${host.token}` },
  body: JSON.stringify({ gameType: 'not_a_game' }),
});
if (rej.status !== 400) fail(`creating an unknown game type should be 400, got ${rej.status}`);
ok('unknown game type rejected (400)');

// ---------- ادي الولاعة (lighter) ----------
const { game } = await api('/games', { method: 'POST', token: host.token, body: { gameType: 'lighter', totalRounds: 1 } });
if (game.game_type !== 'lighter') fail(`room game_type is ${game.game_type}`);
const byCode = await api(`/games/code/${game.room_code}`);
if (byCode.gameType !== 'lighter') fail('room-code lookup missing gameType');
ok(`room ${game.room_code} created with game_type=lighter`);

for (const p of [host, p2, p3]) {
  p.socket.emit('LOBBY:JOIN_ROOM', { gameId: game.id });
  await waitFor(p.socket, 'GAME:CURRENT_STATE');
}
host.socket.emit('LOBBY:ADD_BOT', { gameId: game.id });
await waitFor(host.socket, 'LOBBY:UPDATE_PLAYERS', (pl) => pl.players.length === 4);
ok('3 humans + 1 bot in lobby');

const humans = [host, p2, p3];
const pidOf = (s, p) => s.players.find((x) => x.userId === p.userId).id;
const expectError = async (p, code, emit) => {
  const e = waitFor(p.socket, 'GAME:ERROR', (x) => x.code === code, 8000);
  emit();
  await e;
};

const started = Promise.all(humans.map((p) => waitFor(p.socket, 'GAME:STARTED')));
const first = waitFor(p2.socket, 'LIGHTER:STATE', (s) => s.phase === 'HOLDING' && s.turn === 1);
host.socket.emit('LOBBY:START_GAME', { gameId: game.id });
if (!(await started).every((s) => s.gameType === 'lighter')) fail('GAME:STARTED missing gameType');
const s1 = await first;
if (s1.holderId !== pidOf(s1, host)) fail('the lighter should start with the host');
if (s1.totalTurns !== 4) fail(`1 round x 4 players should be 4 passes, got ${s1.totalTurns}`);
ok(`lighter starts with the host: "ادي الولاعة لـ ${s1.prompt}" (${s1.totalTurns} passes)`);

await expectError(p2, 'NOT_YOUR_TURN', () => p2.socket.emit('LIGHTER:PASS', { gameId: game.id, toPlayerId: pidOf(s1, p3) }));
await expectError(host, 'INVALID_TARGET', () => host.socket.emit('LIGHTER:PASS', { gameId: game.id, toPlayerId: pidOf(s1, host) }));
ok('only the holder can pass, and not to themselves');

// Each human who gets the lighter gives it on: host -> Mona -> bot -> (bot picks) -> ... -> back to the host
const botId = s1.players.find((x) => x.isBot).id;
const passPlan = (s, me) => {
  if (me === host) return pidOf(s, p2);
  if (me === p2) return botId;
  return pidOf(s, host);
};
for (const p of humans) {
  p.handler = (s) => {
    if (s.phase === 'HOLDING' && s.holderId === pidOf(s, p) && !p.passed?.has(s.turn)) {
      (p.passed ??= new Set()).add(s.turn);
      setTimeout(() => p.socket.emit('LIGHTER:PASS', { gameId: game.id, toPlayerId: passPlan(s, p) }), 300);
    }
  };
  p.socket.on('LIGHTER:STATE', p.handler);
}
const passedP = waitFor(p3.socket, 'LIGHTER:STATE', (s) => s.phase === 'PASSED' && s.turn === 1);
host.handler(s1);
const passed = await passedP;
if (passed.lastPass.fromId !== pidOf(passed, host) || passed.lastPass.toId !== pidOf(passed, p2)) fail('pass 1 should be Host -> Mona');
if (passed.holderId !== pidOf(passed, p2)) fail('Mona should hold the lighter after the pass');
ok('everyone sees "Host ادّى الولاعة لـ Mona" and Mona becomes the holder');

const done = await waitFor(host.socket, 'LIGHTER:STATE', (s) => s.phase === 'FINISHED', 60000);
for (const p of humans) p.socket.off('LIGHTER:STATE', p.handler);
if (done.history.length !== 4) fail(`expected 4 passes, got ${done.history.length}`);
if (done.history[1].fromId !== pidOf(done, p2) || done.history[1].toId !== botId) fail('pass 2 should be Mona -> bot');
if (done.history[2].fromId !== botId || done.history[2].random) fail('pass 3 should be the bot choosing');
if (!done.history.every((h) => h.prompt)) fail('every pass should carry its prompt');
const wrap = done.wrap;
const total = Object.values(wrap.receivedCounts).reduce((a, b) => a + b, 0);
if (total !== 4) fail(`wrap counts should add up to 4, got ${total}`);
for (const pl of done.players) {
  if (pl.totalScore !== (wrap.receivedCounts[pl.id] ?? 0)) fail(`${pl.nickname} score should equal times received`);
}
ok(`4 passes (Host -> Mona -> bot -> ...), Wrap: top receiver ${wrap.topReceiverIds.map((id) => done.players.find((x) => x.id === id)?.nickname).join('/')}, never received: ${wrap.neverReceivedIds.length}`);

await expectError(p2, 'NOT_YOUR_TURN', () => p2.socket.emit('LIGHTER:PASS', { gameId: game.id, toPlayerId: pidOf(done, p3) }));
ok('passing after the game ends is rejected');

// Rematch + host skip (random pass for an AFK holder)
const restarted = waitFor(p2.socket, 'LIGHTER:STATE', (s) => s.phase === 'HOLDING' && s.turn === 1, 20000);
host.socket.emit('LOBBY:REMATCH', { gameId: game.id });
const r1 = await restarted;
if (r1.players.some((x) => x.totalScore !== 0)) fail('rematch should reset scores');
if (r1.holderId !== pidOf(r1, host)) fail('rematch should start with the host again');
const skipped = waitFor(p2.socket, 'LIGHTER:STATE', (s) => s.phase === 'PASSED' && s.turn === 1, 8000);
host.socket.emit('LIGHTER:SKIP', { gameId: game.id });
const sk = await skipped;
if (!sk.lastPass.random || sk.lastPass.toId === pidOf(sk, host)) fail('host skip should pass at random to someone else');
ok('rematch restarts with the host; host skip passes the lighter at random');


// ---------- اكدب صح (fake_answer) ----------
{
  const [f1, f2, f3] = [await guest('Hoda'), await guest('Tarek'), await guest('Nour')];
  const { game: fg } = await api('/games', {
    method: 'POST',
    token: f1.token,
    body: { gameType: 'fake_answer', totalRounds: 2 },
  });
  for (const p of [f1, f2, f3]) {
    p.socket.emit('LOBBY:JOIN_ROOM', { gameId: fg.id });
    await waitFor(p.socket, 'GAME:CURRENT_STATE');
  }
  f1.socket.emit('LOBBY:ADD_BOT', { gameId: fg.id });
  await waitFor(f1.socket, 'LOBBY:UPDATE_PLAYERS', (pl) => pl.players.length === 4);

  const firstWriting = waitFor(f1.socket, 'FAKE_ANSWER:STATE', (s) => s.phase === 'WRITING' && s.round === 1);
  f1.socket.emit('LOBBY:START_GAME', { gameId: fg.id });
  let st = await firstWriting;
  ok(`fake_answer started: "${st.question}"`);

  const expectError = async (p, code, emit) => {
    const e = waitFor(p.socket, 'GAME:ERROR', (x) => x.code === code, 8000);
    emit();
    await e;
  };

  const results = [];
  for (let round = 1; round <= 2; round++) {
    if (round > 1) st = await waitFor(f1.socket, 'FAKE_ANSWER:STATE', (s) => s.phase === 'WRITING' && s.round === round);
    const lies = { [f1.userId]: `كدبة هدى ${round}`, [f2.userId]: `كدبة طارق ${round}`, [f3.userId]: `كدبة نور ${round}` };

    // Empty lie rejected
    await expectError(f2, 'LIE_EMPTY', () => f2.socket.emit('FAKE_ANSWER:SUBMIT_LIE', { gameId: fg.id, text: '   ' }));
    // Duplicate of someone else's lie rejected
    const accepted = waitFor(f1.socket, 'FAKE_ANSWER:LIE_ACCEPTED');
    f1.socket.emit('FAKE_ANSWER:SUBMIT_LIE', { gameId: fg.id, text: lies[f1.userId] });
    await accepted;
    await expectError(f2, 'LIE_TAKEN', () =>
      f2.socket.emit('FAKE_ANSWER:SUBMIT_LIE', { gameId: fg.id, text: lies[f1.userId] })
    );

    const choosing = waitFor(f1.socket, 'FAKE_ANSWER:STATE', (s) => s.phase === 'CHOOSING' && s.round === round, 30000);
    for (const p of [f2, f3]) p.socket.emit('FAKE_ANSWER:SUBMIT_LIE', { gameId: fg.id, text: lies[p.userId] });
    const ch = await choosing;
    if (ch.options.some((o) => 'authorId' in o || 'kind' in o)) fail('CHOOSING options must not reveal authorship');
    const hodaLie = ch.options.find((o) => o.text === lies[f1.userId]);
    if (!hodaLie) fail('player lie missing from options');
    if (ch.options.length < 4) fail('options should be topped up to 4');

    // Can't pick your own lie
    await expectError(f1, 'INVALID_OPTION', () => f1.socket.emit('FAKE_ANSWER:CHOOSE', { gameId: fg.id, optionId: hodaLie.id }));

    const revealed = waitFor(f1.socket, 'FAKE_ANSWER:STATE', (s) => s.phase === 'RESULTS' && s.round === round, 30000);
    const notMine = ch.options.find((o) => o.id !== hodaLie.id);
    f1.socket.emit('FAKE_ANSWER:CHOOSE', { gameId: fg.id, optionId: notMine.id });
    f2.socket.emit('FAKE_ANSWER:CHOOSE', { gameId: fg.id, optionId: hodaLie.id });
    f3.socket.emit('FAKE_ANSWER:CHOOSE', { gameId: fg.id, optionId: hodaLie.id });
    const res = await revealed;
    results.push(res);

    const hodaId = res.players.find((x) => x.userId === f1.userId).id;
    const fooled = (res.result.pickedBy[hodaLie.id] ?? []).filter((id) => id !== hodaId);
    if (fooled.length < 2) fail(`round ${round}: Hoda's lie should have fooled Tarek and Nour`);
    const expected = fooled.length * 100 + (res.result.truthFinders.includes(hodaId) ? 200 : 0);
    if ((res.result.points[hodaId] ?? 0) !== expected) fail(`round ${round}: Hoda points ${res.result.points[hodaId]} != ${expected}`);
    if (!res.answer) fail('RESULTS should reveal the answer');
    f1.socket.emit('FAKE_ANSWER:NEXT', { gameId: fg.id });
  }
  ok('2 rounds: empty/duplicate/own-lie rejected, options anonymous, lies scored +100 per player fooled');

  const done = await waitFor(f1.socket, 'FAKE_ANSWER:STATE', (s) => s.phase === 'FINISHED', 30000);
  const hoda = done.players.find((x) => x.userId === f1.userId);
  const hodaTotal = results.reduce((sum, r) => sum + (r.result.points[r.players.find((x) => x.userId === f1.userId).id] ?? 0), 0);
  if (hoda.totalScore !== hodaTotal) fail(`final score ${hoda.totalScore} != sum of rounds ${hodaTotal}`);
  ok(`fake_answer finished, Hoda's total ${hoda.totalScore} matches the round results`);

  // (Writing the real answer -> LIE_IS_TRUTH is covered by tests/fake-answer.logic.test.ts)
  const rematchWriting = waitFor(f2.socket, 'FAKE_ANSWER:STATE', (s) => s.phase === 'WRITING' && s.round === 1, 20000);
  f1.socket.emit('LOBBY:REMATCH', { gameId: fg.id });
  const w = await rematchWriting;
  if (w.players.some((x) => x.totalScore !== 0)) fail('fake_answer rematch should reset scores');
  ok(`fake_answer rematch restarts at round 1 ("${w.question}")`);
  for (const p of [f1, f2, f3]) p.socket.close();
}

// ---------- ارسم وخمّن (draw_guess) ----------
{
  const [d1, d2, d3] = [await guest('Rana'), await guest('Ziad'), await guest('Laila')];
  const { game: dg } = await api('/games', { method: 'POST', token: d1.token, body: { gameType: 'draw_guess', totalRounds: 2 } });
  for (const p of [d1, d2, d3]) {
    p.socket.emit('LOBBY:JOIN_ROOM', { gameId: dg.id });
    await waitFor(p.socket, 'GAME:CURRENT_STATE');
  }
  const leaks = [];
  d2.socket.on('DRAW:SECRET', (s) => leaks.push(['d2', s]));
  d3.socket.on('DRAW:SECRET', (s) => leaks.push(['d3', s]));

  const picking = waitFor(d1.socket, 'DRAW:STATE', (s) => s.phase === 'PICKING' && s.round === 1);
  const choicesP = waitFor(d1.socket, 'DRAW:SECRET', (s) => Array.isArray(s.choices));
  d1.socket.emit('LOBBY:START_GAME', { gameId: dg.id });
  const pk = await picking;
  const { choices } = await choicesP;
  const drawerId = pk.drawerId;
  if (pk.players.find((x) => x.id === drawerId).userId !== d1.userId) fail('first drawer should be the first human (Rana)');
  if (choices.length !== 3) fail('drawer should get 3 word choices');
  ok(`draw_guess: Rana draws first, choices: ${choices.join(' / ')}`);

  const expectError = async (p, code, emit) => {
    const e = waitFor(p.socket, 'GAME:ERROR', (x) => x.code === code, 8000);
    emit();
    await e;
  };
  await expectError(d2, 'NOT_DRAWER', () => d2.socket.emit('DRAW:PICK_WORD', { gameId: dg.id, choice: 0 }));

  const drawingP = waitFor(d2.socket, 'DRAW:STATE', (s) => s.phase === 'DRAWING' && s.round === 1);
  const wordP = waitFor(d1.socket, 'DRAW:SECRET', (s) => typeof s.word === 'string');
  d1.socket.emit('DRAW:PICK_WORD', { gameId: dg.id, choice: 1 });
  const dr = await drawingP;
  const { word } = await wordP;
  if (word !== choices[1]) fail(`picked word should be "${choices[1]}", got "${word}"`);
  if (!dr.mask || dr.mask.reduce((a, b) => a + b, 0) !== [...word.replace(/\s+/g, '')].length) fail('mask should match word length');
  if (leaks.length) fail(`word leaked to guessers: ${JSON.stringify(leaks)}`);
  ok(`drawer picked "${word}", guessers only see the mask [${dr.mask}]`);

  // Strokes: drawer's are relayed, a guesser's are ignored
  const strokeP = waitFor(d3.socket, 'DRAW:STROKE', () => true, 5000);
  d1.socket.emit('DRAW:STROKE', { gameId: dg.id, segment: { strokeId: 's1', color: '#ff0000', size: 6, points: [[0.1, 0.1], [0.5, 0.5]] } });
  const st = await strokeP;
  if (st.segment.points.length !== 2) fail('stroke not relayed');
  let rogue = false;
  const rogueH = () => (rogue = true);
  d3.socket.on('DRAW:STROKE', rogueH);
  d2.socket.emit('DRAW:STROKE', { gameId: dg.id, segment: { strokeId: 'x', color: '#000000', size: 6, points: [[0, 0], [1, 1]] } });
  await sleep(800);
  d3.socket.off('DRAW:STROKE', rogueH);
  if (rogue) fail("a guesser's stroke was relayed");
  ok('drawer strokes relayed, guesser strokes ignored');

  // Guessing
  await expectError(d1, 'DRAWER_CANNOT_GUESS', () => d1.socket.emit('DRAW:GUESS', { gameId: dg.id, text: word }));
  const wrongFeed = waitFor(d1.socket, 'DRAW:FEED', (f) => f.text === 'زلابية طايرة');
  const wrongRes = waitFor(d2.socket, 'DRAW:GUESS_RESULT');
  d2.socket.emit('DRAW:GUESS', { gameId: dg.id, text: 'زلابية طايرة' });
  if ((await wrongRes).verdict !== 'WRONG') fail('wrong guess should be WRONG');
  await wrongFeed;

  const correctFeed = waitFor(d1.socket, 'DRAW:FEED', (f) => f.correct);
  const ziadSecret = waitFor(d2.socket, 'DRAW:SECRET', (s) => s.word === word);
  d2.socket.emit('DRAW:GUESS', { gameId: dg.id, text: `دي ${word}` });
  const cf = await correctFeed;
  if (cf.text !== null) fail('correct guesses must not show the word in the feed');
  await ziadSecret;
  await expectError(d2, 'ALREADY_GUESSED', () => d2.socket.emit('DRAW:GUESS', { gameId: dg.id, text: word }));

  const resultsP = waitFor(d1.socket, 'DRAW:STATE', (s) => s.phase === 'RESULTS' && s.round === 1, 10000);
  d3.socket.emit('DRAW:GUESS', { gameId: dg.id, text: word });
  const rs1 = await resultsP;
  if (rs1.result.word !== word) fail('results should reveal the word');
  if (Object.keys(rs1.result.correct).length !== 2) fail('both guessers should be correct');
  if (rs1.result.drawerPoints !== 100) fail(`drawer should get 100, got ${rs1.result.drawerPoints}`);
  ok('wrong guess shown in feed, correct guesses hidden, round ends when everyone guessed (drawer +100)');

  // A refreshed client gets the drawing back
  d3.socket.emit('DRAW:GET_STATE', { gameId: dg.id });
  const personal = await waitFor(d3.socket, 'DRAW:STATE', (s) => Array.isArray(s.strokes));
  if (personal.strokes.length !== 1) fail(`refresh should restore 1 stroke, got ${personal.strokes.length}`);
  ok('GET_STATE restores the drawing for a refreshed player');

  // Round 2: Ziad draws; host skips through picking (auto word), drawing and results
  const p2 = waitFor(d1.socket, 'DRAW:STATE', (s) => s.phase === 'PICKING' && s.round === 2);
  d1.socket.emit('DRAW:NEXT', { gameId: dg.id });
  const pk2 = await p2;
  if (pk2.players.find((x) => x.id === pk2.drawerId).userId !== d2.userId) fail('second drawer should be Ziad');
  for (const phase of ['DRAWING', 'RESULTS', 'FINISHED']) {
    const next = waitFor(d1.socket, 'DRAW:STATE', (s) => s.phase === phase, 10000);
    d1.socket.emit('DRAW:NEXT', { gameId: dg.id });
    await next;
  }
  const fin = await waitFor(d1.socket, 'DRAW:STATE', (s) => s.phase === 'FINISHED', 1000).catch(() => null);
  d1.socket.emit('DRAW:GET_STATE', { gameId: dg.id });
  const finalState = fin ?? (await waitFor(d1.socket, 'DRAW:STATE', (s) => s.phase === 'FINISHED'));
  const scores = Object.fromEntries(finalState.players.map((x) => [x.userId, x.totalScore]));
  const ziadPts = Object.entries(rs1.result.correct).find(([id]) => rs1.players.find((x) => x.id === id).userId === d2.userId)[1].points;
  if (scores[d1.userId] !== 100) fail(`Rana should have 100 (drawer), has ${scores[d1.userId]}`);
  if (scores[d2.userId] !== ziadPts) fail(`Ziad should have ${ziadPts}, has ${scores[d2.userId]}`);
  ok(`turns rotate (Rana -> Ziad), host can skip phases, final scores match (Rana ${scores[d1.userId]}, Ziad ${scores[d2.userId]})`);
  for (const p of [d1, d2, d3]) p.socket.close();
}

// ---------- تحدي المعلومات (trivia) ----------
{
  const [t1, t2] = [await guest('Adham'), await guest('Yara')];
  const { game: tg } = await api('/games', { method: 'POST', token: t1.token, body: { gameType: 'trivia', totalRounds: 1 } });
  for (const p of [t1, t2]) {
    p.socket.emit('LOBBY:JOIN_ROOM', { gameId: tg.id });
    await waitFor(p.socket, 'GAME:CURRENT_STATE');
  }
  t1.socket.emit('LOBBY:ADD_BOT', { gameId: tg.id });
  await waitFor(t1.socket, 'LOBBY:UPDATE_PLAYERS', (pl) => pl.players.length === 3);

  const expectError = async (p, code, emit) => {
    const e = waitFor(p.socket, 'GAME:ERROR', (x) => x.code === code, 8000);
    emit();
    await e;
  };
  const pid = (s, p) => s.players.find((x) => x.userId === p.userId).id;

  const catP = waitFor(t2.socket, 'TRIVIA:STATE', (s) => s.phase === 'CATEGORY' && s.round === 1);
  t1.socket.emit('LOBBY:START_GAME', { gameId: tg.id });
  const c1 = await catP;
  if (c1.totalRounds !== 3) fail(`1 round should give 3 questions (minimum), got ${c1.totalRounds}`);
  if (c1.chooserId !== pid(c1, t1)) fail('the host should pick the first category');
  if (c1.categoryChoices.length !== 3) fail('3 categories should be offered');
  if (c1.question || c1.options.length) fail('no question should be shown before the category is picked');
  ok(`trivia: host picks first from ${c1.categoryChoices.join(' / ')}`);

  await expectError(t2, 'NOT_CHOOSER', () => t2.socket.emit('TRIVIA:PICK_CATEGORY', { gameId: tg.id, category: c1.categoryChoices[0] }));

  const qP = waitFor(t2.socket, 'TRIVIA:STATE', (s) => s.phase === 'QUESTION' && s.round === 1);
  t1.socket.emit('TRIVIA:PICK_CATEGORY', { gameId: tg.id, category: c1.categoryChoices[1] });
  const q1 = await qP;
  if (q1.category !== c1.categoryChoices[1]) fail('question should be in the picked category');
  if (q1.options.length !== 4) fail('4 options expected');
  if (JSON.stringify(q1).includes('correctOptionId') || q1.result) fail('the correct answer must not be sent before the reveal');
  ok(`question in "${q1.category}": "${q1.question}"`);

  const revealP = waitFor(t1.socket, 'TRIVIA:STATE', (s) => s.phase === 'REVEAL' && s.round === 1, 30000);
  t1.socket.emit('TRIVIA:ANSWER', { gameId: tg.id, optionId: q1.options[0].id });
  await waitFor(t2.socket, 'TRIVIA:STATE', (s) => s.answeredPlayerIds.includes(pid(s, t1)));
  await expectError(t1, 'ALREADY_ANSWERED', () => t1.socket.emit('TRIVIA:ANSWER', { gameId: tg.id, optionId: q1.options[1].id }));
  t2.socket.emit('TRIVIA:ANSWER', { gameId: tg.id, optionId: q1.options[1].id });
  const r1 = await revealP; // ends early once the bot answers too
  const correct = r1.result.correctOptionId;
  if (!q1.options.some((o) => o.id === correct)) fail('reveal should name one of the options');
  for (const p of [t1, t2]) {
    const id = pid(r1, p);
    const got = r1.result.answers[id].optionId === correct;
    if (got !== Boolean(r1.result.points[id])) fail(`${p.name}: points should match correctness`);
    if (got && (r1.result.points[id] < 100 || r1.result.points[id] > 200)) fail('points should be 100-200');
  }
  if (Object.keys(r1.result.answers).length !== 3) fail('bot should have answered too');
  ok('one answer each (bot included), reveal shows the right answer, only correct answers score 100-200');

  // Host skips through the rest: round 2 chooser is Yara, then a bot-free random pick, ...
  const c2P = waitFor(t1.socket, 'TRIVIA:STATE', (s) => s.phase === 'CATEGORY' && s.round === 2);
  t1.socket.emit('TRIVIA:NEXT', { gameId: tg.id });
  const c2 = await c2P;
  if (c2.chooserId !== pid(c2, t2)) fail('round 2 chooser should be Yara');
  const usedCategory = q1.category;
  for (let i = 0; i < 20; i++) {
    const s = await new Promise((resolve) => {
      t1.socket.once('TRIVIA:STATE', resolve);
      t1.socket.emit('TRIVIA:NEXT', { gameId: tg.id });
    });
    if (s.phase === 'FINISHED') break;
  }
  t1.socket.emit('TRIVIA:GET_STATE', { gameId: tg.id });
  const fin = await waitFor(t1.socket, 'TRIVIA:STATE', (s) => s.phase === 'FINISHED', 10000);
  const firstRoundPoints = Object.fromEntries(r1.players.map((x) => [x.id, r1.result.points[x.id] ?? 0]));
  for (const p of fin.players) {
    if (p.totalScore < (firstRoundPoints[p.id] ?? 0)) fail(`${p.nickname} lost points`);
  }
  ok(`trivia finished after ${fin.totalRounds} questions (first category ${usedCategory}), chooser rotated Adham -> Yara`);
  for (const p of [t1, t2]) p.socket.close();
}

// ---------- عصابة السطو الكبير (vault) ----------
{
  const gang = [await guest('Fares'), await guest('Dina'), await guest('Hany'), await guest('Reem')];
  const host = gang[0];
  const { game: vg } = await api('/games', { method: 'POST', token: host.token, body: { gameType: 'vault' } });
  const priv = new Map();
  const publicStates = [];
  let last = null;
  for (const p of gang) {
    p.socket.on('VAULT:PRIVATE', (x) => priv.set(p.userId, x));
    p.socket.on('VAULT:STATE', (s) => publicStates.push(s));
    p.socket.emit('LOBBY:JOIN_ROOM', { gameId: vg.id });
    await waitFor(p.socket, 'GAME:CURRENT_STATE');
  }
  host.socket.on('VAULT:STATE', (s) => (last = s));
  const expectError = async (p, code, emit) => {
    const e = waitFor(p.socket, 'GAME:ERROR', (x) => x.code === code, 8000);
    emit();
    await e;
  };
  const pid = (s, p) => s.players.find((x) => x.userId === p.userId).id;
  const byPid = (s, id) => gang.find((p) => pid(s, p) === id);
  const roleOf = (p) => priv.get(p.userId)?.role;
  /** one card per crew member whose (effective) total is inside / outside the target */
  const findPlays = (s, crew, wantInside, forger = null) => {
    const hands = crew.map((p) => priv.get(p.userId).hand);
    const combos = [[]];
    for (const h of hands) {
      const nextCombos = [];
      for (const c of combos) for (const card of h) nextCombos.push([...c, card]);
      combos.splice(0, combos.length, ...nextCombos);
    }
    for (const combo of combos) {
      const total = combo.reduce((a, c, i) => a + (crew[i] === forger ? 10 - c.value : c.value), 0);
      const inside = total >= s.target.min && total <= s.target.max;
      if (inside === wantInside) return combo;
    }
    return null;
  };

  const proposeP = waitFor(host.socket, 'VAULT:STATE', (s) => s.phase === 'PROPOSE' && s.round === 1);
  host.socket.emit('LOBBY:START_GAME', { gameId: vg.id });
  let st = await proposeP;
  await sleep(500);
  const roles = gang.map(roleOf);
  if (roles.filter((r) => r === 'snitch').length !== 1) fail(`exactly one snitch expected, got ${roles}`);
  for (const r of ['expert', 'forger', 'guard']) if (!roles.includes(r)) fail(`missing role ${r}: ${roles}`);
  if (!gang.every((p) => priv.get(p.userId)?.hand.length === 6)) fail('everyone should get 6 cards');
  const snitch = gang[roles.indexOf('snitch')];
  const expert = gang[roles.indexOf('expert')];
  const forger = gang[roles.indexOf('forger')];
  const guard = gang[roles.indexOf('guard')];
  if (st.crewSize !== 2) fail(`4 players: first crew of 2, got ${st.crewSize}`);
  ok(`vault: 4 players, roles ${roles.join('/')}, crew of ${st.crewSize}, target ${st.target.min}-${st.target.max}`);

  // A rejected crew passes the boss on
  const boss1 = byPid(st, st.bossId);
  const notBoss = gang.find((p) => p !== boss1);
  await expectError(notBoss, 'NOT_BOSS', () => notBoss.socket.emit('VAULT:PROPOSE', { gameId: vg.id, crew: [pid(st, notBoss), pid(st, boss1)] }));
  await expectError(boss1, 'INVALID_CREW', () => boss1.socket.emit('VAULT:PROPOSE', { gameId: vg.id, crew: [pid(st, boss1)] }));
  let approveP = waitFor(host.socket, 'VAULT:STATE', (s) => s.phase === 'APPROVE');
  boss1.socket.emit('VAULT:PROPOSE', { gameId: vg.id, crew: [pid(st, boss1), pid(st, notBoss)] });
  st = await approveP;
  const rejectedP = waitFor(host.socket, 'VAULT:STATE', (s) => s.phase === 'PROPOSE' && s.rejections === 1);
  for (const p of gang) p.socket.emit('VAULT:APPROVE', { gameId: vg.id, yes: false });
  st = await rejectedP;
  if (st.bossId === pid(st, boss1)) fail('the boss role should move on after a rejection');
  if (st.proposals[0].approved || Object.values(st.proposals[0].approvals).some(Boolean)) fail('the rejected proposal should be public with its votes');
  ok('crew rejected by everyone: votes made public, boss passed to the next seat');

  // Approved crew: the snitch + the forger; force a failed heist using a forged card
  const boss2 = byPid(st, st.bossId);
  const crew = [snitch, forger];
  approveP = waitFor(host.socket, 'VAULT:STATE', (s) => s.phase === 'APPROVE');
  boss2.socket.emit('VAULT:PROPOSE', { gameId: vg.id, crew: crew.map((p) => pid(st, p)) });
  st = await approveP;
  const heistP = waitFor(host.socket, 'VAULT:STATE', (s) => s.phase === 'HEIST');
  for (const p of gang) p.socket.emit('VAULT:APPROVE', { gameId: vg.id, yes: true });
  st = await heistP;
  await sleep(300);
  const outsider = gang.find((p) => !crew.includes(p));
  await expectError(outsider, 'INVALID_CARD', () => outsider.socket.emit('VAULT:PLAY', { gameId: vg.id, cardId: priv.get(outsider.userId).hand[0].id }));
  await expectError(snitch, 'INVALID_CARD', () => snitch.socket.emit('VAULT:PLAY', { gameId: vg.id, cardId: priv.get(snitch.userId).hand[0].id, forged: true }));
  const failPlays = findPlays(st, crew, false, forger);
  if (!failPlays) fail('could not find a failing combination');
  const revealP = waitFor(host.socket, 'VAULT:STATE', (s) => s.phase === 'REVEAL');
  snitch.socket.emit('VAULT:PLAY', { gameId: vg.id, cardId: failPlays[0].id });
  forger.socket.emit('VAULT:PLAY', { gameId: vg.id, cardId: failPlays[1].id, forged: true });
  st = await revealP;
  const expectedValues = [failPlays[0].value, 10 - failPlays[1].value].sort((a, b) => a - b);
  if (JSON.stringify(st.reveal.playedValues) !== JSON.stringify(expectedValues)) fail(`forged card should count as 10 - v: ${st.reveal.playedValues} vs ${expectedValues}`);
  if (st.reveal.success) fail('this heist should fail');

  // Expert peeks at the forger
  if (expert !== forger) {
    const peekDone = waitFor(expert.socket, 'VAULT:PRIVATE', (x) => !!x.peek, 8000);
    expert.socket.emit('VAULT:PEEK', { gameId: vg.id, targetId: pid(st, forger) });
    const pv = await peekDone;
    if (pv.peek.value !== 10 - failPlays[1].value || !pv.peek.forged) fail('the expert should see the forged value');
    await expectError(expert, 'INVALID_ABILITY', () => expert.socket.emit('VAULT:PEEK', { gameId: vg.id, targetId: pid(st, snitch) }));
  }
  ok(`heist failed with a forged card (values ${expectedValues.join(', ')}); the expert saw the forged card once`);

  // Guard protects the snitch, so a unanimous accusation does nothing
  const voteP = waitFor(host.socket, 'VAULT:STATE', (s) => s.phase === 'VOTE');
  host.socket.emit('VAULT:NEXT', { gameId: vg.id });
  st = await voteP;
  guard.socket.emit('VAULT:GUARD', { gameId: vg.id, targetId: pid(st, snitch) });
  await sleep(300);
  const endP = waitFor(host.socket, 'VAULT:STATE', (s) => s.phase === 'NIGHT_END' && s.round === 1);
  for (const p of gang) p.socket.emit('VAULT:VOTE', { gameId: vg.id, targetId: p === snitch ? pid(st, guard) : pid(st, snitch) });
  st = await endP;
  const n1 = st.history[0];
  if (n1.protectedId !== pid(st, snitch) || n1.accusedId !== null) fail('protected player cannot be accused');
  if (st.alarms !== 1) fail(`1 alarm expected, got ${st.alarms}`);
  if (publicStates.some((s) => s.phase !== 'FINISHED' && ('snitchIds' in s || 'roles' in s || JSON.stringify(s).includes('"hand"')))) fail('roles / hands leaked');
  ok('guard protected the snitch from a unanimous vote; nothing leaked publicly before the end');

  // Run the rest on host skips (timeouts) to the end
  for (let i = 0; i < 80 && last?.phase !== 'FINISHED'; i++) {
    const before = `${last.round}:${last.phase}:${last.rejections}`;
    host.socket.emit('VAULT:NEXT', { gameId: vg.id });
    await waitFor(host.socket, 'VAULT:STATE', (s) => `${s.round}:${s.phase}:${s.rejections}` !== before, 10000);
  }
  const fin = last;
  if (fin.phase !== 'FINISHED') fail('vault did not finish');
  if (JSON.stringify(fin.snitchIds) !== JSON.stringify([pid(fin, snitch)])) fail('the snitch should be revealed at the end');
  const sumHistory = {};
  for (const h of fin.history) for (const [id, pts] of Object.entries(h.points)) sumHistory[id] = (sumHistory[id] ?? 0) + pts;
  for (const p of fin.players) if ((sumHistory[p.id] ?? 0) !== p.totalScore) fail(`${p.nickname}: score ${p.totalScore} != ${sumHistory[p.id] ?? 0}`);
  ok(`vault finished after ${fin.history.length} nights: ${fin.winner} won (${fin.winReason}), roles revealed, scores match`);
  for (const p of gang) p.socket.close();
}

// ---------- المواجهة (duel) ----------
{
  const ps = [await guest('Sherif'), await guest('Lamia'), await guest('Badr')];
  const host = ps[0];
  const { game: dg } = await api('/games', { method: 'POST', token: host.token, body: { gameType: 'duel', totalRounds: 3 } });
  const priv = new Map();
  const states = [];
  for (const p of ps) {
    p.socket.on('DUEL:PRIVATE', (x) => priv.set(p.userId, x));
    p.socket.on('DUEL:STATE', (s) => states.push(s));
    p.socket.emit('LOBBY:JOIN_ROOM', { gameId: dg.id });
    await waitFor(p.socket, 'GAME:CURRENT_STATE');
  }
  const expectError = async (p, code, emit) => {
    const e = waitFor(p.socket, 'GAME:ERROR', (x) => x.code === code, 8000);
    emit();
    await e;
  };
  const prepP = waitFor(host.socket, 'DUEL:STATE', (s) => s.phase === 'PREP' && s.round === 1);
  host.socket.emit('LOBBY:START_GAME', { gameId: dg.id });
  const s1 = await prepP;
  const byPid = (s, id) => ps.find((p) => p.userId === s.players.find((x) => x.id === id).userId);
  const [A, B] = s1.duelistIds.map((id) => byPid(s1, id));
  const spec = ps.find((p) => p !== A && p !== B);
  const pid = (s, p) => s.players.find((x) => x.userId === p.userId).id;
  if (s1.totalRounds !== 3) fail(`3 rounds / 3 players should be 3 duels, got ${s1.totalRounds}`);
  if (!Object.values(s1.chips).every((c) => c === 100)) fail('everyone starts with 100 chips');
  ok(`duel: ${A.name} vs ${B.name}, ${spec.name} watches; 100 chips each`);

  await expectError(spec, 'NOT_DUELIST', () => spec.socket.emit('DUEL:PREPARE', { gameId: dg.id, move: 'draw', claim: null }));
  // A really feints but says "draw"; B really draws and says "draw"
  const standP = waitFor(host.socket, 'DUEL:STATE', (s) => s.phase === 'STANDOFF' && s.round === 1, 10000);
  A.socket.emit('DUEL:PREPARE', { gameId: dg.id, move: 'feint', claim: 'draw' });
  B.socket.emit('DUEL:PREPARE', { gameId: dg.id, move: 'draw', claim: 'draw' });
  const st = await standP;
  if (st.claims[pid(st, A)] !== 'draw' || st.claims[pid(st, B)] !== 'draw') fail('declarations should be public in the standoff');
  await sleep(300);
  if (priv.get(A.userId)?.myMove !== 'feint') fail('A should privately see their real move');
  if (states.some((s) => s.phase !== 'SHOWDOWN' && s.phase !== 'FINISHED' && JSON.stringify(s).includes('feint') && !JSON.stringify(s.history).includes('feint'))) fail('real moves must stay secret until the showdown');
  ok('declarations public, real moves secret');

  await expectError(spec, 'INVALID_BET', () => spec.socket.emit('DUEL:BET', { gameId: dg.id, on: pid(st, A), amount: 15 }));
  // B reads the bluff and switches to "wait" (wait beats feint), then both lock in; the spectator backs A
  const showP = waitFor(host.socket, 'DUEL:STATE', (s) => s.phase === 'SHOWDOWN' && s.round === 1, 10000);
  B.socket.emit('DUEL:CHANGE', { gameId: dg.id, move: 'wait' });
  await sleep(200);
  B.socket.emit('DUEL:LOCK', { gameId: dg.id });
  A.socket.emit('DUEL:LOCK', { gameId: dg.id });
  await sleep(200);
  await expectError(B, 'LOCKED', () => B.socket.emit('DUEL:CHANGE', { gameId: dg.id, move: 'draw' }));
  spec.socket.emit('DUEL:BET', { gameId: dg.id, on: pid(st, A), amount: 25 });
  const sh = await showP;
  const r = sh.history[0];
  if (r.winnerId !== pid(sh, B)) fail('wait beats feint: B should win');
  if (!r.bluffWin) fail('B said "draw" but played "wait": bluff win');
  if (r.deltas[pid(sh, B)] !== 40 || r.deltas[pid(sh, A)] !== -30 || r.deltas[pid(sh, spec)] !== -25) fail(`payouts wrong: ${JSON.stringify(r.deltas)}`);
  for (const p of sh.players) if (p.totalScore !== sh.chips[p.id]) fail(`${p.nickname}: score ${p.totalScore} != chips ${sh.chips[p.id]}`);
  ok(`showdown: ${B.name} switched to "wait" and beat ${A.name}'s feint (+30 stake +10 bluff), the bet on ${A.name} lost 25; scores = chips`);

  const p2 = waitFor(host.socket, 'DUEL:STATE', (s) => s.phase === 'PREP' && s.round === 2, 10000);
  host.socket.emit('DUEL:NEXT', { gameId: dg.id });
  const s2 = await p2;
  if (!s2.duelistIds.includes(pid(s2, spec))) fail('the player who has not dueled yet should duel next');
  for (let i = 0; i < 12; i++) {
    const s = await new Promise((resolve) => {
      host.socket.once('DUEL:STATE', resolve);
      host.socket.emit('DUEL:NEXT', { gameId: dg.id });
    });
    if (s.phase === 'FINISHED') break;
  }
  host.socket.emit('DUEL:GET_STATE', { gameId: dg.id });
  const fin = await waitFor(host.socket, 'DUEL:STATE', (s) => s.phase === 'FINISHED', 10000);
  if (fin.history.length !== 3) fail(`3 duels expected, got ${fin.history.length}`);
  for (const p of fin.players) if (p.totalScore !== fin.chips[p.id]) fail('final scores must equal chips');
  ok(`duel finished after 3 duels, ${spec.name} got their turn in round 2, final scores = chips`);
  for (const p of ps) p.socket.close();
}

// ---------- حمى الدهب (gold) ----------
{
  const ps = [await guest('Ghada'), await guest('Wael'), await guest('Nabil')];
  const [g1, g2, g3] = ps;
  const { game: gg } = await api('/games', { method: 'POST', token: g1.token, body: { gameType: 'gold', totalRounds: 3 } });
  const priv = new Map();
  const states = [];
  for (const p of ps) {
    p.socket.on('GOLD:PRIVATE', (x) => priv.set(p.userId, x));
    p.socket.on('GOLD:STATE', (s) => states.push(s));
    p.socket.emit('LOBBY:JOIN_ROOM', { gameId: gg.id });
    await waitFor(p.socket, 'GAME:CURRENT_STATE');
  }
  const expectError = async (p, code, emit) => {
    const e = waitFor(p.socket, 'GAME:ERROR', (x) => x.code === code, 8000);
    emit();
    await e;
  };
  const pid = (s, p) => s.players.find((x) => x.userId === p.userId).id;
  const scoutP = waitFor(g1.socket, 'GOLD:STATE', (s) => s.phase === 'SCOUT' && s.round === 1);
  g1.socket.emit('LOBBY:START_GAME', { gameId: gg.id });
  const s1 = await scoutP;
  await sleep(400);
  if (!ps.every((p) => priv.get(p.userId)?.hint)) fail('everyone should get a private hint');
  if (!Object.values(s1.gold).every((g) => g === 100)) fail('everyone starts with 100 gold');
  if (states.some((s) => JSON.stringify(s).includes('mineValue') || JSON.stringify(s).includes('"hints"') && s.phase !== 'REVEAL' && !s.history.length)) fail('value / hints must not be public');
  ok(`gold: 3 players with 100 gold and a private hint each (e.g. ${JSON.stringify(priv.get(g1.userId).hint)})`);

  await expectError(g2, 'INVALID_SIGNAL', () => g2.socket.emit('GOLD:SIGNAL', { gameId: gg.id, signal: 'diamonds' }));
  await expectError(g2, 'WRONG_PHASE', () => g2.socket.emit('GOLD:BID', { gameId: gg.id, amount: 10 }));
  const bidP = waitFor(g1.socket, 'GOLD:STATE', (s) => s.phase === 'BID' && s.round === 1, 10000);
  g1.socket.emit('GOLD:SIGNAL', { gameId: gg.id, signal: 'rich' });
  g2.socket.emit('GOLD:SIGNAL', { gameId: gg.id, signal: 'poor' });
  g3.socket.emit('GOLD:SIGNAL', { gameId: gg.id, signal: 'unsure' });
  const b1 = await bidP;
  if (b1.signals[pid(b1, g2)] !== 'poor') fail('signals should be public');
  ok('signals are public; scouting ends once everyone signalled');

  await expectError(g3, 'INVALID_BID', () => g3.socket.emit('GOLD:BID', { gameId: gg.id, amount: 150 }));
  const revP = waitFor(g1.socket, 'GOLD:STATE', (s) => s.phase === 'REVEAL' && s.round === 1, 10000);
  g1.socket.emit('GOLD:BID', { gameId: gg.id, amount: 60 });
  await sleep(300);
  g2.socket.emit('GOLD:BID', { gameId: gg.id, amount: 60 });
  g3.socket.emit('GOLD:BID', { gameId: gg.id, amount: 0 });
  const rv = await revP;
  const r = rv.history[0];
  if (r.winnerId !== pid(rv, g1)) fail('on a tie the earlier bid wins');
  if (r.price !== 60 || rv.gold[pid(rv, g1)] !== 100 + r.value - 60) fail('winner pays the bid and gets the value');
  const fakes = Object.entries(r.hints).filter(([, h]) =>
    !(h.kind === 'above' ? r.value > h.n : h.kind === 'below' ? r.value < h.n : h.kind === 'between' ? r.value >= h.lo && r.value <= h.hi : r.value % 10 === h.digit)
  );
  if (fakes.length !== 1 || fakes[0][0] !== r.fakeHolderId) fail(`exactly one fake hint expected: ${JSON.stringify(r.hints)} for ${r.value}`);
  for (const p of rv.players) if (p.totalScore !== rv.gold[p.id]) fail('scores must equal gold');
  ok(`mine worth ${r.value}: Ghada won the 60-60 tie (earlier bid), ${r.profit >= 0 ? 'profit' : 'loss'} ${r.profit}; exactly one fake hint (${rv.players.find((x) => x.id === r.fakeHolderId).nickname}'s)`);

  for (let i = 0; i < 12; i++) {
    const s = await new Promise((resolve) => {
      g1.socket.once('GOLD:STATE', resolve);
      g1.socket.emit('GOLD:NEXT', { gameId: gg.id });
    });
    if (s.phase === 'FINISHED') break;
  }
  g1.socket.emit('GOLD:GET_STATE', { gameId: gg.id });
  const fin = await waitFor(g1.socket, 'GOLD:STATE', (s) => s.phase === 'FINISHED', 10000);
  if (fin.history.length !== 3) fail(`3 mines expected, got ${fin.history.length}`);
  for (const p of fin.players) if (p.totalScore !== fin.gold[p.id]) fail('final scores must equal gold');
  ok('gold finished after 3 mines, final scores = gold');
  for (const p of ps) p.socket.close();
}

// ---------- الوصية (will) ----------
{
  const ps = [await guest('Samir'), await guest('Rania'), await guest('Tamer'), await guest('Yousra')];
  const host = ps[0];
  const { game: wg } = await api('/games', { method: 'POST', token: host.token, body: { gameType: 'will', totalRounds: 3 } });
  const priv = new Map();
  const states = [];
  for (const p of ps) {
    p.socket.on('WILL:PRIVATE', (x) => priv.set(p.userId, x));
    p.socket.on('WILL:STATE', (s) => states.push(s));
    p.socket.emit('LOBBY:JOIN_ROOM', { gameId: wg.id });
    await waitFor(p.socket, 'GAME:CURRENT_STATE');
  }
  const expectError = async (p, code, emit) => {
    const e = waitFor(p.socket, 'GAME:ERROR', (x) => x.code === code, 8000);
    emit();
    await e;
  };
  const pid = (s, p) => s.players.find((x) => x.userId === p.userId).id;
  const clueP = waitFor(host.socket, 'WILL:STATE', (s) => s.phase === 'CLUE' && s.round === 1);
  host.socket.emit('LOBBY:START_GAME', { gameId: wg.id });
  const s1 = await clueP;
  await sleep(400);
  if (s1.totalRounds !== 2) fail(`3 rounds -> 2 wills expected, got ${s1.totalRounds}`);
  const heir = ps.find((p) => priv.get(p.userId)?.role === 'heir');
  if (ps.filter((p) => priv.get(p.userId)?.role === 'heir').length !== 1) fail('exactly one heir');
  if (priv.get(heir.userId).heirOptions.length !== 3) fail('the heir gets 3 fake options');
  if (!ps.filter((p) => p !== heir).every((p) => priv.get(p.userId).myClue)) fail('everyone else gets a true clue');
  ok(`will: 4 players, secret heir (${heir.name}) with 3 fake options, everyone else holds a true clue`);

  await expectError(heir, 'INVALID_SHARE', () => heir.socket.emit('WILL:SHARE', { gameId: wg.id }));
  for (let clueRound = 1; clueRound <= 2; clueRound++) {
    const nextP = waitFor(host.socket, 'WILL:STATE', (s) => (clueRound === 1 ? s.phase === 'CLUE' && s.clueRound === 2 : s.phase === 'VOTE'), 10000);
    const expected = {};
    for (const p of ps) {
      const pv = priv.get(p.userId);
      expected[p.userId] = p === heir ? pv.heirOptions[0] : pv.myClue;
    }
    // The heir reads first; reading twice in the same round is refused
    heir.socket.emit('WILL:SHARE', { gameId: wg.id, optionIndex: 0 });
    await sleep(300);
    if (clueRound === 1) await expectError(heir, 'ALREADY_SHARED', () => heir.socket.emit('WILL:SHARE', { gameId: wg.id, optionIndex: 1 }));
    for (const p of ps) if (p !== heir) p.socket.emit('WILL:SHARE', { gameId: wg.id });
    const ns = await nextP;
    const roundShared = ns.shared.filter((x) => x.clueRound === clueRound);
    for (const p of ps) {
      const got = roundShared.find((x) => x.by === pid(ns, p));
      if (JSON.stringify(got?.clue) !== JSON.stringify(expected[p.userId])) fail(`clue round ${clueRound}: ${p.name} shared the wrong clue`);
    }
    await sleep(300);
  }
  ok('2 clue rounds: each player read exactly their own clue, the heir read their chosen fake');

  const leaked = states.some((s) => s.phase !== 'RESULT' && s.phase !== 'FINISHED' && (JSON.stringify(s).includes('heirId') && !s.history.length || JSON.stringify(s).includes('privateClues')));
  if (leaked) fail('the heir / private clues must never be public before the reveal');

  const vs = states[states.length - 1];
  await expectError(ps[1], 'INVALID_VOTE', () => ps[1].socket.emit('WILL:VOTE', { gameId: wg.id, targetId: pid(vs, ps[1]) }));
  const resP = waitFor(host.socket, 'WILL:STATE', (s) => s.phase === 'RESULT' && s.round === 1, 10000);
  const innocents = ps.filter((p) => p !== heir);
  innocents.forEach((p, i) => p.socket.emit('WILL:VOTE', { gameId: wg.id, targetId: i === 0 ? pid(vs, innocents[1]) : pid(vs, heir) }));
  heir.socket.emit('WILL:VOTE', { gameId: wg.id, targetId: pid(vs, innocents[0]) });
  const rs = await resP;
  const r = rs.history[0];
  if (r.heirId !== pid(rs, heir)) fail('the reveal should name the real heir');
  if (r.correctVoters.length !== 2) fail(`2 of 3 found the heir, got ${r.correctVoters.length}`);
  if (r.points[pid(rs, innocents[1])] !== 100 || r.points[pid(rs, innocents[0])] !== undefined) fail('only correct voters score');
  if (r.points[pid(rs, heir)] !== 50) fail(`heir: 1 wrong vote = 50 (most found them), got ${r.points[pid(rs, heir)]}`);
  ok(`will 1 opened: ${heir.name} was the heir, 2 of 3 found them (+100 each), heir +50 for the one fooled`);

  for (let i = 0; i < 15; i++) {
    const s = await new Promise((resolve) => {
      host.socket.once('WILL:STATE', resolve);
      host.socket.emit('WILL:NEXT', { gameId: wg.id });
    });
    if (s.phase === 'FINISHED') break;
  }
  host.socket.emit('WILL:GET_STATE', { gameId: wg.id });
  const fin = await waitFor(host.socket, 'WILL:STATE', (s) => s.phase === 'FINISHED', 10000);
  if (fin.history.length !== 2) fail(`2 wills expected, got ${fin.history.length}`);
  const sum = {};
  for (const h of fin.history) for (const [id, pts] of Object.entries(h.points)) sum[id] = (sum[id] ?? 0) + pts;
  for (const p of fin.players) if ((sum[p.id] ?? 0) !== p.totalScore) fail(`${p.nickname}: score ${p.totalScore} != ${sum[p.id] ?? 0}`);
  ok('will finished after 2 wills, scores match the results');
  for (const p of ps) p.socket.close();
}

// ---------- خريطة الكنز (map) ----------
{
  const ps = [await guest('Nader'), await guest('Hala'), await guest('Wael'), await guest('Mai')];
  const host = ps[0];
  const { game: mg } = await api('/games', { method: 'POST', token: host.token, body: { gameType: 'map', totalRounds: 5 } });
  const priv = new Map();
  const states = [];
  let last = null;
  for (const p of ps) {
    p.socket.on('MAP:PRIVATE', (x) => priv.set(p.userId, x));
    p.socket.on('MAP:STATE', (s) => states.push(s));
    p.socket.emit('LOBBY:JOIN_ROOM', { gameId: mg.id });
    await waitFor(p.socket, 'GAME:CURRENT_STATE');
  }
  host.socket.on('MAP:STATE', (s) => (last = s));
  const expectError = async (p, code, emit) => {
    const e = waitFor(p.socket, 'GAME:ERROR', (x) => x.code === code, 8000);
    emit();
    await e;
  };
  const pid = (s, p) => s.players.find((x) => x.userId === p.userId).id;
  const byPid = (s, id) => ps.find((p) => pid(s, p) === id);

  const clueP = waitFor(host.socket, 'MAP:STATE', (s) => s.phase === 'CLUE' && s.round === 1);
  host.socket.emit('LOBBY:START_GAME', { gameId: mg.id });
  let st = await clueP;
  await sleep(500);
  if (st.totalRounds !== 2) fail(`5 rounds -> 2 maps, got ${st.totalRounds}`);
  if (st.board.length !== 20 || st.board.some((c) => c.owner !== null)) fail('hidden cards must not show their owner');
  const scouts = ps.filter((p) => priv.get(p.userId)?.isScout);
  if (scouts.length !== 2 || scouts.some((p) => priv.get(p.userId).key?.length !== 20)) fail('two scouts with the key');
  if (ps.filter((p) => !priv.get(p.userId).isScout).some((p) => priv.get(p.userId).key !== null)) fail('guessers must not get the key');
  ok(`map: 2 teams of 2, scouts ${scouts.map((p) => p.name).join(' & ')} hold the key, board hidden`);

  const key = priv.get(scouts[0].userId).key;
  const scoutOf = (s, t) => byPid(s, s.scouts[t]);
  const guesserOf = (s, t) => ps.find((p) => s.teams[pid(s, p)] === t && pid(s, p) !== s.scouts[t]);

  // Rules on clues
  const activeScout = scoutOf(st, st.turn);
  const guesser = guesserOf(st, st.turn);
  await expectError(guesser, 'NOT_SCOUT', () => guesser.socket.emit('MAP:CLUE', { gameId: mg.id, word: 'zz', count: 1 }));
  await expectError(activeScout, 'CLUE_ON_BOARD', () => activeScout.socket.emit('MAP:CLUE', { gameId: mg.id, word: st.board[0].word, count: 1 }));
  await expectError(activeScout, 'CLUE_MULTI_WORD', () => activeScout.socket.emit('MAP:CLUE', { gameId: mg.id, word: 'zz yy', count: 1 }));
  let guessP = waitFor(host.socket, 'MAP:STATE', (s) => s.phase === 'GUESS');
  activeScout.socket.emit('MAP:CLUE', { gameId: mg.id, word: 'zz', count: 1 });
  st = await guessP;
  ok('clue rules: only the scout, one word, nothing that is on the map');

  // Guess: own card (gold), then a neutral card ends the turn
  const team = st.turn;
  const otherTeam = team === 'A' ? 'B' : 'A';
  const outsider = guesserOf(st, otherTeam);
  const ownIdx = key.findIndex((k) => k.owner === team);
  const neutralIdx = key.findIndex((k) => k.owner === 'neutral');
  await expectError(outsider, 'INVALID_CARD', () => outsider.socket.emit('MAP:OPEN', { gameId: mg.id, index: ownIdx }));
  guesser.socket.emit('MAP:MARK', { gameId: mg.id, index: ownIdx });
  await waitFor(host.socket, 'MAP:STATE', (s) => s.marks[pid(s, guesser)] === ownIdx, 5000);
  const goldP = waitFor(host.socket, 'MAP:STATE', (s) => s.board[ownIdx].revealed);
  guesser.socket.emit('MAP:OPEN', { gameId: mg.id, index: ownIdx });
  st = await goldP;
  if (st.gold[team] !== key[ownIdx].gold || st.board[ownIdx].owner !== team) fail('opening an own card adds its gold and reveals it');
  const passP = waitFor(host.socket, 'MAP:STATE', (s) => s.phase === 'CLUE' && s.turn === otherTeam);
  guesser.socket.emit('MAP:OPEN', { gameId: mg.id, index: neutralIdx });
  st = await passP;
  ok(`guessing: own card gave ${key[ownIdx].gold} gold, empty land passed the turn`);

  // The other team hits the dynamite: map over, their gold wiped
  const dynIdx = key.findIndex((k) => k.owner === 'dynamite');
  guessP = waitFor(host.socket, 'MAP:STATE', (s) => s.phase === 'GUESS');
  scoutOf(st, otherTeam).socket.emit('MAP:CLUE', { gameId: mg.id, word: 'yy', count: 2 });
  st = await guessP;
  const og = guesserOf(st, otherTeam);
  const ownOther = key.findIndex((k, i) => k.owner === otherTeam && !st.board[i].revealed);
  og.socket.emit('MAP:OPEN', { gameId: mg.id, index: ownOther });
  await waitFor(host.socket, 'MAP:STATE', (s) => s.board[ownOther].revealed, 5000);
  const endP = waitFor(host.socket, 'MAP:STATE', (s) => s.phase === 'MAP_END');
  og.socket.emit('MAP:OPEN', { gameId: mg.id, index: dynIdx });
  st = await endP;
  const r1 = st.history[0];
  if (r1.winner !== team || r1.reason !== 'DYNAMITE' || r1.gold[otherTeam] !== 0) fail('dynamite: other team wins, the team loses its gold');
  if (st.board.some((c) => c.owner === null)) fail('the whole map is revealed at the end');
  ok(`dynamite: team ${otherTeam} lost the map and its gold, team ${team} won with ${r1.gold[team]} gold`);

  // Map 2: scouts rotate; play it out by opening own cards
  const firstScouts = { ...st.scouts };
  host.socket.emit('MAP:NEXT', { gameId: mg.id });
  st = await waitFor(host.socket, 'MAP:STATE', (s) => s.phase === 'CLUE' && s.round === 2);
  await sleep(300);
  if (st.scouts.A === firstScouts.A || st.scouts.B === firstScouts.B) fail('scouts rotate each map');
  for (let turn = 0; turn < 10 && last.phase !== 'MAP_END'; turn++) {
    const s = last;
    const sc = scoutOf(s, s.turn);
    const k2 = priv.get(sc.userId).key;
    const gp = waitFor(host.socket, 'MAP:STATE', (x) => x.phase === 'GUESS');
    sc.socket.emit('MAP:CLUE', { gameId: mg.id, word: `zz${turn}`, count: 6 });
    let g = await gp;
    const gu = guesserOf(g, g.turn);
    const own = k2.map((k, i) => (k.owner === g.turn && !g.board[i].revealed ? i : -1)).filter((i) => i >= 0);
    for (const idx of own) {
      if (last.phase !== 'GUESS') break;
      gu.socket.emit('MAP:OPEN', { gameId: mg.id, index: idx });
      await waitFor(host.socket, 'MAP:STATE', (x) => x.board[idx].revealed, 5000);
    }
    if (last.phase === 'GUESS') {
      gu.socket.emit('MAP:END_TURN', { gameId: mg.id });
      await waitFor(host.socket, 'MAP:STATE', (x) => x.phase !== 'GUESS', 5000);
    }
  }
  if (last.phase !== 'MAP_END' || last.history[1]?.reason !== 'GOLD') fail('map 2 should end on the gold target');
  host.socket.emit('MAP:NEXT', { gameId: mg.id });
  const fin = await waitFor(host.socket, 'MAP:STATE', (s) => s.phase === 'FINISHED', 10000);
  const sum = {};
  for (const h of fin.history) for (const [id, pts] of Object.entries(h.points)) sum[id] = (sum[id] ?? 0) + pts;
  for (const p of fin.players) if ((sum[p.id] ?? 0) !== p.totalScore) fail(`${p.nickname}: score ${p.totalScore} != ${sum[p.id] ?? 0}`);
  ok(`map finished after 2 maps (gold ${fin.totalGold.A} vs ${fin.totalGold.B}), scores match`);
  for (const p of ps) p.socket.close();
}

// ---------- classic game still works ----------
const [c1, c2, c3] = [await guest('Ali'), await guest('Sara'), await guest('Omar')];
const { game: classic } = await api('/games', { method: 'POST', token: c1.token, body: {} });
if (classic.game_type !== 'heggy_classic') fail('default game type should be heggy_classic');
for (const p of [c1, c2, c3]) {
  p.socket.emit('LOBBY:JOIN_ROOM', { gameId: classic.id });
  await waitFor(p.socket, 'GAME:CURRENT_STATE');
}
const roundStart = waitFor(c2.socket, 'ROUND:START');
c1.socket.emit('LOBBY:START_GAME', { gameId: classic.id });
const rs = await roundStart;
ok(`classic game still starts (round ${rs.roundNumber}: "${rs.question?.text_ar?.slice(0, 30)}...")`);

// Classic NLP: two players can submit different answers sharing a first name
const confirmed = waitFor(c2.socket, 'ROUND:ANSWER_CONFIRMED', () => true, 5000);
c1.socket.emit('ROUND:SUBMIT_ANSWER', { gameId: classic.id, roundId: rs.roundId, text: 'محمد منير' });
await waitFor(c1.socket, 'ROUND:ANSWER_CONFIRMED', () => true, 5000);
c2.socket.emit('ROUND:SUBMIT_ANSWER', { gameId: classic.id, roundId: rs.roundId, text: 'محمد فؤاد' });
await confirmed;
const dupErr = waitFor(c3.socket, 'ROUND:ERROR', () => true, 5000);
c3.socket.emit('ROUND:SUBMIT_ANSWER', { gameId: classic.id, roundId: rs.roundId, text: 'مُحمّد مُنير' });
const e = await dupErr;
if (e.code !== 'ANSWER_ALREADY_TAKEN') fail(`expected ANSWER_ALREADY_TAKEN, got ${JSON.stringify(e)}`);
const longErr = waitFor(c3.socket, 'ROUND:ERROR', () => true, 5000);
c3.socket.emit('ROUND:SUBMIT_ANSWER', { gameId: classic.id, roundId: rs.roundId, text: 'ا'.repeat(200) });
const le = await longErr;
if (le.code !== 'ANSWER_TOO_LONG') fail(`expected ANSWER_TOO_LONG, got ${JSON.stringify(le)}`);
ok('classic answers: "محمد منير" + "محمد فؤاد" both accepted, re-spelled duplicate rejected, 200-char answer rejected');

for (const p of [host, p2, p3, c1, c2, c3]) p.socket.close();
console.log('\n🎉 E2E passed');
process.exit(0);
