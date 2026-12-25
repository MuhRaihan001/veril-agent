'use strict';

const os = require('os');
const path = require('path');
const express = require('express');
const { loadConfig, VALID_PROVIDERS } = require('../src/agents/utils/config');
const agent = require('../src/agents/agent');
const { daemon } = require('../src/autonomous/daemon');

const router = express.Router();

function getWorkspaceInfo() {
    const cwd = process.cwd();
    const home = os.homedir();
    const short = cwd.startsWith(home) ? '~' + cwd.slice(home.length) : cwd;
    return {
        path: cwd,
        short: short.replace(/\\/g, '/'),
        name: path.basename(cwd),
    };
}

router.get('/', async (req, res) => {
    const cfg = loadConfig();
    const ready = await agent.isConfigured();
    res.json({
        provider: cfg['current-provider'] || null,
        model: cfg['current-models'] || null,
        ready,
        providers: VALID_PROVIDERS,
        workspace: getWorkspaceInfo(),
        autonomous: daemon.getStatus(),
    });
});

module.exports = router;
module.exports.getWorkspaceInfo = getWorkspaceInfo;
