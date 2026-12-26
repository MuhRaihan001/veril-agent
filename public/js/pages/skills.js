import { $, escapeHtml, api, showFeedback } from '../services/api.js';
import { initApp } from '../core/app.js';

initApp();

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


refreshSkills();
