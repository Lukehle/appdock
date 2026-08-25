'use strict';

// Vanilla hash-router SPA. No build step, no framework: the whole UI is this
// file, readable in one sitting — which is the point for agent-maintained apps.

const view = document.getElementById('view');

const ROUTES = [
  { hash: '', render: renderOverview },
  { hash: 'approvals', render: renderApprovals },
];

function route() {
  const key = location.hash.replace(/^#\//, '').split('/')[0];
  const match = ROUTES.find((r) => r.hash === key) || ROUTES[0];
  match.render().catch((err) => { view.innerHTML = `<p class="error">${esc(err.message)}</p>`; });
}
window.addEventListener('hashchange', route);

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
async function api(path, body, retry = true) {
  const token = sessionStorage.getItem('appdock-control-token');
  const res = await fetch(path, body ? {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  } : undefined);
  const data = await res.json();
  if (res.status === 401 && body && retry) {
    const supplied = prompt('Control token (see the token-file path printed by the app server):');
    if (!supplied) throw new Error('Control token required');
    sessionStorage.setItem('appdock-control-token', supplied.trim());
    return api(path, body, false);
  }
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

// ------------------------------------------------------------- overview
async function renderOverview() {
  const { rows } = await api('/api/data');
  view.innerHTML = `
    <h1>Overview</h1>
    <p class="muted">Replace this screen with your app's panels. The server's /api/data feeds it.</p>
    <table>
      <thead><tr><th>Key</th><th>Value</th><th>Updated</th></tr></thead>
      <tbody>${rows.map((r) => `<tr><td>${esc(r.key)}</td><td>${esc(r.value)}</td><td>${esc(r.updated_at)}</td></tr>`).join('') || '<tr><td colspan="3" class="muted">no data yet</td></tr>'}</tbody>
    </table>`;
}

// ------------------------------------------------------------ approvals
const STATUS_HINTS = {
  staged: 'awaiting human approval',
  approved: 'approved — execute when ready',
  sent_verified: 'dispatched and read-back confirmed',
  sent_unverified: 'DISPATCH UNCERTAIN — never auto-retried; resolve by hand after checking the destination',
  failed_preflight: 'blocked before dispatch — safe to fix and re-stage',
};

async function renderApprovals() {
  const { items } = await api('/api/approvals');
  view.innerHTML = `
    <h1>Approvals</h1>
    <p class="muted">Every outward action stages here. Approving records your name and the exact content hash you saw.</p>
    ${items.map(renderItem).join('') || '<p class="muted">queue is empty</p>'}`;
  view.querySelectorAll('[data-action]').forEach((btn) => btn.addEventListener('click', onAction));
}

function renderItem(item) {
  const hint = STATUS_HINTS[item.status] || '';
  const buttons = {
    staged: `<button data-action="approve" data-id="${item.id}" data-hash="${item.preview_hash}">Approve</button>
             <button data-action="reject" data-id="${item.id}" class="secondary">Reject</button>`,
    approved: `<button data-action="execute" data-id="${item.id}">Execute</button>`,
    sent_unverified: `<button data-action="resolve" data-id="${item.id}" class="secondary">Mark resolved</button>`,
  }[item.status] || '';
  return `
    <article class="item status-${esc(item.status)}">
      <header><strong>${esc(item.title)}</strong> <code>${esc(item.lane)}</code> <span class="chip">${esc(item.status)}</span></header>
      ${hint ? `<p class="muted">${esc(hint)}${item.status_reason ? ` — ${esc(item.status_reason)}` : ''}</p>` : ''}
      <pre>${esc(item.preview || '(not staged)')}</pre>
      <footer>${buttons}</footer>
    </article>`;
}

async function onAction(event) {
  const { action, id, hash } = event.target.dataset;
  try {
    if (action === 'approve') {
      const approver = prompt('Approve as (your name):');
      if (!approver) return;
      await api('/api/approvals/approve', { id, approver, hash });
    } else if (action === 'execute') {
      await api('/api/approvals/execute', { id });
    } else if (action === 'reject') {
      await api('/api/approvals/reject', { id, reason: prompt('Reason (optional):') || '' });
    } else if (action === 'resolve') {
      const resolver = prompt('Resolve as (your name) — only after checking the destination by hand:');
      if (!resolver) return;
      await api('/api/approvals/resolve', { id, resolver, note: prompt('What did you find?') || '' });
    }
  } catch (err) {
    alert(err.message);
  }
  renderApprovals();
}

route();
setInterval(() => { if (!location.hash || location.hash === '#/') route(); }, 30000);
