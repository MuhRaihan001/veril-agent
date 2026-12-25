'use strict';

const express = require('express');
const agent = require('../src/agents/agent');

const router = express.Router();

// Tool-calling + MCP agent loop
router.post('/chat', async (req, res) => {
    const { prompt, incognito = false } = req.body || {};
    if (!prompt || !prompt.trim()) return res.status(400).json({ error: 'prompt is required' });
    try {
        const result = await agent.getAgentReply(prompt.trim(), { incognito: Boolean(incognito) });
        res.json(result);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
