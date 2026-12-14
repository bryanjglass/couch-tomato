/**
 * Couch Tomato wire protocol.
 *
 * One WebSocket per browser, held for the whole party. Messages come in two
 * layers:
 *
 *  - `party` messages are handled by the party room itself: joining, profile
 *    changes, picking a game, returning to the lobby, removing a player.
 *  - `game` messages carry an opaque payload that is handed to whichever game
 *    is active. Each game validates its own payloads.
 *
 * Everything in this file is safe to ship to browsers: types and constants
 * only, never answers or tokens.
 */
import { z } from 'zod';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

export const GAME_IDS = ['fib-factory', 'betting-game'] as const;
export type GameId = (typeof GAME_IDS)[number];

export const LIMITS = {
  /** Everyone in the room, whether or not they are seated in the current game. */
  maxPlayers: 10,
  maxNameLength: 14,
  avatarCount: 16,
  maxMessageBytes: 4096,
  /** Finished games remembered for the session scoreboard. */
  maxHistory: 50,
  /** Rooms with no connections and no activity for this long are deleted. */
  roomTtlMs: 12 * 60 * 60 * 1000,
} as const;

/** Consonants only: no accidental words, no I/O/0/1 confusion. */
export const ROOM_CODE_ALPHABET = 'BCDFGHJKLMNPQRSTVWXZ';
export const ROOM_CODE_LENGTH = 4;
export const ROOM_CODE_PATTERN = /^[BCDFGHJKLMNPQRSTVWXZ]{4}$/;

export function normalizeRoomCode(input: string): string {
  return input.trim().toUpperCase().replace(/[^A-Z]/g, '');
}

/** Plain-text keepalive, answered by the runtime without waking the room. */
export const PING = 'ping';
export const PONG = 'pong';

export const CLOSE_CODES = { roomNotFound: 4404 } as const;

// ---------------------------------------------------------------------------
// Client → server
// ---------------------------------------------------------------------------

export type Role = 'host' | 'tv' | 'player';

const ref = z.string().max(64).optional();
const playerName = z.string().max(64);
const avatar = z.number().int().min(0).max(LIMITS.avatarCount - 1);

export const helloSchema = z.object({
  type: z.literal('hello'),
  role: z.enum(['host', 'tv', 'player']),
  /** Host token for role=host; saved player token for role=player (omit to arrive unjoined). */
  token: z.string().max(128).optional(),
  ref,
});

export const partyActionSchema = z.discriminatedUnion('type', [
  /** Take a place in the party. Omit `avatar` to be given the first free one. */
  z.object({ type: z.literal('join'), name: playerName, avatar: avatar.optional() }),
  z.object({ type: z.literal('updateProfile'), name: playerName.optional(), avatar: avatar.optional() }),
  /** Host: open a game's setup screen with everyone in the party seated. */
  z.object({ type: z.literal('selectGame'), game: z.enum(GAME_IDS) }),
  /** Host: close the current game (abandoning it if still in play) and return to the party lobby. */
  z.object({ type: z.literal('backToLobby') }),
  z.object({ type: z.literal('kick'), playerId: z.string().min(1).max(64) }),
]);

export const clientMessageSchema = z.discriminatedUnion('type', [
  helloSchema,
  z.object({ type: z.literal('party'), action: partyActionSchema, ref }),
  /**
   * `game` names the game the sender was looking at, so a message aimed at a
   * game the host has since closed can never land on its replacement.
   */
  z.object({ type: z.literal('game'), game: z.enum(GAME_IDS), payload: z.unknown(), ref }),
]);

export type HelloMessage = z.infer<typeof helloSchema>;
export type PartyAction = z.infer<typeof partyActionSchema>;
export type ClientMessage = z.infer<typeof clientMessageSchema>;

// ---------------------------------------------------------------------------
// Server → client
// ---------------------------------------------------------------------------

/** `setup`: choosing settings, not yet started. `playing`: in progress. `over`: final results showing. */
export type GameStage = 'setup' | 'playing' | 'over';

export interface PartyPlayerView {
  id: string;
  name: string;
  avatar: number;
  connected: boolean;
  /** False for someone who arrived mid-game: they play from the next game. */
  seated: boolean;
}

export interface GameCatalogEntry {
  id: GameId;
  name: string;
  tagline: string;
  minPlayers: number;
  maxPlayers: number;
  /** Whether the party as it stands could start this game. */
  playable: boolean;
  /** Why not, in words for the host. */
  reason: string | null;
}

export interface StandingEntry {
  playerId: string;
  /** Name and avatar as they were when the game ended. */
  name: string;
  avatar: number;
  /** Competition ranking: ties share a rank (1, 2, 2, 4). */
  rank: number;
  /** In the game's own units (points, chips, …). Not comparable across games. */
  score: number;
}

export interface SessionEntry {
  game: GameId;
  finishedAt: number;
  standings: StandingEntry[];
}

export interface PartyView {
  code: string;
  role: Role;
  players: PartyPlayerView[];
  hostConnected: boolean;
  tvConnections: number;
  /** The active game, or null in the party lobby. */
  game: { id: GameId; stage: GameStage } | null;
  catalog: GameCatalogEntry[];
  /** Games finished in this room, oldest first. */
  history: SessionEntry[];
  /** The viewer's own place in the party (players only). */
  me: { id: string; name: string; avatar: number; seated: boolean } | null;
}

export type PartyErrorCode =
  | 'bad_message'
  | 'not_authenticated'
  | 'unauthorized'
  | 'invalid_token'
  | 'not_joined'
  | 'already_joined'
  | 'name_invalid'
  | 'name_taken'
  | 'avatar_taken'
  | 'room_full'
  | 'game_in_progress'
  | 'no_game'
  | 'stale'
  | 'not_found'
  | 'internal';

export type ServerMessage =
  | { type: 'welcome'; role: Role; playerId: string | null }
  | { type: 'joined'; playerId: string; token: string; ref?: string }
  | {
      type: 'state';
      serverNow: number;
      party: PartyView;
      /** The active game's own view for this viewer; its shape belongs to the game. */
      game: { id: GameId; view: unknown } | null;
    }
  | { type: 'ack'; ref: string }
  /** `scope: 'game'` errors carry the active game's own error code. */
  | { type: 'error'; scope: 'party'; code: PartyErrorCode; message: string; ref?: string }
  | { type: 'error'; scope: 'game'; game: GameId; code: string; message: string; ref?: string }
  | { type: 'kicked' }
  | { type: 'roomClosed' };

/** HTTP: POST /api/rooms */
export interface CreateRoomResponse {
  code: string;
  hostToken: string;
}

/** HTTP: GET /api/rooms/:code */
export interface RoomInfo {
  exists: boolean;
  players: number;
  joinable: boolean;
  game: GameId | null;
}
