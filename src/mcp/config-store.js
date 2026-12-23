'use strict';

/**
 * Shared MCP server configuration store.
 * Used by BOTH the web UI (via server.js REST API) and the CLI (mcp-config.js / mcp-cli.js),
 * so validation, secret masking, and import rules are identical everywhere.
 */
const { loadConfig, saveConfig } = require('../agents/utils/config');

const NAME_RE = /^[a-zA-Z0-9_-]{1,40}$/;
const MASK = '••••';
const SECRET_KEY_RE = /(token|key|secret|password|passwd|auth|pat|credential|cookie)/i;
const VALID_TRANSPORTS = ['stdio', 'http', 'sse'];
const VALID_RISK = ['read', 'write', 'dangerous'];

// ─── helpers ────────────────────────────────────────────────────────────────

function maskValue(v) {
    const s = String(v ?? '');
    if (!s) return '';
    if (s.length <= 8) return MASK;
    return s.slice(0, 4) + MASK + s.slice(-4);
}

function isMasked(v) {
    return typeof v === 'string' && v.includes(MASK);
}

/** Split a command-line string into args, honoring "double" and 'single' quotes (Windows-path safe). */
function parseArgsString(str) {
    const out = [];
    const re = /"((?:\\"|[^"])*)"|'([^']*)'|(\S+)/g;
    let m;
    while ((m = re.exec(String(str || ''))) !== null) {
        if (m[1] !== undefined) out.push(m[1].replace(/\\"/g, '"'));
        else if (m[2] !== undefined) out.push(m[2]);
        else out.push(m[3]);
    }
    return out;
}

/** Accepts array, newline-separated string (one arg per line), or a single shell-like line. */
function normalizeArgs(input) {
    if (Array.isArray(input)) return input.map(String).filter(a => a.length > 0);
    const s = String(input ?? '').trim();
    if (!s) return [];
    if (s.includes('\n')) return s.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    return parseArgsString(s);
}

/** Accepts object or "KEY=VALUE" lines (also "Header: value" for headers). */
function normalizeKeyValues(input, { allowColon = false } = {}) {
    if (!input) return {};
    if (typeof input === 'object' && !Array.isArray(input)) {
        const out = {};
        for (const [k, v] of Object.entries(input)) {
            const key = String(k).trim();
            if (key) out[key] = String(v ?? '');
        }
        return out;
    }
    const out = {};
    for (const raw of String(input).split(/\r?\n/)) {
        const line = raw.trim();
        if (!line || line.startsWith('#')) continue;
        let idx = line.indexOf('=');
        if (allowColon) {
            const c = line.indexOf(':');
            if (c !== -1 && (idx === -1 || c < idx)) idx = c;
        }
        if (idx <= 0) throw new Error(`Invalid line "${line}". Use KEY=VALUE${allowColon ? ' or Header: value' : ''}.`);
        out[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
    }
    return out;
}

/** Keep the stored secret when the client sends back the masked placeholder. */
function mergeSecrets(next, existing = {}) {
    const out = {};
    for (const [k, v] of Object.entries(next)) {
        out[k] = isMasked(v) && existing[k] !== undefined ? existing[k] : v;
    }
    return out;
}

function detectTransport(cfg = {}) {
    const t = String(cfg.transport || cfg.type || '').toLowerCase();
    if (t === 'sse') return 'sse';
    if (t === 'http' || t === 'streamable-http' || t === 'streamablehttp') return 'http';
    if (t === 'stdio') return 'stdio';
    return cfg.url ? 'http' : 'stdio';
}

// ─── read ───────────────────────────────────────────────────────────────────

function getAllRaw() {
    const servers = loadConfig()['mcp-servers'];
    return servers && typeof servers === 'object' ? servers : {};
}

function getServerRaw(name) {
    return getAllRaw()[name] || null;
}

/** Safe view for UI/CLI display — secrets in env & headers are masked. */
function toPublic(name, cfg = {}) {
    const transport = detectTransport(cfg);
    const maskMap = (obj = {}) => Object.fromEntries(
        Object.entries(obj).map(([k, v]) => [k, SECRET_KEY_RE.test(k) ? maskValue(v) : String(v)])
    );
    return {
        name,
        enabled: cfg.enabled !== false,
        transport,
        command: cfg.command || '',
        args: Array.isArray(cfg.args) ? cfg.args : [],
        cwd: cfg.cwd || '',
        env: maskMap(cfg.env),
        url: cfg.url || '',
        headers: maskMap(cfg.headers),
        defaultRiskLevel: cfg.defaultRiskLevel || '',
        timeoutMs: cfg.timeoutMs || null,
        description: cfg.description || '',
        auth: cfg.auth && cfg.auth.type === 'oauth'
            ? {
                type: 'oauth',
                providerId: String(cfg.auth.providerId || '').toLowerCase(),
                accountId: String(cfg.auth.accountId || 'default'),
            }
            : null,
    };
}

function listServers() {
    return Object.entries(getAllRaw()).map(([name, cfg]) => toPublic(name, cfg));
}

// ─── validate ───────────────────────────────────────────────────────────────

/**
 * Validate & normalise user input into the on-disk config shape.
 * @param {object} input    raw payload (from web form, CLI wizard, or imported JSON)
 * @param {object} existing current stored config for this server (to keep masked secrets)
 */
function normalizeServer(input = {}, existing = {}) {
    const transport = detectTransport(input);
    if (!VALID_TRANSPORTS.includes(transport)) {
        throw new Error(`Transport must be one of: ${VALID_TRANSPORTS.join(', ')}`);
    }

    const out = { enabled: input.enabled !== false && input.enabled !== 'false' };
    if (input.description) out.description = String(input.description).slice(0, 200);

    if (transport === 'stdio') {
        const command = String(input.command || '').trim();
        if (!command) throw new Error('Command is required for stdio transport (e.g. "npx", "node", "uvx", "python").');
        out.command = command;
        out.args = normalizeArgs(input.args);
        const env = mergeSecrets(normalizeKeyValues(input.env), existing.env || {});
        if (Object.keys(env).length) out.env = env;
        if (input.cwd && String(input.cwd).trim()) out.cwd = String(input.cwd).trim();
    } else {
        const url = String(input.url || '').trim();
        if (!url) throw new Error('URL is required for http/sse transport.');
        let parsed;
        try { parsed = new URL(url); } catch { throw new Error(`Invalid URL: ${url}`); }
        if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('URL must start with http:// or https://');
        out.url = url;
        out.transport = transport;
        const headers = mergeSecrets(normalizeKeyValues(input.headers, { allowColon: true }), existing.headers || {});
        if (Object.keys(headers).length) out.headers = headers;
    }

    if (input.defaultRiskLevel) {
        const r = String(input.defaultRiskLevel).toLowerCase();
        if (!VALID_RISK.includes(r)) throw new Error(`defaultRiskLevel must be one of: ${VALID_RISK.join(', ')}`);
        out.defaultRiskLevel = r;
    }

    if (input.timeoutMs) {
        const t = Number(input.timeoutMs);
        if (!Number.isFinite(t) || t < 1000 || t > 300000) throw new Error('timeoutMs must be between 1000 and 300000.');
        out.timeoutMs = Math.floor(t);
    }

    if (input.auth && input.auth.type === 'oauth') {
        const providerId = String(input.auth.providerId || '').trim().toLowerCase();
        if (!providerId) throw new Error('OAuth auth requires auth.providerId.');
        const accountId = String(input.auth.accountId || 'default').trim() || 'default';
        out.auth = { type: 'oauth', providerId, accountId };
    } else if (input.auth === undefined && existing.auth?.type === 'oauth') {
        out.auth = existing.auth;
    }

    return out;
}

/** Deterministic MCP server name for an OAuth provider + account pair. */
function mcpServerNameForOAuth(providerId, accountId = 'default') {
    const p = String(providerId || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '-');
    const a = String(accountId || 'default').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '-');
    const raw = (!a || a === 'default') ? p : `${p}-${a}`;
    return raw.slice(0, 40);
}

function validateName(name) {
    const n = String(name || '').trim();
    if (!NAME_RE.test(n)) {
        throw new Error('Server name must be 1-40 chars: letters, numbers, "-" or "_".');
    }
    return n;
}

// ─── write ──────────────────────────────────────────────────────────────────

function writeAll(servers) {
    saveConfig({ 'mcp-servers': servers });
}

/**
 * Create or update a server.
 * @param {string} name                new name
 * @param {object} input               raw payload
 * @param {object} [opts]
 * @param {string} [opts.originalName] when renaming an existing server
 * @param {boolean} [opts.createOnly]  fail if the name already exists
 */
function upsertServer(name, input, { originalName = null, createOnly = false } = {}) {
    const finalName = validateName(name);
    const servers = { ...getAllRaw() };
    const sourceName = originalName && servers[originalName] ? originalName : finalName;
    const existing = servers[sourceName] || {};

    if (createOnly && servers[finalName]) throw new Error(`MCP server "${finalName}" already exists.`);
    if (originalName && originalName !== finalName && servers[finalName]) {
        throw new Error(`Cannot rename: "${finalName}" already exists.`);
    }

    const normalized = normalizeServer(input, existing);
    if (originalName && originalName !== finalName) delete servers[originalName];
    servers[finalName] = normalized;
    writeAll(servers);
    return { name: finalName, renamedFrom: originalName && originalName !== finalName ? originalName : null, config: normalized };
}

function removeServer(name) {
    const servers = { ...getAllRaw() };
    if (!servers[name]) return false;
    delete servers[name];
    writeAll(servers);
    return true;
}

function setEnabled(name, enabled) {
    const servers = { ...getAllRaw() };
    if (!servers[name]) throw new Error(`MCP server "${name}" not found.`);
    servers[name] = { ...servers[name], enabled: Boolean(enabled) };
    writeAll(servers);
    return servers[name];
}

/**
 * Import servers from JSON — supports Claude Desktop / Cursor / VS Code style:
 *   { "mcpServers": { ... } }, { "servers": { ... } }, { "mcp-servers": { ... } }, or a plain map.
 */
function importServers(jsonInput, { overwrite = false } = {}) {
    let data = jsonInput;
    if (typeof data === 'string') {
        try { data = JSON.parse(data); } catch (e) { throw new Error(`Invalid JSON: ${e.message}`); }
    }
    if (!data || typeof data !== 'object') throw new Error('Import payload must be a JSON object.');
    const map = data.mcpServers || data['mcp-servers'] || data.servers || data;

    const servers = { ...getAllRaw() };
    const added = [], updated = [], skipped = [], errors = [];

    for (const [rawName, cfg] of Object.entries(map)) {
        let name;
        try {
            name = validateName(String(rawName).replace(/[^a-zA-Z0-9_-]/g, '-'));
            if (servers[name] && !overwrite) { skipped.push(name); continue; }
            const normalized = normalizeServer(cfg || {}, servers[name] || {});
            (servers[name] ? updated : added).push(name);
            servers[name] = normalized;
        } catch (err) {
            errors.push({ name: name || rawName, error: err.message });
        }
    }

    writeAll(servers);
    return { added, updated, skipped, errors };
}

/** Export raw config (secrets included unless masked=true) in Claude-Desktop compatible shape. */
function exportServers({ masked = true } = {}) {
    const raw = getAllRaw();
    if (!masked) return { mcpServers: raw };
    const out = {};
    for (const [name, cfg] of Object.entries(raw)) {
        const p = toPublic(name, cfg);
        const entry = { ...cfg };
        if (cfg.env) entry.env = p.env;
        if (cfg.headers) entry.headers = p.headers;
        out[name] = entry;
    }
    return { mcpServers: out };
}

// ─── presets ────────────────────────────────────────────────────────────────

const PRESETS = [
    {
        id: 'filesystem', label: 'Filesystem (read/write local folders)',
        config: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem', 'C:\\Users\\Raihan\\Documents'] },
        hint: 'Edit the last arg to the folder(s) HAN may access.',
    },
    {
        id: 'memory', label: 'Memory (knowledge graph)',
        config: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-memory'] },
    },
    {
        id: 'sequential-thinking', label: 'Sequential Thinking',
        config: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-sequential-thinking'], defaultRiskLevel: 'read' },
    },
    {
        id: 'fetch', label: 'Fetch (web pages → markdown, needs uv)',
        config: { command: 'uvx', args: ['mcp-server-fetch'], defaultRiskLevel: 'read' },
    },
    {
        id: 'github', label: 'GitHub (needs Personal Access Token)',
        config: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-github'], env: { GITHUB_PERSONAL_ACCESS_TOKEN: '' } },
        hint: 'Fill GITHUB_PERSONAL_ACCESS_TOKEN.',
    },
    {
        id: 'playwright', label: 'Playwright (browser automation)',
        config: { command: 'npx', args: ['-y', '@playwright/mcp@latest'] },
    },
    {
        id: 'remote-http', label: 'Remote server (Streamable HTTP URL)',
        config: { transport: 'http', url: 'https://example.com/mcp', headers: { Authorization: 'Bearer ' } },
    },
];

module.exports = {
    MASK,
    PRESETS,
    VALID_TRANSPORTS,
    VALID_RISK,
    listServers,
    getServerRaw,
    getAllRaw,
    toPublic,
    normalizeServer,
    upsertServer,
    removeServer,
    setEnabled,
    importServers,
    exportServers,
    parseArgsString,
    normalizeArgs,
    normalizeKeyValues,
    detectTransport,
    validateName,
    mcpServerNameForOAuth,
};
