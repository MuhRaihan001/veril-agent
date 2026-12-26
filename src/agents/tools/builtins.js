const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');
const memory = require('../../autonomous/memory');
const { isCommandBlocked, isProtectedPath } = require('../../autonomous/policy');
const { notify } = require('../../autonomous/notifier');
const { getActivitySnapshot } = require('../../autonomous/awareness');
const { registerEmailTools } = require('./email-tools');
const { registerWebTools } = require('./web-tools');
const { registerSkillTools } = require('./skill-tools');
const { registerAutonomousTools } = require('./autonomous-tools');
const { registerCalendarTools } = require('./calendar-tools');
const { registerDesktopTools } = require('./desktop-tools');
const { registerProjectTools } = require('./project-tools');
const { isDocumentFile, extractDocumentFromFile } = require('../utils/document-parser');
const { callWithFailover } = require('../utils/failover');

const IMAGE_MIME_BY_EXT = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
};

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

    // 2. Read File (supports plain text with line ranges + PDF, Word .docx, Excel .xlsx/.xls, PowerPoint .pptx)
    registry.register({
        name: 'read_file',
        description: 'Read contents of a local file. Automatically extracts text/tables from PDF (.pdf), Word (.docx), Excel (.xlsx/.xls/.ods), and PowerPoint (.pptx), as well as plain text/code files (supports optional 1-indexed startLine and endLine).',
        riskLevel: 'read',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                filePath: { type: 'string', description: 'Absolute or relative path to the file' },
                startLine: { type: 'number', description: 'Optional 1-indexed starting line number (inclusive)' },
                endLine: { type: 'number', description: 'Optional 1-indexed ending line number (inclusive)' },
            },
            required: ['filePath'],
        },
        handler: async ({ filePath, startLine, endLine }) => {
            const resolved = path.resolve(filePath);
            if (!fs.existsSync(resolved)) throw new Error(`File not found: ${resolved}`);
            const stat = fs.statSync(resolved);
            if (stat.isDirectory()) throw new Error(`Path is a directory, not a file: ${resolved}`);

            if (IMAGE_MIME_BY_EXT[path.extname(resolved).toLowerCase()]) {
                return {
                    path: resolved,
                    isImage: true,
                    hint: 'This is an image file. Call `inspect_image({ filePath, question })` to view and analyze it visually.',
                };
            }

            if (isDocumentFile(resolved)) {
                const doc = await extractDocumentFromFile(resolved);
                const lines = String(doc.text || '').split(/\r?\n/);
                const totalLines = lines.length;
                if (startLine !== undefined || endLine !== undefined) {
                    const start = Math.max(1, Math.floor(Number(startLine) || 1));
                    const end = Math.min(totalLines, Math.floor(Number(endLine) || totalLines));
                    if (start > end) throw new Error(`Invalid line range: startLine (${start}) > endLine (${end})`);
                    return { path: resolved, format: doc.format, meta: doc.meta, totalLines, startLine: start, endLine: end, content: truncate(lines.slice(start - 1, end).join('\n')) };
                }
                return { path: resolved, format: doc.format, meta: doc.meta, totalLines, content: truncate(doc.text) };
            }

            const raw = fs.readFileSync(resolved, 'utf8');
            const lines = raw.split(/\r?\n/);
            const totalLines = lines.length;
            if (startLine !== undefined || endLine !== undefined) {
                const start = Math.max(1, Math.floor(Number(startLine) || 1));
                const end = Math.min(totalLines, Math.floor(Number(endLine) || totalLines));
                if (start > end) throw new Error(`Invalid line range: startLine (${start}) > endLine (${end})`);
                const slice = lines.slice(start - 1, end).join('\n');
                return { path: resolved, totalLines, startLine: start, endLine: end, content: truncate(slice) };
            }
            return { path: resolved, totalLines, content: truncate(raw) };
        },
    });

    // 2b. Inspect Local Image (Multimodal Vision from CLI / Web / Telegram without upload)
    registry.register({
        name: 'inspect_image',
        description: 'Inspect and analyze a local image file (.png, .jpg, .jpeg, .webp, .gif) using the active vision-capable AI model. Use this whenever the user asks to read, describe, OCR, or debug an image or screenshot on disk.',
        riskLevel: 'read',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                filePath: { type: 'string', description: 'Absolute or relative path to the local image file' },
                question: { type: 'string', description: 'Optional specific question or instruction about the image' },
            },
            required: ['filePath'],
        },
        handler: async ({ filePath, question }) => {
            const resolved = path.resolve(filePath);
            if (!fs.existsSync(resolved)) throw new Error(`Image file not found: ${resolved}`);
            const stat = fs.statSync(resolved);
            if (stat.isDirectory()) throw new Error(`Path is a directory, not an image file: ${resolved}`);
            const maxBytes = 10 * 1024 * 1024;
            if (stat.size > maxBytes) throw new Error(`Image too large (${Math.round(stat.size / 1024 / 1024)} MB, max 10 MB).`);

            const ext = path.extname(resolved).toLowerCase();
            const mimeType = IMAGE_MIME_BY_EXT[ext];
            if (!mimeType) throw new Error(`Unsupported image format "${ext}". Supported: .png, .jpg, .jpeg, .webp, .gif`);

            const dataBase64 = fs.readFileSync(resolved).toString('base64');
            const prompt = String(question || '').trim()
                || 'Describe this image clearly and accurately. Transcribe any visible text, error messages, UI elements, or numbers.';

            const { result: analysis, provider, modelname } = await callWithFailover(({ model, modelname: mn }) =>
                model.generateResponse([
                    {
                        role: 'user',
                        content: prompt,
                        attachments: [{ name: path.basename(resolved), mimeType, dataBase64 }],
                    },
                ], mn)
            );

            return {
                path: resolved,
                mimeType,
                bytes: stat.size,
                provider,
                model: modelname,
                analysis: truncate(analysis),
            };
        },
    });

    // 3. Write File
    registry.register({
        name: 'write_file',
        description: 'Write or append text content to a local file. For modifying existing files, prefer `edit_file`.',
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

    // 3b. Edit File (targeted search-and-replace without rewriting the entire file)
    registry.register({
        name: 'edit_file',
        description: 'Apply a targeted search-and-replace edit to an existing local file without rewriting the whole file.',
        riskLevel: 'write',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                filePath: { type: 'string', description: 'Path to the existing file to edit' },
                target: { type: 'string', description: 'Exact existing text snippet to replace (must match whitespace)' },
                replacement: { type: 'string', description: 'Replacement text (use empty string to delete target)' },
                replaceAll: { type: 'boolean', description: 'Replace every occurrence if true; otherwise requires target to be unique (default false)' },
            },
            required: ['filePath', 'target', 'replacement'],
        },
        handler: ({ filePath, target, replacement, replaceAll = false }) => {
            const resolved = path.resolve(filePath);
            if (!fs.existsSync(resolved)) throw new Error(`File not found: ${resolved}`);
            if (!target || typeof target !== 'string') throw new Error('target must be a non-empty string.');
            const raw = fs.readFileSync(resolved, 'utf8');
            const occurrences = raw.split(target).length - 1;
            if (occurrences === 0) {
                throw new Error(`Target snippet not found in ${resolved}. Ensure exact whitespace and indentation match.`);
            }
            if (!replaceAll && occurrences > 1) {
                throw new Error(`Target snippet matched ${occurrences} times in ${resolved}. Include more surrounding context or set replaceAll=true.`);
            }
            const next = replaceAll ? raw.split(target).join(String(replacement ?? '')) : raw.replace(target, String(replacement ?? ''));
            fs.writeFileSync(resolved, next, 'utf8');
            return {
                path: resolved,
                replacements: replaceAll ? occurrences : 1,
                bytes: Buffer.byteLength(next, 'utf8'),
            };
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

    // 4b. Grep Search (fast recursive text/regex search across project files)
    const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', '.next', 'coverage', '.cache']);
    const BINARY_EXTS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.pdf', '.zip', '.gz', '.tar', '.exe', '.dll', '.woff', '.woff2', '.ttf', '.mp3', '.mp4', '.sqlite', '.db']);

    registry.register({
        name: 'grep_search',
        description: 'Search recursively for a text string or regex pattern across files in a directory, returning matching file paths, line numbers, and snippets.',
        riskLevel: 'read',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                pattern: { type: 'string', description: 'Text or regex pattern to search for' },
                dirPath: { type: 'string', description: 'Root directory to search (defaults to cwd)' },
                isRegex: { type: 'boolean', description: 'Treat pattern as a regular expression (default false)' },
                caseSensitive: { type: 'boolean', description: 'Case-sensitive search (default false)' },
                fileExt: { type: 'string', description: 'Optional file extension filter, e.g. ".js" or ".md"' },
                maxResults: { type: 'number', description: 'Max matching lines to return (default 50, max 200)' },
            },
            required: ['pattern'],
        },
        handler: ({ pattern, dirPath = '.', isRegex = false, caseSensitive = false, fileExt = '', maxResults = 50 }) => {
            if (!pattern || !String(pattern).trim()) throw new Error('pattern is required.');
            const root = path.resolve(dirPath);
            if (!fs.existsSync(root)) throw new Error(`Directory not found: ${root}`);
            const limit = Math.min(Math.max(Number(maxResults) || 50, 1), 200);
            const extFilter = fileExt ? (fileExt.startsWith('.') ? fileExt.toLowerCase() : `.${fileExt.toLowerCase()}`) : '';
            const flags = caseSensitive ? 'g' : 'gi';
            const regex = isRegex
                ? new RegExp(pattern, flags)
                : new RegExp(String(pattern).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), flags);

            const matches = [];
            let filesScanned = 0;

            function walk(currentDir, depth = 0) {
                if (depth > 12 || matches.length >= limit) return;
                let entries;
                try { entries = fs.readdirSync(currentDir, { withFileTypes: true }); } catch { return; }
                for (const entry of entries) {
                    if (matches.length >= limit) return;
                    const full = path.join(currentDir, entry.name);
                    if (entry.isDirectory()) {
                        if (!SKIP_DIRS.has(entry.name)) walk(full, depth + 1);
                        continue;
                    }
                    if (!entry.isFile()) continue;
                    if (isProtectedPath(full)) continue;
                    const ext = path.extname(entry.name).toLowerCase();
                    if (BINARY_EXTS.has(ext)) continue;
                    if (extFilter && ext !== extFilter) continue;
                    try {
                        const stat = fs.statSync(full);
                        if (stat.size > 1024 * 1024) continue; // skip >1MB files
                        const content = fs.readFileSync(full, 'utf8');
                        filesScanned++;
                        const lines = content.split(/\r?\n/);
                        for (let i = 0; i < lines.length; i++) {
                            regex.lastIndex = 0;
                            if (regex.test(lines[i])) {
                                matches.push({
                                    file: path.relative(root, full).replace(/\\/g, '/'),
                                    line: i + 1,
                                    text: lines[i].trim().slice(0, 240),
                                });
                                if (matches.length >= limit) return;
                            }
                        }
                    } catch { /* skip unreadable file */ }
                }
            }

            walk(root);
            return { root, pattern, filesScanned, count: matches.length, truncated: matches.length >= limit, matches };
        },
    });

    // 4c. Find Files (recursive filename/path search)
    registry.register({
        name: 'find_files',
        description: 'Find files recursively in a directory by name substring or extension (skips node_modules and .git).',
        riskLevel: 'read',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                query: { type: 'string', description: 'Optional case-insensitive substring or extension (e.g. "policy", ".js")' },
                dirPath: { type: 'string', description: 'Root directory to search (defaults to cwd)' },
                maxResults: { type: 'number', description: 'Max files to return (default 100, max 300)' },
            },
        },
        handler: ({ query = '', dirPath = '.', maxResults = 100 } = {}) => {
            const root = path.resolve(dirPath);
            if (!fs.existsSync(root)) throw new Error(`Directory not found: ${root}`);
            const limit = Math.min(Math.max(Number(maxResults) || 100, 1), 300);
            const q = String(query || '').trim().toLowerCase().replace(/^\*/, '');
            const files = [];

            function walk(currentDir, depth = 0) {
                if (depth > 12 || files.length >= limit) return;
                let entries;
                try { entries = fs.readdirSync(currentDir, { withFileTypes: true }); } catch { return; }
                for (const entry of entries) {
                    if (files.length >= limit) return;
                    const full = path.join(currentDir, entry.name);
                    if (entry.isDirectory()) {
                        if (!SKIP_DIRS.has(entry.name)) walk(full, depth + 1);
                        continue;
                    }
                    if (!entry.isFile()) continue;
                    const rel = path.relative(root, full).replace(/\\/g, '/');
                    if (!q || rel.toLowerCase().includes(q)) {
                        files.push(rel);
                    }
                }
            }

            walk(root);
            return { root, query, count: files.length, truncated: files.length >= limit, files };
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
