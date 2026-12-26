'use strict';

const express = require('express');
const agent = require('../src/agents/agent');

const router = express.Router();

// Non-streaming chat
router.post('/', async (req, res) => {
    const { prompt, incognito = false } = req.body || {};
    if (!prompt || !prompt.trim()) return res.status(400).json({ error: 'prompt is required' });
    try {
        const response = await agent.getReply(prompt.trim(), { incognito: Boolean(incognito) });
        res.json({ response, incognito: Boolean(incognito) });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Streaming chat (chunked plain-text body)
router.post('/stream', async (req, res) => {
    const { prompt, attachments = [], incognito = false } = req.body || {};
    const text = String(prompt || '').trim();
    if (!text && (!Array.isArray(attachments) || !attachments.length)) {
        return res.status(400).json({ error: 'prompt or attachment is required' });
    }

    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Transfer-Encoding', 'chunked');
    res.setHeader('Cache-Control', 'no-cache');

    const abortController = new AbortController();
    res.on('close', () => {
        if (!res.writableEnded) abortController.abort();
    });

    try {
        for await (const chunk of agent.streamReply(text || 'Analyze the attached file(s).', {
            incognito: Boolean(incognito),
            attachments: Array.isArray(attachments) ? attachments : [],
            signal: abortController.signal,
        })) {
            if (res.writableEnded || res.destroyed) break;
            res.write(chunk);
        }
        if (!res.writableEnded) res.end();
    } catch (err) {
        if (!abortController.signal.aborted && !res.writableEnded) {
            res.write(`\n[error] ${err.message}`);
            res.end();
        }
    }
});

module.exports = router;
