'use strict';

const os = require('os');
const express = require('express');
const agent = require('../src/agents/agent');

const router = express.Router();

router.get('/', (req, res) => {
    const cpuPct = Math.min(100, Math.round((os.loadavg()[0] / os.cpus().length) * 100));
    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    const usedMemMB = Math.round((totalMem - freeMem) / (1024 * 1024));
    const memPct = Math.round(((totalMem - freeMem) / totalMem) * 100);

    const incognito = req.query.incognito === '1' || req.query.incognito === 'true';
    const stats = agent.getStats({ incognito });
    const ctxPct = Math.min(100, Math.round((stats.totalTokens / 8000) * 100));

    res.json({
        cpu: cpuPct,
        memMB: usedMemMB,
        memPct,
        contextPct: ctxPct,
        recentMessages: stats.recentMessages,
    });
});

module.exports = router;
