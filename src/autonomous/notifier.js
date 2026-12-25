const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { loadConfig } = require('../agents/utils/config');
const { getApproval, updateApproval } = require('./policy');
const dbg = require('./logger');

const DATA_DIR = path.join(__dirname, '../../data');
const NOTIF_FILE = path.join(DATA_DIR, 'notifications.json');
const MAX_NOTIFS = 200;

function ensureStore() {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    if (!fs.existsSync(NOTIF_FILE)) fs.writeFileSync(NOTIF_FILE, '[]', 'utf8');
}

function listNotifications(limit = 50) {
    ensureStore();
    try {
        const items = JSON.parse(fs.readFileSync(NOTIF_FILE, 'utf8'));
        return Array.isArray(items) ? items.slice(0, limit) : [];
    } catch {
        return [];
    }
}

function saveNotification(entry) {
    ensureStore();
    const list = listNotifications(MAX_NOTIFS);
    list.unshift(entry);
    fs.writeFileSync(NOTIF_FILE, JSON.stringify(list.slice(0, MAX_NOTIFS), null, 2), 'utf8');
}

const NO_OP_RE = /^\s*(HEARTBEAT_OK|NO_CHANGES?|NO_ACTION|NOTHING_TO_REPORT|OK\s*[-—]?\s*NO\s*CHANGES?|TIDAK\s+ADA\s+(PERUBAHAN|YANG\s+PENTING|EMAIL\s+PENTING|TINDAKAN))\.?\s*$/i;

function isNoOpMessage(text) {
    const s = String(text || '').trim();
    if (!s) return true;
    return NO_OP_RE.test(s);
}

async function notify({ title = 'Veril Autonomous', message = '', level = 'info', force = false, dedupeKey = '', approvalId = null, replyMarkup = null } = {}) {
    if (!force && isNoOpMessage(message)) {
        dbg.log('NOTIF', `Skipped no-op notification: "${title}"`);
        return { skipped: true, reason: 'no_op_message', delivered: [], errors: [] };
    }

    const cfg = loadConfig();
    const notifCfg = cfg.autonomous?.notifications || {};

    // Suppress duplicate unchanged notifications (unless force=true, e.g. manual test button)
    if (!force) {
        const recent = listNotifications(25);
        const fingerprint = `${dedupeKey || title}::${String(message).trim()}`;
        const dup = recent.find(n => (n.fingerprint || `${n.title}::${String(n.message).trim()}`) === fingerprint);
        if (dup) {
            dbg.log('NOTIF', `Skipped duplicate notification: "${title}"`);
            return { skipped: true, reason: 'duplicate_unchanged', duplicateOf: dup.id, delivered: [], errors: [] };
        }
    }

    const entry = {
        id: `ntf_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        ts: new Date().toISOString(),
        level,
        title,
        message,
        fingerprint: `${dedupeKey || title}::${String(message).trim()}`,
        delivered: ['local'],
        errors: [],
    };

    dbg.log('NOTIF', `Dispatching [${level}] "${title}"`);

    // Optional Telegram Bot delivery
    if (notifCfg.telegram?.botToken && notifCfg.telegram?.chatId) {
        try {
            const url = `https://api.telegram.org/bot${notifCfg.telegram.botToken}/sendMessage`;
            const markup = replyMarkup || (approvalId ? {
                inline_keyboard: [[
                    { text: '✓ Approve', callback_data: `apr:approve:${approvalId}` },
                    { text: '✕ Reject', callback_data: `apr:reject:${approvalId}` },
                ]],
            } : null);
            const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
            const htmlText = approvalId
                ? `<b>${esc(title)}</b>\n\n${esc(message)}`
                : `<b>${esc(title)}</b>  <i>(${esc(level)})</i>\n\n${esc(message)}`;
            const payload = {
                chat_id: notifCfg.telegram.chatId,
                text: htmlText,
                parse_mode: 'HTML',
                ...(markup ? { reply_markup: markup } : {}),
            };
            let res = await fetch(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
            });
            if (!res.ok) {
                // Fallback to plain text if HTML formatting is rejected
                res = await fetch(url, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        chat_id: notifCfg.telegram.chatId,
                        text: `${title}\n\n${message}`,
                        ...(markup ? { reply_markup: markup } : {}),
                    }),
                });
            }
            if (res.ok) {
                entry.delivered.push('telegram');
                const tgJson = await res.json().catch(() => null);
                const msgId = tgJson?.result?.message_id;
                const tgChatId = String(tgJson?.result?.chat?.id || notifCfg.telegram.chatId);
                if (msgId && approvalId) {
                    const tgMeta = { chatId: tgChatId, messageId: msgId };
                    const cur = getApproval(approvalId);
                    if (cur && cur.status !== 'pending' && cur.resolvedVia !== 'telegram' && !String(cur.source || '').startsWith('telegram:')) {
                        // Already resolved in Web/CLI before Telegram returned message_id — clean up immediately
                        deleteTelegramApprovalMessage({ ...cur, telegramMessage: tgMeta }).catch(() => {});
                    } else {
                        updateApproval(approvalId, { telegramMessage: tgMeta });
                    }
                }
            } else {
                entry.errors.push(`telegram:${res.status}`);
            }
        } catch (err) {
            entry.errors.push(`telegram:${err.message}`);
        }
    }

    // Optional Discord Webhook delivery
    if (notifCfg.discordWebhookUrl) {
        try {
            const res = await fetch(notifCfg.discordWebhookUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    content: `**[${level.toUpperCase()}] ${title}**\n${message}`,
                }),
            });
            if (res.ok) entry.delivered.push('discord');
            else entry.errors.push(`discord:${res.status}`);
        } catch (err) {
            entry.errors.push(`discord:${err.message}`);
        }
    }

    // Optional Generic Webhook delivery
    if (notifCfg.webhookUrl) {
        try {
            const res = await fetch(notifCfg.webhookUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ title, message, level, ts: entry.ts }),
            });
            if (res.ok) entry.delivered.push('webhook');
            else entry.errors.push(`webhook:${res.status}`);
        } catch (err) {
            entry.errors.push(`webhook:${err.message}`);
        }
    }

    if (entry.errors.length) {
        dbg.err('NOTIF', `Delivery errors for "${title}": ${entry.errors.join(', ')}`);
    } else {
        dbg.ok('NOTIF', `Delivered "${title}" → [${entry.delivered.join(', ')}]`);
    }

    saveNotification(entry);
    return entry;
}

async function deleteTelegramApprovalMessage(record) {
    if (!record) return false;
    // Do NOT delete if the user initiated the chat from Telegram
    if (String(record.source || '').startsWith('telegram:')) return false;
    const tgMsg = record.telegramMessage;
    if (!tgMsg?.chatId || !tgMsg?.messageId) return false;

    const cfg = loadConfig();
    const botToken = cfg.autonomous?.notifications?.telegram?.botToken;
    if (!botToken) return false;

    try {
        const res = await fetch(`https://api.telegram.org/bot${botToken}/deleteMessage`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                chat_id: tgMsg.chatId,
                message_id: tgMsg.messageId,
            }),
        });
        if (res.ok) {
            dbg.log('TELEGRAM', `Deleted resolved approval card (${record.id}) — handled outside Telegram`);
            return true;
        }
    } catch (err) {
        dbg.warn('TELEGRAM', `Failed to delete approval card (${record.id}): ${err.message}`);
    }
    return false;
}

module.exports = { notify, listNotifications, isNoOpMessage, deleteTelegramApprovalMessage };
