/**
 * The one WebSocket a browser holds for the whole party.
 *
 *  - Reconnects automatically with capped exponential backoff and jitter.
 *  - Re-authenticates on every (re)connect with the saved token.
 *  - Sends a plain "ping" keepalive; a silent connection is torn down and
 *    re-established (phones often leave zombie sockets after sleeping).
 *  - Reconnects at once when the tab becomes visible or the network returns.
 *  - Every request carries a `ref`; `request()` resolves on the matching
 *    ack or error.
 */
import { CLOSE_CODES, PING, PONG, type ClientMessage, type Role, type ServerMessage } from '../../../shared/protocol';
import { WS_URL } from '../lib/config';

export type SocketStatus = 'connecting' | 'open' | 'reconnecting' | 'notFound' | 'unauthorized';

export type Outcome = { ok: true } | { ok: false; code: string; message: string };

type Request = Extract<ClientMessage, { type: 'party' | 'game' }>;
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

interface Options {
  code: string;
  role: Role;
  getToken: () => string | undefined;
  onMessage: (msg: ServerMessage) => void;
  onStatus: (status: SocketStatus) => void;
}

const PING_EVERY_MS = 15_000;
const SILENCE_LIMIT_MS = 40_000;
const REQUEST_TIMEOUT_MS = 8_000;

export class PartySocket {
  private ws: WebSocket | null = null;
  private attempts = 0;
  private stopped = false;
  private lastHeard = Date.now();
  private retryTimer: number | null = null;
  private pingTimer: number | null = null;
  private seq = 0;
  private pending = new Map<string, { resolve: (o: Outcome) => void; timer: number }>();

  constructor(private readonly opts: Options) {
    document.addEventListener('visibilitychange', this.onWake);
    window.addEventListener('online', this.onWake);
    window.addEventListener('focus', this.onWake);
  }

  connect() {
    if (this.stopped) return;
    this.clearTimers();
    this.opts.onStatus(this.attempts === 0 ? 'connecting' : 'reconnecting');
    let ws: WebSocket;
    try {
      ws = new WebSocket(`${WS_URL}/api/rooms/${this.opts.code}/ws`);
    } catch {
      return this.retry();
    }
    this.ws = ws;
    ws.onopen = () => {
      this.attempts = 0;
      this.lastHeard = Date.now();
      ws.send(JSON.stringify({ type: 'hello', role: this.opts.role, token: this.opts.getToken() } satisfies ClientMessage));
      this.opts.onStatus('open');
      this.pingTimer = window.setInterval(() => {
        if (Date.now() - this.lastHeard > SILENCE_LIMIT_MS) ws.close(4000, 'silent');
        else if (ws.readyState === WebSocket.OPEN) ws.send(PING);
      }, PING_EVERY_MS);
    };
    ws.onmessage = (ev) => {
      this.lastHeard = Date.now();
      if (ev.data === PONG) return;
      let msg: ServerMessage;
      try {
        msg = JSON.parse(String(ev.data)) as ServerMessage;
      } catch {
        return;
      }
      const ref = 'ref' in msg ? msg.ref : undefined;
      if (ref && (msg.type === 'ack' || msg.type === 'error')) {
        const outcome: Outcome = msg.type === 'ack' ? { ok: true } : { ok: false, code: msg.code, message: msg.message };
        if (this.settle(ref, outcome)) return;
      }
      this.opts.onMessage(msg);
    };
    ws.onclose = (ev) => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.clearTimers();
      this.failAll('Connection lost — try again in a moment');
      if (this.stopped) return;
      if (ev.code === CLOSE_CODES.roomNotFound) {
        this.stopped = true;
        return this.opts.onStatus('notFound');
      }
      this.retry();
    };
    ws.onerror = () => {
      /* onclose follows */
    };
  }

  /** Send a party or game message and wait for the server's verdict. */
  request(msg: DistributiveOmit<Request, 'ref'>): Promise<Outcome> {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      return Promise.resolve({ ok: false, code: 'offline', message: 'Reconnecting… try again in a moment' });
    }
    const ref = `r${++this.seq}`;
    return new Promise((resolve) => {
      const timer = window.setTimeout(() => {
        this.settle(ref, { ok: false, code: 'timeout', message: 'The server did not answer. Try again.' });
      }, REQUEST_TIMEOUT_MS);
      this.pending.set(ref, { resolve, timer });
      ws.send(JSON.stringify({ ...msg, ref }));
    });
  }

  /** Stop for good, with a final status (e.g. the host token was refused). */
  stop(status?: SocketStatus) {
    this.stopped = true;
    document.removeEventListener('visibilitychange', this.onWake);
    window.removeEventListener('online', this.onWake);
    window.removeEventListener('focus', this.onWake);
    this.clearTimers();
    this.failAll('Disconnected');
    this.ws?.close(1000, 'bye');
    this.ws = null;
    if (status) this.opts.onStatus(status);
  }

  private settle(ref: string, outcome: Outcome): boolean {
    const p = this.pending.get(ref);
    if (!p) return false;
    this.pending.delete(ref);
    window.clearTimeout(p.timer);
    p.resolve(outcome);
    return true;
  }

  private failAll(message: string) {
    for (const ref of [...this.pending.keys()]) this.settle(ref, { ok: false, code: 'offline', message });
  }

  private onWake = () => {
    if (this.stopped || document.visibilityState === 'hidden') return;
    const state = this.ws?.readyState;
    if (state === WebSocket.OPEN) return this.ws!.send(PING);
    if (state !== WebSocket.CONNECTING) {
      this.attempts = 0;
      this.connect();
    }
  };

  private retry() {
    if (this.stopped) return;
    this.opts.onStatus('reconnecting');
    const delay = Math.min(5000, 400 * 2 ** this.attempts) + Math.random() * 300;
    this.attempts++;
    this.retryTimer = window.setTimeout(() => this.connect(), delay);
  }

  private clearTimers() {
    if (this.retryTimer) window.clearTimeout(this.retryTimer);
    if (this.pingTimer) window.clearInterval(this.pingTimer);
    this.retryTimer = null;
    this.pingTimer = null;
  }
}
