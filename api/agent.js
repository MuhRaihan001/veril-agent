'use strict';

const express = require('express');
const agent = require('../src/agents/agent');

const router = express.Router();

// Tool-calling + MCP agent loop (standard JSON)
router.post('/chat', async (req, res) => {
    const { prompt, attachments = [], incognito = false } = req.body || {};
    const text = String(prompt || '').trim();
    if (!text && (!Array.isArray(attachments) || !attachments.length)) {
        return res.status(400).json({ error: 'prompt or attachment is required' });
    }
    try {
        const result = await agent.getAgentReply(text || 'Analyze the attached file(s).', {
            incognito: Boolean(incognito),
            attachments: Array.isArray(attachments) ? attachments : [],
        });
        res.json(result);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Tool-calling + MCP agent loop (real-time Server-Sent Events stream with token deltas & abort support)
router.post('/chat/stream', async (req, res) => {
    const { prompt, attachments = [], incognito = false } = req.body || {};
    const text = String(prompt || '').trim();
    if (!text && (!Array.isArray(attachments) || !attachments.length)) {
        return res.status(400).json({ error: 'prompt or attachment is required' });
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    if (typeof res.flushHeaders === 'function') res.flushHeaders();

    const abortController = new AbortController();
    let closed = false;
    res.on('close', () => {
        if (!res.writableEnded) {
            closed = true;
            abortController.abort();
        }
    });

    const sendEvent = (event, data) => {
        if (closed || res.writableEnded || res.destroyed) return;
        try {
            res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        } catch (writeErr) {
            closed = true;
            abortController.abort();
            console.error('[SSE write error]', event, writeErr.message);
        }
    };

    sendEvent('start', { incognito: Boolean(incognito), startedAt: new Date().toISOString() });

    try {
        const result = await agent.getAgentReply(text || 'Analyze the attached file(s).', {
            incognito: Boolean(incognito),
            attachments: Array.isArray(attachments) ? attachments : [],
            signal: abortController.signal,
            onTextDelta: ({ delta, step }) => sendEvent('text_delta', { delta, step }),
            onToolCall: (tc) => sendEvent('tool_call', {
                id: tc.id,
                name: tc.name,
                args: tc.args || {},
            }),
            onToolResult: (tc, execResult) => sendEvent('tool_result', {
                id: tc.id,
                name: tc.name,
                args: tc.args || {},
                ok: Boolean(execResult?.ok),
                pendingApproval: Boolean(execResult?.pendingApproval),
                approvalId: execResult?.approvalId || null,
                durationMs: execResult?.durationMs || 0,
                error: execResult?.error || null,
            }),
            onStep: (stepRecord) => sendEvent('step', {
                step: stepRecord.step,
                toolCallsCount: (stepRecord.toolCalls || []).length,
                textPreview: String(stepRecord.text || '').slice(0, 240),
            }),
        });
        sendEvent('done', result);
    } catch (err) {
        if (err?.name !== 'AbortError' && !abortController.signal.aborted) {
            sendEvent('error', { error: err.message || 'Agent stream failed' });
        }
    } finally {
        if (!res.writableEnded) res.end();
    }
});

// Truncate conversation history back to a specific message index (for Regenerate / Edit Prompt)
router.post('/truncate', (req, res) => {
    const { keepCount = 0, incognito = false } = req.body || {};
    try {
        const result = agent.truncateHistory(Number(keepCount) || 0, { incognito: Boolean(incognito) });
        res.json(result);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
