import { useEffect, useState } from 'react';
import { normalizeRoomCode } from '../../../shared/protocol';

/** Hash-based routing, so the app works from any static host path. */
export type Route =
  | { name: 'home'; code?: string }
  | { name: 'host'; code: string }
  | { name: 'tv'; code: string }
  | { name: 'play'; code: string };

export function parseHash(hash: string): Route {
  const parts = hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  const code = normalizeRoomCode(parts[1] ?? '');
  if (code && (parts[0] === 'host' || parts[0] === 'tv' || parts[0] === 'play')) return { name: parts[0], code };
  return { name: 'home' };
}

export function navigate(path: string) {
  window.location.hash = path;
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseHash(window.location.hash));
  useEffect(() => {
    const on = () => setRoute(parseHash(window.location.hash));
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}
