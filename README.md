# Couch Tomato 🍅

A party game collection for the TV and everyone's phones. Players join once,
the host picks a game, and when it ends the host can start a different game
with the same players.

> **Status: phase 1 of 6.** The four games live side by side under `games/`
> and still run on their own. The shared room and single app described below
> are not built yet.

## Games

| Game | Folder | What it is |
|---|---|---|
| The Betting Game | `games/betting-game` | Wager chips on trivia answers |
| Closest Wins | `games/closest-wins` | Guess the number; nearest guess scores |
| Fib Factory | `games/fib-factory` | Write fake answers and spot the real one |
| Who Said That | `games/who-said-that` | Guess which player wrote each answer |

Each folder is a complete project imported with its git history. To run one:

```sh
cd games/fib-factory
npm ci
npm run dev        # worker on :8787 + web client
npm run test:all   # typecheck, unit/integration tests, Playwright E2E
```

The `.github/` and deployment files inside each game folder are kept for
reference only; GitHub runs just the root `.github/workflows/ci.yml`, which
tests every game.

## Target architecture

- **Party room** — one Cloudflare Durable Object per room code. It owns the
  host token, the roster (id, token, name, avatar, connection status), the
  sockets and the session history, and it outlives any single game.
- **Game modules** — each game's engine sits behind one interface:
  `create(roster, settings)`, `apply(action, actor)`, `tick(now)`,
  `nextWake()`, `view(role, playerId)`, `result()`.
- **Envelope protocol** — party messages (join, pick game, kick, return to
  lobby) plus `{ game, payload }` passed through to the active module. State
  broadcasts carry `{ party, game }`.
- **One client app** — a shell owns the connection, routing, identity and
  reconnect, and lazy-loads the active game's host, TV and phone views. Each
  game keeps its own look inside a neutral shell.
- **Flow** — landing → join once → party lobby → host picks a game and its
  settings → play → results → back to the lobby with the same roster. Late
  joiners enter the roster at once and play from the next game.

## Roadmap

1. **Monorepo** — import the four games with history. ✅
2. **Platform core** — party room, envelope protocol and roster; port
   Fib Factory and The Betting Game (one from each code family).
3. **Shell client** — landing/join, party lobby with game picker, and the
   "play something else" handoff at game over.
4. **Port the other two** — Closest Wins and Who Said That.
5. **Harden and ship** — E2E test playing two games back to back with the same
   players, reconnect tests across a game switch, single Worker + Pages deploy.
6. **Cross-game scoring** — placement points per game and a session
   leaderboard.

## Things to reconcile during the port

- **Player limits** — games have different minimums (Fib Factory 3, The
  Betting Game 2); the picker greys out games the roster can't play.
- **Identity** — one avatar/colour scheme and one name-length limit.
- **Styling** — everything on Tailwind 4, each game's theme scoped.
- **Protocol** — zod validation everywhere, one error-code set, one ping
  format, one name for the TV role.
