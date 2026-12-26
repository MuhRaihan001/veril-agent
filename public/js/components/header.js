import { $ } from '../services/api.js';
import { getPageUrl } from '../core/router.js';

export function mountHeader(containerId = 'appHeader') {
  const host = $(containerId);
  if (!host) return;
  host.innerHTML = `
  <header class="h-[52px] shrink-0 flex items-center justify-between px-4 md:px-6 bg-surface/90 border-b border-hairline-subtle z-20">
    <div class="flex items-center gap-3 min-w-0">
      <button class="icon-btn" id="toggleSidebarBtn" title="Navigation">
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><line x1="4" y1="7" x2="20" y2="7"/><line x1="4" y1="12" x2="15" y2="12"/><line x1="4" y1="17" x2="20" y2="17"/></svg>
      </button>
      <a href="${getPageUrl('chat')}" class="flex items-center gap-2 select-none no-underline">
        <span class="w-5 h-5 rounded-md bg-ink text-white grid place-items-center font-mono text-[11px] font-semibold">V</span>
        <span class="font-semibold text-[14.5px] tracking-[-0.02em] text-ink">Veril</span>
      </a>
      <span class="text-slate-300 select-none">/</span>
      <span class="text-[13px] text-ink-secondary truncate" id="activeViewTitle">Workspace</span>
    </div>

    <div class="flex items-center gap-2 min-w-0">
      <span class="hidden" id="modePill">AGENT</span>
      <span class="hidden" id="statusText">Connecting</span>
      <button class="hidden" id="openSettingsBtn" aria-hidden="true"></button>

      <button class="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11.5px] font-mono bg-subtle text-ink-secondary hover:bg-subtle-hover hover:text-ink border border-hairline-subtle cursor-pointer transition-colors max-w-[260px]" id="workspaceTopPill" title="Active workspace — click to switch">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="shrink-0 opacity-75"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>
        <span id="workspaceTopPillText" class="truncate">—</span>
      </button>

      <button class="pill incognito" id="incognitoTopPill" style="display:none;" title="Incognito Mode active — click to exit">
        <span class="dot incognito"></span><span>Incognito · Not saved</span>
      </button>

      <button class="pill warn" id="approvalTopBtn" style="display:none;" title="Pending approvals">
        <span class="dot warn"></span><span id="approvalTopCount">0</span> approval
      </button>

      <button class="icon-btn" id="toggleInspectorBtn" title="System &amp; Activity">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><line x1="15" y1="4" x2="15" y2="20"/></svg>
      </button>
    </div>
  </header>`;
}
