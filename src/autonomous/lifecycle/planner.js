'use strict';

/**
 * Task Planning & Decomposition Engine for Veril Autonomous.
 * - Avoids unnecessary decomposition for simple, direct tasks.
 * - Decomposes complex multi-step goals into dependency-ordered subtasks.
 * - Validates DAG dependencies (no cycles, no dangling IDs).
 * - Supports safe replanning when a subtask fails.
 */

const COMPLEX_SIGNALS = [
    /\b(and then|after that|followed by|finally|consolidate|generate a report|create a report|audit|refactor|migrate|analyze.+and)\b/i,
    /\b(dan kemudian|lalu|setelah itu|buat laporan|identifikasi.+dan|analisis.+dan)\b/i,
    /(?:^|\n)\s*(?:1\.|2\.|-|\*)\s+/,
];

const CONSEQUENTIAL_TOOLS = new Set([
    'run_shell', 'write_file', 'email_send', 'email_reply', 'send_notification',
    'desktop_close_app', 'desktop_send_keys', 'query_database',
]);

function classifyRetrySafety(requiredTools = [], description = '') {
    const tools = Array.isArray(requiredTools) ? requiredTools : [];
    const text = String(description || '').toLowerCase();
    if (tools.some(t => ['email_send', 'email_reply', 'send_notification', 'desktop_close_app'].includes(t))) {
        return 'CONSEQUENTIAL_EXTERNAL';
    }
    if (/\b(send email|reply email|post|publish|delete|drop table|deploy|push|notify)\b/i.test(text)) {
        return 'CONSEQUENTIAL_EXTERNAL';
    }
    if (tools.some(t => CONSEQUENTIAL_TOOLS.has(t)) || /\b(write|create|generate|edit|update|save|modify)\b/i.test(text)) {
        return 'IDEMPOTENT_WRITE';
    }
    return 'SAFE_READ';
}

function inferRequiredTools(text) {
    const t = String(text || '').toLowerCase();
    const tools = new Set();
    if (/\b(project|structure|folder|directory|file|codebase|todo|source)\b/.test(t)) {
        tools.add('list_directory');
        tools.add('read_file');
    }
    if (/\b(git|commit|diff|branch|changes)\b/.test(t)) tools.add('run_shell');
    if (/\b(report|write|save|create file|markdown|output)\b/.test(t)) tools.add('write_file');
    if (/\b(email|gmail|inbox)\b/.test(t)) tools.add('email_list_recent');
    if (/\b(search web|internet|online|latest|news)\b/.test(t)) tools.add('web_search');
    if (/\b(database|sql|mysql|table)\b/.test(t)) tools.add('query_database');
    if (/\b(notify|discord|telegram|alert)\b/.test(t)) tools.add('send_notification');
    return [...tools];
}

function estimateComplexity(goal, subtasks = []) {
    const len = String(goal || '').length;
    if (subtasks.length >= 4 || len > 240) return 'high';
    if (subtasks.length >= 2 || len > 90) return 'medium';
    return 'low';
}

function shouldDecompose(goal, options = {}) {
    if (options.decompose === true) return true;
    if (options.decompose === false) return false;
    const text = String(goal || '').trim();
    if (text.length < 45) return false;
    if (COMPLEX_SIGNALS.some(re => re.test(text))) return true;
    // Multiple clauses separated by commas + conjunction
    const clauses = text.split(/,|;|\band\b|\bdan\b/i).map(s => s.trim()).filter(Boolean);
    return clauses.length >= 3;
}

/**
 * Validate subtask dependency DAG (returns { valid, errors }).
 */
function validatePlan(subtasks) {
    if (!Array.isArray(subtasks) || subtasks.length === 0) {
        return { valid: false, errors: ['Plan must contain at least one subtask.'] };
    }
    const ids = new Set();
    const errors = [];
    for (const s of subtasks) {
        if (!s.id || !s.title) errors.push(`Subtask missing id or title: ${JSON.stringify(s)}`);
        if (ids.has(s.id)) errors.push(`Duplicate subtask id: ${s.id}`);
        ids.add(s.id);
    }
    for (const s of subtasks) {
        for (const dep of (s.dependsOn || [])) {
            if (!ids.has(dep)) errors.push(`Subtask "${s.id}" depends on unknown subtask "${dep}".`);
            if (dep === s.id) errors.push(`Subtask "${s.id}" cannot depend on itself.`);
        }
    }

    // Cycle detection (DFS 3-color)
    const state = new Map(); // 0=unvisited, 1=visiting, 2=visited
    const byId = new Map(subtasks.map(s => [s.id, s]));
    function hasCycle(id) {
        if (state.get(id) === 1) return true;
        if (state.get(id) === 2) return false;
        state.set(id, 1);
        const node = byId.get(id);
        for (const dep of (node?.dependsOn || [])) {
            if (hasCycle(dep)) return true;
        }
        state.set(id, 2);
        return false;
    }
    for (const s of subtasks) {
        if (hasCycle(s.id)) {
            errors.push(`Dependency cycle detected involving subtask "${s.id}".`);
            break;
        }
    }

    return { valid: errors.length === 0, errors };
}

/**
 * Deterministic structured decomposition for complex goals (no LLM required;
 * fast, reliable fallback and predictable in offline/test environments).
 */
function buildHeuristicSubtasks(goal, expectedOutputs = []) {
    const text = String(goal || '').trim();
    const rawClauses = text
        .split(/(?:\r?\n+|\s*;\s*|\s+and then\s+|\s+then\s+|\s+lalu\s+|\s+kemudian\s+|\s*,\s*(?:and\s+|dan\s+)?)/i)
        .map(s => s.replace(/^\s*(?:\d+[.)]|[-*•])\s*/, '').trim())
        .filter(s => s.length >= 6);

    const steps = rawClauses.length >= 2 ? rawClauses.slice(0, 7) : [
        `Inspect context and gather required inputs for: ${text.slice(0, 100)}`,
        `Execute core actions for: ${text.slice(0, 100)}`,
        'Consolidate findings and prepare final output',
    ];

    return steps.map((desc, idx) => {
        const id = `sub_${idx + 1}`;
        const requiredTools = inferRequiredTools(desc);
        const isLast = idx === steps.length - 1;
        return {
            id,
            title: desc.length > 72 ? desc.slice(0, 69) + '...' : desc,
            description: desc,
            dependsOn: idx === 0 ? [] : [`sub_${idx}`],
            priority: idx === 0 ? 'HIGH' : 'NORMAL',
            complexity: desc.length > 80 ? 'medium' : 'low',
            requiredTools,
            retrySafety: classifyRetrySafety(requiredTools, desc),
            expectedOutputs: isLast ? [...expectedOutputs] : [],
            status: 'PENDING',
            attempts: 0,
            result: null,
            error: null,
        };
    });
}

/**
 * Create an execution plan for a task.
 * Supports an optional async `customPlanner(task)` override for LLM-assisted or test planning.
 */
async function planTask(task, { customPlanner = null, decompose = undefined } = {}) {
    const expectedOutputs = Array.isArray(task.expectedOutputs) ? task.expectedOutputs : [];
    const needsDecomp = shouldDecompose(task.goal, { decompose });

    if (!needsDecomp && !customPlanner) {
        const requiredTools = inferRequiredTools(task.goal);
        const single = [{
            id: 'sub_1',
            title: task.goal.length > 72 ? task.goal.slice(0, 69) + '...' : task.goal,
            description: task.goal,
            dependsOn: [],
            priority: task.priority || 'NORMAL',
            complexity: 'low',
            requiredTools,
            retrySafety: classifyRetrySafety(requiredTools, task.goal),
            expectedOutputs: [...expectedOutputs],
            status: 'PENDING',
            attempts: 0,
            result: null,
            error: null,
        }];
        return {
            decomposed: false,
            complexity: 'low',
            subtasks: single,
            createdAt: new Date().toISOString(),
            strategy: 'direct',
        };
    }

    let subtasks = null;
    let strategy = 'heuristic';

    if (typeof customPlanner === 'function') {
        const custom = await customPlanner(task);
        if (Array.isArray(custom) && custom.length > 0) {
            subtasks = custom.map((s, idx) => {
                const requiredTools = Array.isArray(s.requiredTools) ? s.requiredTools : inferRequiredTools(s.description || s.title);
                return {
                    id: s.id || `sub_${idx + 1}`,
                    title: s.title || s.description || `Step ${idx + 1}`,
                    description: s.description || s.title || `Step ${idx + 1}`,
                    dependsOn: Array.isArray(s.dependsOn) ? s.dependsOn : [],
                    priority: s.priority || 'NORMAL',
                    complexity: s.complexity || 'medium',
                    requiredTools,
                    retrySafety: s.retrySafety || classifyRetrySafety(requiredTools, s.description || s.title),
                    expectedOutputs: Array.isArray(s.expectedOutputs) ? s.expectedOutputs : [],
                    status: s.status || 'PENDING',
                    attempts: Number.isInteger(s.attempts) ? s.attempts : 0,
                    result: s.result ?? null,
                    error: s.error ?? null,
                };
            });
            strategy = 'custom';
        }
    }

    if (!subtasks) {
        subtasks = buildHeuristicSubtasks(task.goal, expectedOutputs);
    }

    const validation = validatePlan(subtasks);
    if (!validation.valid) {
        const err = new Error(`Invalid task plan: ${validation.errors.join('; ')}`);
        err.code = 'INVALID_PLAN';
        throw err;
    }

    return {
        decomposed: subtasks.length > 1,
        complexity: estimateComplexity(task.goal, subtasks),
        subtasks,
        createdAt: new Date().toISOString(),
        strategy,
    };
}

/**
 * Dependency-aware subtask scheduler: returns the next PENDING subtask whose
 * `dependsOn` subtasks are all COMPLETED. Never schedules a subtask with incomplete deps.
 */
function getNextRunnableSubtask(task) {
    const subtasks = Array.isArray(task.subtasks) ? task.subtasks : [];
    const completedIds = new Set(subtasks.filter(s => s.status === 'COMPLETED').map(s => s.id));
    return subtasks.find(s =>
        s.status === 'PENDING' &&
        (s.dependsOn || []).every(depId => completedIds.has(depId))
    ) || null;
}

/**
 * Replan after a subtask failure: preserves all COMPLETED subtasks and generates
 * a recovery/alternative subtask for the failed step.
 */
function replanAfterSubtaskFailure(task, failedSubtask, errorMsg) {
    const subtasks = Array.isArray(task.subtasks) ? task.subtasks : [];
    const completed = subtasks.filter(s => s.status === 'COMPLETED');
    const remaining = subtasks.filter(s => s.status === 'PENDING' && s.id !== failedSubtask.id);

    const recoveryId = `${failedSubtask.id}_r${(task.retryCount || 0) + 1}`;
    const recoveryStep = {
        id: recoveryId,
        title: `Recover: ${failedSubtask.title}`,
        description: `Alternative approach for "${failedSubtask.description}" after previous error: ${String(errorMsg || '').slice(0, 200)}`,
        dependsOn: (failedSubtask.dependsOn || []).filter(id => completed.some(c => c.id === id)),
        priority: 'HIGH',
        complexity: failedSubtask.complexity || 'medium',
        requiredTools: failedSubtask.requiredTools || [],
        retrySafety: failedSubtask.retrySafety || 'SAFE_READ',
        expectedOutputs: failedSubtask.expectedOutputs || [],
        status: 'PENDING',
        attempts: 0,
        result: null,
        error: null,
    };

    // Rewire any pending subtasks that depended on the failed subtask to depend on recoveryId
    for (const r of remaining) {
        r.dependsOn = (r.dependsOn || []).map(dep => (dep === failedSubtask.id ? recoveryId : dep));
    }

    task.subtasks = [...completed, recoveryStep, ...remaining];
    task.plan = {
        ...(task.plan || {}),
        replannedAt: new Date().toISOString(),
        replanReason: String(errorMsg || '').slice(0, 300),
    };
    return recoveryStep;
}

module.exports = {
    shouldDecompose,
    validatePlan,
    planTask,
    getNextRunnableSubtask,
    replanAfterSubtaskFailure,
    classifyRetrySafety,
    inferRequiredTools,
};
