'use strict';

// Headless-Claude chat backend: use the owner's Claude Code subscription as the
// app's LLM — no API key, no metered spend. Each request spawns
// `claude -p --output-format json` with the tool surface stripped down, so the
// chat is READ-ONLY BY CONSTRUCTION, not by trust:
//   - --disallowedTools removes every write/exec tool
//   - --strict-mcp-config ignores any MCP servers configured on the machine
//   - the system prompt scopes it to this app's data
//
// Requests serialize through a promise chain: each spawn is heavy, and this is
// a single-operator panel — parallel spawns would just contend.

const { spawn } = require('child_process');

const DISALLOWED_TOOLS = 'Bash,PowerShell,Write,Edit,NotebookEdit,WebFetch,WebSearch,Agent,Task,Workflow';
const TIMEOUT_MS = 120_000;

function createChat({ claudeBin = process.env.CLAUDE_BIN || 'claude', systemPrompt, model = 'sonnet' }) {
  if (!systemPrompt) throw new Error('createChat requires a systemPrompt scoping the assistant to this app');
  let chain = Promise.resolve();
  let sessionId = null;

  function ask(message) {
    const turn = chain.then(() => runOnce(message));
    // Keep the chain alive even after a failed turn.
    chain = turn.catch(() => {});
    return turn;
  }

  function runOnce(message) {
    return new Promise((resolve, reject) => {
      const args = [
        '-p', message,
        '--output-format', 'json',
        '--model', model,
        '--append-system-prompt', systemPrompt,
        '--disallowedTools', DISALLOWED_TOOLS,
        '--strict-mcp-config',
        '--max-turns', '10',
      ];
      if (sessionId) args.push('--resume', sessionId);

      const child = spawn(claudeBin, args, { stdio: ['ignore', 'pipe', 'pipe'], shell: process.platform === 'win32' });
      let out = '';
      let err = '';
      const timer = setTimeout(() => { child.kill(); reject(new Error('chat timed out')); }, TIMEOUT_MS);
      child.stdout.on('data', (d) => (out += d));
      child.stderr.on('data', (d) => (err += d));
      child.on('error', (e) => { clearTimeout(timer); reject(e); });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (code !== 0) return reject(new Error(`claude exited ${code}: ${err.slice(0, 300)}`));
        try {
          const parsed = JSON.parse(out);
          if (parsed.session_id) sessionId = parsed.session_id;
          resolve({ text: parsed.result ?? parsed.text ?? out, sessionId });
        } catch {
          resolve({ text: out.trim(), sessionId });
        }
      });
    });
  }

  return { ask, resetSession: () => { sessionId = null; } };
}

module.exports = { createChat, DISALLOWED_TOOLS };
