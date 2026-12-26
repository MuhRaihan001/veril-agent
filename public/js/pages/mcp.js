import { $, escapeHtml, api, showFeedback, hideFeedback, withBusy } from '../services/api.js';
import { initApp, refreshStatus } from '../core/app.js';
import { pushEvent } from '../core/state.js';

initApp();

// ── MCP Servers Management ──────────────────────────────────────────────
let mcpServers = [], mcpPresets = [], mcpSelected = null;

function mcpBadge(status) {
  if (status === 'connected') return '<span class="badge ok">Connected</span>';
  if (status === 'auth_required') return '<span class="badge warn">Auth Required</span>';
  if (status === 'error') return '<span class="badge err">Error</span>';
  if (status === 'disabled') return '<span class="badge">Disabled</span>';
  return `<span class="badge warn">${escapeHtml(status)}</span>`;
}

function syncTransportFields() {
  const t = $('mcpTransport').value;
  $('stdioFields').style.display = t === 'stdio' ? '' : 'none';
  $('httpFields').style.display = t === 'stdio' ? 'none' : '';
}
$('mcpTransport').addEventListener('change', syncTransportFields);

document.querySelectorAll('[data-mcp-tab]').forEach(btn => {
  btn.addEventListener('click', () => {
    const tab = btn.dataset.mcpTab;
    document.querySelectorAll('[data-mcp-tab]').forEach(b => b.classList.toggle('active', b === btn));
    $('mcpTabForm').style.display = tab === 'form' ? '' : 'none';
    $('mcpTabImport').style.display = tab === 'import' ? '' : 'none';
    $('mcpTabTools').style.display = tab === 'tools' ? '' : 'none';
    if (tab === 'tools') loadAllToolsTable();
  });
});

async function loadAllToolsTable() {
  try {
    const data = await api('GET', '/api/tools');
    const tools = data.tools || [];
    $('allToolsTable').innerHTML = tools.length
      ? `<table class="table"><thead><tr><th>Tool</th><th>Risk</th><th>Source</th></tr></thead><tbody>${
          tools.map(t => `<tr><td class="mono">${escapeHtml(t.name)}</td><td><span class="badge ${t.riskLevel === 'read' ? 'ok' : 'warn'}">${escapeHtml(t.riskLevel)}</span></td><td class="mono" style="color:var(--text-muted);">${escapeHtml(t.source)}</td></tr>`).join('')
        }</tbody></table>`
      : '<div class="empty-state">No tools registered.</div>';
  } catch (err) {
    $('allToolsTable').innerHTML = `<div class="feedback show err">${escapeHtml(err.message)}</div>`;
  }
}

function fillMcpForm(cfg = {}) {
  $('mcpName').value = cfg.name || '';
  $('mcpTransport').value = cfg.transport || (cfg.url ? 'http' : 'stdio');
  $('mcpCommand').value = cfg.command || '';
  $('mcpCwd').value = cfg.cwd || '';
  $('mcpArgs').value = (cfg.args || []).join('\n');
  $('mcpEnv').value = Object.entries(cfg.env || {}).map(([k, v]) => `${k}=${v}`).join('\n');
  $('mcpUrl').value = cfg.url || '';
  $('mcpHeaders').value = Object.entries(cfg.headers || {}).map(([k, v]) => `${k}: ${v}`).join('\n');
  $('mcpRisk').value = cfg.defaultRiskLevel || '';
  $('mcpTimeout').value = cfg.timeoutMs || '';
  $('mcpEnabled').checked = cfg.enabled !== false;
  syncTransportFields();
}

function readMcpForm() {
  return {
    name: $('mcpName').value.trim(),
    transport: $('mcpTransport').value,
    command: $('mcpCommand').value.trim(),
    cwd: $('mcpCwd').value.trim(),
    args: $('mcpArgs').value,
    env: $('mcpEnv').value,
    url: $('mcpUrl').value.trim(),
    headers: $('mcpHeaders').value,
    defaultRiskLevel: $('mcpRisk').value,
    timeoutMs: $('mcpTimeout').value ? Number($('mcpTimeout').value) : undefined,
    enabled: $('mcpEnabled').checked,
  };
}

function selectMcp(name) {
  mcpSelected = name;
  const s = mcpServers.find(x => x.name === name);
  fillMcpForm(s || {});
  $('mcpDelete').style.display = s ? '' : 'none';
  $('mcpPreset').value = '';
  hideFeedback('mcpFeedback');
  if (s?.status === 'error' || s?.status === 'auth_required') {
    showFeedback('mcpFeedback', s.error || s.status, 'err');
  } else if (s?.toolDetails?.length) {
    showFeedback('mcpFeedback', `Connected — ${s.toolCount} tools:\n` + s.toolDetails.map(t => `• ${t.name} [${t.riskLevel}]`).join('\n'), 'ok');
  }
  renderMcpLists();
}

function renderMcpLists() {
  const connected = mcpServers.filter(s => s.status === 'connected').length;
  $('navMcpBadge').textContent = `${connected}/${mcpServers.length}`;
  $('navMcpBadge').className = connected > 0 ? 'nav-badge ok' : 'nav-badge';

  // Inspector compact list
  $('inspMcpList').innerHTML = mcpServers.length
    ? mcpServers.map(s => `<div class="kv-row"><span class="k mono">${escapeHtml(s.name)}</span>${mcpBadge(s.status)}</div>`).join('')
    : '<div class="list-item-sub">No MCP servers configured.</div>';

  // Main MCP master list
  const listEl = $('mcpServerList');
  if (!mcpServers.length) {
    listEl.innerHTML = '<div class="empty-state">No MCP servers configured.</div>';
    return;
  }
  listEl.innerHTML = mcpServers.map(s => `
    <div class="list-item ${s.name === mcpSelected ? 'selected' : ''}" data-mcp-sel="${escapeHtml(s.name)}">
      <div class="list-item-top">
        <strong class="mono" style="font-size:12.5px;">${escapeHtml(s.name)}</strong>
        ${mcpBadge(s.status)}
      </div>
      <div class="list-item-sub">${escapeHtml(s.transport)} · ${s.toolCount} tools${s.auth?.type === 'oauth' ? ' · OAuth' : ''}</div>
      <div style="margin-top:8px; display:flex; gap:6px;">
        <button class="btn sm" data-mcp-toggle="${escapeHtml(s.name)}">${s.enabled ? 'Disable' : 'Enable'}</button>
      </div>
    </div>`).join('');

  listEl.querySelectorAll('[data-mcp-sel]').forEach(el => {
    el.addEventListener('click', (e) => {
      if (e.target.closest('[data-mcp-toggle]')) return;
      selectMcp(el.dataset.mcpSel);
    });
  });
  listEl.querySelectorAll('[data-mcp-toggle]').forEach(btn => {
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        await api('POST', `/api/mcp/servers/${encodeURIComponent(btn.dataset.mcpToggle)}/toggle`, {});
        await refreshMcp();
        refreshStatus();
      } catch (err) { showFeedback('mcpFeedback', err.message, 'err'); }
    });
  });
}

async function refreshMcp() {
  try {
    const data = await api('GET', '/api/mcp');
    mcpServers = data.servers || [];
    mcpPresets = data.presets || [];
    const presetSel = $('mcpPreset');
    if (presetSel.options.length <= 1 && mcpPresets.length) {
      presetSel.innerHTML = '<option value="">— Select preset —</option>' +
        mcpPresets.map(p => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.label)}</option>`).join('');
    }
    renderMcpLists();
  } catch { /* offline */ }
}

$('mcpNew').addEventListener('click', () => selectMcp(null));
$('mcpPreset').addEventListener('change', () => {
  const p = mcpPresets.find(x => x.id === $('mcpPreset').value);
  if (!p) return;
  fillMcpForm({ name: $('mcpName').value.trim() || p.id, ...p.config });
  if (p.hint) showFeedback('mcpFeedback', p.hint);
});

$('mcpDiscoverBtn').addEventListener('click', withBusy($('mcpDiscoverBtn'), 'Detecting…', async () => {
  const url = $('mcpUrl').value.trim();
  if (!url) return showFeedback('mcpFeedback', 'Enter a Custom MCP URL first.', 'err');
  try {
    const d = await api('POST', '/api/mcp/discover', { url });
    if (d.recommendedTransport) { $('mcpTransport').value = d.recommendedTransport; syncTransportFields(); }
    if (d.oauthDetected) {
      showFeedback('mcpFeedback', `OAuth 2.0 detected!\nAuth URL: ${d.authorizationUrl}\nToken URL: ${d.tokenUrl}\nScopes: ${(d.scopesSupported || []).join(' ')}\n\nTip: Use "OAuth Integrations → Add Custom URL" to connect with OAuth, or enter a static Bearer token above.`, 'ok');
    } else {
      showFeedback('mcpFeedback', d.message || 'Ready to connect via HTTP/SSE.', 'ok');
    }
  } catch (err) { showFeedback('mcpFeedback', err.message, 'err'); }
}));

$('mcpTest').addEventListener('click', withBusy($('mcpTest'), 'Testing…', async () => {
  showFeedback('mcpFeedback', 'Starting server and discovering tools…');
  try {
    const data = await api('POST', '/api/mcp/test', { ...readMcpForm(), originalName: mcpSelected });
    if (data.ok) {
      showFeedback('mcpFeedback', `Connected in ${(data.durationMs / 1000).toFixed(1)}s — ${data.tools.length} tools:\n` +
        data.tools.map(t => `• ${t.name} [${t.riskLevel}] ${t.description || ''}`).join('\n'), 'ok');
    } else {
      showFeedback('mcpFeedback', data.error || 'Connection test failed', 'err');
    }
  } catch (err) { showFeedback('mcpFeedback', err.message, 'err'); }
}));

$('mcpSave').addEventListener('click', withBusy($('mcpSave'), 'Saving…', async () => {
  const form = readMcpForm();
  if (!form.name) return showFeedback('mcpFeedback', 'Server name is required.', 'err');
  try {
    const data = mcpSelected
      ? await api('PUT', `/api/mcp/servers/${encodeURIComponent(mcpSelected)}`, form)
      : await api('POST', '/api/mcp/servers', form);
    mcpSelected = data.server?.name || form.name;
    await refreshMcp();
    selectMcp(mcpSelected);
    refreshStatus();
    pushEvent(`Saved MCP server "${mcpSelected}" (${data.connection?.status})`);
  } catch (err) { showFeedback('mcpFeedback', err.message, 'err'); }
}));

$('mcpDelete').addEventListener('click', async () => {
  if (!mcpSelected || !confirm(`Delete MCP server "${mcpSelected}"?`)) return;
  try {
    await api('DELETE', `/api/mcp/servers/${encodeURIComponent(mcpSelected)}`);
    pushEvent(`Deleted MCP server "${mcpSelected}"`);
    mcpSelected = null;
    await refreshMcp();
    selectMcp(null);
    refreshStatus();
  } catch (err) { showFeedback('mcpFeedback', err.message, 'err'); }
});

$('mcpReloadAll').addEventListener('click', withBusy($('mcpReloadAll'), 'Reconnecting…', async () => {
  try {
    await api('POST', '/api/mcp/reload', {});
    await refreshMcp();
    refreshStatus();
    pushEvent('Reconnected all MCP servers');
  } catch (err) { showFeedback('mcpFeedback', err.message, 'err'); }
}));

$('mcpImportBtn').addEventListener('click', withBusy($('mcpImportBtn'), 'Importing…', async () => {
  try {
    const json = JSON.parse($('mcpImportText').value);
    const data = await api('POST', '/api/mcp/import', { json, overwrite: $('mcpImportOverwrite').checked });
    showFeedback('mcpFeedback', `Added: ${data.added.length}, Updated: ${data.updated.length}, Skipped: ${data.skipped.length}`, 'ok');
    await refreshMcp();
    refreshStatus();
  } catch (err) { showFeedback('mcpFeedback', err.message, 'err'); }
}));

$('mcpExport').addEventListener('click', async () => {
  try {
    const data = await api('GET', '/api/mcp/export');
    $('mcpImportText').value = JSON.stringify(data, null, 2);
    showFeedback('mcpFeedback', 'Loaded current config (secrets masked).');
  } catch (err) { showFeedback('mcpFeedback', err.message, 'err'); }
});


refreshMcp();
