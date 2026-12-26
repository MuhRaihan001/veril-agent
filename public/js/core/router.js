export const PAGES = {
  chat:          { path: '/',              title: 'Workspace' },
  conversations: { path: '/conversations', title: 'Conversations' },
  projects:      { path: '/projects',      title: 'Projects' },
  tasks:         { path: '/tasks',         title: 'Autonomous Tasks' },
  activity:      { path: '/activity',      title: 'Activity & Alerts' },
  mcp:           { path: '/mcp',           title: 'MCP Servers' },
  integrations:  { path: '/integrations',  title: 'OAuth 2.0 Integrations' },
  skills:        { path: '/skills',        title: 'Skills' },
  memory:        { path: '/memory',        title: 'Persistent Memory' },
  email:         { path: '/email',         title: 'Email Automation' },
  approvals:     { path: '/approvals',     title: 'Pending Approvals' },
  settings:      { path: '/settings',      title: 'Settings' },
};

export function getPageUrl(pageName, params = null) {
  const entry = PAGES[pageName] || PAGES.chat;
  if (!params) return entry.path;
  if (typeof params === 'string') {
    return params.startsWith('?') ? `${entry.path}${params}` : `${entry.path}?${params}`;
  }
  const qs = new URLSearchParams(params).toString();
  return qs ? `${entry.path}?${qs}` : entry.path;
}

export function navigateTo(pageName, params = null) {
  window.location.href = getPageUrl(pageName, params);
}

export function getCurrentPage() {
  const attr = document.body?.dataset?.page;
  if (attr && PAGES[attr]) return attr;
  const m = window.location.pathname.match(/\/pages\/([a-z0-9_-]+)\.html/i);
  if (m && PAGES[m[1]]) return m[1];
  return 'chat';
}

export function getQueryParam(key) {
  return new URLSearchParams(window.location.search).get(key);
}
