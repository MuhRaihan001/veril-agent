import { $, escapeHtml } from '../services/api.js';

const EVENTS_STORAGE_KEY = 'veril-session-events';
const TOOLS_STORAGE_KEY = 'veril-recent-tools';

function readJson(key, fallback) {
  try { return JSON.parse(sessionStorage.getItem(key) || 'null') ?? fallback; } catch { return fallback; }
}

function writeJson(key, val) {
  try { sessionStorage.setItem(key, JSON.stringify(val)); } catch { /* ignore */ }
}

const sessionEvents = readJson(EVENTS_STORAGE_KEY, []);
const recentToolActivity = readJson(TOOLS_STORAGE_KEY, []);
let lastWorkspacePath = '';

export function getLastWorkspacePath() {
  return lastWorkspacePath;
}

export function setLastWorkspacePath(p) {
  lastWorkspacePath = String(p || '');
}

export function getSessionEvents() {
  return sessionEvents;
}

export function pushEvent(msg, level = 'info') {
  sessionEvents.unshift({
    ts: new Date().toLocaleTimeString('id-ID', { hour12: false }),
    msg,
    level,
  });
  if (sessionEvents.length > 60) sessionEvents.pop();
  writeJson(EVENTS_STORAGE_KEY, sessionEvents);
  renderSessionLog();
}

export function renderSessionLog() {
  const el = $('sessionLogList');
  if (!el) return;
  if (!sessionEvents.length) {
    el.innerHTML = '<div class="empty-state">No events recorded yet.</div>';
    return;
  }
  el.innerHTML = sessionEvents.map(e => {
    const cls = e.level === 'err' ? 'badge err' : (e.level === 'warn' ? 'badge warn' : 'badge');
    return `<div class="kv-row"><span class="mono" style="color:var(--text-muted);font-size:11px;">${escapeHtml(e.ts)}</span><span style="flex:1;margin:0 10px;font-size:12.5px;">${escapeHtml(e.msg)}</span><span class="${cls}">${escapeHtml(e.level)}</span></div>`;
  }).join('');
}

export function recordToolActivity(tc) {
  recentToolActivity.unshift({
    name: tc.name,
    ok: Boolean(tc.ok),
    pendingApproval: Boolean(tc.pendingApproval),
    ts: new Date().toLocaleTimeString('id-ID', { hour12: false }),
  });
  if (recentToolActivity.length > 15) recentToolActivity.pop();
  writeJson(TOOLS_STORAGE_KEY, recentToolActivity);
  renderInspectorTools();
}

export function renderInspectorTools() {
  const el = $('inspToolActivity');
  if (!el) return;
  if (!recentToolActivity.length) {
    el.innerHTML = '<div class="list-item-sub">No tools executed in this session.</div>';
    return;
  }
  el.innerHTML = recentToolActivity.slice(0, 8).map(t => {
    const badge = t.pendingApproval ? '<span class="badge warn">Approval</span>'
      : (t.ok ? '<span class="badge ok">OK</span>' : '<span class="badge err">Err</span>');
    return `<div class="kv-row"><span class="k mono" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:170px;">${escapeHtml(t.name)}</span>${badge}</div>`;
  }).join('');
}
