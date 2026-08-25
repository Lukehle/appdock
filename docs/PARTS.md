# Parts catalog — what's precoded, and what regenerating it would cost

The template's economics: an agent that clones these parts spends tokens only
on your app's domain logic. An agent that regenerates them spends tokens on
boilerplate — and, worse, re-makes the mistakes these parts already paid for.
"Cost to regenerate" below counts correctness risk, not just size.

| Part | File(s) | What it gives you | Cost to regenerate |
|---|---|---|---|
| **Approval queue** | `approvals/queue.js` (+ tables in `db/migrations.js`) | The human-gate state machine: hash-of-what-leaves approval, DB-level claim + send mutexes, tri-state verify, `sent_unverified` never auto-retried, full audit trail | **Highest.** ~350 lines where every rule encodes an incident class (double-post, stale-hash approval, retry-after-uncertain-send). First-pass regeneration gets these subtly wrong in ways that only show up in production |
| **SQLite seam** | `db/lib.js` | `node:sqlite` with `better-sqlite3` fallback behind one interface; WAL, busy_timeout, foreign keys | Medium — small file, but the driver-normalization and pragma choices each have a reason |
| **Versioned migrations + append-only audit** | `db/migrations.js` | Ordered one-time migrations with stored checksums; audit log UPDATE/DELETE-proof at the engine | Medium — duplicate ALTER execution and editable migration history are exactly the kind of failures that surface after deployment |
| **Localhost server** | `server.js` | 127.0.0.1-only with Host check, per-install bearer auth on mutations, method-gated writes in one auditable chain, CSP'd static serving, traversal-safe, body caps | Medium-high — the security posture is easy to half-do |
| **Config + data-dir resolution** | `lib/config.js` | Stub mode (runs with no config), env-slot discipline, platform data dirs, **cloud-synced-data refusal** | Medium — the cloud-dir refusal alone prevents a database-corruption incident |
| **Vanilla SPA** | `web/` | Hash router, escaping discipline, approvals panel wired to the queue, theme-aware CSS that passes the contrast gate | Low-medium — but regenerating usually imports a framework, which is its own tax forever |
| **Headless-Claude chat** | `chat/claude-chat.js` | The owner's Claude subscription as the app's LLM: read-only by construction (tool surface stripped), serialized spawns, session resume | Medium — the containment flags are the part not to get wrong |
| **Mac `.app` + launcher** | `shell/mac/` | Dock-pinnable bundle that attach-or-starts the server and opens an app window; Drive-portable; `make-app.sh` generator | Medium — lifecycle bugs here ("two servers on one port") are miserable to debug |
| **launchd agent** | `shell/mac/launchd/` | Login start, crash restart, throttled, logged, PATH-corrected | Low-medium — every line answers a known launchd gotcha |
| **Contrast gate** | `gates/check-contrast.mjs` | WCAG AA check on both themes' token pairs, anchored to published reference ratios | Low — but it's the check that keeps the dark theme honest forever |
| **Agent operating manual** | `template/.claude/CLAUDE.md` | The reuse-don't-regenerate contract + the seven invariants | Priceless per token: this file is what makes every OTHER part actually get reused |

## How to start a new app

```bash
./new-app.sh "Ops HUD" ~/wherever/ops-hud     # copies template/, names it, makes the .app
cd ~/wherever/ops-hud && npm test              # 27 tests green before you write a line
```

Then point Claude at the folder — its `.claude/CLAUDE.md` takes over from there.
