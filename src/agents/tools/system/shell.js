'use strict';

const { exec } = require('child_process');
const { isCommandBlocked } = require('../../../autonomous/policy');

const MAX_OUTPUT_CHARS = 12000;
function truncate(str, max = MAX_OUTPUT_CHARS) {
    const s = String(str ?? '');
    return s.length > max ? s.slice(0, max) + `\n... [truncated ${s.length - max} chars]` : s;
}

function registerShellTool(registry) {
    registry.register({
        name: 'run_shell',
        description: 'Execute a shell command on the host machine and return stdout, stderr, and exitCode.',
        riskLevel: 'write',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                command: { type: 'string', description: 'Shell command to execute' },
                cwd: { type: 'string', description: 'Optional working directory' },
                timeoutMs: { type: 'number', description: 'Timeout in ms (default 15000, max 60000)' },
            },
            required: ['command'],
        },
        handler: ({ command, cwd, timeoutMs = 15000 }) => new Promise((resolve, reject) => {
            if (isCommandBlocked(command)) {
                return reject(new Error(`Blocked dangerous command: ${command}`));
            }
            const timeout = Math.min(Math.max(Number(timeoutMs) || 15000, 1000), 60000);
            exec(command, { cwd: cwd || process.cwd(), timeout, maxBuffer: 1024 * 1024 }, (err, stdout, stderr) => {
                resolve({
                    exitCode: err ? (typeof err.code === 'number' ? err.code : 1) : 0,
                    timedOut: Boolean(err?.killed),
                    stdout: truncate(stdout),
                    stderr: truncate(stderr),
                });
            });
        }),
    });
}

module.exports = { registerShellTool };
