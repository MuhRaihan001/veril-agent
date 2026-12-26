import { $, escapeHtml, api } from '../services/api.js';
import { navigateTo } from '../core/router.js';
import { pushEvent } from '../core/state.js';
import { providerIconSvg } from './icons.js';

let cachedSummary = null;

export function updateComposerModelPill(provider, model) {
  const iconEl = $('composerModelIcon');
  const nameEl = $('composerModel');
  const tierEl = $('composerModelTier');
  if (!nameEl) return;
  if (!provider || !model) {
    if (iconEl) iconEl.innerHTML = providerIconSvg('');
    nameEl.textContent = 'Select model';
    if (tierEl) tierEl.textContent = '';
    return;
  }
  const cat = (cachedSummary?.catalog || []).find(
    m => m.provider === provider && m.id.toLowerCase() === String(model).toLowerCase()
  );
  if (iconEl) iconEl.innerHTML = providerIconSvg(provider, 14);
  nameEl.textContent = cat ? cat.label : model;
  if (tierEl) tierEl.textContent = cat?.tier || provider;
}

export function initModelSwitcher({ onSwitched = null } = {}) {
  const closeMenu = () => {
    $('modelSwitcherMenu')?.classList.remove('show');
    $('modelSwitcherBtn')?.classList.remove('open');
    $('msCustomBox')?.classList.remove('show');
  };

  const switchModelNow = async (provider, model) => {
    try {
      const res = await api('POST', '/api/config/switch-model', { provider, model });
      cachedSummary = res.summary;
      renderMenu(res.summary);
      updateComposerModelPill(res.provider, res.model);
      closeMenu();
      pushEvent(`Switched model → ${res.provider} / ${res.model}`);
      if (typeof onSwitched === 'function') onSwitched(res);
    } catch (err) {
      pushEvent(`Switch model failed: ${err.message}`, 'err');
      alert(err.message);
    }
  };

  const renderMenu = (data) => {
    const listEl = $('msModelList');
    if (!listEl || !data) return;
    const catalog = data.catalog || [];
    listEl.innerHTML = catalog.map(m => {
      let statusPill = '';
      if (m.cooldownRemainingSec > 0 && m.readyKeyCount === 0) {
        statusPill = `<span class="ms-pill-tag warn">Cooldown ${m.cooldownRemainingSec}s</span>`;
      } else if (m.configured) {
        statusPill = m.keyCount > 1
          ? `<span class="ms-pill-tag ok">${m.readyKeyCount}/${m.keyCount} keys</span>`
          : (m.badge ? `<span class="ms-pill-tag">${escapeHtml(m.badge)}</span>` : '');
      } else {
        statusPill = '<span class="ms-pill-tag">No key</span>';
      }

      const rightIcon = m.isActive
        ? '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#2563EB" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" class="shrink-0"><polyline points="20 6 9 17 4 12"/></svg>'
        : '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="opacity-35 shrink-0"><polyline points="9 18 15 12 9 6"/></svg>';

      return `
        <button type="button" class="ms-item ${m.isActive ? 'active' : ''} ${m.configured ? '' : 'unconfigured'}" data-ms-provider="${escapeHtml(m.provider)}" data-ms-model="${escapeHtml(m.id)}" title="${escapeHtml(m.id)} — ${escapeHtml(m.description || '')}">
          <span class="ms-item-left">
            <span class="inline-flex items-center shrink-0">${providerIconSvg(m.provider, 13)}</span>
            <span class="ms-item-name">${escapeHtml(m.label)}</span>
            <span class="ms-item-tier">${escapeHtml(m.tier || m.provider)}</span>
            ${statusPill}
          </span>
          ${rightIcon}
        </button>`;
    }).join('');

    listEl.querySelectorAll('[data-ms-model]').forEach(btn => {
      btn.addEventListener('click', () => switchModelNow(btn.dataset.msProvider, btn.dataset.msModel));
    });

    const totalKeys = (data.providers || []).reduce((acc, p) => acc + (p.keyCount || 0), 0);
    const readyKeys = (data.providers || []).reduce((acc, p) => acc + (p.readyKeyCount || 0), 0);
    const configuredProvs = (data.providers || []).filter(p => p.hasApiKey).length;
    if ($('msFooterTitle')) $('msFooterTitle').textContent = data.autoFailover !== false ? 'Auto-Failover: ON' : 'Auto-Failover: OFF';
    if ($('msFooterSub')) $('msFooterSub').textContent = `${readyKeys}/${totalKeys} API key(s) ready · ${configuredProvs} provider(s)`;
  };

  const load = async () => {
    try {
      const data = await api('GET', '/api/config/providers');
      cachedSummary = data;
      renderMenu(data);
      updateComposerModelPill(data.currentProvider, data.currentModel);
    } catch { /* offline */ }
  };

  $('modelSwitcherBtn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    const menu = $('modelSwitcherMenu');
    if (!menu) return;
    if (menu.classList.contains('show')) {
      closeMenu();
    } else {
      menu.classList.add('show');
      $('modelSwitcherBtn').classList.add('open');
      load();
    }
  });

  $('msRefreshBtn')?.addEventListener('click', (e) => { e.stopPropagation(); load(); });
  $('msManageKeysBtn')?.addEventListener('click', () => { closeMenu(); navigateTo('settings'); });

  $('msCustomToggleBtn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    const box = $('msCustomBox');
    if (!box) return;
    box.classList.toggle('show');
    if (box.classList.contains('show')) {
      if (cachedSummary?.currentProvider && $('msCustomProvider')) {
        $('msCustomProvider').value = cachedSummary.currentProvider;
      }
      $('msCustomModelInput')?.focus();
    }
  });

  $('msCustomApplyBtn')?.addEventListener('click', async () => {
    const provider = $('msCustomProvider')?.value;
    const model = $('msCustomModelInput')?.value.trim();
    if (!model) return;
    $('msCustomModelInput').value = '';
    await switchModelNow(provider, model);
  });

  $('msCustomModelInput')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); $('msCustomApplyBtn')?.click(); }
  });

  document.addEventListener('click', (e) => {
    const wrap = $('modelSwitcherWrap');
    if (wrap && !wrap.contains(e.target)) closeMenu();
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); });

  load();
  return { load, closeMenu, updateComposerModelPill };
}
