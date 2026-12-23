'use strict';

/**
 * Persistent Project Identity & Registry for Veril Project Intelligence.
 * - Stable project IDs independent of folder basename collisions.
 * - Detects moved project directories via Git remote / root-commit fingerprint.
 * - Atomic JSON persistence surviving daemon restarts.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DEFAULT_PROJECTS_DIR = path.join(__dirname, '../../data/projects');
const DEFAULT_REGISTRY_FILE = path.join(DEFAULT_PROJECTS_DIR, 'registry.json');

function atomicWriteJson(filePath, data) {
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
    try {
        fs.renameSync(tmp, filePath);
    } catch {
        fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
        try { fs.unlinkSync(tmp); } catch { /* ignore */ }
    }
}

function normalizeWorkspacePath(p) {
    const resolved = path.resolve(String(p || '').trim());
    return process.platform === 'win32' ? resolved.replace(/\//g, '\\') : resolved;
}

function canonicalPathKey(p) {
    const norm = normalizeWorkspacePath(p);
    return process.platform === 'win32' ? norm.toLowerCase() : norm;
}

function isSafeWorkspacePath(targetPath) {
    if (!targetPath || typeof targetPath !== 'string') return { ok: false, reason: 'Path is required' };
    if (targetPath.includes('\0')) return { ok: false, reason: 'Invalid null byte in path' };
    const resolved = normalizeWorkspacePath(targetPath);
    // Prevent registering filesystem root directly
    if (resolved === path.parse(resolved).root) {
        return { ok: false, reason: 'Cannot register filesystem root as a project' };
    }
    return { ok: true, resolved };
}

function readGitIdentity(workspacePath) {
    const gitDir = path.join(workspacePath, '.git');
    if (!fs.existsSync(gitDir)) {
        return { isRepo: false, branch: null, remote: null, lastCommit: null, fingerprint: null };
    }
    let branch = null;
    let remote = null;
    let lastCommit = null;
    let fingerprint = null;

    try {
        const headPath = path.join(gitDir, 'HEAD');
        if (fs.existsSync(headPath)) {
            const head = fs.readFileSync(headPath, 'utf8').trim();
            const m = head.match(/^ref:\s+refs\/heads\/(.+)$/);
            branch = m ? m[1] : head.slice(0, 12);
        }
        const cfgPath = path.join(gitDir, 'config');
        if (fs.existsSync(cfgPath)) {
            const cfg = fs.readFileSync(cfgPath, 'utf8');
            const m = cfg.match(/\[remote "origin"\][\s\S]*?url\s*=\s*(.+)/i);
            if (m) remote = m[1].trim();
        }
        const logPath = path.join(gitDir, 'logs', 'HEAD');
        if (fs.existsSync(logPath)) {
            const lines = fs.readFileSync(logPath, 'utf8').trim().split(/\r?\n/).filter(Boolean);
            if (lines.length > 0) {
                const firstParts = lines[0].split(/\s+/);
                // First commit hash in reflog serves as a stable repo fingerprint for move detection
                if (firstParts[1] && /^[0-9a-f]{7,40}$/i.test(firstParts[1])) {
                    fingerprint = firstParts[1];
                }
                const last = lines[lines.length - 1];
                const tab = last.indexOf('\t');
                if (tab !== -1) lastCommit = last.slice(tab + 1).trim().slice(0, 140);
            }
        }
    } catch { /* non-fatal */ }

    return { isRepo: true, branch, remote, lastCommit, fingerprint };
}

function makeProjectId(workspacePath, gitInfo) {
    const seed = gitInfo?.remote
        ? `remote:${gitInfo.remote}|path:${canonicalPathKey(workspacePath)}`
        : `path:${canonicalPathKey(workspacePath)}|${Date.now()}`;
    return 'prj_' + crypto.createHash('sha256').update(seed).digest('hex').slice(0, 10);
}

class ProjectRegistry {
    constructor(filePath = DEFAULT_REGISTRY_FILE) {
        this.filePath = path.resolve(filePath);
        this.projects = this._load();
    }

    _load() {
        if (!fs.existsSync(this.filePath)) return [];
        try {
            const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
            return Array.isArray(parsed) ? parsed : [];
        } catch {
            return [];
        }
    }

    _save() {
        atomicWriteJson(this.filePath, this.projects);
    }

    reload() {
        this.projects = this._load();
        return this.projects;
    }

    list({ query = '', status = '' } = {}) {
        let items = [...this.projects];
        if (status) {
            items = items.filter(p => p.status === status);
        }
        const q = String(query || '').trim().toLowerCase();
        if (q) {
            items = items.filter(p =>
                (p.name || '').toLowerCase().includes(q) ||
                (p.path || '').toLowerCase().includes(q) ||
                (p.description || '').toLowerCase().includes(q) ||
                (p.languages || []).some(l => l.toLowerCase().includes(q)) ||
                (p.frameworks || []).some(f => f.toLowerCase().includes(q))
            );
        }
        items.sort((a, b) => new Date(b.lastAccessedAt || b.createdAt).getTime() - new Date(a.lastAccessedAt || a.createdAt).getTime());
        return items;
    }

    get(id) {
        return this.projects.find(p => p.id === id) || null;
    }

    findByPath(targetPath) {
        const key = canonicalPathKey(targetPath);
        return this.projects.find(p => canonicalPathKey(p.path) === key) || null;
    }

    /**
     * Identify a project if `targetPath` is the project root OR a subdirectory inside it.
     * Prefers the deepest (most specific) matching project root.
     */
    identifyByPath(targetPath) {
        const key = canonicalPathKey(targetPath);
        const sep = process.platform === 'win32' ? '\\' : '/';
        const matches = this.projects.filter(p => {
            const pk = canonicalPathKey(p.path);
            return key === pk || key.startsWith(pk + sep);
        });
        if (!matches.length) return null;
        matches.sort((a, b) => b.path.length - a.path.length);
        return matches[0];
    }

    /**
     * Register a project directory (idempotent).
     * Automatically detects moved directories if Git remote/fingerprint matches a missing old path.
     */
    register(workspacePath, { name = '', description = '', manual = false } = {}) {
        const safe = isSafeWorkspacePath(workspacePath);
        if (!safe.ok) throw new Error(safe.reason);

        const resolved = safe.resolved;
        if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
            throw new Error(`Workspace directory does not exist: ${resolved}`);
        }

        const now = new Date().toISOString();
        const git = readGitIdentity(resolved);

        // 1. Exact path already registered -> update access & git info
        const exact = this.findByPath(resolved);
        if (exact) {
            exact.lastAccessedAt = now;
            exact.status = 'active';
            exact.git = { ...exact.git, ...git };
            if (name && name.trim()) exact.name = name.trim();
            if (description && description.trim()) exact.description = description.trim();
            this._save();
            return { project: exact, created: false, moved: false };
        }

        // 2. Move detection: check if an existing project's old path vanished AND matches Git remote/fingerprint
        const movedCandidate = this.projects.find(p => {
            if (fs.existsSync(p.path)) return false; // Old path still exists -> separate clone, not a move!
            if (git.fingerprint && p.git?.fingerprint && git.fingerprint === p.git.fingerprint) return true;
            if (git.remote && p.git?.remote && git.remote === p.git.remote) return true;
            return false;
        });

        if (movedCandidate) {
            const oldPath = movedCandidate.path;
            movedCandidate.previousPaths = [...new Set([...(movedCandidate.previousPaths || []), oldPath])];
            movedCandidate.path = resolved;
            movedCandidate.status = 'active';
            movedCandidate.lastAccessedAt = now;
            movedCandidate.git = { ...movedCandidate.git, ...git };
            if (name && name.trim()) movedCandidate.name = name.trim();
            if (description && description.trim()) movedCandidate.description = description.trim();
            this._save();
            return { project: movedCandidate, created: false, moved: true, previousPath: oldPath };
        }

        // 3. New unique project identity
        const project = {
            id: makeProjectId(resolved, git),
            name: (name && name.trim()) || path.basename(resolved),
            path: resolved,
            previousPaths: [],
            description: String(description || '').trim(),
            runtime: null,
            languages: [],
            frameworks: [],
            packageManager: null,
            git,
            status: 'active',
            manualRegistration: Boolean(manual),
            createdAt: now,
            lastAccessedAt: now,
            lastAnalyzedAt: null,
            profile: null,
            fileHashes: {},
            health: null,
            associatedTaskIds: [],
        };

        this.projects.unshift(project);
        this._save();
        return { project, created: true, moved: false };
    }

    update(id, patch = {}) {
        const p = this.get(id);
        if (!p) throw new Error(`Project not found: ${id}`);
        if (typeof patch.name === 'string' && patch.name.trim()) p.name = patch.name.trim();
        if (typeof patch.description === 'string') p.description = patch.description.trim();
        if (['active', 'archived', 'missing'].includes(patch.status)) p.status = patch.status;
        if (patch.profile !== undefined) p.profile = patch.profile;
        if (patch.health !== undefined) p.health = patch.health;
        if (patch.fileHashes !== undefined) p.fileHashes = patch.fileHashes;
        if (patch.runtime !== undefined) p.runtime = patch.runtime;
        if (Array.isArray(patch.languages)) p.languages = patch.languages;
        if (Array.isArray(patch.frameworks)) p.frameworks = patch.frameworks;
        if (patch.packageManager !== undefined) p.packageManager = patch.packageManager;
        if (patch.git && typeof patch.git === 'object') p.git = { ...p.git, ...patch.git };
        if (patch.lastAnalyzedAt !== undefined) p.lastAnalyzedAt = patch.lastAnalyzedAt;
        if (patch.taskId && !p.associatedTaskIds.includes(patch.taskId)) {
            p.associatedTaskIds.unshift(patch.taskId);
            p.associatedTaskIds = p.associatedTaskIds.slice(0, 100);
        }
        p.lastAccessedAt = new Date().toISOString();
        this._save();
        return p;
    }

    remove(id) {
        const before = this.projects.length;
        this.projects = this.projects.filter(p => p.id !== id);
        if (this.projects.length === before) return false;
        this._save();
        return true;
    }
}

module.exports = {
    ProjectRegistry,
    DEFAULT_PROJECTS_DIR,
    DEFAULT_REGISTRY_FILE,
    atomicWriteJson,
    normalizeWorkspacePath,
    canonicalPathKey,
    isSafeWorkspacePath,
    readGitIdentity,
};
