'use strict';

/**
 * OAuth callback HTML renderer (for Web UI popup & CLI temporary callback server).
 * Never echoes tokens or secrets into HTML or postMessage payloads.
 */
const http = require('http');

function escapeHtml(s) {
    return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function renderCallbackHtml({ ok, title, message, payload = {} }) {
    const safeJson = JSON.stringify({ type: 'han-oauth-callback', ok, ...payload }).replace(/</g, '\\u003c');
    const color = ok ? '#3fe0d0' : '#ff5d5d';
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${escapeHtml(title)}</title>
<style>
  body { background:#080b10; color:#e7eef2; font-family:ui-monospace,Consolas,monospace; display:flex; align-items:center; justify-content:center; height:100vh; margin:0; }
  .card { max-width:460px; padding:28px; background:#0d1219; border:1px solid #2a3a48; border-radius:6px; text-align:center; }
  h2 { color:${color}; margin:0 0 12px; font-size:16px; letter-spacing:1px; }
  p { color:#9fb0be; font-size:13px; line-height:1.6; }
  button { margin-top:16px; background:transparent; border:1px solid #2a3a48; color:#e7eef2; padding:8px 16px; cursor:pointer; font-family:inherit; }
</style>
</head>
<body>
  <div class="card">
    <h2>${escapeHtml(title)}</h2>
    <p>${escapeHtml(message)}</p>
    <button onclick="window.close()">Tutup Jendela</button>
  </div>
  <script>
    try {
      if (window.opener) {
        window.opener.postMessage(${safeJson}, window.location.origin);
      }
    } catch (e) {}
    ${ok ? 'setTimeout(() => window.close(), 1500);' : ''}
  </script>
</body>
</html>`;
}

/**
 * Start a short-lived local HTTP callback server for CLI OAuth flows
 * when the Express web daemon is not running.
 */
function startTemporaryCallbackServer({
    host = '127.0.0.1',
    port = 3456,
    callbackPath = '/api/oauth/callback',
    timeoutMs = 180000,
    onCallback,
}) {
    return new Promise((resolveStart, rejectStart) => {
        let settled = false;
        let timer;
        let resolveWait, rejectWait;
        const waitForCallback = new Promise((res, rej) => { resolveWait = res; rejectWait = rej; });

        const server = http.createServer(async (req, res) => {
            const url = new URL(req.url, `http://${host}:${server.address().port}`);
            if (url.pathname !== callbackPath) {
                res.writeHead(404);
                res.end('Not found');
                return;
            }
            const query = Object.fromEntries(url.searchParams.entries());
            try {
                const result = await onCallback(query);
                res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
                res.end(renderCallbackHtml({
                    ok: true,
                    title: '✔ Veril OAuth Connected',
                    message: `Connected ${result.providerId} (${result.accountId}). You can return to the terminal.`,
                    payload: { connection: result },
                }));
                if (!settled) {
                    settled = true;
                    clearTimeout(timer);
                    server.close();
                    resolveWait(result);
                }
            } catch (err) {
                res.writeHead(err.statusCode || 400, { 'Content-Type': 'text/html; charset=utf-8' });
                res.end(renderCallbackHtml({
                    ok: false,
                    title: '✖ Veril OAuth Failed',
                    message: err.userMessage || err.message,
                    payload: { error: err.userMessage || err.message, code: err.code },
                }));
                if (!settled) {
                    settled = true;
                    clearTimeout(timer);
                    server.close();
                    rejectWait(err);
                }
            }
        });

        server.on('error', (err) => {
            if (!settled) rejectStart(err);
        });

        server.listen(port, host, () => {
            const actualPort = server.address().port;
            timer = setTimeout(() => {
                if (!settled) {
                    settled = true;
                    server.close();
                    rejectWait(new Error('OAuth callback timed out waiting for browser authorization.'));
                }
            }, timeoutMs);

            resolveStart({
                port: actualPort,
                redirectUri: `http://${host}:${actualPort}${callbackPath}`,
                waitForCallback,
                close: () => {
                    clearTimeout(timer);
                    try { server.close(); } catch { /* ignore */ }
                },
            });
        });
    });
}

module.exports = { renderCallbackHtml, startTemporaryCallbackServer };
