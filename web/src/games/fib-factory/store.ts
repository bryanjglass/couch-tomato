/**
 * Stand-in for games/fib-factory/client/src/store.ts while Fib Factory runs
 * inside a party (the build swaps it in; see web/build/plugins.ts).
 *
 * Same exports, but there is no connection of its own: the game view comes
 * from the party's socket and actions go out through the party envelope.
 * Messages about people (remove a player) are redirected to the party.
 */
import { create } from 'zustand';
import type { ClientMessage, GameView, Role, ServerMessage } from '../../../../games/fib-factory/shared/protocol';
import type { ConnectionStatus } from '../../../../games/fib-factory/client/src/net/connection';
import type { Outcome } from '../../net/socket';
import { useParty } from '../../store';

const GAME = 'fib-factory';

export interface Toast {
  id: number;
  text: string;
  tone: 'error' | 'info' | 'success';
}

type Outgoing = Exclude<ClientMessage, { type: 'ping' | 'hello' }>;
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type Message = DistributiveOmit<Outgoing, 'requestId'>;

interface GameStore {
  code: string | null;
  role: Role | null;
  status: ConnectionStatus;
  view: GameView | null;
  clockOffset: number;
  playerId: string | null;
  welcomed: boolean;
  toasts: Toast[];
  connect: (code: string, role: Role) => void;
  disconnect: () => void;
  request: (msg: Message, opts?: { quiet?: boolean }) => Promise<ServerMessage | null>;
  toast: (text: string, tone?: Toast['tone']) => void;
  dismissToast: (id: number) => void;
}

const ACK: ServerMessage = { type: 'ack', requestId: '' };
let toastSeq = 0;

function dispatch(msg: Message): Promise<Outcome> {
  const party = useParty.getState();
  if (msg.type === 'host' && msg.action.kind === 'removePlayer') {
    return party.partyAction({ type: 'kick', playerId: msg.action.playerId }, { quiet: true });
  }
  if (msg.type === 'join') {
    return Promise.resolve({ ok: false, code: 'NOT_JOINED', message: 'Join the party first.' });
  }
  return party.gameAction(GAME, msg);
}

export const useGame = create<GameStore>((set, get) => ({
  code: null,
  role: null,
  status: 'connecting',
  view: null,
  clockOffset: 0,
  playerId: null,
  welcomed: false,
  toasts: [],

  // The party owns the connection.
  connect: () => {},
  disconnect: () => {},

  request: async (msg, opts) => {
    const outcome = await dispatch(msg);
    if (outcome.ok) return ACK;
    if (!opts?.quiet) get().toast(outcome.message, 'error');
    return null;
  },

  toast: (text, tone = 'info') => {
    const id = ++toastSeq;
    set((s) => ({ toasts: [...s.toasts.slice(-2), { id, text, tone }] }));
    setTimeout(() => get().dismissToast(id), 4000);
  },
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
}));

export async function requestWithError(msg: Message): Promise<{ ok: true; reply: ServerMessage } | { ok: false; message: string }> {
  const outcome = await dispatch(msg);
  return outcome.ok ? { ok: true, reply: ACK } : { ok: false, message: outcome.message };
}

function mirror(p: ReturnType<typeof useParty.getState>) {
  const next = {
    code: p.code,
    role: p.role === 'tv' ? ('display' as const) : p.role,
    status: p.status,
    view: p.game?.id === GAME ? (p.game.view as GameView) : null,
    clockOffset: p.clockOffset,
    playerId: p.playerId,
    welcomed: p.party !== null,
  };
  const current = useGame.getState();
  if ((Object.keys(next) as (keyof typeof next)[]).some((k) => current[k] !== next[k])) useGame.setState(next);
}
mirror(useParty.getState());
useParty.subscribe(mirror);
