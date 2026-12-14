/**
 * Party state for this browser. Holds only what the server sent: the server
 * is authoritative, so there is no game logic here.
 */
import { create } from 'zustand';
import type { GameId, PartyAction, PartyView, Role } from '../../shared/protocol';
import { roomInfo } from './lib/api';
import { storage } from './lib/storage';
import { PartySocket, type Outcome, type SocketStatus } from './net/socket';

export interface Toast {
  id: number;
  kind: 'error' | 'info' | 'success';
  text: string;
}

interface PartyStore {
  code: string | null;
  role: Role | null;
  status: SocketStatus;
  party: PartyView | null;
  /** The active game and this viewer's view of it. The view's shape belongs to the game. */
  game: { id: GameId; view: unknown } | null;
  /** serverNow - Date.now() when the latest state arrived, for synchronised countdowns. */
  clockOffset: number;
  playerId: string | null;
  toasts: Toast[];
  connect: (code: string, role: Role) => void;
  disconnect: () => void;
  /** Resolves to the outcome; failures are also shown as a toast unless `quiet`. */
  partyAction: (action: PartyAction, opts?: { quiet?: boolean }) => Promise<Outcome>;
  gameAction: (game: GameId, payload: unknown) => Promise<Outcome>;
  toast: (kind: Toast['kind'], text: string) => void;
  dismissToast: (id: number) => void;
}

let socket: PartySocket | null = null;
let generation = 0;
let toastSeq = 0;
const OFFLINE: Outcome = { ok: false, code: 'offline', message: 'Not connected' };

export const useParty = create<PartyStore>((set, get) => ({
  code: null,
  role: null,
  status: 'connecting',
  party: null,
  game: null,
  clockOffset: 0,
  playerId: null,
  toasts: [],

  connect: (code, role) => {
    socket?.stop();
    socket = null;
    const mine = ++generation;
    set({ code, role, status: 'connecting', party: null, game: null, playerId: null });

    const open = () => {
      const s = new PartySocket({
        code,
        role,
        getToken: () => (role === 'host' ? (storage.hostToken(code) ?? undefined) : role === 'player' ? storage.seat(code)?.token : undefined),
        onStatus: (status) => set({ status }),
        onMessage: (msg) => {
          switch (msg.type) {
            case 'state':
              set({ party: msg.party, game: msg.game, clockOffset: msg.serverNow - Date.now() });
              break;
            case 'welcome':
              set({ playerId: msg.playerId });
              break;
            case 'joined':
              storage.setSeat(code, { token: msg.token, playerId: msg.playerId });
              set({ playerId: msg.playerId });
              break;
            case 'kicked':
              storage.setSeat(code, null);
              set({ playerId: null });
              get().toast('info', 'The host removed you from the party');
              break;
            case 'roomClosed':
              s.stop('notFound');
              break;
            case 'error':
              if (msg.scope === 'party' && msg.code === 'invalid_token') {
                if (role === 'host') s.stop('unauthorized');
                else storage.setSeat(code, null);
              } else {
                get().toast('error', msg.message);
              }
              break;
          }
        },
      });
      socket = s;
      s.connect();
    };

    // A socket to a room that doesn't exist would just retry forever, so ask first.
    roomInfo(code).then(
      (info) => {
        if (mine !== generation) return;
        if (info.exists) open();
        else set({ status: 'notFound' });
      },
      () => {
        if (mine === generation) open(); // server unreachable: let the socket's retries handle it
      },
    );
  },

  disconnect: () => {
    generation++;
    socket?.stop();
    socket = null;
  },

  partyAction: async (action, opts) => {
    const outcome = socket ? await socket.request({ type: 'party', action }) : OFFLINE;
    if (!outcome.ok && !opts?.quiet) get().toast('error', outcome.message);
    return outcome;
  },

  gameAction: (game, payload) => (socket ? socket.request({ type: 'game', game, payload }) : Promise.resolve(OFFLINE)),

  toast: (kind, text) => {
    const id = ++toastSeq;
    set((s) => ({ toasts: [...s.toasts.slice(-2), { id, kind, text }] }));
    window.setTimeout(() => get().dismissToast(id), 4000);
  },
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
}));
