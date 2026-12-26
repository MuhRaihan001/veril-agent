'use strict';

const MAX_OUTPUT_CHARS = 12000;
function truncate(str, max = MAX_OUTPUT_CHARS) {
    const s = String(str ?? '');
    return s.length > max ? s.slice(0, max) + `\n... [truncated ${s.length - max} chars]` : s;
}

function registerDataTools(registry) {
    registry.register({
        name: 'http_fetch',
        description: 'Make an HTTP request to an external or local API endpoint.',
        riskLevel: 'read',
        resolveRiskLevel: (args) => {
            const method = String(args?.method || 'GET').toUpperCase();
            return ['GET', 'HEAD', 'OPTIONS'].includes(method) ? 'read' : 'write';
        },
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                url: { type: 'string', description: 'Target URL' },
                method: { type: 'string', description: 'HTTP method (GET, POST, PUT, DELETE)' },
                headers: { type: 'object', description: 'Optional HTTP headers' },
                body: { type: 'string', description: 'Optional request body (string or JSON string)' },
            },
            required: ['url'],
        },
        handler: async ({ url, method = 'GET', headers = {}, body }) => {
            const opts = { method: method.toUpperCase(), headers };
            if (body !== undefined && !['GET', 'HEAD'].includes(opts.method)) {
                opts.body = typeof body === 'string' ? body : JSON.stringify(body);
            }
            const res = await fetch(url, opts);
            const text = await res.text();
            return { status: res.status, ok: res.ok, body: truncate(text) };
        },
    });

    registry.register({
        name: 'query_database',
        description: 'Convert a natural language database request into parameterized MySQL queries and execute safe ones.',
        riskLevel: 'write',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                command: { type: 'string', description: 'Natural language database query or update request' },
                dryRun: { type: 'boolean', description: 'If true, only return generated SQL without executing' },
            },
            required: ['command'],
        },
        handler: async ({ command, dryRun = false }) => {
            const Instructor = require('../../utils/instructor');
            const database = require('../../utils/deploy-sql');
            const instructor = new Instructor({ confirmWrites: true });
            const { ready, needsConfirmation } = await instructor.buildQueries(command);

            if (dryRun) {
                return { dryRun: true, ready, needsConfirmation };
            }

            const results = [];
            for (const q of ready) {
                const rows = await database.query(q.sql, q.params);
                results.push({ sql: q.sql, rowCount: Array.isArray(rows) ? rows.length : 1, rows: Array.isArray(rows) ? rows.slice(0, 50) : rows });
            }
            return { executed: results, needsConfirmation };
        },
    });
}

module.exports = { registerDataTools };
