/** Fib Factory's own screens, mounted inside the party shell. */
import '@fontsource/bungee/400.css';
import '@fontsource/nunito/600.css';
import '@fontsource/nunito/800.css';
import '@fontsource/nunito/900.css';
import { useEffect } from 'react';
import { Toasts } from '../../../../games/fib-factory/client/src/components/Toasts';
import '../../../../games/fib-factory/client/src/lib/prefs';
import { hostTokenKey, storage } from '../../../../games/fib-factory/client/src/lib/storage';
import '../../../../games/fib-factory/client/src/styles.css';
import { HostView } from '../../../../games/fib-factory/client/src/views/host/HostView';
import { PlayerView } from '../../../../games/fib-factory/client/src/views/player/PlayerView';
import { TvView } from '../../../../games/fib-factory/client/src/views/tv/TvView';
import type { GameClient } from '../types';

function Host({ code }: { code: string }) {
  // The host screen checks for its own saved token before it will render;
  // the party has already authenticated this browser as the host.
  storage.set(hostTokenKey(code), 'party');
  return (
    <>
      <HostView code={code} />
      <Toasts />
    </>
  );
}

function Tv({ code }: { code: string }) {
  // Fib Factory sizes its TV layout from the root font size.
  useEffect(() => {
    document.documentElement.classList.add('tv-mode');
    return () => document.documentElement.classList.remove('tv-mode');
  }, []);
  return (
    <>
      <TvView code={code} />
      <Toasts />
    </>
  );
}

function Player({ code }: { code: string }) {
  return (
    <>
      <PlayerView code={code} />
      <Toasts />
    </>
  );
}

const client: GameClient = { scope: 'ct-fib', Host, Tv, Player };
export default client;
