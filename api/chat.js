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
    const { prompt, incognito = false } = req.body || {};
    if (!prompt || !prompt.trim()) return res.status(400).json({ error: 'prompt is required' });

    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Transfer-Encoding', 'chunked');
    res.setHeader('Cache-Control', 'no-cache');

    try {
        for await (const chunk of agent.streamReply(prompt.trim(), { incognito: Boolean(incognito) })) {
            res.write(chunk);
        }
        res.end();
    } catch (err) {
        res.write(`\n[error] ${err.message}`);
        res.end();
    }
});

module.exports = router;
