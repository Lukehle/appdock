# Running an appdock app from a shared Google Drive folder

The deployment this template was shaped around: the app folder lives in a
private Drive folder shared between you and one other person (a boss, a
partner), each of you runs it locally, and it pins to the Dock like a real app.

## What goes where — the one rule that prevents corruption

| Lives in the Drive folder (synced) | Lives locally, per user (never synced) |
|---|---|
| App code, `web/`, the `.app` launcher bundle | **The SQLite database** — `~/Library/Application Support/<app>/` |
| `config/config.sample.json` | `config/config.json` if it differs per user (or keep it in Drive if identical) |
| Docs | Logs (`~/Library/Logs/appdock/`), the browser profile |

**SQLite files must never sit in a synced folder.** WAL journals plus a sync
client racing the database is a corruption generator, and a half-synced `.db`
on the other person's machine is silent data loss. `lib/config.js` enforces
this — it refuses a cloud-looking data dir unless explicitly forced.

## Setup, each machine (once)

1. Make sure Node ≥ 22.13.0 is installed (`node --version`; Homebrew or nodejs.org).
2. In the Drive folder: `cd shell/mac && ./make-app.sh "Your App Name"`.
3. Double-click the generated `.app`. First launch on a machine that received
   the folder via sync may need right-click → Open (Gatekeeper), or
   `xattr -cr "Your App Name.app"`.
4. Drag the `.app` to the Dock. Done — clicking it starts the server if needed
   and opens the app window.
5. Optional always-on: `shell/mac/launchd/install-launchd.sh`.

## Sharing data between two people

Each user's instance has its own local database. Three patterns, safest first:

1. **Snapshot export (default):** the owner's instance writes a read-only
   export (JSON/CSV, or a static HTML report) into the Drive folder on a
   schedule; the other person's instance — or just their browser — reads it.
   One writer, no sync races, works offline.
2. **Single-operator:** only one person's machine runs the server and writes;
   the other uses the snapshot exports. Right when one of you is the operator
   and the other reviews (the approvals queue's roster mirrors this).
3. **LAN companion mode:** serve beyond localhost only with an auth token and
   a deliberate decision — it changes the security posture and is not the
   default; treat it as a batteries-tier upgrade with its own ADR.

What NOT to do: point both instances at one shared `.db` in Drive, or sync the
data dir. That is the corruption path this whole page exists to prevent.

## Gatekeeper / quarantine notes

- The `.app` is a plain folder with a shell launcher — nothing to notarize for
  personal, local use.
- Files arriving through Drive sync can carry the quarantine attribute; the
  one-time right-click → Open, or `xattr -cr`, clears it. `make-app.sh` clears
  it at creation time for the machine that created it.
- If the org manages the Macs, confirm with IT that running local Node servers
  is acceptable — this app binds localhost and requires its per-install control token
  for every mutation, which is usually the easy yes.
