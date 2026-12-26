'use strict';

const dbg = require('../../autonomous/logger');

// High-frequency UI polling endpoints omitted from normal GET debug logs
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

function requestLogger(req, res, next) {
    const start = Date.now();
    const cleanPath = (req.originalUrl || req.url || '').split('?')[0];
    res.on('finish', () => {
        if (req.method === 'GET' && res.statusCode < 400 && (QUIET_GET_PATHS.has(cleanPath) || !cleanPath.startsWith('/api/'))) {
            return;
        }
        const ms = Date.now() - start;
        const line = `${req.method} ${cleanPath} → ${res.statusCode} (${ms}ms)`;
        if (res.statusCode >= 400) dbg.warn('HTTP', line);
        else dbg.log('HTTP', line);
    });
    next();
}

module.exports = { requestLogger, QUIET_GET_PATHS };
