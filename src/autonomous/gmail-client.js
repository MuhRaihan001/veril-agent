'use strict';

/**
 * Lightweight Gmail REST API client powered by HAN's OAuth 2.0 Manager.
 * Uses Node.js built-in fetch (zero extra dependencies) with automatic token
 * refresh and 401 retry.
 */
const { oauthManager: defaultOAuthManager } = require('../mcp/providers');

const DEFAULT_GMAIL_API = 'https://gmail.googleapis.com/gmail/v1';

function decodeBase64Url(str) {
    if (!str) return '';
    const norm = String(str).replace(/-/g, '+').replace(/_/g, '/');
    return Buffer.from(norm, 'base64').toString('utf8');
}

function getHeader(headers = [], name) {
    const target = name.toLowerCase();
    const found = headers.find(h => String(h.name || '').toLowerCase() === target);
    return found ? String(found.value || '') : '';
}

function extractBodyText(payload) {
    if (!payload) return '';
    if (payload.mimeType === 'text/plain' && payload.body?.data) {
        return decodeBase64Url(payload.body.data);
    }
    if (Array.isArray(payload.parts)) {
        // Prefer text/plain
        for (const p of payload.parts) {
            if (p.mimeType === 'text/plain' && p.body?.data) {
                return decodeBase64Url(p.body.data);
            }
        }
        // Recurse into multipart children
        for (const p of payload.parts) {
            const nested = extractBodyText(p);
            if (nested) return nested;
        }
        // Fallback to text/html stripped of tags
        for (const p of payload.parts) {
            if (p.mimeType === 'text/html' && p.body?.data) {
                return decodeBase64Url(p.body.data).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
            }
        }
    }
    if (payload.body?.data) {
        return decodeBase64Url(payload.body.data).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    }
    return '';
}

class GmailClient {
    constructor({ oauthManager = defaultOAuthManager, apiBase = DEFAULT_GMAIL_API, fetchImpl = fetch } = {}) {
        this.oauthManager = oauthManager;
        this.apiBase = apiBase.replace(/\/$/, '');
        this.fetchImpl = fetchImpl;
    }

    async _request(accountId, urlPath, { method = 'GET', body = null, requiredScope = 'read' } = {}) {
        const call = async (token) => this.fetchImpl(`${this.apiBase}${urlPath}`, {
            method,
            headers: {
                Authorization: `Bearer ${token}`,
                Accept: 'application/json',
                ...(body ? { 'Content-Type': 'application/json' } : {}),
            },
            ...(body ? { body: JSON.stringify(body) } : {}),
        });

        let { accessToken, scope } = await this.oauthManager.getValidAccessToken('gmail', accountId);
        if (scope) {
            const hasFull = scope.includes('mail.google.com');
            if (requiredScope === 'read' && !scope.includes('gmail.readonly') && !hasFull) {
                throw new Error(
                    'Token Gmail belum memiliki izin baca email (missing scope gmail.readonly). ' +
                    'Disconnect lalu Connect ulang Gmail OAuth dan centang izin Gmail di layar persetujuan Google.'
                );
            }
            if (requiredScope === 'send' && !scope.includes('gmail.send') && !hasFull) {
                throw new Error(
                    'Token Gmail belum memiliki izin kirim/balas email (missing scope gmail.send). ' +
                    'Silakan Disconnect lalu Connect ulang Gmail OAuth (pastikan scope gmail.send dicentang di Google Cloud Console & layar persetujuan Google).'
                );
            }
        }
        let res = await call(accessToken);

        if (res.status === 401) {
            const refreshed = await this.oauthManager.forceRefresh('gmail', accountId);
            res = await call(refreshed.accessToken);
        }

        const text = await res.text();
        let data = {};
        try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text }; }

        if (!res.ok) {
            throw new Error(data.error?.message || `Gmail API HTTP ${res.status}`);
        }
        return data;
    }

    /** Lightweight check: returns only Gmail message IDs (fast, low quota, 0 body fetches). */
    async listMessageIds({ accountId = 'default', query = 'is:unread newer_than:1d', maxResults = 10 } = {}) {
        const qs = new URLSearchParams();
        if (query) qs.set('q', query);
        qs.set('maxResults', String(Math.min(Math.max(Number(maxResults) || 10, 1), 30)));

        const list = await this._request(accountId, `/users/me/messages?${qs.toString()}`);
        return Array.isArray(list.messages) ? list.messages.map(m => m.id) : [];
    }

    async listMessages({ accountId = 'default', query = 'is:unread newer_than:1d', maxResults = 10 } = {}) {
        const ids = await this.listMessageIds({ accountId, query, maxResults });
        if (!ids.length) return [];

        return Promise.all(
            ids.map(id => this.getMessage({ accountId, messageId: id, format: 'metadata' }))
        );
    }

    async getMessage({ accountId = 'default', messageId, format = 'full' } = {}) {
        const metaParams = format === 'metadata'
            ? '?format=metadata&metadataHeaders=From&metadataHeaders=Reply-To&metadataHeaders=Subject&metadataHeaders=Date&metadataHeaders=To&metadataHeaders=Message-ID'
            : '?format=full';
        const msg = await this._request(accountId, `/users/me/messages/${encodeURIComponent(messageId)}${metaParams}`);
        const headers = msg.payload?.headers || [];
        return {
            id: msg.id,
            threadId: msg.threadId,
            labelIds: msg.labelIds || [],
            from: getHeader(headers, 'From'),
            replyTo: getHeader(headers, 'Reply-To'),
            to: getHeader(headers, 'To'),
            subject: getHeader(headers, 'Subject') || '(No Subject)',
            messageIdHeader: getHeader(headers, 'Message-ID'),
            date: getHeader(headers, 'Date'),
            snippet: msg.snippet || '',
            body: format === 'full' ? extractBodyText(msg.payload).slice(0, 8000) : '',
        };
    }

    /** Build an RFC 2822 UTF-8 email encoded in base64url for Gmail API send. */
    _buildRawMime({ to, subject, body, inReplyTo = '', references = '' }) {
        const encodedSubject = /[^\x20-\x7E]/.test(subject)
            ? `=?UTF-8?B?${Buffer.from(subject, 'utf8').toString('base64')}?=`
            : subject;
        const lines = [
            `To: ${to}`,
            `Subject: ${encodedSubject}`,
            'MIME-Version: 1.0',
            'Content-Type: text/plain; charset="UTF-8"',
            'Content-Transfer-Encoding: 8bit',
        ];
        if (inReplyTo) lines.push(`In-Reply-To: ${inReplyTo}`);
        if (references) lines.push(`References: ${references}`);
        lines.push('', String(body || ''));
        return Buffer.from(lines.join('\r\n'), 'utf8').toString('base64url');
    }

    async sendEmail({ accountId = 'default', to, subject, body } = {}) {
        if (!to || !subject || !body) throw new Error('to, subject, and body are required to send an email.');
        const raw = this._buildRawMime({ to, subject, body });
        const res = await this._request(accountId, '/users/me/messages/send', {
            method: 'POST',
            body: { raw },
            requiredScope: 'send',
        });
        return { ok: true, id: res.id, threadId: res.threadId, to, subject };
    }

    async replyToMessage({ accountId = 'default', messageId, body, subject = '' } = {}) {
        if (!messageId || !body) throw new Error('messageId and body are required to reply to an email.');
        const orig = await this.getMessage({ accountId, messageId, format: 'metadata' });
        const recipient = orig.replyTo || orig.from;
        if (!recipient) throw new Error(`Could not determine recipient address from message ${messageId}.`);

        const replySubject = subject
            ? subject
            : (/^re:/i.test(orig.subject) ? orig.subject : `Re: ${orig.subject}`);

        const raw = this._buildRawMime({
            to: recipient,
            subject: replySubject,
            body,
            inReplyTo: orig.messageIdHeader,
            references: orig.messageIdHeader,
        });

        const res = await this._request(accountId, '/users/me/messages/send', {
            method: 'POST',
            body: { raw, threadId: orig.threadId },
            requiredScope: 'send',
        });
        return {
            ok: true,
            id: res.id,
            threadId: res.threadId || orig.threadId,
            to: recipient,
            subject: replySubject,
            inReplyTo: messageId,
        };
    }
}

const gmailClient = new GmailClient();

module.exports = { GmailClient, gmailClient, extractBodyText };
