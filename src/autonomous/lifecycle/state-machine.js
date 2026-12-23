'use strict';

/**
 * Centralized Autonomous Task Lifecycle State Machine for Veril.
 * Enforces explicit state transitions, terminal state protection,
 * optimistic version concurrency checks, and timestamped execution history.
 */

const STATES = Object.freeze({
    PENDING: 'PENDING',
    PLANNING: 'PLANNING',
    READY: 'READY',
    RUNNING: 'RUNNING',
    WAITING_APPROVAL: 'WAITING_APPROVAL',
    VERIFYING: 'VERIFYING',
    RECOVERING: 'RECOVERING',
    COMPLETED: 'COMPLETED',
    FAILED: 'FAILED',
    CANCELLED: 'CANCELLED',
    INTERRUPTED: 'INTERRUPTED',
});

const TERMINAL_STATES = Object.freeze(new Set([
    STATES.COMPLETED,
    STATES.FAILED,
    STATES.CANCELLED,
]));

const ACTIVE_STATES = Object.freeze(new Set([
    STATES.PLANNING,
    STATES.RUNNING,
    STATES.VERIFYING,
    STATES.RECOVERING,
]));

const VALID_TRANSITIONS = Object.freeze({
    [STATES.PENDING]: new Set([
        STATES.PLANNING,
        STATES.READY,
        STATES.CANCELLED,
        STATES.FAILED,
        STATES.INTERRUPTED,
    ]),
    [STATES.PLANNING]: new Set([
        STATES.READY,
        STATES.RECOVERING,
        STATES.FAILED,
        STATES.CANCELLED,
        STATES.INTERRUPTED,
    ]),
    [STATES.READY]: new Set([
        STATES.RUNNING,
        STATES.WAITING_APPROVAL,
        STATES.CANCELLED,
        STATES.FAILED,
        STATES.INTERRUPTED,
    ]),
    [STATES.RUNNING]: new Set([
        STATES.WAITING_APPROVAL,
        STATES.VERIFYING,
        STATES.RECOVERING,
        STATES.READY,
        STATES.FAILED,
        STATES.CANCELLED,
        STATES.INTERRUPTED,
    ]),
    [STATES.WAITING_APPROVAL]: new Set([
        STATES.READY,
        STATES.RUNNING,
        STATES.CANCELLED,
        STATES.FAILED,
        STATES.INTERRUPTED,
    ]),
    [STATES.VERIFYING]: new Set([
        STATES.COMPLETED,
        STATES.RECOVERING,
        STATES.WAITING_APPROVAL,
        STATES.FAILED,
        STATES.CANCELLED,
        STATES.INTERRUPTED,
    ]),
    [STATES.RECOVERING]: new Set([
        STATES.PLANNING,
        STATES.READY,
        STATES.RUNNING,
        STATES.WAITING_APPROVAL,
        STATES.FAILED,
        STATES.CANCELLED,
        STATES.INTERRUPTED,
    ]),
    [STATES.INTERRUPTED]: new Set([
        STATES.RECOVERING,
        STATES.READY,
        STATES.PENDING,
        STATES.CANCELLED,
        STATES.FAILED,
    ]),
    // Terminal states: no automatic transitions out (explicit retry/requeue only)
    [STATES.COMPLETED]: new Set([]),
    [STATES.FAILED]: new Set([]),
    [STATES.CANCELLED]: new Set([]),
});

// Explicit requeue/retry targets allowed ONLY when `allowTerminalRequeue: true`
const REQUEUE_ALLOWED_FROM = Object.freeze(new Set([
    STATES.FAILED,
    STATES.CANCELLED,
    STATES.INTERRUPTED,
]));

class InvalidTransitionError extends Error {
    constructor(taskId, fromState, toState, reason = '') {
        super(`Invalid task state transition for "${taskId}": ${fromState} -> ${toState}${reason ? ` (${reason})` : ''}`);
        this.name = 'InvalidTransitionError';
        this.code = 'INVALID_STATE_TRANSITION';
        this.taskId = taskId;
        this.fromState = fromState;
        this.toState = toState;
    }
}

class ConcurrencyError extends Error {
    constructor(taskId, expectedVersion, actualVersion) {
        super(`Concurrent state modification detected for "${taskId}": expected v${expectedVersion}, found v${actualVersion}`);
        this.name = 'ConcurrencyError';
        this.code = 'CONCURRENT_STATE_UPDATE';
        this.taskId = taskId;
        this.expectedVersion = expectedVersion;
        this.actualVersion = actualVersion;
    }
}

function isValidState(state) {
    return Boolean(state && Object.prototype.hasOwnProperty.call(STATES, state));
}

function isTerminalState(state) {
    return TERMINAL_STATES.has(state);
}

function isActiveState(state) {
    return ACTIVE_STATES.has(state);
}

function canTransition(fromState, toState, { allowTerminalRequeue = false } = {}) {
    if (!isValidState(fromState) || !isValidState(toState)) return false;
    if (fromState === toState) return false;

    if (TERMINAL_STATES.has(fromState)) {
        if (!allowTerminalRequeue) return false;
        return REQUEUE_ALLOWED_FROM.has(fromState) && (toState === STATES.PENDING || toState === STATES.RECOVERING);
    }

    const allowed = VALID_TRANSITIONS[fromState];
    return Boolean(allowed && allowed.has(toState));
}

/**
 * Legacy lowercase status mirror for backward compatibility with older UI/API clients.
 */
function toLegacyStatus(state) {
    switch (state) {
        case STATES.PENDING:
        case STATES.PLANNING:
        case STATES.READY:
            return 'queued';
        case STATES.RUNNING:
        case STATES.VERIFYING:
        case STATES.RECOVERING:
            return 'running';
        case STATES.WAITING_APPROVAL:
            return 'waiting_approval';
        case STATES.COMPLETED:
            return 'completed';
        case STATES.FAILED:
            return 'failed';
        case STATES.CANCELLED:
            return 'cancelled';
        case STATES.INTERRUPTED:
            return 'interrupted';
        default:
            return String(state || 'queued').toLowerCase();
    }
}

/**
 * Map legacy lowercase status string to canonical lifecycle state.
 */
function fromLegacyStatus(status) {
    const s = String(status || '').trim().toUpperCase();
    if (isValidState(s)) return s;
    const map = {
        QUEUED: STATES.PENDING,
        RUNNING: STATES.RUNNING,
        WAITING_APPROVAL: STATES.WAITING_APPROVAL,
        COMPLETED: STATES.COMPLETED,
        FAILED: STATES.FAILED,
        CANCELLED: STATES.CANCELLED,
        INTERRUPTED: STATES.INTERRUPTED,
    };
    return map[s] || STATES.PENDING;
}

/**
 * Perform a validated, centrally-managed state transition on a task object.
 */
function transitionTask(task, nextState, options = {}) {
    if (!task || typeof task !== 'object') {
        throw new Error('transitionTask requires a task object.');
    }

    const {
        reason = '',
        stage = null,
        actor = 'system',
        meta = null,
        expectedVersion = null,
        allowTerminalRequeue = false,
    } = options;

    const currentState = task.state || fromLegacyStatus(task.status);
    const currentVersion = Number.isInteger(task.version) ? task.version : 0;

    if (expectedVersion !== null && expectedVersion !== currentVersion) {
        throw new ConcurrencyError(task.id || 'unknown', expectedVersion, currentVersion);
    }

    if (!isValidState(nextState)) {
        throw new InvalidTransitionError(task.id || 'unknown', currentState, nextState, 'unknown target state');
    }

    if (!canTransition(currentState, nextState, { allowTerminalRequeue })) {
        const extra = TERMINAL_STATES.has(currentState)
            ? 'terminal state requires explicit retry/requeue'
            : 'transition not allowed';
        throw new InvalidTransitionError(task.id || 'unknown', currentState, nextState, extra);
    }

    const now = new Date().toISOString();
    task.state = nextState;
    task.status = toLegacyStatus(nextState);
    task.version = currentVersion + 1;
    task.updatedAt = now;

    if (stage) task.currentStage = stage;
    else task.currentStage = nextState.toLowerCase();

    if (nextState === STATES.RUNNING && !task.startedAt) {
        task.startedAt = now;
    }

    if (TERMINAL_STATES.has(nextState)) {
        task.finishedAt = now;
        if (task.startedAt) {
            task.durationMs = Math.max(0, new Date(now).getTime() - new Date(task.startedAt).getTime());
        }
    } else if (allowTerminalRequeue) {
        task.finishedAt = null;
    }

    if (nextState === STATES.FAILED || nextState === STATES.CANCELLED || nextState === STATES.INTERRUPTED) {
        if (reason) task.stateReason = reason;
    } else if (nextState === STATES.RECOVERING && reason) {
        task.stateReason = reason;
    } else if (nextState === STATES.COMPLETED) {
        task.stateReason = reason || 'Verification passed';
    }

    if (!Array.isArray(task.history)) task.history = [];
    task.history.push({
        from: currentState,
        to: nextState,
        at: now,
        actor,
        stage: task.currentStage,
        ...(reason ? { reason: String(reason).slice(0, 500) } : {}),
        ...(meta ? { meta } : {}),
    });

    // Keep history bounded to prevent unbounded disk bloat
    if (task.history.length > 100) {
        task.history = task.history.slice(-100);
    }

    return task;
}

module.exports = {
    STATES,
    TERMINAL_STATES,
    ACTIVE_STATES,
    VALID_TRANSITIONS,
    InvalidTransitionError,
    ConcurrencyError,
    isValidState,
    isTerminalState,
    isActiveState,
    canTransition,
    toLegacyStatus,
    fromLegacyStatus,
    transitionTask,
};
