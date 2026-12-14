/**
 * The Betting Game as a party game module.
 *
 * Wraps the engine in games/betting-game unchanged. The engine keeps its own
 * player list; this adapter fills it from the party's seats instead of from
 * the engine's `join` action, so player ids are the party's ids.
 */
import { CHIPS, LIMITS } from '../../games/betting-game/shared/constants';
import { applyAction, createGame, nextWakeTime, setPresence, tick, type Actor, type EngineContext } from '../../games/betting-game/shared/engine/engine';
import { projectView } from '../../games/betting-game/shared/engine/projection';
import { rankByChips } from '../../games/betting-game/shared/engine/scoring';
import type { GameState, Question } from '../../games/betting-game/shared/engine/state';
import { actionSchema } from '../../games/betting-game/shared/protocol';
import { QUESTIONS } from '../../games/betting-game/shared/questions';
import type { GameConfig } from '../../games/betting-game/shared/views';
import { GameError, type GameContext, type GameModule } from '../party/module';

/** Engine actions that manage people. The party owns those, so they are refused here. */
const PARTY_OWNED = new Set(['join', 'updateProfile', 'kick']);

interface Carry {
  config: GameConfig;
  previousGameQuestionIds: string[];
}

export function makeBettingGame(questions: readonly Question[] = QUESTIONS): GameModule<GameState> {
  const ectx = (ctx: GameContext): EngineContext => ({ now: ctx.now, random: ctx.random, questions });
  const seated = (s: GameState, playerId: string | null) => !!playerId && s.players.some((p) => p.id === playerId);

  return {
    id: 'betting-game',
    name: 'The Betting Game',
    tagline: 'Wager your chips on trivia answers',
    minPlayers: LIMITS.minPlayers,
    maxPlayers: LIMITS.maxPlayers,

    create({ code, seats, carry }, ctx) {
      const s = createGame(code, '', ctx.now);
      const kept = carry as Carry | null;
      if (kept) {
        s.config = { ...kept.config, categories: [...kept.config.categories] };
        s.previousGameQuestionIds = [...kept.previousGameQuestionIds];
      }
      this.syncSeats(s, seats, ctx);
      return s;
    },

    syncSeats(s, seats, ctx) {
      const previous = new Map(s.players.map((p) => [p.id, p]));
      s.players = seats.map((seat, i) => ({
        id: seat.id,
        token: '', // reconnect tokens are held by the party, never by the game
        name: seat.name,
        avatar: seat.avatar,
        joinOrder: i,
        chips: previous.get(seat.id)?.chips ?? CHIPS.starting,
        connected: seat.connected,
        lastSeenAt: previous.get(seat.id)?.lastSeenAt ?? ctx.now,
      }));
      s.nextJoinOrder = seats.length;
      s.version += 1;
    },

    setConnected(s, playerId, connected, ctx) {
      setPresence(s, playerId, connected, ctx.now);
    },

    stage(s) {
      return s.phase === 'lobby' ? 'setup' : s.phase === 'gameOver' ? 'over' : 'playing';
    },

    apply(s, viewer, payload, ctx) {
      const parsed = actionSchema.safeParse(payload);
      if (!parsed.success) throw new GameError('bad_message', 'Invalid message');
      const action = parsed.data;
      if (PARTY_OWNED.has(action.type)) throw new GameError('unauthorized', 'That is handled by the party, not the game');
      const actor: Actor =
        viewer.role === 'player'
          ? seated(s, viewer.playerId)
            ? { kind: 'player', playerId: viewer.playerId! }
            : { kind: 'guest' }
          : { kind: viewer.role };
      const result = applyAction(s, actor, action, ectx(ctx));
      if (!result.ok) throw new GameError(result.code, result.message);
    },

    tick(s, ctx) {
      return tick(s, ectx(ctx));
    },

    nextWake(s, now) {
      return nextWakeTime(s, now);
    },

    view(s, viewer, ctx) {
      const isSeated = seated(s, viewer.playerId);
      return projectView(
        s,
        { role: viewer.role === 'player' && !isSeated ? 'guest' : viewer.role, playerId: isSeated ? viewer.playerId : null },
        { now: ctx.now, hostConnected: ctx.hostConnected, tvConnections: ctx.tvConnections, questions },
      );
    },

    result(s) {
      const ranks = rankByChips(s.players);
      return s.players.map((p) => ({ playerId: p.id, rank: ranks.get(p.id) ?? 1, score: p.chips }));
    },

    carry(s): Carry {
      return {
        config: { ...s.config, categories: [...s.config.categories] },
        previousGameQuestionIds: [...new Set([...s.previousGameQuestionIds, ...s.usedQuestionIds])],
      };
    },
  };
}
