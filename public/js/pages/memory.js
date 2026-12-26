import { $, escapeHtml, api, showFeedback } from '../services/api.js';
import { initApp } from '../core/app.js';

initApp();

// ── Memory Intelligence ─────────────────────────────────────────────────
let memFilterCategory = '';

async function refreshMemory() {
  try {
    const q = $('memSearch').value.trim();
    const params = new URLSearchParams();
    if (q) params.set('q', q);
    if (memFilterCategory) params.set('category', memFilterCategory);
    const data = await api('GET', `/api/memory${params.toString() ? `?${params.toString()}` : ''}`);
    const list = data.memories || [];
    const st = data.stats || {};
    if ($('memStatsLine')) {
      $('memStatsLine').textContent = `${st.active || 0} active · ${st.archived || 0} archived`;
    }
    const el = $('memoryList');
    if (!list.length) {
      el.innerHTML = '<div class="empty-state">No memories match this filter.</div>';
      return;
    }
    el.innerHTML = list.map(m => {
      const confCls = m.confidence === 'VERIFIED' ? 'ok' : (m.confidence === 'STALE' ? 'err' : (m.confidence === 'ASSUMPTION' ? 'warn' : ''));
      const revCount = (m.revisions || []).length;
      return `
      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap;">
          <div style="flex:1;min-width:220px;">
            <div style="display:flex;gap:5px;flex-wrap:wrap;margin-bottom:6px;">
              <span class="badge accent">${escapeHtml(m.category || 'SEMANTIC')}</span>
              <span class="badge ${confCls}">${escapeHtml(m.confidence || 'INFERRED')}</span>
              ${m.key ? `<span class="badge">${escapeHtml(m.key)}</span>` : ''}
              ${m.contradictsId ? `<span class="badge warn">Contradicts ${escapeHtml(m.contradictsId)}</span>` : ''}
            </div>
            <div style="font-size:13.5px;">${escapeHtml(m.content)}</div>
            <div class="list-item-sub" style="margin-top:6px;">
              src: ${escapeHtml(m.provenance || m.source)} · v${m.version || 1}${revCount ? ` (${revCount} rev)` : ''} · ${(m.tags || []).join(', ') || 'no tags'} · ${new Date(m.updatedAt).toLocaleString('id-ID')}
            </div>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button class="btn sm" data-mem-verify="${escapeHtml(m.id)}" title="Mark as VERIFIED">Verify</button>
            <button class="btn sm" data-mem-archive="${escapeHtml(m.id)}">Archive</button>
            <button class="btn sm danger" data-mem-del="${escapeHtml(m.id)}">Delete</button>
          </div>
        </div>
      </div>`;
    }).join('');

    el.querySelectorAll('[data-mem-verify]').forEach(btn => {
      btn.addEventListener('click', async () => {
        await api('PATCH', `/api/memory/${encodeURIComponent(btn.dataset.memVerify)}`, { confidence: 'VERIFIED', reason: 'Verified by user in Web UI' });
        refreshMemory();
      });
    });
    el.querySelectorAll('[data-mem-archive]').forEach(btn => {
      btn.addEventListener('click', async () => {
        await api('POST', `/api/memory/${encodeURIComponent(btn.dataset.memArchive)}/archive`, {});
        refreshMemory();
      });
    });
    el.querySelectorAll('[data-mem-del]').forEach(btn => {
      btn.addEventListener('click', async () => {
        await api('DELETE', `/api/memory/${encodeURIComponent(btn.dataset.memDel)}`);
        refreshMemory();
      });
    });
  } catch { /* offline */ }
}

document.querySelectorAll('#memCatFilters button[data-mem-cat]').forEach(btn => {
  btn.addEventListener('click', () => {
    memFilterCategory = btn.dataset.memCat || '';
    document.querySelectorAll('#memCatFilters button[data-mem-cat]').forEach(b => b.classList.toggle('primary', b === btn));
    refreshMemory();
  });
});

$('memSearch').addEventListener('input', refreshMemory);
$('addMemoryBtn').addEventListener('click', async () => {
  const content = $('memContent').value.trim();
  if (!content) return showFeedback('memFeedback', 'Content is required.', 'err');
  try {
    await api('POST', '/api/memory', {
      category: $('memCategory')?.value || 'SEMANTIC',
      confidence: $('memConfidence')?.value || 'VERIFIED',
      key: $('memKey').value.trim(),
      content,
      tags: $('memTags').value.split(',').map(s => s.trim()).filter(Boolean),
    });
    $('memKey').value = '';
    $('memTags').value = '';
    $('memContent').value = '';
    showFeedback('memFeedback', 'Memory saved.', 'ok');
    refreshMemory();
  } catch (err) {
    showFeedback('memFeedback', err.message, 'err');
  }
});

if ($('memConsolidateBtn')) {
  $('memConsolidateBtn').addEventListener('click', async () => {
    const res = await api('POST', '/api/memory/consolidate', {});
    showFeedback('memFeedback', `Consolidated: ${res.mergedCount} merged duplicate(s), ${res.consolidatedCount} procedural pattern(s) created.`, 'ok');
    refreshMemory();
  });
}
if ($('memMaintainBtn')) {
  $('memMaintainBtn').addEventListener('click', async () => {
    const res = await api('POST', '/api/memory/maintenance', {});
    showFeedback('memFeedback', `Maintenance done: ${res.expiredCount} expired/archived, ${res.mergedCount} merged, ${res.consolidatedCount} consolidated.`, 'ok');
    refreshMemory();
  });
}


refreshMemory();
