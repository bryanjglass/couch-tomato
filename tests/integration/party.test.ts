import { describe, expect, it } from 'vitest';
import { LIMITS } from '../../shared/protocol';
import { FakeWorld, playBettingGame, playBettingRounds, playFibFactory } from '../helpers';

describe('a party across two games', () => {
  it('keeps the same players, sockets and ids from one game to the next', async () => {
    const world = await FakeWorld.create();
    const { host, players } = await world.party('Ada', 'Ben', 'Cy');
    const tv = await world.connect('tv');
    const sockets = [...world.sockets];
    const ids = players.map((p) => p.playerId);

    // Party lobby: nobody is in a game yet.
    expect(host.party.game).toBeNull();
    expect(host.gameId).toBeNull();
    expect(host.party.players.map((p) => p.name)).toEqual(['Ada', 'Ben', 'Cy']);
    expect(host.party.tvConnections).toBe(1);

    // Fib Factory.
    expect(await host.act({ type: 'selectGame', game: 'fib-factory' })).toBeUndefined();
    expect(tv.party.game).toEqual({ id: 'fib-factory', stage: 'setup' });
    expect(tv.fib.players.map((p) => p.id)).toEqual(ids);
    await playFibFactory(world, host, players);
    expect(tv.party.game).toEqual({ id: 'fib-factory', stage: 'over' });
    expect(tv.fib.phase).toBe('gameOver');
    expect(tv.party.history).toHaveLength(1);

    // Straight on to The Betting Game with the same people.
    expect(await host.act({ type: 'selectGame', game: 'betting-game' })).toBeUndefined();
    expect(tv.party.game).toEqual({ id: 'betting-game', stage: 'setup' });
    expect(tv.betting.players.map((p) => p.id)).toEqual(ids);
    expect(players.map((p) => p.betting.me?.id)).toEqual(ids);
    await playBettingGame(world, host, players);

    const history = tv.party.history;
    expect(history.map((h) => h.game)).toEqual(['fib-factory', 'betting-game']);
    for (const entry of history) {
      expect(entry.standings.map((s) => s.playerId).sort()).toEqual([...ids].sort());
      expect(entry.standings[0]!.rank).toBe(1);
      expect(entry.standings.map((s) => s.rank)).toEqual([...entry.standings.map((s) => s.rank)].sort((a, b) => a - b));
    }
    expect(history[0]!.standings.find((s) => s.playerId === ids[0])!.name).toBe('Ada');

    // Nobody reconnected or rejoined along the way.
    expect([...world.sockets]).toEqual(sockets);
    expect(host.party.players.every((p) => p.connected && p.seated)).toBe(true);
  });

  it('remembers a game\'s settings and used questions when it is reopened', async () => {
    const world = await FakeWorld.create();
    const { host, players } = await world.party('Ada', 'Ben', 'Cy');
    await host.act({ type: 'selectGame', game: 'fib-factory' });
    await playFibFactory(world, host, players, 5);
    const used = (world.saved().game!.state as { usedQuestionIds: string[] }).usedQuestionIds;
    expect(used).toHaveLength(5);

    await host.act({ type: 'backToLobby' });
    expect(host.party.game).toBeNull();
    await host.act({ type: 'selectGame', game: 'fib-factory' });
    expect(host.fib.settings.questionCount).toBe(5);
    expect((world.saved().game!.state as { usedQuestionIds: string[] }).usedQuestionIds).toEqual(used);
  });

  it('survives hibernation between and during games', async () => {
    const world = await FakeWorld.create();
    const { host, players } = await world.party('Ada', 'Ben', 'Cy');
    world.hibernate();
    await host.act({ type: 'selectGame', game: 'betting-game' });
    world.hibernate();
    await players[0]!.play('betting-game', { type: 'setBet', round: 1, dealId: 'nope', choice: 0, wager: 50 });
    await host.play('betting-game', { type: 'configure', config: { rounds: 5 } });
    await host.play('betting-game', { type: 'start' });
    world.hibernate();
    expect(host.party.game?.stage).toBe('playing');

    // A phone drops and comes back with its token: same seat, same chips.
    const ada = players[0]!;
    await ada.disconnect();
    world.hibernate();
    expect(host.party.players[0]).toMatchObject({ name: 'Ada', connected: false });
    const back = await world.connect('player', ada.token!);
    back.playerId = ada.playerId;
    expect(back.betting.me?.id).toBe(ada.playerId);
    expect(host.party.players[0]).toMatchObject({ name: 'Ada', connected: true });

    await playBettingRounds(world, host, [back, players[1]!, players[2]!]);
    expect(host.party.history).toHaveLength(1);
  });
});

describe('joining and identity', () => {
  it('validates names and avatars', async () => {
    const world = await FakeWorld.create();
    const ada = await world.join('  Ada  ', 3);
    expect(ada.party.me).toMatchObject({ name: 'Ada', avatar: 3 });

    const dupe = await world.connect('player');
    expect((await dupe.act({ type: 'join', name: 'ADA' }))?.code).toBe('name_taken');
    expect((await dupe.act({ type: 'join', name: 'x'.repeat(LIMITS.maxNameLength + 1) }))?.code).toBe('name_invalid');
    expect((await dupe.act({ type: 'join', name: '   ' }))?.code).toBe('name_invalid');
    expect((await dupe.act({ type: 'join', name: 'Ben', avatar: 3 }))?.code).toBe('avatar_taken');
    expect(await dupe.act({ type: 'join', name: 'Ben' })).toBeUndefined();
    expect(dupe.party.me).toMatchObject({ name: 'Ben', avatar: 0 }); // first free slot
    expect((await dupe.act({ type: 'join', name: 'Again' }))?.code).toBe('already_joined');

    expect((await dupe.act({ type: 'updateProfile', avatar: 3 }))?.code).toBe('avatar_taken');
    expect(await dupe.act({ type: 'updateProfile', name: 'Benny', avatar: 7 })).toBeUndefined();
    expect(ada.party.players.map((p) => [p.name, p.avatar])).toEqual([['Ada', 3], ['Benny', 7]]);
  });

  it('caps the room and reports it', async () => {
    const world = await FakeWorld.create();
    for (let i = 0; i < LIMITS.maxPlayers; i++) await world.join(`P${i}`);
    expect(world.room.info()).toMatchObject({ exists: true, players: LIMITS.maxPlayers, joinable: false });
    const extra = await world.connect('player');
    expect((await extra.act({ type: 'join', name: 'Late' }))?.code).toBe('room_full');
  });

  it('requires hello, and the right token to host', async () => {
    const world = await FakeWorld.create();
    const s = world.socket();
    await s.raw(JSON.stringify({ type: 'party', action: { type: 'join', name: 'Ada' } }));
    expect(s.lastError()?.code).toBe('not_authenticated');
    await s.hello('host', 'wrong');
    expect(s.lastError()?.code).toBe('invalid_token');
    expect(s.messages().some((m) => m.type === 'welcome' || m.type === 'state')).toBe(false);
    await s.raw('{not json');
    expect(s.lastError()?.code).toBe('bad_message');
    await s.raw('ping');
    expect(s.sent.at(-1)).toBe('pong');
  });

  it('welcomes an unknown player token as unjoined', async () => {
    const world = await FakeWorld.create();
    const s = await world.connect('player', 'not-a-real-token');
    expect(s.lastError()?.code).toBe('invalid_token');
    expect(s.party.me).toBeNull();
    expect(await s.act({ type: 'join', name: 'Ada' })).toBeUndefined();
  });

  it('never sends a token to anyone but its owner', async () => {
    const world = await FakeWorld.create();
    const { host, players } = await world.party('Ada', 'Ben', 'Cy');
    const tv = await world.connect('tv');
    await host.act({ type: 'selectGame', game: 'fib-factory' });
    await playFibFactory(world, host, players);
    await host.act({ type: 'selectGame', game: 'betting-game' });
    await playBettingGame(world, host, players);

    const secrets = [world.hostToken, ...players.map((p) => p.token!)];
    for (const s of [host, tv, ...players]) {
      for (const raw of s.sent) {
        const msg = JSON.parse(raw) as { type: string };
        for (const secret of secrets) {
          if (msg.type === 'joined' && secret === s.token) continue;
          expect(raw.includes(secret)).toBe(false);
        }
      }
    }
    // The games never held them in the first place.
    expect(JSON.stringify(world.saved().game)).not.toContain(players[0]!.token);
  });
});

describe('host controls', () => {
  it('only lets the host pick or close a game', async () => {
    const world = await FakeWorld.create();
    const { host, players } = await world.party('Ada', 'Ben', 'Cy');
    const tv = await world.connect('tv');
    expect((await players[0]!.act({ type: 'selectGame', game: 'fib-factory' }))?.code).toBe('unauthorized');
    expect((await tv.act({ type: 'selectGame', game: 'fib-factory' }))?.code).toBe('unauthorized');
    await host.act({ type: 'selectGame', game: 'fib-factory' });
    expect((await players[0]!.act({ type: 'backToLobby' }))?.code).toBe('unauthorized');
    expect((await players[0]!.act({ type: 'kick', playerId: players[1]!.playerId! }))?.code).toBe('unauthorized');
    expect(host.party.game?.id).toBe('fib-factory');
  });

  it('shows which games the party can play', async () => {
    const world = await FakeWorld.create();
    const { host } = await world.party('Ada', 'Ben');
    const byId = () => Object.fromEntries(host.party.catalog.map((g) => [g.id, g]));
    expect(byId()['betting-game']).toMatchObject({ playable: true, reason: null });
    expect(byId()['fib-factory']).toMatchObject({ playable: false, reason: 'Needs 1 more player' });
    await world.join('Cy');
    expect(byId()['fib-factory']).toMatchObject({ playable: true });
  });

  it('can switch games during setup but not mid-game', async () => {
    const world = await FakeWorld.create();
    const { host, players } = await world.party('Ada', 'Ben', 'Cy');
    await host.act({ type: 'selectGame', game: 'fib-factory' });
    expect(await host.act({ type: 'selectGame', game: 'betting-game' })).toBeUndefined();
    expect(host.gameId).toBe('betting-game');

    await host.play('betting-game', { type: 'start' });
    expect(host.party.game?.stage).toBe('playing');
    expect((await host.act({ type: 'selectGame', game: 'fib-factory' }))?.code).toBe('game_in_progress');

    // Abandoning is explicit, and an abandoned game leaves no result behind.
    expect(await host.act({ type: 'backToLobby' })).toBeUndefined();
    expect(host.party.game).toBeNull();
    expect(host.party.history).toEqual([]);
    expect(players[0]!.gameId).toBeNull();
    expect(world.alarm).toBeGreaterThan(world.now + 60_000); // no game timer left running
  });

  it('rejects messages aimed at a game that is no longer open', async () => {
    const world = await FakeWorld.create();
    const { host, players } = await world.party('Ada', 'Ben', 'Cy');
    expect((await host.play('fib-factory', { type: 'host', action: { kind: 'start' } }))?.code).toBe('no_game');
    await host.act({ type: 'selectGame', game: 'betting-game' });
    const err = await players[0]!.play('fib-factory', { type: 'submitFib', text: 'hello' });
    expect(err).toMatchObject({ scope: 'party', code: 'stale' });
  });

  it('removes players between games only', async () => {
    const world = await FakeWorld.create();
    const { host, players } = await world.party('Ada', 'Ben', 'Cy', 'Di');
    const [ada, , , di] = players as [typeof host, typeof host, typeof host, typeof host];
    await host.act({ type: 'selectGame', game: 'fib-factory' });

    // In setup: the game's own roster follows the party.
    expect(await host.act({ type: 'kick', playerId: di.playerId! })).toBeUndefined();
    expect(di.messages().some((m) => m.type === 'kicked')).toBe(true);
    expect(di.party.me).toBeNull();
    expect(host.fib.players.map((p) => p.name)).toEqual(['Ada', 'Ben', 'Cy']);
    expect((await host.act({ type: 'kick', playerId: di.playerId! }))?.code).toBe('not_found');

    // Their old token is dead.
    const again = await world.connect('player', di.token!);
    expect(again.lastError()?.code).toBe('invalid_token');

    await host.play('fib-factory', { type: 'host', action: { kind: 'start' } });
    expect((await host.act({ type: 'kick', playerId: ada.playerId! }))?.code).toBe('game_in_progress');
    expect((await ada.act({ type: 'updateProfile', name: 'Zed' }))?.code).toBe('game_in_progress');
  });
});

describe('game modules behind the envelope', () => {
  it('refuses the engines\' own join and kick: the party owns people', async () => {
    const world = await FakeWorld.create();
    const { host, players } = await world.party('Ada', 'Ben', 'Cy');
    await host.act({ type: 'selectGame', game: 'betting-game' });
    const guest = await world.connect('player');
    expect(await guest.play('betting-game', { type: 'join', name: 'Sneak', avatar: 9 })).toMatchObject({ scope: 'game', code: 'unauthorized' });
    expect((await host.play('betting-game', { type: 'kick', playerId: players[0]!.playerId }))?.code).toBe('unauthorized');
    expect(host.betting.players).toHaveLength(3);

    await host.act({ type: 'selectGame', game: 'fib-factory' });
    const err = await host.play('fib-factory', { type: 'host', action: { kind: 'removePlayer', playerId: players[0]!.playerId } });
    expect(err).toMatchObject({ scope: 'game', code: 'BAD_MESSAGE' });
    expect((await guest.play('fib-factory', { type: 'join', name: 'Sneak' }))?.code).toBe('BAD_MESSAGE');
    expect(host.fib.players).toHaveLength(3);
  });

  it('passes game rule errors back to the sender and leaves state untouched', async () => {
    const world = await FakeWorld.create();
    const { host, players } = await world.party('Ada', 'Ben', 'Cy');
    await host.act({ type: 'selectGame', game: 'fib-factory' });
    expect((await players[0]!.play('fib-factory', { type: 'host', action: { kind: 'start' } }))?.code).toBe('NOT_AUTHORIZED');
    expect((await players[0]!.play('fib-factory', { type: 'submitFib', text: 'too early' }))?.code).toBe('WRONG_PHASE');
    const before = JSON.stringify(world.saved().game);
    expect((await host.play('fib-factory', { type: 'host', action: { kind: 'updateSettings', settings: { questionCount: 6 } } }))?.code).toBe('INVALID_SETTINGS');
    expect(JSON.stringify(world.saved().game)).toBe(before);
  });

  it('seats a late arrival from the next game, not the one in play', async () => {
    const world = await FakeWorld.create();
    const { host, players } = await world.party('Ada', 'Ben', 'Cy');
    await host.act({ type: 'selectGame', game: 'betting-game' });
    await host.play('betting-game', { type: 'configure', config: { rounds: 5 } });
    await host.play('betting-game', { type: 'start' });

    const di = await world.join('Di');
    expect(di.party.me).toMatchObject({ name: 'Di', seated: false });
    expect(host.party.players.find((p) => p.name === 'Di')).toMatchObject({ seated: false });
    expect(di.betting.me).toBeNull();
    expect(di.betting.players).toHaveLength(3);
    const round = di.betting.round!;
    const err = await di.play('betting-game', { type: 'lockBet', round: round.number, dealId: round.dealId, choice: 0, wager: 50 });
    expect(err?.code).toBe('unauthorized');

    await playBettingRounds(world, host, players);
    expect(host.party.history[0]!.standings).toHaveLength(3);

    // "Play again" goes straight from the results into a new game: Di is in.
    expect(await host.play('betting-game', { type: 'rematch' })).toBeUndefined();
    expect(host.party.game?.stage).toBe('playing');
    expect(di.party.me?.seated).toBe(true);
    expect(di.betting.me).toMatchObject({ id: di.playerId, chips: 1000 });
    await playBettingRounds(world, host, [...players, di]);
    expect(host.party.history[1]!.standings).toHaveLength(4);
  });

  it('does not let a dropped phone stall the table', async () => {
    const world = await FakeWorld.create();
    const { host, players } = await world.party('Ada', 'Ben', 'Cy', 'Di');
    await host.act({ type: 'selectGame', game: 'fib-factory' });
    await host.play('fib-factory', { type: 'host', action: { kind: 'start' } });
    await world.fireAlarm(); // question intro → submission
    expect(host.fib.phase).toBe('submission');
    for (const p of players.slice(0, 3)) await p.play('fib-factory', { type: 'submitFib', text: `fib by ${p.fib.me!.name}` });
    expect(host.fib.phase).toBe('submission');
    await players[3]!.disconnect();
    expect(host.fib.phase).toBe('voting');
    expect(host.party.players[3]).toMatchObject({ name: 'Di', connected: false });
  });
});

describe('room lifetime', () => {
  it('wakes for game timers and deletes an abandoned room', async () => {
    const world = await FakeWorld.create();
    const { host, players } = await world.party('Ada', 'Ben', 'Cy');
    await host.act({ type: 'selectGame', game: 'fib-factory' });
    await host.play('fib-factory', { type: 'host', action: { kind: 'start' } });
    expect(world.alarm).toBeLessThan(world.now + 60_000);

    for (const s of [host, ...players]) await s.disconnect();
    await world.advance(LIMITS.roomTtlMs - 1);
    while (world.alarm !== null && world.alarm <= world.now) await world.room.onAlarm();
    expect(world.storage).not.toBeNull();
    world.now = world.saved().lastActivity + LIMITS.roomTtlMs;
    await world.room.onAlarm();
    expect(world.storage).toBeNull();
    expect(world.room.info().exists).toBe(false);

    const late = world.socket();
    await late.hello('player');
    expect(late.messages()).toEqual([{ type: 'roomClosed' }]);
    expect(late.closedWith).toBe(4404);
  });
});
