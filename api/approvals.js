'use strict';

const fs = require('fs');
const path = require('path');
const express = require('express');
const agent = require('../src/agents/agent');
const { taskQueue } = require('../src/autonomous/task-queue');
const { defaultRegistry } = require('../src/agents/tools/registry');
const { listApprovals, getApproval, updateApproval, writeAudit } = require('../src/autonomous/policy');
const { deleteTelegramApprovalMessage } = require('../src/autonomous/notifier');

const router = express.Router();

const MAX_DIFF_LINES = 140;

function computeSimpleLineDiff(oldText, newText) {
    const oldLines = String(oldText ?? '').replace(/\r\n/g, '\n').split('\n');
    const newLines = String(newText ?? '').replace(/\r\n/g, '\n').split('\n');

    // Trim shared prefix & suffix for clean, fast diff even on large files
    let start = 0;
    while (start < oldLines.length && start < newLines.length && oldLines[start] === newLines[start]) {
        start++;
    }
    let oldEnd = oldLines.length - 1;
    let newEnd = newLines.length - 1;
    while (oldEnd >= start && newEnd >= start && oldLines[oldEnd] === newLines[newEnd]) {
        oldEnd--;
        newEnd--;
    }

    const lines = [];
    const ctxBefore = Math.max(0, start - 2);
    for (let i = ctxBefore; i < start; i++) {
        lines.push({ type: 'ctx', text: oldLines[i] });
    }
    let removed = 0;
    for (let i = start; i <= oldEnd; i++) {
        lines.push({ type: 'del', text: oldLines[i] });
        removed++;
    }
    let added = 0;
    for (let i = start; i <= newEnd; i++) {
        lines.push({ type: 'add', text: newLines[i] });
        added++;
    }
    const ctxAfterEnd = Math.min(oldLines.length, oldEnd + 3);
    for (let i = oldEnd + 1; i < ctxAfterEnd; i++) {
        lines.push({ type: 'ctx', text: oldLines[i] });
    }

    const truncated = lines.length > MAX_DIFF_LINES;
    return {
        added,
        removed,
        truncated,
        lines: truncated ? lines.slice(0, MAX_DIFF_LINES) : lines,
    };
}

function buildApprovalDiff(record) {
    if (!record || !record.args) return null;
    const tool = record.toolName;
    const args = record.args;

    if (tool === 'edit_file' && typeof args.target === 'string' && typeof args.replacement === 'string') {
        const diff = computeSimpleLineDiff(args.target, args.replacement);
        return {
            filePath: args.filePath || args.path || '',
            isNewFile: false,
            ...diff,
        };
    }

    if (tool === 'write_file' && typeof args.content === 'string') {
        const filePath = args.filePath || args.path || '';
        const resolved = filePath ? path.resolve(process.cwd(), filePath) : '';
        let existing = null;
        if (resolved && fs.existsSync(resolved)) {
            try {
                const stat = fs.statSync(resolved);
                if (stat.isFile() && stat.size <= 250 * 1024) {
                    existing = fs.readFileSync(resolved, 'utf8');
                }
            } catch { /* ignore */ }
        }
        if (existing === null) {
            const newLines = args.content.replace(/\r\n/g, '\n').split('\n');
            const truncated = newLines.length > MAX_DIFF_LINES;
            return {
                filePath,
                isNewFile: true,
                added: newLines.length,
                removed: 0,
                truncated,
                lines: (truncated ? newLines.slice(0, MAX_DIFF_LINES) : newLines).map(t => ({ type: 'add', text: t })),
            };
        }
        const diff = computeSimpleLineDiff(existing, args.content);
        return {
            filePath,
            isNewFile: false,
            ...diff,
        };
    }

    return null;
}

router.get('/', (req, res) => {
    const approvals = listApprovals(req.query.status || null).map(a => {
        if (a.status !== 'pending') return a;
        const diff = buildApprovalDiff(a);
        return diff ? { ...a, diff } : a;
    });
    res.json({ approvals });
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
