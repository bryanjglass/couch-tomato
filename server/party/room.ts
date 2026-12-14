/**
 * PartyRoom — one room's server logic, independent of the transport.
 *
 * The room owns the people (roster, reconnect tokens, sockets, presence), the
 * session history, and at most one active game. It outlives any single game:
 * the host can close a game and open another and nobody reconnects or rejoins.
 *
 * The Cloudflare Durable Object (server/worker/room-object.ts) adapts
 * hibernatable WebSockets, storage and alarms to `RoomPlatform`. Tests drive
 * the same class with in-memory fakes, including simulated hibernation.
 *
 * Invariants:
 *  - Every inbound message is schema-validated and authorised against the
 *    connection's authenticated identity (stored on the socket attachment).
 *  - Presence is derived from the sockets that are actually open, and overdue
 *    timers are applied, before any message is handled.
 *  - A game mutation runs against a copy of the game state and is committed
 *    only if it succeeds.
 *  - State is persisted before broadcasts are sent.
 *  - Tokens never appear in any view; a player's token is sent once, to them.
 */
import { cleanName, nameKey, nameLength } from '../../shared/identity';
import {
  CLOSE_CODES,
  LIMITS,
  PING,
  PONG,
  clientMessageSchema,
  type GameCatalogEntry,
  type GameId,
  type GameStage,
  type HelloMessage,
  type PartyAction,
  type PartyErrorCode,
  type PartyView,
  type Role,
  type RoomInfo,
  type ServerMessage,
  type SessionEntry,
} from '../../shared/protocol';
import type { GameRegistry } from '../games';
import { GameError, type GameContext, type GameModule, type Seat } from './module';
import { randomId } from './random';

export interface ConnMeta {
  connId: string;
  role: Role | 'pending';
  playerId: string | null;
}

export interface Connection {
  send(data: string): void;
  close(code?: number, reason?: string): void;
  getMeta(): ConnMeta | null;
  setMeta(meta: ConnMeta): void;
}

export interface RoomPlatform {
  now(): number;
  /** Uniform in [0, 1). Must be cryptographically secure in production: it mints tokens. */
  random(): number;
  /** Sockets currently attached to this room. */
  connections(): Connection[];
  save(state: PartyState): void | Promise<void>;
  deleteAll(): void | Promise<void>;
  setAlarm(at: number | null): void | Promise<void>;
}

export interface PartyPlayer {
  id: string;
  /** Secret reconnect credential. Sent to this player once, on join. */
  token: string;
  name: string;
  avatar: number;
  joinedAt: number;
  connected: boolean;
}

export interface ActiveGame {
  id: GameId;
  /** Opaque to the room; owned by the game module. */
  state: unknown;
  /** Party members taking part. Others (late arrivals) watch until the next game. */
  seatIds: string[];
}

export interface PartyState {
  schema: 1;
  code: string;
  hostToken: string;
  createdAt: number;
  lastActivity: number;
  players: PartyPlayer[];
  game: ActiveGame | null;
  /** What each game asked to remember between plays (settings, used questions). */
  carry: Partial<Record<GameId, unknown>>;
  history: SessionEntry[];
}

class PartyError extends Error {
  constructor(
    public readonly code: PartyErrorCode,
    message: string,
  ) {
    super(message);
  }
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export class PartyRoom {
  state: PartyState | null;
  /** Set while handling a close, so the closing socket is not counted as present. */
  private closingConnId: string | null = null;

  constructor(
    private readonly platform: RoomPlatform,
    initialState: PartyState | null,
    private readonly games: GameRegistry,
  ) {
    this.state = initialState;
    // A saved game whose module no longer exists cannot be resumed.
    if (this.state?.game && !this.games[this.state.game.id]) this.state.game = null;
  }

  // -------------------------------------------------------------------------
  // Room lifecycle
  // -------------------------------------------------------------------------

  /** Initialise a brand-new room. Returns false if the code is already in use. */
  async create(code: string, hostToken: string): Promise<boolean> {
    if (this.state) return false;
    const now = this.platform.now();
    this.state = {
      schema: 1,
      code,
      hostToken,
      createdAt: now,
      lastActivity: now,
      players: [],
      game: null,
      carry: {},
      history: [],
    };
    await this.platform.save(this.state);
    await this.scheduleAlarm();
    return true;
  }

  info(): RoomInfo {
    const s = this.state;
    if (!s) return { exists: false, players: 0, joinable: false, game: null };
    return { exists: true, players: s.players.length, joinable: s.players.length < LIMITS.maxPlayers, game: s.game?.id ?? null };
  }

  // -------------------------------------------------------------------------
  // Connection events
  // -------------------------------------------------------------------------

  onConnect(conn: Connection, connId: string) {
    conn.setMeta({ connId, role: 'pending', playerId: null });
  }

  async onMessage(conn: Connection, raw: string | ArrayBuffer) {
    if (typeof raw !== 'string') return this.partyError(conn, 'bad_message', 'Text frames only');
    if (raw === PING) return conn.send(PONG);
    if (raw.length > LIMITS.maxMessageBytes) return this.partyError(conn, 'bad_message', 'Message too large');
    if (!this.state) {
      this.send(conn, { type: 'roomClosed' });
      return conn.close(CLOSE_CODES.roomNotFound, 'Room not found');
    }

    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      return this.partyError(conn, 'bad_message', 'Malformed JSON');
    }
    const parsed = clientMessageSchema.safeParse(json);
    if (!parsed.success) return this.partyError(conn, 'bad_message', 'Invalid message');
    const msg = parsed.data;

    // Judge the message against the room as it really is right now.
    let changed = this.catchUp();
    const meta = conn.getMeta() ?? { connId: 'unknown', role: 'pending' as const, playerId: null };

    try {
      if (msg.type === 'hello') {
        changed = this.hello(conn, meta, msg) || changed;
        if (!changed) {
          // Host and TV presence is part of everyone's view.
          if (msg.role === 'player') this.sendState(conn);
          else this.broadcast();
        }
      } else if (meta.role === 'pending') {
        throw new PartyError('not_authenticated', 'Say hello first');
      } else if (msg.type === 'party') {
        changed = this.partyAction(conn, meta, msg.action, msg.ref) || changed;
        if (msg.ref) this.send(conn, { type: 'ack', ref: msg.ref });
      } else {
        this.gameAction(meta, msg.game, msg.payload);
        changed = true;
        if (msg.ref) this.send(conn, { type: 'ack', ref: msg.ref });
      }
    } catch (err) {
      if (err instanceof PartyError) {
        this.partyError(conn, err.code, err.message, msg.ref);
      } else if (err instanceof GameError && msg.type === 'game') {
        this.send(conn, { type: 'error', scope: 'game', game: msg.game, code: err.code, message: err.message, ref: msg.ref });
      } else {
        console.error('Unexpected error handling message', err);
        this.partyError(conn, 'internal', 'Something went wrong', msg.ref);
      }
    }
    if (changed) await this.commit();
  }

  async onClose(conn: Connection) {
    if (!this.state) return;
    const meta = conn.getMeta();
    this.closingConnId = meta?.connId ?? null;
    try {
      if (this.catchUp()) await this.commit();
      else if (meta?.role === 'host' || meta?.role === 'tv') this.broadcast();
    } finally {
      this.closingConnId = null;
    }
  }

  async onAlarm() {
    const s = this.state;
    if (!s) return;
    if (this.liveMetas().length === 0 && this.platform.now() - s.lastActivity >= LIMITS.roomTtlMs) {
      // Abandoned room: wipe it so the code can be reused.
      this.state = null;
      await this.platform.setAlarm(null);
      await this.platform.deleteAll();
      return;
    }
    if (this.catchUp()) await this.commit();
    else await this.scheduleAlarm();
  }

  // -------------------------------------------------------------------------
  // Hello
  // -------------------------------------------------------------------------

  private hello(conn: Connection, meta: ConnMeta, msg: HelloMessage): boolean {
    const s = this.state!;
    let playerId: string | null = null;
    if (msg.role === 'host') {
      if (!msg.token || !safeEqual(msg.token, s.hostToken)) {
        throw new PartyError('invalid_token', "This browser isn't the host of this room");
      }
    } else if (msg.role === 'player' && msg.token) {
      const token = msg.token;
      const player = s.players.find((p) => safeEqual(p.token, token));
      // Still welcomed, just unjoined: the client shows the join form again.
      if (!player) this.partyError(conn, 'invalid_token', 'Your place in this room is gone — join again', msg.ref);
      playerId = player?.id ?? null;
    }
    conn.setMeta({ connId: meta.connId, role: msg.role, playerId });
    this.send(conn, { type: 'welcome', role: msg.role, playerId });
    return this.reconcilePresence();
  }

  // -------------------------------------------------------------------------
  // Party actions
  // -------------------------------------------------------------------------

  private partyAction(conn: Connection, meta: ConnMeta, action: PartyAction, ref?: string): boolean {
    const s = this.state!;
    const requireHost = () => {
      if (meta.role !== 'host') throw new PartyError('unauthorized', 'Only the host can do that');
    };

    switch (action.type) {
      case 'join': {
        if (meta.role !== 'player') throw new PartyError('unauthorized', 'Only players can join');
        if (meta.playerId) throw new PartyError('already_joined', 'You have already joined');
        if (s.players.length >= LIMITS.maxPlayers) {
          throw new PartyError('room_full', `This room is full (${LIMITS.maxPlayers} players max)`);
        }
        const name = this.validName(action.name, null);
        const taken = new Set(s.players.map((p) => p.avatar));
        let avatar = action.avatar;
        if (avatar === undefined) {
          avatar = Array.from({ length: LIMITS.avatarCount }, (_, i) => i).find((i) => !taken.has(i)) ?? 0;
        } else if (taken.has(avatar)) {
          throw new PartyError('avatar_taken', 'Someone already picked that avatar');
        }
        let id: string;
        do id = `p_${randomId(this.platform.random, 8)}`;
        while (s.players.some((p) => p.id === id));
        const token = randomId(this.platform.random, 32);
        s.players.push({ id, token, name, avatar, joinedAt: this.platform.now(), connected: false });
        conn.setMeta({ ...meta, playerId: id });
        this.send(conn, { type: 'joined', playerId: id, token, ref });
        this.send(conn, { type: 'welcome', role: 'player', playerId: id });
        this.reconcilePresence();
        this.syncSeats();
        return true;
      }

      case 'updateProfile': {
        const me = meta.role === 'player' ? s.players.find((p) => p.id === meta.playerId) : undefined;
        if (!me) throw new PartyError('not_joined', 'Join the party first');
        if (this.isPlaying(me.id)) throw new PartyError('game_in_progress', 'You can change your profile between games');
        const name = action.name === undefined ? me.name : this.validName(action.name, me.id);
        const avatar = action.avatar ?? me.avatar;
        if (s.players.some((p) => p.id !== me.id && p.avatar === avatar)) {
          throw new PartyError('avatar_taken', 'Someone already picked that avatar');
        }
        if (name === me.name && avatar === me.avatar) return false;
        me.name = name;
        me.avatar = avatar;
        this.syncSeats();
        return true;
      }

      case 'selectGame': {
        requireHost();
        if (s.game && this.stage() === 'playing') {
          throw new PartyError('game_in_progress', 'Finish or close the current game first');
        }
        this.closeGame();
        const mod = this.games[action.game];
        const seats = this.seats();
        s.game = {
          id: action.game,
          state: mod.create({ code: s.code, seats, carry: s.carry[action.game] ?? null }, this.gctx()),
          seatIds: seats.map((seat) => seat.id),
        };
        return true;
      }

      case 'backToLobby': {
        requireHost();
        if (!s.game) return false;
        this.closeGame();
        return true;
      }

      case 'kick': {
        requireHost();
        if (!s.players.some((p) => p.id === action.playerId)) throw new PartyError('not_found', 'No such player');
        if (this.isPlaying(action.playerId)) {
          throw new PartyError('game_in_progress', 'Players can only be removed between games');
        }
        s.players = s.players.filter((p) => p.id !== action.playerId);
        for (const c of this.platform.connections()) {
          const m = c.getMeta();
          if (m?.playerId === action.playerId) {
            c.setMeta({ ...m, playerId: null });
            this.send(c, { type: 'kicked' });
          }
        }
        this.syncSeats();
        return true;
      }
    }
  }

  private validName(raw: string, selfId: string | null): string {
    const name = cleanName(raw);
    if (!name) throw new PartyError('name_invalid', 'Please enter a name');
    if (nameLength(name) > LIMITS.maxNameLength) {
      throw new PartyError('name_invalid', `Names can be at most ${LIMITS.maxNameLength} characters`);
    }
    const key = nameKey(name);
    if (this.state!.players.some((p) => p.id !== selfId && nameKey(p.name) === key)) {
      throw new PartyError('name_taken', `"${name}" is already taken — try another name`);
    }
    return name;
  }

  // -------------------------------------------------------------------------
  // The active game
  // -------------------------------------------------------------------------

  private gctx(): GameContext {
    return { now: this.platform.now(), random: this.platform.random };
  }

  private module(): GameModule {
    return this.games[this.state!.game!.id];
  }

  private stage(): GameStage {
    return this.module().stage(this.state!.game!.state);
  }

  /** Is this player seated in a game that is currently in play? */
  private isPlaying(playerId: string): boolean {
    const g = this.state!.game;
    return !!g && g.seatIds.includes(playerId) && this.stage() === 'playing';
  }

  private seats(): Seat[] {
    return this.state!.players.map((p) => ({ id: p.id, name: p.name, avatar: p.avatar, connected: p.connected }));
  }

  /** Bring the game's players in line with the party, when the game can take it. */
  private syncSeats(force = false) {
    const g = this.state!.game;
    if (!g || (!force && this.stage() !== 'setup')) return;
    const seats = this.seats();
    this.module().syncSeats(g.state, seats, this.gctx());
    g.seatIds = seats.map((seat) => seat.id);
  }

  private gameAction(meta: ConnMeta, game: GameId, payload: unknown) {
    const g = this.state!.game;
    if (!g) throw new PartyError('no_game', 'No game is open');
    if (g.id !== game) throw new PartyError('stale', 'That game is no longer open');
    const mod = this.module();
    const before = mod.stage(g.state);
    const draft = structuredClone(g.state);
    mod.apply(draft, { role: meta.role as Role, playerId: meta.playerId }, payload, this.gctx());
    g.state = draft;
    this.afterGameChange(before);
  }

  /** React to the game moving between stages. */
  private afterGameChange(before: GameStage) {
    const s = this.state!;
    const g = s.game!;
    const mod = this.module();
    const after = mod.stage(g.state);
    if (after === before) return;
    if (after === 'over') {
      const people = new Map(s.players.map((p) => [p.id, p]));
      const standings = mod
        .result(g.state)
        .flatMap((r) => {
          const p = people.get(r.playerId);
          return p ? [{ playerId: p.id, name: p.name, avatar: p.avatar, rank: r.rank, score: r.score }] : [];
        })
        .sort((a, b) => a.rank - b.rank);
      s.history = [...s.history, { game: g.id, finishedAt: this.platform.now(), standings }].slice(-LIMITS.maxHistory);
    }
    // A new game is beginning (back in setup, or restarted straight from the
    // results): seat everyone who arrived or changed while the last one ran.
    if (after === 'setup' || before === 'over') this.syncSeats(true);
  }

  private closeGame() {
    const s = this.state!;
    if (!s.game) return;
    s.carry[s.game.id] = this.module().carry(s.game.state);
    s.game = null;
  }

  // -------------------------------------------------------------------------
  // Presence and time
  // -------------------------------------------------------------------------

  /** Metadata of the sockets that count as present. */
  private liveMetas(): ConnMeta[] {
    const out: ConnMeta[] = [];
    for (const c of this.platform.connections()) {
      const m = c.getMeta();
      if (m && m.connId !== this.closingConnId) out.push(m);
    }
    return out;
  }

  /** Re-derive presence from open sockets and apply any overdue game timer. */
  private catchUp(): boolean {
    let changed = this.reconcilePresence();
    const g = this.state!.game;
    if (g) {
      const mod = this.module();
      const before = mod.stage(g.state);
      if (mod.tick(g.state, this.gctx())) {
        this.afterGameChange(before);
        changed = true;
      }
    }
    return changed;
  }

  /** This is what keeps presence correct after hibernation or a restart. */
  private reconcilePresence(): boolean {
    const s = this.state!;
    const online = new Set<string>();
    for (const m of this.liveMetas()) if (m.role === 'player' && m.playerId) online.add(m.playerId);
    let changed = false;
    for (const p of s.players) {
      const connected = online.has(p.id);
      if (p.connected === connected) continue;
      p.connected = connected;
      changed = true;
      const g = s.game;
      if (g?.seatIds.includes(p.id)) {
        const mod = this.module();
        const before = mod.stage(g.state);
        mod.setConnected(g.state, p.id, connected, this.gctx());
        this.afterGameChange(before);
      }
    }
    return changed;
  }

  private async scheduleAlarm() {
    const s = this.state;
    if (!s) return;
    const now = this.platform.now();
    const wake = s.game ? this.module().nextWake(s.game.state, now) : null;
    const expiry = Math.max(s.lastActivity, now) + LIMITS.roomTtlMs;
    await this.platform.setAlarm(wake === null ? expiry : Math.min(wake, expiry));
  }

  private async commit() {
    const s = this.state;
    if (!s) return;
    s.lastActivity = this.platform.now();
    await this.platform.save(s);
    await this.scheduleAlarm();
    this.broadcast();
  }

  // -------------------------------------------------------------------------
  // Views
  // -------------------------------------------------------------------------

  private catalog(): GameCatalogEntry[] {
    const s = this.state!;
    const connected = s.players.filter((p) => p.connected).length;
    return Object.values(this.games).map((mod) => {
      let reason: string | null = null;
      if (connected < mod.minPlayers) {
        const need = mod.minPlayers - connected;
        reason = `Needs ${need} more player${need === 1 ? '' : 's'}`;
      } else if (s.players.length > mod.maxPlayers) {
        reason = `At most ${mod.maxPlayers} players`;
      }
      return {
        id: mod.id,
        name: mod.name,
        tagline: mod.tagline,
        minPlayers: mod.minPlayers,
        maxPlayers: mod.maxPlayers,
        playable: reason === null,
        reason,
      };
    });
  }

  private serializeState(meta: ConnMeta): string {
    const s = this.state!;
    const role = meta.role as Role;
    const live = this.liveMetas();
    const hostConnected = live.some((m) => m.role === 'host');
    const tvConnections = live.filter((m) => m.role === 'tv').length;
    const now = this.platform.now();
    const g = s.game;
    const seated = (id: string) => !g || g.seatIds.includes(id);
    const me = role === 'player' ? s.players.find((p) => p.id === meta.playerId) : undefined;

    const party: PartyView = {
      code: s.code,
      role,
      players: [...s.players]
        .sort((a, b) => a.joinedAt - b.joinedAt)
        .map((p) => ({ id: p.id, name: p.name, avatar: p.avatar, connected: p.connected, seated: seated(p.id) })),
      hostConnected,
      tvConnections,
      game: g ? { id: g.id, stage: this.stage() } : null,
      catalog: this.catalog(),
      history: s.history,
      me: me ? { id: me.id, name: me.name, avatar: me.avatar, seated: seated(me.id) } : null,
    };
    const game = g
      ? {
          id: g.id,
          view: this.module().view(g.state, { role, playerId: me?.id ?? null }, { now, hostConnected, tvConnections }),
        }
      : null;
    return JSON.stringify({ type: 'state', serverNow: now, party, game } satisfies ServerMessage);
  }

  private broadcast() {
    if (!this.state) return;
    const cache = new Map<string, string>();
    for (const conn of this.platform.connections()) {
      const meta = conn.getMeta();
      if (!meta || meta.role === 'pending' || meta.connId === this.closingConnId) continue;
      const key = meta.role === 'player' ? `player:${meta.playerId}` : meta.role;
      let payload = cache.get(key);
      if (!payload) {
        payload = this.serializeState(meta);
        cache.set(key, payload);
      }
      try {
        conn.send(payload);
      } catch {
        /* socket already closing: presence is reconciled on close */
      }
    }
  }

  private sendState(conn: Connection) {
    const meta = conn.getMeta();
    if (!meta || meta.role === 'pending' || !this.state) return;
    try {
      conn.send(this.serializeState(meta));
    } catch {
      /* ignore */
    }
  }

  private send(conn: Connection, msg: ServerMessage) {
    try {
      conn.send(JSON.stringify(msg));
    } catch {
      /* ignore */
    }
  }

  private partyError(conn: Connection, code: PartyErrorCode, message: string, ref?: string) {
    this.send(conn, { type: 'error', scope: 'party', code, message, ref });
  }
}
