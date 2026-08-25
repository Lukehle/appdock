# Evidence

Where this template's choices come from, graded. Family convention: mechanisms
are taught with their provenance; magnitudes are only claimed where measured.
Survey date: August 2026.

## Extracted from production (patterns proven in shipped local apps)

- **The approval-queue state machine** — every rule maps to an incident class
  its ancestor implementations actually hit: hash-over-resolved-payload (a
  human approved X, the app nearly sent Y), DB-level claim + send mutexes (a
  real double-post traced to a process race), tri-state verify with
  no-auto-retry (the "couldn't confirm, send again" failure). The template's
  tests re-pin each.
- **Zero-dep server + vanilla SPA + SQLite seam** — the lean tier mirrors a
  production ops dashboard that grew to ~7k lines on exactly this architecture
  with a single ADR-pinned vendored library; notably, no popular public
  starter ships this shape (the popular dashboards are all framework-stack),
  which is why this template exists.
- **Headless-Claude chat** — production pattern: the owner's subscription as
  the app's LLM, contained by stripping the tool surface rather than by trust.
- **Attach-or-spawn launcher discipline** — a second launch must attach, never
  double-boot; lifecycle bugs here ("two servers fighting over one port") are
  the documented pain the launcher's health-check-first flow prevents.
- **Config/env-slot split** (names in config, values only in the environment)
  and **stub mode** (missing integration config degrades gracefully, never
  crashes) — both lifted from shipped profile loaders.

## Verified against primary documentation

- `node:sqlite` (`DatabaseSync`): built into Node since 22.5, flag-free since
  ~22.13, release-candidate stability in current Node — the reason the seam
  keeps a better-sqlite3 fallback. (nodejs.org API docs.)
- launchd specifics in the plist — explicit `PATH` (launchd doesn't inherit a
  login shell), `ThrottleInterval` against crash-loop respawn,
  `KeepAlive.SuccessfulExit=false`, per-user agents in `~/Library/LaunchAgents`
  — all per Apple's documented behavior and standard practice writeups.
- Gatekeeper: unsigned local `.app` bundles run via right-click → Open or
  clearing the quarantine attribute; notarization is a distribution concern,
  not a local-use one.
- WCAG contrast math in `gates/check-contrast.mjs` is anchored to published
  reference ratios in its tests (21:1 black/white; ≈4.48:1 for #777 on white).

## Directional (multiple sources, magnitudes are marketing)

- Tauri-vs-Electron footprint numbers (~3MB vs ~85MB installs, large RAM
  deltas) converge across several 2026 comparisons but are vendor-adjacent
  benchmarks — the *direction* justifies "Tauri before Electron" in the
  batteries tier; the exact figures are not load-bearing here.
- Framework benchmark numbers (Fastify/Hono vs Express req/s) — same status:
  direction fine, digits unaudited. Irrelevant to the lean tier anyway, which
  serves one user on localhost.

## The claim this repo itself makes — and its honest basis

"Precoded parts reduce token burn": mechanically true in the narrow sense that
tokens not spent regenerating boilerplate are not spent (and the regeneration
risk is the bigger cost — incident-encoding rules get subtly dropped). No
percentage is claimed because none has been measured here. The enforcement
mechanism is `template/.claude/CLAUDE.md`'s reuse contract, not hope.
