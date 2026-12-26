import { $, escapeHtml, api, showFeedback, withBusy } from '../services/api.js';
import { renderMarkdown } from '../utils/markdown.js';
import { initApp } from '../core/app.js';

initApp();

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


refreshProjects();
