import { useState, type FormEvent } from 'react';
import { ROOM_CODE_LENGTH, normalizeRoomCode } from '../../../shared/protocol';
import { Button, Card, Logo, Shell } from '../components/ui';
import { createRoom, roomInfo } from '../lib/api';
import { navigate } from '../lib/router';
import { storage } from '../lib/storage';

export function Home() {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const host = async () => {
    setBusy(true);
    setError(null);
    try {
      const room = await createRoom();
      storage.setHostToken(room.code, room.hostToken);
      navigate(`/host/${room.code}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start a party.');
    } finally {
      setBusy(false);
    }
  };

  const join = async (e: FormEvent) => {
    e.preventDefault();
    if (code.length !== ROOM_CODE_LENGTH) return setError(`Room codes are ${ROOM_CODE_LENGTH} letters.`);
    setBusy(true);
    setError(null);
    try {
      const info = await roomInfo(code);
      if (info.exists) navigate(`/play/${code}`);
      else setError(`No party found with code ${code}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reach the server.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Shell className="bg-party flex min-h-dvh flex-col items-center justify-center gap-8 p-6">
      <header className="text-center">
        <Logo className="text-5xl sm:text-6xl" />
        <p className="mt-3 text-lg text-cream/70">Party games for the TV and everyone's phones.</p>
      </header>

      <div className="flex w-full max-w-md flex-col gap-4">
        <Card>
          <h2 className="font-display text-2xl font-semibold">Join a party</h2>
          <form onSubmit={join} className="mt-3 flex gap-2">
            <label className="sr-only" htmlFor="join-code">
              Room code
            </label>
            <input
              id="join-code"
              data-testid="join-code"
              value={code}
              onChange={(e) => setCode(normalizeRoomCode(e.target.value).slice(0, ROOM_CODE_LENGTH))}
              placeholder="CODE"
              autoCapitalize="characters"
              autoComplete="off"
              spellCheck={false}
              className="min-w-0 flex-1 rounded-2xl border border-line bg-night px-4 py-3 text-center font-display text-2xl uppercase tracking-[0.3em] placeholder:text-cream/25"
            />
            <Button type="submit" tone="secondary" disabled={busy} data-testid="join-go">
              Join
            </Button>
          </form>
        </Card>

        <Card>
          <h2 className="font-display text-2xl font-semibold">Host a party</h2>
          <p className="mt-1 text-cream/70">Put this screen on the TV, then pick the games.</p>
          <Button className="mt-3 w-full" onClick={host} disabled={busy} data-testid="create-party">
            Start a party
          </Button>
        </Card>

        {error && (
          <p role="alert" className="rounded-2xl bg-tomato/20 px-4 py-3 text-center text-cream">
            {error}
          </p>
        )}
      </div>
    </Shell>
  );
}
