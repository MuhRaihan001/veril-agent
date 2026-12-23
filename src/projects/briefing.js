'use strict';

/**
 * Project Context Switching & Structured Project Briefing Engine.
 * - Resolves the active project from CWD or natural-language query.
 * - Explicitly reports ambiguity when multiple projects match (never guesses).
 * - Generates evidence-backed 7-section project briefings.
 * - Builds compact relevance-filtered prompt context for Veril's agent loop.
 */

function resolveProjectContext(registry, { cwd = null, query = '' } = {}) {
    // 1. Exact/nested workspace path match takes top priority
    if (cwd && !query) {
        const byPath = registry.identifyByPath(cwd);
        if (byPath) return { resolved: true, ambiguous: false, project: byPath, candidates: [byPath] };
        return { resolved: false, ambiguous: false, project: null, candidates: [] };
    }

    const all = registry.list();
    if (!all.length) return { resolved: false, ambiguous: false, project: null, candidates: [] };

    const q = String(query || '').trim().toLowerCase();

    // 2. "yesterday / last / previous / recent" phrasing
    if (/\b(yesterday|kemarin|last|terakhir|previous|sebelumnya|recent)\b/i.test(q)) {
        const sorted = [...all].sort((a, b) =>
            new Date(b.lastAccessedAt || b.createdAt).getTime() - new Date(a.lastAccessedAt || a.createdAt).getTime()
        );
        // Check if top 2 were accessed within 30 minutes of each other -> ambiguous!
        if (sorted.length >= 2) {
            const t0 = new Date(sorted[0].lastAccessedAt || sorted[0].createdAt).getTime();
            const t1 = new Date(sorted[1].lastAccessedAt || sorted[1].createdAt).getTime();
            if (Math.abs(t0 - t1) <= 30 * 60 * 1000) {
                return { resolved: false, ambiguous: true, project: null, candidates: sorted.slice(0, 3) };
            }
        }
        return { resolved: true, ambiguous: false, project: sorted[0], candidates: [sorted[0]] };
    }

    // 3. Name / path / tech keyword match
    const matches = all.filter(p =>
        (p.name || '').toLowerCase().includes(q) ||
        (p.path || '').toLowerCase().includes(q) ||
        (p.description || '').toLowerCase().includes(q)
    );

    if (matches.length === 1) {
        return { resolved: true, ambiguous: false, project: matches[0], candidates: matches };
    }
    if (matches.length > 1) {
        // Only treat exact name match as unambiguous if there is a SINGLE exact match
        const exactMatches = matches.filter(p => (p.name || '').toLowerCase() === q);
        if (exactMatches.length === 1) {
            return { resolved: true, ambiguous: false, project: exactMatches[0], candidates: exactMatches };
        }
        return { resolved: false, ambiguous: true, project: null, candidates: matches.slice(0, 5) };
    }

    return { resolved: false, ambiguous: false, project: null, candidates: [] };
}

function generateProjectBriefing(project, {
    timelineEvents = [],
    memories = [],
    todos = [],
    tasks = [],
    health = null,
} = {}) {
    const decisions = memories.filter(m => m.category === 'DECISION' && m.status === 'active');
    const knownIssues = memories.filter(m => m.category === 'KNOWN_ISSUE' && m.status === 'active');
    const progress = memories.filter(m => m.category === 'PROGRESS' && m.status === 'active');
    const openTodos = todos.filter(t => t.status === 'OPEN' || t.status === 'IN_PROGRESS' || t.status === 'BLOCKED');
    const activeTasks = tasks.filter(t => !['COMPLETED', 'CANCELLED'].includes(t.state || ''));
    const completedTasks = tasks.filter(t => (t.state || '') === 'COMPLETED');

    const suggestedNextSteps = [];
    const blockedTasks = activeTasks.filter(t => t.state === 'WAITING_APPROVAL' || t.state === 'INTERRUPTED' || t.state === 'FAILED');
    if (blockedTasks.length) {
        suggestedNextSteps.push({
            suggestion: `Resolve ${blockedTasks.length} paused/interrupted/failed autonomous task(s) (${blockedTasks[0].goal.slice(0, 80)}).`,
            basis: 'evidence:autonomous_tasks',
        });
    }
    if (knownIssues.length) {
        suggestedNextSteps.push({
            suggestion: `Address known issue: ${knownIssues[0].content.slice(0, 100)}`,
            basis: 'evidence:project_memory',
        });
    }
    if (openTodos.length) {
        const topTodo = openTodos.find(t => t.tag === 'FIXME') || openTodos[0];
        suggestedNextSteps.push({
            suggestion: `Review open ${topTodo.tag} item${topTodo.file ? ` in ${topTodo.file}:${topTodo.line}` : ''}: ${topTodo.description.slice(0, 90)}`,
            basis: 'evidence:todo_intelligence',
        });
    }
    if (!suggestedNextSteps.length) {
        suggestedNextSteps.push({
            suggestion: 'Run project tests or define the next development milestone.',
            basis: 'inferred',
        });
    }

    return {
        generatedAt: new Date().toISOString(),
        projectId: project.id,
        overview: {
            name: project.name,
            path: project.path,
            description: project.description || null,
            runtime: project.runtime || project.profile?.runtime || null,
            languages: project.languages?.length ? project.languages : (project.profile?.languages || []),
            frameworks: project.frameworks?.length ? project.frameworks : (project.profile?.frameworks || []),
            packageManager: project.packageManager || project.profile?.packageManager || null,
            gitBranch: project.git?.branch || null,
            gitRemote: project.git?.remote || null,
            lastAnalyzedAt: project.lastAnalyzedAt,
        },
        recentActivity: timelineEvents.slice(0, 8).map(e => ({
            type: e.type,
            timestamp: e.timestamp,
            description: e.description,
            verified: Boolean(e.verified),
            source: e.source,
        })),
        currentProgress: {
            recordedProgress: progress.slice(0, 6).map(p => ({ content: p.content, confidence: p.confidence, updatedAt: p.updatedAt })),
            completedAutonomousTasks: completedTasks.slice(0, 5).map(t => ({ id: t.id, goal: t.goal, finishedAt: t.finishedAt })),
        },
        unfinishedWork: {
            openTodos: openTodos.slice(0, 10).map(t => ({ id: t.id, tag: t.tag, description: t.description, file: t.file, line: t.line, status: t.status })),
            activeTasks: activeTasks.slice(0, 5).map(t => ({ id: t.id, goal: t.goal, state: t.state, priority: t.priority })),
        },
        knownIssues: knownIssues.slice(0, 8).map(k => ({ id: k.id, topic: k.topic, content: k.content, confidence: k.confidence })),
        importantDecisions: decisions.slice(0, 8).map(d => ({
            id: d.id,
            topic: d.topic,
            content: d.content,
            reasoning: d.reasoning,
            date: d.createdAt,
            confidence: d.confidence,
        })),
        healthSummary: health ? health.summary : null,
        suggestedNextSteps,
    };
}

/**
 * Compact, relevance-bounded prompt injection for Veril's ReAct agent loop.
 */
function formatBriefingForPrompt(briefing, maxChars = 1800) {
    if (!briefing) return '';
    const ov = briefing.overview;
    const lines = [
        `## Project Intelligence Context (${ov.name} · ${briefing.projectId})`,
        `- Stack: ${[ov.runtime, ...(ov.languages || []), ...(ov.frameworks || [])].filter(Boolean).join(', ') || 'Unknown'}${ov.gitBranch ? ` | Branch: ${ov.gitBranch}` : ''}`,
    ];
    if (ov.description) lines.push(`- Description: ${ov.description}`);
    if (briefing.importantDecisions.length) {
        lines.push('- Key Decisions: ' + briefing.importantDecisions.slice(0, 3).map(d => `${d.topic ? `[${d.topic}] ` : ''}${d.content}`).join(' ; '));
    }
    if (briefing.knownIssues.length) {
        lines.push('- Known Issues: ' + briefing.knownIssues.slice(0, 3).map(k => k.content).join(' ; '));
    }
    if (briefing.unfinishedWork.openTodos.length) {
        lines.push(`- Open TODOs (${briefing.unfinishedWork.openTodos.length}): ` + briefing.unfinishedWork.openTodos.slice(0, 3).map(t => `${t.tag} ${t.file || ''}: ${t.description}`).join(' ; '));
    }
    if (briefing.recentActivity.length) {
        lines.push('- Recent Activity: ' + briefing.recentActivity.slice(0, 3).map(e => `${e.type}: ${e.description}`).join(' ; '));
    }
    const text = lines.join('\n');
    return text.length > maxChars ? text.slice(0, maxChars - 1) + '…' : text;
}

module.exports = {
    resolveProjectContext,
    generateProjectBriefing,
    formatBriefingForPrompt,
};
