'use strict';

const express = require('express');
const { loadConfig, saveConfig } = require('../src/agents/utils/config');
const { daemon } = require('../src/autonomous/daemon');
const { oauthManager } = require('../src/mcp/providers');
const { OAuthError } = require('../src/mcp/oauth/errors');
const { writeAudit } = require('../src/autonomous/policy');
const { runEmailTriage, getEmailTriageConfig, getTriageHistory } = require('../src/autonomous/email-triage');

const router = express.Router();

router.get('/config', (req, res) => {
    const cfg = loadConfig();
    const notif = cfg.autonomous?.notifications || {};
    const triage = getEmailTriageConfig();
    const gmailConns = oauthManager.listConnections('gmail');
    res.json({
        triage,
        gmailConnected: gmailConns.some(c => c.status === 'connected'),
        gmailAccounts: gmailConns,
        notifications: {
            telegram: {
                hasBotToken: Boolean(notif.telegram?.botToken),
                chatId: notif.telegram?.chatId || '',
            },
            hasDiscordWebhook: Boolean(notif.discordWebhookUrl),
            hasWebhook: Boolean(notif.webhookUrl),
        },
    });
});

router.post('/config', (req, res) => {
    try {
        const { triage = {}, notifications = {} } = req.body || {};
        const cfg = loadConfig();
        const prevAuto = cfg.autonomous || {};
        const prevNotif = prevAuto.notifications || {};
        const prevTriage = getEmailTriageConfig();

        const toList = (v, fallback) => {
            if (Array.isArray(v)) return v.map(s => String(s).trim()).filter(Boolean);
            if (typeof v === 'string') return v.split(/[,\n]+/).map(s => s.trim()).filter(Boolean);
            return fallback;
        };

        const nextTriage = {
            enabled: triage.enabled !== undefined ? Boolean(triage.enabled) : prevTriage.enabled,
            realtime: triage.realtime !== undefined ? Boolean(triage.realtime) : prevTriage.realtime,
            pollIntervalSec: Number(triage.pollIntervalSec) ? Math.min(Math.max(Number(triage.pollIntervalSec), 10), 600) : prevTriage.pollIntervalSec,
            cron: triage.cron ? String(triage.cron).trim() : prevTriage.cron,
            accountId: triage.accountId ? String(triage.accountId).trim() : prevTriage.accountId,
            query: triage.query ? String(triage.query).trim() : prevTriage.query,
            maxEmails: Number(triage.maxEmails) || prevTriage.maxEmails,
            vipSenders: toList(triage.vipSenders, prevTriage.vipSenders),
            importantKeywords: toList(triage.importantKeywords, prevTriage.importantKeywords),
            ignoreKeywords: toList(triage.ignoreKeywords, prevTriage.ignoreKeywords),
        };

        const nextNotif = {
            telegram: {
                botToken: (notifications.telegram?.botToken && !String(notifications.telegram.botToken).includes('••••'))
                    ? String(notifications.telegram.botToken).trim()
                    : (prevNotif.telegram?.botToken || ''),
                chatId: notifications.telegram?.chatId !== undefined
                    ? String(notifications.telegram.chatId).trim()
                    : (prevNotif.telegram?.chatId || ''),
            },
            discordWebhookUrl: (notifications.discordWebhookUrl !== undefined && !String(notifications.discordWebhookUrl).includes('••••'))
                ? (String(notifications.discordWebhookUrl).trim() || prevNotif.discordWebhookUrl || '')
                : (prevNotif.discordWebhookUrl || ''),
            webhookUrl: (notifications.webhookUrl !== undefined && !String(notifications.webhookUrl).includes('••••'))
                ? (String(notifications.webhookUrl).trim() || prevNotif.webhookUrl || '')
                : (prevNotif.webhookUrl || ''),
        };

        if (notifications.clearDiscord) nextNotif.discordWebhookUrl = '';
        if (notifications.clearTelegram) nextNotif.telegram.botToken = '';

        saveConfig({
            autonomous: {
                ...prevAuto,
                emailTriage: nextTriage,
                notifications: nextNotif,
            },
        });
        daemon.reloadTriggers();
        writeAudit({ event: 'email_triage_configured', enabled: nextTriage.enabled, cron: nextTriage.cron });
        res.json({ ok: true, triage: nextTriage });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

router.post('/triage', async (req, res) => {
    try {
        const result = await runEmailTriage({
            forceAll: Boolean(req.body?.forceAll),
        });
        res.json(result);
    } catch (err) {
        const status = err instanceof OAuthError ? err.statusCode : 500;
        res.status(status).json(err instanceof OAuthError ? err.toJSON() : { error: err.message });
    }
});

router.get('/history', (req, res) => {
    const limit = Math.min(Number(req.query.limit) || 40, 200);
    res.json({ items: getTriageHistory(limit) });
});

module.exports = router;
