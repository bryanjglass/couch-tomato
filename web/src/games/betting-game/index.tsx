/** The Betting Game's own screens, mounted inside the party shell. */
import confetti from 'canvas-confetti';
import { MotionConfig } from 'framer-motion';
import { useEffect, type ComponentType } from 'react';
import { Toasts } from '../../../../games/betting-game/web/src/components/ui';
import '../../../../games/betting-game/web/src/index.css';
import { storage } from '../../../../games/betting-game/web/src/lib/storage';
import { HostApp } from '../../../../games/betting-game/web/src/screens/host/HostApp';
import { PlayerApp } from '../../../../games/betting-game/web/src/screens/player/PlayerApp';
import { TvApp } from '../../../../games/betting-game/web/src/screens/tv/TvApp';
import type { GameClient } from '../types';

function wrap(Screen: ComponentType<{ code: string }>, before?: (code: string) => void) {
  return function Wrapped({ code }: { code: string }) {
    before?.(code);
    // Confetti is drawn on a page-level canvas; clear it when the game closes.
    useEffect(() => () => { confetti.reset(); }, []);
    return (
      // Honour the OS "reduce motion" preference for every animation.
      <MotionConfig reducedMotion="user">
        <Screen code={code} />
        <Toasts />
      </MotionConfig>
    );
  };
}

const client: GameClient = {
  scope: 'ct-betting',
  // The host screen checks for its own saved token before it will render;
  // the party has already authenticated this browser as the host.
  Host: wrap(HostApp, (code) => storage.setHostToken(code, 'party')),
  Tv: wrap(TvApp),
  Player: wrap(PlayerApp),
};
export default client;
