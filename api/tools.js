'use strict';

const express = require('express');
const { defaultRegistry } = require('../src/agents/tools/registry');

const router = express.Router();

router.get('/', (req, res) => {
    res.json({ count: defaultRegistry.list().length, tools: defaultRegistry.list() });
});

module.exports = router;
