# Trading Journal for iPad (standalone)

A real iPad app that carries the whole journal inside it: the screens, the engine that does the
maths, and its own `journal.db`. It works with the Mac off and with no internet (only the news
calendar needs a connection).

## How it is put together

| Piece | Where | What it is |
|---|---|---|
| Screens | `frontend/` (shared) | The same React frontend the Mac app shows. Built into `ipad/TradingJournal/web/`. |
| Engine | `backend/src/` (shared) | The same routes, services and SQL the Mac app runs, bundled into one file, `ipad/TradingJournal/engine.js`. |
| Stand-ins | `ipad/engine/src/shims/` | Small replacements for Express, better-sqlite3 and a few Node modules, so the backend code runs unchanged with no server. |
| Native app | `ipad/TradingJournal/*.swift` | Hosts the engine in JavaScriptCore, gives it the iPad's SQLite, and serves everything to a web view under `journal://app/`. |

Because the iPad runs the Mac's own backend code, a fix or a new number made for the Mac shows up
on the iPad at the next build, and the two cannot drift apart.

The journal file is `Documents/journal.db` inside the app. It is the same format as the Mac's
`journal.db`, shows in the Files app under On My iPad > Trading Journal, and is included in the
iPad's normal backup. Settings > "Journal on this iPad" saves a backup copy or replaces the journal
with a file (the replaced journal is kept in `Backups/`).

## Building (on the Mac)

```bash
ipad/build.sh sim                # iPad simulator
ipad/build.sh install TEAMID     # build, sign with your Apple developer team, install on the connected iPad
```

Or run `node ipad/build-web.mjs`, then open `ipad/TradingJournal.xcodeproj` in Xcode, pick your
team under Signing & Capabilities, and press Run.

The build writes only inside `ipad/`. It never touches `frontend/dist`, the Mac app, or its data.

## Tests (any machine with Node)

```bash
cd ipad && npm install && npm test
```

- `engine/test/parity.test.js` starts the real Mac backend and the iPad engine side by side on
  empty databases, sends both the same ~430 requests (accounts, trades, CSV and XLSX imports,
  journal notes, every dashboard number under several filters) and requires identical answers and
  identical database contents at the end.
- `engine/test/engine.test.js` covers the news route, error answers, upgrading an older journal,
  and checks the engine mounts every route `backend/src/index.js` does.

`npm run preview` serves the iPad build in a desktop browser at http://localhost:4173 with sample
trades, playing the part of the native app.

## When you add to the journal

- New backend route file: add it to `ipad/engine/src/entry.js` too (the test fails until you do).
- New Node module or better-sqlite3 feature used by the backend: the parity test will show whether
  a stand-in in `ipad/engine/src/shims/` needs to learn it.

## Not on the iPad

- MT5 auto-capture (it reads files MetaTrader writes on the Mac).
- Phone access and the Mac app's self-updater.
- Syncing with the Mac. Each device has its own journal until a file is brought across.
