'use strict';

/**
 * Off-Session Awareness Module for HAN Autonomous.
 * Gives HAN continuous awareness of actions performed outside the current chat
 * session (autonomous tasks, email triage, pending approvals, notifications,
 * and tool audit events) with a strict token budget (0 tokens when idle).
 */
const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '../../data');
const TASKS_FILE = path.join(DATA_DIR, 'tasks.json');
const EMAIL_LOG_FILE = path.join(DATA_DIR, 'email-triage-log.json');
const APPROVALS_FILE = path.join(DATA_DIR, 'approvals.json');
const NOTIF_FILE = path.join(DATA_DIR, 'notifications.json');
const AUDIT_FILE = path.join(__dirname, '../../.agent-audit.log');

function readJsonArray(filePath) {
    if (!fs.existsSync(filePath)) return [];
    try {
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

function readAuditTail(limit = 20) {
    if (!fs.existsSync(AUDIT_FILE)) return [];
    try {
        const lines = fs.readFileSync(AUDIT_FILE, 'utf8').trim().split('\n').filter(Boolean);
        return lines
            .slice(-limit)
            .reverse()
            .map(l => { try { return JSON.parse(l); } catch { return null; } })
            .filter(Boolean);
    } catch {
        return [];
    }
}

function withinHours(iso, hours) {
    if (!hours || !iso) return true;
    const t = Date.parse(iso);
    if (!Number.isFinite(t)) return true;
    return (Date.now() - t) <= hours * 3600 * 1000;
}

/**
 * Return structured off-session activity snapshot across all autonomous subsystems.
 */
function getActivitySnapshot({ sinceHours = 24, limit = 10, category = 'all', paths = {} } = {}) {
    const tasksFile = paths.tasksFile || TASKS_FILE;
    const emailLogFile = paths.emailLogFile || EMAIL_LOG_FILE;
    const approvalsFile = paths.approvalsFile || APPROVALS_FILE;
    const notifFile = paths.notifFile || NOTIF_FILE;
    const auditFile = paths.auditFile || AUDIT_FILE;

    const want = (c) => category === 'all' || category === c;

    const tasks = want('tasks')
        ? readJsonArray(tasksFile)
            .filter(t => withinHours(t.finishedAt || t.createdAt, sinceHours))
            .slice(0, limit)
            .map(t => ({
                id: t.id,
                source: t.source,
                status: t.status,
                goal: String(t.goal || '').slice(0, 140),
                summary: String(t.response || t.error || '').slice(0, 180),
                at: t.finishedAt || t.createdAt,
            }))
        : [];

    const emails = want('emails')
        ? readJsonArray(emailLogFile)
            .filter(e => withinHours(e.ts, sinceHours))
            .slice(0, limit)
            .map(e => ({
                id: e.id,
                from: e.from,
                subject: e.subject,
                isImportant: Boolean(e.isImportant),
                priority: e.priority,
                category: e.category,
                summary: e.summary,
                at: e.ts,
            }))
        : [];

    const approvals = want('approvals')
        ? readJsonArray(approvalsFile)
            .filter(a => a.status === 'pending' || withinHours(a.resolvedAt || a.createdAt, sinceHours))
            .slice(0, limit)
            .map(a => ({
                id: a.id,
                toolName: a.toolName,
                source: a.source,
                status: a.status,
                args: a.args,
                at: a.resolvedAt || a.createdAt,
            }))
        : [];

    const notifications = want('notifications')
        ? readJsonArray(notifFile)
            .filter(n => withinHours(n.ts, sinceHours))
            .slice(0, limit)
            .map(n => ({
                id: n.id,
                title: n.title,
                level: n.level,
                delivered: n.delivered || [],
                message: String(n.message || '').slice(0, 160),
                at: n.ts,
            }))
        : [];

    const audit = want('audit')
        ? (auditFile === AUDIT_FILE ? readAuditTail(limit) : (() => {
            if (!fs.existsSync(auditFile)) return [];
            return fs.readFileSync(auditFile, 'utf8').trim().split('\n').filter(Boolean)
                .slice(-limit).reverse().map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
        })()).filter(e => withinHours(e.ts, sinceHours))
        : [];

    return { tasks, emails, approvals, notifications, audit };
}

/**
 * Build a compact, token-budgeted awareness digest for the system prompt.
 * Returns "" (0 tokens) if there has been no recent off-session activity.
 */
function buildAwarenessContext({ sinceHours = 24, maxChars = 1600, paths = {} } = {}) {
    const snap = getActivitySnapshot({ sinceHours, limit: 6, category: 'all', paths });
    const sections = [];

    const pendingApr = snap.approvals.filter(a => a.status === 'pending');
    if (pendingApr.length) {
        sections.push(
            `Pending approvals (${pendingApr.length}):\n` +
            pendingApr.map(a => `- [${a.id}] ${a.toolName} (from ${a.source})`).join('\n')
        );
    }

    if (snap.emails.length) {
        const imp = snap.emails.filter(e => e.isImportant);
        const ignCount = snap.emails.length - imp.length;
        const lines = imp.slice(0, 4).map(e => `- [${e.priority}] "${e.subject}" from ${e.from}: ${e.summary}`);
        if (ignCount > 0) lines.push(`- (+${ignCount} non-important email(s) filtered out)`);
        sections.push(`Recent email triage (last ${sinceHours}h):\n${lines.join('\n')}`);
    }

    if (snap.tasks.length) {
        sections.push(
            `Recent autonomous tasks (last ${sinceHours}h):\n` +
            snap.tasks.slice(0, 4).map(t => `- [${t.status}] (${t.source}) ${t.goal}${t.summary ? ` → ${t.summary.slice(0, 90)}` : ''}`).join('\n')
        );
    }

    if (snap.notifications.length) {
        sections.push(
            `Recent notifications sent:\n` +
            snap.notifications.slice(0, 4).map(n => `- [${(n.delivered || []).join(',')}] ${n.title}`).join('\n')
        );
    }

    if (!sections.length) return '';

    const body = sections.join('\n\n');
    const trimmed = body.length > maxChars ? body.slice(0, maxChars) + '\n…(use get_recent_activity for full details)' : body;
    return `Your recent autonomous activity outside this chat session (you performed these actions yourself — refer to them naturally when relevant, and use get_recent_activity for more details):\n\n${trimmed}`;
}

module.exports = {
    getActivitySnapshot,
    buildAwarenessContext,
};
