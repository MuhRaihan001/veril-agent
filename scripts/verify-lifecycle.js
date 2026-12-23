'use strict';

/**
 * Comprehensive Automated Verification Suite for Veril Autonomous Task Lifecycle.
 * Covers: State Machine, Persistence & Checkpointing, Planning & Prioritization,
 * Failure Recovery & Backoff, Execution Verification, Safety/Approvals, and REST APIs.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const {
    STATES,
    InvalidTransitionError,
    ConcurrencyError,
    transitionTask,
} = require('../src/autonomous/lifecycle/state-machine');
const {
    TaskStore,
    normalizeTaskRecord,
    createCheckpoint,
    validateCheckpoint,
} = require('../src/autonomous/lifecycle/store');
const {
    planTask,
    validatePlan,
    getNextRunnableSubtask,
    shouldDecompose,
} = require('../src/autonomous/lifecycle/planner');
const {
    scoreTask,
    selectNextTask,
} = require('../src/autonomous/lifecycle/prioritizer');
const {
    FAILURE_CATEGORIES,
    classifyFailure,
    computeBackoffMs,
    decideRecovery,
} = require('../src/autonomous/lifecycle/recovery');
const {
    VERDICTS,
    verifyTaskExecution,
} = require('../src/autonomous/lifecycle/verifier');
const { TaskQueue, taskQueue } = require('../src/autonomous/task-queue');
const { app } = require('../server');

function tmpFile(name) {
    return path.join(os.tmpdir(), `veril-lifecycle-${process.pid}-${Date.now()}-${name}`);
}

function waitFor(predicate, timeoutMs = 4000, intervalMs = 20) {
    return new Promise((resolve, reject) => {
        const start = Date.now();
        const tick = () => {
            if (predicate()) return resolve();
            if (Date.now() - start > timeoutMs) return reject(new Error('waitFor timed out'));
            setTimeout(tick, intervalMs);
        };
        tick();
    });
}

function httpReq(port, method, reqPath, body = null) {
    return new Promise((resolve, reject) => {
        const data = body ? JSON.stringify(body) : null;
        const req = http.request({
            hostname: '127.0.0.1',
            port,
            path: reqPath,
            method,
            headers: data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {},
        }, (res) => {
            let raw = '';
            res.on('data', c => { raw += c; });
            res.on('end', () => {
                try { resolve({ status: res.statusCode, json: JSON.parse(raw) }); }
                catch { resolve({ status: res.statusCode, body: raw }); }
            });
        });
        req.on('error', reject);
        if (data) req.write(data);
        req.end();
    });
}

async function run() {
    const tempFiles = [];
    const track = (p) => { tempFiles.push(p); return p; };

    try {
        // ── 1. LIFECYCLE STATE MACHINE ─────────────────────────────────────
        console.log('[1/7] Testing Lifecycle State Machine...');
        const t = normalizeTaskRecord({ id: 'tsk_sm_1', goal: 'Test SM', state: STATES.PENDING });
        transitionTask(t, STATES.PLANNING, { reason: 'start plan' });
        transitionTask(t, STATES.READY, { reason: 'plan ready' });
        transitionTask(t, STATES.RUNNING, { reason: 'exec' });
        transitionTask(t, STATES.VERIFYING, { reason: 'verify' });
        transitionTask(t, STATES.COMPLETED, { reason: 'verified' });
        assert.strictEqual(t.state, STATES.COMPLETED);
        assert.strictEqual(t.status, 'completed');
        assert(t.history.length >= 6, 'History must record every transition');

        // Invalid transition rejected
        const t2 = normalizeTaskRecord({ id: 'tsk_sm_2', goal: 'Bad jump', state: STATES.PENDING });
        assert.throws(() => transitionTask(t2, STATES.COMPLETED), InvalidTransitionError);

        // Terminal state protection
        assert.throws(() => transitionTask(t, STATES.RUNNING), InvalidTransitionError);
        const tFailed = normalizeTaskRecord({ id: 'tsk_sm_3', goal: 'Failed task', state: STATES.FAILED });
        assert.throws(() => transitionTask(tFailed, STATES.PENDING), InvalidTransitionError);
        // Explicit requeue allowed from FAILED
        transitionTask(tFailed, STATES.PENDING, { allowTerminalRequeue: true, reason: 'manual retry' });
        assert.strictEqual(tFailed.state, STATES.PENDING);

        // Optimistic concurrency check
        const vBefore = t2.version;
        transitionTask(t2, STATES.PLANNING, { expectedVersion: vBefore });
        assert.throws(() => transitionTask(t2, STATES.READY, { expectedVersion: vBefore }), ConcurrencyError);

        // ── 2. PERSISTENCE, CHECKPOINTING & RESTART RECOVERY ───────────────
        console.log('[2/7] Testing Persistence, Checkpoints & Restart Restoration...');
        const storeFile = track(tmpFile('tasks.json'));
        // Write legacy v1 task + active running task + waiting_approval task
        fs.writeFileSync(storeFile, JSON.stringify([
            { id: 'legacy_1', goal: 'Old completed', status: 'completed', response: 'ok' },
            {
                id: 'active_1',
                goal: 'In-flight task',
                state: STATES.RUNNING,
                subtasks: [
                    { id: 'sub_1', title: 'Step 1', status: 'COMPLETED', dependsOn: [] },
                    { id: 'sub_2', title: 'Step 2', status: 'RUNNING', dependsOn: ['sub_1'] },
                ],
            },
            {
                id: 'apr_wait_1',
                goal: 'Waiting approval task',
                state: STATES.WAITING_APPROVAL,
                approvalStatus: 'pending',
                pendingApprovals: [{ id: 'apr_99', toolName: 'write_file' }],
            },
        ], null, 2));

        const store = new TaskStore(storeFile);
        const loaded = store.load();
        assert.strictEqual(loaded.find(x => x.id === 'legacy_1').state, STATES.COMPLETED);

        const activeTask = loaded.find(x => x.id === 'active_1');
        const chk = createCheckpoint(activeTask, { stage: 'subtask_done:sub_1', currentSubtaskId: 'sub_1' });
        assert.strictEqual(validateCheckpoint(chk).valid, true);
        // Tamper detection
        const tampered = { ...chk, stage: 'tampered' };
        assert.strictEqual(validateCheckpoint(tampered).valid, false);

        const interrupted = store.restoreOnStartup(loaded);
        assert.strictEqual(interrupted.length, 1);
        assert.strictEqual(interrupted[0].id, 'active_1');
        assert.strictEqual(interrupted[0].state, STATES.INTERRUPTED);
        // WAITING_APPROVAL must be preserved across restart!
        assert.strictEqual(loaded.find(x => x.id === 'apr_wait_1').state, STATES.WAITING_APPROVAL);

        // Resume interrupted task & confirm completed sub_1 is NOT re-executed
        const executedSubtasks = [];
        const qResume = new TaskQueue({
            storePath: storeFile,
            autoDrain: false,
            notifier: async () => ({}),
            executor: async (_task, sub) => {
                executedSubtasks.push(sub.id);
                return { response: `Finished ${sub.id}`, steps: 1, toolRuns: [{ name: 'read_file', ok: true }] };
            },
        });
        qResume.resume('active_1');
        await qResume._drain();
        assert.deepStrictEqual(executedSubtasks, ['sub_2'], 'Completed sub_1 must NOT be re-executed on resume');
        assert.strictEqual(qResume.get('active_1').state, STATES.COMPLETED);

        // ── 3. PLANNING & PRIORITIZATION ───────────────────────────────────
        console.log('[3/7] Testing Task Decomposition, Dependencies & Prioritization...');
        assert.strictEqual(shouldDecompose('Check disk space'), false);
        assert.strictEqual(shouldDecompose('Analyze the current project, identify unfinished work, and generate a report'), true);

        const complexPlan = await planTask({
            goal: 'Analyze the current project, identify unfinished work, and generate a report',
            priority: 'HIGH',
        });
        assert(complexPlan.decomposed && complexPlan.subtasks.length >= 2, 'Complex goal should decompose');
        assert.strictEqual(validatePlan(complexPlan.subtasks).valid, true);

        // Cycle detection
        const cyclic = validatePlan([
            { id: 'a', title: 'A', dependsOn: ['b'] },
            { id: 'b', title: 'B', dependsOn: ['a'] },
        ]);
        assert.strictEqual(cyclic.valid, false);

        // Dependency scheduling order
        const depTask = { subtasks: complexPlan.subtasks };
        const firstSub = getNextRunnableSubtask(depTask);
        assert.strictEqual(firstSub.id, 'sub_1');
        firstSub.status = 'COMPLETED';
        const secondSub = getNextRunnableSubtask(depTask);
        assert.strictEqual(secondSub.id, 'sub_2');

        // Priority ordering + anti-starvation aging without mutating user priority
        const now = Date.now();
        const lowOld = normalizeTaskRecord({
            id: 'p_low_old', goal: 'Old low', priority: 'LOW', userPriorityExplicit: true,
            state: STATES.READY, createdAt: new Date(now - 180 * 60000).toISOString(),
        });
        const normalFresh = normalizeTaskRecord({
            id: 'p_norm', goal: 'Fresh normal', priority: 'NORMAL',
            state: STATES.READY, createdAt: new Date(now).toISOString(),
        });
        const urgentFresh = normalizeTaskRecord({
            id: 'p_urg', goal: 'Urgent', priority: 'URGENT',
            state: STATES.READY, createdAt: new Date(now).toISOString(),
        });
        assert.strictEqual(selectNextTask([lowOld, normalFresh, urgentFresh], now).id, 'p_urg');
        assert(scoreTask(lowOld, now) > scoreTask(normalFresh, now), 'Aged LOW task should overcome starvation');
        assert.strictEqual(lowOld.priority, 'LOW', 'Explicit user priority must never be silently mutated');

        // ── 4. RECOVERY, BACKOFF & UNSAFE RETRY PREVENTION ─────────────────
        console.log('[4/7] Testing Failure Classification, Backoff, Retry Exhaustion & Unsafe Retry Guard...');
        assert.strictEqual(classifyFailure(new Error('fetch failed: ECONNRESET')).category, FAILURE_CATEGORIES.NETWORK);
        assert.strictEqual(classifyFailure(new Error('Permission denied (401)')).category, FAILURE_CATEGORIES.PERMISSION);
        assert.strictEqual(classifyFailure(new Error('429 rate limit exceeded')).category, FAILURE_CATEGORIES.PROVIDER_API);

        const b0 = computeBackoffMs(0, { baseDelayMs: 100, maxDelayMs: 1000 });
        const b1 = computeBackoffMs(1, { baseDelayMs: 100, maxDelayMs: 1000 });
        const b2 = computeBackoffMs(2, { baseDelayMs: 100, maxDelayMs: 1000 });
        assert(b0 === 100 && b1 === 200 && b2 === 400, 'Exponential backoff calculation mismatch');

        // Unsafe retry prevention for consequential external operations
        const unsafeDecision = decideRecovery(
            normalizeTaskRecord({ id: 'u1', goal: 'Send email', retryPolicy: { maxRetries: 3 } }),
            new Error('network timeout'),
            { currentSubtask: { id: 'sub_1', title: 'Send email', retrySafety: 'CONSEQUENTIAL_EXTERNAL' } }
        );
        assert.strictEqual(unsafeDecision.action, 'wait_approval', 'Must never auto-retry consequential external ops');

        // Live transient failure -> retry -> succeed
        const retryStore = track(tmpFile('retry.json'));
        let transientCalls = 0;
        const qRetry = new TaskQueue({
            storePath: retryStore,
            notifier: async () => ({}),
            executor: async () => {
                transientCalls++;
                if (transientCalls === 1) throw new Error('network socket hang up');
                return { response: 'Recovered successfully on attempt 2', steps: 1, toolRuns: [] };
            },
        });
        const rTask = qRetry.enqueue({ goal: 'Check status', maxRetries: 2, baseDelayMs: 25 });
        await waitFor(() => qRetry.get(rTask.id).state === STATES.COMPLETED);
        assert.strictEqual(qRetry.get(rTask.id).retryCount, 1);

        // Permanent failure -> fails immediately without retry
        let permCalls = 0;
        const permStore = track(tmpFile('perm.json'));
        const notifs = [];
        const qPerm = new TaskQueue({
            storePath: permStore,
            notifier: async (n) => { notifs.push(n); return {}; },
            executor: async () => {
                permCalls++;
                throw new Error('401 Unauthorized: invalid API key');
            },
        });
        const pTask = qPerm.enqueue({ goal: 'Auth fail test', maxRetries: 3, baseDelayMs: 20 });
        await waitFor(() => qPerm.get(pTask.id).state === STATES.FAILED);
        assert.strictEqual(permCalls, 1, 'Permanent permission failure must not retry');
        assert(notifs.some(n => n.level === 'error'), 'Failure notification should be dispatched');

        // ── 5. EXECUTION VERIFICATION ──────────────────────────────────────
        console.log('[5/7] Testing Execution Verification (PASS / PARTIAL / FAIL / NEEDS_REVIEW)...');
        const outFile = track(tmpFile('report.json'));
        fs.writeFileSync(outFile, JSON.stringify({ ok: true }), 'utf8');

        const passVer = verifyTaskExecution(
            { subtasks: [{ id: 's1', status: 'COMPLETED' }], expectedOutputs: [outFile], pendingApprovals: [] },
            { response: 'Generated report.json successfully', toolRuns: [{ name: 'write_file', ok: true }] }
        );
        assert.strictEqual(passVer.verdict, VERDICTS.PASS);

        const missingVer = verifyTaskExecution(
            { subtasks: [{ id: 's1', status: 'COMPLETED' }], expectedOutputs: [outFile + '.missing'], pendingApprovals: [] },
            { response: 'Claimed done' }
        );
        assert.strictEqual(missingVer.verdict, VERDICTS.FAIL);
        assert.strictEqual(missingVer.missingOutputs.length, 1);

        const partialVer = verifyTaskExecution(
            { subtasks: [{ id: 's1', status: 'COMPLETED' }, { id: 's2', status: 'PENDING' }], pendingApprovals: [] },
            { response: 'Halfway done' }
        );
        assert.strictEqual(partialVer.verdict, VERDICTS.PARTIAL);

        const reviewVer = verifyTaskExecution(
            { subtasks: [], pendingApprovals: [{ id: 'apr_1' }], approvalStatus: 'pending' },
            { response: 'Waiting approval' }
        );
        assert.strictEqual(reviewVer.verdict, VERDICTS.NEEDS_REVIEW);

        // ── 6. SAFETY: APPROVAL RESOLUTION, CANCEL, EMERGENCY STOP ─────────
        console.log('[6/7] Testing Safety: Approval Resolution, Cancellation & Emergency Stop...');
        const safeStore = track(tmpFile('safe.json'));
        let aprStep = 0;
        const qSafe = new TaskQueue({
            storePath: safeStore,
            notifier: async () => ({}),
            executor: async () => {
                aprStep++;
                if (aprStep === 1) {
                    return { response: 'Needs approval', steps: 1, pendingApprovals: [{ id: 'apr_test_1', toolName: 'write_file' }] };
                }
                return { response: 'Completed after approval', steps: 1, pendingApprovals: [] };
            },
        });
        const aTask = qSafe.enqueue({ goal: 'Write file safely' });
        await waitFor(() => qSafe.get(aTask.id).state === STATES.WAITING_APPROVAL);

        qSafe.onApprovalResolved({ id: 'apr_test_1', status: 'approved_executed', toolName: 'write_file' }, { ok: true });
        await waitFor(() => qSafe.get(aTask.id).state === STATES.COMPLETED);

        // Pause, Cancel & Emergency Stop
        const qCtrl = new TaskQueue({ storePath: track(tmpFile('ctrl.json')), autoDrain: false, notifier: async () => ({}) });
        const c1 = qCtrl.enqueue({ goal: 'Task 1' });
        const c2 = qCtrl.enqueue({ goal: 'Task 2' });
        qCtrl.pause(c1.id);
        assert.strictEqual(qCtrl.get(c1.id).paused, true);
        qCtrl.cancel(c1.id, 'No longer needed');
        assert.strictEqual(qCtrl.get(c1.id).state, STATES.CANCELLED);

        const stopRes = qCtrl.emergencyStop('Test emergency stop');
        assert.strictEqual(stopRes.stopped, true);
        assert.strictEqual(qCtrl.get(c2.id).state, STATES.CANCELLED);

        // ── 7. REST API INTEGRATION ────────────────────────────────────────
        console.log('[7/7] Testing Extended Autonomous REST API Endpoints...');
        const server = await new Promise(resolve => {
            const s = app.listen(0, '127.0.0.1', () => resolve(s));
        });
        const port = server.address().port;
        const prevAutoDrain = taskQueue.autoDrain;
        taskQueue.autoDrain = false;
        let createdApiTaskId = null;

        try {
            const enq = await httpReq(port, 'POST', '/api/autonomous/run', {
                goal: 'API lifecycle test task',
                priority: 'HIGH',
                notifyOnComplete: false,
            });
            assert.strictEqual(enq.status, 202);
            createdApiTaskId = enq.json.task.id;
            assert.strictEqual(enq.json.task.state, STATES.PENDING);
            assert.strictEqual(enq.json.task.priority, 'HIGH');

            const hist = await httpReq(port, 'GET', `/api/autonomous/tasks/${createdApiTaskId}/history`);
            assert.strictEqual(hist.status, 200);
            assert(Array.isArray(hist.json.history) && hist.json.history.length >= 1);

            const chks = await httpReq(port, 'GET', `/api/autonomous/tasks/${createdApiTaskId}/checkpoints`);
            assert.strictEqual(chks.status, 200);
            assert(Array.isArray(chks.json.checkpoints));

            const paused = await httpReq(port, 'POST', `/api/autonomous/tasks/${createdApiTaskId}/pause`, {});
            assert.strictEqual(paused.status, 200);
            assert.strictEqual(paused.json.task.paused, true);

            const cancelled = await httpReq(port, 'POST', `/api/autonomous/tasks/${createdApiTaskId}/cancel`, { reason: 'API test cleanup' });
            assert.strictEqual(cancelled.status, 200);
            assert.strictEqual(cancelled.json.task.state, STATES.CANCELLED);

            const retried = await httpReq(port, 'POST', `/api/autonomous/tasks/${createdApiTaskId}/retry`, {});
            assert.strictEqual(retried.status, 200);
            assert.strictEqual(retried.json.task.state, STATES.PENDING);

            // Clean up test task from shared queue
            taskQueue.tasks = taskQueue.tasks.filter(x => x.id !== createdApiTaskId);
            taskQueue._save();
        } finally {
            taskQueue.autoDrain = prevAutoDrain;
            await new Promise(resolve => server.close(resolve));
        }

        console.log('\nALL AUTONOMOUS TASK LIFECYCLE TESTS PASSED! (7/7 suites)');
    } finally {
        for (const f of tempFiles) {
            try { if (fs.existsSync(f)) fs.unlinkSync(f); } catch { /* ignore */ }
        }
    }
}

run().catch(err => {
    console.error('LIFECYCLE TEST FAILED:', err);
    process.exit(1);
});
