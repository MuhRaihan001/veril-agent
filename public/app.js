import { $, escapeHtml, api, streamAgentChat, showFeedback, hideFeedback, withBusy } from './js/api.js';
import { renderMarkdown } from './js/markdown.js';
import { refreshMetrics as refreshMetricsPanel } from './js/metrics.js';

(function () {

  // ── Session Events & Tool Activity State ────────────────────────────────
  const sessionEvents = [];
  const recentToolActivity = [];

  function pushEvent(msg, level = 'info') {
    sessionEvents.unshift({ ts: new Date().toLocaleTimeString('id-ID', { hour12: false }), msg, level });
    if (sessionEvents.length > 60) sessionEvents.pop();
    renderSessionLog();
  }

  function recordToolActivity(tc) {
    recentToolActivity.unshift({ ...tc, ts: new Date().toLocaleTimeString('id-ID', { hour12: false }) });
    if (recentToolActivity.length > 15) recentToolActivity.pop();
    renderInspectorTools();
  }

  function renderInspectorTools() {
    const el = $('inspToolActivity');
    if (!recentToolActivity.length) {
      el.innerHTML = '<div class="list-item-sub">No tools executed in this session.</div>';
      return;
    }
    el.innerHTML = recentToolActivity.slice(0, 8).map(t => {
      const badge = t.pendingApproval ? '<span class="badge warn">Approval</span>'
        : (t.ok ? '<span class="badge ok">OK</span>' : '<span class="badge err">Err</span>');
      return `<div class="kv-row"><span class="k mono" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:170px;">${escapeHtml(t.name)}</span>${badge}</div>`;
    }).join('');
  }

  function renderSessionLog() {
    const el = $('sessionLogList');
    if (!el) return;
    if (!sessionEvents.length) { el.innerHTML = '<div class="empty-state">No events recorded yet.</div>'; return; }
    el.innerHTML = sessionEvents.map(e => {
      const cls = e.level === 'err' ? 'badge err' : (e.level === 'warn' ? 'badge warn' : 'badge');
      return `<div class="kv-row"><span class="mono" style="color:var(--text-muted);font-size:11px;">${escapeHtml(e.ts)}</span><span style="flex:1;margin:0 10px;font-size:12.5px;">${escapeHtml(e.msg)}</span><span class="${cls}">${escapeHtml(e.level)}</span></div>`;
    }).join('');
  }

  // ── Navigation & Responsive Drawers ─────────────────────────────────────
  const VIEW_TITLES = {
    workspace: 'Workspace',
    conversations: 'Conversations',
    projects: 'Projects',
    tasks: 'Autonomous Tasks',
    activity: 'Activity & Alerts',
    mcp: 'MCP Servers',
    integrations: 'OAuth 2.0 Integrations',
    skills: 'Skills',
    memory: 'Persistent Memory',
    email: 'Email Automation',
    approvals: 'Pending Approvals',
    settings: 'Settings',
  };

  let currentView = 'workspace';
  const sidebar = $('sidebar');
  const inspector = $('inspector');
  const backdrop = $('drawerBackdrop');

  // Both drawers start collapsed by default for a calm, uncluttered canvas
  sidebar.classList.add('collapsed');
  inspector.classList.add('collapsed');

  function syncBackdrop() {
    const anyOpen = !sidebar.classList.contains('collapsed') || !inspector.classList.contains('collapsed');
    backdrop.classList.toggle('show', anyOpen);
  }

  function closeDrawers() {
    sidebar.classList.add('collapsed');
    inspector.classList.add('collapsed');
    syncBackdrop();
  }

  $('toggleSidebarBtn').addEventListener('click', () => {
    const willOpen = sidebar.classList.contains('collapsed');
    inspector.classList.add('collapsed');
    sidebar.classList.toggle('collapsed', !willOpen);
    syncBackdrop();
  });
  $('toggleInspectorBtn').addEventListener('click', () => {
    const willOpen = inspector.classList.contains('collapsed');
    sidebar.classList.add('collapsed');
    inspector.classList.toggle('collapsed', !willOpen);
    syncBackdrop();
  });
  if ($('closeSidebarBtn')) $('closeSidebarBtn').addEventListener('click', closeDrawers);
  if ($('closeInspectorBtn')) $('closeInspectorBtn').addEventListener('click', closeDrawers);
  backdrop.addEventListener('click', closeDrawers);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDrawers(); });

  function switchView(view) {
    if (!VIEW_TITLES[view]) return;
    currentView = view;
    $('activeViewTitle').textContent = (view === 'workspace' && incognitoMode) ? 'Incognito Session' : VIEW_TITLES[view];
    document.querySelectorAll('.view-panel').forEach(p => p.classList.toggle('active', p.id === `view-${view}`));
    document.querySelectorAll('.nav-item[data-view]').forEach(b => b.classList.toggle('active', b.dataset.view === view));

    closeDrawers();

    if (view === 'conversations') refreshConversations();
    if (view === 'projects') refreshProjects();
    if (view === 'tasks') refreshTasks();
    if (view === 'mcp') refreshMcp();
    if (view === 'integrations') refreshCatalog();
    if (view === 'skills') refreshSkills();
    if (view === 'memory') refreshMemory();
    if (view === 'email') loadEmailView();
    if (view === 'approvals') refreshApprovals();
    if (view === 'activity') refreshActivity();
    if (view === 'settings') {
      refreshBackgroundSettings();
      refreshProviderKeys();
    }
  }

  document.querySelectorAll('.nav-item[data-view]').forEach(btn => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });
  $('openSettingsBtn').addEventListener('click', () => switchView('settings'));
  $('approvalTopBtn').addEventListener('click', () => switchView('approvals'));
  $('inspManageMcp').addEventListener('click', () => switchView('mcp'));

  // ── Status & Metrics Polling ────────────────────────────────────────────
  let lastWorkspacePath = '';

  function renderWorkspaceInfo(ws) {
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
    if (lastWorkspacePath && lastWorkspacePath !== ws.path) {
      pushEvent(`Workspace switched → ${short}`);
    }
    lastWorkspacePath = ws.path;
  }

  if ($('workspaceTopPill')) {
    $('workspaceTopPill').addEventListener('click', async () => {
      const target = prompt('Switch active workspace (folder path or project name):', lastWorkspacePath || '');
      if (!target || !target.trim()) return;
      try {
        const res = await api('POST', '/api/workspace', { target: target.trim() });
        if (res.workspace) renderWorkspaceInfo(res.workspace);
        refreshStatus();
      } catch (err) {
        pushEvent(`Workspace switch failed: ${err.message}`, 'err');
        alert(err.message);
      }
    });
  }

  async function refreshStatus() {
    try {
      const s = await api('GET', '/api/status');
      if (s.workspace) renderWorkspaceInfo(s.workspace);
      const dot = $('statusDot');
      const txt = $('statusText');
      if (s.ready) {
        if (dot) dot.className = 'dot ok';
        if (txt) txt.textContent = 'Online';
        if ($('providerPill')) $('providerPill').textContent = `${s.provider} · ${s.model}`;
        updateComposerModelPill(s.provider, s.model);
        $('welcomeModel').textContent = s.model || '—';
        $('inspProvider').textContent = s.provider || '—';
        $('inspModel').textContent = s.model || '—';
      } else {
        if (dot) dot.className = 'dot warn';
        if (txt) txt.textContent = 'Setup Required';
        if ($('providerPill')) $('providerPill').textContent = 'Not configured';
        updateComposerModelPill(s.provider, s.model);
      }

      const auto = s.autonomous || {};
      const toolCount = auto.toolCount ?? 0;
      const connectedMcp = (auto.mcpServers || []).filter(m => m.status === 'connected').length;
      $('welcomeTools').textContent = String(toolCount);
      $('welcomeMcp').textContent = `${connectedMcp} connected`;
      $('inspTools').textContent = String(toolCount);
      $('inspEmail').textContent = auto.emailTriageActive ? 'Active' : 'Off';
      $('inspHeartbeat').textContent = auto.heartbeatActive ? 'Active' : 'Off';
      $('navTaskBadge').textContent = String((auto.queue?.queued || 0) + (auto.queue?.running || 0));
    } catch {
      if ($('statusDot')) $('statusDot').className = 'dot err';
      if ($('statusText')) $('statusText').textContent = 'Offline';
    }
  }

  function refreshMetrics() {
    return refreshMetricsPanel(incognitoMode);
  }

  // ── Agent Mode, Incognito Mode & Chat Workspace ─────────────────────────
  let agentMode = localStorage.getItem('han-agent-mode') !== 'off';
  let incognitoMode = false;

  function renderAgentMode() {
    $('agentToggle').textContent = agentMode ? 'Agent Mode: ON' : 'Chat Mode';
    $('agentToggle').classList.toggle('primary', agentMode);
    $('modePill').textContent = agentMode ? 'AGENT' : 'CHAT';
    $('modePill').className = agentMode ? 'pill accent hide-sm' : 'pill hide-sm';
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
    if (currentView === 'workspace') {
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

  function createAssistantTurn({ status = 'Thinking…', ts = null, content = null } = {}) {
    const timeLabel = ts ?? new Date().toLocaleTimeString('id-ID', { hour12: false });
    const div = document.createElement('div');
    div.className = 'turn assistant';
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
        <button type="button" class="turn-icon-btn" data-regen-btn title="Regenerate" aria-label="Regenerate">${ICON_REGEN_SVG}</button>
      </div>`;
    if (content !== null) {
      div.querySelector('[data-body]').appendChild(renderMarkdown(content));
    }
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

  function buildClientDiffFromTool(toolName, args) {
    if (!args) return null;
    if (toolName === 'edit_file' && typeof args.target === 'string' && typeof args.replacement === 'string') {
      const delLines = args.target.replace(/\r\n/g, '\n').split('\n');
      const addLines = args.replacement.replace(/\r\n/g, '\n').split('\n');
      const lines = [
        ...delLines.map(t => ({ type: 'del', text: t })),
        ...addLines.map(t => ({ type: 'add', text: t })),
      ];
      return {
        filePath: args.filePath || args.path || '',
        isNewFile: false,
        added: addLines.length,
        removed: delLines.length,
        truncated: lines.length > 100,
        lines: lines.slice(0, 100),
      };
    }
    if (toolName === 'write_file' && typeof args.content === 'string') {
      const addLines = args.content.replace(/\r\n/g, '\n').split('\n');
      return {
        filePath: args.filePath || args.path || '',
        isNewFile: true,
        added: addLines.length,
        removed: 0,
        truncated: addLines.length > 80,
        lines: addLines.slice(0, 80).map(t => ({ type: 'add', text: t })),
      };
    }
    return null;
  }

  function renderDiffPreviewHtml(diff) {
    if (!diff || !Array.isArray(diff.lines) || !diff.lines.length) return '';
    const fileLabel = escapeHtml(diff.filePath || 'file');
    const newBadge = diff.isNewFile ? '<span class="badge ok">New</span>' : '';
    const rows = diff.lines.map(l => {
      const prefix = l.type === 'add' ? '+ ' : (l.type === 'del' ? '- ' : '  ');
      return `<div class="diff-line ${escapeHtml(l.type)}">${prefix}${escapeHtml(l.text)}</div>`;
    }).join('');
    const truncNote = diff.truncated
      ? `<div class="diff-line ctx">… diff truncated …</div>`
      : '';
    return `
      <div class="diff-box">
        <div class="diff-head">
          <span class="truncate" title="${fileLabel}">${fileLabel}</span>
          <span class="diff-stats">
            ${newBadge}
            ${diff.added ? `<span class="text-success">+${diff.added}</span>` : ''}
            ${diff.removed ? `<span class="text-danger">-${diff.removed}</span>` : ''}
          </span>
        </div>
        <div class="diff-body">${rows}${truncNote}</div>
      </div>`;
  }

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

  // ── Shared CLI + Web Conversations History ──────────────────────────────
  let cachedConversations = [];
  let activeConvId = null;

  async function refreshConversationsCount() {
    try {
      const data = await api('GET', '/api/conversations');
      cachedConversations = data.conversations || [];
      activeConvId = data.activeId || null;
      $('navConvBadge').textContent = String(cachedConversations.length);
    } catch { /* offline */ }
  }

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
      btn.addEventListener('click', (e) => { e.stopPropagation(); loadSharedConversation(btn.dataset.convOpen); });
    });
    el.querySelectorAll('[data-conv-load]').forEach(card => {
      card.addEventListener('click', (e) => {
        if (e.target.closest('button')) return;
        loadSharedConversation(card.dataset.convLoad);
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
    await refreshConversationsCount();
    renderConversationsList();
  }

  async function loadSharedConversation(id) {
    try {
      if (incognitoMode) {
        await setIncognitoMode(false, { resetUi: false, silent: true });
      }
      const data = await api('GET', `/api/conversations/${encodeURIComponent(id)}`);
      const conv = data.conversation;
      activeConvId = conv.id;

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

      switchView('workspace');
      $('activeViewTitle').textContent = conv.title || 'Workspace';
      pushEvent(`Loaded conversation "${conv.title}" (${(conv.messages || []).length} msgs)`);
      refreshMetrics();
      scrollChat();
    } catch (err) {
      pushEvent(`Failed to load conversation: ${err.message}`, 'err');
    }
  }

  $('refreshConvsBtn').addEventListener('click', refreshConversations);
  $('convSearch').addEventListener('input', renderConversationsList);
  $('convsNewSessionBtn').addEventListener('click', async () => {
    $('newConvBtn').click();
    switchView('workspace');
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

  // ── Projects Intelligence View ──────────────────────────────────────────
  let projectsCache = [], selectedProjectId = null, selectedProjectTab = 'overview';

  async function loadMorningBriefing() {
    const card = $('morningBriefingCard');
    const body = $('morningBriefingBody');
    if (!card || !body) return;
    card.style.display = '';
    body.innerHTML = '<div class="list-item-sub">Generating morning briefing…</div>';
    try {
      const data = await api('GET', '/api/briefing/morning?sinceHours=24');
      if (data.config) {
        if ($('mbAutoToggle')) $('mbAutoToggle').checked = Boolean(data.config.enabled);
        if ($('mbCronInput')) $('mbCronInput').value = data.config.cron || '0 8 * * *';
      }
      body.innerHTML = '';
      body.appendChild(renderMarkdown(data.markdown || 'No briefing available.'));
    } catch (err) {
      body.innerHTML = `<div class="feedback show err">${escapeHtml(err.message)}</div>`;
    }
  }

  if ($('projMorningBriefingBtn')) $('projMorningBriefingBtn').addEventListener('click', loadMorningBriefing);
  if ($('mbCloseBtn')) $('mbCloseBtn').addEventListener('click', () => { if ($('morningBriefingCard')) $('morningBriefingCard').style.display = 'none'; });
  if ($('mbNotifyBtn')) {
    $('mbNotifyBtn').addEventListener('click', withBusy($('mbNotifyBtn'), 'Sending…', async () => {
      try {
        await api('POST', '/api/briefing/morning/run', { sinceHours: 24, notify: true });
        showFeedback('mbFeedback', 'Morning briefing sent to configured notification channels.', 'ok');
      } catch (err) {
        showFeedback('mbFeedback', err.message, 'err');
      }
    }));
  }
  if ($('mbSaveCfgBtn')) {
    $('mbSaveCfgBtn').addEventListener('click', async () => {
      try {
        const enabled = Boolean($('mbAutoToggle')?.checked);
        const cron = ($('mbCronInput')?.value || '0 8 * * *').trim();
        await api('POST', '/api/briefing/morning/config', { enabled, cron, sinceHours: 24 });
        showFeedback('mbFeedback', enabled ? `Daily morning briefing scheduled (${cron}).` : 'Daily morning briefing disabled.', 'ok');
      } catch (err) {
        showFeedback('mbFeedback', err.message, 'err');
      }
    });
  }

  async function refreshProjects() {
    try {
      const q = ($('projSearch')?.value || '').trim();
      const data = await api('GET', '/api/projects' + (q ? `?q=${encodeURIComponent(q)}` : ''));
      projectsCache = data.projects || [];
      if ($('navProjBadge')) $('navProjBadge').textContent = String(projectsCache.length);
      const el = $('projectsList');
      if (!el) return;
      if (!projectsCache.length) {
        el.innerHTML = '<div class="empty-state">No projects registered yet. Click Register Project to add a workspace.</div>';
        return;
      }
      if (!selectedProjectId || !projectsCache.some(p => p.id === selectedProjectId)) {
        selectedProjectId = projectsCache[0].id;
      }
      el.innerHTML = projectsCache.map(p => {
        const hs = p.health?.summary?.overallStatus;
        const hCls = hs === 'nominal' ? 'ok' : (hs === 'attention_needed' ? 'err' : (hs ? 'warn' : ''));
        return `
          <div class="list-item ${p.id === selectedProjectId ? 'selected' : ''}" data-proj-id="${escapeHtml(p.id)}">
            <div class="list-item-top">
              <strong style="font-size:13px;">${escapeHtml(p.name)}</strong>
              ${hs ? `<span class="badge ${hCls}">${escapeHtml(hs.replace('_', ' '))}</span>` : ''}
            </div>
            <div class="list-item-sub">${escapeHtml([p.runtime, ...(p.languages || []).slice(0, 2)].filter(Boolean).join(' · ') || 'Unanalyzed')}</div>
          </div>`;
      }).join('');
      el.querySelectorAll('[data-proj-id]').forEach(item => {
        item.addEventListener('click', () => {
          selectedProjectId = item.dataset.projId;
          refreshProjects();
        });
      });
      renderProjectDetail();
    } catch (err) {
      if ($('projectsList')) $('projectsList').innerHTML = `<div class="feedback show err">${escapeHtml(err.message)}</div>`;
    }
  }

  async function renderProjectDetail() {
    const panel = $('projectDetailPanel');
    if (!panel || !selectedProjectId) return;
    const proj = projectsCache.find(p => p.id === selectedProjectId);
    if (!proj) return;

    panel.innerHTML = `
      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;margin-bottom:10px;flex-wrap:wrap;">
          <div>
            <strong style="font-size:16px;">${escapeHtml(proj.name)}</strong>
            <div class="list-item-sub">${escapeHtml(proj.path)}${proj.git?.branch ? ` · branch: ${escapeHtml(proj.git.branch)}` : ''}</div>
            ${proj.description ? `<div style="font-size:12.5px;color:var(--text-secondary);margin-top:4px;">${escapeHtml(proj.description)}</div>` : ''}
          </div>
          <div style="display:flex;gap:6px;">
            <button class="btn sm primary" id="projAnalyzeNowBtn">Analyze</button>
            <button class="btn sm danger" id="projRemoveBtn">Remove</button>
          </div>
        </div>
        <div class="tabs" id="projDetailTabs">
          ${['overview', 'briefing', 'timeline', 'todos', 'memory', 'health'].map(tb =>
            `<button class="tab-btn ${selectedProjectTab === tb ? 'active' : ''}" data-ptab="${tb}">${tb[0].toUpperCase() + tb.slice(1)}</button>`
          ).join('')}
        </div>
        <div id="projTabBody"><div class="list-item-sub">Loading…</div></div>
      </div>`;

    panel.querySelectorAll('[data-ptab]').forEach(btn => {
      btn.addEventListener('click', () => {
        selectedProjectTab = btn.dataset.ptab;
        renderProjectDetail();
      });
    });

    $('projAnalyzeNowBtn').addEventListener('click', async () => {
      $('projAnalyzeNowBtn').disabled = true;
      $('projAnalyzeNowBtn').textContent = 'Analyzing…';
      try {
        await api('POST', `/api/projects/${encodeURIComponent(proj.id)}/analyze`, {});
        await refreshProjects();
      } catch (err) {
        $('projTabBody').innerHTML = `<div class="feedback show err">${escapeHtml(err.message)}</div>`;
      }
    });

    $('projRemoveBtn').addEventListener('click', async () => {
      await api('DELETE', `/api/projects/${encodeURIComponent(proj.id)}`);
      selectedProjectId = null;
      refreshProjects();
    });

    const body = $('projTabBody');
    try {
      if (selectedProjectTab === 'overview') {
        const pf = proj.profile || {};
        body.innerHTML = `
          <div class="kv-row"><span class="k">Project ID</span><span class="v">${escapeHtml(proj.id)}</span></div>
          <div class="kv-row"><span class="k">Runtime / PM</span><span class="v">${escapeHtml([proj.runtime, proj.packageManager].filter(Boolean).join(' · ') || '—')}</span></div>
          <div class="kv-row"><span class="k">Languages</span><span class="v">${escapeHtml((proj.languages || []).join(', ') || '—')}</span></div>
          <div class="kv-row"><span class="k">Frameworks</span><span class="v">${escapeHtml((proj.frameworks || []).join(', ') || '—')}</span></div>
          <div class="kv-row"><span class="k">Indexed Files</span><span class="v">${pf.totalIndexedFiles ?? 0} (${pf.excludedSensitiveCount ?? 0} sensitive excluded)</span></div>
          <div class="kv-row"><span class="k">Last Analyzed</span><span class="v">${proj.lastAnalyzedAt ? new Date(proj.lastAnalyzedAt).toLocaleString('id-ID') : 'Never'}</span></div>
          ${pf.topLevelDirs?.length ? `<div class="list-item-sub" style="margin-top:10px;">Dirs: ${escapeHtml(pf.topLevelDirs.join(', '))}</div>` : ''}
          ${pf.entryPoints?.length ? `<div class="list-item-sub">Entry points: ${escapeHtml(pf.entryPoints.join(', '))}</div>` : ''}`;
      } else if (selectedProjectTab === 'briefing') {
        const b = await api('GET', `/api/projects/${encodeURIComponent(proj.id)}/briefing`);
        body.innerHTML = `
          <div class="card-title">Suggested Next Steps</div>
          ${(b.suggestedNextSteps || []).map(s => `<div class="list-item" style="cursor:default;"><div>${escapeHtml(s.suggestion)}</div><div class="list-item-sub">${escapeHtml(s.basis)}</div></div>`).join('')}
          <div class="card-title" style="margin-top:12px;">Important Decisions (${b.importantDecisions.length})</div>
          ${b.importantDecisions.length ? b.importantDecisions.map(d => `<div class="list-item" style="cursor:default;"><strong>${escapeHtml(d.topic || 'Decision')}</strong>: ${escapeHtml(d.content)}${d.reasoning ? `<div class="list-item-sub">Why: ${escapeHtml(d.reasoning)}</div>` : ''}</div>`).join('') : '<div class="list-item-sub">No decisions recorded yet.</div>'}
          <div class="card-title" style="margin-top:12px;">Known Issues (${b.knownIssues.length})</div>
          ${b.knownIssues.length ? b.knownIssues.map(k => `<div class="list-item" style="cursor:default;">${escapeHtml(k.content)}</div>`).join('') : '<div class="list-item-sub">No known issues recorded.</div>'}`;
      } else if (selectedProjectTab === 'timeline') {
        const t = await api('GET', `/api/projects/${encodeURIComponent(proj.id)}/timeline?limit=30`);
        body.innerHTML = t.events.length ? t.events.map(e => `
          <div class="list-item" style="cursor:default;">
            <div class="list-item-top">
              <span class="badge ${e.verified ? 'ok' : ''}">${escapeHtml(e.type)}</span>
              <span class="list-item-sub" style="margin:0;">${new Date(e.timestamp).toLocaleString('id-ID')}</span>
            </div>
            <div style="font-size:12.5px;margin-top:4px;">${escapeHtml(e.description)}</div>
          </div>`).join('') : '<div class="empty-state">No timeline events yet. Click Analyze to sync Git and structure.</div>';
      } else if (selectedProjectTab === 'todos') {
        const d = await api('GET', `/api/projects/${encodeURIComponent(proj.id)}/todos`);
        body.innerHTML = (d.todos || []).length ? d.todos.map(td => `
          <div class="list-item" style="cursor:default;">
            <div class="list-item-top">
              <div><span class="badge ${td.tag === 'FIXME' ? 'warn' : ''}">${escapeHtml(td.tag)}</span> <span style="font-size:12.5px;">${escapeHtml(td.description)}</span></div>
              <span class="badge">${escapeHtml(td.status)}</span>
            </div>
            <div class="list-item-sub">${td.file ? `${escapeHtml(td.file)}:${td.line}` : 'manual'}${td.missingFromSource ? ' · comment removed from source (needs verification)' : ''}</div>
          </div>`).join('') : '<div class="empty-state">No TODO/FIXME items found.</div>';
      } else if (selectedProjectTab === 'memory') {
        const m = await api('GET', `/api/projects/${encodeURIComponent(proj.id)}/memory`);
        body.innerHTML = `
          <div style="display:flex;gap:8px;margin-bottom:10px;flex-wrap:wrap;">
            <select id="pmCat" style="width:140px;background:var(--bg);border:1px solid var(--border);border-radius:6px;padding:6px 8px;font-size:12px;">
              <option value="FACT">FACT</option><option value="DECISION">DECISION</option><option value="KNOWN_ISSUE">KNOWN_ISSUE</option><option value="PROGRESS">PROGRESS</option><option value="PREFERENCE">PREFERENCE</option>
            </select>
            <input id="pmTopic" placeholder="Topic (optional)" style="width:150px;background:var(--bg);border:1px solid var(--border);border-radius:6px;padding:6px 8px;font-size:12px;">
            <input id="pmContent" placeholder="Record project fact, decision, or known issue…" style="flex:1;min-width:180px;background:var(--bg);border:1px solid var(--border);border-radius:6px;padding:6px 8px;font-size:12px;">
            <button class="btn sm primary" id="pmAddBtn">Add</button>
          </div>
          ${m.entries.length ? m.entries.map(e => `
            <div class="list-item" style="cursor:default;">
              <div class="list-item-top">
                <div><span class="badge accent">${escapeHtml(e.category)}</span> ${e.topic ? `<strong style="font-size:12px;">${escapeHtml(e.topic)}</strong>` : ''} <span class="badge">${escapeHtml(e.confidence)}</span></div>
                <button class="btn sm danger" data-pm-del="${escapeHtml(e.id)}">Delete</button>
              </div>
              <div style="font-size:12.5px;margin-top:5px;">${escapeHtml(e.content)}</div>
            </div>`).join('') : '<div class="empty-state">No project memories recorded yet.</div>'}`;

        $('pmAddBtn').addEventListener('click', async () => {
          const content = $('pmContent').value.trim();
          if (!content) return;
          await api('POST', `/api/projects/${encodeURIComponent(proj.id)}/memory`, {
            category: $('pmCat').value,
            topic: $('pmTopic').value.trim(),
            content,
          });
          renderProjectDetail();
        });
        body.querySelectorAll('[data-pm-del]').forEach(btn => {
          btn.addEventListener('click', async () => {
            await api('DELETE', `/api/projects/${encodeURIComponent(proj.id)}/memory/${encodeURIComponent(btn.dataset.pmDel)}`);
            renderProjectDetail();
          });
        });
      } else if (selectedProjectTab === 'health') {
        const h = await api('GET', `/api/projects/${encodeURIComponent(proj.id)}/health`);
        body.innerHTML = `
          <div class="list-item-sub" style="margin-bottom:10px;">Analyzed: ${new Date(h.analyzedAt).toLocaleString('id-ID')} · ${h.summary.problems} problem(s), ${h.summary.warnings} warning(s)</div>
          ${Object.entries(h.categories || {}).map(([k, v]) => `
            <div class="list-item" style="cursor:default;">
              <div class="list-item-top"><strong style="font-size:12.5px;">${escapeHtml(k)}</strong><span class="badge ${v.status === 'healthy' ? 'ok' : (v.status === 'problem' ? 'err' : 'warn')}">${escapeHtml(v.status)}</span></div>
              ${(v.findings || []).map(f => `<div style="font-size:12px;color:var(--text-secondary);margin-top:4px;">[${escapeHtml(f.severity)}] ${escapeHtml(f.message)}</div>`).join('')}
            </div>`).join('')}`;
      }
    } catch (err) {
      body.innerHTML = `<div class="feedback show err">${escapeHtml(err.message)}</div>`;
    }
  }

  if ($('projNewBtn')) $('projNewBtn').addEventListener('click', () => { $('projRegisterCard').style.display = 'block'; });
  if ($('projRegCancel')) $('projRegCancel').addEventListener('click', () => { $('projRegisterCard').style.display = 'none'; });
  if ($('projRegSubmit')) $('projRegSubmit').addEventListener('click', async () => {
    const p = $('projRegPath').value.trim();
    if (!p) return showFeedback('projRegFeedback', 'Workspace path is required.', 'err');
    try {
      const res = await api('POST', '/api/projects', { path: p, name: $('projRegName').value.trim(), description: $('projRegDesc').value.trim(), analyze: true });
      selectedProjectId = res.project.id;
      $('projRegisterCard').style.display = 'none';
      $('projRegPath').value = '';
      $('projRegName').value = '';
      $('projRegDesc').value = '';
      refreshProjects();
    } catch (err) { showFeedback('projRegFeedback', err.message, 'err'); }
  });
  if ($('refreshProjectsBtn')) $('refreshProjectsBtn').addEventListener('click', refreshProjects);
  if ($('projSearch')) $('projSearch').addEventListener('input', refreshProjects);

  // ── Autonomous Tasks (Lifecycle) ────────────────────────────────────────
  let taskFilterState = '';

  function stateBadgeClass(state) {
    if (state === 'COMPLETED') return 'ok';
    if (state === 'FAILED' || state === 'CANCELLED') return 'err';
    if (state === 'WAITING_APPROVAL' || state === 'INTERRUPTED' || state === 'RECOVERING') return 'warn';
    if (state === 'RUNNING' || state === 'PLANNING' || state === 'VERIFYING') return 'accent';
    return '';
  }

  function verificationBadge(v) {
    if (!v || !v.verdict) return '';
    const cls = v.verdict === 'PASS' ? 'ok' : (v.verdict === 'FAIL' ? 'err' : 'warn');
    return `<span class="badge ${cls}">Verify: ${escapeHtml(v.verdict)}</span>`;
  }

  async function refreshTasks() {
    try {
      const qs = taskFilterState ? `?limit=40&state=${encodeURIComponent(taskFilterState)}` : '?limit=40';
      const data = await api('GET', `/api/autonomous/tasks${qs}`);
      const tasks = data.tasks || [];
      const st = data.stats || {};
      const scheduledOneShot = data.scheduledOneShot || [];
      const cronSchedules = data.cronSchedules || [];

      const schedWrap = $('scheduledTasksWrap');
      const schedList = $('scheduledTasksList');
      const totalScheduled = scheduledOneShot.length + cronSchedules.length;
      if (schedWrap && schedList) {
        if (totalScheduled > 0) {
          schedWrap.style.display = '';
          if ($('scheduledTasksCount')) $('scheduledTasksCount').textContent = String(totalScheduled);
          const oneShotHtml = scheduledOneShot.map(s => `
            <div class="list-item" style="cursor:default;">
              <div class="list-item-top">
                <strong style="font-size:13px;">${escapeHtml(s.goal)}</strong>
                <div style="display:flex;gap:6px;align-items:center;">
                  <span class="badge accent">SCHEDULED</span>
                  <button class="btn sm danger" data-sched-cancel="${escapeHtml(s.id)}">Cancel</button>
                </div>
              </div>
              <div class="list-item-sub">Runs at ${escapeHtml(new Date(s.runAt).toLocaleString('id-ID'))} · priority ${escapeHtml(s.priority || 'NORMAL')}${(s.expectedOutputs || []).length ? ` · outputs: ${escapeHtml(s.expectedOutputs.join(', '))}` : ''}</div>
            </div>`).join('');
          const cronHtml = cronSchedules.map(c => `
            <div class="list-item" style="cursor:default;">
              <div class="list-item-top">
                <strong style="font-size:13px;">${escapeHtml(c.goal || c.id)}</strong>
                <div style="display:flex;gap:6px;align-items:center;">
                  <span class="badge ok">CRON · ${escapeHtml(c.cron)}</span>
                  <button class="btn sm danger" data-sched-cancel="${escapeHtml(c.id)}">Remove</button>
                </div>
              </div>
              <div class="list-item-sub">Recurring schedule · ID: ${escapeHtml(c.id)}</div>
            </div>`).join('');
          schedList.innerHTML = oneShotHtml + cronHtml;
          schedList.querySelectorAll('[data-sched-cancel]').forEach(btn => {
            btn.addEventListener('click', async () => {
              btn.disabled = true;
              try {
                await api('POST', `/api/autonomous/scheduled/${encodeURIComponent(btn.dataset.schedCancel)}/cancel`, {});
                refreshTasks();
              } catch (err) {
                showFeedback('taskFeedback', err.message, 'err');
              }
            });
          });
        } else {
          schedWrap.style.display = 'none';
          schedList.innerHTML = '';
        }
      }

      if ($('tasksSummaryLine')) {
        $('tasksSummaryLine').textContent = `${st.total || 0} total · ${totalScheduled} scheduled · ${st.running || 0} active · ${st.waiting_approval || 0} approval · ${st.interrupted || 0} interrupted`;
      }

      const el = $('tasksList');
      if (!tasks.length) {
        el.innerHTML = '<div class="empty-state">No autonomous tasks match this view.</div>';
        return;
      }

      el.innerHTML = tasks.map(t => {
        const state = t.state || String(t.status || 'PENDING').toUpperCase();
        const badge = stateBadgeClass(state);
        const dur = t.durationMs ? ` · ${(t.durationMs / 1000).toFixed(1)}s` : '';
        const subtasks = Array.isArray(t.subtasks) ? t.subtasks : [];
        const doneSub = subtasks.filter(s => s.status === 'COMPLETED').length;
        const pct = subtasks.length ? Math.round((doneSub / subtasks.length) * 100) : (state === 'COMPLETED' ? 100 : 0);
        const maxR = t.retryPolicy?.maxRetries ?? 3;
        const retryInfo = (t.retryCount || 0) > 0 ? ` · retries ${t.retryCount}/${maxR}` : '';
        const isTerminal = ['COMPLETED', 'FAILED', 'CANCELLED'].includes(state);
        const canRetry = ['FAILED', 'CANCELLED', 'INTERRUPTED'].includes(state);
        const canResume = t.paused || state === 'INTERRUPTED';

        const subtasksHtml = subtasks.length > 0 ? `
          <div style="margin-top:10px;">
            <div style="display:flex;justify-content:space-between;font-size:11.5px;color:var(--text-muted);margin-bottom:4px;" class="mono">
              <span>Subtasks (${doneSub}/${subtasks.length}) · stage: ${escapeHtml(t.currentStage || state.toLowerCase())}</span>
              <span>${pct}%</span>
            </div>
            <div style="height:4px;background:var(--surface);border-radius:99px;overflow:hidden;margin-bottom:8px;">
              <div style="height:100%;width:${pct}%;background:var(--accent);"></div>
            </div>
            <div style="display:flex;flex-direction:column;gap:4px;">
              ${subtasks.map(s => {
                const sCls = s.status === 'COMPLETED' ? 'ok' : (s.status === 'FAILED' ? 'err' : (s.status === 'RUNNING' ? 'accent' : ''));
                return `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:12px;">
                  <span style="color:var(--text-secondary);">${escapeHtml(s.title)}</span>
                  <span class="badge ${sCls}">${escapeHtml(s.status)}</span>
                </div>`;
              }).join('')}
            </div>
          </div>` : '';

        const history = Array.isArray(t.history) ? t.history.slice(-8) : [];
        const checkpoints = Array.isArray(t.checkpoints) ? t.checkpoints : [];
        const timelineHtml = history.length ? `
          <details style="margin-top:10px;">
            <summary class="mono" style="font-size:11.5px;color:var(--text-muted);cursor:pointer;">
              Execution Timeline (${history.length} events · ${checkpoints.length} checkpoints)
            </summary>
            <div style="margin-top:6px;padding-left:10px;border-left:1px solid var(--border);display:flex;flex-direction:column;gap:4px;">
              ${history.map(h => `<div class="mono" style="font-size:11px;color:var(--text-secondary);">
                <span style="color:var(--text-muted);">${new Date(h.at).toLocaleTimeString('id-ID', { hour12: false })}</span>
                ${h.from ? `${escapeHtml(h.from)} → ` : ''}<strong>${escapeHtml(h.to)}</strong>
                ${h.reason ? `· ${escapeHtml(h.reason)}` : ''}
              </div>`).join('')}
            </div>
          </details>` : '';

        return `
          <div class="card">
            <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:10px; margin-bottom:6px; flex-wrap:wrap;">
              <strong style="font-size:13.5px; flex:1;">${escapeHtml(t.goal)}</strong>
              <div style="display:flex; gap:5px; flex-wrap:wrap; align-items:center;">
                <span class="badge">${escapeHtml(t.priority || 'NORMAL')}</span>
                ${t.paused ? '<span class="badge warn">PAUSED</span>' : ''}
                ${verificationBadge(t.verification)}
                <span class="badge ${badge}">${escapeHtml(state)}</span>
              </div>
            </div>
            <div class="list-item-sub">${escapeHtml(t.id)} · ${escapeHtml(t.source)} · ${t.steps || 0} steps${dur}${retryInfo} · ${new Date(t.createdAt).toLocaleString('id-ID')}</div>
            ${subtasksHtml}
            ${t.pendingApprovals?.length ? `<div class="feedback show" style="border-color:var(--warning);color:var(--warning);">Waiting approval: ${escapeHtml(t.pendingApprovals.map(a => a.toolName || a.id).join(', '))}</div>` : ''}
            ${t.response ? `<div style="margin-top:10px; font-size:12.5px; color:var(--text-secondary); white-space:pre-wrap;">${escapeHtml(t.response.slice(0, 800))}</div>` : ''}
            ${t.lastError?.message || t.error ? `<div class="feedback show err">${t.lastError?.category ? `[${escapeHtml(t.lastError.category)}] ` : ''}${escapeHtml(t.lastError?.message || t.error)}</div>` : ''}
            ${timelineHtml}
            <div style="display:flex; gap:6px; justify-content:flex-end; margin-top:10px; flex-wrap:wrap;">
              ${!isTerminal && !t.paused ? `<button class="btn sm" data-task-act="pause" data-task-id="${escapeHtml(t.id)}">Pause</button>` : ''}
              ${canResume ? `<button class="btn sm primary" data-task-act="resume" data-task-id="${escapeHtml(t.id)}">Resume</button>` : ''}
              ${canRetry ? `<button class="btn sm primary" data-task-act="retry" data-task-id="${escapeHtml(t.id)}">Retry</button>` : ''}
              ${!isTerminal ? `<button class="btn sm danger" data-task-act="cancel" data-task-id="${escapeHtml(t.id)}">Cancel</button>` : ''}
            </div>
          </div>`;
      }).join('');

      el.querySelectorAll('button[data-task-act]').forEach(btn => {
        btn.addEventListener('click', async () => {
          const act = btn.dataset.taskAct;
          const id = btn.dataset.taskId;
          btn.disabled = true;
          try {
            await api('POST', `/api/autonomous/tasks/${encodeURIComponent(id)}/${act}`, {});
            showFeedback('taskFeedback', `Task ${id}: ${act} succeeded.`, 'ok');
            refreshTasks();
            refreshStatus();
          } catch (err) {
            showFeedback('taskFeedback', err.message, 'err');
            btn.disabled = false;
          }
        });
      });
    } catch (err) {
      $('tasksList').innerHTML = `<div class="feedback show err">${escapeHtml(err.message)}</div>`;
    }
  }

  document.querySelectorAll('#taskStateFilters button[data-task-filter]').forEach(btn => {
    btn.addEventListener('click', () => {
      taskFilterState = btn.dataset.taskFilter || '';
      document.querySelectorAll('#taskStateFilters button[data-task-filter]').forEach(b => {
        b.classList.toggle('primary', b === btn);
      });
      refreshTasks();
    });
  });

  $('enqueueTaskBtn').addEventListener('click', withBusy($('enqueueTaskBtn'), 'Queuing…', async () => {
    const goal = $('autoGoalInput').value.trim();
    if (!goal) return showFeedback('taskFeedback', 'Goal is required.', 'err');
    const priority = $('autoGoalPriority')?.value || 'NORMAL';
    const expectedOutputs = ($('autoGoalOutputs')?.value || '').split(',').map(s => s.trim()).filter(Boolean);
    try {
      const res = await api('POST', '/api/autonomous/run', {
        goal,
        priority,
        expectedOutputs,
        notifyOnComplete: $('autoGoalNotify').checked,
      });
      $('autoGoalInput').value = '';
      if ($('autoGoalOutputs')) $('autoGoalOutputs').value = '';
      showFeedback('taskFeedback', `Queued task ${res.task.id} (${res.task.priority})`, 'ok');
      refreshTasks();
      refreshStatus();
    } catch (err) { showFeedback('taskFeedback', err.message, 'err'); }
  }));

  if ($('emergencyStopBtn')) {
    $('emergencyStopBtn').addEventListener('click', async () => {
      try {
        const res = await api('POST', '/api/autonomous/emergency-stop', { reason: 'Emergency stop from Web Workspace' });
        showFeedback('taskFeedback', `Emergency stop executed (${res.affectedCount} task(s) cancelled).`, 'ok');
        refreshTasks();
        refreshStatus();
      } catch (err) { showFeedback('taskFeedback', err.message, 'err'); }
    });
  }

  $('refreshTasksBtn').addEventListener('click', refreshTasks);
  $('reloadTriggersBtn').addEventListener('click', async () => {
    try {
      await api('POST', '/api/autonomous/reload', {});
      showFeedback('taskFeedback', 'Autonomous triggers reloaded.', 'ok');
      refreshStatus();
    } catch (err) { showFeedback('taskFeedback', err.message, 'err'); }
  });

  // ── MCP Servers Management ──────────────────────────────────────────────
  let mcpServers = [], mcpPresets = [], mcpSelected = null;

  function mcpBadge(status) {
    if (status === 'connected') return '<span class="badge ok">Connected</span>';
    if (status === 'auth_required') return '<span class="badge warn">Auth Required</span>';
    if (status === 'error') return '<span class="badge err">Error</span>';
    if (status === 'disabled') return '<span class="badge">Disabled</span>';
    return `<span class="badge warn">${escapeHtml(status)}</span>`;
  }

  function syncTransportFields() {
    const t = $('mcpTransport').value;
    $('stdioFields').style.display = t === 'stdio' ? '' : 'none';
    $('httpFields').style.display = t === 'stdio' ? 'none' : '';
  }
  $('mcpTransport').addEventListener('change', syncTransportFields);

  document.querySelectorAll('[data-mcp-tab]').forEach(btn => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.mcpTab;
      document.querySelectorAll('[data-mcp-tab]').forEach(b => b.classList.toggle('active', b === btn));
      $('mcpTabForm').style.display = tab === 'form' ? '' : 'none';
      $('mcpTabImport').style.display = tab === 'import' ? '' : 'none';
      $('mcpTabTools').style.display = tab === 'tools' ? '' : 'none';
      if (tab === 'tools') loadAllToolsTable();
    });
  });

  async function loadAllToolsTable() {
    try {
      const data = await api('GET', '/api/tools');
      const tools = data.tools || [];
      $('allToolsTable').innerHTML = tools.length
        ? `<table class="table"><thead><tr><th>Tool</th><th>Risk</th><th>Source</th></tr></thead><tbody>${
            tools.map(t => `<tr><td class="mono">${escapeHtml(t.name)}</td><td><span class="badge ${t.riskLevel === 'read' ? 'ok' : 'warn'}">${escapeHtml(t.riskLevel)}</span></td><td class="mono" style="color:var(--text-muted);">${escapeHtml(t.source)}</td></tr>`).join('')
          }</tbody></table>`
        : '<div class="empty-state">No tools registered.</div>';
    } catch (err) {
      $('allToolsTable').innerHTML = `<div class="feedback show err">${escapeHtml(err.message)}</div>`;
    }
  }

  function fillMcpForm(cfg = {}) {
    $('mcpName').value = cfg.name || '';
    $('mcpTransport').value = cfg.transport || (cfg.url ? 'http' : 'stdio');
    $('mcpCommand').value = cfg.command || '';
    $('mcpCwd').value = cfg.cwd || '';
    $('mcpArgs').value = (cfg.args || []).join('\n');
    $('mcpEnv').value = Object.entries(cfg.env || {}).map(([k, v]) => `${k}=${v}`).join('\n');
    $('mcpUrl').value = cfg.url || '';
    $('mcpHeaders').value = Object.entries(cfg.headers || {}).map(([k, v]) => `${k}: ${v}`).join('\n');
    $('mcpRisk').value = cfg.defaultRiskLevel || '';
    $('mcpTimeout').value = cfg.timeoutMs || '';
    $('mcpEnabled').checked = cfg.enabled !== false;
    syncTransportFields();
  }

  function readMcpForm() {
    return {
      name: $('mcpName').value.trim(),
      transport: $('mcpTransport').value,
      command: $('mcpCommand').value.trim(),
      cwd: $('mcpCwd').value.trim(),
      args: $('mcpArgs').value,
      env: $('mcpEnv').value,
      url: $('mcpUrl').value.trim(),
      headers: $('mcpHeaders').value,
      defaultRiskLevel: $('mcpRisk').value,
      timeoutMs: $('mcpTimeout').value ? Number($('mcpTimeout').value) : undefined,
      enabled: $('mcpEnabled').checked,
    };
  }

  function selectMcp(name) {
    mcpSelected = name;
    const s = mcpServers.find(x => x.name === name);
    fillMcpForm(s || {});
    $('mcpDelete').style.display = s ? '' : 'none';
    $('mcpPreset').value = '';
    hideFeedback('mcpFeedback');
    if (s?.status === 'error' || s?.status === 'auth_required') {
      showFeedback('mcpFeedback', s.error || s.status, 'err');
    } else if (s?.toolDetails?.length) {
      showFeedback('mcpFeedback', `Connected — ${s.toolCount} tools:\n` + s.toolDetails.map(t => `• ${t.name} [${t.riskLevel}]`).join('\n'), 'ok');
    }
    renderMcpLists();
  }

  function renderMcpLists() {
    const connected = mcpServers.filter(s => s.status === 'connected').length;
    $('navMcpBadge').textContent = `${connected}/${mcpServers.length}`;
    $('navMcpBadge').className = connected > 0 ? 'nav-badge ok' : 'nav-badge';

    // Inspector compact list
    $('inspMcpList').innerHTML = mcpServers.length
      ? mcpServers.map(s => `<div class="kv-row"><span class="k mono">${escapeHtml(s.name)}</span>${mcpBadge(s.status)}</div>`).join('')
      : '<div class="list-item-sub">No MCP servers configured.</div>';

    // Main MCP master list
    const listEl = $('mcpServerList');
    if (!mcpServers.length) {
      listEl.innerHTML = '<div class="empty-state">No MCP servers configured.</div>';
      return;
    }
    listEl.innerHTML = mcpServers.map(s => `
      <div class="list-item ${s.name === mcpSelected ? 'selected' : ''}" data-mcp-sel="${escapeHtml(s.name)}">
        <div class="list-item-top">
          <strong class="mono" style="font-size:12.5px;">${escapeHtml(s.name)}</strong>
          ${mcpBadge(s.status)}
        </div>
        <div class="list-item-sub">${escapeHtml(s.transport)} · ${s.toolCount} tools${s.auth?.type === 'oauth' ? ' · OAuth' : ''}</div>
        <div style="margin-top:8px; display:flex; gap:6px;">
          <button class="btn sm" data-mcp-toggle="${escapeHtml(s.name)}">${s.enabled ? 'Disable' : 'Enable'}</button>
        </div>
      </div>`).join('');

    listEl.querySelectorAll('[data-mcp-sel]').forEach(el => {
      el.addEventListener('click', (e) => {
        if (e.target.closest('[data-mcp-toggle]')) return;
        selectMcp(el.dataset.mcpSel);
      });
    });
    listEl.querySelectorAll('[data-mcp-toggle]').forEach(btn => {
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        try {
          await api('POST', `/api/mcp/servers/${encodeURIComponent(btn.dataset.mcpToggle)}/toggle`, {});
          await refreshMcp();
          refreshStatus();
        } catch (err) { showFeedback('mcpFeedback', err.message, 'err'); }
      });
    });
  }

  async function refreshMcp() {
    try {
      const data = await api('GET', '/api/mcp');
      mcpServers = data.servers || [];
      mcpPresets = data.presets || [];
      const presetSel = $('mcpPreset');
      if (presetSel.options.length <= 1 && mcpPresets.length) {
        presetSel.innerHTML = '<option value="">— Select preset —</option>' +
          mcpPresets.map(p => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.label)}</option>`).join('');
      }
      renderMcpLists();
    } catch { /* offline */ }
  }

  $('mcpNew').addEventListener('click', () => selectMcp(null));
  $('mcpPreset').addEventListener('change', () => {
    const p = mcpPresets.find(x => x.id === $('mcpPreset').value);
    if (!p) return;
    fillMcpForm({ name: $('mcpName').value.trim() || p.id, ...p.config });
    if (p.hint) showFeedback('mcpFeedback', p.hint);
  });

  $('mcpDiscoverBtn').addEventListener('click', withBusy($('mcpDiscoverBtn'), 'Detecting…', async () => {
    const url = $('mcpUrl').value.trim();
    if (!url) return showFeedback('mcpFeedback', 'Enter a Custom MCP URL first.', 'err');
    try {
      const d = await api('POST', '/api/mcp/discover', { url });
      if (d.recommendedTransport) { $('mcpTransport').value = d.recommendedTransport; syncTransportFields(); }
      if (d.oauthDetected) {
        showFeedback('mcpFeedback', `OAuth 2.0 detected!\nAuth URL: ${d.authorizationUrl}\nToken URL: ${d.tokenUrl}\nScopes: ${(d.scopesSupported || []).join(' ')}\n\nTip: Use "OAuth Integrations → Add Custom URL" to connect with OAuth, or enter a static Bearer token above.`, 'ok');
      } else {
        showFeedback('mcpFeedback', d.message || 'Ready to connect via HTTP/SSE.', 'ok');
      }
    } catch (err) { showFeedback('mcpFeedback', err.message, 'err'); }
  }));

  $('mcpTest').addEventListener('click', withBusy($('mcpTest'), 'Testing…', async () => {
    showFeedback('mcpFeedback', 'Starting server and discovering tools…');
    try {
      const data = await api('POST', '/api/mcp/test', { ...readMcpForm(), originalName: mcpSelected });
      if (data.ok) {
        showFeedback('mcpFeedback', `Connected in ${(data.durationMs / 1000).toFixed(1)}s — ${data.tools.length} tools:\n` +
          data.tools.map(t => `• ${t.name} [${t.riskLevel}] ${t.description || ''}`).join('\n'), 'ok');
      } else {
        showFeedback('mcpFeedback', data.error || 'Connection test failed', 'err');
      }
    } catch (err) { showFeedback('mcpFeedback', err.message, 'err'); }
  }));

  $('mcpSave').addEventListener('click', withBusy($('mcpSave'), 'Saving…', async () => {
    const form = readMcpForm();
    if (!form.name) return showFeedback('mcpFeedback', 'Server name is required.', 'err');
    try {
      const data = mcpSelected
        ? await api('PUT', `/api/mcp/servers/${encodeURIComponent(mcpSelected)}`, form)
        : await api('POST', '/api/mcp/servers', form);
      mcpSelected = data.server?.name || form.name;
      await refreshMcp();
      selectMcp(mcpSelected);
      refreshStatus();
      pushEvent(`Saved MCP server "${mcpSelected}" (${data.connection?.status})`);
    } catch (err) { showFeedback('mcpFeedback', err.message, 'err'); }
  }));

  $('mcpDelete').addEventListener('click', async () => {
    if (!mcpSelected || !confirm(`Delete MCP server "${mcpSelected}"?`)) return;
    try {
      await api('DELETE', `/api/mcp/servers/${encodeURIComponent(mcpSelected)}`);
      pushEvent(`Deleted MCP server "${mcpSelected}"`);
      mcpSelected = null;
      await refreshMcp();
      selectMcp(null);
      refreshStatus();
    } catch (err) { showFeedback('mcpFeedback', err.message, 'err'); }
  });

  $('mcpReloadAll').addEventListener('click', withBusy($('mcpReloadAll'), 'Reconnecting…', async () => {
    try {
      await api('POST', '/api/mcp/reload', {});
      await refreshMcp();
      refreshStatus();
      pushEvent('Reconnected all MCP servers');
    } catch (err) { showFeedback('mcpFeedback', err.message, 'err'); }
  }));

  $('mcpImportBtn').addEventListener('click', withBusy($('mcpImportBtn'), 'Importing…', async () => {
    try {
      const json = JSON.parse($('mcpImportText').value);
      const data = await api('POST', '/api/mcp/import', { json, overwrite: $('mcpImportOverwrite').checked });
      showFeedback('mcpFeedback', `Added: ${data.added.length}, Updated: ${data.updated.length}, Skipped: ${data.skipped.length}`, 'ok');
      await refreshMcp();
      refreshStatus();
    } catch (err) { showFeedback('mcpFeedback', err.message, 'err'); }
  }));

  $('mcpExport').addEventListener('click', async () => {
    try {
      const data = await api('GET', '/api/mcp/export');
      $('mcpImportText').value = JSON.stringify(data, null, 2);
      showFeedback('mcpFeedback', 'Loaded current config (secrets masked).');
    } catch (err) { showFeedback('mcpFeedback', err.message, 'err'); }
  });

  // ── OAuth 2.0 Integrations Catalog ──────────────────────────────────────
  let catalogProviders = [], catalogSelected = null;

  function oauthBadge(st) {
    if (st === 'connected') return '<span class="badge ok">Connected</span>';
    if (st === 'reconnect_required') return '<span class="badge warn">Reconnect</span>';
    return '<span class="badge">Disconnected</span>';
  }

  async function refreshCatalog() {
    try {
      const data = await api('GET', '/api/integrations');
      catalogProviders = data.providers || [];
      if (!catalogSelected && catalogProviders.length) catalogSelected = catalogProviders[0].id;
      renderCatalogList();
      if (catalogSelected) renderCatalogDetail(catalogSelected);
    } catch (err) {
      $('catDetail').innerHTML = `<div class="feedback show err">${escapeHtml(err.message)}</div>`;
    }
  }

  function renderCatalogList() {
    const q = ($('catSearch').value || '').toLowerCase().trim();
    const list = catalogProviders.filter(p => !q || p.name.toLowerCase().includes(q) || p.id.includes(q) || (p.category || '').toLowerCase().includes(q));
    $('catProviderList').innerHTML = list.length
      ? list.map(p => `
          <div class="list-item ${p.id === catalogSelected ? 'selected' : ''}" data-pid="${escapeHtml(p.id)}">
            <div class="list-item-top"><strong>${escapeHtml(p.name)}</strong>${oauthBadge(p.status)}</div>
            <div class="list-item-sub">${escapeHtml(p.category || '')} · ${p.connections.length} account(s)</div>
          </div>`).join('')
      : '<div class="empty-state">No matching providers.</div>';

    $('catProviderList').querySelectorAll('[data-pid]').forEach(el => {
      el.addEventListener('click', () => {
        catalogSelected = el.dataset.pid;
        renderCatalogList();
        renderCatalogDetail(catalogSelected);
      });
    });
  }

  function renderCatalogDetail(pid) {
    const p = catalogProviders.find(x => x.id === pid);
    if (!p) return;
    const defaultRedirect = `${location.origin}/api/oauth/callback`;
    const accts = p.connections.length
      ? p.connections.map(c => `
          <div class="list-item" style="cursor:default;">
            <div class="list-item-top">
              <div><strong>${escapeHtml(c.label || c.accountId)}</strong> <span class="mono" style="color:var(--text-muted);font-size:11px;">(${escapeHtml(c.accountId)})</span></div>
              ${oauthBadge(c.status)}
            </div>
            <div class="list-item-sub">MCP: ${escapeHtml(c.mcpStatus)} · ${c.toolCount} tools · Expires: ${c.expiresAt ? new Date(c.expiresAt).toLocaleString('id-ID') : 'n/a'}</div>
            <div style="margin-top:6px;display:flex;flex-wrap:wrap;gap:4px;">
              ${(c.scopes || []).map(sc => `<span class="badge">${escapeHtml(sc)}</span>`).join('') || '<span class="list-item-sub">Default scopes</span>'}
            </div>
            ${(c.lastError || c.mcpError) ? `<div class="feedback show err">${escapeHtml(c.lastError || c.mcpError)}</div>` : ''}
            <div style="margin-top:8px;display:flex;gap:6px;">
              <button class="btn sm" data-reconn="${escapeHtml(c.accountId)}">Reconnect</button>
              <button class="btn sm danger" data-disconn="${escapeHtml(c.accountId)}">Disconnect</button>
            </div>
          </div>`).join('')
      : '<div class="empty-state">No accounts connected yet.</div>';

    $('catDetail').innerHTML = `
      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;">
          <div>
            <h2 style="margin:0;font-size:16px;">${escapeHtml(p.name)}</h2>
            <p style="margin:4px 0 0;color:var(--text-secondary);font-size:13px;">${escapeHtml(p.description)}</p>
          </div>
          ${p.docsUrl ? `<a class="btn sm" href="${escapeHtml(p.docsUrl)}" target="_blank" rel="noopener" style="text-decoration:none;">Docs ↗</a>` : ''}
        </div>
        ${(p.setupNotes || []).length ? `<ul style="margin:12px 0 0;padding-left:18px;color:var(--text-muted);font-size:12px;">${p.setupNotes.map(n => `<li>${escapeHtml(n)}</li>`).join('')}</ul>` : ''}
      </div>

      <div class="card">
        <div class="card-title">Connected Accounts</div>
        ${accts}
        <div style="display:flex;gap:8px;margin-top:12px;">
          <input id="catAccountId" class="mono" value="default" placeholder="Account ID (e.g. default, work)" style="flex:1;background:var(--bg);border:1px solid var(--border);border-radius:var(--radius-sm);color:var(--text);padding:6px 10px;">
          <button class="btn primary" id="catConnectBtn">Connect via OAuth</button>
        </div>
      </div>

      <div class="card">
        <div class="card-title">OAuth Client Configuration (Encrypted)</div>
        <div class="grid-2">
          <div class="field">
            <label>Client ID</label>
            <input id="catClientId" class="mono" value="${escapeHtml(p.client.clientId || '')}" placeholder="Client ID">
          </div>
          <div class="field">
            <label>Client Secret ${p.client.hasClientSecret ? '<span style="color:var(--accent);">(saved)</span>' : ''}</label>
            <input id="catClientSecret" class="mono" type="password" placeholder="${p.client.hasClientSecret ? '•••• (leave blank to keep)' : 'Client Secret'}">
          </div>
        </div>
        <div class="grid-2">
          <div class="field">
            <label>Redirect URI</label>
            <input id="catRedirectUri" class="mono" value="${escapeHtml(p.client.redirectUri || defaultRedirect)}">
          </div>
          <div class="field">
            <label>MCP Endpoint URL</label>
            <input id="catMcpUrl" class="mono" value="${escapeHtml(p.mcpUrl || '')}" placeholder="https://.../mcp">
          </div>
        </div>
        <div class="field">
          <label>Scopes (space-separated)</label>
          <input id="catScopes" class="mono" value="${escapeHtml((p.client.scopes || []).join(' '))}">
        </div>
        <div style="display:flex;justify-content:flex-end;">
          <button class="btn primary" id="catSaveClient">Save OAuth Credentials</button>
        </div>
        <div class="feedback" id="catFeedback"></div>
      </div>`;

    $('catSaveClient').addEventListener('click', async () => {
      try {
        const payload = {
          clientId: $('catClientId').value.trim(),
          redirectUri: $('catRedirectUri').value.trim(),
          mcpUrl: $('catMcpUrl').value.trim(),
          scopes: $('catScopes').value.trim(),
        };
        const sec = $('catClientSecret').value.trim();
        if (sec) payload.clientSecret = sec;
        await api('POST', `/api/oauth/clients/${encodeURIComponent(p.id)}`, payload);
        showFeedback('catFeedback', 'Encrypted OAuth credentials saved.', 'ok');
        refreshCatalog();
      } catch (err) { showFeedback('catFeedback', err.message, 'err'); }
    });

    $('catConnectBtn').addEventListener('click', async () => {
      try {
        const typedClientId = ($('catClientId')?.value || '').trim();
        const typedSecret = ($('catClientSecret')?.value || '').trim();
        const typedRedirect = ($('catRedirectUri')?.value || '').trim() || defaultRedirect;
        const typedMcpUrl = ($('catMcpUrl')?.value || '').trim();
        const typedScopes = ($('catScopes')?.value || '').trim();

        // Auto-save credentials if the user typed them into the form and clicked Connect directly
        if (typedClientId && (!p.client?.configured || typedClientId !== (p.client?.clientId || '') || typedSecret)) {
          const savePayload = {
            clientId: typedClientId,
            redirectUri: typedRedirect,
            mcpUrl: typedMcpUrl,
            scopes: typedScopes,
          };
          if (typedSecret) savePayload.clientSecret = typedSecret;
          await api('POST', `/api/oauth/clients/${encodeURIComponent(p.id)}`, savePayload);
        }

        const accountId = ($('catAccountId').value || 'default').trim();
        const data = await api('POST', '/api/oauth/start', {
          providerId: p.id, accountId, label: accountId,
          redirectUri: typedRedirect,
        });
        showFeedback('catFeedback', `Opening authorization window for ${p.name}…`);
        window.open(data.authUrl, 'han-oauth', 'width=600,height=720');
      } catch (err) { showFeedback('catFeedback', err.message, 'err'); }
    });

    $('catDetail').querySelectorAll('[data-disconn]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const accountId = btn.dataset.disconn;
        if (!confirm(`Disconnect ${p.name} (${accountId})?`)) return;
        try {
          await api('POST', '/api/oauth/disconnect', { providerId: p.id, accountId });
          refreshCatalog();
          refreshMcp();
        } catch (err) { showFeedback('catFeedback', err.message, 'err'); }
      });
    });

    $('catDetail').querySelectorAll('[data-reconn]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const accountId = btn.dataset.reconn;
        try {
          const data = await api('POST', '/api/oauth/reconnect', { providerId: p.id, accountId });
          if (data.refreshed) {
            showFeedback('catFeedback', 'Token refreshed and MCP reconnected.', 'ok');
            refreshCatalog();
            refreshMcp();
          } else if (data.authUrl) {
            window.open(data.authUrl, 'han-oauth', 'width=600,height=720');
          }
        } catch (err) { showFeedback('catFeedback', err.message, 'err'); }
      });
    });
  }

  $('catSearch').addEventListener('input', renderCatalogList);
  $('catRefresh').addEventListener('click', refreshCatalog);

  $('catAddCustomBtn').addEventListener('click', () => {
    catalogSelected = null;
    renderCatalogList();
    $('catDetail').innerHTML = `
      <div class="card">
        <div class="card-title">Add Custom Remote MCP URL (OAuth 2.0)</div>
        <div class="grid-2">
          <div class="field"><label>Provider Name</label><input id="custName" placeholder="My Custom MCP"></div>
          <div class="field"><label>Transport</label><select id="custTransport"><option value="http">http (Streamable HTTP)</option><option value="sse">sse (SSE)</option></select></div>
        </div>
        <div class="field">
          <label>Custom MCP Endpoint URL</label>
          <div style="display:flex;gap:6px;">
            <input id="custMcpUrl" class="mono" placeholder="https://mcp.example.com/mcp" style="flex:1;">
            <button class="btn sm" id="custDiscoverBtn" type="button">Auto-Detect OAuth</button>
          </div>
        </div>
        <div class="grid-2">
          <div class="field"><label>OAuth Authorization URL</label><input id="custAuthUrl" class="mono" placeholder="https://.../oauth/authorize"></div>
          <div class="field"><label>OAuth Token URL</label><input id="custTokenUrl" class="mono" placeholder="https://.../oauth/token"></div>
        </div>
        <div class="grid-2">
          <div class="field"><label>Client ID</label><input id="custClientId" class="mono" placeholder="Optional — can fill later"></div>
          <div class="field"><label>Client Secret</label><input id="custClientSecret" class="mono" type="password" placeholder="Optional"></div>
        </div>
        <div class="field"><label>Scopes (space-separated)</label><input id="custScopes" class="mono" placeholder="read write"></div>
        <div style="display:flex;justify-content:flex-end;">
          <button class="btn primary" id="custSaveBtn">Add Custom Provider</button>
        </div>
        <div class="feedback" id="custFeedback"></div>
      </div>`;

    $('custDiscoverBtn').addEventListener('click', withBusy($('custDiscoverBtn'), 'Detecting…', async () => {
      const url = $('custMcpUrl').value.trim();
      if (!url) return showFeedback('custFeedback', 'Enter MCP Endpoint URL first.', 'err');
      try {
        const d = await api('POST', '/api/mcp/discover', { url });
        if (d.recommendedTransport) $('custTransport').value = d.recommendedTransport;
        if (d.authorizationUrl) $('custAuthUrl').value = d.authorizationUrl;
        if (d.tokenUrl) $('custTokenUrl').value = d.tokenUrl;
        if (d.scopesSupported?.length) $('custScopes').value = d.scopesSupported.join(' ');
        showFeedback('custFeedback', d.oauthDetected ? 'OAuth endpoints auto-detected!' : (d.message || 'No OAuth metadata found.'), 'ok');
      } catch (err) { showFeedback('custFeedback', err.message, 'err'); }
    }));

    $('custSaveBtn').addEventListener('click', async () => {
      try {
        const res = await api('POST', '/api/integrations/custom', {
          name: $('custName').value.trim(),
          mcpUrl: $('custMcpUrl').value.trim(),
          transport: $('custTransport').value,
          authorizationUrl: $('custAuthUrl').value.trim(),
          tokenUrl: $('custTokenUrl').value.trim(),
          clientId: $('custClientId').value.trim(),
          clientSecret: $('custClientSecret').value.trim(),
          scopes: $('custScopes').value.trim(),
        });
        catalogSelected = res.provider.id;
        await refreshCatalog();
      } catch (err) { showFeedback('custFeedback', err.message, 'err'); }
    });
  });

  window.addEventListener('message', async (ev) => {
    if (ev.origin !== window.location.origin || ev.data?.type !== 'han-oauth-callback') return;
    pushEvent(ev.data.ok
      ? `OAuth connected: ${ev.data.providerId} (${ev.data.accountId})`
      : `OAuth error: ${ev.data.error}`, ev.data.ok ? 'info' : 'err');
    await refreshCatalog();
    await refreshMcp();
    refreshStatus();
  });

  // ── Agent Skills (Progressive Disclosure + Lifecycle UI) ────────────────
  let cachedSkills = [];
  let selectedSkillName = null;

  async function refreshSkills() {
    try {
      const [skills, met] = await Promise.all([
        api('GET', '/api/skills'),
        api('GET', '/api/skills/metrics').catch(() => null),
      ]);
      cachedSkills = Array.isArray(skills) ? skills : [];

      if (met) {
        $('skMetInstalled').textContent = String(met.totalInstalled ?? cachedSkills.length);
        $('skMetEnabled').textContent = String(met.enabledCount ?? 0);
        $('skMetLoads').textContent = `${met.totalLoads ?? 0} (${met.avgLoadMs ?? 0}ms)`;
      }

      const el = $('skillsPageList');
      if (!cachedSkills.length) {
        el.innerHTML = '<div class="empty-state">No skills installed yet.</div>';
        return;
      }

      el.innerHTML = cachedSkills.map(s => `
        <div class="list-item ${s.name === selectedSkillName ? 'selected' : ''}" data-sk-sel="${escapeHtml(s.name)}">
          <div class="list-item-top">
            <strong class="mono" style="font-size:12.5px;">${escapeHtml(s.name)}</strong>
            <div style="display:flex;gap:4px;">
              ${s.valid ? '' : '<span class="badge err">Invalid</span>'}
              <span class="badge ${s.active ? 'ok' : ''}">${s.active ? 'Enabled' : 'Disabled'}</span>
            </div>
          </div>
          <div style="font-size:12px;color:var(--text-secondary);margin-top:4px;">${escapeHtml((s.description || '').slice(0, 95))}</div>
          <div class="list-item-sub">v${escapeHtml(s.version || '1.0.0')} · ${escapeHtml(s.format)} · loads: ${s.loadCount || 0} · res: ${s.resourceCount || 0}</div>
        </div>`).join('');

      el.querySelectorAll('[data-sk-sel]').forEach(card => {
        card.addEventListener('click', () => inspectSkill(card.dataset.skSel));
      });

      if (selectedSkillName && cachedSkills.some(s => s.name === selectedSkillName)) {
        inspectSkill(selectedSkillName);
      }
    } catch { /* offline */ }
  }

  async function inspectSkill(name) {
    selectedSkillName = name;
    document.querySelectorAll('[data-sk-sel]').forEach(c => c.classList.toggle('selected', c.dataset.skSel === name));
    const panel = $('skillDetailPanel');
    try {
      const data = await api('GET', `/api/skills/${encodeURIComponent(name)}`);
      const s = data.skill;
      const v = data.validation;
      const resList = [
        ...(s.resources?.references || []),
        ...(s.resources?.assets || []),
        ...(s.resources?.scripts || []),
      ];

      panel.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;margin-bottom:12px;">
          <div>
            <h2 class="mono" style="margin:0;font-size:15px;">${escapeHtml(s.name)}</h2>
            <p style="margin:4px 0 0;color:var(--text-secondary);font-size:12.5px;">${escapeHtml(s.description || '')}</p>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button class="btn sm ${s.active ? '' : 'primary'}" id="skToggleBtn">${s.active ? 'Disable' : 'Enable'}</button>
            <button class="btn sm" id="skValidateBtn">Validate</button>
            <button class="btn sm danger" id="skDeleteBtn">Delete</button>
          </div>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px;">
          <span class="badge ${v.valid ? 'ok' : 'err'}">${v.valid ? 'Valid' : 'Invalid'}</span>
          <span class="badge">v${escapeHtml(s.version || '1.0.0')}</span>
          ${s.author ? `<span class="badge">by ${escapeHtml(s.author)}</span>` : ''}
          <span class="badge">${escapeHtml(s.format)}</span>
          <span class="badge">loads: ${s.loadCount || 0}</span>
          ${s.lastLoadedAt ? `<span class="badge">last: ${new Date(s.lastLoadedAt).toLocaleString('id-ID')}</span>` : ''}
          ${(s.tags || []).map(t => `<span class="badge accent">${escapeHtml(t)}</span>`).join('')}
        </div>
        ${(v.errors || []).length ? `<div class="feedback show err">${escapeHtml(v.errors.join('\n'))}</div>` : ''}
        ${resList.length ? `
          <div class="field" style="margin-top:10px;">
            <label>Supporting Resources (${resList.length})</label>
            <div style="display:flex;flex-wrap:wrap;gap:6px;">
              ${resList.map(r => `<button class="btn sm" data-sk-res="${escapeHtml(r)}">${escapeHtml(r)}</button>`).join('')}
            </div>
            <div class="feedback" id="skResourcePreview"></div>
          </div>` : ''}
        <div class="field" style="margin-top:12px;">
          <label>SKILL.md Instructions</label>
          <textarea id="skEditContent" class="mono" style="min-height:240px;">${escapeHtml(data.content || '')}</textarea>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px;">
          <button class="btn primary" id="skSaveBtn">Save Changes</button>
        </div>
        <div class="feedback" id="skFeedback"></div>`;

      $('skToggleBtn').addEventListener('click', async () => {
        try {
          await api('POST', '/api/skills/toggle', { name: s.name });
          await refreshSkills();
        } catch (err) { showFeedback('skFeedback', err.message, 'err'); }
      });

      $('skValidateBtn').addEventListener('click', async () => {
        const res = await api('POST', `/api/skills/${encodeURIComponent(s.name)}/validate`, {});
        showFeedback('skFeedback', res.valid ? 'Validation passed.' : `Errors:\n${res.errors.join('\n')}`, res.valid ? 'ok' : 'err');
      });

      $('skSaveBtn').addEventListener('click', async () => {
        try {
          await api('PUT', `/api/skills/${encodeURIComponent(s.name)}`, { content: $('skEditContent').value });
          showFeedback('skFeedback', 'SKILL.md validated and saved.', 'ok');
          await refreshSkills();
        } catch (err) { showFeedback('skFeedback', err.message, 'err'); }
      });

      $('skDeleteBtn').addEventListener('click', async () => {
        if (!confirm(`Delete skill "${s.name}" permanently?`)) return;
        await api('DELETE', `/api/skills/${encodeURIComponent(s.name)}`);
        selectedSkillName = null;
        panel.innerHTML = '<div class="empty-state">Skill deleted.</div>';
        await refreshSkills();
      });

      panel.querySelectorAll('[data-sk-res]').forEach(btn => {
        btn.addEventListener('click', async () => {
          try {
            const r = await api('GET', `/api/skills/${encodeURIComponent(s.name)}/resource?path=${encodeURIComponent(btn.dataset.skRes)}`);
            showFeedback('skResourcePreview', `[${r.path}]\n\n${r.content}`);
          } catch (err) { showFeedback('skResourcePreview', err.message, 'err'); }
        });
      });
    } catch (err) {
      panel.innerHTML = `<div class="feedback show err">${escapeHtml(err.message)}</div>`;
    }
  }

  $('skillNewBtn').addEventListener('click', () => {
    selectedSkillName = null;
    const panel = $('skillDetailPanel');
    panel.innerHTML = `
      <div class="card-title">Create New Directory Skill (SKILL.md)</div>
      <div class="grid-2">
        <div class="field"><label>Skill Name</label><input id="newSkName" class="mono" placeholder="code-review"></div>
        <div class="field"><label>Version</label><input id="newSkVer" class="mono" value="1.0.0"></div>
      </div>
      <div class="field"><label>Description</label><input id="newSkDesc" placeholder="Reviews source code for bugs and security issues"></div>
      <div class="grid-2">
        <div class="field"><label>Author</label><input id="newSkAuthor" value="HAN User"></div>
        <div class="field"><label>Tags (comma-separated)</label><input id="newSkTags" placeholder="programming, security"></div>
      </div>
      <div class="field"><label>Instructions (Markdown)</label><textarea id="newSkBody" class="mono" style="min-height:150px;" placeholder="# Workflow\n\n1. Inspect files\n2. Report findings"></textarea></div>
      <div style="display:flex;justify-content:flex-end;"><button class="btn primary" id="createSkSubmit">Create Skill</button></div>
      <div class="feedback" id="skCreateFeedback"></div>`;

    $('createSkSubmit').addEventListener('click', async () => {
      try {
        const res = await api('POST', '/api/skills', {
          name: $('newSkName').value.trim(),
          description: $('newSkDesc').value.trim(),
          version: $('newSkVer').value.trim(),
          author: $('newSkAuthor').value.trim(),
          tags: $('newSkTags').value,
          body: $('newSkBody').value,
        });
        selectedSkillName = res.skill.name;
        await refreshSkills();
      } catch (err) { showFeedback('skCreateFeedback', err.message, 'err'); }
    });
  });

  $('skillImportBtn').addEventListener('click', () => {
    selectedSkillName = null;
    const panel = $('skillDetailPanel');
    panel.innerHTML = `
      <div class="card-title">Import Skill (Local Directory or .zip)</div>
      <div class="field">
        <label>Path to Local Skill Directory or .zip Archive</label>
        <input id="impSkPath" class="mono" placeholder="C:\\path\\to\\my-skill  or  C:\\path\\to\\my-skill.zip">
        <div class="field-hint">Imported skills are validated for path traversal and frontmatter, and remain disabled until you explicitly enable them.</div>
      </div>
      <div style="display:flex;justify-content:flex-end;"><button class="btn primary" id="impSkSubmit">Import Skill</button></div>
      <div class="feedback" id="skImpFeedback"></div>`;

    $('impSkSubmit').addEventListener('click', async () => {
      try {
        const res = await api('POST', '/api/skills/import', { sourcePath: $('impSkPath').value.trim() });
        showFeedback('skImpFeedback', `Imported "${res.skill.name}" (disabled by default). Review and click Enable when ready.`, 'ok');
        selectedSkillName = res.skill.name;
        await refreshSkills();
      } catch (err) { showFeedback('skImpFeedback', err.message, 'err'); }
    });
  });

  $('refreshSkillsBtn').addEventListener('click', refreshSkills);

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

  // ── Email Automation ────────────────────────────────────────────────────
  async function loadEmailView() {
    try {
      const [cfg, hist] = await Promise.all([api('GET', '/api/email/config'), api('GET', '/api/email/history?limit=20')]);
      const badge = $('emailGmailBadge');
      badge.className = 'badge ' + (cfg.gmailConnected ? 'ok' : 'warn');
      badge.textContent = cfg.gmailConnected ? 'Connected' : 'Not Connected';

      $('tgTokHint').textContent = cfg.notifications.telegram.hasBotToken ? '(saved)' : '';
      $('emailTgToken').value = '';
      $('emailTgChat').value = cfg.notifications.telegram.chatId || '';
      $('dcHookHint').textContent = cfg.notifications.hasDiscordWebhook ? '(saved)' : '';
      $('emailDiscordHook').value = '';

      $('emailEnabled').checked = Boolean(cfg.triage.enabled);
      $('emailCron').value = cfg.triage.cron || '*/10 * * * *';
      $('emailQuery').value = cfg.triage.query || 'is:unread newer_than:1d';
      $('emailVip').value = (cfg.triage.vipSenders || []).join(', ');
      $('emailImpKw').value = (cfg.triage.importantKeywords || []).join(', ');
      $('emailIgnKw').value = (cfg.triage.ignoreKeywords || []).join(', ');

      const items = hist.items || [];
      $('emailHistoryList').innerHTML = items.length
        ? items.map(it => `
            <div class="list-item" style="cursor:default;">
              <div class="list-item-top">
                <strong>${escapeHtml(it.subject)}</strong>
                <span class="badge ${it.isImportant ? 'ok' : ''}">${it.isImportant ? escapeHtml(it.priority.toUpperCase()) : 'IGNORED'}</span>
              </div>
              <div class="list-item-sub">${escapeHtml(it.from)} · ${escapeHtml(it.category)}</div>
              <div style="margin-top:4px;font-size:12.5px;color:var(--text-secondary);">${escapeHtml(it.summary)}</div>
            </div>`).join('')
        : '<div class="empty-state">No triaged emails yet.</div>';
    } catch (err) { showFeedback('emailFeedback', err.message, 'err'); }
  }

  $('emailGoGmailAuth').addEventListener('click', () => {
    catalogSelected = 'gmail';
    switchView('integrations');
  });

  $('emailSave').addEventListener('click', async () => {
    try {
      await api('POST', '/api/email/config', {
        triage: {
          enabled: $('emailEnabled').checked,
          cron: $('emailCron').value.trim(),
          query: $('emailQuery').value.trim(),
          vipSenders: $('emailVip').value,
          importantKeywords: $('emailImpKw').value,
          ignoreKeywords: $('emailIgnKw').value,
        },
        notifications: {
          telegram: {
            chatId: $('emailTgChat').value.trim(),
            ...($('emailTgToken').value.trim() ? { botToken: $('emailTgToken').value.trim() } : {}),
          },
          ...($('emailDiscordHook').value.trim() ? { discordWebhookUrl: $('emailDiscordHook').value.trim() } : {}),
        },
      });
      showFeedback('emailFeedback', 'Email & notification settings saved.', 'ok');
      loadEmailView();
      refreshStatus();
    } catch (err) { showFeedback('emailFeedback', err.message, 'err'); }
  });

  $('emailTestNotif').addEventListener('click', withBusy($('emailTestNotif'), 'Sending…', async () => {
    try {
      const data = await api('POST', '/api/notifications/test', {});
      const n = data.notification;
      showFeedback('emailFeedback', `Delivered to: ${(n.delivered || []).join(', ')}` +
        ((n.errors || []).length ? `\nErrors: ${n.errors.join(', ')}` : ''), (n.errors || []).length ? 'err' : 'ok');
    } catch (err) { showFeedback('emailFeedback', err.message, 'err'); }
  }));

  $('emailRunNow').addEventListener('click', withBusy($('emailRunNow'), 'Scanning…', async () => {
    try {
      const r = await api('POST', '/api/email/triage', {});
      showFeedback('emailFeedback', `Checked ${r.checked}, new ${r.newEmails}, important ${r.importantCount}, ignored ${r.ignoredCount}.`, 'ok');
      loadEmailView();
    } catch (err) { showFeedback('emailFeedback', err.message, 'err'); }
  }));

  // ── Approvals (Inspector + Dedicated View) ──────────────────────────────
  function renderApprovalCard(a) {
    const diffHtml = a.diff ? renderDiffPreviewHtml(a.diff) : `<pre>${escapeHtml(JSON.stringify(a.args, null, 2))}</pre>`;
    return `
      <div class="approval-card">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
          <strong class="mono" style="font-size:12px;color:var(--warning);">${escapeHtml(a.toolName)}</strong>
          <span class="badge warn">${escapeHtml(a.status)}</span>
        </div>
        <div class="list-item-sub">${escapeHtml(a.source)} · ${new Date(a.createdAt).toLocaleTimeString('id-ID', { hour12: false })}</div>
        ${diffHtml}
        ${a.status === 'pending' ? `
          <div style="display:flex;gap:6px;">
            <button class="btn sm primary" data-apr="${escapeHtml(a.id)}" data-act="approve">Approve &amp; Run</button>
            <button class="btn sm danger" data-apr="${escapeHtml(a.id)}" data-act="reject">Reject</button>
          </div>` : ''}
      </div>`;
  }

  function bindApprovalButtons(container) {
    container.querySelectorAll('[data-apr]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.apr;
        const act = btn.dataset.act;
        // Disable sibling approve/reject buttons for the same approval card
        const parentActions = btn.parentElement;
        if (parentActions) {
          parentActions.querySelectorAll('[data-apr]').forEach(b => { b.disabled = true; });
        } else {
          btn.disabled = true;
        }
        btn.textContent = act === 'approve' ? 'Running…' : 'Rejecting…';

        // Locate existing card & assistant turn in the chat stream so we update IN-PLACE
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

          // Update the existing pending tool card IN-PLACE (no duplicate card!)
          const resolvedToolCard = buildActivityCard({
            name: res.approval.toolName,
            args: res.approval.args,
            ok: act === 'approve' && Boolean(res.approval.result?.ok),
            error: act === 'reject'
              ? 'Rejected by user'
              : (res.approval.result?.error || null),
          });
          if (existingCard) {
            existingCard.replaceWith(resolvedToolCard);
          }

          if (act === 'reject' && existingTurn) {
            const st = existingTurn.querySelector('[data-status]');
            const bodyEl = existingTurn.querySelector('[data-body]');
            if (st) st.textContent = 'Rejected';
            if (bodyEl) bodyEl.innerHTML = '<p style="color:var(--text-muted);">Action rejected by user.</p>';
          }

            // Merge Veril's automatic continuation directly into the SAME assistant turn!
          if (act === 'approve' && res.continuation) {
            const c = res.continuation;
            const turn = existingTurn || createAssistantTurn();
            if (c.activatedSkill) {
              setTurnSkillBadge(turn, c.activatedSkill, 'loaded');
            }
            const statusEl = turn.querySelector('[data-status]');
            const activitiesEl = turn.querySelector('[data-activities]');
            const bodyEl = turn.querySelector('[data-body]');

            // Only append the resolved card if there was no existing card in the chat stream (e.g. after reload)
            if (!existingCard) {
              activitiesEl.appendChild(resolvedToolCard);
            }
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
      });
    });
  }

  async function refreshApprovals() {
    try {
      const [pendingData, allData] = await Promise.all([
        api('GET', '/api/approvals?status=pending'),
        api('GET', '/api/approvals'),
      ]);
      const pending = pendingData.approvals || [];
      const all = allData.approvals || [];

      $('navApprovalBadge').textContent = String(pending.length);
      $('navApprovalBadge').className = pending.length ? 'nav-badge warn' : 'nav-badge';
      $('approvalTopBtn').style.display = pending.length ? 'inline-flex' : 'none';
      $('approvalTopCount').textContent = String(pending.length);

      $('inspApprovalsWrap').style.display = pending.length ? '' : 'none';
      $('inspAprCount').textContent = String(pending.length);
      $('inspApprovalsList').innerHTML = pending.slice(0, 5).map(renderApprovalCard).join('');
      bindApprovalButtons($('inspApprovalsList'));

      const pageEl = $('approvalsPageList');
      pageEl.innerHTML = all.length
        ? all.slice(0, 30).map(renderApprovalCard).join('')
        : '<div class="empty-state">No approvals in queue.</div>';
      bindApprovalButtons(pageEl);
    } catch { /* offline */ }
  }
  $('refreshApprovalsBtn').addEventListener('click', refreshApprovals);

  // ── Activity / Notifications & Daemon Debug Logs ───────────────────────
  async function refreshDaemonLogs() {
    const listEl = $('daemonLogsList');
    const summaryEl = $('daemonEmailSummary');
    if (!listEl) return;
    try {
      const tag = $('daemonLogTagFilter')?.value || '';
      const q = tag ? `?limit=120&tag=${encodeURIComponent(tag)}` : '?limit=120';
      const data = await api('GET', `/api/daemon/logs${q}`);
      const st = data.status || {};
      const ec = st.lastEmailCheck;
      if (summaryEl) {
        const mode = st.emailTriageMode || 'off';
        if (ec) {
          const t = new Date(ec.ts).toLocaleTimeString('id-ID', { hour12: false });
          summaryEl.textContent = ec.error
            ? `Email [${mode}] · Last check ${t} (${ec.reason}) · ERROR: ${ec.error}`
            : `Email [${mode}] · Last check ${t} (${ec.reason}, ${ec.durationMs}ms) · ${ec.checked} unread, ${ec.newEmails} new, ${ec.importantCount} important, ${ec.ignoredCount} ignored`;
        } else {
          summaryEl.textContent = `Email [${mode}] · Heartbeat: ${st.heartbeatActive ? 'ON' : 'OFF'} · Schedules: ${(st.schedules || []).length} · No email check recorded yet`;
        }
      }
      const logs = data.logs || [];
      if (!logs.length) {
        listEl.innerHTML = '<div class="empty-state">No daemon debug logs yet.</div>';
        return;
      }
      listEl.innerHTML = logs.map(e => {
        const cls = e.level === 'err' ? 'badge err' : (e.level === 'warn' ? 'badge warn' : (e.level === 'ok' ? 'badge ok' : 'badge'));
        const detail = e.detail ? ` <span style="color:var(--text-muted);">${escapeHtml(typeof e.detail === 'string' ? e.detail : JSON.stringify(e.detail))}</span>` : '';
        return `<div class="kv-row" style="align-items:flex-start;"><span style="color:var(--text-muted);white-space:nowrap;">${escapeHtml(e.time || '')}</span><span class="${cls}" style="margin:0 8px;flex-shrink:0;">${escapeHtml(e.tag)}</span><span style="flex:1;word-break:break-word;">${escapeHtml(e.message)}${detail}</span></div>`;
      }).join('');
    } catch (err) {
      listEl.innerHTML = `<div class="feedback show err">${escapeHtml(err.message)}</div>`;
    }
  }

  if ($('daemonLogTagFilter')) $('daemonLogTagFilter').addEventListener('change', refreshDaemonLogs);
  if ($('refreshDaemonLogsBtn')) $('refreshDaemonLogsBtn').addEventListener('click', refreshDaemonLogs);
  if ($('clearDaemonLogsBtn')) {
    $('clearDaemonLogsBtn').addEventListener('click', async () => {
      await api('DELETE', '/api/daemon/logs');
      refreshDaemonLogs();
    });
  }

  async function refreshActivity() {
    refreshDaemonLogs();
    try {
      const data = await api('GET', '/api/notifications?limit=30');
      const items = data.notifications || [];
      $('notificationsList').innerHTML = items.length
        ? items.map(n => `
            <div class="list-item" style="cursor:default;">
              <div class="list-item-top">
                <strong>${escapeHtml(n.title)}</strong>
                <span class="badge ${n.level === 'error' ? 'err' : (n.level === 'warning' ? 'warn' : 'ok')}">${escapeHtml((n.delivered || []).join(', '))}</span>
              </div>
              <div style="margin-top:4px;font-size:12.5px;color:var(--text-secondary);white-space:pre-wrap;">${escapeHtml(n.message)}</div>
              <div class="list-item-sub">${new Date(n.ts).toLocaleString('id-ID')}</div>
            </div>`).join('')
        : '<div class="empty-state">No notifications yet.</div>';
    } catch { /* offline */ }
    renderSessionLog();
  }
  $('refreshActivityBtn').addEventListener('click', refreshActivity);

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

  // ── Provider Icons & Floating Model Switcher ────────────────────────────
  let cachedProvidersSummary = null;

  function providerIconSvg(provider, size = 15) {
    const p = String(provider || '').toLowerCase();
    if (p === 'gemini') {
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <defs><linearGradient id="gemGrad_${size}" x1="0" y1="0" x2="24" y2="24" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#3B82F6"/><stop offset="50%" stop-color="#8B5CF6"/><stop offset="100%" stop-color="#10B981"/>
        </linearGradient></defs>
        <path d="M12 2C12.9 7.4 16.6 11.1 22 12C16.6 12.9 12.9 16.6 12 22C11.1 16.6 7.4 12.9 2 12C7.4 11.1 11.1 7.4 12 2Z" fill="url(#gemGrad_${size})"/>
      </svg>`;
    }
    if (p === 'claude') {
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <g stroke="#E07A48" stroke-width="2.1" stroke-linecap="round">
          <line x1="12" y1="2.5" x2="12" y2="21.5"/>
          <line x1="2.5" y1="12" x2="21.5" y2="12"/>
          <line x1="5.2" y1="5.2" x2="18.8" y2="18.8"/>
          <line x1="18.8" y1="5.2" x2="5.2" y2="18.8"/>
        </g>
      </svg>`;
    }
    if (p === 'openai') {
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <circle cx="12" cy="12" r="8.5" stroke="#10B981" stroke-width="2"/>
        <path d="M12 5.5v13M5.5 12h13" stroke="#10B981" stroke-width="1.6" stroke-linecap="round" opacity="0.75"/>
      </svg>`;
    }
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="7" stroke="#94A3B8" stroke-width="2"/></svg>`;
  }

  function updateComposerModelPill(provider, model) {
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
    const cat = (cachedProvidersSummary?.catalog || []).find(
      m => m.provider === provider && m.id.toLowerCase() === String(model).toLowerCase()
    );
    if (iconEl) iconEl.innerHTML = providerIconSvg(provider, 14);
    nameEl.textContent = cat ? cat.label : model;
    if (tierEl) tierEl.textContent = cat?.tier || provider;
  }

  async function loadModelSwitcher() {
    try {
      const data = await api('GET', '/api/config/providers');
      cachedProvidersSummary = data;
      renderModelSwitcher(data);
      updateComposerModelPill(data.currentProvider, data.currentModel);
    } catch { /* offline */ }
  }

  function renderModelSwitcher(data) {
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
        statusPill = `<span class="ms-pill-tag">No key</span>`;
      }

      const rightIcon = m.isActive
        ? `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#2563EB" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" class="shrink-0"><polyline points="20 6 9 17 4 12"/></svg>`
        : `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="opacity-35 shrink-0"><polyline points="9 18 15 12 9 6"/></svg>`;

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
      btn.addEventListener('click', async () => {
        const provider = btn.dataset.msProvider;
        const model = btn.dataset.msModel;
        await switchModelNow(provider, model);
      });
    });

    const totalKeys = (data.providers || []).reduce((acc, p) => acc + (p.keyCount || 0), 0);
    const readyKeys = (data.providers || []).reduce((acc, p) => acc + (p.readyKeyCount || 0), 0);
    const configuredProvs = (data.providers || []).filter(p => p.hasApiKey).length;
    if ($('msFooterTitle')) {
      $('msFooterTitle').textContent = data.autoFailover !== false ? 'Auto-Failover: ON' : 'Auto-Failover: OFF';
    }
    if ($('msFooterSub')) {
      $('msFooterSub').textContent = `${readyKeys}/${totalKeys} API key(s) ready · ${configuredProvs} provider(s)`;
    }
  }

  async function switchModelNow(provider, model) {
    try {
      const res = await api('POST', '/api/config/switch-model', { provider, model });
      cachedProvidersSummary = res.summary;
      renderModelSwitcher(res.summary);
      updateComposerModelPill(res.provider, res.model);
      closeModelSwitcher();
      if ($('cfgProvider')) $('cfgProvider').value = res.provider || '';
      if ($('cfgModel')) $('cfgModel').value = res.model || '';
      pushEvent(`Switched model → ${res.provider} / ${res.model}`);
      refreshStatus();
      refreshProviderKeys();
    } catch (err) {
      pushEvent(`Switch model failed: ${err.message}`, 'err');
      alert(err.message);
    }
  }

  function closeModelSwitcher() {
    $('modelSwitcherMenu')?.classList.remove('show');
    $('modelSwitcherBtn')?.classList.remove('open');
    $('msCustomBox')?.classList.remove('show');
  }

  if ($('modelSwitcherBtn')) {
    $('modelSwitcherBtn').addEventListener('click', (e) => {
      e.stopPropagation();
      const menu = $('modelSwitcherMenu');
      const isOpen = menu.classList.contains('show');
      if (isOpen) {
        closeModelSwitcher();
      } else {
        menu.classList.add('show');
        $('modelSwitcherBtn').classList.add('open');
        loadModelSwitcher();
      }
    });
  }

  if ($('msRefreshBtn')) {
    $('msRefreshBtn').addEventListener('click', (e) => {
      e.stopPropagation();
      loadModelSwitcher();
    });
  }

  if ($('msManageKeysBtn')) {
    $('msManageKeysBtn').addEventListener('click', () => {
      closeModelSwitcher();
      switchView('settings');
      refreshProviderKeys();
    });
  }

  if ($('msCustomToggleBtn')) {
    $('msCustomToggleBtn').addEventListener('click', (e) => {
      e.stopPropagation();
      const box = $('msCustomBox');
      if (!box) return;
      box.classList.toggle('show');
      if (box.classList.contains('show')) {
        if (cachedProvidersSummary?.currentProvider && $('msCustomProvider')) {
          $('msCustomProvider').value = cachedProvidersSummary.currentProvider;
        }
        $('msCustomModelInput')?.focus();
      }
    });
  }

  if ($('msCustomApplyBtn')) {
    $('msCustomApplyBtn').addEventListener('click', async () => {
      const provider = $('msCustomProvider')?.value;
      const model = $('msCustomModelInput')?.value.trim();
      if (!model) return;
      $('msCustomModelInput').value = '';
      await switchModelNow(provider, model);
    });
  }

  if ($('msCustomModelInput')) {
    $('msCustomModelInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        $('msCustomApplyBtn')?.click();
      }
    });
  }

  document.addEventListener('click', (e) => {
    const wrap = $('modelSwitcherWrap');
    if (wrap && !wrap.contains(e.target)) closeModelSwitcher();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeModelSwitcher();
  });

  // ── Multi-Provider Keys (Minimalist Tabbed Pool) & Auto-Failover ────────
  let activeKeyTab = null;

  async function refreshProviderKeys() {
    const grid = $('providerKeysGrid');
    if (!grid) return;
    try {
      const data = await api('GET', '/api/config/providers');
      cachedProvidersSummary = data;
      updateComposerModelPill(data.currentProvider, data.currentModel);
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

  // ── Settings ────────────────────────────────────────────────────────────
  if ($('cfgSave')) {
    $('cfgSave').addEventListener('click', withBusy($('cfgSave'), 'Saving…', async () => {
      const provider = $('cfgProvider').value;
      const model = $('cfgModel').value.trim();
      const apiKey = $('cfgKey').value.trim();
      if (!model) return showFeedback('cfgFeedback', 'Model name is required.', 'err');
      try {
        const payload = { provider, model, setAsCurrent: true };
        if (apiKey) payload.apiKey = apiKey;
        const data = await api('POST', '/api/config', payload);
        $('cfgKey').value = '';
        showFeedback('cfgFeedback', `Active provider set to ${data.provider} (${data.model}).`, 'ok');
        refreshStatus();
        refreshProviderKeys();
      } catch (err) { showFeedback('cfgFeedback', err.message, 'err'); }
    }));
  }

  // ── Initial Boot & Polling ──────────────────────────────────────────────
  pushEvent('Veril Autonomous Workspace initialized');
  loadModelSwitcher();
  refreshStatus();
  refreshMetrics();
  refreshMcp();
  refreshApprovals();
  refreshConversationsCount();
  refreshSkills();

  setInterval(refreshStatus, 6000);
  setInterval(refreshMetrics, 3000);
  setInterval(refreshMcp, 10000);
  setInterval(refreshApprovals, 5000);
  setInterval(refreshConversationsCount, 12000);
})();
