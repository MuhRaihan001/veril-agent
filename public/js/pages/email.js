import { $, escapeHtml, api, showFeedback, withBusy } from '../services/api.js';
import { initApp, refreshStatus } from '../core/app.js';
import { navigateTo } from '../core/router.js';

initApp();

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
  navigateTo('integrations', { provider: 'gmail' });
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


loadEmailView();
