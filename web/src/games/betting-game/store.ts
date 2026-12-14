/**
 * Stand-in for games/betting-game/web/src/store/gameStore.ts while The
 * Betting Game runs inside a party (the build swaps it in; see
 * web/build/plugins.ts).
 *
 * Same exports, but there is no connection of its own: the game view comes
 * from the party's socket and actions go out through the party envelope.
 * Actions about people (kick, change avatar) are redirected to the party.
 */
import { create } from 'zustand';
import type { Action } from '../../../../games/betting-game/shared/protocol';
import type { ClientView, Role } from '../../../../games/betting-game/shared/views';
import type { ActionOutcome, SocketStatus } from '../../../../games/betting-game/web/src/lib/socket';
import type { Outcome } from '../../net/socket';
import { useParty } from '../../store';

const GAME = 'betting-game';

export interface Toast {
  id: number;
  kind: 'error' | 'info' | 'success';
  text: string;
}

interface GameStore {
  code: string | null;
  role: Exclude<Role, 'guest'> | null;
  status: SocketStatus;
  view: ClientView | null;
  clockOffset: number;
  playerId: string | null;
  seatInvalid: boolean;
  toasts: Toast[];
  connect: (code: string, role: Exclude<Role, 'guest'>) => void;
  disconnect: () => void;
  send: (action: Action, opts?: { quiet?: boolean }) => Promise<ActionOutcome>;
  toast: (kind: Toast['kind'], text: string) => void;
  dismissToast: (id: number) => void;
  forgetSeat: () => void;
}

let toastSeq = 0;

function dispatch(action: Action): Promise<Outcome> {
  const party = useParty.getState();
  switch (action.type) {
    case 'kick':
      return party.partyAction({ type: 'kick', playerId: action.playerId }, { quiet: true });
    case 'updateProfile':
      return party.partyAction({ type: 'updateProfile', name: action.name, avatar: action.avatar }, { quiet: true });
    case 'join':
      return party.partyAction({ type: 'join', name: action.name, avatar: action.avatar }, { quiet: true });
    default:
      return party.gameAction(GAME, action);
  }
}

export const useGame = create<GameStore>((set, get) => ({
  code: null,
  role: null,
  status: 'connecting',
  view: null,
  clockOffset: 0,
  playerId: null,
  seatInvalid: false,
  toasts: [],

  // The party owns the connection and the seat.
  connect: () => {},
  disconnect: () => {},
  forgetSeat: () => {},

  send: async (action, opts) => {
    const outcome = await dispatch(action);
    if (outcome.ok) return { ok: true };
    if (!opts?.quiet && outcome.code !== 'stale') get().toast('error', outcome.message);
    return outcome;
  },

  toast: (kind, text) => {
    const id = ++toastSeq;
    set((s) => ({ toasts: [...s.toasts.slice(-2), { id, kind, text }] }));
    window.setTimeout(() => get().dismissToast(id), 3500);
  },
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
}));

/** Current server time estimate. */
export function serverNow(offset: number) {
  return Date.now() + offset;
}

function mirror(p: ReturnType<typeof useParty.getState>) {
  const view = p.game?.id === GAME ? (p.game.view as ClientView) : null;
  const next = {
    code: p.code,
    role: p.role,
    // The game has no "unauthorized" screen of its own; the shell handles that before mounting it.
    status: (p.status === 'unauthorized' ? 'notFound' : p.status) as SocketStatus,
    view,
    // This game stamps its own server time on each view.
    clockOffset: view ? p.clockOffset : 0,
    playerId: p.playerId,
  };
  const current = useGame.getState();
  if ((Object.keys(next) as (keyof typeof next)[]).some((k) => current[k] !== next[k])) useGame.setState(next);
}
mirror(useParty.getState());
useParty.subscribe(mirror);
