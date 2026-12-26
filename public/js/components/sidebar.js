import { $ } from '../services/api.js';
import { getPageUrl, getCurrentPage } from '../core/router.js';

export function mountSidebar(containerId = 'appSidebar') {
  const host = $(containerId);
  if (!host) return;
  const active = getCurrentPage();
  const cls = (p) => `nav-item${active === p ? ' active' : ''}`;

  host.innerHTML = `
  <aside class="sidebar collapsed" id="sidebar">
    <div class="flex items-center justify-between px-2 pb-4 mb-3 border-b border-hairline-subtle">
      <a href="${getPageUrl('chat')}" class="flex items-center gap-2 no-underline">
        <span class="w-5 h-5 rounded-md bg-ink text-white grid place-items-center font-mono text-[11px] font-semibold">V</span>
        <span class="font-semibold text-[14.5px] tracking-[-0.02em] text-ink">Veril</span>
      </a>
      <button class="icon-btn" id="closeSidebarBtn" title="Close">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
      </button>
    </div>

    <div class="mb-4">
      <div class="text-[10.5px] font-semibold tracking-wider text-ink-muted px-2.5 pb-1.5 uppercase">Workspace</div>
      <a href="${getPageUrl('chat')}" class="${cls('chat')}" data-page="chat">
        <span class="nav-item-left">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
          Session
        </span>
      </a>
      <a href="${getPageUrl('conversations')}" class="${cls('conversations')}" data-page="conversations">
        <span class="nav-item-left">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>
          Conversations
        </span>
        <span class="nav-badge" id="navConvBadge">0</span>
      </a>
      <a href="${getPageUrl('projects')}" class="${cls('projects')}" data-page="projects">
        <span class="nav-item-left">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>
          Projects
        </span>
        <span class="nav-badge" id="navProjBadge">0</span>
      </a>
      <a href="${getPageUrl('tasks')}" class="${cls('tasks')}" data-page="tasks">
        <span class="nav-item-left">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><polyline points="9 11 12 14 22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>
          Autonomous Tasks
        </span>
        <span class="nav-badge" id="navTaskBadge">0</span>
      </a>
      <a href="${getPageUrl('activity')}" class="${cls('activity')}" data-page="activity">
        <span class="nav-item-left">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>
          Activity &amp; Alerts
        </span>
      </a>
    </div>

    <div class="mb-4">
      <div class="text-[10.5px] font-semibold tracking-wider text-ink-muted px-2.5 pb-1.5 uppercase">Connectivity</div>
      <a href="${getPageUrl('mcp')}" class="${cls('mcp')}" data-page="mcp">
        <span class="nav-item-left">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 2v6"/><path d="M8 6v4"/><path d="M16 6v4"/><rect x="6" y="10" width="12" height="6" rx="2"/><path d="M12 16v6"/></svg>
          MCP Servers
        </span>
        <span class="nav-badge" id="navMcpBadge">0</span>
      </a>
      <a href="${getPageUrl('integrations')}" class="${cls('integrations')}" data-page="integrations">
        <span class="nav-item-left">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>
          OAuth Integrations
        </span>
      </a>
    </div>

    <div class="mb-4">
      <div class="text-[10.5px] font-semibold tracking-wider text-ink-muted px-2.5 pb-1.5 uppercase">Agent</div>
      <a href="${getPageUrl('skills')}" class="${cls('skills')}" data-page="skills">
        <span class="nav-item-left">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg>
          Skills
        </span>
      </a>
      <a href="${getPageUrl('memory')}" class="${cls('memory')}" data-page="memory">
        <span class="nav-item-left">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3"/><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/></svg>
          Memory
        </span>
      </a>
      <a href="${getPageUrl('email')}" class="${cls('email')}" data-page="email">
        <span class="nav-item-left">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/><polyline points="22,6 12,13 2,6"/></svg>
          Email Automation
        </span>
      </a>
    </div>

    <div class="mt-auto pt-3 border-t border-hairline-subtle">
      <a href="${getPageUrl('approvals')}" class="${cls('approvals')}" data-page="approvals">
        <span class="nav-item-left">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
          Approvals
        </span>
        <span class="nav-badge" id="navApprovalBadge">0</span>
      </a>
      <a href="${getPageUrl('settings')}" class="${cls('settings')}" data-page="settings">
        <span class="nav-item-left">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="3"/><path d="M12 1v4M12 19v4M4.22 4.22l2.83 2.83M16.95 16.95l2.83 2.83M1 12h4M19 12h4M4.22 19.78l2.83-2.83M16.95 7.05l2.83-2.83"/></svg>
          Settings
        </span>
      </a>
    </div>
  </aside>`;
}
