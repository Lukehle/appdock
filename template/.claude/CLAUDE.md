# CLAUDE.md — appdock app

This app is built from the appdock template. The template's parts are PRECODED
AND TESTED — the token-frugal move, and the correct one, is to reuse and extend
them, never to regenerate them.

## Reuse, don't regenerate

- `server.js` — add routes to the existing chain. Never scaffold a new server,
  never introduce a framework without an ADR.
- `db/lib.js` — the SQLite seam. Never import a driver anywhere else.
- `db/migrations.js` — append a new numbered migration; never edit, reuse, or reorder applied versions.
- `approvals/queue.js` — the human-gate state machine. Register new lanes as
  adapters; NEVER add a second write-path to the outside world around it.
- `web/app.js` — add routes to `ROUTES` and render functions. No build step, no
  framework, no CDN scripts.
- `chat/claude-chat.js` — the read-only LLM panel. Edit the system prompt and
  surface; never loosen `--disallowedTools`.
- `shell/mac/` — launcher + launchd are finished; parameterize, don't rewrite.

## Invariants (each encodes an incident; breaking one needs the owner's explicit sign-off)

1. **Localhost only.** The server binds 127.0.0.1 and checks Host. No LAN mode
   without an auth layer and an ADR.
2. **Writes are explicit.** Every mutating route is a visible `POST` guard in
   server.js's chain. Reads never mutate.
3. **Outward actions go through the approval queue.** Stage → human approves →
   execute → verify by read-back. `sent_unverified` is never auto-retried.
4. **Zero dependencies** unless an ADR names the package, pins the version, and
   states why the stdlib can't do it. (Vendored, hash-pinned assets beat CDN.)
5. **Data never lives in a cloud-synced folder** (config.js enforces this).
   App code may; the SQLite files may not.
6. **No secrets in code, config files, or this repo.** Env-slot names in
   config; values only ever in the environment.
7. **Tests before done.** `npm test` green is the definition of done for any
   change to template-owned files; new lanes ship with adapter tests.

## Working style

- Small diffs against existing files beat new files; new files beat new
  frameworks. If a change feels like it wants a rewrite, stop and say so.
- When the user asks for a new outward integration (email, Slack, posting,
  purchasing): that is a new LANE ADAPTER + approval flow, and the human
  presses the button. Always. There is no "just send it directly" path here.
