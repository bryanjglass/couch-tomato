/** localStorage wrappers that never throw (private mode, blocked storage, …). */
function read<T>(key: string): T | null {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}
function write(key: string, value: unknown) {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* ignore */
  }
}

export interface Seat {
  token: string;
  playerId: string;
}

export const storage = {
  hostToken: (code: string) => read<string>(`ct:host:${code}`),
  setHostToken: (code: string, token: string) => write(`ct:host:${code}`, token),
  seat: (code: string) => read<Seat>(`ct:seat:${code}`),
  setSeat: (code: string, seat: Seat | null) => write(`ct:seat:${code}`, seat),
  profile: () => read<{ name: string; avatar?: number }>('ct:profile'),
  setProfile: (p: { name: string; avatar?: number }) => write('ct:profile', p),
};
