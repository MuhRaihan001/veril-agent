export const $ = (id) => document.getElementById(id);

export function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[c]));
}

export async function api(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || data.detail || `HTTP ${res.status}`);
  return data;
}

/**
 * Consume Server-Sent Events from POST /api/agent/chat/stream.
 * Invokes optional callbacks for live `text_delta`, `tool_call`, `tool_result`, and `step` events,
 * supports cancellation via AbortSignal, and resolves with the final `done` payload.
 */
export async function streamAgentChat({ prompt, attachments = [], incognito = false, signal = null, onTextDelta, onToolCall, onToolResult, onStep } = {}) {
  const res = await fetch('/api/agent/chat/stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      prompt,
      attachments: Array.isArray(attachments) ? attachments : [],
      incognito: Boolean(incognito),
    }),
    ...(signal ? { signal } : {}),
  });

  if (!res.ok || !res.body) {
    const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
    throw new Error(err.error || 'Agent stream failed');
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let finalData = null;

  const dispatchFrame = (rawFrame) => {
    let eventName = 'message';
    const dataLines = [];
    for (const line of rawFrame.split(/\r?\n/)) {
      if (line.startsWith('event:')) eventName = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
    }
    if (!dataLines.length) return;
    let payload;
    try { payload = JSON.parse(dataLines.join('\n')); } catch { return; }

    if (eventName === 'text_delta' && onTextDelta) onTextDelta(payload);
    else if (eventName === 'tool_call' && onToolCall) onToolCall(payload);
    else if (eventName === 'tool_result' && onToolResult) onToolResult(payload);
    else if (eventName === 'step' && onStep) onStep(payload);
    else if (eventName === 'done') finalData = payload;
    else if (eventName === 'error') throw new Error(payload.error || 'Agent stream error');
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buffer.indexOf('\n\n')) !== -1) {
      const frame = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      if (frame.trim()) dispatchFrame(frame);
    }
  }
  if (buffer.trim()) dispatchFrame(buffer);

  if (!finalData) throw new Error('Agent stream ended without final response');
  return finalData;
}

export function showFeedback(elId, msg, type = '') {
  const el = $(elId);
  if (!el) return;
  el.textContent = msg;
  el.className = 'feedback show ' + type;
}

export function hideFeedback(elId) {
  const el = $(elId);
  if (el) el.className = 'feedback';
}

export function withBusy(btn, label, fn) {
  return async (...args) => {
    const prev = btn.textContent;
    btn.disabled = true;
    btn.textContent = label;
    try { await fn(...args); }
    finally { btn.disabled = false; btn.textContent = prev; }
  };
}
