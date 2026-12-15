# Couch Tomato 🍅

A party game collection for the TV and everyone's phones. Players join once,
the host picks a game, and when it ends the host can start a different game
with the same players.

> **Status: phase 3 of 6.** One web app now covers the whole evening: create
> or join a party, pick a game, play it, then pick another with the same
> players. Fib Factory and The Betting Game are in; Closest Wins and Who Said
> That are next (phase 4). It deploys as a single Cloudflare Worker (see Deploying), and the four original apps
> under `games/` still run on their own.

## Layout

| Path | What it is |
|---|---|
| `shared/protocol.ts` | The wire protocol: party messages plus the `{ game, payload }` envelope |
| `shared/identity.ts` | Party-wide avatars and name rules |
| `server/party/room.ts` | `PartyRoom`: roster, tokens, presence, session history, the active game |
| `server/party/module.ts` | `GameModule`: the contract a game implements to run in a party |
| `server/games/` | One adapter per ported game, wrapping the engine under `games/` unchanged |
| `server/worker/` | Cloudflare Worker router and the Durable Object adapter |
| `web/` | The web app: landing page, party lobby and game picker, and the frame each game's screens load in |
| `web/src/games/` | One folder per ported game: its entry point and a stand-in for the game's own store |
| `web/build/` | Build plugins that keep each game's stylesheet to itself |
| `e2e/` | Browser test: one party plays two games back to back |
| `tests/` | Platform tests (fake sockets, fake clock, simulated hibernation) |
| `games/` | The four original games, each a complete project |

```sh
npm ci
npm run typecheck
npm test              # platform tests
npm run dev           # Worker on :8787 and the web app on :5173
npm run smoke         # plays two games over real WebSockets against :8787
npm run build         # web app into dist/
npm run test:e2e      # browser test against the built app served by a local Worker
npm start             # the app exactly as deployed, on :8787
```

### Deploying

One Cloudflare Worker serves both the web app and the API, so there is one
address and nothing to configure between them.

- **By hand:** `npx wrangler login`, then `npm run deploy`. Wrangler prints
  the site's address.
- **On push:** every push to `main` that passes the platform checks is
  deployed by the `deploy` job in CI, once the repository has two secrets
  (Settings → Secrets and variables → Actions): `CLOUDFLARE_API_TOKEN` (a
  token made from Cloudflare's "Edit Cloudflare Workers" template) and
  `CLOUDFLARE_ACCOUNT_ID`. Without them the job skips with a notice.

Pages are `#/host/CODE` (the host's controls), `#/tv/CODE` (the big screen)
and `#/play/CODE` (phones).

### How a game's screens run inside the web app

Each game's React screens are used as they are, straight from `games/`. Two
build steps in `web/build/` make that possible:

- **Store swap.** A game's screens import that game's own store. The build
  replaces that one module with a stand-in from `web/src/games/<game>/store.ts`
  that reads from the party connection and sends actions through it.
- **Scoped styles.** Each stylesheet is compiled with the Tailwind version its
  game was written for, then every rule is confined to a wrapper class
  (`.ct-shell`, `.ct-fib`, `.ct-betting`) and its animations renamed, so the
  games and the shell cannot restyle each other.

Games are loaded on demand, the first time one is opened.

### How a party works

1. `POST /api/rooms` returns a room code and the host's token.
2. Host, TV and phones each open one WebSocket and say `hello`. Players
   `join` once and get a token that restores their place after a reconnect.
3. The host sends `selectGame`. Everyone in the party is seated in that game,
   which opens on its own setup screen; the game's messages travel as
   `{ type: 'game', game, payload }`.
4. When the game reaches its results, they are added to the session history.
   The host can `selectGame` again or go `backToLobby`. Nobody reconnects.
5. Someone who joins mid-game watches until the next game starts.

### Adding a game

Implement `GameModule` in `server/games/<id>.ts`, add the id to `GAME_IDS` in
`shared/protocol.ts` and register it in `server/games/index.ts`. The module
receives seats (party player ids, names, avatars) instead of running its own
join flow, and must refuse any payload that adds or removes people.

## Games

| Game | Folder | What it is |
|---|---|---|
| The Betting Game | `games/betting-game` | Wager chips on trivia answers |
| Closest Wins | `games/closest-wins` | Guess the number; nearest guess scores |
| Fib Factory | `games/fib-factory` | Write fake answers and spot the real one |
| Who Said That | `games/who-said-that` | Guess which player wrote each answer |

Each folder is a complete project imported with its git history. Fib Factory
and The Betting Game also run inside the party room; the other two are ported
in phase 4. To run one on its own:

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
  `create(seats)`, `apply(payload, viewer)`, `tick(now)`, `nextWake()`,
  `view(viewer)`, `result()`.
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
   Fib Factory and The Betting Game (one from each code family). ✅
3. **Shell client** — landing/join, party lobby with game picker, and the
   "play something else" handoff at game over. ✅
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
