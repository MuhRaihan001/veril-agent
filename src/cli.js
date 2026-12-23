#!/usr/bin/env node
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

// Always load Veril's own .env even when invoked from another project folder
try {
    require('dotenv').config({ path: path.join(__dirname, '../.env') });
} catch { /* dotenv optional if node_modules not installed yet */ }

if (!fs.existsSync(path.join(__dirname, '../node_modules'))) {
    console.log('\n  Installing dependencies...\n');
    const result = spawnSync('npm', ['install'], { stdio: 'inherit', shell: true, cwd: path.join(__dirname, '..') });
    if (result.status !== 0) process.exit(1);
}

const [sub, ...rest] = process.argv.slice(2);

if (sub === 'mcp') {
    // Non-interactive MCP management: `veril mcp list|add|remove|enable|disable|test|import|export`
    require('./mcp-cli').run(rest)
        .then(code => process.exit(code))
        .catch(err => { console.error('✖ ' + err.message); process.exit(1); });
} else if (sub === 'daemon') {
    require('../server').startServer();
} else if (sub === 'chat') {
    require('./UI/main');
} else {
    require('./index');
}
