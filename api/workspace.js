'use strict';

const express = require('express');
const { switchWorkspace } = require('../src/agents/tools/project-tools');
const { getWorkspaceInfo } = require('./status');

const router = express.Router();

router.post('/', (req, res) => {
    const { target } = req.body || {};
    if (!target || !String(target).trim()) {
        return res.status(400).json({ error: 'target is required' });
    }
    try {
        const result = switchWorkspace(String(target).trim());
        res.json({ ok: true, ...result, workspace: getWorkspaceInfo() });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

module.exports = router;
