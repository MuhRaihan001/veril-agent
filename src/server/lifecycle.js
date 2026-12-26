'use strict';

const fs = require('fs');
const path = require('path');
const { daemon } = require('../autonomous/daemon');
const bgDaemon = require('../autonomous/background');
const dbg = require('../autonomous/logger');

async function startServer(app, { port = process.env.PORT || 3000 } = {}) {
    await daemon.start();
    const server = app.listen(port, '127.0.0.1', () => {
        try {
            fs.mkdirSync(path.dirname(bgDaemon.PID_FILE), { recursive: true });
            fs.writeFileSync(bgDaemon.PID_FILE, JSON.stringify({
                pid: process.pid,
                port: Number(port),
                debug: dbg.isDebugEnabled(),
                startedAt: new Date().toISOString(),
                cwd: process.cwd(),
            }, null, 2), 'utf8');
        } catch { /* non-fatal */ }

        if (dbg.isDebugEnabled()) {
            dbg.ok('DAEMON', `Veril Autonomous Agent listening on http://localhost:${port} (PID ${process.pid})`);
        } else {
            console.log(`Veril daemon listening on http://localhost:${port} (PID ${process.pid}) · debug: off`);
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

    return server;
}

module.exports = { startServer };
