import { useEffect } from 'react';
import type { PartyView } from '../../../shared/protocol';
import { Avatar, History, Logo, MessageScreen, QrCode, Shell, Splash } from '../components/ui';
import { GameStage } from '../games/GameStage';
import { joinUrl, shortSiteLabel } from '../lib/config';
import { useParty } from '../store';

export function TvScreen({ code }: { code: string }) {
  const connect = useParty((s) => s.connect);
  const disconnect = useParty((s) => s.disconnect);
  const status = useParty((s) => s.status);
  const party = useParty((s) => s.party);

  useEffect(() => {
    connect(code, 'tv');
    return () => disconnect();
  }, [code, connect, disconnect]);

  useEffect(() => {
    document.title = `TV · ${code} · Couch Tomato`;
  }, [code]);

  if (status === 'notFound') return <MessageScreen emoji="🚪" title={`Party ${code} has ended`} />;
  if (!party) return <Splash label="Warming up the TV…" />;
  if (party.game) return <GameStage game={party.game.id} role="tv" code={party.code} />;
  return <TvLobby party={party} />;
}

/** Sized in viewport units so it fills any TV. */
function TvLobby({ party }: { party: PartyView }) {
  return (
    <Shell className="bg-party flex h-dvh w-screen flex-col overflow-hidden p-[3vw] select-none" >
      <header className="flex items-center">
        <Logo className="text-[3.2vw]" />
        <div className="ml-auto text-[1.6vw] text-cream/60">
          {party.history.length ? 'The host is picking the next game' : 'Waiting for the host to pick a game'}
        </div>
      </header>

      <div className="flex min-h-0 flex-1 items-center gap-[4vw]" data-testid="tv-lobby">
        <div className="flex flex-col items-center gap-[1.5vw]">
          <QrCode value={joinUrl(party.code)} className="h-[24vw] w-[24vw]" />
          <div className="text-center text-[1.5vw] text-cream/70">
            Scan, or go to <b className="text-cream">{shortSiteLabel()}</b>
          </div>
        </div>

        <div className="flex min-w-0 flex-1 flex-col gap-[2vw]">
          <div>
            <div className="text-[1.8vw] text-cream/60">Room code</div>
            <div className="font-display text-[10vw] font-bold leading-none tracking-[0.12em] text-sun" data-testid="tv-room-code">
              {party.code}
            </div>
          </div>

          <div>
            <div className="mb-[1vw] text-[1.8vw] text-cream/60">
              <span data-testid="tv-player-count">{party.players.length}</span> in the party
            </div>
            <ul className="flex flex-wrap gap-[1vw]" data-testid="tv-players">
              {party.players.map((p) => (
                <li key={p.id} className="flex animate-pop items-center gap-[0.8vw] rounded-full bg-white/10 py-[0.4vw] pl-[0.4vw] pr-[1.4vw] text-[2vw]">
                  <Avatar avatar={p.avatar} dim={!p.connected} />
                  <span className={p.connected ? '' : 'text-cream/50'}>{p.name}</span>
                </li>
              ))}
              {party.players.length === 0 && <li className="text-[2vw] text-cream/40">Be the first to join!</li>}
            </ul>
          </div>

          {party.history.length > 0 && (
            <div>
              <div className="mb-[0.8vw] text-[1.8vw] text-cream/60">Played tonight</div>
              <History party={party} limit={4} className="text-[1.7vw]" />
            </div>
          )}
        </div>
      </div>
    </Shell>
  );
}
