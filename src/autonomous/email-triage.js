'use strict';

/**
 * Autonomous Email Triage Engine:
 *  1. Reads unread emails via GmailClient (OAuth 2.0)
 *  2. Deduplicates against data/email-seen.json
 *  3. Filters important vs noise using configured LLM (+ VIP/keyword rules & heuristic fallback)
 *  4. Sends concise alerts for important emails to Telegram / Discord Webhook via notifier.js
 *  5. Logs results to data/email-triage-log.json and saves important items to persistent memory
 */
const fs = require('fs');
const path = require('path');
const { loadConfig } = require('../agents/utils/config');
const { buildModelFromConfig } = require('../agents/loop');
const { gmailClient: defaultGmailClient } = require('./gmail-client');
const { notify: defaultNotify } = require('./notifier');
const memory = require('./memory');
const dbg = require('./logger');

const DATA_DIR = path.join(__dirname, '../../data');
const SEEN_FILE = path.join(DATA_DIR, 'email-seen.json');
const TRIAGE_LOG_FILE = path.join(DATA_DIR, 'email-triage-log.json');
const MAX_SEEN = 1000;
const MAX_LOG = 200;

function ensureDir(filePath) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
}

function readJson(filePath, fallback) {
    if (!fs.existsSync(filePath)) return fallback;
    try { return JSON.parse(fs.readFileSync(filePath, 'utf8')); }
    catch { return fallback; }
}

function writeJson(filePath, data) {
    ensureDir(filePath);
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
}

const NOISE_LABELS = new Set(['CATEGORY_PROMOTIONS', 'CATEGORY_SOCIAL', 'SPAM', 'TRASH']);

/**
 * Zero-token pre-filter before calling the LLM:
 *  - Obvious promos/newsletters/spam (not from VIP and no important keywords) -> skip LLM entirely.
 *  - Explicit VIP senders -> mark critical directly with 0 LLM tokens.
 *  - Everything else -> send to LLM for nuanced classification.
 */
function preFilterEmails(emails, rules = {}) {
    const vip = (rules.vipSenders || []).map(s => String(s).toLowerCase()).filter(Boolean);
    const impKw = (rules.importantKeywords || []).map(s => String(s).toLowerCase()).filter(Boolean);
    const ignKw = (rules.ignoreKeywords || []).map(s => String(s).toLowerCase()).filter(Boolean);

    const preClassified = [];
    const needsLlm = [];

    for (const email of emails) {
        const haystack = `${email.from} ${email.subject} ${email.snippet}`.toLowerCase();
        const labels = Array.isArray(email.labelIds) ? email.labelIds : [];

        if (vip.some(v => haystack.includes(v))) {
            preClassified.push({
                ...email,
                isImportant: true,
                priority: 'critical',
                category: 'vip',
                summary: email.snippet ? email.snippet.slice(0, 160) : email.subject,
                actionNeeded: 'Email dari pengirim VIP.',
                classifiedBy: 'prefilter-vip',
            });
            continue;
        }

        const hasImportantKw = impKw.some(k => haystack.includes(k));
        const hasNoiseLabel = labels.some(l => NOISE_LABELS.has(l));
        const hasIgnoreKw = ignKw.some(k => haystack.includes(k));

        if (!hasImportantKw && (hasNoiseLabel || hasIgnoreKw)) {
            preClassified.push({
                ...email,
                isImportant: false,
                priority: 'noise',
                category: hasNoiseLabel ? 'promo' : 'newsletter',
                summary: email.subject,
                actionNeeded: '',
                classifiedBy: 'prefilter-noise',
            });
            continue;
        }

        needsLlm.push(email);
    }

    return { preClassified, needsLlm };
}

function heuristicClassify(email, rules = {}) {
    const haystack = `${email.from} ${email.subject} ${email.snippet}`.toLowerCase();
    const labels = Array.isArray(email.labelIds) ? email.labelIds : [];
    const vip = (rules.vipSenders || []).map(s => String(s).toLowerCase()).filter(Boolean);
    const impKw = (rules.importantKeywords || ['urgent', 'invoice', 'otp', 'security', 'deadline', 'interview', 'payment', 'alert'])
        .map(s => String(s).toLowerCase()).filter(Boolean);
    const ignKw = (rules.ignoreKeywords || ['unsubscribe', 'newsletter', 'promo', 'diskon', 'sale', 'marketing'])
        .map(s => String(s).toLowerCase()).filter(Boolean);

    if (vip.some(v => haystack.includes(v))) {
        return { isImportant: true, priority: 'critical', category: 'vip', summary: email.subject, actionNeeded: 'Cek email dari pengirim VIP.' };
    }
    if (impKw.some(k => haystack.includes(k))) {
        return { isImportant: true, priority: 'important', category: 'important', summary: email.subject, actionNeeded: 'Periksa isi email.' };
    }
    if (ignKw.some(k => haystack.includes(k))) {
        return { isImportant: false, priority: 'noise', category: 'promo', summary: email.subject, actionNeeded: '' };
    }
    const isAutomatedSender = /no-?reply|donotreply|mailer-daemon|notification@|newsletter@/i.test(email.from || '');
    if (!isAutomatedSender && (labels.includes('IMPORTANT') || labels.includes('CATEGORY_PERSONAL'))) {
        return {
            isImportant: true,
            priority: 'important',
            category: 'personal',
            summary: email.snippet ? email.snippet.slice(0, 160) : email.subject,
            actionNeeded: 'Cek email personal ini.',
        };
    }
    return { isImportant: false, priority: 'normal', category: 'general', summary: email.subject, actionNeeded: '' };
}

async function classifyEmailsWithLLM(emails, rules = {}, llmGenerate = null) {
    const compact = emails.map(e => ({
        id: e.id,
        from: e.from,
        subject: e.subject,
        labels: e.labelIds || [],
        date: e.date,
        snippet: (e.snippet || '').slice(0, 350),
    }));

    const prompt = [
        'Kamu adalah asisten filter email pribadi. Analisis daftar email berikut dan tentukan mana yang PENTING dan mana yang TIDAK PENTING (noise/promo/newsletter/notifikasi otomatis tidak penting).',
        'Aturan penilaian:',
        '- Email langsung dari manusia asli (alamat pribadi/kantor, bukan no-reply/promo/newsletter, terutama yang memiliki label CATEGORY_PERSONAL atau IMPORTANT) umumnya PENTING (isImportant: true).',
        '- Email keamanan, OTP, tagihan/invoice, pekerjaan, deadline, undangan/jadwal, atau dokumen dibagikan adalah PENTING (isImportant: true).',
        '- Email promosi, diskon, iklan, newsletter massal, atau notifikasi media sosial/spam adalah TIDAK PENTING (isImportant: false, priority: "noise").',
        rules.vipSenders?.length ? `Pengirim VIP (selalu penting): ${rules.vipSenders.join(', ')}` : '',
        rules.importantKeywords?.length ? `Kata kunci penting: ${rules.importantKeywords.join(', ')}` : '',
        rules.ignoreKeywords?.length ? `Kata kunci abaikan: ${rules.ignoreKeywords.join(', ')}` : '',
        '',
        'Kembalikan HANYA JSON valid dengan format:',
        '{"results":[{"id":"...","isImportant":true,"priority":"critical|important|normal|noise","category":"work|finance|security|personal|newsletter|promo|other","summary":"ringkasan singkat 1 kalimat bahasa Indonesia","actionNeeded":"tindakan singkat atau string kosong"}]}',
        '',
        'Daftar email:',
        JSON.stringify(compact, null, 2),
    ].filter(Boolean).join('\n');

    let rawText = '';
    try {
        if (typeof llmGenerate === 'function') {
            rawText = await llmGenerate(prompt);
        } else {
            const { model, modelname } = buildModelFromConfig();
            rawText = await model.generateResponse([
                { role: 'system', content: 'Respond ONLY with valid JSON. No markdown fences or extra text.' },
                { role: 'user', content: prompt },
            ], modelname);
        }

        let clean = String(rawText || '').replace(/```json\n?|```/g, '').trim();
        const first = clean.indexOf('{');
        const last = clean.lastIndexOf('}');
        if (first !== -1 && last > first) clean = clean.slice(first, last + 1);
        const parsed = JSON.parse(clean);
        if (Array.isArray(parsed.results)) {
            const byId = new Map(parsed.results.map(r => [String(r.id), r]));
            return emails.map(e => {
                const hit = byId.get(String(e.id));
                if (!hit) return { ...e, ...heuristicClassify(e, rules) };
                return {
                    ...e,
                    isImportant: Boolean(hit.isImportant) || ['critical', 'important'].includes(String(hit.priority).toLowerCase()),
                    priority: String(hit.priority || (hit.isImportant ? 'important' : 'normal')).toLowerCase(),
                    category: String(hit.category || 'other'),
                    summary: String(hit.summary || e.subject),
                    actionNeeded: String(hit.actionNeeded || ''),
                };
            });
        }
    } catch (err) {
        dbg.warn('EMAIL', `LLM classification failed (${err.message}) — using heuristic fallback`);
    }

    return emails.map(e => ({ ...e, ...heuristicClassify(e, rules) }));
}

function getEmailTriageConfig() {
    const cfg = loadConfig();
    const t = cfg.autonomous?.emailTriage || {};
    return {
        enabled: Boolean(t.enabled),
        realtime: t.realtime !== false, // default true: near-instant polling (0 LLM tokens when idle)
        pollIntervalSec: Math.min(Math.max(Number(t.pollIntervalSec) || 20, 10), 600),
        cron: t.cron || '*/10 * * * *',
        accountId: t.accountId || 'default',
        query: t.query || 'is:unread newer_than:3d',
        maxEmails: Number(t.maxEmails) || 15,
        vipSenders: Array.isArray(t.vipSenders) ? t.vipSenders : [],
        importantKeywords: Array.isArray(t.importantKeywords)
            ? t.importantKeywords
            : ['urgent', 'invoice', 'otp', 'deadline', 'interview', 'security', 'tagihan', 'penting'],
        ignoreKeywords: Array.isArray(t.ignoreKeywords)
            ? t.ignoreKeywords
            : ['unsubscribe', 'promo', 'newsletter', 'diskon', 'sale'],
    };
}

async function runEmailTriage({
    gmailClient = defaultGmailClient,
    notifier = defaultNotify,
    llmGenerate = null,
    seenFile = SEEN_FILE,
    logFile = TRIAGE_LOG_FILE,
    configOverride = null,
    forceAll = false,
} = {}) {
    const triageCfg = { ...getEmailTriageConfig(), ...(configOverride || {}) };
    const seenList = readJson(seenFile, []);
    const seenSet = new Set(seenList);

    // Ultra-lightweight ID check first: if no new unread email IDs exist,
    // return immediately with 0 message metadata fetches and 0 LLM tokens!
    let unseen = [];
    let totalChecked = 0;

    if (typeof gmailClient.listMessageIds === 'function' && !forceAll) {
        const ids = await gmailClient.listMessageIds({
            accountId: triageCfg.accountId,
            query: triageCfg.query,
            maxResults: triageCfg.maxEmails,
        });
        totalChecked = ids.length;
        const unseenIds = ids.filter(id => !seenSet.has(id));
        if (!unseenIds.length) {
            return {
                ok: true,
                checked: totalChecked,
                newEmails: 0,
                llmEvaluated: 0,
                preFiltered: 0,
                importantCount: 0,
                ignoredCount: 0,
                items: [],
            };
        }
        unseen = await Promise.all(
            unseenIds.map(id => gmailClient.getMessage({ accountId: triageCfg.accountId, messageId: id, format: 'metadata' }))
        );
    } else {
        const messages = await gmailClient.listMessages({
            accountId: triageCfg.accountId,
            query: triageCfg.query,
            maxResults: triageCfg.maxEmails,
        });
        totalChecked = messages.length;
        unseen = forceAll ? messages : messages.filter(m => !seenSet.has(m.id));
        if (!unseen.length) {
            return {
                ok: true,
                checked: totalChecked,
                newEmails: 0,
                llmEvaluated: 0,
                preFiltered: 0,
                importantCount: 0,
                ignoredCount: 0,
                items: [],
            };
        }
    }

    const { preClassified, needsLlm } = preFilterEmails(unseen, triageCfg);
    dbg.log('EMAIL', `Found ${unseen.length} new email(s) → ${preClassified.length} pre-filtered (0 tok), ${needsLlm.length} sent to LLM`);
    for (const e of unseen) {
        dbg.log('EMAIL', `  ├─ "${e.subject}" from ${e.from}`, (e.labelIds || []).join(','));
    }

    const llmClassified = needsLlm.length > 0
        ? await classifyEmailsWithLLM(needsLlm, triageCfg, llmGenerate)
        : [];
    const classified = [...preClassified, ...llmClassified];
    const important = classified.filter(c => c.isImportant);
    const ignored = classified.filter(c => !c.isImportant);

    for (const c of classified) {
        if (c.isImportant) {
            dbg.ok('EMAIL', `  ✓ ${c.priority.toUpperCase()} (${c.category}): "${c.subject}" — ${c.summary}`);
        } else {
            dbg.log('EMAIL', `  · IGNORED (${c.priority}/${c.category}): "${c.subject}"`);
        }
    }

    const notified = [];
    for (const item of important) {
        const badge = item.priority === 'critical' ? '🚨 PENTING (CRITICAL)' : '📩 EMAIL PENTING';
        const bodyLines = [
            `Dari: ${item.from}`,
            `Subjek: ${item.subject}`,
            `Kategori: ${item.category}`,
            `Ringkasan: ${item.summary}`,
            item.actionNeeded ? `Tindakan: ${item.actionNeeded}` : '',
        ].filter(Boolean).join('\n');

        const ntf = await notifier({
            title: `${badge}: ${item.subject.slice(0, 80)}`,
            message: bodyLines,
            level: item.priority === 'critical' ? 'warning' : 'info',
        });
        notified.push({ emailId: item.id, notificationId: ntf.id, delivered: ntf.delivered });

        try {
            memory.remember({
                key: `email_${item.id}`,
                content: `[${item.priority.toUpperCase()}] Email dari ${item.from} — "${item.subject}": ${item.summary}`,
                tags: ['email', item.category, item.priority],
                source: 'email-triage',
            });
        } catch { /* non-fatal */ }
    }

    // Mark all processed emails as seen so we never notify twice
    const nextSeen = [...unseen.map(m => m.id), ...seenList.filter(id => !unseen.some(m => m.id === id))].slice(0, MAX_SEEN);
    writeJson(seenFile, nextSeen);

    // Append to triage history log
    const history = readJson(logFile, []);
    const now = new Date().toISOString();
    const newEntries = classified.map(c => ({
        ts: now,
        id: c.id,
        from: c.from,
        subject: c.subject,
        isImportant: c.isImportant,
        priority: c.priority,
        category: c.category,
        summary: c.summary,
        actionNeeded: c.actionNeeded,
    }));
    writeJson(logFile, [...newEntries, ...history].slice(0, MAX_LOG));

    return {
        ok: true,
        checked: totalChecked,
        newEmails: unseen.length,
        llmEvaluated: needsLlm.length,
        preFiltered: preClassified.length,
        importantCount: important.length,
        ignoredCount: ignored.length,
        notified,
        items: newEntries,
    };
}

function getTriageHistory(limit = 50) {
    return readJson(TRIAGE_LOG_FILE, []).slice(0, limit);
}

module.exports = {
    runEmailTriage,
    classifyEmailsWithLLM,
    preFilterEmails,
    getEmailTriageConfig,
    getTriageHistory,
    heuristicClassify,
};
