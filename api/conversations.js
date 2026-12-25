'use strict';

const express = require('express');
const agent = require('../src/agents/agent');

const router = express.Router();

router.get('/', (req, res) => {
    res.json(agent.listConversations());
});

router.get('/:id', (req, res) => {
    const data = agent.loadConversation(req.params.id);
    if (!data) return res.status(404).json({ error: 'Conversation not found' });
    res.json({ ok: true, activeId: data.id, conversation: data });
});

router.patch('/:id', (req, res) => {
    const title = String(req.body?.title || '').trim();
    if (!title) return res.status(400).json({ error: 'title is required' });
    if (!agent.renameConversation(req.params.id, title)) {
        return res.status(404).json({ error: 'Conversation not found' });
    }
    res.json({ ok: true, id: req.params.id, title });
});

router.delete('/:id', (req, res) => {
    if (!agent.deleteConversation(req.params.id)) {
        return res.status(404).json({ error: 'Conversation not found' });
    }
    res.json({ ok: true });
});

module.exports = router;
