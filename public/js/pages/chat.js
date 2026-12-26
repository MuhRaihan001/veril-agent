import { $, escapeHtml, api, streamAgentChat } from '../services/api.js';
import { renderMarkdown } from '../utils/markdown.js';
import { initApp, refreshStatus, refreshMetrics, refreshConversationsCount } from '../core/app.js';
import { getQueryParam } from '../core/router.js';
import { pushEvent, recordToolActivity } from '../core/state.js';
import {
  buildClientDiffFromTool,
  renderDiffPreviewHtml,
  bindApprovalButtons,
  refreshApprovals,
} from '../components/approvals.js';
import { initModelSwitcher, updateComposerModelPill } from '../components/model-switcher.js';

let cachedSkills = [];
let agentMode = localStorage.getItem('han-agent-mode') !== 'off';
let incognitoMode = false;

// Mount shared header, sidebar & inspector FIRST before binding header/page controls
initApp({
  getIncognito: () => incognitoMode,
  onStatus: (s) => updateComposerModelPill(s?.provider, s?.model),
  onApprovalAction: handleChatApproval,
});

async function refreshSkills() {
  try {
    const data = await api('GET', '/api/skills');
    cachedSkills = data.skills || [];
  } catch { /* offline */ }
}

// ── Agent Mode, Incognito Mode & Chat Workspace ─────────────────────────
function renderAgentMode() {
  if ($('agentToggle')) {
    $('agentToggle').textContent = agentMode ? 'Agent Mode: ON' : 'Chat Mode';
    $('agentToggle').classList.toggle('primary', agentMode);
  }
  if ($('modePill')) {
    $('modePill').textContent = agentMode ? 'AGENT' : 'CHAT';
    $('modePill').className = agentMode ? 'pill accent hide-sm' : 'pill hide-sm';
  }
}
$('agentToggle').addEventListener('click', () => {
  agentMode = !agentMode;
  localStorage.setItem('han-agent-mode', agentMode ? 'on' : 'off');
  renderAgentMode();
  pushEvent(agentMode ? 'Switched to Agent Mode (tools + MCP enabled)' : 'Switched to Chat Mode (streaming text only)');
});
renderAgentMode();

function renderIncognitoMode() {
  const toggleBtn = $('incognitoToggle');
  const toggleLabel = $('incognitoToggleLabel');
  const banner = $('incognitoBanner');
  const topPill = $('incognitoTopPill');
  const workspacePanel = $('view-workspace');
  const welcomeBadge = $('welcomeBadge');
  const welcomeTitle = $('welcomeTitle');
  const welcomeDesc = $('welcomeDesc');

  if (toggleBtn) {
    toggleBtn.classList.toggle('incognito-on', incognitoMode);
    toggleBtn.classList.toggle('ghost', !incognitoMode);
  }
  if (toggleLabel) toggleLabel.textContent = incognitoMode ? 'Incognito: ON' : 'Incognito';
  if (banner) banner.classList.toggle('show', incognitoMode);
  if (topPill) topPill.style.display = incognitoMode ? '' : 'none';
  if (workspacePanel) workspacePanel.classList.toggle('incognito-active', incognitoMode);

  if (welcomeBadge) {
    welcomeBadge.textContent = incognitoMode ? 'Incognito Mode' : 'Autonomous Workspace';
    welcomeBadge.classList.toggle('text-slate-600', incognitoMode);
    welcomeBadge.classList.toggle('text-accent', !incognitoMode);
  }
  if (welcomeTitle) {
    welcomeTitle.textContent = incognitoMode ? 'Private temporary session.' : 'Ready for your next task.';
  }
  if (welcomeDesc) {
    welcomeDesc.innerHTML = incognitoMode
      ? 'Temporary session — chats are not saved.'
      : 'Run tools, inspect repositories, manage MCP servers, or invoke <code class="font-mono text-[12.5px] px-1.5 py-0.5 rounded bg-subtle text-accent">/skills</code> directly from the prompt below.';
  }
  if (true) {
    $('activeViewTitle').textContent = incognitoMode ? 'Incognito Session' : 'Workspace';
  }
}

async function setIncognitoMode(enabled, { resetUi = true, silent = false } = {}) {
  incognitoMode = Boolean(enabled);
  renderIncognitoMode();
  try {
    await api('POST', '/api/new-conversation', { incognito: true });
  } catch { /* ignore if offline */ }
  if (resetUi) {
    chatInner.querySelectorAll('.turn').forEach(t => t.remove());
    const w = $('welcomeState');
    if (w) w.style.display = '';
  }
  if (!silent) {
    pushEvent(
      incognitoMode
        ? 'Incognito Mode enabled — chats will not be saved to JSON'
        : 'Incognito Mode disabled — temporary session cleared',
      incognitoMode ? 'warn' : 'info'
    );
  }
  refreshMetrics();
}

if ($('incognitoToggle')) {
  $('incognitoToggle').addEventListener('click', () => setIncognitoMode(!incognitoMode));
}
if ($('exitIncognitoBtn')) {
  $('exitIncognitoBtn').addEventListener('click', () => setIncognitoMode(false));
}
if ($('incognitoTopPill')) {
  $('incognitoTopPill').addEventListener('click', () => {
    if (currentView !== 'workspace') switchView('workspace');
    else setIncognitoMode(false);
  });
}
renderIncognitoMode();

const chatInner = $('chatInner');
const chatFeed = $('chatFeed');

function scrollChat() {
  chatFeed.scrollTop = chatFeed.scrollHeight;
}

function renderUserPromptHtml(prompt) {
  const raw = String(prompt ?? '');
  const m = raw.match(/^(\/[a-z0-9_-]+)([\s\S]*)$/i);
  if (!m) return escapeHtml(raw);
  return `<span class="slash-token">${escapeHtml(m[1])}</span>${escapeHtml(m[2])}`;
}

const ICON_REGEN_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/></svg>`;
const ICON_EDIT_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>`;
let chatBusy = false;

function getTurnIndex(turnEl) {
  const turns = Array.from(chatInner.querySelectorAll('.turn'));
  return turns.indexOf(turnEl);
}

function syncRegenerateButtons() {
  const turns = Array.from(chatInner.querySelectorAll('.turn'));
  const lastTurn = turns[turns.length - 1] || null;
  for (const t of turns) {
    const actions = t.querySelector('.turn-actions');
    if (!actions) continue;
    actions.style.display = (t === lastTurn && t.classList.contains('assistant')) ? '' : 'none';
  }
}

function removeTurnsFrom(turnEl) {
  const turns = Array.from(chatInner.querySelectorAll('.turn'));
  const idx = turns.indexOf(turnEl);
  if (idx === -1) return;
  for (let i = idx; i < turns.length; i++) turns[i].remove();
  syncRegenerateButtons();
}

function removeTurnsAfter(turnEl) {
  const turns = Array.from(chatInner.querySelectorAll('.turn'));
  const idx = turns.indexOf(turnEl);
  if (idx === -1) return;
  for (let i = idx + 1; i < turns.length; i++) turns[i].remove();
  syncRegenerateButtons();
}

function openInlineEditPrompt(userTurnEl) {
  if (chatBusy) return;
  const bodyEl = userTurnEl.querySelector('.turn-body');
  if (!bodyEl || bodyEl.dataset.editing === '1') return;
  const origPrompt = userTurnEl.dataset.rawPrompt || '';
  bodyEl.dataset.editing = '1';

  bodyEl.innerHTML = `
    <div class="turn-edit-box">
      <textarea class="turn-edit-ta" data-edit-ta></textarea>
      <div class="turn-edit-actions">
        <button type="button" class="btn sm" data-edit-cancel>Cancel</button>
        <button type="button" class="btn sm primary" data-edit-save>Save &amp; Send</button>
      </div>
    </div>`;
  const ta = bodyEl.querySelector('[data-edit-ta]');
  ta.value = origPrompt;
  ta.focus();
  ta.setSelectionRange(ta.value.length, ta.value.length);

  const cancelEdit = () => {
    delete bodyEl.dataset.editing;
    bodyEl.innerHTML = renderUserPromptHtml(userTurnEl.dataset.rawPrompt || origPrompt);
  };

  const submitEdit = async () => {
    const nextPrompt = ta.value.trim();
    if (!nextPrompt) return;
    const userIdx = getTurnIndex(userTurnEl);
    if (userIdx === -1) return;
    delete bodyEl.dataset.editing;
    userTurnEl.dataset.rawPrompt = nextPrompt;
    bodyEl.innerHTML = renderUserPromptHtml(nextPrompt);
    try {
      await api('POST', '/api/agent/truncate', { keepCount: userIdx, incognito: incognitoMode });
    } catch (err) {
      pushEvent(`Truncate failed: ${err.message}`, 'err');
    }
    removeTurnsAfter(userTurnEl);
    await executePrompt(nextPrompt, { appendUser: false });
  };

  bodyEl.querySelector('[data-edit-cancel]').addEventListener('click', cancelEdit);
  bodyEl.querySelector('[data-edit-save]').addEventListener('click', submitEdit);
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      cancelEdit();
    } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      submitEdit();
    }
  });
}

async function regenerateAssistantTurn(assistantTurnEl) {
  if (chatBusy) return;
  const turns = Array.from(chatInner.querySelectorAll('.turn'));
  const asstIdx = turns.indexOf(assistantTurnEl);
  if (asstIdx <= 0) return;
  // Find nearest preceding user turn
  let userIdx = -1;
  for (let i = asstIdx - 1; i >= 0; i--) {
    if (turns[i].classList.contains('user')) {
      userIdx = i;
      break;
    }
  }
  if (userIdx === -1) return;
  const userTurnEl = turns[userIdx];
  const prompt = userTurnEl.dataset.rawPrompt || userTurnEl.querySelector('.turn-body')?.textContent?.trim() || '';
  if (!prompt) return;

  try {
    await api('POST', '/api/agent/truncate', { keepCount: userIdx, incognito: incognitoMode });
  } catch (err) {
    pushEvent(`Truncate failed: ${err.message}`, 'err');
  }
  removeTurnsAfter(userTurnEl);
  await executePrompt(prompt, { appendUser: false });
}

function appendUserTurn(prompt, ts = null, attachments = []) {
  const w = $('welcomeState');
  if (w) w.style.display = 'none';
  const timeLabel = ts ?? new Date().toLocaleTimeString('id-ID', { hour12: false });
  const div = document.createElement('div');
  div.className = 'turn user';
  div.dataset.rawPrompt = String(prompt ?? '');
  const attHtml = Array.isArray(attachments) && attachments.length
    ? `<div class="turn-attachments">${attachments.map(a => {
        if (a.previewUrl) {
          return `<img class="turn-attach-img" src="${escapeHtml(a.previewUrl)}" alt="${escapeHtml(a.name || 'image')}">`;
        }
        return `<span class="turn-attach-file">📎 ${escapeHtml(a.name || 'file')}</span>`;
      }).join('')}</div>`
    : '';
  div.innerHTML = `
    <div class="turn-head">
      <div class="turn-role"><span class="role-tag">You</span></div>
      <div class="turn-head-right">
        <button type="button" class="turn-icon-btn" data-edit-btn title="Edit prompt" aria-label="Edit prompt">${ICON_EDIT_SVG}</button>
        <span class="turn-meta">${escapeHtml(timeLabel)}</span>
      </div>
    </div>
    ${attHtml}
    <div class="turn-body"></div>`;
  div.querySelector('.turn-body').innerHTML = renderUserPromptHtml(prompt);
  div.querySelector('[data-edit-btn]').addEventListener('click', () => openInlineEditPrompt(div));
  chatInner.appendChild(div);
  syncRegenerateButtons();
  scrollChat();
  return div;
}

const ICON_COPY_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
const ICON_CHECK_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#15803D" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>';

async function copyTextToClipboard(text) {
  const s = String(text ?? '');
  if (!s) return false;
  if (navigator.clipboard && navigator.clipboard.writeText) {
    try {
      await navigator.clipboard.writeText(s);
      return true;
    } catch { /* fallback below */ }
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = s;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
    return true;
  } catch {
    return false;
  }
}

function createAssistantTurn({ status = 'Thinking…', ts = null, content = null } = {}) {
  const timeLabel = ts ?? new Date().toLocaleTimeString('id-ID', { hour12: false });
  const div = document.createElement('div');
  div.className = 'turn assistant';
  if (content !== null) div.dataset.rawResponse = String(content);
  div.innerHTML = `
    <div class="turn-head">
      <div class="turn-role"><span class="role-tag agent">Veril</span><span class="turn-meta" data-status>${escapeHtml(status)}</span></div>
      <span class="turn-meta">${escapeHtml(timeLabel)}</span>
    </div>
    <div class="skill-loaded-chip" data-skill-chip></div>
    <div class="activity-list" data-activities></div>
    <div class="artifact-list" data-artifacts></div>
    <div class="turn-body" data-body></div>
    <div class="turn-actions">
      <button type="button" class="turn-icon-btn" data-copy-btn title="Copy response" aria-label="Copy response">${ICON_COPY_SVG}</button>
      <button type="button" class="turn-icon-btn" data-regen-btn title="Regenerate" aria-label="Regenerate">${ICON_REGEN_SVG}</button>
    </div>`;
  if (content !== null) {
    div.querySelector('[data-body]').appendChild(renderMarkdown(content));
  }
  const copyBtn = div.querySelector('[data-copy-btn]');
  copyBtn.addEventListener('click', async () => {
    const raw = div.dataset.rawResponse || div.querySelector('[data-body]')?.innerText?.trim() || '';
    if (!raw) return;
    const ok = await copyTextToClipboard(raw);
    if (ok) {
      copyBtn.innerHTML = ICON_CHECK_SVG;
      copyBtn.title = 'Copied!';
      setTimeout(() => {
        copyBtn.innerHTML = ICON_COPY_SVG;
        copyBtn.title = 'Copy response';
      }, 1500);
    }
  });
  div.querySelector('[data-regen-btn]').addEventListener('click', () => regenerateAssistantTurn(div));
  chatInner.appendChild(div);
  syncRegenerateButtons();
  scrollChat();
  return div;
}

function setTurnSkillBadge(turn, skillName, state = 'loaded') {
  if (!turn || !skillName) return;
  const chip = turn.querySelector('[data-skill-chip]');
  if (!chip) return;
  const label = state === 'loading'
    ? `Reading skill /${skillName}…`
    : `Skill loaded: /${skillName}`;
  chip.innerHTML = `<span style="color:#2563EB;">◆</span> <span>${escapeHtml(label)}</span>`;
  chip.classList.add('show');
}

// ── Live HTML Preview Pane & Artifact Cards ─────────────────────────────
let currentPreview = null; // { rawPath, resolvedPath, previewUrl, name }
let previewMode = 'preview'; // 'preview' | 'code'

function isHtmlFilePath(p) {
  return /\.html?$/i.test(String(p || '').trim());
}

function setPreviewMode(mode) {
  previewMode = mode === 'code' ? 'code' : 'preview';
  const frame = $('previewFrame');
  const codeEl = $('previewCodeView');
  const btnPrev = $('previewModePreview');
  const btnCode = $('previewModeCode');
  if (frame) frame.classList.toggle('hidden', previewMode !== 'preview');
  if (codeEl) codeEl.classList.toggle('hidden', previewMode !== 'code');
  if (btnPrev) {
    btnPrev.className = previewMode === 'preview'
      ? 'px-2 py-0.5 rounded-md text-[11.5px] font-medium bg-surface text-ink shadow-xs cursor-pointer'
      : 'px-2 py-0.5 rounded-md text-[11.5px] font-medium text-ink-secondary hover:text-ink cursor-pointer';
  }
  if (btnCode) {
    btnCode.className = previewMode === 'code'
      ? 'px-2 py-0.5 rounded-md text-[11.5px] font-medium bg-surface text-ink shadow-xs cursor-pointer'
      : 'px-2 py-0.5 rounded-md text-[11.5px] font-medium text-ink-secondary hover:text-ink cursor-pointer';
  }
}

async function openHtmlPreview(rawPath, clickedCard = null) {
  try {
    const data = await api('GET', `/api/preview/resolve?path=${encodeURIComponent(rawPath)}`);
    currentPreview = {
      rawPath,
      resolvedPath: data.path,
      previewUrl: data.previewUrl,
      name: data.name,
    };
    if ($('previewTitle')) $('previewTitle').textContent = data.name;
    if ($('previewPath')) {
      $('previewPath').textContent = data.path;
      $('previewPath').title = data.path;
    }
    if ($('previewCodeView')) $('previewCodeView').textContent = data.content || '';
    if ($('previewFrame')) $('previewFrame').src = `${data.previewUrl}?t=${Date.now()}`;
    if ($('previewPane')) $('previewPane').classList.add('open');
    setPreviewMode(previewMode);

    document.querySelectorAll('.preview-artifact-card.active').forEach(c => c.classList.remove('active'));
    if (clickedCard) clickedCard.classList.add('active');
    pushEvent(`Opened HTML live preview: ${data.name}`);
  } catch (err) {
    pushEvent(`Preview failed: ${err.message}`, 'err');
    alert(`Cannot preview file: ${err.message}`);
  }
}

function closeHtmlPreview() {
  if ($('previewPane')) $('previewPane').classList.remove('open');
  if ($('previewFrame')) $('previewFrame').src = 'about:blank';
  document.querySelectorAll('.preview-artifact-card.active').forEach(c => c.classList.remove('active'));
  currentPreview = null;
}

function addHtmlArtifactToTurn(turn, filePath) {
  if (!turn || !isHtmlFilePath(filePath)) return;
  const listEl = turn.querySelector('[data-artifacts]');
  if (!listEl) return;

  const cleanPath = String(filePath).trim();
  const esc = (window.CSS && CSS.escape) ? CSS.escape(cleanPath) : cleanPath.replace(/"/g, '\\"');
  const existing = listEl.querySelector(`[data-artifact-path="${esc}"]`);
  if (existing) {
    // If preview pane is already showing this file, auto-refresh it live
    if (currentPreview && (currentPreview.rawPath === cleanPath || currentPreview.resolvedPath === cleanPath)) {
      openHtmlPreview(cleanPath, existing);
    }
    return;
  }

  const baseName = cleanPath.split(/[/\\]/).pop() || cleanPath;
  const card = document.createElement('div');
  card.className = 'preview-artifact-card';
  card.dataset.artifactPath = cleanPath;
  card.innerHTML = `
    <div class="preview-artifact-left">
      <div class="preview-artifact-icon">HTML</div>
      <div class="preview-artifact-meta">
        <div class="preview-artifact-name">${escapeHtml(baseName)}</div>
        <div class="preview-artifact-path">${escapeHtml(cleanPath)}</div>
      </div>
    </div>
    <span class="badge accent">Live Preview →</span>`;
  card.addEventListener('click', () => openHtmlPreview(cleanPath, card));
  listEl.appendChild(card);

  // Auto-refresh if preview pane is already open on this file
  if (currentPreview && (currentPreview.rawPath === cleanPath || currentPreview.resolvedPath === cleanPath)) {
    openHtmlPreview(cleanPath, card);
  }
}

if ($('previewModePreview')) $('previewModePreview').addEventListener('click', () => setPreviewMode('preview'));
if ($('previewModeCode')) $('previewModeCode').addEventListener('click', () => setPreviewMode('code'));
if ($('previewRefreshBtn')) {
  $('previewRefreshBtn').addEventListener('click', () => {
    if (currentPreview) openHtmlPreview(currentPreview.resolvedPath || currentPreview.rawPath);
  });
}
if ($('previewOpenTabBtn')) {
  $('previewOpenTabBtn').addEventListener('click', () => {
    if (currentPreview?.previewUrl) window.open(currentPreview.previewUrl, '_blank', 'noopener');
  });
}
if ($('previewCloseBtn')) $('previewCloseBtn').addEventListener('click', closeHtmlPreview);

function buildActivityCard(tc) {
  const card = document.createElement('div');
  card.className = 'activity-card' + (tc.pendingApproval ? ' open' : '');
  if (tc.approvalId) card.dataset.approvalCard = tc.approvalId;
  const statusBadge = tc.pendingApproval
    ? '<span class="badge warn">Awaiting Approval</span>'
    : (tc.ok ? '<span class="badge ok">Completed</span>' : '<span class="badge err">Failed</span>');

  const inlineActions = tc.pendingApproval && tc.approvalId
    ? `<div style="margin-top:10px;display:flex;gap:6px;">
         <button class="btn sm primary" data-apr="${escapeHtml(tc.approvalId)}" data-act="approve">Approve &amp; Run</button>
         <button class="btn sm danger" data-apr="${escapeHtml(tc.approvalId)}" data-act="reject">Reject</button>
       </div>`
    : '';

  const diffObj = tc.diff || buildClientDiffFromTool(tc.name, tc.args);
  const bodyPreview = diffObj
    ? renderDiffPreviewHtml(diffObj)
    : `<div style="color:var(--text-muted);">Arguments</div><pre>${escapeHtml(JSON.stringify(tc.args || {}, null, 2))}</pre>`;

  card.innerHTML = `
    <div class="activity-head">
      <div class="activity-head-left">
        <span style="color:var(--text-muted);">▸</span>
        <span class="activity-name">${escapeHtml(tc.name)}</span>
      </div>
      ${statusBadge}
    </div>
    <div class="activity-body">
      ${bodyPreview}
      ${tc.error ? `<div style="color:var(--error);margin-top:8px;">Error: ${escapeHtml(tc.error)}</div>` : ''}
      ${inlineActions}
    </div>`;
  card.querySelector('.activity-head').addEventListener('click', () => card.classList.toggle('open'));
  if (tc.pendingApproval && tc.approvalId) bindApprovalButtons(card);
  return card;
}

const cmdInput = $('cmd');
const cmdMirror = $('cmdMirror');
const slashMenu = $('slashMenu');
let slashItems = [];
let slashIndex = 0;

function syncCmdHighlight() {
  if (!cmdMirror) return;
  const val = cmdInput.value;
  const m = val.match(/^(\/[a-z0-9_-]+)([\s\S]*)$/i);
  if (m) {
    cmdInput.classList.add('has-slash');
    cmdMirror.innerHTML = `<span class="cmd-mirror-slash">${escapeHtml(m[1])}</span>${escapeHtml(m[2])}${val.endsWith('\n') ? '\n ' : ''}`;
    cmdMirror.scrollTop = cmdInput.scrollTop;
  } else {
    cmdInput.classList.remove('has-slash');
    cmdMirror.innerHTML = '';
  }
}

function autoResize() {
  cmdInput.style.height = 'auto';
  cmdInput.style.height = Math.min(cmdInput.scrollHeight, 160) + 'px';
  syncCmdHighlight();
}

cmdInput.addEventListener('scroll', () => {
  if (cmdMirror) cmdMirror.scrollTop = cmdInput.scrollTop;
});

function closeSlashMenu() {
  slashMenu.classList.remove('show');
  slashItems = [];
  slashIndex = 0;
}

function renderSlashMenu(filterQuery) {
  const q = String(filterQuery || '').toLowerCase();
  const validSkills = (cachedSkills || []).filter(s => s.valid);
  slashItems = validSkills.filter(s => !q || s.name.toLowerCase().includes(q) || (s.description || '').toLowerCase().includes(q));

  if (!slashItems.length) {
    slashMenu.innerHTML = `<div class="slash-menu-head">Skills</div><div style="padding:8px 10px;color:var(--text-muted);font-size:12px;">No matching skills for "/${escapeHtml(q)}"</div>`;
    slashMenu.classList.add('show');
    return;
  }

  if (slashIndex >= slashItems.length) slashIndex = 0;
  slashMenu.innerHTML = `<div class="slash-menu-head">Skills — type /name &lt;prompt&gt; · Tab/Enter to insert</div>` +
    slashItems.map((s, idx) => `
      <div class="slash-item ${idx === slashIndex ? 'active' : ''}" data-slash-idx="${idx}">
        <span class="slash-item-cmd">/${escapeHtml(s.name)}</span>
        <span class="slash-item-desc">${escapeHtml(s.description || '')}</span>
        <span class="badge ${s.active ? 'ok' : ''}">${s.isLegacy ? (s.active ? 'Auto (root)' : 'Disabled') : (s.active ? 'Always on' : 'Slash /' + escapeHtml(s.name))}</span>
      </div>`).join('');

  slashMenu.querySelectorAll('[data-slash-idx]').forEach(el => {
    el.addEventListener('mousedown', (e) => {
      e.preventDefault();
      applySlashPick(Number(el.dataset.slashIdx));
    });
  });
  slashMenu.classList.add('show');
}

function applySlashPick(idx) {
  const picked = slashItems[idx];
  if (!picked) return;
  cmdInput.value = `/${picked.name} `;
  closeSlashMenu();
  autoResize();
  cmdInput.focus();
}

cmdInput.addEventListener('input', () => {
  autoResize();
  const val = cmdInput.value;
  const m = val.match(/^\/([a-z0-9_-]*)$/i);
  if (m) {
    slashIndex = 0;
    if (!cachedSkills.length) refreshSkills().then(() => renderSlashMenu(m[1]));
    else renderSlashMenu(m[1]);
  } else {
    closeSlashMenu();
  }
});

// ── Multimodal Attachments (File Upload, Ctrl+V Paste, Drag & Drop) ─────
let pendingAttachments = [];
let activeAbortController = null;
const MAX_ATTACHMENTS = 5;
const MAX_FILE_BYTES = 6 * 1024 * 1024; // 6 MB per file

function renderPendingAttachments() {
  const bar = $('composerAttachments');
  if (!bar) return;
  if (!pendingAttachments.length) {
    bar.classList.remove('show');
    bar.innerHTML = '';
    return;
  }
  bar.classList.add('show');
  bar.innerHTML = pendingAttachments.map((a, idx) => `
    <span class="attach-chip" title="${escapeHtml(a.name)}">
      ${a.previewUrl ? `<img class="attach-thumb" src="${escapeHtml(a.previewUrl)}" alt="">` : '<span class="text-[12px]">📄</span>'}
      <span class="truncate">${escapeHtml(a.name)}</span>
      <button type="button" class="attach-remove" data-att-rm="${idx}" title="Remove">×</button>
    </span>`).join('');
  bar.querySelectorAll('[data-att-rm]').forEach(btn => {
    btn.addEventListener('click', () => {
      const i = Number(btn.dataset.attRm);
      pendingAttachments.splice(i, 1);
      renderPendingAttachments();
    });
  });
}

function readFileAsAttachment(file) {
  return new Promise((resolve, reject) => {
    if (!file) return resolve(null);
    if (file.size > MAX_FILE_BYTES) {
      return reject(new Error(`"${file.name}" exceeds 6 MB limit.`));
    }
    const lowerName = String(file.name || '').toLowerCase();
    const isBinaryDoc = /\.(pdf|docx|xlsx|xls|ods|pptx)$/.test(lowerName);
    const isBinaryVision = isBinaryDoc || (file.type && (file.type.startsWith('image/') || file.type === 'application/pdf'));
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Failed to read "${file.name}"`));
    if (isBinaryVision) {
      reader.onload = () => {
        const dataUrl = String(reader.result || '');
        const comma = dataUrl.indexOf(',');
        const dataBase64 = comma !== -1 ? dataUrl.slice(comma + 1) : dataUrl;
        resolve({
          name: file.name || `pasted-${Date.now()}.png`,
          mimeType: file.type || (isBinaryDoc ? 'application/octet-stream' : 'image/png'),
          dataBase64,
          previewUrl: file.type && file.type.startsWith('image/') ? dataUrl : null,
        });
      };
      reader.readAsDataURL(file);
    } else {
      reader.onload = () => {
        resolve({
          name: file.name || 'file.txt',
          mimeType: file.type || 'text/plain',
          textContent: String(reader.result || '').slice(0, 60000),
        });
      };
      reader.readAsText(file);
    }
  });
}

async function addFilesAsAttachments(fileList) {
  const files = Array.from(fileList || []);
  for (const file of files) {
    if (pendingAttachments.length >= MAX_ATTACHMENTS) {
      pushEvent(`Maximum ${MAX_ATTACHMENTS} attachments per message`, 'warn');
      break;
    }
    try {
      const att = await readFileAsAttachment(file);
      if (att) pendingAttachments.push(att);
    } catch (err) {
      pushEvent(err.message, 'err');
    }
  }
  renderPendingAttachments();
}

if ($('attachBtn') && $('fileAttachInput')) {
  $('attachBtn').addEventListener('click', () => $('fileAttachInput').click());
  $('fileAttachInput').addEventListener('change', async (e) => {
    await addFilesAsAttachments(e.target.files);
    e.target.value = '';
    cmdInput.focus();
  });
}

cmdInput.addEventListener('paste', async (e) => {
  const items = e.clipboardData?.items;
  if (!items) return;
  const files = [];
  for (const item of items) {
    if (item.kind === 'file') {
      const f = item.getAsFile();
      if (f) files.push(f);
    }
  }
  if (files.length) {
    e.preventDefault();
    await addFilesAsAttachments(files);
  }
});

const composerBox = $('composerBox');
if (composerBox) {
  composerBox.addEventListener('dragover', (e) => {
    e.preventDefault();
    composerBox.classList.add('drag-over');
  });
  composerBox.addEventListener('dragleave', () => composerBox.classList.remove('drag-over'));
  composerBox.addEventListener('drop', async (e) => {
    e.preventDefault();
    composerBox.classList.remove('drag-over');
    if (e.dataTransfer?.files?.length) {
      await addFilesAsAttachments(e.dataTransfer.files);
    }
  });
}

if ($('stopBtn')) {
  $('stopBtn').addEventListener('click', () => {
    if (activeAbortController) {
      activeAbortController.abort();
    }
  });
}

function setChatBusyUI(busy) {
  chatBusy = busy;
  cmdInput.disabled = busy;
  if ($('sendBtn')) {
    $('sendBtn').disabled = busy;
    $('sendBtn').classList.toggle('hidden', busy);
  }
  if ($('stopBtn')) {
    $('stopBtn').classList.toggle('hidden', !busy);
  }
}

async function sendPrompt() {
  const prompt = cmdInput.value.trim();
  if ((!prompt && !pendingAttachments.length) || chatBusy) return;
  const attachments = pendingAttachments.slice();
  pendingAttachments = [];
  renderPendingAttachments();
  cmdInput.value = '';
  autoResize();
  await executePrompt(prompt || 'Analyze the attached file(s).', { appendUser: true, attachments });
}

async function executePrompt(prompt, { appendUser = true, attachments = [] } = {}) {
  if ((!prompt && !attachments.length) || chatBusy) return;
  setChatBusyUI(true);
  activeAbortController = new AbortController();

  if (appendUser) appendUserTurn(prompt, null, attachments);
  const turn = createAssistantTurn();
  const statusEl = turn.querySelector('[data-status]');
  const activitiesEl = turn.querySelector('[data-activities]');
  const bodyEl = turn.querySelector('[data-body]');

  // Strip previewUrl before sending over JSON payload
  const payloadAttachments = attachments.map(({ previewUrl, ...rest }) => rest);

  pushEvent(`Prompt sent (${agentMode ? 'agent' : 'chat'}${incognitoMode ? ', incognito' : ''}${payloadAttachments.length ? `, ${payloadAttachments.length} attachment(s)` : ''})`);

  let liveText = '';
  let liveTextStep = null;
  let liveRenderRaf = null;
  const renderLiveMarkdownNow = () => {
    liveRenderRaf = null;
    bodyEl.innerHTML = '';
    bodyEl.appendChild(renderMarkdown(liveText, { streaming: true }));
    scrollChat();
  };
  const scheduleLiveMarkdown = () => {
    if (liveRenderRaf !== null) return;
    liveRenderRaf = requestAnimationFrame(renderLiveMarkdownNow);
  };
  const cancelLiveMarkdown = () => {
    if (liveRenderRaf !== null) {
      cancelAnimationFrame(liveRenderRaf);
      liveRenderRaf = null;
    }
  };

  try {
    if (agentMode) {
      const slashMatch = prompt.match(/^\/([a-z0-9_-]+)/i);
      const matchedSkill = slashMatch
        ? (cachedSkills || []).find(s => s.valid && s.name.toLowerCase() === slashMatch[1].toLowerCase())
        : null;
      if (matchedSkill) {
        setTurnSkillBadge(turn, matchedSkill.name, 'loading');
      }
      statusEl.textContent = 'Running agent loop…';
      let liveToolCount = 0;
      const streamedIds = new Set();
      const data = await streamAgentChat({
        prompt,
        attachments: payloadAttachments,
        incognito: incognitoMode,
        signal: activeAbortController.signal,
        onTextDelta: ({ delta, step }) => {
          if (!delta) return;
          if (liveTextStep !== step) {
            liveText = '';
            liveTextStep = step;
          }
          liveText += delta;
          statusEl.textContent = 'Streaming…';
          scheduleLiveMarkdown();
        },
        onToolCall: (tc) => {
          liveToolCount++;
          cancelLiveMarkdown();
          liveText = '';
          bodyEl.innerHTML = '';
          statusEl.textContent = `Running ${tc.name}… (${liveToolCount} tool${liveToolCount > 1 ? 's' : ''})`;
          scrollChat();
        },
        onToolResult: (tc) => {
          if (tc.id) streamedIds.add(tc.id);
          activitiesEl.appendChild(buildActivityCard(tc));
          recordToolActivity(tc);
          scrollChat();
        },
        onStep: (st) => {
          statusEl.textContent = `Step ${st.step} completed…`;
        },
      });
      if (data.activatedSkill) {
        setTurnSkillBadge(turn, data.activatedSkill, 'loaded');
      } else if (matchedSkill) {
        const chip = turn.querySelector('[data-skill-chip]');
        if (chip) chip.classList.remove('show');
      }
      const toolCalls = (data.trace || []).flatMap(s => s.toolCalls || []);
      for (const tc of toolCalls) {
        if (!tc.id || !streamedIds.has(tc.id)) {
          activitiesEl.appendChild(buildActivityCard(tc));
          recordToolActivity(tc);
        }
        const writtenPath = tc.args?.filePath || tc.args?.path;
        if ((tc.name === 'write_file' || tc.name === 'edit_file') && tc.ok && !tc.pendingApproval && writtenPath) {
          addHtmlArtifactToTurn(turn, writtenPath);
        }
      }
      cancelLiveMarkdown();
      turn.dataset.rawResponse = data.response || '';
      bodyEl.innerHTML = '';
      bodyEl.appendChild(renderMarkdown(data.response || '(No text response)'));
      const dur = data.durationMs ? ` · ${(data.durationMs / 1000).toFixed(1)}s` : '';
      const tok = data.usage?.totalTokens ? ` · ${data.usage.totalTokens} tok` : '';
      const fo = (data.failovers || []).length
        ? ` · failover → ${data.provider}`
        : '';
      statusEl.textContent = `${data.steps || 1} step(s)${dur}${tok}${fo}${incognitoMode ? ' · incognito' : ''}`;
      for (const ev of (data.failovers || [])) {
        const msg = ev.type === 'token'
          ? `Token rotation (${ev.fromProvider}): key #${(ev.fromKeyIndex ?? 0) + 1} → #${(ev.toKeyIndex ?? 0) + 1}`
          : `Provider failover: ${ev.fromProvider} → ${ev.toProvider} (${ev.toModel})`;
        pushEvent(msg, 'warn');
      }
      if ((data.pendingApprovals || []).length) {
        pushEvent(`${data.pendingApprovals.length} action(s) queued for approval`, 'warn');
        refreshApprovals();
      }
    } else {
      statusEl.textContent = 'Streaming…';
      const res = await fetch('/api/chat/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt, attachments: payloadAttachments, incognito: incognitoMode }),
        signal: activeAbortController.signal,
      });
      if (!res.ok || !res.body) {
        const err = await res.json().catch(() => ({ error: 'Stream failed' }));
        throw new Error(err.error || 'Request failed');
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let full = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        full += decoder.decode(value, { stream: true });
        liveText = full;
        scheduleLiveMarkdown();
      }
      cancelLiveMarkdown();
      turn.dataset.rawResponse = full || '';
      bodyEl.innerHTML = '';
      bodyEl.appendChild(renderMarkdown(full));
      statusEl.textContent = incognitoMode ? 'Completed · incognito' : 'Completed';
    }
    refreshMetrics();
    refreshStatus();
    if (!incognitoMode) refreshConversationsCount();
  } catch (err) {
    cancelLiveMarkdown();
    if (err?.name === 'AbortError' || activeAbortController?.signal?.aborted) {
      statusEl.textContent = 'Stopped';
      if (liveText) {
        turn.dataset.rawResponse = liveText;
        bodyEl.innerHTML = '';
        bodyEl.appendChild(renderMarkdown(liveText));
      } else {
        bodyEl.innerHTML = '<div class="text-ink-muted text-[12.5px] italic">Generation stopped by user.</div>';
      }
      pushEvent('Generation stopped by user', 'warn');
    } else {
      statusEl.textContent = 'Failed';
      bodyEl.innerHTML = `<div class="feedback show err">${escapeHtml(err.message)}</div>`;
      pushEvent(`Chat error: ${err.message}`, 'err');
    }
  } finally {
    activeAbortController = null;
    setChatBusyUI(false);
    cmdInput.focus();
    scrollChat();
  }
}

cmdInput.addEventListener('keydown', (e) => {
  if (slashMenu.classList.contains('show') && slashItems.length) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      slashIndex = (slashIndex + 1) % slashItems.length;
      renderSlashMenu((cmdInput.value.match(/^\/([a-z0-9_-]*)$/i) || [])[1] || '');
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      slashIndex = (slashIndex - 1 + slashItems.length) % slashItems.length;
      renderSlashMenu((cmdInput.value.match(/^\/([a-z0-9_-]*)$/i) || [])[1] || '');
      return;
    }
    if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
      e.preventDefault();
      applySlashPick(slashIndex);
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      closeSlashMenu();
      return;
    }
  }
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    closeSlashMenu();
    sendPrompt();
  }
});
$('sendBtn').addEventListener('click', sendPrompt);

$('newConvBtn').addEventListener('click', async () => {
  try {
    await api('POST', '/api/new-conversation', { incognito: incognitoMode });
    chatInner.querySelectorAll('.turn').forEach(t => t.remove());
    const w = $('welcomeState');
    if (w) w.style.display = '';
    $('activeViewTitle').textContent = incognitoMode ? 'Incognito Session' : 'Workspace';
    pushEvent(incognitoMode ? 'Started a new incognito session' : 'Started a new session');
    refreshMetrics();
    refreshStatus();
    if (!incognitoMode) refreshConversationsCount();
  } catch (err) { pushEvent(err.message, 'err'); }
});


// Voice Input (preserves existing Web Audio API capture)
let micActive = false, micStream = null, audioCtx = null;
$('micBtn').addEventListener('click', async () => {
  if (!micActive) {
    try {
      micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      audioCtx.createMediaStreamSource(micStream);
      micActive = true;
      $('micBtn').classList.add('active');
      pushEvent('Microphone stream active');
    } catch {
      pushEvent('Microphone permission denied', 'err');
    }
  } else {
    micActive = false;
    $('micBtn').classList.remove('active');
    if (micStream) micStream.getTracks().forEach(t => t.stop());
    if (audioCtx) audioCtx.close();
    pushEvent('Microphone stream stopped');
  }
});


async function loadSharedConversation(id) {
  try {
    if (incognitoMode) {
      await setIncognitoMode(false, { resetUi: false, silent: true });
    }
    const data = await api('GET', `/api/conversations/${encodeURIComponent(id)}`);
    const conv = data.conversation;
    chatInner.querySelectorAll('.turn').forEach(t => t.remove());
    const w = $('welcomeState');
    if (w) w.style.display = 'none';

    for (const m of (conv.messages || [])) {
      const ts = m.ts ? new Date(m.ts).toLocaleTimeString('id-ID', { hour12: false }) : '';
      if (m.role === 'user') {
        appendUserTurn(m.content || '', ts);
      } else {
        createAssistantTurn({ status: 'restored', ts, content: m.content || '' });
      }
    }
    if ($('activeViewTitle')) $('activeViewTitle').textContent = conv.title || 'Workspace';
    pushEvent(`Loaded conversation "${conv.title}" (${(conv.messages || []).length} msgs)`);
    refreshMetrics();
    scrollChat();
  } catch (err) {
    pushEvent(`Failed to load conversation: ${err.message}`, 'err');
  }
}

async function handleChatApproval({ id, act }) {
  const escId = (window.CSS && CSS.escape) ? CSS.escape(id) : id.replace(/"/g, '\\"');
  const existingCard = chatInner.querySelector(`[data-approval-card="${escId}"]`);
  const existingTurn = existingCard ? existingCard.closest('.turn.assistant') : null;
  if (existingTurn) {
    const st = existingTurn.querySelector('[data-status]');
    if (st) st.textContent = act === 'approve' ? 'Running approved action…' : 'Rejecting…';
  }
  try {
    const res = await api('POST', `/api/approvals/${encodeURIComponent(id)}/${act}`, {});
    pushEvent(`Approval ${res.approval.toolName} → ${res.approval.status}`, res.approval.status.includes('failed') ? 'err' : 'info');

    const resolvedToolCard = buildActivityCard({
      name: res.approval.toolName,
      args: res.approval.args,
      ok: act === 'approve' && Boolean(res.approval.result?.ok),
      error: act === 'reject' ? 'Rejected by user' : (res.approval.result?.error || null),
    });
    if (existingCard) existingCard.replaceWith(resolvedToolCard);

    if (act === 'reject' && existingTurn) {
      const st = existingTurn.querySelector('[data-status]');
      const bodyEl = existingTurn.querySelector('[data-body]');
      if (st) st.textContent = 'Rejected';
      if (bodyEl) bodyEl.innerHTML = '<p style="color:var(--text-muted);">Action rejected by user.</p>';
    }

    if (act === 'approve' && res.continuation) {
      const c = res.continuation;
      const turn = existingTurn || createAssistantTurn();
      if (c.activatedSkill) setTurnSkillBadge(turn, c.activatedSkill, 'loaded');
      const statusEl = turn.querySelector('[data-status]');
      const activitiesEl = turn.querySelector('[data-activities]');
      const bodyEl = turn.querySelector('[data-body]');
      if (!existingCard) activitiesEl.appendChild(resolvedToolCard);
      const approvedPath = res.approval.args?.filePath || res.approval.args?.path || res.approval.result?.output?.path;
      if (res.approval.toolName === 'write_file' && res.approval.result?.ok && approvedPath) {
        addHtmlArtifactToTurn(turn, approvedPath);
      }
      for (const step of (c.trace || [])) {
        for (const tc of (step.toolCalls || [])) {
          activitiesEl.appendChild(buildActivityCard(tc));
          recordToolActivity(tc);
          const writtenPath = tc.args?.filePath || tc.args?.path;
          if (tc.name === 'write_file' && tc.ok && !tc.pendingApproval && writtenPath) {
            addHtmlArtifactToTurn(turn, writtenPath);
          }
        }
      }
      turn.dataset.rawResponse = c.response || '';
      bodyEl.innerHTML = '';
      bodyEl.appendChild(renderMarkdown(c.response || '(Completed)'));
      statusEl.textContent = (c.pendingApprovals || []).length
        ? 'Awaiting next approval'
        : `Completed · ${c.steps || 1} step(s)${incognitoMode ? ' · incognito' : ''}`;
      scrollChat();
      refreshMetrics();
      refreshStatus();
      if (!incognitoMode) refreshConversationsCount();
    }
  } catch (err) {
    pushEvent(`Approval error: ${err.message}`, 'err');
    if (existingTurn) {
      const st = existingTurn.querySelector('[data-status]');
      if (st) st.textContent = 'Failed';
    }
  }
  await refreshApprovals();
}

initModelSwitcher({ onSwitched: () => refreshStatus() });
refreshSkills();

const convId = getQueryParam('conv');
if (convId) loadSharedConversation(convId);
