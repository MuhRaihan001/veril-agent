'use strict';

/**
 * Interactive Telegram Bot Bridge for Veril Agent (Long-Polling, zero extra dependencies).
 *
 * Features:
 *  - Two-way chat with Veril directly from Telegram (owner-only `chatId` guard)
 *  - In-memory conversation history per chatId while daemon is running (remembers context until restart or /clear)
 *  - Inline Keyboard Approve / Reject buttons (`apr:approve:<id>`, `apr:reject:<id>`) that execute
 *    pending tool approvals and automatically resume Telegram/Web/Task flows
 *  - Quick commands: /help, /clear (/new), /status, /briefing, plus `/<skill> <prompt>` support
 */
const { loadConfig } = require('../agents/utils/config');
const HistoryManager = require('../agents/utils/history');
const { runAgentLoop } = require('../agents/loop');
const { defaultRegistry } = require('../agents/tools/registry');
const { skillService } = require('../skills/skill-service');
const { getApproval, updateApproval, listApprovals, writeAudit } = require('./policy');
const { taskQueue } = require('./task-queue');
const dbg = require('./logger');

const TG_API_BASE = 'https://api.telegram.org';
const MAX_TG_LEN = 3900;
const MAX_TG_COPY_BTN_LEN = 256;
const REGEN_MARKUP = {
    inline_keyboard: [[{ text: '↻', callback_data: 'tg:regen' }]],
};

function buildResponseMarkup(responseText = '') {
    const clean = String(responseText || '').trim();
    if (!clean) return REGEN_MARKUP;
    // Telegram Bot API `copy_text` supports 1..256 chars natively (1-tap clipboard copy).
    // For longer responses, use `tg:copy` callback to send a tap-to-copy <pre> block.
    const copyBtn = clean.length <= MAX_TG_COPY_BTN_LEN
        ? { text: '📋 Salin', copy_text: { text: clean } }
        : { text: '📋 Salin', callback_data: 'tg:copy' };
    return {
        inline_keyboard: [[copyBtn, { text: '↻', callback_data: 'tg:regen' }]],
    };
}

function escapeTgHtml(s) {
    return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function splitMessage(text, maxLen = MAX_TG_LEN) {
    const s = String(text || '').trim();
    if (!s) return ['(No response)'];
    if (s.length <= maxLen) return [s];
    const chunks = [];
    let rest = s;
    while (rest.length > maxLen) {
        let cut = rest.lastIndexOf('\n', maxLen);
        if (cut < maxLen * 0.5) cut = maxLen;
        chunks.push(rest.slice(0, cut));
        rest = rest.slice(cut).trimStart();
    }
    if (rest) chunks.push(rest);
    return chunks;
}

class TelegramBotBridge {
    constructor({ fetchImpl = fetch } = {}) {
        this.fetchImpl = fetchImpl;
        this.historyManager = new HistoryManager({ recentWindow: 20 });
        this.activeSlashSkill = new Map(); // chatId -> slashSkill
        this.lastRegenMessageId = new Map(); // chatId -> message_id with ↻ button
        this.lastResponseText = new Map();   // chatId -> latest full assistant reply for tg:copy
        this.running = false;
        this.offset = 0;
        this.abortController = null;
        this.botToken = '';
        this.allowedChatId = '';
        this.busyChats = new Set();
        this.consecutiveErrors = 0;
    }

    _getTelegramConfig() {
        const cfg = loadConfig();
        const tg = cfg.autonomous?.notifications?.telegram || {};
        return {
            botToken: String(tg.botToken || '').trim(),
            chatId: String(tg.chatId || '').trim(),
        };
    }

    async _api(method, body = null, signal = null) {
        if (!this.botToken) throw new Error('Telegram botToken is not configured.');
        const res = await this.fetchImpl(`${TG_API_BASE}/bot${this.botToken}/${method}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: body ? JSON.stringify(body) : '{}',
            ...(signal ? { signal } : {}),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || data.ok === false) {
            throw new Error(data.description || `Telegram API ${method} HTTP ${res.status}`);
        }
        return data.result;
    }

    async sendMessage(chatId, text, { replyMarkup = null, parseMode = null } = {}) {
        const chunks = splitMessage(text);
        let lastMsg = null;
        for (let i = 0; i < chunks.length; i++) {
            const isLast = i === chunks.length - 1;
            const payload = {
                chat_id: chatId,
                text: chunks[i],
                ...(parseMode ? { parse_mode: parseMode } : {}),
                ...(isLast && replyMarkup ? { reply_markup: replyMarkup } : {}),
            };
            try {
                lastMsg = await this._api('sendMessage', payload);
            } catch (err) {
                if (parseMode) {
                    delete payload.parse_mode;
                    lastMsg = await this._api('sendMessage', payload);
                } else {
                    throw err;
                }
            }
        }
        return lastMsg;
    }

    async editOrSendMessage(chatId, messageId, text, { replyMarkup = null, parseMode = null } = {}) {
        const chunks = splitMessage(text);
        if (!messageId) {
            return this.sendMessage(chatId, text, { replyMarkup, parseMode });
        }

        const firstMarkup = chunks.length === 1 ? replyMarkup : null;
        const editPayload = {
            chat_id: chatId,
            message_id: messageId,
            text: chunks[0],
            ...(parseMode ? { parse_mode: parseMode } : {}),
            ...(firstMarkup ? { reply_markup: firstMarkup } : {}),
        };

        let edited = null;
        try {
            edited = await this._api('editMessageText', editPayload);
        } catch (err) {
            const msg = String(err.message || '').toLowerCase();
            if (msg.includes('message is not modified')) {
                if (firstMarkup) {
                    await this._api('editMessageReplyMarkup', {
                        chat_id: chatId,
                        message_id: messageId,
                        reply_markup: firstMarkup,
                    }).catch(() => {});
                }
                edited = { message_id: messageId };
            } else if (parseMode) {
                delete editPayload.parse_mode;
                try {
                    edited = await this._api('editMessageText', editPayload);
                } catch {
                    return this.sendMessage(chatId, text, { replyMarkup });
                }
            } else {
                return this.sendMessage(chatId, text, { replyMarkup });
            }
        }

        // If regenerated answer spans multiple chunks, send the overflow chunks cleanly
        if (chunks.length > 1) {
            return this.sendMessage(chatId, chunks.slice(1).join('\n'), { replyMarkup, parseMode });
        }
        return edited;
    }

    async _clearPreviousRegenButton(chatId, exceptMessageId = null) {
        const prevId = this.lastRegenMessageId.get(chatId);
        if (!prevId || prevId === exceptMessageId) return;
        this.lastRegenMessageId.delete(chatId);
        await this._api('editMessageReplyMarkup', {
            chat_id: chatId,
            message_id: prevId,
            reply_markup: { inline_keyboard: [] },
        }).catch(() => {});
    }

    async sendTyping(chatId) {
        try {
            await this._api('sendChatAction', { chat_id: chatId, action: 'typing' });
        } catch { /* ignore */ }
    }

    async start() {
        const { botToken, chatId } = this._getTelegramConfig();
        if (!botToken || !chatId) {
            this.stop();
            return false;
        }
        if (this.running && this.botToken === botToken && this.allowedChatId === chatId) {
            return true;
        }
        this.stop();
        this.botToken = botToken;
        this.allowedChatId = chatId;
        this.running = true;
        this.consecutiveErrors = 0;
        dbg.ok('TELEGRAM', `Interactive bot active (owner chatId: ${chatId}) — chat & inline approvals enabled`);
        this._pollLoop();
        return true;
    }

    stop() {
        this.running = false;
        if (this.abortController) {
            try { this.abortController.abort(); } catch { /* ignore */ }
            this.abortController = null;
        }
    }

    async _pollLoop() {
        while (this.running) {
            try {
                this.abortController = new AbortController();
                const updates = await this._api('getUpdates', {
                    offset: this.offset,
                    timeout: 25,
                    allowed_updates: ['message', 'callback_query'],
                }, this.abortController.signal);

                this.consecutiveErrors = 0;
                if (Array.isArray(updates)) {
                    for (const upd of updates) {
                        this.offset = Math.max(this.offset, (upd.update_id || 0) + 1);
                        this.handleUpdate(upd).catch(err => {
                            dbg.err('TELEGRAM', `Update handler error: ${err.message}`);
                        });
                    }
                }
            } catch (err) {
                if (!this.running || err.name === 'AbortError') break;
                this.consecutiveErrors++;
                if (this.consecutiveErrors <= 3 || this.consecutiveErrors % 10 === 0) {
                    dbg.err('TELEGRAM', `Poll error (#${this.consecutiveErrors}): ${err.message}`);
                }
                await new Promise(r => setTimeout(r, Math.min(3000 * this.consecutiveErrors, 15000)));
            }
        }
    }

    _isAuthorizedChat(chatId) {
        return Boolean(this.allowedChatId && String(chatId) === String(this.allowedChatId));
    }

    async _downloadTelegramAttachment(fileId, { filename = '', mimeType = '' } = {}) {
        const fileInfo = await this._api('getFile', { file_id: fileId });
        const filePath = fileInfo?.file_path;
        if (!filePath) throw new Error('Telegram did not return file_path');
        const maxBytes = 10 * 1024 * 1024; // 10 MB guard
        if (fileInfo.file_size && fileInfo.file_size > maxBytes) {
            throw new Error(`File terlalu besar (${Math.round(fileInfo.file_size / 1024 / 1024)} MB, maks 10 MB).`);
        }
        const url = `https://api.telegram.org/file/bot${this.botToken}/${filePath}`;
        const res = await fetch(url);
        if (!res.ok) throw new Error(`Failed to download Telegram file (HTTP ${res.status})`);
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length > maxBytes) {
            throw new Error('File melebihi batas ukuran 10 MB.');
        }

        const resolvedName = filename || filePath.split('/').pop() || `telegram_${Date.now()}`;
        const lower = resolvedName.toLowerCase();
        const isBinary = /\.(png|jpe?g|webp|gif|pdf|docx|xlsx|xls|ods|pptx)$/.test(lower)
            || (mimeType && (mimeType.startsWith('image/') || mimeType === 'application/pdf'));

        if (isBinary) {
            const guessedMime = mimeType
                || (lower.endsWith('.png') ? 'image/png'
                    : (lower.endsWith('.jpg') || lower.endsWith('.jpeg') ? 'image/jpeg'
                        : (lower.endsWith('.webp') ? 'image/webp'
                            : (lower.endsWith('.gif') ? 'image/gif'
                                : (lower.endsWith('.pdf') ? 'application/pdf' : 'application/octet-stream')))));
            return {
                name: resolvedName,
                mimeType: guessedMime,
                dataBase64: buf.toString('base64'),
            };
        }

        return {
            name: resolvedName,
            mimeType: mimeType || 'text/plain',
            textContent: buf.toString('utf8').slice(0, 60000),
        };
    }

    async handleUpdate(update) {
        if (!update || typeof update !== 'object') return;

        if (update.callback_query) {
            await this.handleCallbackQuery(update.callback_query);
            return;
        }

        const msg = update.message;
        if (!msg || !msg.chat?.id) return;
        const hasText = Boolean(msg.text && msg.text.trim());
        const hasPhoto = Array.isArray(msg.photo) && msg.photo.length > 0;
        const hasDoc = Boolean(msg.document && msg.document.file_id);
        if (!hasText && !hasPhoto && !hasDoc) return;

        const chatId = String(msg.chat.id);
        if (!this._isAuthorizedChat(chatId)) {
            dbg.warn('TELEGRAM', `Ignored message from unauthorized chatId: ${chatId}`);
            return;
        }

        const attachments = [];
        try {
            if (hasPhoto) {
                const best = msg.photo[msg.photo.length - 1];
                const att = await this._downloadTelegramAttachment(best.file_id, {
                    filename: `photo_${Date.now()}.jpg`,
                    mimeType: 'image/jpeg',
                });
                attachments.push(att);
            }
            if (hasDoc) {
                const att = await this._downloadTelegramAttachment(msg.document.file_id, {
                    filename: msg.document.file_name || `document_${Date.now()}`,
                    mimeType: msg.document.mime_type || '',
                });
                attachments.push(att);
            }
        } catch (err) {
            dbg.err('TELEGRAM', `Attachment download failed: ${err.message}`);
            await this.sendMessage(chatId, `❌ Gagal membaca file lampiran: ${err.message}`);
            return;
        }

        const promptText = String(msg.text || msg.caption || '').trim()
            || (attachments.length ? 'Analisis isi gambar/dokumen yang saya lampirkan ini.' : '');

        await this.handleUserMessage(chatId, promptText, { attachments });
    }

    async handleCallbackQuery(cb) {
        const chatId = String(cb.message?.chat?.id || cb.from?.id || '');
        const messageId = cb.message?.message_id;
        const data = String(cb.data || '');

        if (!this._isAuthorizedChat(chatId)) {
            try { await this._api('answerCallbackQuery', { callback_query_id: cb.id, text: 'Unauthorized' }); } catch { /* ignore */ }
            return;
        }

        if (data === 'tg:copy') {
            const fullText = this.lastResponseText.get(chatId) || '';
            if (!fullText) {
                await this._api('answerCallbackQuery', { callback_query_id: cb.id, text: 'Tidak ada jawaban tersimpan.' }).catch(() => {});
                return;
            }
            await this._api('answerCallbackQuery', { callback_query_id: cb.id, text: '📋 Tap blok teks untuk menyalin' }).catch(() => {});
            const chunks = splitMessage(fullText, 3600);
            for (const chunk of chunks) {
                await this._api('sendMessage', {
                    chat_id: chatId,
                    text: `<pre>${escapeTgHtml(chunk)}</pre>`,
                    parse_mode: 'HTML',
                    disable_web_page_preview: true,
                }).catch(() => {});
            }
            return;
        }

        if (data === 'tg:regen') {
            if (this.busyChats.has(chatId)) {
                await this._api('answerCallbackQuery', { callback_query_id: cb.id, text: '⏳' }).catch(() => {});
                return;
            }
            const userId = `tg:${chatId}`;
            const popped = this.historyManager.popLastTurn(userId);
            if (!popped || !popped.prompt) {
                await this._api('answerCallbackQuery', { callback_query_id: cb.id, text: 'No previous prompt.' }).catch(() => {});
                return;
            }
            await this._api('answerCallbackQuery', { callback_query_id: cb.id, text: '↻' }).catch(() => {});
            if (messageId) {
                await this._api('editMessageText', {
                    chat_id: chatId,
                    message_id: messageId,
                    text: '↻ …',
                }).catch(() => {});
            }
            await this.handleUserMessage(chatId, popped.prompt, { editMessageId: messageId });
            return;
        }

        const match = data.match(/^apr:(approve|reject):(.+)$/);
        if (!match) {
            try { await this._api('answerCallbackQuery', { callback_query_id: cb.id }); } catch { /* ignore */ }
            return;
        }

        const [, action, approvalId] = match;
        const record = getApproval(approvalId);
        if (!record) {
            await this._api('answerCallbackQuery', { callback_query_id: cb.id, text: 'Approval not found.' }).catch(() => {});
            return;
        }
        if (record.status !== 'pending') {
            await this._api('answerCallbackQuery', { callback_query_id: cb.id, text: `Already ${record.status}` }).catch(() => {});
            if (messageId) {
                await this._api('editMessageReplyMarkup', { chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: [] } }).catch(() => {});
            }
            return;
        }

        await this._api('answerCallbackQuery', {
            callback_query_id: cb.id,
            text: action === 'approve' ? `Running ${record.toolName}…` : 'Rejected',
        }).catch(() => {});

        if (action === 'reject') {
            const updated = updateApproval(record.id, {
                status: 'rejected',
                resolvedAt: new Date().toISOString(),
                resolvedVia: 'telegram',
                result: { reason: 'Rejected via Telegram' },
            });
            writeAudit({ event: 'approval_rejected', approvalId: record.id, tool: record.toolName, via: 'telegram' });
            taskQueue.onApprovalResolved(updated, null);

            if (messageId) {
                const origText = escapeTgHtml(cb.message?.text || `Approval · ${record.toolName}`);
                await this._api('editMessageText', {
                    chat_id: chatId,
                    message_id: messageId,
                    parse_mode: 'HTML',
                    text: `${origText}\n\n—\n<b>✕ Rejected</b>`,
                }).catch(() => {});
            }
            return;
        }

        // Approve & execute tool
        const execResult = await defaultRegistry.execute(record.toolName, record.args, {
            autonomous: true,
            source: `approved:${record.id}`,
            bypassApproval: true,
        });
        const updated = updateApproval(record.id, {
            status: execResult.ok ? 'approved_executed' : 'approved_failed',
            resolvedAt: new Date().toISOString(),
            resolvedVia: 'telegram',
            result: execResult,
        });
        writeAudit({ event: 'approval_approved', approvalId: record.id, tool: record.toolName, ok: execResult.ok, via: 'telegram' });
        taskQueue.onApprovalResolved(updated, execResult);

        const statusLine = execResult.ok
            ? `<b>✓ Approved</b> · <code>${escapeTgHtml(record.toolName)}</code>`
            : `<b>✕ Failed</b> · <code>${escapeTgHtml(record.toolName)}</code>\n<i>${escapeTgHtml(execResult.error || 'unknown error')}</i>`;

        if (messageId) {
            const origText = escapeTgHtml(cb.message?.text || `Approval · ${record.toolName}`);
            await this._api('editMessageText', {
                chat_id: chatId,
                message_id: messageId,
                parse_mode: 'HTML',
                text: `${origText}\n\n—\n${statusLine}`,
            }).catch(() => {});
        }

        // If this approval came from a Telegram chat turn, automatically resume Veril's reply!
        if (record.source === `telegram:${chatId}`) {
            await this._resumeTelegramTurn(chatId, record, execResult);
        }
    }

    async handleUserMessage(chatId, text, { editMessageId = null, attachments = [] } = {}) {
        if (!text && (!Array.isArray(attachments) || !attachments.length)) return;
        const userId = `tg:${chatId}`;
        const lower = String(text || '').toLowerCase();

        // Built-in Telegram commands
        if (lower === '/start' || lower === '/help') {
            await this.sendMessage(chatId, [
                '<b>Veril Agent</b> · Telegram',
                '',
                'Kirim pesan apa saja untuk chat atau menjalankan tugas (memori aktif selama daemon berjalan).',
                '',
                '<code>/clear</code>     Reset memori sesi',
                '<code>/status</code>    Workspace, model &amp; approval',
                '<code>/briefing</code>  Morning briefing per proyek',
                '<code>/skill</code>     Jalankan Agent Skill',
            ].join('\n'), { parseMode: 'HTML' });
            return;
        }

        if (lower === '/clear' || lower === '/new') {
            this.historyManager.clear(userId);
            this.activeSlashSkill.delete(chatId);
            await this._clearPreviousRegenButton(chatId);
            await this.sendMessage(chatId, '<b>✓ Session cleared</b> · Memori Telegram di-reset.', { parseMode: 'HTML' });
            return;
        }

        if (lower === '/status') {
            const cfg = loadConfig();
            const pending = listApprovals('pending');
            const stats = this.historyManager.stats(userId);
            await this.sendMessage(chatId, [
                '<b>Veril Status</b>',
                `Workspace : <code>${escapeTgHtml(process.cwd())}</code>`,
                `Model     : <code>${escapeTgHtml(cfg['current-provider'] || '—')} / ${escapeTgHtml(cfg['current-models'] || '—')}</code>`,
                `Memory    : <code>${stats.recentMessages} msg(s)</code>`,
                `Approvals : <code>${pending.length} pending</code>`,
            ].join('\n'), { parseMode: 'HTML' });
            return;
        }

        if (lower === '/briefing') {
            await this.sendTyping(chatId);
            const { runMorningBriefing } = require('../projects/morning-briefing');
            const res = await runMorningBriefing({ sinceHours: 24, notifyChannels: false });
            await this.sendMessage(chatId, res.markdown);
            return;
        }

        if (this.busyChats.has(chatId)) {
            await this.sendMessage(chatId, '⏳ Sedang memproses pesan sebelumnya, tunggu sebentar ya…');
            return;
        }

        this.busyChats.add(chatId);
        if (!editMessageId) {
            await this._clearPreviousRegenButton(chatId);
        }
        dbg.log('TELEGRAM', `Chat message received (${text.slice(0, 60)})`);
        await this.sendTyping(chatId);

        try {
            const history = this.historyManager.getForPrompt(userId);
            const slashSkill = skillService.resolveSkillSlashCommand(text);
            if (slashSkill) this.activeSlashSkill.set(chatId, slashSkill);
            else this.activeSlashSkill.delete(chatId);

            const result = await runAgentLoop({
                goal: slashSkill ? slashSkill.userPrompt : text,
                attachments: Array.isArray(attachments) ? attachments : [],
                history,
                source: `telegram:${chatId}`,
                autonomous: false,
                approvalMode: true,
                systemExtra: slashSkill ? slashSkill.systemExtra : '',
                preloadedSkillNames: slashSkill ? [slashSkill.skillName] : [],
            });

            const historyPrompt = (Array.isArray(attachments) && attachments.length)
                ? `${text}\n[Attached: ${attachments.map(a => a.name).join(', ')}]`.trim()
                : text;
            this.historyManager.add(userId, 'user', historyPrompt);

            const pending = result.pendingApprovals || [];
            if (pending.length > 0) {
                // Note: registry.js already sent the approval notification with inline buttons via notifier!
                // If notifier didn't send (or for clarity), we keep user turn in history so resume has full context.
                dbg.log('TELEGRAM', `Turn paused awaiting ${pending.length} approval(s)`);
            } else {
                const replyText = result.response || '(Selesai)';
                this.historyManager.add(userId, 'assistant', replyText);
                this.lastResponseText.set(chatId, replyText);
                this.activeSlashSkill.delete(chatId);
                const sent = await this.editOrSendMessage(chatId, editMessageId, replyText, { replyMarkup: buildResponseMarkup(replyText) });
                if (sent?.message_id) this.lastRegenMessageId.set(chatId, sent.message_id);
            }
        } catch (err) {
            dbg.err('TELEGRAM', `Chat error: ${err.message}`);
            const sent = await this.editOrSendMessage(chatId, editMessageId, `❌ Error: ${err.message}`, { replyMarkup: REGEN_MARKUP });
            if (sent?.message_id) this.lastRegenMessageId.set(chatId, sent.message_id);
        } finally {
            this.busyChats.delete(chatId);
        }
    }

    async _resumeTelegramTurn(chatId, approvalRecord, execResult) {
        const userId = `tg:${chatId}`;
        await this.sendTyping(chatId);
        const history = this.historyManager.getForPrompt(userId);
        const activeSkill = this.activeSlashSkill.get(chatId) || null;
        const outputSummary = JSON.stringify(execResult).slice(0, 6000);

        const resumeGoal = [
            `The user APPROVED and executed your pending tool call \`${approvalRecord.toolName}\` via Telegram.`,
            `Arguments: ${JSON.stringify(approvalRecord.args || {})}`,
            `Execution result: ${outputSummary}`,
            approvalRecord.goal ? `Original user request: "${approvalRecord.goal}"` : '',
            'Continue completing the original request from here. Do NOT repeat the tool call that already succeeded.',
        ].filter(Boolean).join('\n');

        try {
            const result = await runAgentLoop({
                goal: resumeGoal,
                history,
                source: `telegram:${chatId}`,
                autonomous: false,
                approvalMode: true,
                systemExtra: activeSkill ? activeSkill.systemExtra : '',
                preloadedSkillNames: activeSkill ? [activeSkill.skillName] : [],
            });

            if (!result.pendingApprovals || result.pendingApprovals.length === 0) {
                const replyText = result.response || '(Selesai)';
                this.historyManager.add(userId, 'assistant', replyText);
                this.lastResponseText.set(chatId, replyText);
                this.activeSlashSkill.delete(chatId);
                await this._clearPreviousRegenButton(chatId);
                const sent = await this.sendMessage(chatId, replyText, { replyMarkup: buildResponseMarkup(replyText) });
                if (sent?.message_id) this.lastRegenMessageId.set(chatId, sent.message_id);
            }
        } catch (err) {
            await this.sendMessage(chatId, `❌ Gagal melanjutkan setelah approval: ${err.message}`);
        }
    }
}

const telegramBot = new TelegramBotBridge();

module.exports = { TelegramBotBridge, telegramBot };
