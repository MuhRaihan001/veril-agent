#!/usr/bin/env node
'use strict';

const express = require('express');
const fs = require('fs');
const path = require('path');

try {
    require('dotenv').config({ path: path.join(__dirname, '.env'), quiet: true });
} catch { /* dotenv optional */ }

const { loadApi } = require('./src/api-loader');
const { daemon } = require('./src/autonomous/daemon');
const bgDaemon = require('./src/autonomous/background');
const dbg = require('./src/autonomous/logger');

const PUBLIC_DIR = path.join(__dirname, 'public');
const PAGE_FILES = {
    '/': 'chat.html',
    '/chat': 'chat.html',
    '/conversations': 'conversations.html',
    '/projects': 'projects.html',
    '/tasks': 'tasks.html',
    '/mcp': 'mcp.html',
    '/integrations': 'integrations.html',
    '/skills': 'skills.html',
    '/memory': 'memory.html',
    '/email': 'email.html',
    '/approvals': 'approvals.html',
    '/activity': 'activity.html',
    '/settings': 'settings.html',
};

const app = express();
app.use(express.json({ limit: '15mb' }));
app.get(Object.keys(PAGE_FILES), (req, res) => {
    res.sendFile(path.join(PUBLIC_DIR, 'pages', PAGE_FILES[req.path]));
});
app.use(express.static(PUBLIC_DIR));

// Real-time HTTP request debug logger (skips high-frequency UI polling endpoints)
const QUIET_GET_PATHS = new Set([
    '/api/metrics',
    '/api/status',
    '/api/approvals',
    '/api/mcp',
    '/api/skills',
    '/api/conversations',
    '/api/daemon/logs',
    '/api/daemon/background',
    '/api/config/providers',
]);
app.use((req, res, next) => {
    const start = Date.now();
    const cleanPath = (req.originalUrl || req.url || '').split('?')[0];
    res.on('finish', () => {
        if (req.method === 'GET' && res.statusCode < 400 && (QUIET_GET_PATHS.has(cleanPath) || !cleanPath.startsWith('/api/'))) return;
        const ms = Date.now() - start;
        const line = `${req.method} ${cleanPath} → ${res.statusCode} (${ms}ms)`;
        if (res.statusCode >= 400) dbg.warn('HTTP', line);
        else dbg.log('HTTP', line);
    });
    next();
});

loadApi(app, 'api');

const PORT = process.env.PORT || 3000;

async function startServer() {
    await daemon.start();
    const server = app.listen(PORT, '127.0.0.1', () => {
        try {
            fs.mkdirSync(path.dirname(bgDaemon.PID_FILE), { recursive: true });
            fs.writeFileSync(bgDaemon.PID_FILE, JSON.stringify({
                pid: process.pid,
                port: Number(PORT),
                debug: dbg.isDebugEnabled(),
                startedAt: new Date().toISOString(),
                cwd: process.cwd(),
            }, null, 2), 'utf8');
        } catch { /* non-fatal */ }
        if (dbg.isDebugEnabled()) {
            dbg.ok('DAEMON', `Veril Autonomous Agent listening on http://localhost:${PORT} (PID ${process.pid})`);
        } else {
            console.log(`Veril daemon listening on http://localhost:${PORT} (PID ${process.pid}) · debug: off`);
        }
    });

    const shutdown = async () => {
        try {
            if (fs.existsSync(bgDaemon.PID_FILE)) {
                const cur = JSON.parse(fs.readFileSync(bgDaemon.PID_FILE, 'utf8'));
                if (cur.pid === process.pid) fs.unlinkSync(bgDaemon.PID_FILE);
            }
        } catch { /* ignore */ }
        await daemon.stop();
        server.close(() => process.exit(0));
    };

    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
}

if (require.main === module) {
    startServer().catch(err => {
        console.error('Failed to start Veril Agent:', err);
        process.exit(1);
    });
}

module.exports = { app, startServer };
