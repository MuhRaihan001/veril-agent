#!/usr/bin/env node
'use strict';

const { spawnSync } = require('child_process');
const path = require('path');

const SUITES = [
    'verify-upgrades.js',
    'verify-memory.js',
    'verify-skills.js',
    'verify-projects.js',
    'verify-lifecycle.js',
    'verify-email-triage.js',
    'verify-oauth-mcp.js',
    'verify-mcp-e2e.js',
    'verify-autonomous.js',
];

let failed = 0;
const results = [];

for (const file of SUITES) {
    const full = path.join(__dirname, file);
    const start = Date.now();
    console.log(`\n=== Running ${file} ===`);
    const res = spawnSync(process.execPath, [full], { stdio: 'inherit', cwd: path.join(__dirname, '..') });
    const ok = res.status === 0;
    const ms = Date.now() - start;
    results.push({ file, ok, ms, code: res.status });
    if (!ok) failed++;
}

console.log('\n=== Test Summary ===');
for (const r of results) {
    console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.file} (${(r.ms / 1000).toFixed(2)}s)`);
}

process.exit(failed > 0 ? 1 : 0);
