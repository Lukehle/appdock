# Batteries tier — the upgrade path

The lean template deliberately has zero dependencies. When an app genuinely
outgrows it, upgrade **one seam at a time** — never all at once, and each
upgrade gets an ADR naming what the stdlib couldn't do. These manifests pin the
versions proven together in production ancestors of this template.

| Seam | Lean (default) | Batteries upgrade | When it's earned |
|---|---|---|---|
| Server | `node:http` manual router | **Fastify 5** + `@fastify/static` + `@fastify/websocket` | Route count past ~15, schema validation needs, real WebSocket fan-out |
| Data | `node:sqlite` via `db/lib.js` | **better-sqlite3 12** (the seam already falls back to it — just `npm install`) | Extensions, user-defined functions, backup API |
| Validation | hand checks | **zod 3** | Config/payload shapes grow past what a few ifs can hold honestly |
| UI | vanilla hash-router | **React 18 + Vite 5**, vitest + @testing-library | Real component reuse and state complexity across many screens — not before; a 2,000-line app.js split into modules is still cheaper than a build step |
| UI extras | — | react-router-dom 7, zustand 5 only when routing/store pain is real | |
| Desktop shell | `.app` launcher + browser app-mode | **Tauri v2** (small native shell) — Electron only if you specifically need Chromium APIs | A real dock/tray identity with native notifications is worth a Rust toolchain |
| E2E / a11y | — | Playwright + `@axe-core/playwright` | The UI has flows worth regression-guarding |

`server-fastify/package.json` and `web-react/package.json` here are the pinned
manifests to copy into the corresponding workspace when a seam upgrades.

Two rules that survive every upgrade:

1. **The approval queue's contract does not change.** Fastify replaces the
   router around it; nothing replaces the state machine, the hash re-check,
   or the DB-level mutexes.
2. **The seam files stay.** `db/lib.js` keeps hiding the driver; `lib/config.js`
   keeps refusing cloud-synced data dirs. Upgrades swap what's behind a seam,
   never the seam.
