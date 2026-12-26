import { $, escapeHtml, api, showFeedback, withBusy } from '../services/api.js';
import { initApp, refreshStatus, refreshInspectorMcp as refreshMcp } from '../core/app.js';
import { getQueryParam } from '../core/router.js';
import { pushEvent } from '../core/state.js';

initApp();

// ── OAuth 2.0 Integrations Catalog ──────────────────────────────────────
let catalogProviders = [], catalogSelected = getQueryParam('provider') || null;

function oauthBadge(st) {
  if (st === 'connected') return '<span class="badge ok">Connected</span>';
  if (st === 'reconnect_required') return '<span class="badge warn">Reconnect</span>';
  return '<span class="badge">Disconnected</span>';
}

async function refreshCatalog() {
  try {
    const data = await api('GET', '/api/integrations');
    catalogProviders = data.providers || [];
    if (!catalogSelected && catalogProviders.length) catalogSelected = catalogProviders[0].id;
    renderCatalogList();
    if (catalogSelected) renderCatalogDetail(catalogSelected);
  } catch (err) {
    $('catDetail').innerHTML = `<div class="feedback show err">${escapeHtml(err.message)}</div>`;
  }
}

function renderCatalogList() {
  const q = ($('catSearch').value || '').toLowerCase().trim();
  const list = catalogProviders.filter(p => !q || p.name.toLowerCase().includes(q) || p.id.includes(q) || (p.category || '').toLowerCase().includes(q));
  $('catProviderList').innerHTML = list.length
    ? list.map(p => `
        <div class="list-item ${p.id === catalogSelected ? 'selected' : ''}" data-pid="${escapeHtml(p.id)}">
          <div class="list-item-top"><strong>${escapeHtml(p.name)}</strong>${oauthBadge(p.status)}</div>
          <div class="list-item-sub">${escapeHtml(p.category || '')} · ${p.connections.length} account(s)</div>
        </div>`).join('')
    : '<div class="empty-state">No matching providers.</div>';

  $('catProviderList').querySelectorAll('[data-pid]').forEach(el => {
    el.addEventListener('click', () => {
      catalogSelected = el.dataset.pid;
      renderCatalogList();
      renderCatalogDetail(catalogSelected);
    });
  });
}

function renderCatalogDetail(pid) {
  const p = catalogProviders.find(x => x.id === pid);
  if (!p) return;
  const defaultRedirect = `${location.origin}/api/oauth/callback`;
  const accts = p.connections.length
    ? p.connections.map(c => `
        <div class="list-item" style="cursor:default;">
          <div class="list-item-top">
            <div><strong>${escapeHtml(c.label || c.accountId)}</strong> <span class="mono" style="color:var(--text-muted);font-size:11px;">(${escapeHtml(c.accountId)})</span></div>
            ${oauthBadge(c.status)}
          </div>
          <div class="list-item-sub">MCP: ${escapeHtml(c.mcpStatus)} · ${c.toolCount} tools · Expires: ${c.expiresAt ? new Date(c.expiresAt).toLocaleString('id-ID') : 'n/a'}</div>
          <div style="margin-top:6px;display:flex;flex-wrap:wrap;gap:4px;">
            ${(c.scopes || []).map(sc => `<span class="badge">${escapeHtml(sc)}</span>`).join('') || '<span class="list-item-sub">Default scopes</span>'}
          </div>
          ${(c.lastError || c.mcpError) ? `<div class="feedback show err">${escapeHtml(c.lastError || c.mcpError)}</div>` : ''}
          <div style="margin-top:8px;display:flex;gap:6px;">
            <button class="btn sm" data-reconn="${escapeHtml(c.accountId)}">Reconnect</button>
            <button class="btn sm danger" data-disconn="${escapeHtml(c.accountId)}">Disconnect</button>
          </div>
        </div>`).join('')
    : '<div class="empty-state">No accounts connected yet.</div>';

  $('catDetail').innerHTML = `
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;">
        <div>
          <h2 style="margin:0;font-size:16px;">${escapeHtml(p.name)}</h2>
          <p style="margin:4px 0 0;color:var(--text-secondary);font-size:13px;">${escapeHtml(p.description)}</p>
        </div>
        ${p.docsUrl ? `<a class="btn sm" href="${escapeHtml(p.docsUrl)}" target="_blank" rel="noopener" style="text-decoration:none;">Docs ↗</a>` : ''}
      </div>
      ${(p.setupNotes || []).length ? `<ul style="margin:12px 0 0;padding-left:18px;color:var(--text-muted);font-size:12px;">${p.setupNotes.map(n => `<li>${escapeHtml(n)}</li>`).join('')}</ul>` : ''}
    </div>

    <div class="card">
      <div class="card-title">Connected Accounts</div>
      ${accts}
      <div style="display:flex;gap:8px;margin-top:12px;">
        <input id="catAccountId" class="mono" value="default" placeholder="Account ID (e.g. default, work)" style="flex:1;background:var(--bg);border:1px solid var(--border);border-radius:var(--radius-sm);color:var(--text);padding:6px 10px;">
        <button class="btn primary" id="catConnectBtn">Connect via OAuth</button>
      </div>
    </div>

    <div class="card">
      <div class="card-title">OAuth Client Configuration (Encrypted)</div>
      <div class="grid-2">
        <div class="field">
          <label>Client ID</label>
          <input id="catClientId" class="mono" value="${escapeHtml(p.client.clientId || '')}" placeholder="Client ID">
        </div>
        <div class="field">
          <label>Client Secret ${p.client.hasClientSecret ? '<span style="color:var(--accent);">(saved)</span>' : ''}</label>
          <input id="catClientSecret" class="mono" type="password" placeholder="${p.client.hasClientSecret ? '•••• (leave blank to keep)' : 'Client Secret'}">
        </div>
      </div>
      <div class="grid-2">
        <div class="field">
          <label>Redirect URI</label>
          <input id="catRedirectUri" class="mono" value="${escapeHtml(p.client.redirectUri || defaultRedirect)}">
        </div>
        <div class="field">
          <label>MCP Endpoint URL</label>
          <input id="catMcpUrl" class="mono" value="${escapeHtml(p.mcpUrl || '')}" placeholder="https://.../mcp">
        </div>
      </div>
      <div class="field">
        <label>Scopes (space-separated)</label>
        <input id="catScopes" class="mono" value="${escapeHtml((p.client.scopes || []).join(' '))}">
      </div>
      <div style="display:flex;justify-content:flex-end;">
        <button class="btn primary" id="catSaveClient">Save OAuth Credentials</button>
      </div>
      <div class="feedback" id="catFeedback"></div>
    </div>`;

  $('catSaveClient').addEventListener('click', async () => {
    try {
      const payload = {
        clientId: $('catClientId').value.trim(),
        redirectUri: $('catRedirectUri').value.trim(),
        mcpUrl: $('catMcpUrl').value.trim(),
        scopes: $('catScopes').value.trim(),
      };
      const sec = $('catClientSecret').value.trim();
      if (sec) payload.clientSecret = sec;
      await api('POST', `/api/oauth/clients/${encodeURIComponent(p.id)}`, payload);
      showFeedback('catFeedback', 'Encrypted OAuth credentials saved.', 'ok');
      refreshCatalog();
    } catch (err) { showFeedback('catFeedback', err.message, 'err'); }
  });

  $('catConnectBtn').addEventListener('click', async () => {
    try {
      const typedClientId = ($('catClientId')?.value || '').trim();
      const typedSecret = ($('catClientSecret')?.value || '').trim();
      const typedRedirect = ($('catRedirectUri')?.value || '').trim() || defaultRedirect;
      const typedMcpUrl = ($('catMcpUrl')?.value || '').trim();
      const typedScopes = ($('catScopes')?.value || '').trim();

      // Auto-save credentials if the user typed them into the form and clicked Connect directly
      if (typedClientId && (!p.client?.configured || typedClientId !== (p.client?.clientId || '') || typedSecret)) {
        const savePayload = {
          clientId: typedClientId,
          redirectUri: typedRedirect,
          mcpUrl: typedMcpUrl,
          scopes: typedScopes,
        };
        if (typedSecret) savePayload.clientSecret = typedSecret;
        await api('POST', `/api/oauth/clients/${encodeURIComponent(p.id)}`, savePayload);
      }

      const accountId = ($('catAccountId').value || 'default').trim();
      const data = await api('POST', '/api/oauth/start', {
        providerId: p.id, accountId, label: accountId,
        redirectUri: typedRedirect,
      });
      showFeedback('catFeedback', `Opening authorization window for ${p.name}…`);
      window.open(data.authUrl, 'han-oauth', 'width=600,height=720');
    } catch (err) { showFeedback('catFeedback', err.message, 'err'); }
  });

  $('catDetail').querySelectorAll('[data-disconn]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const accountId = btn.dataset.disconn;
      if (!confirm(`Disconnect ${p.name} (${accountId})?`)) return;
      try {
        await api('POST', '/api/oauth/disconnect', { providerId: p.id, accountId });
        refreshCatalog();
        refreshMcp();
      } catch (err) { showFeedback('catFeedback', err.message, 'err'); }
    });
  });

  $('catDetail').querySelectorAll('[data-reconn]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const accountId = btn.dataset.reconn;
      try {
        const data = await api('POST', '/api/oauth/reconnect', { providerId: p.id, accountId });
        if (data.refreshed) {
          showFeedback('catFeedback', 'Token refreshed and MCP reconnected.', 'ok');
          refreshCatalog();
          refreshMcp();
        } else if (data.authUrl) {
          window.open(data.authUrl, 'han-oauth', 'width=600,height=720');
        }
      } catch (err) { showFeedback('catFeedback', err.message, 'err'); }
    });
  });
}

$('catSearch').addEventListener('input', renderCatalogList);
$('catRefresh').addEventListener('click', refreshCatalog);

$('catAddCustomBtn').addEventListener('click', () => {
  catalogSelected = null;
  renderCatalogList();
  $('catDetail').innerHTML = `
    <div class="card">
      <div class="card-title">Add Custom Remote MCP URL (OAuth 2.0)</div>
      <div class="grid-2">
        <div class="field"><label>Provider Name</label><input id="custName" placeholder="My Custom MCP"></div>
        <div class="field"><label>Transport</label><select id="custTransport"><option value="http">http (Streamable HTTP)</option><option value="sse">sse (SSE)</option></select></div>
      </div>
      <div class="field">
        <label>Custom MCP Endpoint URL</label>
        <div style="display:flex;gap:6px;">
          <input id="custMcpUrl" class="mono" placeholder="https://mcp.example.com/mcp" style="flex:1;">
          <button class="btn sm" id="custDiscoverBtn" type="button">Auto-Detect OAuth</button>
        </div>
      </div>
      <div class="grid-2">
        <div class="field"><label>OAuth Authorization URL</label><input id="custAuthUrl" class="mono" placeholder="https://.../oauth/authorize"></div>
        <div class="field"><label>OAuth Token URL</label><input id="custTokenUrl" class="mono" placeholder="https://.../oauth/token"></div>
      </div>
      <div class="grid-2">
        <div class="field"><label>Client ID</label><input id="custClientId" class="mono" placeholder="Optional — can fill later"></div>
        <div class="field"><label>Client Secret</label><input id="custClientSecret" class="mono" type="password" placeholder="Optional"></div>
      </div>
      <div class="field"><label>Scopes (space-separated)</label><input id="custScopes" class="mono" placeholder="read write"></div>
      <div style="display:flex;justify-content:flex-end;">
        <button class="btn primary" id="custSaveBtn">Add Custom Provider</button>
      </div>
      <div class="feedback" id="custFeedback"></div>
    </div>`;

  $('custDiscoverBtn').addEventListener('click', withBusy($('custDiscoverBtn'), 'Detecting…', async () => {
    const url = $('custMcpUrl').value.trim();
    if (!url) return showFeedback('custFeedback', 'Enter MCP Endpoint URL first.', 'err');
    try {
      const d = await api('POST', '/api/mcp/discover', { url });
      if (d.recommendedTransport) $('custTransport').value = d.recommendedTransport;
      if (d.authorizationUrl) $('custAuthUrl').value = d.authorizationUrl;
      if (d.tokenUrl) $('custTokenUrl').value = d.tokenUrl;
      if (d.scopesSupported?.length) $('custScopes').value = d.scopesSupported.join(' ');
      showFeedback('custFeedback', d.oauthDetected ? 'OAuth endpoints auto-detected!' : (d.message || 'No OAuth metadata found.'), 'ok');
    } catch (err) { showFeedback('custFeedback', err.message, 'err'); }
  }));

  $('custSaveBtn').addEventListener('click', async () => {
    try {
      const res = await api('POST', '/api/integrations/custom', {
        name: $('custName').value.trim(),
        mcpUrl: $('custMcpUrl').value.trim(),
        transport: $('custTransport').value,
        authorizationUrl: $('custAuthUrl').value.trim(),
        tokenUrl: $('custTokenUrl').value.trim(),
        clientId: $('custClientId').value.trim(),
        clientSecret: $('custClientSecret').value.trim(),
        scopes: $('custScopes').value.trim(),
      });
      catalogSelected = res.provider.id;
      await refreshCatalog();
    } catch (err) { showFeedback('custFeedback', err.message, 'err'); }
  });
});

window.addEventListener('message', async (ev) => {
  if (ev.origin !== window.location.origin || ev.data?.type !== 'han-oauth-callback') return;
  pushEvent(ev.data.ok
    ? `OAuth connected: ${ev.data.providerId} (${ev.data.accountId})`
    : `OAuth error: ${ev.data.error}`, ev.data.ok ? 'info' : 'err');
  await refreshCatalog();
  await refreshMcp();
  refreshStatus();
});


refreshCatalog();
