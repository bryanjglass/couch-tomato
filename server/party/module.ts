/**
 * The contract every game implements to run inside a party room.
 *
 * The party room owns the people (roster, tokens, sockets, presence) and the
 * room itself. A game module owns only its own rules and state. The room
 * never looks inside a game's state or views; it just stores the state,
 * routes payloads to `apply`, wakes the game for timers and forwards
 * whatever `view` returns.
 *
 * Modules must be pure with respect to I/O: time and randomness arrive via
 * `GameContext`, and state must survive a JSON round trip (it is persisted
 * after every change and reloaded after hibernation).
 */
import type { GameId, GameStage, Role } from '../../shared/protocol';

/** A party member taking part in a game. Ids are stable for the whole party. */
export interface Seat {
  id: string;
  name: string;
  /** Avatar slot, 0–15 (see shared/identity.ts). */
  avatar: number;
  connected: boolean;
}

export interface GameContext {
  now: number;
  /** Uniform random number in [0, 1). */
  random: () => number;
}

export interface GameViewer {
  role: Role;
  /** Set for players who have joined the party (seated in this game or not). */
  playerId: string | null;
}

export interface GameViewContext {
  now: number;
  hostConnected: boolean;
  tvConnections: number;
}

export interface GameStanding {
  playerId: string;
  rank: number;
  score: number;
}

/** A rule violation the sender should be told about. Thrown from `apply`. */
export class GameError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'GameError';
  }
}

export interface GameModule<S = unknown> {
  readonly id: GameId;
  readonly name: string;
  readonly tagline: string;
  readonly minPlayers: number;
  readonly maxPlayers: number;

  /**
   * A fresh game in its `setup` stage with the given seats. `carry` is what
   * `carry()` returned the last time this game was closed in this room.
   */
  create(init: { code: string; seats: Seat[]; carry: unknown }, ctx: GameContext): S;

  /**
   * Make the game's players match `seats` (people joined, left or changed
   * their profile). Only called while the game is in `setup`.
   */
  syncSeats(state: S, seats: Seat[], ctx: GameContext): void;

  /** A seated player's connection came or went. */
  setConnected(state: S, playerId: string, connected: boolean, ctx: GameContext): void;

  stage(state: S): GameStage;

  /**
   * Handle a payload from a client. May mutate `state` freely and throw
   * `GameError` at any point: the room passes in a copy and discards it on
   * failure. Payloads are untrusted and must be validated here.
   */
  apply(state: S, viewer: GameViewer, payload: unknown, ctx: GameContext): void;

  /** Apply the passage of time. Returns true if the state changed. Must not throw. */
  tick(state: S, ctx: GameContext): boolean;

  /** When `tick` next needs to run, or null if nothing is pending. */
  nextWake(state: S, now: number): number | null;

  /** What this viewer may see. The security boundary for the game's secrets. */
  view(state: S, viewer: GameViewer, ctx: GameViewContext): unknown;

  /** Final standings. Only called in the `over` stage. */
  result(state: S): GameStanding[];

  /** Anything worth remembering for the next time this game is opened (settings, used questions). */
  carry(state: S): unknown;
}
