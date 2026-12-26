import { $, escapeHtml, api, showFeedback, withBusy } from '../services/api.js';
import { initApp, refreshStatus } from '../core/app.js';
import { providerIconSvg } from '../components/icons.js';

initApp();

async function refreshBackgroundSettings() {
  const chk = $('cfgAutoStartBoot');
  const badge = $('autoStartBadge');
  if (!chk) return;
  try {
    const st = await api('GET', '/api/daemon/background');
    chk.checked = Boolean(st.autoStartOnBoot);
    if (badge) {
      badge.className = st.autoStartOnBoot ? 'badge ok' : 'badge';
      badge.textContent = st.autoStartOnBoot ? 'Auto-start: ON' : 'Auto-start: OFF';
    }
  } catch { /* offline */ }
}

if ($('cfgAutoStartBoot')) {
  $('cfgAutoStartBoot').addEventListener('change', async () => {
    const enabled = $('cfgAutoStartBoot').checked;
    try {
      await api('POST', '/api/daemon/autostart', { enabled });
      showFeedback('autoStartFeedback', enabled
        ? 'Auto-start on Windows boot enabled (hidden background launcher installed).'
        : 'Auto-start on Windows boot disabled.', 'ok');
      refreshBackgroundSettings();
    } catch (err) {
      $('cfgAutoStartBoot').checked = !enabled;
      showFeedback('autoStartFeedback', err.message, 'err');
    }
  });
}


// ── Multi-Provider Keys (Minimalist Tabbed Pool) & Auto-Failover ────────
let activeKeyTab = null;

async function refreshProviderKeys() {
  const grid = $('providerKeysGrid');
  if (!grid) return;
  try {
    const data = await api('GET', '/api/config/providers');
const chk = $('cfgAutoFailover');
    const badge = $('failoverStatusBadge');
    if (chk) chk.checked = data.autoFailover !== false;
    if (badge) {
      badge.className = data.autoFailover !== false ? 'badge ok' : 'badge';
      badge.textContent = data.autoFailover !== false ? 'ON' : 'OFF';
    }

    const list = data.providers || [];
    if (!activeKeyTab || !list.some(p => p.provider === activeKeyTab)) {
      activeKeyTab = data.currentProvider || list[0]?.provider || 'gemini';
    }

    const provLabel = (p) => ({ gemini: 'Gemini', claude: 'Claude', openai: 'OpenAI' }[p] || p);

    const tabsHtml = `
      <div class="prov-tabs">
        ${list.map(p => {
          const isSel = p.provider === activeKeyTab;
          const dot = p.isCurrent ? '<span class="w-1.5 h-1.5 rounded-full bg-accent"></span>' : '';
          return `
            <button type="button" class="prov-tab ${isSel ? 'active' : ''}" data-prov-tab="${escapeHtml(p.provider)}">
              ${providerIconSvg(p.provider, 13)}
              <span>${escapeHtml(provLabel(p.provider))}</span>
              ${dot}
              <span class="prov-tab-count">${p.keyCount || 0}</span>
            </button>`;
        }).join('')}
      </div>`;

    const panelsHtml = list.map(p => {
      const isSel = p.provider === activeKeyTab;
      const keys = p.keys || [];
      const keyRowsHtml = keys.map((k, idx) => {
        const stDot = k.cooldownRemainingSec > 0
          ? `<span class="text-[10.5px] font-mono text-warning">${k.cooldownRemainingSec}s</span>`
          : `<span class="w-1.5 h-1.5 rounded-full bg-emerald-500" title="Ready"></span>`;
        return `
          <div class="key-pool-row">
            <div class="flex items-center gap-2 min-w-0">
              <span class="mono text-[10.5px] text-ink-muted">#${idx + 1}</span>
              <span class="mono text-[11.5px] text-ink truncate">${escapeHtml(k.masked)}</span>
              ${stDot}
            </div>
            <div class="key-pool-actions">
              <button type="button" class="key-mini-btn" title="Move up" data-key-act="reorder" data-key-prov="${escapeHtml(p.provider)}" data-key-idx="${idx}" data-key-to="${idx - 1}" ${idx === 0 ? 'disabled' : ''}>↑</button>
              <button type="button" class="key-mini-btn" title="Move down" data-key-act="reorder" data-key-prov="${escapeHtml(p.provider)}" data-key-idx="${idx}" data-key-to="${idx + 1}" ${idx === keys.length - 1 ? 'disabled' : ''}>↓</button>
              <button type="button" class="key-mini-btn del" title="Remove" data-key-act="remove" data-key-prov="${escapeHtml(p.provider)}" data-key-idx="${idx}">×</button>
            </div>
          </div>`;
      }).join('');

      const activeBtnHtml = p.isCurrent
        ? `<span class="badge accent shrink-0">Active</span>`
        : `<button type="button" class="btn sm shrink-0" data-prov-activate="${escapeHtml(p.provider)}">Set Active</button>`;

      const modelFields = p.provider === 'openai'
        ? `<div class="grid grid-cols-2 gap-2">
             <div>
               <label class="block text-[11px] font-medium text-ink-muted mb-1">Model</label>
               <div class="flex items-center gap-1.5">
                 <input class="flex-1 min-w-0 bg-surface border border-hairline rounded-lg text-ink px-2.5 py-1.5 mono text-[12px] outline-none focus:border-accent" data-prov-model="openai" value="${escapeHtml(p.model || p.defaultModel || '')}" placeholder="${escapeHtml(p.defaultModel || '')}">
                 ${activeBtnHtml}
               </div>
             </div>
             <div>
               <label class="block text-[11px] font-medium text-ink-muted mb-1">Base URL (optional)</label>
               <input class="w-full bg-surface border border-hairline rounded-lg text-ink px-2.5 py-1.5 mono text-[12px] outline-none focus:border-accent" data-prov-baseurl="openai" value="${escapeHtml(p.baseURL || '')}" placeholder="http://localhost:11434/v1">
             </div>
           </div>`
        : `<div>
             <label class="block text-[11px] font-medium text-ink-muted mb-1">Model</label>
             <div class="flex items-center gap-1.5">
               <input class="flex-1 min-w-0 bg-surface border border-hairline rounded-lg text-ink px-2.5 py-1.5 mono text-[12px] outline-none focus:border-accent" data-prov-model="${escapeHtml(p.provider)}" value="${escapeHtml(p.model || p.defaultModel || '')}" placeholder="${escapeHtml(p.defaultModel || '')}">
               ${activeBtnHtml}
             </div>
           </div>`;

      return `
        <div class="${isSel ? 'flex' : 'hidden'} flex-col gap-2.5 pt-1" data-prov-panel="${escapeHtml(p.provider)}">
          ${modelFields}
          <div>
            <label class="block text-[11px] font-medium text-ink-muted mb-1">API Keys (${keys.length})</label>
            ${keys.length ? `<div class="flex flex-col gap-1 mb-1.5">${keyRowsHtml}</div>` : ''}
            <div class="flex items-center gap-1.5">
              <input class="flex-1 min-w-0 bg-surface border border-hairline rounded-lg text-ink px-2.5 py-1.5 mono text-[12px] outline-none focus:border-accent" type="password" data-prov-add-key="${escapeHtml(p.provider)}" placeholder="Add API key (or comma-separated)…">
              <button type="button" class="btn sm" data-prov-add-btn="${escapeHtml(p.provider)}">+ Add</button>
            </div>
          </div>
        </div>`;
    }).join('');

    grid.innerHTML = tabsHtml + panelsHtml;

    // Wire "Set Active" button inside each provider tab
    grid.querySelectorAll('[data-prov-activate]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const provider = btn.dataset.provActivate;
        const modelInput = grid.querySelector(`[data-prov-model="${provider}"]`);
        const model = (modelInput?.value || '').trim();
        try {
          const res = await api('POST', '/api/config/switch-model', { provider, model });
          showFeedback('cfgProvidersFeedback', `Active provider set to ${res.provider} (${res.model}).`, 'ok');
          refreshProviderKeys();
          refreshStatus();
        } catch (err) {
          showFeedback('cfgProvidersFeedback', err.message, 'err');
        }
      });
    });

    // Wire provider tab switching
    grid.querySelectorAll('[data-prov-tab]').forEach(tab => {
      tab.addEventListener('click', () => {
        activeKeyTab = tab.dataset.provTab;
        grid.querySelectorAll('[data-prov-tab]').forEach(t => t.classList.toggle('active', t.dataset.provTab === activeKeyTab));
        grid.querySelectorAll('[data-prov-panel]').forEach(panel => {
          const show = panel.dataset.provPanel === activeKeyTab;
          panel.classList.toggle('flex', show);
          panel.classList.toggle('hidden', !show);
        });
      });
    });

    // Wire per-key reorder/remove buttons
    grid.querySelectorAll('[data-key-act]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const provider = btn.dataset.keyProv;
        const action = btn.dataset.keyAct;
        const index = Number(btn.dataset.keyIdx);
        const toIndex = btn.dataset.keyTo !== undefined ? Number(btn.dataset.keyTo) : undefined;
        try {
          await api('POST', '/api/config/keys', { provider, action, index, toIndex });
          showFeedback('cfgProvidersFeedback', `${provider} key pool updated.`, 'ok');
          refreshProviderKeys();
          refreshStatus();
        } catch (err) {
          showFeedback('cfgProvidersFeedback', err.message, 'err');
        }
      });
    });

    // Wire per-provider "+ Add" key button & Enter key
    grid.querySelectorAll('[data-prov-add-btn]').forEach(btn => {
      const provider = btn.dataset.provAddBtn;
      const input = grid.querySelector(`[data-prov-add-key="${provider}"]`);
      const doAdd = async () => {
        const val = (input?.value || '').trim();
        if (!val) return;
        try {
          const res = await api('POST', '/api/config/keys', { provider, action: 'add', apiKey: val });
          if (input) input.value = '';
          showFeedback('cfgProvidersFeedback', `Added key to ${provider} (${res.keyCount} total).`, 'ok');
          refreshProviderKeys();
          refreshStatus();
        } catch (err) {
          showFeedback('cfgProvidersFeedback', err.message, 'err');
        }
      };
      btn.addEventListener('click', doAdd);
      input?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); doAdd(); }
      });
    });
  } catch { /* offline */ }
}

if ($('cfgSaveProvidersBtn')) {
  $('cfgSaveProvidersBtn').addEventListener('click', withBusy($('cfgSaveProvidersBtn'), 'Saving…', async () => {
    try {
      const providers = {};
      document.querySelectorAll('[data-prov-model]').forEach(el => {
        const p = el.dataset.provModel;
        providers[p] = providers[p] || {};
        providers[p].model = el.value.trim();
      });
      document.querySelectorAll('[data-prov-add-key]').forEach(el => {
        const p = el.dataset.provAddKey;
        if (el.value.trim()) {
          providers[p] = providers[p] || {};
          providers[p].addApiKey = el.value.trim();
        }
      });
      const baseEl = document.querySelector('[data-prov-baseurl="openai"]');
      if (baseEl) {
        providers.openai = providers.openai || {};
        providers.openai.baseURL = baseEl.value.trim();
      }
      const autoFailover = Boolean($('cfgAutoFailover')?.checked);
      await api('POST', '/api/config', { providers, autoFailover });
      showFeedback('cfgProvidersFeedback', 'Provider settings & auto-failover saved.', 'ok');
      refreshProviderKeys();
      refreshStatus();
    } catch (err) {
      showFeedback('cfgProvidersFeedback', err.message, 'err');
    }
  }));
}

if ($('cfgResetCooldownBtn')) {
  $('cfgResetCooldownBtn').addEventListener('click', async () => {
    await api('POST', '/api/config', { resetCooldowns: true });
    showFeedback('cfgProvidersFeedback', 'All token & provider cooldowns cleared.', 'ok');
    refreshProviderKeys();
  });
}

refreshProviderKeys();
refreshBackgroundSettings();
