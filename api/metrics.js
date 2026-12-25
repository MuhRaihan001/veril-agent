'use strict';

const os = require('os');
const express = require('express');
const agent = require('../src/agents/agent');
const usageTracker = require('../src/autonomous/usage-tracker');

const router = express.Router();

// Cross-platform CPU usage sampler (works on Windows where os.loadavg() is always [0,0,0])
let prevCpuSnapshot = null;
let lastCpuPct = 0;

function takeCpuSnapshot() {
    const cpus = os.cpus() || [];
    let idle = 0;
    let total = 0;
    for (const c of cpus) {
        const t = c.times || {};
        idle += t.idle || 0;
        total += (t.user || 0) + (t.nice || 0) + (t.sys || 0) + (t.idle || 0) + (t.irq || 0);
    }
    return { idle, total };
}

function sampleCpuPct() {
    const cur = takeCpuSnapshot();
    if (!prevCpuSnapshot) {
        prevCpuSnapshot = cur;
        if (process.platform !== 'win32') {
            const load = os.loadavg()[0] || 0;
            const cores = Math.max(1, (os.cpus() || []).length);
            lastCpuPct = Math.min(100, Math.round((load / cores) * 100));
        }
        return lastCpuPct;
    }
    const deltaTotal = cur.total - prevCpuSnapshot.total;
    const deltaIdle = cur.idle - prevCpuSnapshot.idle;
    prevCpuSnapshot = cur;
    if (deltaTotal > 0) {
        lastCpuPct = Math.min(100, Math.max(0, Math.round(((deltaTotal - deltaIdle) / deltaTotal) * 100)));
    }
    return lastCpuPct;
}

// Seed initial snapshot at module load so the very first /api/metrics request already has a real delta
prevCpuSnapshot = takeCpuSnapshot();

router.get('/', (req, res) => {
    const cpuPct = sampleCpuPct();
    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    const usedMemMB = Math.round((totalMem - freeMem) / (1024 * 1024));
    const memPct = Math.round(((totalMem - freeMem) / totalMem) * 100);

    const incognito = req.query.incognito === '1' || req.query.incognito === 'true';
    const stats = agent.getStats({ incognito });
    const ctxPct = Math.min(100, Math.round((stats.totalTokens / 8000) * 100));
    const todayUsage = usageTracker.getTodayUsage();

    res.json({
        cpu: cpuPct,
        memMB: usedMemMB,
        memPct,
        contextPct: ctxPct,
        recentMessages: stats.recentMessages,
        usage: {
            todayTokens: todayUsage.totalTokens,
            todayCostUsd: todayUsage.estimatedCostUsd,
            todayCalls: todayUsage.calls,
        },
    });
});

router.get('/usage', (req, res) => {
    const days = Math.min(90, Math.max(1, Number(req.query.days) || 7));
    res.json(usageTracker.getUsageSummary(days));
});

module.exports = router;
