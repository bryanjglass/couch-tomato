import type { GameId } from '../../shared/protocol';
import type { GameModule } from '../party/module';
import { makeBettingGame } from './betting-game';
import { makeFibFactory } from './fib-factory';

// `any`: each module's state type is private to it.
export type GameRegistry = Record<GameId, GameModule<any>>;

/** Every game a party room can run, in the order the picker shows them. */
export const GAMES: GameRegistry = {
  'fib-factory': makeFibFactory(),
  'betting-game': makeBettingGame(),
};
