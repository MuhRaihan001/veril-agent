import { $, escapeHtml, api, showFeedback, withBusy } from '../services/api.js';
import { initApp, refreshStatus } from '../core/app.js';

initApp();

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


refreshTasks();
