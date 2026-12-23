'use strict';

/**
 * Local Project Discovery & Recency Tool for Veril Autonomous.
 * Scans configured project roots (default: C:\Users\Raihan\Documents) to find
 * the user's most recently worked-on projects, latest edited file, tech stack,
 * Git branch/last commit, and whether the project is currently open in an editor.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { loadConfig } = require('../utils/config');
const { listOpenWindows } = require('./desktop-tools');

const DEFAULT_PROJECT_ROOTS = [
    path.join(os.homedir(), 'Documents'),
];

const IGNORE_DIRS = new Set([
    'node_modules', '.git', '.svn', '.hg', '.next', '.nuxt', '.svelte-kit',
    'dist', 'build', 'out', '.cache', '.turbo', 'coverage', '.venv', 'venv',
    '__pycache__', 'vendor', 'target', 'bin', 'obj', '.idea', '.vscode',
    'My Music', 'My Pictures', 'My Videos', 'Custom Office Templates',
    'PowerShell', 'WindowsPowerShell', 'IISExpress', 'Zoom',
]);

const PROJECT_MARKERS = [
    { file: '.git', tag: 'Git' },
    { file: 'package.json', tag: 'Node.js' },
    { file: 'pyproject.toml', tag: 'Python' },
    { file: 'requirements.txt', tag: 'Python' },
    { file: 'composer.json', tag: 'PHP' },
    { file: 'Cargo.toml', tag: 'Rust' },
    { file: 'go.mod', tag: 'Go' },
    { file: 'pom.xml', tag: 'Java' },
    { file: 'build.gradle', tag: 'Gradle' },
    { file: 'pubspec.yaml', tag: 'Flutter/Dart' },
    { file: 'index.html', tag: 'Web/HTML' },
    { file: 'Dockerfile', tag: 'Docker' },
];

function safeReaddir(dir) {
    try {
        return fs.readdirSync(dir, { withFileTypes: true });
    } catch {
        return [];
    }
}

function safeStat(p) {
    try {
        return fs.statSync(p);
    } catch {
        return null;
    }
}

function formatRelativeTime(ms) {
    const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
    if (diffSec < 60) return `${diffSec}s ago`;
    const min = Math.floor(diffSec / 60);
    if (min < 60) return `${min}m ago`;
    const hr = Math.floor(min / 60);
    if (hr < 24) return `${hr}h ago`;
    const days = Math.floor(hr / 24);
    if (days < 30) return `${days}d ago`;
    const months = Math.floor(days / 30);
    return `${months}mo ago`;
}

function detectProjectMarkers(dirPath, entries) {
    const names = new Set(entries.map(e => e.name));
    const tags = [];
    for (const m of PROJECT_MARKERS) {
        if (names.has(m.file) && !tags.includes(m.tag)) {
            tags.push(m.tag);
        }
    }
    if (entries.some(e => /\.(sln|csproj)$/i.test(e.name))) {
        tags.push('.NET');
    }
    return tags;
}

function readGitInfo(projectDir) {
    const gitDir = path.join(projectDir, '.git');
    if (!fs.existsSync(gitDir)) return null;
    try {
        let branch = null;
        const headPath = path.join(gitDir, 'HEAD');
        if (fs.existsSync(headPath)) {
            const head = fs.readFileSync(headPath, 'utf8').trim();
            const m = head.match(/^ref:\s+refs\/heads\/(.+)$/);
            branch = m ? m[1] : head.slice(0, 8);
        }

        let lastCommit = null;
        const logPath = path.join(gitDir, 'logs', 'HEAD');
        if (fs.existsSync(logPath)) {
            const lines = fs.readFileSync(logPath, 'utf8').trim().split(/\r?\n/).filter(Boolean);
            const last = lines[lines.length - 1] || '';
            const tabIdx = last.indexOf('\t');
            if (tabIdx !== -1) {
                lastCommit = last.slice(tabIdx + 1).trim().slice(0, 120);
            }
        }
        return { branch, ...(lastCommit ? { lastCommit } : {}) };
    } catch {
        return null;
    }
}

/**
 * Find the most recently modified file inside a project (shallow up to 3 levels,
 * skipping node_modules / .git / build outputs) for fast & accurate recency.
 */
function findLatestActivity(projectDir, maxDepth = 3, maxFiles = 400) {
    let latestMs = 0;
    let latestFile = null;
    let scanned = 0;

    const rootStat = safeStat(projectDir);
    if (rootStat) latestMs = rootStat.mtimeMs;

    function walk(currentDir, depth) {
        if (depth > maxDepth || scanned >= maxFiles) return;
        const entries = safeReaddir(currentDir);
        for (const entry of entries) {
            if (scanned >= maxFiles) return;
            if (IGNORE_DIRS.has(entry.name)) continue;
            if (entry.name.startsWith('.') && entry.name !== '.env.example') continue;

            const full = path.join(currentDir, entry.name);
            if (entry.isDirectory()) {
                walk(full, depth + 1);
            } else if (entry.isFile()) {
                scanned++;
                const st = safeStat(full);
                if (st && st.mtimeMs > latestMs) {
                    latestMs = st.mtimeMs;
                    latestFile = path.relative(projectDir, full).replace(/\\/g, '/');
                }
            }
        }
    }

    walk(projectDir, 0);
    return { latestMs, latestFile };
}

function discoverProjectsInRoot(rootDir, maxSearchDepth = 3) {
    const projects = [];
    const seen = new Set();

    function scan(dir, depth) {
        if (depth > maxSearchDepth) return;
        const entries = safeReaddir(dir);
        if (!entries.length) return;

        // Check if this directory itself is a project (skip rootDir itself)
        if (depth > 0) {
            const stack = detectProjectMarkers(dir, entries);
            if (stack.length > 0) {
                const hasGit = stack.includes('Git');
                // If this folder has no .git, check if it's actually a category folder (e.g. Documents\ai)
                // containing sub-projects with strong project markers (not just public/index.html).
                let isCategoryContainer = false;
                if (!hasGit && depth < maxSearchDepth) {
                    const STRUCTURAL_SUBDIRS = new Set(['public', 'src', 'app', 'static', 'assets', 'docs', 'views', 'templates', 'scripts', 'tests', 'test', 'lib']);
                    const STRONG_MARKERS = new Set(['Git', 'Node.js', 'Python', 'PHP', 'Rust', 'Go', 'Java', 'Gradle', 'Flutter/Dart', '.NET']);
                    const childDirs = entries.filter(e =>
                        e.isDirectory() &&
                        !IGNORE_DIRS.has(e.name) &&
                        !STRUCTURAL_SUBDIRS.has(e.name.toLowerCase()) &&
                        !e.name.startsWith('.')
                    );
                    const subProjectCount = childDirs.filter(sub => {
                        const subEntries = safeReaddir(path.join(dir, sub.name));
                        const subTags = detectProjectMarkers(path.join(dir, sub.name), subEntries);
                        return subTags.some(t => STRONG_MARKERS.has(t));
                    }).length;
                    if (subProjectCount >= 1) {
                        isCategoryContainer = true;
                    }
                }

                if (!isCategoryContainer) {
                    const resolved = path.resolve(dir);
                    if (!seen.has(resolved)) {
                        seen.add(resolved);
                        const { latestMs, latestFile } = findLatestActivity(resolved);
                        const git = readGitInfo(resolved);
                        projects.push({
                            name: path.basename(resolved),
                            path: resolved,
                            stack,
                            lastModifiedMs: latestMs,
                            lastModified: new Date(latestMs).toISOString(),
                            relativeTime: formatRelativeTime(latestMs),
                            ...(latestFile ? { latestFile } : {}),
                            ...(git ? { git } : {}),
                        });
                    }
                    // Don't recurse inside a detected project directory
                    return;
                }
            }
        }

        if (depth === maxSearchDepth) return;
        for (const entry of entries) {
            if (!entry.isDirectory()) continue;
            if (IGNORE_DIRS.has(entry.name) || entry.name.startsWith('.')) continue;
            scan(path.join(dir, entry.name), depth + 1);
        }
    }

    if (fs.existsSync(rootDir)) {
        scan(path.resolve(rootDir), 0);
    }
    return projects;
}

async function getRecentProjects({ roots = null, limit = 10, query = '', includeActiveWindows = true } = {}) {
    const cfg = loadConfig();
    const configuredRoots = Array.isArray(cfg.projectRoots) && cfg.projectRoots.length > 0
        ? cfg.projectRoots
        : DEFAULT_PROJECT_ROOTS;

    const searchRoots = Array.isArray(roots) && roots.length > 0
        ? roots
        : configuredRoots;

    let all = [];
    for (const r of searchRoots) {
        all.push(...discoverProjectsInRoot(r, 3));
    }

    // Deduplicate by resolved path
    const byPath = new Map();
    for (const p of all) {
        if (!byPath.has(p.path)) byPath.set(p.path, p);
    }
    let projects = [...byPath.values()];

    // Optional keyword filter
    const q = String(query || '').trim().toLowerCase();
    if (q) {
        projects = projects.filter(p =>
            p.name.toLowerCase().includes(q) ||
            p.path.toLowerCase().includes(q) ||
            p.stack.some(s => s.toLowerCase().includes(q))
        );
    }

    // Cross-check currently open windows on Windows
    let activeWindows = [];
    if (includeActiveWindows && process.platform === 'win32') {
        try {
            const winRes = await listOpenWindows();
            activeWindows = winRes.windows || [];
            for (const p of projects) {
                const nameLower = p.name.toLowerCase();
                const matchedWin = activeWindows.find(w =>
                    String(w.MainWindowTitle || '').toLowerCase().includes(nameLower)
                );
                if (matchedWin) {
                    p.openInWindow = `${matchedWin.ProcessName}: ${matchedWin.MainWindowTitle}`;
                }
            }
        } catch { /* non-fatal */ }
    }

    // Sort: most recently modified first
    projects.sort((a, b) => b.lastModifiedMs - a.lastModifiedMs);

    const max = Math.min(Math.max(Number(limit) || 10, 1), 30);
    const trimmed = projects.slice(0, max).map(({ lastModifiedMs, ...rest }) => rest);

    return {
        scannedRoots: searchRoots.map(r => path.resolve(r)),
        totalFound: projects.length,
        latestProject: trimmed[0] || null,
        projects: trimmed,
    };
}

function registerProjectTools(registry) {
    registry.register({
        name: 'get_recent_projects',
        description: 'Discover the user\'s most recently worked-on local coding/software projects (default root: C:\\Users\\Raihan\\Documents), including exact folder path, most recently edited file, tech stack, Git branch/last commit, and whether the project is currently open in an editor window. Use whenever the user asks about their latest/recent project or says "open/continue my last project".',
        riskLevel: 'read',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                limit: { type: 'number', description: 'Max number of recent projects to return (default 10, max 30)' },
                query: { type: 'string', description: 'Optional filter by project name, path, or stack (e.g. "react", "python", "han")' },
                roots: {
                    type: 'array',
                    items: { type: 'string' },
                    description: 'Optional override list of root folders to scan (defaults to C:\\Users\\Raihan\\Documents)',
                },
            },
        },
        handler: async (args = {}) => getRecentProjects(args),
    });
}

/**
 * Build a concise workspace snapshot for the directory where Veril was launched (process.cwd()).
 * Injected into the agent system prompt so Veril automatically knows and operates on
 * the current project folder just like Claude Code / Codex CLI.
 */
function buildActiveWorkspaceContext(cwd = process.cwd()) {
    try {
        const resolved = path.resolve(cwd);
        if (!fs.existsSync(resolved)) return '';

        const entries = safeReaddir(resolved);
        const stack = detectProjectMarkers(resolved, entries);
        const git = readGitInfo(resolved);

        const visible = entries
            .filter(e => !IGNORE_DIRS.has(e.name) && e.name !== '.git')
            .sort((a, b) => (a.isDirectory() === b.isDirectory() ? a.name.localeCompare(b.name) : (a.isDirectory() ? -1 : 1)))
            .slice(0, 35)
            .map(e => (e.isDirectory() ? `${e.name}/` : e.name));

        let pkgSummary = '';
        const pkgPath = path.join(resolved, 'package.json');
        if (fs.existsSync(pkgPath)) {
            try {
                const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
                const scripts = pkg.scripts ? Object.keys(pkg.scripts).slice(0, 8).join(', ') : '';
                pkgSummary = `package.json: ${pkg.name || path.basename(resolved)}${pkg.version ? '@' + pkg.version : ''}${scripts ? ` | scripts: ${scripts}` : ''}`;
            } catch { /* ignore */ }
        }

        const lines = [
            '## Active Local Workspace (Auto-Detected from CWD)',
            `- Working Directory: ${resolved}`,
            `- Project Name: ${path.basename(resolved)}`,
            ...(stack.length ? [`- Detected Stack: ${stack.join(', ')}`] : []),
            ...(git?.branch ? [`- Git Branch: ${git.branch}${git.lastCommit ? ` (last: ${git.lastCommit})` : ''}`] : []),
            ...(pkgSummary ? [`- ${pkgSummary}`] : []),
            `- Top-level entries: ${visible.length ? visible.join(', ') : '(empty directory)'}`,
            'All relative paths in `read_file`, `write_file`, `list_directory`, and `run_shell` automatically operate inside this Working Directory. Treat this folder as the user\'s active project automatically without asking for its path.',
        ];
        return lines.join('\n');
    } catch {
        return '';
    }
}

module.exports = { registerProjectTools, getRecentProjects, buildActiveWorkspaceContext };
