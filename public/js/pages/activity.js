import { $, escapeHtml, api } from '../services/api.js';
import { initApp } from '../core/app.js';
import { renderSessionLog } from '../core/state.js';

initApp();

async function refreshDaemonLogs() {
  const listEl = $('daemonLogsList');
  const summaryEl = $('daemonEmailSummary');
  if (!listEl) return;
  try {
    const tag = $('daemonLogTagFilter')?.value || '';
    const q = tag ? `?limit=120&tag=${encodeURIComponent(tag)}` : '?limit=120';
    const data = await api('GET', `/api/daemon/logs${q}`);
    const st = data.status || {};
    const ec = st.lastEmailCheck;
    if (summaryEl) {
      const mode = st.emailTriageMode || 'off';
      if (ec) {
        const t = new Date(ec.ts).toLocaleTimeString('id-ID', { hour12: false });
        summaryEl.textContent = ec.error
          ? `Email [${mode}] · Last check ${t} (${ec.reason}) · ERROR: ${ec.error}`
          : `Email [${mode}] · Last check ${t} (${ec.reason}, ${ec.durationMs}ms) · ${ec.checked} unread, ${ec.newEmails} new, ${ec.importantCount} important, ${ec.ignoredCount} ignored`;
      } else {
        summaryEl.textContent = `Email [${mode}] · Heartbeat: ${st.heartbeatActive ? 'ON' : 'OFF'} · Schedules: ${(st.schedules || []).length} · No email check recorded yet`;
      }
    }
    const logs = data.logs || [];
    if (!logs.length) {
      listEl.innerHTML = '<div class="empty-state">No daemon debug logs yet.</div>';
      return;
    }
    listEl.innerHTML = logs.map(e => {
      const cls = e.level === 'err' ? 'badge err' : (e.level === 'warn' ? 'badge warn' : (e.level === 'ok' ? 'badge ok' : 'badge'));
      const detail = e.detail ? ` <span style="color:var(--text-muted);">${escapeHtml(typeof e.detail === 'string' ? e.detail : JSON.stringify(e.detail))}</span>` : '';
      return `<div class="kv-row" style="align-items:flex-start;"><span style="color:var(--text-muted);white-space:nowrap;">${escapeHtml(e.time || '')}</span><span class="${cls}" style="margin:0 8px;flex-shrink:0;">${escapeHtml(e.tag)}</span><span style="flex:1;word-break:break-word;">${escapeHtml(e.message)}${detail}</span></div>`;
    }).join('');
  } catch (err) {
    listEl.innerHTML = `<div class="feedback show err">${escapeHtml(err.message)}</div>`;
  }
}

if ($('daemonLogTagFilter')) $('daemonLogTagFilter').addEventListener('change', refreshDaemonLogs);
if ($('refreshDaemonLogsBtn')) $('refreshDaemonLogsBtn').addEventListener('click', refreshDaemonLogs);
if ($('clearDaemonLogsBtn')) {
  $('clearDaemonLogsBtn').addEventListener('click', async () => {
    await api('DELETE', '/api/daemon/logs');
    refreshDaemonLogs();
  });
}

async function refreshActivity() {
  refreshDaemonLogs();
  try {
    const data = await api('GET', '/api/notifications?limit=30');
    const items = data.notifications || [];
    $('notificationsList').innerHTML = items.length
      ? items.map(n => `
          <div class="list-item" style="cursor:default;">
            <div class="list-item-top">
              <strong>${escapeHtml(n.title)}</strong>
              <span class="badge ${n.level === 'error' ? 'err' : (n.level === 'warning' ? 'warn' : 'ok')}">${escapeHtml((n.delivered || []).join(', '))}</span>
            </div>
            <div style="margin-top:4px;font-size:12.5px;color:var(--text-secondary);white-space:pre-wrap;">${escapeHtml(n.message)}</div>
            <div class="list-item-sub">${new Date(n.ts).toLocaleString('id-ID')}</div>
          </div>`).join('')
      : '<div class="empty-state">No notifications yet.</div>';
  } catch { /* offline */ }
  renderSessionLog();
}
$('refreshActivityBtn')?.addEventListener('click', refreshActivity);

refreshActivity();
