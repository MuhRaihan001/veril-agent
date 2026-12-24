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
const { projectIntelligence, MEMORY_CATEGORIES } = require('../../projects');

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

    registry.register({
        name: 'project_briefing',
        description: 'Generate a structured 7-section Project Briefing (overview, recent activity, progress, unfinished work/TODOs, known issues, architectural decisions, suggested next steps) for the current workspace, a specific projectId, or a natural-language project reference (e.g. "project from yesterday"). Reports ambiguity if multiple projects match.',
        riskLevel: 'read',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                projectId: { type: 'string', description: 'Optional registered project ID' },
                query: { type: 'string', description: 'Optional project name or recency phrase (e.g. "yesterday")' },
                workspacePath: { type: 'string', description: 'Optional workspace directory path (defaults to current CWD)' },
            },
        },
        handler: async ({ projectId = '', query = '', workspacePath = '' } = {}) => {
            if (projectId) {
                return projectIntelligence.getBriefing(projectId);
            }
            const ctx = projectIntelligence.resolveContext({ cwd: workspacePath || process.cwd(), query });
            if (ctx.ambiguous) {
                return {
                    ambiguous: true,
                    message: 'Multiple projects match. Ask the user to choose one of the candidates below.',
                    candidates: ctx.candidates.map(p => ({ id: p.id, name: p.name, path: p.path, lastAccessedAt: p.lastAccessedAt })),
                };
            }
            if (!ctx.resolved || !ctx.project) {
                // Auto-register & analyze current CWD if no query was given
                if (!query) {
                    const analyzed = projectIntelligence.analyzeProject(workspacePath || process.cwd());
                    return projectIntelligence.getBriefing(analyzed.project.id);
                }
                return { resolved: false, message: `No registered project matched "${query}".` };
            }
            return projectIntelligence.getBriefing(ctx.project.id);
        },
    });

    registry.register({
        name: 'project_analyze',
        description: 'Register (if needed) and incrementally analyze a project directory to update its structure profile, Git timeline, TODO/FIXME index, and evidence-based health report.',
        riskLevel: 'read',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                projectIdOrPath: { type: 'string', description: 'Project ID or absolute directory path (defaults to current CWD)' },
            },
        },
        handler: async ({ projectIdOrPath = '' } = {}) => {
            const target = projectIdOrPath || process.cwd();
            const res = projectIntelligence.analyzeProject(target);
            return {
                projectId: res.project.id,
                name: res.project.name,
                path: res.project.path,
                profile: res.profile,
                todoScan: res.todoScan,
                healthSummary: res.health.summary,
            };
        },
    });

    registry.register({
        name: 'project_memory_record',
        description: 'Record a project-specific memory or architectural decision (categories: FACT, DECISION, KNOWN_ISSUE, PROGRESS, PREFERENCE). Never store secrets; set confidence="inferred" for AI assumptions.',
        riskLevel: 'write',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                projectId: { type: 'string', description: 'Project ID (optional — auto-detects from current CWD if omitted)' },
                category: { type: 'string', description: 'FACT | DECISION | KNOWN_ISSUE | PROGRESS | PREFERENCE' },
                topic: { type: 'string', description: 'Short topic key (e.g. "database-choice", "auth-flow")' },
                content: { type: 'string', description: 'Clear statement of the fact, decision, issue, progress, or preference' },
                reasoning: { type: 'string', description: 'Optional reasoning (especially for DECISION)' },
                relatedFiles: { type: 'array', items: { type: 'string' }, description: 'Optional related file paths' },
                confidence: { type: 'string', description: 'confirmed | inferred (default: confirmed for user-stated, inferred for AI assumptions)' },
            },
            required: ['category', 'content'],
        },
        handler: async ({ projectId = '', category = MEMORY_CATEGORIES.FACT, topic = '', content, reasoning = '', relatedFiles = [], confidence = 'confirmed' }) => {
            let pid = projectId;
            if (!pid) {
                const reg = projectIntelligence.registerProject(process.cwd());
                pid = reg.project.id;
            }
            return projectIntelligence.memory.add({
                projectId: pid,
                category,
                topic,
                content,
                reasoning,
                relatedFiles,
                source: confidence === 'inferred' ? 'ai-inference' : 'agent',
                confidence,
            });
        },
    });

    registry.register({
        name: 'project_memory_recall',
        description: 'Search and retrieve project-specific facts, decisions, known issues, progress, and preferences.',
        riskLevel: 'read',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                projectId: { type: 'string', description: 'Project ID (optional — auto-detects from CWD)' },
                query: { type: 'string', description: 'Search keywords' },
                category: { type: 'string', description: 'Optional category filter: FACT | DECISION | KNOWN_ISSUE | PROGRESS | PREFERENCE' },
                limit: { type: 'number', description: 'Max entries to return (default 10)' },
            },
        },
        handler: async ({ projectId = '', query = '', category = null, limit = 10 } = {}) => {
            let pid = projectId;
            if (!pid) {
                const found = projectIntelligence.registry.identifyByPath(process.cwd());
                if (!found) return { count: 0, entries: [], message: 'Current directory is not a registered project yet.' };
                pid = found.id;
            }
            const entries = projectIntelligence.memory.recall(pid, query, { category, limit });
            return { projectId: pid, count: entries.length, entries };
        },
    });

    registry.register({
        name: 'morning_briefing',
        description: 'Generate a structured "Morning Briefing" per project showing: (1) What Changed (Git commits in last N hours, uncommitted files, timeline, completed tasks), (2) What is Pending (open TODOs, unfinished/scheduled tasks, known issues), and (3) Next Steps. Optionally send it to Discord/Telegram.',
        riskLevel: 'read',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                query: { type: 'string', description: 'Optional project name/path filter (omit for all projects)' },
                sinceHours: { type: 'number', description: 'Lookback window in hours (default 24)' },
                sendNotification: { type: 'boolean', description: 'Also send briefing to Discord/Telegram (default false)' },
            },
        },
        handler: async ({ query = '', sinceHours = 24, sendNotification = false } = {}) => {
            const { runMorningBriefing } = require('../../projects/morning-briefing');
            return await runMorningBriefing({
                query,
                sinceHours: Number(sinceHours) || 24,
                notifyChannels: Boolean(sendNotification),
            });
        },
    });

    registry.register({
        name: 'switch_workspace',
        description: 'Switch Veril\'s active working directory (workspace) mid-session to another local folder or project. Use whenever the user asks to switch/change/move workspace or work in a different folder or project. Accepts an absolute path, relative path, ~/... path, or a project name.',
        riskLevel: 'read',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                target: {
                    type: 'string',
                    description: 'Target directory path (e.g. "C:\\Users\\Raihan\\Documents\\my-app", "../other-project", "~/Documents/foo") or project name.',
                },
            },
            required: ['target'],
        },
        handler: async ({ target } = {}) => switchWorkspace(target),
    });

    registry.register({
        name: 'project_todos_and_health',
        description: 'Inspect discovered TODO/FIXME/HACK items and evidence-based Project Health (code, dependency, test, documentation, maintenance) for a project.',
        riskLevel: 'read',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                projectId: { type: 'string', description: 'Project ID (optional — auto-detects from CWD)' },
            },
        },
        handler: async ({ projectId = '' } = {}) => {
            let pid = projectId;
            if (!pid) {
                const analyzed = projectIntelligence.analyzeProject(process.cwd());
                pid = analyzed.project.id;
            }
            return {
                projectId: pid,
                openTodos: projectIntelligence.todos.list(pid, { status: 'OPEN', limit: 30 }),
                health: projectIntelligence.getHealth(pid),
            };
        },
    });
}

/**
 * Resolve a target directory path or project name and switch process.cwd() to it.
 */
function switchWorkspace(target) {
    const raw = String(target || '').trim();
    if (!raw) throw new Error('target directory path or project name is required.');

    const previousWorkspace = process.cwd();
    const expanded = raw.startsWith('~')
        ? path.join(os.homedir(), raw.slice(1).replace(/^[/\\]+/, ''))
        : raw;

    let resolved = path.resolve(previousWorkspace, expanded);

    // If not directly an existing directory, try matching by registered or recent project name
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
        const needle = raw.toLowerCase();
        let matchedPath = null;

        // 1. Check registered projects
        try {
            const regList = projectIntelligence.registry.list({ query: raw });
            const exact = regList.find(p => p.id.toLowerCase() === needle || p.name.toLowerCase() === needle);
            const candidate = exact || regList[0];
            if (candidate && candidate.path && fs.existsSync(candidate.path) && fs.statSync(candidate.path).isDirectory()) {
                matchedPath = candidate.path;
            }
        } catch { /* ignore */ }

        // 2. Check recent local projects under configured roots
        if (!matchedPath) {
            try {
                const { projects } = getRecentProjects({ limit: 40 });
                const exact = projects.find(p => p.name.toLowerCase() === needle);
                const partial = projects.find(p => p.name.toLowerCase().includes(needle));
                const candidate = exact || partial;
                if (candidate && candidate.path && fs.existsSync(candidate.path) && fs.statSync(candidate.path).isDirectory()) {
                    matchedPath = candidate.path;
                }
            } catch { /* ignore */ }
        }

        if (!matchedPath) {
            throw new Error(`Directory or project not found: "${raw}"`);
        }
        resolved = path.resolve(matchedPath);
    }

    process.chdir(resolved);

    const entries = safeReaddir(resolved);
    const stack = detectProjectMarkers(resolved, entries);
    const git = readGitInfo(resolved);
    const topLevelEntries = entries
        .filter(e => !IGNORE_DIRS.has(e.name) && e.name !== '.git')
        .sort((a, b) => (a.isDirectory() === b.isDirectory() ? a.name.localeCompare(b.name) : (a.isDirectory() ? -1 : 1)))
        .slice(0, 35)
        .map(e => (e.isDirectory() ? `${e.name}/` : e.name));

    return {
        ok: true,
        previousWorkspace,
        currentWorkspace: resolved,
        projectName: path.basename(resolved),
        stack,
        git,
        topLevelEntries,
    };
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
            'All relative paths in `read_file`, `write_file`, `list_directory`, and `run_shell` automatically operate inside this Working Directory. Treat this folder as the user\'s active project automatically without asking for its path. If the user asks to switch to or work in a different folder or project, call `switch_workspace({ target })` first so all subsequent actions operate there.',
        ];
        return lines.join('\n');
    } catch {
        return '';
    }
}

module.exports = { registerProjectTools, getRecentProjects, buildActiveWorkspaceContext, switchWorkspace };
