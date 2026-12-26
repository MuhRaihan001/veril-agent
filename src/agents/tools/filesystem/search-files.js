'use strict';

const fs = require('fs');
const path = require('path');
const { isProtectedPath } = require('../../../autonomous/policy');

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', '.next', 'coverage', '.cache']);
const BINARY_EXTS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.pdf', '.zip', '.gz', '.tar', '.exe', '.dll', '.woff', '.woff2', '.ttf', '.mp3', '.mp4', '.sqlite', '.db']);

function registerSearchFileTools(registry) {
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
                        if (stat.size > 1024 * 1024) continue;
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
}

module.exports = { registerSearchFileTools };
