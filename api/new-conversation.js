'use strict';

const express = require('express');
const agent = require('../src/agents/agent');

const router = express.Router();

router.post('/', (req, res) => {
    const incognito = Boolean(req.body?.incognito);
    agent.clearHistory({ incognito });
    res.json({ ok: true, incognito });
});

module.exports = router;
