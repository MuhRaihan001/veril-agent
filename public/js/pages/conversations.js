import { $, escapeHtml, api } from '../services/api.js';
import { initApp } from '../core/app.js';
import { navigateTo } from '../core/router.js';

initApp();

let cachedConversations = [];
let activeConvId = null;

function renderConversationsList() {
  const q = ($('convSearch').value || '').toLowerCase().trim();
  const list = cachedConversations.filter(c => !q || (c.title || '').toLowerCase().includes(q));
  const el = $('conversationsList');
  if (!list.length) {
    el.innerHTML = '<div class="empty-state">No saved conversations found. Start chatting in CLI or Web and it will appear here automatically.</div>';
    return;
  }
  el.innerHTML = list.map(c => {
    const isAct = c.id === activeConvId;
    const dt = c.updatedAt ? new Date(c.updatedAt).toLocaleString('id-ID') : '—';
    return `
      <div class="list-item ${isAct ? 'selected' : ''}" data-conv-load="${escapeHtml(c.id)}">
        <div class="list-item-top">
          <div>
            <strong style="font-size:13.5px;">${escapeHtml(c.title || 'Untitled conversation')}</strong>
            ${isAct ? ' <span class="badge accent">Active</span>' : ''}
          </div>
          <span class="badge">${c.messageCount || 0} msgs</span>
        </div>
        <div class="list-item-sub">Updated ${escapeHtml(dt)} · ID: ${escapeHtml(c.id)}</div>
        <div style="margin-top:8px;display:flex;gap:6px;">
          <button class="btn sm primary" data-conv-open="${escapeHtml(c.id)}">Load &amp; Continue</button>
          <button class="btn sm" data-conv-rename="${escapeHtml(c.id)}">Rename</button>
          <button class="btn sm danger" data-conv-del="${escapeHtml(c.id)}">Delete</button>
        </div>
      </div>`;
  }).join('');

  el.querySelectorAll('[data-conv-open]').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      navigateTo('chat', { conv: btn.dataset.convOpen });
    });
  });
  el.querySelectorAll('[data-conv-load]').forEach(card => {
    card.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      navigateTo('chat', { conv: card.dataset.convLoad });
    });
  });
  el.querySelectorAll('[data-conv-rename]').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const cur = cachedConversations.find(x => x.id === btn.dataset.convRename);
      const nextTitle = prompt('New conversation title:', cur?.title || '');
      if (!nextTitle || !nextTitle.trim()) return;
      await api('PATCH', `/api/conversations/${encodeURIComponent(btn.dataset.convRename)}`, { title: nextTitle.trim() });
      refreshConversations();
    });
  });
  el.querySelectorAll('[data-conv-del]').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (!confirm('Delete this conversation permanently?')) return;
      await api('DELETE', `/api/conversations/${encodeURIComponent(btn.dataset.convDel)}`);
      refreshConversations();
    });
  });
}

async function refreshConversations() {
  try {
    const data = await api('GET', '/api/conversations');
    cachedConversations = data.conversations || [];
    activeConvId = data.activeId || null;
    if ($('navConvBadge')) $('navConvBadge').textContent = String(cachedConversations.length);
    renderConversationsList();
  } catch { /* offline */ }
}

$('refreshConvsBtn')?.addEventListener('click', refreshConversations);
$('convSearch')?.addEventListener('input', renderConversationsList);
$('convsNewSessionBtn')?.addEventListener('click', async () => {
  await api('POST', '/api/new-conversation', {}).catch(() => {});
  navigateTo('chat');
});

refreshConversations();
