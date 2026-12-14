import { lazy, Suspense, type ComponentType, type LazyExoticComponent } from 'react';
import type { GameId, Role } from '../../../shared/protocol';
import { Splash } from '../components/ui';
import type { GameClient } from './types';

/** Each game's screens and styles load only when that game is first opened. */
const loaders: Record<GameId, () => Promise<{ default: GameClient }>> = {
  'fib-factory': () => import('./fib-factory'),
  'betting-game': () => import('./betting-game'),
};

type Stage = LazyExoticComponent<ComponentType<{ code: string }>>;
const cache = new Map<string, Stage>();

function stageFor(game: GameId, role: Role): Stage {
  const key = `${game}:${role}`;
  let stage = cache.get(key);
  if (!stage) {
    stage = lazy(async () => {
      const client = (await loaders[game]()).default;
      const Screen = role === 'host' ? client.Host : role === 'tv' ? client.Tv : client.Player;
      return {
        default: ({ code }: { code: string }) => (
          // The two wrappers stand in for <html> and <body> in the game's stylesheet.
          <div className={`ct-scope ${client.scope}`} data-game={game}>
            <div className={`ct-scope-body ${client.scope}-body`}>
              <Screen code={code} />
            </div>
          </div>
        ),
      };
    });
    cache.set(key, stage);
  }
  return stage;
}

export function GameStage({ game, role, code }: { game: GameId; role: Role; code: string }) {
  const Stage = stageFor(game, role);
  return (
    <Suspense fallback={<Splash label="Setting up the game…" />}>
      <Stage key={game} code={code} />
    </Suspense>
  );
}
