import { $, api } from '../services/api.js';

export async function refreshMetrics(incognitoMode = false) {
  try {
    const m = await api('GET', `/api/metrics${incognitoMode ? '?incognito=1' : ''}`);
    if ($('cpuBar')) $('cpuBar').style.width = m.cpu + '%';
    if ($('cpuVal')) $('cpuVal').textContent = m.cpu + '%';
    if ($('memBar')) $('memBar').style.width = m.memPct + '%';
    if ($('memVal')) $('memVal').textContent = m.memMB + ' MB';
    if ($('ctxBar')) $('ctxBar').style.width = m.contextPct + '%';
    if ($('ctxVal')) $('ctxVal').textContent = m.contextPct + '%';
    if ($('usageVal') && m.usage) {
      const tok = Number(m.usage.todayTokens || 0);
      const cost = Number(m.usage.todayCostUsd || 0);
      const tokLabel = tok >= 1000 ? `${(tok / 1000).toFixed(1)}k` : String(tok);
      $('usageVal').textContent = `${tokLabel} tok · $${cost.toFixed(4)}`;
    }
  } catch { /* offline */ }
}
