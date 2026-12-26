import { $ } from '../services/api.js';

export function mountInspector(containerId = 'appInspector') {
  const host = $(containerId);
  if (!host) return;
  host.innerHTML = `
  <aside class="inspector collapsed" id="inspector">
    <div class="flex items-center justify-between pb-3.5 mb-4 border-b border-hairline-subtle">
      <span class="text-[12px] font-semibold tracking-wider uppercase text-ink-muted">System &amp; Activity</span>
      <button class="icon-btn" id="closeInspectorBtn" title="Close">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
      </button>
    </div>

    <div class="mb-5 pb-4 border-b border-hairline-subtle" id="inspApprovalsWrap" style="display:none;">
      <div class="flex items-center justify-between text-[11px] font-semibold tracking-wider uppercase text-ink-muted mb-2.5">
        <span>Pending Approvals</span>
        <span class="badge warn" id="inspAprCount">0</span>
      </div>
      <div id="inspApprovalsList"></div>
    </div>

    <div class="mb-5 pb-4 border-b border-hairline-subtle">
      <div class="text-[11px] font-semibold tracking-wider uppercase text-ink-muted mb-2">Workspace</div>
      <div class="kv-row"><span class="k">Directory</span><span class="v" id="inspWorkspace">—</span></div>
      <div class="kv-row"><span class="k">Provider</span><span class="v" id="inspProvider">—</span></div>
      <div class="kv-row"><span class="k">Model</span><span class="v" id="inspModel">—</span></div>
      <div class="kv-row"><span class="k">Tools</span><span class="v" id="inspTools">0</span></div>
      <div class="kv-row"><span class="k">Auto-Email</span><span class="v" id="inspEmail">—</span></div>
      <div class="kv-row"><span class="k">Heartbeat</span><span class="v" id="inspHeartbeat">—</span></div>
    </div>

    <div class="mb-5 pb-4 border-b border-hairline-subtle">
      <div class="text-[11px] font-semibold tracking-wider uppercase text-ink-muted mb-2.5">System</div>
      <div class="mb-2.5">
        <div class="flex justify-between text-[11.5px] text-ink-secondary mb-1 font-mono"><span>CPU</span><span id="cpuVal">0%</span></div>
        <div class="h-1 bg-subtle rounded-full overflow-hidden"><div class="h-full bg-ink rounded-full transition-[width] duration-300" id="cpuBar" style="width:0%"></div></div>
      </div>
      <div class="mb-2.5">
        <div class="flex justify-between text-[11.5px] text-ink-secondary mb-1 font-mono"><span>Memory</span><span id="memVal">0 MB</span></div>
        <div class="h-1 bg-subtle rounded-full overflow-hidden"><div class="h-full bg-ink rounded-full transition-[width] duration-300" id="memBar" style="width:0%"></div></div>
      </div>
      <div class="mb-2.5">
        <div class="flex justify-between text-[11.5px] text-ink-secondary mb-1 font-mono"><span>Context</span><span id="ctxVal">0%</span></div>
        <div class="h-1 bg-subtle rounded-full overflow-hidden"><div class="h-full bg-accent rounded-full transition-[width] duration-300" id="ctxBar" style="width:0%"></div></div>
      </div>
      <div class="kv-row"><span class="k">Today Usage</span><span class="v font-mono text-[11px]" id="usageVal">0 tok · $0.0000</span></div>
    </div>

    <div class="mb-5 pb-4 border-b border-hairline-subtle">
      <div class="flex items-center justify-between text-[11px] font-semibold tracking-wider uppercase text-ink-muted mb-2">
        <span>MCP Servers</span>
        <button class="btn sm ghost" id="inspManageMcp">Manage</button>
      </div>
      <div id="inspMcpList"><div class="list-item-sub">Loading…</div></div>
    </div>

    <div>
      <div class="text-[11px] font-semibold tracking-wider uppercase text-ink-muted mb-2">Recent Tools</div>
      <div id="inspToolActivity"><div class="list-item-sub">No tools executed in this session.</div></div>
    </div>
  </aside>`;
}
