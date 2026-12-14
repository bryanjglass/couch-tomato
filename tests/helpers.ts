/**
 * Test harness: an in-memory RoomPlatform with a manual clock, fake sockets,
 * fake storage (JSON round-tripped, like Durable Object storage) and a fake
 * alarm. `hibernate()` throws away the PartyRoom instance and rebuilds it
 * from storage exactly as a Durable Object would after eviction.
 */
import type { GameView as FibView } from '../games/fib-factory/shared/protocol';
import type { ClientView as BettingView } from '../games/betting-game/shared/views';
import { GAMES, type GameRegistry } from '../server/games';
import { seededRandom } from '../server/party/random';
import { PartyRoom, type ConnMeta, type Connection, type PartyState, type RoomPlatform } from '../server/party/room';
import type { GameId, PartyAction, PartyView, Role, ServerMessage } from '../shared/protocol';

type StateMessage = Extract<ServerMessage, { type: 'state' }>;
type ErrorMessage = Extract<ServerMessage, { type: 'error' }>;

export class FakeSocket implements Connection {
  meta: ConnMeta | null = null;
  sent: string[] = [];
  open = true;
  closedWith: number | undefined;
  playerId: string | null = null;
  token: string | null = null;

  constructor(private readonly world: FakeWorld) {}

  // --- Connection ---
  send(data: string) {
    if (!this.open) throw new Error('socket closed');
    this.sent.push(data);
  }
  close(code?: number) {
    this.open = false;
    this.closedWith = code;
    this.world.sockets.delete(this);
  }
  getMeta() {
    return this.meta ? { ...this.meta } : null;
  }
  setMeta(meta: ConnMeta) {
    this.meta = JSON.parse(JSON.stringify(meta));
  }

  // --- What the browser received ---
  messages(): ServerMessage[] {
    return this.sent.filter((s) => s !== 'pong').map((s) => JSON.parse(s) as ServerMessage);
  }
  lastState(): StateMessage {
    const last = this.messages().filter((m): m is StateMessage => m.type === 'state').pop();
    if (!last) throw new Error('no state received');
    return last;
  }
  get party(): PartyView {
    return this.lastState().party;
  }
  get gameId(): GameId | null {
    return this.lastState().game?.id ?? null;
  }
  get fib(): FibView {
    const g = this.lastState().game;
    if (g?.id !== 'fib-factory') throw new Error(`fib-factory is not open (${g?.id ?? 'lobby'})`);
    return g.view as FibView;
  }
  get betting(): BettingView {
    const g = this.lastState().game;
    if (g?.id !== 'betting-game') throw new Error(`betting-game is not open (${g?.id ?? 'lobby'})`);
    return g.view as BettingView;
  }
  errors(): ErrorMessage[] {
    return this.messages().filter((m): m is ErrorMessage => m.type === 'error');
  }
  lastError(): ErrorMessage | undefined {
    return this.errors().pop();
  }
  clear() {
    this.sent = [];
  }

  // --- What the browser sends ---
  async raw(data: string) {
    await this.world.room.onMessage(this, data);
  }
  async hello(role: Role, token?: string) {
    await this.raw(JSON.stringify({ type: 'hello', role, token }));
    return this;
  }
  async act(action: PartyAction) {
    this.clear();
    await this.raw(JSON.stringify({ type: 'party', action }));
    return this.lastError();
  }
  /** Send a payload to a game. Resolves to the error it produced, if any. */
  async play(game: GameId, payload: unknown) {
    const before = this.errors().length;
    await this.raw(JSON.stringify({ type: 'game', game, payload }));
    return this.errors()[before];
  }
  async disconnect() {
    this.open = false;
    this.world.sockets.delete(this);
    await this.world.room.onClose(this);
  }
}

let worldCounter = 0;

export class FakeWorld {
  now = 1_700_000_000_000;
  sockets = new Set<FakeSocket>();
  storage: string | null = null;
  alarm: number | null = null;
  room: PartyRoom;
  hostToken = 'host-secret-token';
  readonly platform: RoomPlatform;
  private readonly random = seededRandom(42 + 7919 * ++worldCounter);
  private connSeq = 0;

  constructor(private readonly games: GameRegistry = GAMES) {
    this.platform = {
      now: () => this.now,
      random: () => this.random(),
      connections: () => [...this.sockets],
      save: (state: PartyState) => {
        this.storage = JSON.stringify(state);
      },
      deleteAll: () => {
        this.storage = null;
      },
      setAlarm: (at) => {
        this.alarm = at;
      },
    };
    this.room = new PartyRoom(this.platform, null, this.games);
  }

  static async create(): Promise<FakeWorld> {
    const world = new FakeWorld();
    await world.room.create('BCDF', world.hostToken);
    return world;
  }

  /** The state as persisted (what would survive a restart). */
  saved(): PartyState {
    if (!this.storage) throw new Error('nothing saved');
    return JSON.parse(this.storage) as PartyState;
  }

  /** Evict the room from memory and rebuild it from storage. Sockets stay open. */
  hibernate() {
    this.room = new PartyRoom(this.platform, this.storage ? (JSON.parse(this.storage) as PartyState) : null, this.games);
  }

  socket(): FakeSocket {
    const s = new FakeSocket(this);
    this.sockets.add(s);
    this.room.onConnect(s, `c${++this.connSeq}`);
    return s;
  }

  async connect(role: Role, token?: string): Promise<FakeSocket> {
    return this.socket().hello(role, token);
  }

  async host(): Promise<FakeSocket> {
    return this.connect('host', this.hostToken);
  }

  async join(name: string, avatar?: number): Promise<FakeSocket> {
    const s = await this.connect('player');
    await s.raw(JSON.stringify({ type: 'party', action: { type: 'join', name, avatar } }));
    const joined = s.messages().find((m) => m.type === 'joined');
    if (joined?.type !== 'joined') throw new Error(`join failed: ${s.lastError()?.message}`);
    s.playerId = joined.playerId;
    s.token = joined.token;
    return s;
  }

  /** A host plus one joined player per name. */
  async party(...names: string[]) {
    const host = await this.host();
    const players: FakeSocket[] = [];
    for (const name of names) players.push(await this.join(name));
    return { host, players };
  }

  async advance(ms: number) {
    this.now += ms;
    if (this.alarm !== null && this.alarm <= this.now) await this.room.onAlarm();
  }

  /** Jump to the next scheduled wake-up and fire it. */
  async fireAlarm() {
    if (this.alarm === null) throw new Error('no alarm scheduled');
    this.now = Math.max(this.now, this.alarm);
    await this.room.onAlarm();
  }
}

// ---------------------------------------------------------------------------
// Bots that play a game to the end
// ---------------------------------------------------------------------------

function stage(host: FakeSocket) {
  return host.party.game?.stage;
}

/** Start Fib Factory (already open) and play it to the final results. */
export async function playFibFactory(world: FakeWorld, host: FakeSocket, players: FakeSocket[], questionCount = 5) {
  const send = async (s: FakeSocket, payload: unknown) => {
    const err = await s.play('fib-factory', payload);
    if (err) throw new Error(`fib-factory refused ${JSON.stringify(payload)}: ${err.message}`);
  };
  await send(host, { type: 'host', action: { kind: 'updateSettings', settings: { questionCount } } });
  await send(host, { type: 'host', action: { kind: 'start' } });
  for (let guard = 0; guard < 500 && stage(host) === 'playing'; guard++) {
    const phase = host.fib.phase;
    const seated = players.filter((p) => p.fib.me?.status === 'contestant');
    const todo =
      phase === 'submission'
        ? seated.filter((p) => p.fib.me!.fib === null)
        : phase === 'voting'
          ? seated.filter((p) => p.fib.me!.voteId === null)
          : [];
    if (todo.length === 0) {
      await world.fireAlarm();
      continue;
    }
    for (const p of todo) {
      // An earlier bot's move can end the phase for everyone.
      if (host.fib.phase !== phase) break;
      if (phase === 'submission') {
        await send(p, { type: 'submitFib', text: `fib ${p.fib.me!.name} r${p.fib.round}` });
      } else {
        const choice = p.fib.ballot!.find((b) => b.id !== p.fib.me!.ownBallotId)!;
        await send(p, { type: 'vote', choiceId: choice.id });
      }
    }
  }
  if (stage(host) !== 'over') throw new Error('fib-factory did not finish');
}

/** Start The Betting Game (already open) and play it to the final results. */
export async function playBettingGame(world: FakeWorld, host: FakeSocket, players: FakeSocket[], rounds = 5) {
  const send = async (s: FakeSocket, payload: unknown) => {
    const err = await s.play('betting-game', payload);
    if (err) throw new Error(`betting-game refused ${JSON.stringify(payload)}: ${err.message}`);
  };
  await send(host, { type: 'configure', config: { rounds } });
  await send(host, { type: 'start' });
  await playBettingRounds(world, host, players);
}

export async function playBettingRounds(world: FakeWorld, host: FakeSocket, players: FakeSocket[]) {
  for (let guard = 0; guard < 500 && stage(host) === 'playing'; guard++) {
    const todo = host.betting.phase === 'betting' ? players.filter((p) => p.betting.me && !p.betting.me.locked) : [];
    if (todo.length === 0) {
      await world.fireAlarm();
      continue;
    }
    for (const [i, p] of todo.entries()) {
      if (host.betting.phase !== 'betting') break;
      const round = p.betting.round!;
      const err = await p.play('betting-game', { type: 'lockBet', round: round.number, dealId: round.dealId, choice: i % 4, wager: 50 * (i + 1) });
      if (err) throw new Error(`betting-game refused a bet: ${err.message}`);
    }
  }
  if (stage(host) !== 'over') throw new Error('betting-game did not finish');
}
