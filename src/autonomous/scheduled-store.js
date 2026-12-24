'use strict';

/**
 * Persistent One-Shot Scheduled Tasks store (`data/scheduled-tasks.json`).
 * Allows Veril (via chat tool `schedule_autonomous_task`) to schedule a task for
 * a specific future date/time (e.g. "at 20:00 tonight generate report.md") and
 * guarantees it still fires even if the daemon restarts before then.
 */
const fs = require('fs');
const path = require('path');

const DATA_FILE = path.join(__dirname, '../../data/scheduled-tasks.json');

function readAll() {
    if (!fs.existsSync(DATA_FILE)) return [];
    try {
        const parsed = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

function writeAll(items) {
    fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
    fs.writeFileSync(DATA_FILE, JSON.stringify(items, null, 2), 'utf8');
}

function addScheduledTask({
    goal,
    runAt,
    priority = 'NORMAL',
    expectedOutputs = [],
    notifyOnComplete = true,
    cwd = process.cwd(),
    source = 'chat-schedule',
}) {
    const runDate = new Date(runAt);
    if (Number.isNaN(runDate.getTime())) {
        throw new Error(`Invalid runAt date/time: "${runAt}"`);
    }

    const items = readAll();
    const id = `sched_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const record = {
        id,
        goal: String(goal).trim(),
        runAt: runDate.toISOString(),
        priority: String(priority || 'NORMAL').toUpperCase(),
        expectedOutputs: Array.isArray(expectedOutputs) ? expectedOutputs.filter(Boolean) : [],
        notifyOnComplete: notifyOnComplete !== false,
        cwd: cwd || process.cwd(),
        source,
        status: 'pending', // pending | triggered | cancelled
        createdAt: new Date().toISOString(),
        triggeredAt: null,
        taskId: null,
    };
    items.push(record);
    writeAll(items);
    return record;
}

function listScheduledTasks({ includeDone = false } = {}) {
    const items = readAll();
    const filtered = includeDone ? items : items.filter(t => t.status === 'pending');
    return filtered.sort((a, b) => new Date(a.runAt) - new Date(b.runAt));
}

function claimDueTasks(nowMs = Date.now()) {
    const items = readAll();
    const due = [];
    let changed = false;

    for (const item of items) {
        if (item.status !== 'pending') continue;
        const ts = new Date(item.runAt).getTime();
        if (!Number.isNaN(ts) && ts <= nowMs) {
            item.status = 'triggered';
            item.triggeredAt = new Date(nowMs).toISOString();
            due.push(item);
            changed = true;
        }
    }

    if (changed) writeAll(items);
    return due;
}

function attachTaskId(scheduleId, taskId) {
    const items = readAll();
    const found = items.find(t => t.id === scheduleId);
    if (!found) return false;
    found.taskId = taskId;
    writeAll(items);
    return true;
}

function cancelScheduledTask(id) {
    const items = readAll();
    const found = items.find(t => t.id === id);
    if (!found) return false;
    if (found.status !== 'pending') return false;
    found.status = 'cancelled';
    writeAll(items);
    return true;
}

module.exports = {
    addScheduledTask,
    listScheduledTasks,
    claimDueTasks,
    attachTaskId,
    cancelScheduledTask,
    DATA_FILE,
};
