/**
 * Where is the backend?
 *
 *  VITE_SERVER_URL  Base URL of the Worker. Leave unset in development: the
 *                   Vite dev server proxies /api to `wrangler dev`.
 */
const trim = (s: string | undefined) => (s ?? '').trim().replace(/\/+$/, '');

export const SERVER_URL = trim(import.meta.env.VITE_SERVER_URL as string | undefined) || window.location.origin;
export const WS_URL = SERVER_URL.replace(/^http/i, 'ws');

function appBaseUrl(): string {
  return `${window.location.origin}${window.location.pathname}`;
}

export const joinUrl = (code: string) => `${appBaseUrl()}#/play/${code}`;
export const tvUrl = (code: string) => `${appBaseUrl()}#/tv/${code}`;

/** Short, human-typeable site address for the TV. */
export function shortSiteLabel(): string {
  return `${window.location.host}${window.location.pathname.replace(/\/(index\.html)?$/, '')}`;
}
