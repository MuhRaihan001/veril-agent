import { $, api } from '../services/api.js';
import { navigateTo, PAGES, getCurrentPage } from './router.js';
import { getLastWorkspacePath, setLastWorkspacePath, pushEvent } from './state.js';

export function renderWorkspaceInfo(ws) {
  if (!ws || !ws.path) return;
  const short = ws.short || ws.path;
  if ($('workspaceTopPillText')) $('workspaceTopPillText').textContent = short;
  if ($('workspaceTopPill')) $('workspaceTopPill').title = `${ws.path} — click to switch workspace`;
  if ($('welcomeWorkspace')) {
    $('welcomeWorkspace').textContent = short;
    $('welcomeWorkspace').title = ws.path;
  }
  if ($('inspWorkspace')) {
    $('inspWorkspace').textContent = short;
    $('inspWorkspace').title = ws.path;
  }
  const prev = getLastWorkspacePath();
  if (prev && prev !== ws.path) {
    pushEvent(`Workspace switched → ${short}`);
  }
  setLastWorkspacePath(ws.path);
}

export function initNavigation({ onWorkspaceSwitched = null } = {}) {
  const page = getCurrentPage();
  const title = PAGES[page]?.title || 'Workspace';
  if ($('activeViewTitle')) $('activeViewTitle').textContent = title;

  document.querySelectorAll('.nav-item[data-page]').forEach(el => {
    el.classList.toggle('active', el.dataset.page === page);
  });

  const sidebar = $('sidebar');
  const inspector = $('inspector');
  const backdrop = $('drawerBackdrop');

  sidebar?.classList.add('collapsed');
  inspector?.classList.add('collapsed');

  const syncBackdrop = () => {
    if (!backdrop) return;
    const anyOpen = (sidebar && !sidebar.classList.contains('collapsed'))
      || (inspector && !inspector.classList.contains('collapsed'));
    backdrop.classList.toggle('show', Boolean(anyOpen));
  };

  const closeDrawers = () => {
    sidebar?.classList.add('collapsed');
    inspector?.classList.add('collapsed');
    syncBackdrop();
  };

  $('toggleSidebarBtn')?.addEventListener('click', () => {
    const willOpen = sidebar?.classList.contains('collapsed');
    inspector?.classList.add('collapsed');
    sidebar?.classList.toggle('collapsed', !willOpen);
    syncBackdrop();
  });

  $('toggleInspectorBtn')?.addEventListener('click', () => {
    const willOpen = inspector?.classList.contains('collapsed');
    sidebar?.classList.add('collapsed');
    inspector?.classList.toggle('collapsed', !willOpen);
    syncBackdrop();
  });

  $('closeSidebarBtn')?.addEventListener('click', closeDrawers);
  $('closeInspectorBtn')?.addEventListener('click', closeDrawers);
  backdrop?.addEventListener('click', closeDrawers);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDrawers(); });

  $('openSettingsBtn')?.addEventListener('click', () => navigateTo('settings'));
  $('approvalTopBtn')?.addEventListener('click', () => navigateTo('approvals'));
  $('inspManageMcp')?.addEventListener('click', () => navigateTo('mcp'));

  $('workspaceTopPill')?.addEventListener('click', async () => {
    const target = prompt('Switch active workspace (folder path or project name):', getLastWorkspacePath() || '');
    if (!target || !target.trim()) return;
    try {
      const res = await api('POST', '/api/workspace', { target: target.trim() });
      if (res.workspace) renderWorkspaceInfo(res.workspace);
      if (typeof onWorkspaceSwitched === 'function') onWorkspaceSwitched(res);
    } catch (err) {
      pushEvent(`Workspace switch failed: ${err.message}`, 'err');
      alert(err.message);
    }
  });
}
