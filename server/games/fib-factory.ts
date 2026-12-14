/**
 * Fib Factory as a party game module.
 *
 * Wraps the engine in games/fib-factory unchanged. The engine keeps its own
 * player list; this adapter fills it from the party's seats instead of from
 * the engine's join flow, so player ids are the party's ids.
 */
import { z } from 'zod';
import { makeBank } from '../../games/fib-factory/server/bank';
import { GameError as FibError } from '../../games/fib-factory/server/engine/errors';
import * as engine from '../../games/fib-factory/server/engine/game';
import { computeStandings } from '../../games/fib-factory/server/engine/standings';
import type { EngineContext, GameState, QuestionBank } from '../../games/fib-factory/server/engine/types';
import { buildView } from '../../games/fib-factory/server/engine/views';
import { MAX_PLAYERS, MIN_PLAYERS, type GameSettings } from '../../games/fib-factory/shared/protocol';
import { AVATAR_COLORS, AVATAR_EMOJI } from '../../shared/identity';
import { GameError, type GameContext, type GameModule } from '../party/module';
import { randomId } from '../party/random';

const PHASES = ['lobby', 'question', 'submission', 'voting', 'reveal', 'scoreboard', 'gameOver'] as const;

// Joining and removing players belong to the party, so the engine's `join`
// message and `removePlayer` host action are deliberately absent here.
const hostActionSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('updateSettings'),
    settings: z.object({ questionCount: z.number(), submitSeconds: z.number(), voteSeconds: z.number() }).partial(),
  }),
  z.object({ kind: z.literal('start') }),
  z.object({
    kind: z.literal('advance'),
    expect: z.object({ phase: z.enum(PHASES), round: z.number().int(), step: z.number().int().optional() }).optional(),
  }),
  z.object({ kind: z.literal('pause') }),
  z.object({ kind: z.literal('resume') }),
  z.object({ kind: z.literal('rematch') }),
  z.object({ kind: z.literal('restart') }),
]);

export const fibPayloadSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('submitFib'), text: z.string().max(400) }),
  z.object({ type: z.literal('vote'), choiceId: z.string().max(64) }),
  z.object({ type: z.literal('host'), action: hostActionSchema }),
]);
export type FibPayload = z.infer<typeof fibPayloadSchema>;

interface Carry {
  settings: GameSettings;
  usedQuestionIds: string[];
}

export function makeFibFactory(bank: QuestionBank = makeBank()): GameModule<GameState> {
  const ectx = (ctx: GameContext): EngineContext => ({
    now: ctx.now,
    rng: ctx.random,
    bank,
    makeId: () => randomId(ctx.random, 8),
  });

  return {
    id: 'fib-factory',
    name: 'Fib Factory',
    tagline: 'Write fake answers and spot the real one',
    minPlayers: MIN_PLAYERS,
    maxPlayers: MAX_PLAYERS,

    create({ code, seats, carry }, ctx) {
      const s = engine.createGame(code, '', ctx.now);
      const kept = carry as Carry | null;
      if (kept) {
        s.settings = { ...kept.settings };
        s.usedQuestionIds = [...kept.usedQuestionIds];
      }
      this.syncSeats(s, seats, ctx);
      return s;
    },

    syncSeats(s, seats) {
      const previous = new Map(s.players.map((p) => [p.id, p]));
      s.players = seats.map((seat, i) => ({
        id: seat.id,
        token: '', // reconnect tokens are held by the party, never by the game
        name: seat.name,
        color: AVATAR_COLORS[seat.avatar] ?? AVATAR_COLORS[0],
        avatar: AVATAR_EMOJI[seat.avatar] ?? AVATAR_EMOJI[0],
        score: previous.get(seat.id)?.score ?? 0,
        status: 'contestant',
        connected: seat.connected,
        joinedAt: i, // views order players by this; seats arrive in party join order
      }));
    },

    setConnected(s, playerId, connected, ctx) {
      engine.setConnected(s, playerId, connected, ectx(ctx));
    },

    stage(s) {
      return s.phase === 'lobby' ? 'setup' : s.phase === 'gameOver' ? 'over' : 'playing';
    },

    apply(s, viewer, payload, ctx) {
      const parsed = fibPayloadSchema.safeParse(payload);
      if (!parsed.success) throw new GameError('BAD_MESSAGE', 'Unreadable message.');
      const msg = parsed.data;
      const c = ectx(ctx);
      try {
        if (msg.type === 'host') {
          if (viewer.role !== 'host') throw new GameError('NOT_AUTHORIZED', 'Only the host can do that.');
          const action = msg.action;
          switch (action.kind) {
            case 'updateSettings':
              return engine.updateSettings(s, action.settings as Partial<GameSettings>);
            case 'start':
              return engine.startGame(s, c);
            case 'advance':
              return engine.advance(s, c, action.expect);
            case 'pause':
              return engine.pause(s, c);
            case 'resume':
              return engine.resume(s, c);
            case 'rematch':
              return engine.rematch(s);
            case 'restart':
              return engine.restart(s);
          }
        }
        if (viewer.role !== 'player' || !viewer.playerId) throw new GameError('NOT_JOINED', 'Join the game first.');
        if (msg.type === 'submitFib') engine.submitFib(s, viewer.playerId, msg.text, c);
        else engine.castVote(s, viewer.playerId, msg.choiceId, c);
      } catch (err) {
        if (err instanceof FibError) throw new GameError(err.code, err.message);
        throw err;
      }
    },

    tick(s, ctx) {
      return engine.tick(s, ectx(ctx));
    },

    nextWake(s) {
      return engine.nextDeadline(s);
    },

    view(s, viewer, ctx) {
      return buildView(
        s,
        { role: viewer.role === 'tv' ? 'display' : viewer.role, playerId: viewer.playerId },
        ctx.now,
        bank,
        ctx.hostConnected,
      );
    },

    result(s) {
      return computeStandings(s.players, null).map((row) => ({ playerId: row.playerId, rank: row.rank, score: row.score }));
    },

    carry(s): Carry {
      return { settings: { ...s.settings }, usedQuestionIds: [...s.usedQuestionIds] };
    },
  };
}
