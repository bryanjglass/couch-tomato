import { useEffect, useState } from 'react';
import type { GameStage as Stage, PartyView } from '../../../shared/protocol';
import { Button, Card, ConnectionBanner, History, Logo, MessageScreen, PlayerList, QrCode, Shell, Splash } from '../components/ui';
import { GameStage } from '../games/GameStage';
import { joinUrl, tvUrl } from '../lib/config';
import { storage } from '../lib/storage';
import { useParty } from '../store';

export function HostScreen({ code }: { code: string }) {
  const connect = useParty((s) => s.connect);
  const disconnect = useParty((s) => s.disconnect);
  const status = useParty((s) => s.status);
  const party = useParty((s) => s.party);
  const hasToken = !!storage.hostToken(code);

  useEffect(() => {
    if (!hasToken) return;
    connect(code, 'host');
    return () => disconnect();
  }, [code, hasToken, connect, disconnect]);

  useEffect(() => {
    document.title = `Host · ${code} · Couch Tomato`;
  }, [code]);

  if (!hasToken || status === 'unauthorized') {
    return (
      <MessageScreen emoji="🔒" title="This browser isn't the host">
        Host controls only work in the browser that started party <b>{code}</b>. You can still{' '}
        <a className="text-sun underline" href={`#/play/${code}`}>
          join as a player
        </a>{' '}
        or{' '}
        <a className="text-sun underline" href={`#/tv/${code}`}>
          open the TV display
        </a>
        .
      </MessageScreen>
    );
  }
  if (status === 'notFound') return <MessageScreen emoji="🚪" title={`Party ${code} has ended`} />;
  if (!party) return <Splash label="Opening the party…" />;

  if (!party.game) return <HostLobby party={party} />;
  return (
    <>
      <HostBar code={party.code} stage={party.game.stage} />
      <GameStage game={party.game.id} role="host" code={party.code} />
    </>
  );
}

/** The shell's strip above a game's own host controls: the way back to the game picker. */
function HostBar({ code, stage }: { code: string; stage: Stage }) {
  const partyAction = useParty((s) => s.partyAction);
  const [confirming, setConfirming] = useState(false);
  useEffect(() => setConfirming(false), [stage]);

  const leave = () => {
    // Leaving a game in play throws it away, so ask twice.
    if (stage === 'playing' && !confirming) return setConfirming(true);
    void partyAction({ type: 'backToLobby' });
  };
  const label = stage === 'over' ? 'Pick another game' : stage === 'setup' ? 'Change game' : confirming ? 'End it — are you sure?' : 'End game';

  return (
    <Shell className="flex items-center gap-3 border-b border-line bg-night px-3 py-2" >
      <Logo className="text-base" />
      <span className="rounded-full bg-white/10 px-2.5 py-0.5 font-display tracking-widest text-cream/80">{code}</span>
      <button
        type="button"
        data-testid="leave-game"
        onClick={leave}
        onBlur={() => setConfirming(false)}
        className={`ml-auto rounded-full px-3.5 py-1.5 font-display text-sm font-semibold ${
          stage === 'over' ? 'bg-tomato text-white' : confirming ? 'bg-sun text-night' : 'bg-white/10 text-cream hover:bg-white/15'
        }`}
      >
        {label}
      </button>
    </Shell>
  );
}

function HostLobby({ party }: { party: PartyView }) {
  const partyAction = useParty((s) => s.partyAction);
  const link = joinUrl(party.code);
  const openTv = () => window.open(tvUrl(party.code), `couch-tomato-tv-${party.code}`);

  return (
    <Shell className="bg-party min-h-dvh">
      <ConnectionBanner />
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 p-4 sm:p-6" data-testid="host-lobby">
        <header className="flex flex-wrap items-center gap-3">
          <Logo className="text-2xl" />
          <Button tone="ghost" className="ml-auto px-4 py-2 text-base" onClick={openTv} data-testid="open-tv">
            Open TV display {party.tvConnections > 0 && <span className="text-leaf">●</span>}
          </Button>
        </header>

        <Card className="flex flex-wrap items-center gap-5">
          <QrCode value={link} className="h-36 w-36" />
          <div className="min-w-0 flex-1">
            <div className="text-cream/60">Room code</div>
            <div className="font-display text-6xl font-bold tracking-[0.15em] text-sun" data-testid="room-code">
              {party.code}
            </div>
            <a className="break-all text-sm text-cream/50 underline" href={link} target="_blank" rel="noreferrer">
              {link}
            </a>
          </div>
        </Card>

        <Card>
          <h2 className="mb-3 font-display text-xl font-semibold">
            Players <span className="text-cream/50" data-testid="player-count">{party.players.length}</span>
          </h2>
          <PlayerList players={party.players} onKick={(playerId) => void partyAction({ type: 'kick', playerId })} />
        </Card>

        <section>
          <h2 className="mb-3 font-display text-xl font-semibold">{party.history.length ? 'What next?' : 'Pick a game'}</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            {party.catalog.map((g) => (
              <button
                key={g.id}
                type="button"
                data-testid={`pick-${g.id}`}
                disabled={!g.playable}
                onClick={() => void partyAction({ type: 'selectGame', game: g.id })}
                className="rounded-3xl border border-line bg-panel p-5 text-left transition enabled:hover:-translate-y-0.5 enabled:hover:border-tomato disabled:opacity-50"
              >
                <div className="font-display text-2xl font-semibold">{g.name}</div>
                <div className="mt-1 text-cream/70">{g.tagline}</div>
                <div className={`mt-3 text-sm ${g.playable ? 'text-cream/50' : 'text-sun'}`}>
                  {g.reason ?? `${g.minPlayers}–${g.maxPlayers} players`}
                </div>
              </button>
            ))}
          </div>
        </section>

        {party.history.length > 0 && (
          <Card>
            <h2 className="mb-3 font-display text-xl font-semibold">Played tonight</h2>
            <History party={party} limit={10} />
          </Card>
        )}
      </div>
    </Shell>
  );
}
