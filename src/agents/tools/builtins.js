const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');
const memory = require('../../autonomous/memory');
const { isCommandBlocked } = require('../../autonomous/policy');
const { notify } = require('../../autonomous/notifier');
const { getActivitySnapshot } = require('../../autonomous/awareness');
const { registerEmailTools } = require('./email-tools');
const { registerWebTools } = require('./web-tools');
const { registerSkillTools } = require('./skill-tools');
const { registerAutonomousTools } = require('./autonomous-tools');
const { registerCalendarTools } = require('./calendar-tools');
const { registerDesktopTools } = require('./desktop-tools');
const { registerProjectTools } = require('./project-tools');

const MAX_OUTPUT_CHARS = 12000;

function truncate(str, max = MAX_OUTPUT_CHARS) {
    const s = String(str ?? '');
    return s.length > max ? s.slice(0, max) + `\n... [truncated ${s.length - max} chars]` : s;
}

function registerBuiltinTools(registry) {
    // 1. Headless Shell Command (no interactive readline lock)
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

    // 2. Read File
    registry.register({
        name: 'read_file',
        description: 'Read text contents of a local file.',
        riskLevel: 'read',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                filePath: { type: 'string', description: 'Absolute or relative path to the file' },
            },
            required: ['filePath'],
        },
        handler: ({ filePath }) => {
            const resolved = path.resolve(filePath);
            if (!fs.existsSync(resolved)) throw new Error(`File not found: ${resolved}`);
            const stat = fs.statSync(resolved);
            if (stat.isDirectory()) throw new Error(`Path is a directory, not a file: ${resolved}`);
            return { path: resolved, content: truncate(fs.readFileSync(resolved, 'utf8')) };
        },
    });

    // 3. Write File
    registry.register({
        name: 'write_file',
        description: 'Write or append text content to a local file.',
        riskLevel: 'write',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                filePath: { type: 'string', description: 'Path to write to' },
                content: { type: 'string', description: 'Text content to write' },
                append: { type: 'boolean', description: 'Append instead of overwrite (default false)' },
            },
            required: ['filePath', 'content'],
        },
        handler: ({ filePath, content, append = false }) => {
            const resolved = path.resolve(filePath);
            fs.mkdirSync(path.dirname(resolved), { recursive: true });
            if (append) {
                fs.appendFileSync(resolved, String(content), 'utf8');
            } else {
                fs.writeFileSync(resolved, String(content), 'utf8');
            }
            return { path: resolved, bytes: Buffer.byteLength(String(content), 'utf8'), append };
        },
    });

    // 4. List Directory
    registry.register({
        name: 'list_directory',
        description: 'List files and subdirectories in a folder.',
        riskLevel: 'read',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                dirPath: { type: 'string', description: 'Directory path (defaults to cwd)' },
            },
        },
        handler: ({ dirPath = '.' } = {}) => {
            const resolved = path.resolve(dirPath);
            const entries = fs.readdirSync(resolved, { withFileTypes: true }).map(e => ({
                name: e.name,
                type: e.isDirectory() ? 'dir' : 'file',
            }));
            return { path: resolved, count: entries.length, entries: entries.slice(0, 200) };
        },
    });

    // 5. HTTP Fetch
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

    // 6. Database NLP-to-SQL (wraps existing Instructor + deploySQL)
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
            const Instructor = require('../utils/instructor');
            const database = require('../utils/deploy-sql');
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

    // 7. Long-Term Memory Save
    registry.register({
        name: 'memory_save',
        description: 'Persist an important fact, decision, user preference, or task outcome to long-term memory across sessions.',
        riskLevel: 'read',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                key: { type: 'string', description: 'Optional unique key for upsert (e.g. "daily_report_last_run")' },
                content: { type: 'string', description: 'Information to remember' },
                tags: { type: 'array', items: { type: 'string' }, description: 'Searchable tags' },
            },
            required: ['content'],
        },
        handler: ({ key, content, tags }, ctx) => memory.remember({ key, content, tags, source: ctx?.source || 'agent' }),
    });

    // 8. Long-Term Memory Search
    registry.register({
        name: 'memory_search',
        description: 'Search persistent long-term memory for past findings, preferences, or context.',
        riskLevel: 'read',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                query: { type: 'string', description: 'Keywords to search for (leave empty for most recent memories)' },
                limit: { type: 'number', description: 'Max entries to return (default 8)' },
            },
        },
        handler: ({ query = '', limit = 8 } = {}) => ({
            results: memory.recall(query, limit),
        }),
    });

    // 9. Send Notification
    registry.register({
        name: 'send_notification',
        description: 'Send a message, summary, or alert directly to the user via their already-configured Discord Webhook and/or Telegram Bot. No webhook URL or chat ID is required — just pass title and message.',
        riskLevel: 'read',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                title: { type: 'string', description: 'Short notification title' },
                message: { type: 'string', description: 'Notification body text to send to Discord/Telegram' },
                level: { type: 'string', description: 'info | warning | error | success' },
            },
            required: ['title', 'message'],
        },
        handler: async ({ title, message, level = 'info' }, ctx) => notify({
            title,
            message,
            level,
            // Explicit user requests in interactive chat should always deliver
            force: !ctx?.autonomous,
        }),
    });

    // 10. Gmail Read & Triage Tools
    registerEmailTools(registry);

    // 11. Web Search & Webpage Reader Tools
    registerWebTools(registry);

    // 12. Native Agent Skills Tools (Progressive Disclosure)
    registerSkillTools(registry);

    // 13. Windows Desktop & Application Control Tools
    registerDesktopTools(registry);

    // 14. Recent Local Projects Discovery Tool
    registerProjectTools(registry);

    // 11. Off-Session Self-Awareness Tool
    registry.register({
        name: 'get_recent_activity',
        description: 'Inspect HAN\'s own recent actions performed outside the chat session (autonomous tasks, triaged emails, pending approvals, sent notifications, and tool audit log).',
        riskLevel: 'read',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                category: { type: 'string', description: 'all | tasks | emails | approvals | notifications | audit (default: all)' },
                sinceHours: { type: 'number', description: 'Lookback window in hours (default: 24)' },
                limit: { type: 'number', description: 'Max entries per category (default: 15)' },
            },
        },
        handler: ({ category = 'all', sinceHours = 24, limit = 15 } = {}) => {
            return getActivitySnapshot({ category, sinceHours, limit: Math.min(Number(limit) || 15, 50) });
        },
    });

    // 16. Chat-accessible Autonomous Task & Future Scheduling Tools
    registerAutonomousTools(registry);

    // 17. Google Calendar OAuth Tools (daily schedule, list, create, update, delete, free/busy)
    registerCalendarTools(registry);
}

module.exports = { registerBuiltinTools };
