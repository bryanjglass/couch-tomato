import QR from 'qrcode';
import { useEffect, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { AVATAR_COLORS, AVATAR_EMOJI } from '../../../shared/identity';
import type { PartyView, SessionEntry } from '../../../shared/protocol';
import { useParty } from '../store';

/** Everything the shell draws sits inside this pair, which its stylesheet is confined to. */
export function Shell({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <div className="ct-shell">
      <div className={`ct-shell-body ${className}`}>{children}</div>
    </div>
  );
}

export function Logo({ className = '' }: { className?: string }) {
  return (
    <div className={`font-display font-bold leading-none tracking-tight ${className}`}>
      <span aria-hidden>🍅</span> Couch <span className="text-tomato">Tomato</span>
    </div>
  );
}

type Tone = 'primary' | 'secondary' | 'ghost' | 'danger';
const TONES: Record<Tone, string> = {
  primary: 'bg-tomato text-white shadow-[0_4px_0_rgb(0_0_0/0.35)] active:translate-y-0.5 active:shadow-[0_2px_0_rgb(0_0_0/0.35)]',
  secondary: 'bg-leaf text-night shadow-[0_4px_0_rgb(0_0_0/0.35)] active:translate-y-0.5 active:shadow-[0_2px_0_rgb(0_0_0/0.35)]',
  ghost: 'bg-white/10 text-cream hover:bg-white/15',
  danger: 'bg-white/10 text-tomato hover:bg-white/15',
};

export function Button({ tone = 'primary', className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: Tone }) {
  return (
    <button
      type="button"
      {...props}
      className={`rounded-2xl px-5 py-3 font-display text-lg font-semibold transition disabled:opacity-40 disabled:shadow-none ${TONES[tone]} ${className}`}
    />
  );
}

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <section className={`rounded-3xl border border-line bg-panel/80 p-5 ${className}`}>{children}</section>;
}

/** A party avatar: the player's slot as an emoji on its colour. Sized by font-size. */
export function Avatar({ avatar, className = '', dim = false }: { avatar: number; className?: string; dim?: boolean }) {
  return (
    <span
      aria-hidden
      className={`inline-flex h-[1.9em] w-[1.9em] shrink-0 items-center justify-center rounded-full border-[0.12em] border-night ${dim ? 'opacity-40 grayscale' : ''} ${className}`}
      style={{ background: AVATAR_COLORS[avatar] ?? AVATAR_COLORS[0] }}
    >
      {AVATAR_EMOJI[avatar] ?? AVATAR_EMOJI[0]}
    </span>
  );
}

export function QrCode({ value, className = '' }: { value: string; className?: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    QR.toDataURL(value, { margin: 1, width: 512, errorCorrectionLevel: 'M' }).then(
      (url) => live && setSrc(url),
      () => live && setSrc(null),
    );
    return () => {
      live = false;
    };
  }, [value]);
  return (
    <div className={`overflow-hidden rounded-2xl bg-white p-2 ${className}`} data-qr-value={value}>
      {src && <img src={src} alt="QR code to join" className="block h-full w-full" />}
    </div>
  );
}

export function Splash({ label }: { label: string }) {
  return (
    <Shell className="bg-party flex min-h-dvh flex-col items-center justify-center gap-6 p-6 text-center">
      <Logo className="text-4xl" />
      <p className="text-cream/70">{label}</p>
    </Shell>
  );
}

export function MessageScreen({ emoji, title, children }: { emoji: string; title: string; children?: ReactNode }) {
  return (
    <Shell className="bg-party flex min-h-dvh flex-col items-center justify-center gap-4 p-6 text-center">
      <div className="text-6xl" aria-hidden>
        {emoji}
      </div>
      <h1 className="font-display text-3xl font-bold">{title}</h1>
      <div className="max-w-md text-cream/80">{children}</div>
      <a className="mt-2 text-sun underline" href="#/">
        Back to the start
      </a>
    </Shell>
  );
}

export function Toasts() {
  const toasts = useParty((s) => s.toasts);
  const dismiss = useParty((s) => s.dismissToast);
  if (toasts.length === 0) return null;
  return (
    <Shell>
      <div className="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex flex-col items-center gap-2 px-4">
        {toasts.map((t) => (
          <button
            key={t.id}
            role={t.kind === 'error' ? 'alert' : 'status'}
            onClick={() => dismiss(t.id)}
            className={`pointer-events-auto animate-pop rounded-2xl px-4 py-3 text-left shadow-lg ${
              t.kind === 'error' ? 'bg-tomato text-white' : t.kind === 'success' ? 'bg-leaf text-night' : 'bg-cream text-night'
            }`}
          >
            {t.text}
          </button>
        ))}
      </div>
    </Shell>
  );
}

/** Shown over a shell screen while the socket is down. Games show their own. */
export function ConnectionBanner() {
  const status = useParty((s) => s.status);
  const hasParty = useParty((s) => !!s.party);
  if (status !== 'reconnecting' || !hasParty) return null;
  return (
    <div role="status" className="fixed inset-x-0 top-0 z-40 bg-sun px-4 py-2 text-center text-night">
      Reconnecting…
    </div>
  );
}

export function PlayerList({
  players,
  onKick,
  className = '',
}: {
  players: PartyView['players'];
  onKick?: (id: string) => void;
  className?: string;
}) {
  if (players.length === 0) return <p className="text-cream/50">Nobody has joined yet.</p>;
  return (
    <ul className={`flex flex-wrap gap-2 ${className}`} data-testid="party-players">
      {players.map((p) => (
        <li key={p.id} className="flex items-center gap-2 rounded-full bg-white/10 py-1 pl-1 pr-3" data-player={p.name}>
          <Avatar avatar={p.avatar} dim={!p.connected} />
          <span className={p.connected ? '' : 'text-cream/50'}>{p.name}</span>
          {!p.connected && <span className="text-xs text-cream/50">offline</span>}
          {onKick && (
            <button
              type="button"
              aria-label={`Remove ${p.name}`}
              onClick={() => onKick(p.id)}
              className="ml-1 rounded-full px-1.5 text-cream/50 hover:bg-white/15 hover:text-tomato"
            >
              ✕
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

/** The games finished so far in this room, newest first. */
export function History({ party, limit = 5, className = '' }: { party: PartyView; limit?: number; className?: string }) {
  if (party.history.length === 0) return null;
  const names = Object.fromEntries(party.catalog.map((g) => [g.id, g.name]));
  const winners = (entry: SessionEntry) => entry.standings.filter((s) => s.rank === 1);
  return (
    <ol className={`flex flex-col gap-2 ${className}`} data-testid="party-history">
      {[...party.history]
        .reverse()
        .slice(0, limit)
        .map((entry) => (
          <li key={entry.finishedAt} className="flex flex-wrap items-center gap-x-3 gap-y-1" data-game={entry.game}>
            <span className="text-cream/60">{names[entry.game] ?? entry.game}</span>
            <span aria-hidden>🏆</span>
            {winners(entry).map((w) => (
              <span key={w.playerId} className="flex items-center gap-1.5" data-testid="history-winner">
                <Avatar avatar={w.avatar} className="text-sm" />
                {w.name}
              </span>
            ))}
          </li>
        ))}
    </ol>
  );
}
