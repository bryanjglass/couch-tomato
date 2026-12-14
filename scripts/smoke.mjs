// End-to-end smoke test against a running Worker (default: `npm run dev:server`).
// Creates a room, joins three players over real WebSockets, plays Fib Factory
// and then The Betting Game on the same connections, and checks the session
// history. The host skips timed phases so it finishes in a few seconds.
//
//   node scripts/smoke.mjs [http://localhost:8787]
const base = process.argv[2] ?? 'http://localhost:8787';
const wsBase = base.replace(/^http/, 'ws');

function client(code, name) {
  const ws = new WebSocket(`${wsBase}/api/rooms/${code}/ws`);
  const c = { name, ws, state: null, token: null, errors: [], waiters: [] };
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.type === 'state') c.state = msg;
    if (msg.type === 'joined') c.token = msg.token;
    if (msg.type === 'error') c.errors.push(msg);
    c.waiters = c.waiters.filter((w) => !w(msg));
  });
  c.opened = new Promise((res, rej) => {
    ws.addEventListener('open', res);
    ws.addEventListener('error', () => rej(new Error(`${name}: socket error`)));
  });
  c.send = (msg) => ws.send(JSON.stringify(msg));
  /** Send and wait for the ack (or the error) carrying the same ref. */
  c.request = (msg) =>
    new Promise((res, rej) => {
      const ref = Math.random().toString(36).slice(2);
      const timer = setTimeout(() => rej(new Error(`${name}: no reply to ${JSON.stringify(msg)}`)), 5000);
      c.waiters.push((reply) => {
        if (reply.ref !== ref || (reply.type !== 'ack' && reply.type !== 'error' && reply.type !== 'joined')) return false;
        clearTimeout(timer);
        if (reply.type === 'error') rej(new Error(`${name}: ${reply.code}: ${reply.message}`));
        else res(reply);
        return true;
      });
      c.send({ ...msg, ref });
    });
  c.party = (action) => c.request({ type: 'party', action });
  c.play = (game, payload) => c.request({ type: 'game', game, payload });
  return c;
}

const assert = (ok, what) => {
  if (!ok) throw new Error(`FAILED: ${what}`);
  console.log(`  ok  ${what}`);
};
const settle = () => new Promise((res) => setTimeout(res, 50));

const created = await (await fetch(`${base}/api/rooms`, { method: 'POST' })).json();
console.log(`room ${created.code}`);

const host = client(created.code, 'host');
const tv = client(created.code, 'tv');
const players = ['Ada', 'Ben', 'Cy'].map((n) => client(created.code, n));
await Promise.all([host, tv, ...players].map((c) => c.opened));
host.send({ type: 'hello', role: 'host', token: created.hostToken });
tv.send({ type: 'hello', role: 'tv' });
for (const p of players) {
  p.send({ type: 'hello', role: 'player' });
  await p.party({ type: 'join', name: p.name });
}
await settle();
assert(tv.state.party.players.length === 3 && tv.state.party.game === null, 'three players in the party lobby');
const ids = tv.state.party.players.map((p) => p.id);

// --- Fib Factory ---
await host.party({ type: 'selectGame', game: 'fib-factory' });
await host.play('fib-factory', { type: 'host', action: { kind: 'updateSettings', settings: { questionCount: 5 } } });
await host.play('fib-factory', { type: 'host', action: { kind: 'start' } });
for (let guard = 0; guard < 200; guard++) {
  await settle();
  const view = host.state.game.view;
  if (view.phase === 'gameOver') break;
  if (view.phase === 'submission') {
    for (const p of players) await p.play('fib-factory', { type: 'submitFib', text: `fib ${p.name} ${view.round}` });
  } else if (view.phase === 'voting') {
    for (const p of players) {
      const v = p.state.game.view;
      await p.play('fib-factory', { type: 'vote', choiceId: v.ballot.find((b) => b.id !== v.me.ownBallotId).id });
    }
  } else {
    await host.play('fib-factory', { type: 'host', action: { kind: 'advance' } });
  }
}
assert(tv.state.party.game.stage === 'over', 'Fib Factory played to the final results');
assert(tv.state.party.history.length === 1, 'result recorded in the session history');

// --- The Betting Game, same sockets ---
await host.party({ type: 'selectGame', game: 'betting-game' });
await settle();
assert(JSON.stringify(tv.state.game.view.players.map((p) => p.id)) === JSON.stringify(ids), 'same player ids seated in the next game');
await host.play('betting-game', { type: 'configure', config: { rounds: 5 } });
await host.play('betting-game', { type: 'start' });
for (let guard = 0; guard < 200; guard++) {
  await settle();
  const view = host.state.game.view;
  if (view.phase === 'gameOver') break;
  if (view.phase === 'betting') {
    for (const [i, p] of players.entries()) {
      await p.play('betting-game', { type: 'lockBet', round: view.round.number, dealId: view.round.dealId, choice: i, wager: 100 });
    }
  } else {
    await host.play('betting-game', {
      type: 'advance',
      from: { phase: view.phase, round: view.round.number, dealId: view.round.dealId },
    });
  }
}
assert(tv.state.party.game.stage === 'over', 'The Betting Game played to the final results');
assert(tv.state.party.history.map((h) => h.game).join() === 'fib-factory,betting-game', 'both games in the session history');

// --- Reconnect with a saved token ---
players[0].ws.close();
await settle();
assert(tv.state.party.players[0].connected === false, 'a closed phone shows as disconnected');
const back = client(created.code, 'Ada again');
await back.opened;
back.send({ type: 'hello', role: 'player', token: players[0].token });
await settle();
assert(back.state.party.me?.id === ids[0] && tv.state.party.players[0].connected, 'reconnecting with the token restores the same place');

const unexpected = [host, tv, ...players, back].flatMap((c) => c.errors);
assert(unexpected.length === 0, 'no errors reported to any client');
for (const c of [host, tv, ...players, back]) c.ws.close();
console.log('smoke test passed');
