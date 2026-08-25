# appdock

A starter kit for **agent-built local apps on a Mac** — the precoded, tested
parts that every localhost ops app needs, so Claude spends tokens on your
domain logic instead of regenerating (and subtly breaking) the same
scaffolding every project. Extracted from three production local-first apps;
every safety rule in here encodes a real incident.

**Zero dependencies by default.** Node ≥ 22.13.0 and a browser — nothing to
install, nothing for an agent to version-wrangle, every file readable in one
sitting. A pinned batteries tier exists for when an app genuinely outgrows
lean ([batteries/](batteries/README.md)).

## Start an app

```bash
git clone https://github.com/Lukehle/appdock
./appdock/new-app.sh "Ops HUD" ~/apps/ops-hud
cd ~/apps/ops-hud && npm test        # 27 tests green before you write a line
npm start                            # http://127.0.0.1:7480
```

On the Mac, `new-app.sh` also builds **"Ops HUD.app"** — a Dock-pinnable
launcher that starts the server if it's down and opens the UI as a chromeless
app window. The whole app folder (bundle included) can live in a **shared
Google Drive folder**; each user's data stays local, and
[docs/DRIVE.md](docs/DRIVE.md) covers the sharing patterns and the one rule
that prevents database corruption.

## What's precoded

| Part | The short version |
|---|---|
| **Approval queue** (`approvals/queue.js`) | Every outward action stages for a named human: approval binds to a hash of *what will actually leave*; dispatch is mutexed at the database; verification is tri-state and "couldn't confirm" is never auto-retried. The crown jewel — [docs/PARTS.md](docs/PARTS.md) explains why. |
| **Localhost server** (`server.js`) | 127.0.0.1-only with Host checking; every mutation also requires a per-install bearer token stored mode-0600 where supported; CSP'd, traversal-safe static serving. |
| **SQLite seam** (`db/`) | Node's built-in `node:sqlite` with `better-sqlite3` fallback; WAL; ordered checksum-protected migrations; an audit log that is append-only *at the engine* (triggers, not discipline). |
| **Config** (`lib/config.js`) | Stub mode (runs with zero setup); env-slot names in config, secret values only in the environment; **refuses to put the database in a cloud-synced folder**. |
| **Vanilla SPA** (`web/`) | Hash router, no build step, approvals panel included, theme-aware CSS that passes the contrast gate in both themes. |
| **Headless-Claude chat** (`chat/claude-chat.js`) | Use the owner's Claude Code subscription as the app's LLM — no API key. Read-only *by construction*: tool surface stripped, MCP ignored, spawns serialized. |
| **Mac shell** (`shell/mac/`) | The portable `.app` bundle + `make-app.sh` generator + launchd agent (login start, crash restart, throttled, PATH-corrected, logged). |
| **Gates** (`gates/`) | WCAG AA contrast checker over both themes' tokens, anchored to published reference ratios. |
| **Agent manual** (`template/.claude/CLAUDE.md`) | The reuse-don't-regenerate contract and seven invariants — the file that makes the rest actually get reused. |

29 application tests pin the safety behaviors (unauthenticated mutations refused,
stale-hash approvals refused, double-dispatch
refused at the DB, `sent_unverified` unreachable by retry, cloud data dirs
refused, foreign Host refused, audit log rewrite-proof):

```bash
cd template && npm test
node --test gates/test/contrast.test.mjs
```

Mutation requests require `APPDOCK_CONTROL_TOKEN` (32+ bytes) or the generated token
in `<dataDir>/.appdock-control-token`. The web UI asks for it on the first write and
keeps it only in `sessionStorage`; the server prints the token-file path, never the
token value.

## The shape of every app built from this

```
UI (localhost, read-mostly)  →  server (explicit POST writes only)
                                  →  SQLite (WAL, audited, local disk)
                                  →  approval queue  →  HUMAN  →  execute → verify by read-back
```

Automation goes up to the button; a person presses it. There is no other
outbound path, and the template's own CLAUDE.md forbids adding one casually.

## First run on the Mac — the three things that go wrong

1. **Gatekeeper**: an `.app` that arrived via Drive sync may be quarantined — one
   right-click → Open, or `xattr -cr "Your App.app"`. `make-app.sh` clears it on the
   machine that built it.
2. **Node not found**: the launcher checks Homebrew paths (`/opt/homebrew/bin`,
   `/usr/local/bin`) and shows a dialog if Node is genuinely absent — install from
   nodejs.org or `brew install node`, then relaunch.
3. **Server won't start**: logs are at `~/Library/Logs/appdock/server.log`; a `STOP`
   file in the data dir blocks all approval executions by design — check for it
   before debugging deeper.

## Honesty notes

- The Mac shell scripts were authored off-Mac and are syntax-checked but not
  yet executed on macOS — run `make-app.sh` once and expect at most trivial
  fixes; the launchd plist follows documented best practice (explicit PATH,
  ThrottleInterval, log redirection).
- `node:sqlite` is release-candidate quality in current Node; the seam's
  fallback to better-sqlite3 exists for exactly that reason.

## License

MIT

---

Part of a family: [toolroom](https://github.com/Lukehle/toolroom) (harness layer) - [vaultkit](https://github.com/Lukehle/vaultkit) (vault memory + Notion) - [chartroom](https://github.com/Lukehle/chartroom) (charts/artifacts) - [closeloop](https://github.com/Lukehle/closeloop) (finance) - [claude-quorum](https://github.com/Lukehle/claude-quorum) (verification) - **appdock** (local apps).
