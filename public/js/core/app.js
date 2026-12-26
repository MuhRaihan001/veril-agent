import { $, escapeHtml, api } from '../services/api.js';
import { refreshMetrics as refreshMetricsPanel } from '../utils/metrics.js';
import { renderSessionLog, renderInspectorTools } from './state.js';
import { initNavigation, renderWorkspaceInfo } from './navigation.js';
import { mountHeader } from '../components/header.js';
import { mountSidebar } from '../components/sidebar.js';
import { mountInspector } from '../components/inspector.js';
import { refreshApprovals, setApprovalHandler } from '../components/approvals.js';

let statusCallback = null;
let incognitoGetter = () => false;

export function mcpBadge(status) {
  if (status === 'connected') return '<span class="badge ok">Connected</span>';
  if (status === 'auth_required') return '<span class="badge warn">Auth Required</span>';
  if (status === 'error') return '<span class="badge err">Error</span>';
  if (status === 'disabled') return '<span class="badge">Disabled</span>';
  return `<span class="badge warn">${escapeHtml(status)}</span>`;
}

export async function refreshStatus() {
  try {
    const s = await api('GET', '/api/status');
    if (s.workspace) renderWorkspaceInfo(s.workspace);
    if (s.ready) {
      if ($('statusDot')) $('statusDot').className = 'dot ok';
      if ($('statusText')) $('statusText').textContent = 'Online';
      if ($('providerPill')) $('providerPill').textContent = `${s.provider} · ${s.model}`;
      if ($('welcomeModel')) $('welcomeModel').textContent = s.model || '—';
      if ($('inspProvider')) $('inspProvider').textContent = s.provider || '—';
      if ($('inspModel')) $('inspModel').textContent = s.model || '—';
    } else {
      if ($('statusDot')) $('statusDot').className = 'dot warn';
      if ($('statusText')) $('statusText').textContent = 'Setup Required';
      if ($('providerPill')) $('providerPill').textContent = 'Not configured';
    }

    const auto = s.autonomous || {};
    const toolCount = auto.toolCount ?? 0;
    const connectedMcp = (auto.mcpServers || []).filter(m => m.status === 'connected').length;
    if ($('welcomeTools')) $('welcomeTools').textContent = String(toolCount);
    if ($('welcomeMcp')) $('welcomeMcp').textContent = `${connectedMcp} connected`;
    if ($('inspTools')) $('inspTools').textContent = String(toolCount);
    if ($('inspEmail')) $('inspEmail').textContent = auto.emailTriageActive ? 'Active' : 'Off';
    if ($('inspHeartbeat')) $('inspHeartbeat').textContent = auto.heartbeatActive ? 'Active' : 'Off';
    if ($('navTaskBadge')) $('navTaskBadge').textContent = String((auto.queue?.queued || 0) + (auto.queue?.running || 0));

    if (typeof statusCallback === 'function') statusCallback(s);
    return s;
  } catch {
    if ($('statusDot')) $('statusDot').className = 'dot err';
    if ($('statusText')) $('statusText').textContent = 'Offline';
    return null;
  }
}

export function refreshMetrics() {
  return refreshMetricsPanel(Boolean(incognitoGetter()));
}

export async function refreshInspectorMcp() {
  try {
    const data = await api('GET', '/api/mcp');
    const servers = data.servers || [];
    const connected = servers.filter(s => s.status === 'connected').length;
    if ($('navMcpBadge')) {
      $('navMcpBadge').textContent = `${connected}/${servers.length}`;
      $('navMcpBadge').className = connected > 0 ? 'nav-badge ok' : 'nav-badge';
    }
    if ($('inspMcpList')) {
      $('inspMcpList').innerHTML = servers.length
        ? servers.map(s => `<div class="kv-row"><span class="k mono">${escapeHtml(s.name)}</span>${mcpBadge(s.status)}</div>`).join('')
        : '<div class="list-item-sub">No MCP servers configured.</div>';
    }
    return servers;
  } catch { return []; }
}

export async function refreshConversationsCount() {
  try {
    const data = await api('GET', '/api/conversations');
    const list = data.conversations || [];
    if ($('navConvBadge')) $('navConvBadge').textContent = String(list.length);
  } catch { /* offline */ }
}

export function initApp({ onStatus = null, getIncognito = null, onApprovalAction = null } = {}) {
  statusCallback = onStatus;
  if (typeof getIncognito === 'function') incognitoGetter = getIncognito;
  if (typeof onApprovalAction === 'function') setApprovalHandler(onApprovalAction);

  // Mount shared reusable layout components
  mountHeader();
  mountSidebar();
  mountInspector();

  // Wire navigation, drawers, and workspace switcher
  initNavigation({ onWorkspaceSwitched: () => refreshStatus() });

  // Render persisted session logs & tool activity
  renderSessionLog();
  renderInspectorTools();

  // Initial data sync & background polling
  refreshStatus();
  refreshMetrics();
  refreshInspectorMcp();
  refreshApprovals();
  refreshConversationsCount();

  setInterval(refreshStatus, 6000);
  setInterval(refreshMetrics, 3000);
  setInterval(refreshInspectorMcp, 10000);
  setInterval(refreshApprovals, 5000);
  setInterval(refreshConversationsCount, 12000);
}
