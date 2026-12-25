'use strict';

const express = require('express');
const agent = require('../src/agents/agent');
const { taskQueue } = require('../src/autonomous/task-queue');
const { defaultRegistry } = require('../src/agents/tools/registry');
const { listApprovals, getApproval, updateApproval, writeAudit } = require('../src/autonomous/policy');
const { deleteTelegramApprovalMessage } = require('../src/autonomous/notifier');

const router = express.Router();

router.get('/', (req, res) => {
    res.json({ approvals: listApprovals(req.query.status || null) });
});

router.post('/:id/approve', async (req, res) => {
    const record = getApproval(req.params.id);
    if (!record) return res.status(404).json({ error: 'Approval not found' });
    if (record.status !== 'pending') {
        return res.status(409).json({ error: `Approval already ${record.status}` });
    }

    const execResult = await defaultRegistry.execute(record.toolName, record.args, {
        autonomous: true,
        source: `approved:${record.id}`,
        bypassApproval: true,
    });

    const updated = updateApproval(record.id, {
        status: execResult.ok ? 'approved_executed' : 'approved_failed',
        resolvedAt: new Date().toISOString(),
        resolvedVia: 'web',
        result: execResult,
    });
    writeAudit({ event: 'approval_approved', approvalId: record.id, tool: record.toolName, ok: execResult.ok });
    deleteTelegramApprovalMessage(updated).catch(() => {});

    const resumedTask = taskQueue.onApprovalResolved(updated, execResult);

    let continuation = null;
    if ((record.source === 'web-interactive' || record.source === 'web-interactive-incognito') && req.body?.resume !== false) {
        try {
            continuation = await agent.resumeAfterApproval(record, execResult, {
                incognito: record.source === 'web-interactive-incognito',
            });
        } catch (err) {
            continuation = { ok: false, error: err.message, response: `Tool berhasil dijalankan, namun gagal melanjutkan respons otomatis: ${err.message}` };
        }
    }

    res.json({ ok: true, approval: updated, continuation, resumedTask });
});

router.post('/:id/reject', (req, res) => {
    const record = getApproval(req.params.id);
    if (!record) return res.status(404).json({ error: 'Approval not found' });
    if (record.status !== 'pending') {
        return res.status(409).json({ error: `Approval already ${record.status}` });
    }

    const updated = updateApproval(record.id, {
        status: 'rejected',
        resolvedAt: new Date().toISOString(),
        resolvedVia: 'web',
        result: { reason: req.body?.reason || 'Rejected by user' },
    });
    writeAudit({ event: 'approval_rejected', approvalId: record.id, tool: record.toolName });
    deleteTelegramApprovalMessage(updated).catch(() => {});
    const updatedTask = taskQueue.onApprovalResolved(updated, null);
    res.json({ ok: true, approval: updated, updatedTask });
});

module.exports = router;
