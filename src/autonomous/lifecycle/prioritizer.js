'use strict';

/**
 * Priority & Anti-Starvation Scheduler for Veril Autonomous Tasks.
 * - Supports LOW, NORMAL, HIGH, URGENT levels.
 * - Never silently overrides explicit user-defined priority.
 * - Applies controlled age-based boost so LOW-priority tasks never starve.
 */

const PRIORITY_LEVELS = Object.freeze({
    LOW: 'LOW',
    NORMAL: 'NORMAL',
    HIGH: 'HIGH',
    URGENT: 'URGENT',
});

const PRIORITY_WEIGHT = Object.freeze({
    LOW: 10,
    NORMAL: 25,
    HIGH: 50,
    URGENT: 90,
});

const COMPLEXITY_BONUS = Object.freeze({
    low: 2,      // Slight shortest-job-first tie-breaker
    medium: 0,
    high: -1,
});

function normalizePriority(priority) {
    const p = String(priority || 'NORMAL').trim().toUpperCase();
    return PRIORITY_LEVELS[p] ? p : PRIORITY_LEVELS.NORMAL;
}

/**
 * Compute effective scheduling score for a READY/PENDING task.
 * Higher score runs first.
 */
function scoreTask(task, nowMs = Date.now()) {
    const base = PRIORITY_WEIGHT[normalizePriority(task.priority)] ?? PRIORITY_WEIGHT.NORMAL;

    // Deadline urgency boost (only when deadline is specified)
    let deadlineBoost = 0;
    if (task.deadline) {
        const dueMs = new Date(task.deadline).getTime();
        if (Number.isFinite(dueMs)) {
            const minsLeft = (dueMs - nowMs) / 60000;
            if (minsLeft <= 0) deadlineBoost = 40;
            else if (minsLeft <= 15) deadlineBoost = 28;
            else if (minsLeft <= 60) deadlineBoost = 15;
            else if (minsLeft <= 240) deadlineBoost = 6;
        }
    }

    // Anti-starvation aging: +0.25 per minute waiting, capped at +45
    // (allows an old LOW task to eventually overtake fresh NORMAL tasks without
    //  silently mutating task.priority).
    const createdMs = new Date(task.createdAt || nowMs).getTime();
    const waitMinutes = Math.max(0, (nowMs - (Number.isFinite(createdMs) ? createdMs : nowMs)) / 60000);
    const ageBoost = Math.min(45, waitMinutes * 0.25);

    const complexityAdj = COMPLEXITY_BONUS[task.complexity] ?? 0;

    return Number((base + deadlineBoost + ageBoost + complexityAdj).toFixed(3));
}

/**
 * Check if a task is eligible to be picked by the scheduler right now.
 */
function isSchedulable(task, nowMs = Date.now()) {
    if (!task || task.paused) return false;
    if (task.state !== 'PENDING' && task.state !== 'READY') return false;
    if (task.nextRetryAt) {
        const retryMs = new Date(task.nextRetryAt).getTime();
        if (Number.isFinite(retryMs) && retryMs > nowMs) return false;
    }
    return true;
}

/**
 * Select the highest-priority schedulable task from the queue.
 */
function selectNextTask(tasks, nowMs = Date.now()) {
    const eligible = (Array.isArray(tasks) ? tasks : []).filter(t => isSchedulable(t, nowMs));
    if (eligible.length === 0) return null;

    eligible.sort((a, b) => {
        const scoreDiff = scoreTask(b, nowMs) - scoreTask(a, nowMs);
        if (Math.abs(scoreDiff) > 0.001) return scoreDiff;
        // FIFO tie-breaker (older createdAt first)
        return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
    });

    return eligible[0];
}

module.exports = {
    PRIORITY_LEVELS,
    PRIORITY_WEIGHT,
    normalizePriority,
    scoreTask,
    isSchedulable,
    selectNextTask,
};
