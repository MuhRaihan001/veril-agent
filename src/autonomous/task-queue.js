'use strict';

/**
 * Veril Autonomous Task Queue — Powered by the Centralized Task Lifecycle.
 * Evolves the original FIFO queue into a durable, dependency-aware, checkpointed,
 * recoverable, verified, and approval-integrated task execution engine while
 * preserving full backward compatibility.
 */
const crypto = require('crypto');
const { runAgentLoop } = require('../agents/loop');
const { notify: defaultNotify, isNoOpMessage } = require('./notifier');
const { writeAudit, queueApproval } = require('./policy');
const memory = require('./memory');
const { projectIntelligence } = require('../projects');
const dbg = require('./logger');

const {
    STATES,
    ACTIVE_STATES,
    TERMINAL_STATES,
    isTerminalState,
    transitionTask,
} = require('./lifecycle/state-machine');
const {
    TaskStore,
    DEFAULT_TASKS_FILE,
    normalizeTaskRecord,
    createCheckpoint,
    validateCheckpoint,
} = require('./lifecycle/store');
const {
    planTask,
    getNextRunnableSubtask,
    replanAfterSubtaskFailure,
} = require('./lifecycle/planner');
const {
    normalizePriority,
    selectNextTask,
    scoreTask,
} = require('./lifecycle/prioritizer');
const {
    classifyFailure,
    decideRecovery,
} = require('./lifecycle/recovery');
const {
    VERDICTS,
    verifyTaskExecution,
} = require('./lifecycle/verifier');

class TaskQueue {
    constructor(options = {}) {
        this.store = options.store || new TaskStore(options.storePath || DEFAULT_TASKS_FILE);
        this.executor = options.executor || null; // optional override for testing
        this.customPlanner = options.planner || null;
        this.customVerifier = options.verifier || null;
        this.notifier = options.notifier || defaultNotify;
        this.autoDrain = options.autoDrain !== false;

        this.processing = false;
        this.stopped = false;
        this.activeTaskId = null;
        this.retryTimers = new Map(); // taskId -> timeout handle
        this.tasks = this.store.load();
    }

    _save() {
        this.store.save(this.tasks);
    }

    async _notifySafe(payload) {
        try {
            await this.notifier(payload);
        } catch { /* non-fatal */ }
    }

    _scheduleRetryTimer(task, delayMs) {
        this._clearRetryTimer(task.id);
        const wait = Math.max(10, Number(delayMs) || 100);
        const handle = setTimeout(() => {
            this.retryTimers.delete(task.id);
            if (!this.stopped) this._drain();
        }, wait);
        if (typeof handle.unref === 'function') handle.unref();
        this.retryTimers.set(task.id, handle);
    }

    _clearRetryTimer(taskId) {
        const existing = this.retryTimers.get(taskId);
        if (existing) {
            clearTimeout(existing);
            this.retryTimers.delete(taskId);
        }
    }

    _clearAllRetryTimers() {
        for (const h of this.retryTimers.values()) clearTimeout(h);
        this.retryTimers.clear();
    }

    /**
     * Restore persisted tasks on daemon startup.
     * Any task left in an active state transitions to INTERRUPTED with checkpoint validation.
     */
    restoreOnStartup() {
        this.tasks = this.store.load();
        const interrupted = this.store.restoreOnStartup(this.tasks);
        if (interrupted.length > 0) {
            dbg.warn('TASK', `Restored ${interrupted.length} interrupted task(s) from previous session`);
            writeAudit({
                event: 'tasks_interrupted_on_restart',
                count: interrupted.length,
                taskIds: interrupted.map(t => t.id),
            });
            this._notifySafe({
                title: `Interrupted Tasks Restored (${interrupted.length})`,
                level: 'warning',
                message: interrupted.map(t => `• ${t.id}: ${t.goal.slice(0, 120)}`).join('\n'),
                dedupeKey: 'lifecycle:startup-interrupted',
            });
        }
        if (this.autoDrain && !this.stopped) {
            setImmediate(() => this._drain());
        }
        return interrupted;
    }

    /**
     * Gracefully mark active tasks as INTERRUPTED on daemon shutdown.
     */
    interruptActiveOnShutdown(reason = 'Daemon stopped while task was active') {
        this._clearAllRetryTimers();
        let count = 0;
        for (const t of this.tasks) {
            if (ACTIVE_STATES.has(t.state)) {
                createCheckpoint(t, { stage: t.currentStage, note: 'Shutdown checkpoint' });
                transitionTask(t, STATES.INTERRUPTED, { reason, actor: 'daemon-shutdown' });
                count++;
            }
        }
        if (count > 0) this._save();
        return count;
    }

    enqueue({
        goal,
        source = 'manual',
        notifyOnComplete = false,
        maxSteps = undefined,
        metadata = {},
        priority = 'NORMAL',
        deadline = null,
        maxRetries = 3,
        baseDelayMs = 1500,
        expectedOutputs = [],
        decompose = undefined,
        projectId = null,
        workspacePath = null,
    }) {
        if (!goal || !String(goal).trim()) {
            throw new Error('Task goal is required.');
        }

        const resolvedWs = workspacePath || process.cwd();
        const detectedProject = projectId
            ? projectIntelligence.registry.get(projectId)
            : projectIntelligence.registry.identifyByPath(resolvedWs);

        const now = new Date().toISOString();
        const task = normalizeTaskRecord({
            id: `tsk_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
            goal: String(goal).trim(),
            state: STATES.PENDING,
            priority: normalizePriority(priority),
            userPriorityExplicit: priority !== undefined && priority !== null && String(priority).trim() !== '',
            deadline: deadline || null,
            source,
            projectId: detectedProject ? detectedProject.id : (projectId || null),
            workspacePath: detectedProject ? detectedProject.path : resolvedWs,
            notifyOnComplete: Boolean(notifyOnComplete),
            maxSteps,
            metadata: { ...metadata, ...(decompose !== undefined ? { decompose } : {}) },
            expectedOutputs: Array.isArray(expectedOutputs) ? expectedOutputs : [],
            retryPolicy: {
                maxRetries: Number.isInteger(maxRetries) ? maxRetries : 3,
                baseDelayMs: Number.isInteger(baseDelayMs) ? baseDelayMs : 1500,
                maxDelayMs: 30000,
            },
            createdAt: now,
            updatedAt: now,
        });

        this.stopped = false;
        this.tasks.unshift(task);
        this._save();
        writeAudit({ event: 'task_created', taskId: task.id, source, priority: task.priority });

        if (this.autoDrain) {
            this._drain();
        }
        return task;
    }

    list(limit = 50, filters = {}) {
        let items = [...this.tasks];
        if (filters.state) {
            const target = String(filters.state).toUpperCase();
            items = items.filter(t => t.state === target || t.status.toUpperCase() === target);
        }
        if (filters.priority) {
            const p = normalizePriority(filters.priority);
            items = items.filter(t => t.priority === p);
        }
        return items.slice(0, limit);
    }

    get(id) {
        return this.tasks.find(t => t.id === id) || null;
    }

    getHistory(id) {
        const task = this.get(id);
        return task ? (task.history || []) : null;
    }

    getCheckpoints(id) {
        const task = this.get(id);
        return task ? (task.checkpoints || []) : null;
    }

    stats() {
        const byState = {};
        for (const s of Object.values(STATES)) byState[s] = 0;

        // Legacy counts preserved for backward compatibility
        const legacy = { queued: 0, running: 0, waiting_approval: 0, completed: 0, failed: 0, cancelled: 0, interrupted: 0 };

        for (const t of this.tasks) {
            if (byState[t.state] !== undefined) byState[t.state]++;
            if (legacy[t.status] !== undefined) legacy[t.status]++;
        }

        return {
            total: this.tasks.length,
            processing: this.processing,
            stopped: this.stopped,
            activeTaskId: this.activeTaskId,
            ...legacy,
            byState,
        };
    }

    cancel(id, reason = 'Cancelled by user') {
        const task = this.get(id);
        if (!task) throw new Error(`Task not found: ${id}`);
        if (isTerminalState(task.state)) {
            throw new Error(`Cannot cancel task in terminal state ${task.state}`);
        }
        this._clearRetryTimer(id);
        task.paused = false;
        transitionTask(task, STATES.CANCELLED, { reason, actor: 'user' });
        this._save();
        writeAudit({ event: 'task_cancelled', taskId: id, reason });
        return task;
    }

    pause(id, reason = 'Paused by user') {
        const task = this.get(id);
        if (!task) throw new Error(`Task not found: ${id}`);
        if (isTerminalState(task.state)) {
            throw new Error(`Cannot pause task in terminal state ${task.state}`);
        }
        task.paused = true;
        task.updatedAt = new Date().toISOString();
        task.history.push({
            from: task.state,
            to: task.state,
            at: task.updatedAt,
            actor: 'user',
            stage: task.currentStage,
            reason,
        });
        this._clearRetryTimer(id);
        this._save();
        writeAudit({ event: 'task_paused', taskId: id, reason });
        return task;
    }

    resume(id, reason = 'Resumed by user') {
        const task = this.get(id);
        if (!task) throw new Error(`Task not found: ${id}`);
        if (isTerminalState(task.state)) {
            throw new Error(`Cannot resume terminal task ${task.state}; use retry instead.`);
        }
        task.paused = false;
        task.nextRetryAt = null;

        if (task.state === STATES.INTERRUPTED) {
            const chk = task.checkpoint ? validateCheckpoint(task.checkpoint) : { valid: false, reason: 'No checkpoint' };
            transitionTask(task, STATES.RECOVERING, {
                reason: chk.valid ? 'Resuming from valid checkpoint' : `Resuming without valid checkpoint (${chk.reason})`,
                actor: 'user',
            });
            // Always reset any in-flight RUNNING subtask back to PENDING (preserving COMPLETED subtasks)
            if (Array.isArray(task.subtasks)) {
                for (const s of task.subtasks) {
                    if (s.status === 'RUNNING' || (!chk.valid && s.status !== 'COMPLETED')) {
                        s.status = 'PENDING';
                    }
                }
            }
            transitionTask(task, STATES.READY, { reason: 'Ready to resume execution', actor: 'user' });
        } else {
            task.updatedAt = new Date().toISOString();
            task.history.push({
                from: task.state,
                to: task.state,
                at: task.updatedAt,
                actor: 'user',
                stage: task.currentStage,
                reason,
            });
        }

        this.stopped = false;
        this._save();
        writeAudit({ event: 'task_resumed', taskId: id, reason });
        if (this.autoDrain) this._drain();
        return task;
    }

    retry(id, { reason = 'Manual retry requested by user', resetRetries = true } = {}) {
        const task = this.get(id);
        if (!task) throw new Error(`Task not found: ${id}`);
        if (![STATES.FAILED, STATES.CANCELLED, STATES.INTERRUPTED].includes(task.state)) {
            throw new Error(`Task in state ${task.state} is not eligible for retry.`);
        }
        this._clearRetryTimer(id);

        // Preserve completed subtasks if checkpoint is valid; reset failed ones to PENDING
        const chk = task.checkpoint ? validateCheckpoint(task.checkpoint) : { valid: false };
        if (Array.isArray(task.subtasks)) {
            for (const s of task.subtasks) {
                if (s.status !== 'COMPLETED' || !chk.valid) {
                    s.status = 'PENDING';
                    s.error = null;
                }
            }
        }

        if (resetRetries) task.retryCount = 0;
        task.paused = false;
        task.nextRetryAt = null;
        task.error = null;
        task.lastError = null;
        task.verification = null;

        transitionTask(task, STATES.PENDING, {
            reason,
            actor: 'user',
            allowTerminalRequeue: true,
        });

        this.stopped = false;
        this._save();
        writeAudit({ event: 'task_retried', taskId: id, reason });
        if (this.autoDrain) this._drain();
        return task;
    }

    emergencyStop(reason = 'Emergency stop triggered by user') {
        this.stopped = true;
        this._clearAllRetryTimers();
        const affected = [];

        for (const t of this.tasks) {
            if (!isTerminalState(t.state)) {
                t.paused = false;
                transitionTask(t, STATES.CANCELLED, { reason, actor: 'emergency-stop' });
                affected.push(t.id);
            }
        }

        this._save();
        writeAudit({ event: 'emergency_stop', reason, affectedCount: affected.length, taskIds: affected });
        this._notifySafe({
            title: 'Emergency Stop Activated',
            level: 'warning',
            message: `${reason}. Cancelled ${affected.length} active/queued task(s).`,
            force: true,
        });
        return { stopped: true, affectedCount: affected.length, taskIds: affected };
    }

    /**
     * Called by server.js / approval handler when a pending approval is approved or rejected.
     * Preserves security boundaries: never bypasses approval; resumes only on explicit approval.
     */
    onApprovalResolved(approvalRecord, execResult = null) {
        if (!approvalRecord?.id) return null;
        const task = this.tasks.find(t =>
            t.state === STATES.WAITING_APPROVAL &&
            Array.isArray(t.pendingApprovals) &&
            t.pendingApprovals.some(a => (typeof a === 'string' ? a === approvalRecord.id : a.id === approvalRecord.id))
        );
        if (!task) return null;

        if (approvalRecord.status === 'rejected') {
            task.approvalStatus = 'rejected';
            task.pendingApprovals = [];
            const msg = `Approval ${approvalRecord.id} rejected by user`;
            task.error = msg;
            transitionTask(task, STATES.FAILED, { reason: msg, actor: 'approval-handler' });
            this._save();
            writeAudit({ event: 'task_approval_rejected', taskId: task.id, approvalId: approvalRecord.id });
            return task;
        }

        // Approved!
        task.pendingApprovals = task.pendingApprovals.filter(a =>
            (typeof a === 'string' ? a !== approvalRecord.id : a.id !== approvalRecord.id)
        );
        task.toolRuns.push({
            name: approvalRecord.toolName,
            ok: Boolean(execResult?.ok),
            approvedId: approvalRecord.id,
            at: new Date().toISOString(),
        });

        if (task.pendingApprovals.length === 0) {
            task.approvalStatus = execResult?.ok ? 'approved_executed' : 'approved_failed';
            createCheckpoint(task, {
                stage: 'approval_resolved',
                note: `Approval ${approvalRecord.id} resolved (${task.approvalStatus})`,
                context: { lastApprovalId: approvalRecord.id, ok: Boolean(execResult?.ok) },
            });
            transitionTask(task, STATES.READY, {
                reason: `Approval ${approvalRecord.id} granted; resuming task`,
                actor: 'approval-handler',
            });
            this._save();
            writeAudit({ event: 'task_approval_resumed', taskId: task.id, approvalId: approvalRecord.id });
            if (this.autoDrain && !this.stopped) this._drain();
        } else {
            this._save();
        }
        return task;
    }

    async _runSubtaskExecutor(task, subtask, priorSummaries) {
        const contextualGoal = task.subtasks.length > 1
            ? [
                `Overall Goal: ${task.goal}`,
                `Current Subtask (${subtask.id}): ${subtask.description}`,
                priorSummaries.length ? `Completed Prior Subtasks:\n${priorSummaries.join('\n')}` : '',
                'Complete this subtask concisely and accurately using available tools.',
            ].filter(Boolean).join('\n\n')
            : task.goal;

        if (typeof this.executor === 'function') {
            return await this.executor(task, subtask, contextualGoal);
        }

        return await runAgentLoop({
            goal: contextualGoal,
            source: task.source,
            autonomous: true,
            autoApprove: true,
            maxSteps: task.maxSteps,
        });
    }

    _formatExecutedCommandLine(tc) {
        const icon = tc.ok === false ? '✗' : '✓';
        const args = tc.args || {};
        let detail = '';
        if (tc.name === 'run_shell' && args.command) {
            detail = String(args.command);
        } else if (args.filePath || args.path || args.dirPath) {
            detail = String(args.filePath || args.path || args.dirPath);
        } else if (args.target) {
            detail = String(args.target);
        } else if (args.query) {
            detail = String(args.query);
        } else if (args.url) {
            detail = String(args.url);
        } else if (Object.keys(args).length > 0) {
            detail = JSON.stringify(args);
        }
        detail = detail.replace(/\s+/g, ' ').trim();
        if (detail.length > 88) detail = detail.slice(0, 85) + '…';
        return detail
            ? `  ${icon} \`${tc.name}\` · \`${detail}\``
            : `  ${icon} \`${tc.name}\``;
    }

    _formatCompletionNotification(task) {
        const cleanGoal = String(task.goal || '')
            .replace(/^Working directory:[^\n]*\n?/i, '')
            .trim();
        const goalPreview = cleanGoal.length > 180 ? cleanGoal.slice(0, 177) + '…' : cleanGoal;

        const runs = Array.isArray(task.toolRuns) ? task.toolRuns : [];
        const shownRuns = runs.slice(0, 12);
        const cmdLines = shownRuns.map(tc => this._formatExecutedCommandLine(tc));
        if (runs.length > shownRuns.length) {
            cmdLines.push(`  … +${runs.length - shownRuns.length} more action(s)`);
        }

        const summary = String(task.response || '').trim();
        const summaryPreview = summary.length > 700 ? summary.slice(0, 697) + '…' : summary;

        const durSec = task.durationMs ? `${(task.durationMs / 1000).toFixed(1)}s` : null;
        const metaParts = [
            durSec ? `⏱ ${durSec}` : null,
            `${task.steps || 1} step(s)`,
            task.verification?.score !== undefined ? `score ${Math.round(task.verification.score * 100)}%` : null,
        ].filter(Boolean).join(' · ');

        const sections = [
            `📋 **Goal**\n${goalPreview}`,
            runs.length
                ? `⚡ **Executed Commands & Tools (${runs.length})**\n${cmdLines.join('\n')}`
                : '⚡ **Executed Commands & Tools**\n  • (no tool calls)',
            summaryPreview ? `📝 **Summary**\n${summaryPreview}` : null,
            metaParts ? `───────────────\n${metaParts}` : null,
        ].filter(Boolean);

        return sections.join('\n\n');
    }

    async _handleFailure(task, err, currentSubtask = null) {
        if (task.state === STATES.CANCELLED || this.stopped) return;

        const decision = decideRecovery(task, err, { currentSubtask });
        const now = new Date().toISOString();
        task.lastError = {
            message: decision.classification.message,
            category: decision.classification.category,
            recoverable: decision.classification.recoverable,
            subtaskId: currentSubtask?.id || null,
            at: now,
        };
        task.error = decision.classification.message;

        if (decision.action === 'fail') {
            if (currentSubtask) {
                currentSubtask.status = 'FAILED';
                currentSubtask.error = decision.classification.message;
            }
            transitionTask(task, STATES.FAILED, {
                reason: decision.reason,
                actor: 'recovery',
                meta: { category: decision.classification.category, retryCount: task.retryCount },
            });
            this._save();
            writeAudit({ event: 'task_failed', taskId: task.id, category: decision.classification.category, reason: decision.reason });
            try { projectIntelligence.recordTaskOutcome(task); } catch { /* non-fatal */ }
            try { memory.memoryEngine.recordTaskExperience(task); } catch { /* non-fatal */ }
            await this._notifySafe({
                title: `Autonomous Task Failed (${task.source})`,
                level: 'error',
                message: `Goal: ${task.goal.slice(0, 200)}\nReason: ${decision.reason}`,
                dedupeKey: `task-fail:${task.id}`,
            });
            return;
        }

        // Transition into RECOVERING
        transitionTask(task, STATES.RECOVERING, {
            reason: decision.reason,
            actor: 'recovery',
            meta: { action: decision.action, category: decision.classification.category, delayMs: decision.delayMs },
        });
        createCheckpoint(task, {
            stage: 'recovering',
            currentSubtaskId: currentSubtask?.id || null,
            retrySafety: currentSubtask?.retrySafety || 'SAFE_READ',
            note: decision.reason,
        });

        if (decision.action === 'wait_approval') {
            const apr = queueApproval({
                toolName: `retry:${currentSubtask?.id || task.id}`,
                args: { taskId: task.id, subtask: currentSubtask?.description || task.goal, error: decision.classification.message },
                source: `task:${task.id}`,
                reason: decision.reason,
                goal: task.goal,
            });
            task.approvalStatus = 'pending';
            task.pendingApprovals.push({ id: apr.id, toolName: apr.toolName, reason: decision.reason });
            transitionTask(task, STATES.WAITING_APPROVAL, {
                reason: decision.reason,
                actor: 'recovery',
                meta: { approvalId: apr.id },
            });
            this._save();
            await this._notifySafe({
                title: `Approval Required to Retry Task (${task.source})`,
                level: 'warning',
                message: `Goal: ${task.goal.slice(0, 180)}\n${decision.reason}`,
                dedupeKey: `task-apr:${apr.id}`,
            });
            return;
        }

        // Controlled retry or replan
        task.retryCount = (task.retryCount || 0) + 1;
        if (decision.action === 'replan' && currentSubtask) {
            currentSubtask.status = 'FAILED';
            currentSubtask.error = decision.classification.message;
            replanAfterSubtaskFailure(task, currentSubtask, decision.classification.message);
        } else if (currentSubtask && currentSubtask.status === 'RUNNING') {
            currentSubtask.status = 'PENDING';
            currentSubtask.error = decision.classification.message;
        }

        task.nextRetryAt = new Date(Date.now() + decision.delayMs).toISOString();
        transitionTask(task, STATES.READY, {
            reason: `Scheduled ${decision.action} #${task.retryCount} at ${task.nextRetryAt}`,
            actor: 'recovery',
        });
        this._save();
        writeAudit({ event: 'task_recovery_scheduled', taskId: task.id, action: decision.action, retryCount: task.retryCount, delayMs: decision.delayMs });
        this._scheduleRetryTimer(task, decision.delayMs);
    }

    async _executeTask(task) {
        this.activeTaskId = task.id;
        let currentSubtask = null;

        try {
            // Stage 1: Planning (if PENDING or plan missing)
            if (task.state === STATES.PENDING) {
                transitionTask(task, STATES.PLANNING, { reason: 'Analyzing goal and creating plan', stage: 'planning' });
                this._save();

                const plan = await planTask(task, {
                    customPlanner: this.customPlanner,
                    decompose: task.metadata?.decompose,
                });

                if (task.state === STATES.CANCELLED || this.stopped) return;

                task.plan = {
                    decomposed: plan.decomposed,
                    strategy: plan.strategy,
                    createdAt: plan.createdAt,
                };
                task.complexity = plan.complexity;
                // Only initialize subtasks if none exist yet (preserve completed subtasks on requeue)
                if (!Array.isArray(task.subtasks) || task.subtasks.length === 0) {
                    task.subtasks = plan.subtasks;
                }
                createCheckpoint(task, { stage: 'planned', note: `${task.subtasks.length} subtask(s) planned` });
                transitionTask(task, STATES.READY, {
                    reason: plan.decomposed ? `Decomposed into ${task.subtasks.length} subtasks` : 'Direct execution ready',
                    stage: 'ready',
                });
                this._save();
            }

            if (task.paused || task.state === STATES.CANCELLED || this.stopped) return;

            // Stage 2: Execution (RUNNING)
            if (task.state === STATES.READY) {
                transitionTask(task, STATES.RUNNING, { reason: 'Starting task execution', stage: 'running' });
                this._save();
            }

            const priorMemories = memory.memoryEngine.retrieveForTask(task, 4)
                .map(m => `- [Memory ${m.category}/${m.confidence}] ${m.content}`);

            const priorSummaries = [
                ...priorMemories,
                ...task.subtasks
                    .filter(s => s.status === 'COMPLETED' && s.result)
                    .map(s => `- ${s.title}: ${String(s.result).slice(0, 240)}`),
            ];

            let lastResponse = task.response || '';

            while (true) {
                if (task.paused || task.state === STATES.CANCELLED || this.stopped) {
                    this._save();
                    return;
                }

                currentSubtask = getNextRunnableSubtask(task);
                if (!currentSubtask) break;

                currentSubtask.status = 'RUNNING';
                currentSubtask.attempts = (currentSubtask.attempts || 0) + 1;
                task.currentStage = `subtask:${currentSubtask.id}`;
                this._save();

                const result = await this._runSubtaskExecutor(task, currentSubtask, priorSummaries);

                if (task.state === STATES.CANCELLED || this.stopped) return;

                task.steps = (task.steps || 0) + (Number(result?.steps) || 1);
                if (Array.isArray(result?.toolRuns)) {
                    task.toolRuns.push(...result.toolRuns);
                } else if (Array.isArray(result?.trace)) {
                    for (const st of result.trace) {
                        for (const tc of (st.toolCalls || [])) {
                            task.toolRuns.push({
                                name: tc.name,
                                args: tc.args || {},
                                ok: tc.ok !== false,
                                error: tc.error || null,
                            });
                        }
                    }
                }
                if (result?.response) {
                    lastResponse = result.response;
                    task.response = result.response;
                }

                // If any tool required approval, pause safely in WAITING_APPROVAL
                const pending = Array.isArray(result?.pendingApprovals) ? result.pendingApprovals : [];
                if (pending.length > 0) {
                    currentSubtask.status = 'PENDING'; // Will resume cleanly once approved
                    task.approvalStatus = 'pending';
                    task.pendingApprovals = pending;
                    createCheckpoint(task, {
                        stage: 'waiting_approval',
                        currentSubtaskId: currentSubtask.id,
                        retrySafety: currentSubtask.retrySafety,
                        note: `${pending.length} pending approval(s)`,
                    });
                    transitionTask(task, STATES.WAITING_APPROVAL, {
                        reason: `${pending.length} action(s) require human approval`,
                        stage: 'waiting_approval',
                    });
                    this._save();
                    await this._notifySafe({
                        title: `Approval Required (${task.source})`,
                        level: 'warning',
                        message: `Task "${task.goal.slice(0, 160)}" is paused awaiting approval (${pending.map(p => p.toolName || p.id).join(', ')}).`,
                        dedupeKey: `task-apr:${task.id}:${pending.length}`,
                    });
                    return;
                }

                // Mark subtask COMPLETED & save durable checkpoint
                currentSubtask.status = 'COMPLETED';
                currentSubtask.result = String(result?.response || 'Done').slice(0, 1000);
                currentSubtask.completedAt = new Date().toISOString();
                priorSummaries.push(`- ${currentSubtask.title}: ${currentSubtask.result.slice(0, 240)}`);

                createCheckpoint(task, {
                    stage: `subtask_done:${currentSubtask.id}`,
                    currentSubtaskId: currentSubtask.id,
                    retrySafety: currentSubtask.retrySafety,
                    note: `Completed ${currentSubtask.title}`,
                    context: { lastResponsePreview: lastResponse.slice(0, 300) },
                });
                this._save();
            }

            if (task.paused || task.state === STATES.CANCELLED || this.stopped) return;

            // Stage 3: Verification (VERIFYING)
            currentSubtask = null;
            transitionTask(task, STATES.VERIFYING, { reason: 'Verifying execution outcome', stage: 'verifying' });
            this._save();

            const verification = typeof this.customVerifier === 'function'
                ? await this.customVerifier(task, { response: lastResponse, toolRuns: task.toolRuns })
                : verifyTaskExecution(task, { response: lastResponse, toolRuns: task.toolRuns });

            task.verification = verification;
            this._save();

            if (verification.verdict === VERDICTS.PASS) {
                transitionTask(task, STATES.COMPLETED, {
                    reason: verification.summary,
                    stage: 'completed',
                    meta: { score: verification.score },
                });
                createCheckpoint(task, { stage: 'completed', note: 'Verified PASS' });
                this._save();
                writeAudit({ event: 'task_completed', taskId: task.id, score: verification.score, steps: task.steps });
                try { projectIntelligence.recordTaskOutcome(task); } catch { /* non-fatal */ }
                try { memory.memoryEngine.recordTaskExperience(task); } catch { /* non-fatal */ }

                if (task.notifyOnComplete && task.response && !isNoOpMessage(task.response)) {
                    await this._notifySafe({
                        title: `✨ Task Completed · ${task.source}`,
                        level: 'success',
                        message: this._formatCompletionNotification(task),
                        dedupeKey: `task:${task.id}`,
                    });
                }
            } else if (verification.verdict === VERDICTS.NEEDS_REVIEW) {
                transitionTask(task, STATES.WAITING_APPROVAL, {
                    reason: `Verification requires review: ${verification.summary}`,
                    stage: 'waiting_approval',
                });
                this._save();
                await this._notifySafe({
                    title: `Task Needs Review (${task.source})`,
                    level: 'warning',
                    message: `Goal: ${task.goal.slice(0, 180)}\nVerification: ${verification.summary}`,
                    dedupeKey: `task-review:${task.id}`,
                });
            } else {
                // FAIL or PARTIAL → treat as recoverable tool/execution failure if budget remains
                const verErr = new Error(`Verification ${verification.verdict}: ${verification.summary}`);
                verErr.code = 'TOOL_EXECUTION';
                await this._handleFailure(task, verErr, null);
            }
        } catch (err) {
            await this._handleFailure(task, err, currentSubtask);
        } finally {
            this.activeTaskId = null;
        }
    }

    async _drain() {
        if (this.processing || this.stopped) return;
        this.processing = true;

        try {
            while (!this.stopped) {
                const next = selectNextTask(this.tasks, Date.now());
                if (!next) break;
                await this._executeTask(next);
            }
        } finally {
            this.processing = false;
        }
    }
}

const taskQueue = new TaskQueue();

module.exports = {
    TaskQueue,
    taskQueue,
    STATES,
    VERDICTS,
    scoreTask,
    classifyFailure,
};
