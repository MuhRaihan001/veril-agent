'use strict';

const express = require('express');
const { daemon } = require('../src/autonomous/daemon');

const router = express.Router();

router.post('/:source', (req, res) => {
    const task = daemon.triggerWebhook(req.params.source, req.body);
    res.status(202).json({ ok: true, task });
});

module.exports = router;
