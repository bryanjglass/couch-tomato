import { useEffect, useState, type FormEvent } from 'react';
import { LIMITS, type PartyView } from '../../../shared/protocol';
import { Avatar, Button, Card, ConnectionBanner, History, Logo, MessageScreen, PlayerList, Shell, Splash } from '../components/ui';
import { GameStage } from '../games/GameStage';
import { storage } from '../lib/storage';
import { useParty } from '../store';

export function PlayScreen({ code }: { code: string }) {
  const connect = useParty((s) => s.connect);
  const disconnect = useParty((s) => s.disconnect);
  const status = useParty((s) => s.status);
  const party = useParty((s) => s.party);

  useEffect(() => {
    connect(code, 'player');
    return () => disconnect();
  }, [code, connect, disconnect]);

  useEffect(() => {
    document.title = `${code} · Couch Tomato`;
  }, [code]);

  if (status === 'notFound') {
    return (
      <MessageScreen emoji="🤷" title={`No party called ${code}`}>
        Double-check the room code on the TV.
      </MessageScreen>
    );
  }
  if (!party) return <Splash label="Finding the party…" />;
  if (!party.me) return <JoinForm party={party} />;
  if (party.game && party.me.seated) return <GameStage game={party.game.id} role="player" code={party.code} />;
  return <PlayerLobby party={party} me={party.me} />;
}

function Page({ children }: { children: React.ReactNode }) {
  return (
    <Shell className="bg-party min-h-dvh">
      <ConnectionBanner />
      <div className="mx-auto flex min-h-dvh w-full max-w-lg flex-col gap-5 px-4 py-5">{children}</div>
    </Shell>
  );
}

function AvatarPicker({ party, value, onPick }: { party: PartyView; value: number | null; onPick: (avatar: number) => void }) {
  const taken = new Set(party.players.filter((p) => p.id !== party.me?.id).map((p) => p.avatar));
  return (
    <div className="grid grid-cols-8 gap-2" role="radiogroup" aria-label="Avatar">
      {Array.from({ length: LIMITS.avatarCount }, (_, i) => (
        <button
          key={i}
          type="button"
          role="radio"
          aria-checked={value === i}
          aria-label={`Avatar ${i + 1}`}
          disabled={taken.has(i)}
          onClick={() => onPick(i)}
          className={`flex items-center justify-center rounded-full text-xl transition disabled:opacity-25 ${
            value === i ? 'scale-110 ring-4 ring-sun' : ''
          }`}
        >
          <Avatar avatar={i} />
        </button>
      ))}
    </div>
  );
}

function JoinForm({ party }: { party: PartyView }) {
  const partyAction = useParty((s) => s.partyAction);
  const saved = storage.profile();
  const [name, setName] = useState(saved?.name ?? '');
  const [avatar, setAvatar] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const taken = new Set(party.players.map((p) => p.avatar));
  // Offer the avatar they used last time if it's free, otherwise the first free one.
  const suggested = saved?.avatar !== undefined && !taken.has(saved.avatar) ? saved.avatar : null;
  const chosen = avatar !== null && !taken.has(avatar) ? avatar : suggested;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return setError('Please enter a name');
    setBusy(true);
    setError(null);
    const res = await partyAction({ type: 'join', name: trimmed, avatar: chosen ?? undefined }, { quiet: true });
    setBusy(false);
    if (!res.ok) setError(res.message);
    else storage.setProfile({ name: trimmed, avatar: chosen ?? undefined });
  };

  return (
    <Page>
      <header className="pt-4 text-center">
        <Logo className="text-3xl" />
        <p className="mt-2 text-cream/70">
          Joining party <b className="tracking-widest text-sun">{party.code}</b>
        </p>
      </header>
      <Card>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <div>
            <label htmlFor="name" className="mb-1 block text-cream/70">
              Your name
            </label>
            <input
              id="name"
              data-testid="name-input"
              value={name}
              onChange={(e) => setName([...e.target.value].slice(0, LIMITS.maxNameLength).join(''))}
              autoComplete="nickname"
              autoFocus
              className="w-full rounded-2xl border border-line bg-night px-4 py-3 text-xl"
            />
          </div>
          <div>
            <div className="mb-2 text-cream/70">Pick an avatar</div>
            <AvatarPicker party={party} value={chosen} onPick={setAvatar} />
          </div>
          {error && (
            <p role="alert" className="rounded-2xl bg-tomato/20 px-4 py-2" data-testid="join-error">
              {error}
            </p>
          )}
          <Button type="submit" disabled={busy || !party.players || party.players.length >= LIMITS.maxPlayers} data-testid="join-submit">
            {party.players.length >= LIMITS.maxPlayers ? 'This party is full' : 'Join the party'}
          </Button>
        </form>
      </Card>
      {party.game && <p className="text-center text-cream/60">A game is under way — you'll play from the next one.</p>}
    </Page>
  );
}

function PlayerLobby({ party, me }: { party: PartyView; me: NonNullable<PartyView['me']> }) {
  const partyAction = useParty((s) => s.partyAction);
  const [editing, setEditing] = useState(false);
  const watching = !!party.game; // joined while a game was in play
  const gameName = party.game && party.catalog.find((g) => g.id === party.game!.id)?.name;

  return (
    <Page>
      <header className="flex items-center gap-3">
        <Avatar avatar={me.avatar} className="text-2xl" />
        <div className="min-w-0">
          <div className="truncate font-display text-2xl font-semibold" data-testid="me-name">
            {me.name}
          </div>
          <div className="text-sm text-cream/60">Party {party.code}</div>
        </div>
        {!watching && (
          <Button tone="ghost" className="ml-auto px-3 py-1.5 text-sm" onClick={() => setEditing((v) => !v)}>
            {editing ? 'Done' : 'Change avatar'}
          </Button>
        )}
      </header>

      {editing && !watching && (
        <Card>
          <AvatarPicker party={party} value={me.avatar} onPick={(avatar) => void partyAction({ type: 'updateProfile', avatar })} />
        </Card>
      )}

      <Card className="text-center" >
        <div className="text-5xl" aria-hidden>
          {watching ? '🍿' : '🛋️'}
        </div>
        <h1 className="mt-2 font-display text-2xl font-semibold" data-testid="lobby-wait">
          {watching ? "You're in for the next game" : "You're in!"}
        </h1>
        <p className="mt-1 text-cream/70">
          {watching
            ? `${gameName ?? 'A game'} is already under way. Watch the TV — you'll be dealt in when the next game starts.`
            : party.history.length
              ? 'The host is picking the next game.'
              : 'Waiting for the host to pick a game.'}
        </p>
      </Card>

      <Card>
        <h2 className="mb-3 font-display text-lg font-semibold">In the party</h2>
        <PlayerList players={party.players} />
      </Card>

      {party.history.length > 0 && (
        <Card>
          <h2 className="mb-3 font-display text-lg font-semibold">Played tonight</h2>
          <History party={party} />
        </Card>
      )}
    </Page>
  );
}
