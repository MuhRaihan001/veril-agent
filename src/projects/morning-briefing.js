'use strict';

/**
 * Per-Project Morning Briefing Engine for Veril Agent.
 * Produces a concise, evidence-backed daily report for every registered project
 * (or the current workspace if no projects are registered yet):
 *   1. Apa yang Berubah (Git commits in last N hours, dirty files, timeline events, completed tasks)
 *   2. Apa yang Tertunda (Open TODO/FIXME, active/blocked autonomous tasks, upcoming scheduled tasks, known issues)
 *   3. Langkah Berikutnya (Actionable, prioritized next steps grounded in real project evidence)
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { loadConfig } = require('../agents/utils/config');
const { projectIntelligence } = require('./index');
const { taskQueue } = require('../autonomous/task-queue');
const scheduledStore = require('../autonomous/scheduled-store');
const { notify } = require('../autonomous/notifier');
const { calendarClient } = require('../autonomous/calendar-client');
const dbg = require('../autonomous/logger');

function getMorningBriefingConfig() {
    const cfg = loadConfig();
    const mb = cfg.autonomous?.morningBriefing || {};
    return {
        enabled: Boolean(mb.enabled),
        cron: mb.cron || '0 8 * * *',
        sinceHours: Number(mb.sinceHours) || 24,
        notify: mb.notify !== false,
    };
}

function readGitDelta(projectPath, sinceHours = 24) {
    const result = {
        isGitRepo: false,
        branch: null,
        recentCommits: [],
        uncommittedFiles: [],
    };
    if (!projectPath || !fs.existsSync(path.join(projectPath, '.git'))) {
        return result;
    }
    result.isGitRepo = true;
    const opts = { cwd: projectPath, encoding: 'utf8', timeout: 4000, windowsHide: true };

    try {
        result.branch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], opts).trim() || null;
    } catch { /* ignore */ }

    try {
        const logOut = execFileSync(
            'git',
            ['log', `--since=${sinceHours} hours ago`, '--pretty=format:%h %s (%ar)', '-n', '10'],
            opts
        ).trim();
        if (logOut) {
            result.recentCommits = logOut.split(/\r?\n/).filter(Boolean);
        }
    } catch { /* ignore */ }

    try {
        const stOut = execFileSync('git', ['status', '--porcelain'], opts).trimEnd();
        if (stOut) {
            result.uncommittedFiles = stOut
                .split(/\r?\n/)
                .filter(Boolean)
                .map(line => ({
                    status: line.slice(0, 2).trim() || 'M',
                    file: line.slice(3).trim(),
                }));
        }
    } catch { /* ignore */ }

    return result;
}

function generateMorningBriefingForProject(project, { sinceHours = 24, allTasks = [], allScheduled = [] } = {}) {
    const sinceIso = new Date(Date.now() - sinceHours * 3600 * 1000).toISOString();
    const projPath = path.resolve(project.path);
    const git = readGitDelta(projPath, sinceHours);

    const timelineEvents = project.id && project.id !== '__cwd__'
        ? projectIntelligence.timeline.list({ projectId: project.id, since: sinceIso, limit: 15 })
        : [];
    const memories = project.id && project.id !== '__cwd__'
        ? projectIntelligence.memory.list(project.id, { limit: 30 })
        : [];
    const todos = project.id && project.id !== '__cwd__'
        ? projectIntelligence.todos.list(project.id, { limit: 40 })
        : [];

    const matchesProject = (t) => {
        if (t.projectId && project.id && t.projectId === project.id) return true;
        if (t.cwd && path.resolve(t.cwd).toLowerCase() === projPath.toLowerCase()) return true;
        if (String(t.goal || '').toLowerCase().includes(projPath.toLowerCase())) return true;
        return false;
    };

    const projTasks = allTasks.filter(matchesProject);
    const completedRecentTasks = projTasks.filter(t =>
        (t.state === 'COMPLETED' || t.status === 'completed') &&
        t.finishedAt && new Date(t.finishedAt).toISOString() >= sinceIso
    );
    const pendingTasks = projTasks.filter(t =>
        !['COMPLETED', 'CANCELLED'].includes(t.state || '')
    );
    const upcomingScheduled = allScheduled.filter(matchesProject);

    const openTodos = todos.filter(t => ['OPEN', 'IN_PROGRESS', 'BLOCKED'].includes(t.status));
    const knownIssues = memories.filter(m => m.category === 'KNOWN_ISSUE' && m.status === 'active');

    // 1. Apa yang Berubah
    const changed = {
        gitBranch: git.branch,
        recentCommits: git.recentCommits,
        uncommittedCount: git.uncommittedFiles.length,
        uncommittedFiles: git.uncommittedFiles.slice(0, 10),
        timelineEvents: timelineEvents.slice(0, 8).map(e => ({
            type: e.type,
            description: e.description,
            timestamp: e.timestamp,
        })),
        completedTasks: completedRecentTasks.slice(0, 5).map(t => ({
            id: t.id,
            goal: String(t.goal || '').replace(/^Working directory:[^\n]*\n?/i, '').trim().slice(0, 120),
            finishedAt: t.finishedAt,
        })),
    };

    // 2. Apa yang Tertunda
    const pending = {
        activeTasks: pendingTasks.slice(0, 6).map(t => ({
            id: t.id,
            state: t.state || t.status,
            goal: String(t.goal || '').replace(/^Working directory:[^\n]*\n?/i, '').trim().slice(0, 120),
        })),
        scheduledTasks: upcomingScheduled.slice(0, 6).map(s => ({
            id: s.id,
            runAt: s.runAt,
            goal: String(s.goal || '').replace(/^Working directory:[^\n]*\n?/i, '').trim().slice(0, 120),
        })),
        openTodos: openTodos.slice(0, 8).map(t => ({
            tag: t.tag,
            file: t.file || null,
            line: t.line || null,
            description: t.description,
        })),
        knownIssues: knownIssues.slice(0, 5).map(k => ({
            topic: k.topic || null,
            content: k.content,
        })),
    };

    // 3. Langkah Berikutnya
    const nextSteps = [];
    const blockedOrFailed = pendingTasks.filter(t => ['WAITING_APPROVAL', 'INTERRUPTED', 'FAILED'].includes(t.state));
    if (blockedOrFailed.length) {
        nextSteps.push(`Selesaikan ${blockedOrFailed.length} autonomous task tertunda/gagal (${blockedOrFailed[0].goal.slice(0, 80)}).`);
    }
    if (git.uncommittedFiles.length > 0) {
        nextSteps.push(`Review & commit ${git.uncommittedFiles.length} file yang belum di-commit di branch \`${git.branch || 'HEAD'}\`.`);
    }
    if (knownIssues.length > 0) {
        nextSteps.push(`Tangani known issue: ${knownIssues[0].content.slice(0, 100)}`);
    }
    if (openTodos.length > 0) {
        const urgent = openTodos.find(t => t.tag === 'FIXME' || t.tag === 'BUG') || openTodos[0];
        nextSteps.push(`Kerjakan ${urgent.tag}${urgent.file ? ` (${urgent.file}:${urgent.line})` : ''}: ${urgent.description.slice(0, 90)}`);
    }
    if (upcomingScheduled.length > 0) {
        const nextSched = upcomingScheduled[0];
        nextSteps.push(`Pantau task terjadwal pukul ${new Date(nextSched.runAt).toLocaleTimeString('id-ID', { hour12: false })}: ${nextSched.goal.slice(0, 80)}`);
    }
    if (!nextSteps.length) {
        nextSteps.push('Jalankan test suite atau tentukan milestone fitur berikutnya.');
    }

    return {
        project: {
            id: project.id,
            name: project.name,
            path: projPath,
            branch: git.branch,
            stack: [project.runtime, ...(project.languages || []), ...(project.frameworks || [])].filter(Boolean),
        },
        changed,
        pending,
        nextSteps,
    };
}

function formatSingleBriefingMarkdown(b) {
    const p = b.project;
    const header = `### 📁 ${p.name}${p.branch ? ` (\`${p.branch}\`)` : ''}`;
    const lines = [header, `Path: \`${p.path}\``];

    // 1. Apa yang Berubah
    lines.push('\n**🔄 Apa yang Berubah**');
    const changedLines = [];
    for (const c of b.changed.recentCommits.slice(0, 5)) {
        changedLines.push(`- Commit: \`${c}\``);
    }
    if (b.changed.uncommittedCount > 0) {
        const preview = b.changed.uncommittedFiles.slice(0, 5).map(f => `\`${f.status} ${f.file}\``).join(', ');
        const more = b.changed.uncommittedCount > 5 ? ` (+${b.changed.uncommittedCount - 5} lainnya)` : '';
        changedLines.push(`- Perubahan belum di-commit (${b.changed.uncommittedCount}): ${preview}${more}`);
    }
    for (const t of b.changed.completedTasks) {
        changedLines.push(`- Task selesai: ${t.goal}`);
    }
    for (const ev of b.changed.timelineEvents.slice(0, 3)) {
        changedLines.push(`- [${ev.type}] ${ev.description}`);
    }
    lines.push(changedLines.length ? changedLines.join('\n') : '- Tidak ada perubahan tercatat dalam periode ini.');

    // 2. Apa yang Tertunda
    lines.push('\n**⏳ Apa yang Tertunda**');
    const pendingLines = [];
    for (const t of b.pending.activeTasks) {
        pendingLines.push(`- [${t.state}] ${t.goal}`);
    }
    for (const s of b.pending.scheduledTasks) {
        pendingLines.push(`- [Terjadwal ${new Date(s.runAt).toLocaleString('id-ID')}] ${s.goal}`);
    }
    for (const td of b.pending.openTodos.slice(0, 5)) {
        pendingLines.push(`- ${td.tag}${td.file ? ` \`${td.file}:${td.line}\`` : ''}: ${td.description}`);
    }
    for (const ki of b.pending.knownIssues.slice(0, 3)) {
        pendingLines.push(`- Known Issue: ${ki.content}`);
    }
    lines.push(pendingLines.length ? pendingLines.join('\n') : '- Tidak ada pekerjaan tertunda.');

    // 3. Langkah Berikutnya
    lines.push('\n**➡️ Langkah Berikutnya**');
    b.nextSteps.forEach((step, idx) => {
        lines.push(`${idx + 1}. ${step}`);
    });

    return lines.join('\n');
}

function generateAllMorningBriefings({ sinceHours = 24, projectId = null, query = '' } = {}) {
    let projects = projectIntelligence.registry.list();

    if (projectId) {
        const p = projectIntelligence.registry.get(projectId);
        projects = p ? [p] : [];
    } else if (query) {
        const q = String(query).toLowerCase();
        projects = projects.filter(p =>
            (p.name || '').toLowerCase().includes(q) || (p.path || '').toLowerCase().includes(q)
        );
    }

    // Fallback: if no projects are registered yet, generate briefing for the active workspace (CWD)
    if (!projects.length && !projectId && !query) {
        const cwd = process.cwd();
        projects = [{
            id: '__cwd__',
            name: path.basename(cwd),
            path: cwd,
            runtime: null,
            languages: [],
            frameworks: [],
        }];
    }

    const allTasks = taskQueue.list(100);
    const allScheduled = scheduledStore.listScheduledTasks({ includeDone: false });

    const briefings = projects.map(p =>
        generateMorningBriefingForProject(p, { sinceHours, allTasks, allScheduled })
    );

    const dateLabel = new Date().toLocaleDateString('id-ID', {
        weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
    });

    const markdown = [
        `## ☀️ Briefing Pagi — ${dateLabel}`,
        `Ringkasan ${briefings.length} proyek (jendela ${sinceHours} jam terakhir).`,
        '',
        ...briefings.map(formatSingleBriefingMarkdown),
    ].join('\n\n');

    return {
        generatedAt: new Date().toISOString(),
        dateLabel,
        sinceHours,
        count: briefings.length,
        briefings,
        markdown,
    };
}

async function runMorningBriefing({ sinceHours = null, notifyChannels = true, projectId = null, query = '' } = {}) {
    const cfg = getMorningBriefingConfig();
    const hours = Number(sinceHours || cfg.sinceHours || 24);
    const result = generateAllMorningBriefings({ sinceHours: hours, projectId, query });

    // Optional enrichment: include today's Google Calendar schedule if connected
    let calendarToday = null;
    if (calendarClient.isConnected('default')) {
        try {
            calendarToday = await calendarClient.getTodaySchedule({ accountId: 'default' });
            const calLines = calendarToday.events.length
                ? calendarToday.events.map(ev => {
                    const timeStr = ev.allDay
                        ? 'Seharian'
                        : new Date(ev.start).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', hour12: false });
                    return `- **${timeStr}** — ${ev.summary}${ev.location ? ` (${ev.location})` : ''}`;
                })
                : ['- Tidak ada jadwal di Google Calendar hari ini.'];
            result.calendarToday = calendarToday;
            result.markdown = [
                `### 📅 Jadwal Hari Ini (Google Calendar)`,
                ...calLines,
                '',
                result.markdown,
            ].join('\n');
        } catch (err) {
            dbg.warn('BRIEFING', `Skipped Google Calendar enrichment: ${err.message}`);
        }
    }

    if (notifyChannels && result.count > 0) {
        await notify({
            title: `☀️ Briefing Pagi (${result.count} Proyek)`,
            level: 'info',
            message: result.markdown.slice(0, 1900),
            force: true,
        });
        dbg.ok('BRIEFING', `Sent morning briefing for ${result.count} project(s)`);
    }

    return result;
}

module.exports = {
    getMorningBriefingConfig,
    generateMorningBriefingForProject,
    generateAllMorningBriefings,
    formatSingleBriefingMarkdown,
    runMorningBriefing,
};
