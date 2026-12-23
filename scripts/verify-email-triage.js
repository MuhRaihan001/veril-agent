'use strict';

/**
 * End-to-end verification for Autonomous Email Reading, AI Triage Filtering,
 * Deduplication, and Telegram/Discord Webhook Notification delivery.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');

const { GmailClient } = require('../src/autonomous/gmail-client');
const { runEmailTriage } = require('../src/autonomous/email-triage');
const { notify, isNoOpMessage } = require('../src/autonomous/notifier');
const { ToolRegistry } = require('../src/agents/tools/registry');
const { registerBuiltinTools } = require('../src/agents/tools/builtins');
const { getProvider } = require('../src/mcp/providers');

async function startMockServers() {
    const app = express();
    app.use(express.json());

    const discordPayloads = [];
    const sentEmails = [];
    const mockEmails = [
        {
            id: 'msg_urgent_1',
            threadId: 'thr_1',
            snippet: 'Tagihan server cloud jatuh tempo hari ini, segera bayar agar layanan tidak mati.',
            payload: {
                mimeType: 'text/plain',
                headers: [
                    { name: 'From', value: 'billing@cloudprovider.com' },
                    { name: 'Subject', value: '[URGENT] Invoice #9921 Jatuh Tempo Hari Ini' },
                    { name: 'Message-ID', value: '<msg-9921@cloudprovider.com>' },
                    { name: 'Date', value: 'Wed, 23 Dec 2026 10:00:00 +0800' },
                ],
                body: { data: Buffer.from('Halo Raihan, invoice #9921 sebesar $45 jatuh tempo hari ini.').toString('base64url') },
            },
        },
        {
            id: 'msg_promo_2',
            threadId: 'thr_2',
            snippet: 'Diskon 70% flash sale akhir tahun! Klik unsubscribe untuk berhenti berlangganan.',
            payload: {
                mimeType: 'text/plain',
                headers: [
                    { name: 'From', value: 'promo@tokoshop.example' },
                    { name: 'Subject', value: 'Flash Sale 70% Diskon Akhir Tahun!' },
                    { name: 'Date', value: 'Wed, 23 Dec 2026 09:30:00 +0800' },
                ],
                body: { data: Buffer.from('Promo diskon besar-besaran hari ini saja!').toString('base64url') },
            },
        },
    ];

    app.get('/users/me/messages', (req, res) => {
        if (req.headers.authorization !== 'Bearer valid_gmail_token') {
            return res.status(401).json({ error: { message: 'Invalid Credentials' } });
        }
        res.json({ messages: mockEmails.map(m => ({ id: m.id, threadId: m.threadId })) });
    });

    app.get('/users/me/messages/:id', (req, res) => {
        if (req.headers.authorization !== 'Bearer valid_gmail_token') {
            return res.status(401).json({ error: { message: 'Invalid Credentials' } });
        }
        const m = mockEmails.find(x => x.id === req.params.id);
        if (!m) return res.status(404).json({ error: { message: 'Not Found' } });
        res.json(m);
    });

    app.post('/users/me/messages/send', (req, res) => {
        if (req.headers.authorization !== 'Bearer valid_gmail_token') {
            return res.status(401).json({ error: { message: 'Invalid Credentials' } });
        }
        sentEmails.push(req.body);
        res.json({ id: 'sent_msg_1', threadId: req.body.threadId || 'thr_new' });
    });

    app.post('/discord-webhook', (req, res) => {
        discordPayloads.push(req.body);
        res.status(204).end();
    });

    const server = await new Promise(resolve => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    return { baseUrl, discordPayloads, sentEmails, close: () => new Promise(r => server.close(r)) };
}

async function run() {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'han-email-test-'));
    const seenFile = path.join(tmpDir, 'email-seen.json');
    const logFile = path.join(tmpDir, 'email-triage-log.json');
    const mock = await startMockServers();

    try {
        console.log('1. Checking Gmail OAuth provider & built-in email tools registration...');
        const gmailProvider = getProvider('gmail');
        assert(gmailProvider && gmailProvider.oauth.defaultScopes.includes('https://www.googleapis.com/auth/gmail.readonly'));

        const reg = new ToolRegistry();
        registerBuiltinTools(reg);
        for (const name of ['email_list_recent', 'email_read', 'email_triage_now']) {
            assert(reg.get(name), `Missing built-in tool: ${name}`);
            assert.strictEqual(reg.get(name).riskLevel, 'read', `${name} should be read-only`);
        }
        for (const name of ['email_reply', 'email_send']) {
            assert(reg.get(name), `Missing built-in tool: ${name}`);
            assert.strictEqual(reg.get(name).riskLevel, 'write', `${name} must require write approval`);
        }

        console.log('2. Testing GmailClient with automatic 401 refresh...');
        let refreshCount = 0;
        const fakeOAuth = {
            async getValidAccessToken() { return { accessToken: 'expired_token' }; },
            async forceRefresh() { refreshCount++; return { accessToken: 'valid_gmail_token' }; },
        };
        const gmail = new GmailClient({ oauthManager: fakeOAuth, apiBase: mock.baseUrl });
        const fullMsg = await gmail.getMessage({ messageId: 'msg_urgent_1', format: 'full' });
        assert.strictEqual(refreshCount, 1, 'GmailClient should auto-refresh on 401');
        assert(fullMsg.body.includes('invoice #9921'), 'Should decode base64url email body');

        console.log('3. Testing AI Email Triage filtering + Discord Webhook notification...');
        const sentNotifs = [];
        const mockNotify = async (payload) => {
            sentNotifs.push(payload);
            const r = await fetch(`${mock.baseUrl}/discord-webhook`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ content: `**${payload.title}**\n${payload.message}` }),
            });
            return { id: `ntf_${sentNotifs.length}`, delivered: r.ok ? ['local', 'discord'] : ['local'] };
        };

        const mockLlm = async () => JSON.stringify({
            results: [
                {
                    id: 'msg_urgent_1',
                    isImportant: true,
                    priority: 'critical',
                    category: 'finance',
                    summary: 'Tagihan cloud server #9921 jatuh tempo hari ini.',
                    actionNeeded: 'Segera lunasi invoice.',
                },
                {
                    id: 'msg_promo_2',
                    isImportant: false,
                    priority: 'noise',
                    category: 'promo',
                    summary: 'Email promosi flash sale 70%.',
                    actionNeeded: '',
                },
            ],
        });

        const run1 = await runEmailTriage({
            gmailClient: gmail,
            notifier: mockNotify,
            llmGenerate: mockLlm,
            seenFile,
            logFile,
        });

        assert.strictEqual(run1.checked, 2);
        assert.strictEqual(run1.newEmails, 2);
        assert.strictEqual(run1.preFiltered, 1, 'Promo email should be pre-filtered with 0 LLM tokens');
        assert.strictEqual(run1.llmEvaluated, 1, 'Only non-obvious email should be sent to LLM');
        assert.strictEqual(run1.importantCount, 1, 'Only 1 email should be classified as important');
        assert.strictEqual(run1.ignoredCount, 1, 'Promo email should be ignored');
        assert.strictEqual(mock.discordPayloads.length, 1, 'Only important email should be sent to Discord webhook');
        assert(mock.discordPayloads[0].content.includes('Invoice #9921'));

        console.log('4. Testing deduplication & no-op notification suppression...');
        const run2 = await runEmailTriage({
            gmailClient: gmail,
            notifier: mockNotify,
            llmGenerate: mockLlm,
            seenFile,
            logFile,
        });
        assert.strictEqual(run2.newEmails, 0, 'Already-seen emails must be skipped');
        assert.strictEqual(mock.discordPayloads.length, 1, 'No duplicate webhook notifications');

        assert.strictEqual(isNoOpMessage('NO_CHANGES'), true);
        assert.strictEqual(isNoOpMessage('HEARTBEAT_OK'), true);
        assert.strictEqual(isNoOpMessage('Tidak ada perubahan'), true);
        const skipNoOp = await notify({ title: 'Cron', message: 'NO_CHANGES' });
        assert.strictEqual(skipNoOp.skipped, true);
        assert.strictEqual(skipNoOp.reason, 'no_op_message');

        console.log('5. Testing threaded email reply (RFC 2822 MIME + threadId)...');
        const replyRes = await gmail.replyToMessage({
            messageId: 'msg_urgent_1',
            body: 'Halo tim billing, pembayaran akan saya selesaikan sore ini. Terima kasih!',
        });
        assert.strictEqual(replyRes.ok, true);
        assert.strictEqual(replyRes.threadId, 'thr_1');
        assert.strictEqual(mock.sentEmails.length, 1);
        const decodedRaw = Buffer.from(mock.sentEmails[0].raw, 'base64url').toString('utf8');
        assert(decodedRaw.includes('To: billing@cloudprovider.com'));
        assert(decodedRaw.includes('Subject: Re: [URGENT] Invoice #9921 Jatuh Tempo Hari Ini'));
        assert(decodedRaw.includes('In-Reply-To: <msg-9921@cloudprovider.com>'));
        assert(decodedRaw.includes('pembayaran akan saya selesaikan sore ini'));

        console.log('\nALL EMAIL TRIAGE + NOTIFICATION TESTS PASSED!');
    } finally {
        await mock.close();
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
}

run().catch(err => {
    console.error('EMAIL TRIAGE TEST FAILED:', err);
    process.exit(1);
});
