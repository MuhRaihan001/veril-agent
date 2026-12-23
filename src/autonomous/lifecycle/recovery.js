'use strict';

/**
 * Controlled Failure Classification, Backoff, and Safe Recovery Engine.
 * - Classifies errors into explicit categories.
 * - Prevents infinite retries on permanent/permission/unrecoverable errors.
 * - Never auto-retries consequential external actions without approval.
 */

const FAILURE_CATEGORIES = Object.freeze({
    TRANSIENT: 'TRANSIENT',
    PROVIDER_API: 'PROVIDER_API',
    NETWORK: 'NETWORK',
    TOOL_EXECUTION: 'TOOL_EXECUTION',
    PERMISSION: 'PERMISSION',
    INVALID_PLAN: 'INVALID_PLAN',
    UNRECOVERABLE: 'UNRECOVERABLE',
    USER_INTERRUPTION: 'USER_INTERRUPTION',
});

function classifyFailure(err) {
    const msg = String(err?.message || err || '').trim();
    const code = String(err?.code || '').toUpperCase();
    const status = Number(err?.status || err?.statusCode || 0);

    if (code === 'USER_CANCELLED' || code === 'EMERGENCY_STOP' || /cancel(l)?ed by user|emergency stop/i.test(msg)) {
        return { category: FAILURE_CATEGORIES.USER_INTERRUPTION, recoverable: false, requiresReplan: false, message: msg };
    }

    if (code === 'INVALID_PLAN' || /invalid task plan|dependency cycle/i.test(msg)) {
        return { category: FAILURE_CATEGORIES.INVALID_PLAN, recoverable: true, requiresReplan: true, message: msg };
    }

    if (
        code === 'EACCES' || code === 'EPERM' || status === 401 || status === 403 ||
        /permission denied|unauthorized|forbidden|blocked by policy|missing scope|invalid api key|authentication/i.test(msg)
    ) {
        return { category: FAILURE_CATEGORIES.PERMISSION, recoverable: false, requiresReplan: false, message: msg };
    }

    if (
        code === 'ECONNRESET' || code === 'ETIMEDOUT' || code === 'ENOTFOUND' || code === 'ECONNREFUSED' ||
        /fetch failed|network|socket hang up|timed out|timeout|dns/i.test(msg)
    ) {
        return { category: FAILURE_CATEGORIES.NETWORK, recoverable: true, requiresReplan: false, message: msg };
    }

    if (
        status === 429 || status === 500 || status === 502 || status === 503 || status === 504 ||
        /rate limit|quota|resource_exhausted|overloaded|service unavailable|bad gateway|503|429/i.test(msg)
    ) {
        return { category: FAILURE_CATEGORIES.PROVIDER_API, recoverable: true, requiresReplan: false, message: msg };
    }

    if (/temporarily unavailable|try again|busy|locked|eagain/i.test(msg)) {
        return { category: FAILURE_CATEGORIES.TRANSIENT, recoverable: true, requiresReplan: false, message: msg };
    }

    if (/tool .* failed|command failed|enoent|not found|syntax error/i.test(msg)) {
        return { category: FAILURE_CATEGORIES.TOOL_EXECUTION, recoverable: true, requiresReplan: true, message: msg };
    }

    return { category: FAILURE_CATEGORIES.UNRECOVERABLE, recoverable: false, requiresReplan: false, message: msg };
}

/**
 * Exponential backoff: baseDelayMs * 2^(retryCount), clamped to maxDelayMs.
 */
function computeBackoffMs(retryCount, retryPolicy = {}) {
    const base = Number.isInteger(retryPolicy.baseDelayMs) ? retryPolicy.baseDelayMs : 1500;
    const max = Number.isInteger(retryPolicy.maxDelayMs) ? retryPolicy.maxDelayMs : 30000;
    const exp = Math.max(0, Number(retryCount) || 0);
    return Math.min(max, base * Math.pow(2, exp));
}

/**
 * Decide safe recovery action for a failed task/subtask.
 * Returns: { action: 'retry' | 'replan' | 'wait_approval' | 'fail', delayMs, reason, classification }
 */
function decideRecovery(task, err, { currentSubtask = null } = {}) {
    const classification = classifyFailure(err);
    const maxRetries = Number.isInteger(task.retryPolicy?.maxRetries) ? task.retryPolicy.maxRetries : 3;
    const retriesUsed = Number.isInteger(task.retryCount) ? task.retryCount : 0;

    if (!classification.recoverable) {
        return {
            action: 'fail',
            delayMs: 0,
            reason: `Non-recoverable failure (${classification.category}): ${classification.message}`,
            classification,
        };
    }

    if (retriesUsed >= maxRetries) {
        return {
            action: 'fail',
            delayMs: 0,
            reason: `Retry limit exhausted (${retriesUsed}/${maxRetries}) for ${classification.category}: ${classification.message}`,
            classification,
        };
    }

    // Never automatically retry consequential external actions without human approval
    const retrySafety = currentSubtask?.retrySafety || task.checkpoint?.retrySafety || 'SAFE_READ';
    if (retrySafety === 'CONSEQUENTIAL_EXTERNAL') {
        return {
            action: 'wait_approval',
            delayMs: 0,
            reason: `Unsafe to auto-retry consequential external operation (${currentSubtask?.title || task.id}); human approval required.`,
            classification,
        };
    }

    const delayMs = computeBackoffMs(retriesUsed, task.retryPolicy);

    if (classification.requiresReplan) {
        return {
            action: 'replan',
            delayMs,
            reason: `Replanning after ${classification.category} (attempt ${retriesUsed + 1}/${maxRetries})`,
            classification,
        };
    }

    return {
        action: 'retry',
        delayMs,
        reason: `Retrying after ${classification.category} in ${delayMs}ms (attempt ${retriesUsed + 1}/${maxRetries})`,
        classification,
    };
}

module.exports = {
    FAILURE_CATEGORIES,
    classifyFailure,
    computeBackoffMs,
    decideRecovery,
};
