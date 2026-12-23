'use strict';

/**
 * Project Structure Intelligence Engine (Incremental & Multi-Stack).
 * - Respects `.gitignore` + dependency exclusions (`node_modules`, `.venv`, `vendor`, etc.).
 * - Strictly excludes sensitive files (`.env`, private keys, credentials, secrets).
 * - Uses file stat/hash fingerprints for incremental change detection.
 * - Supports cancellation via AbortSignal.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { readGitIdentity } = require('./registry');

const DEFAULT_EXCLUDED_DIRS = new Set([
    'node_modules', '.git', '.svn', '.hg', '.next', '.nuxt', '.svelte-kit',
    'dist', 'build', 'out', '.cache', '.turbo', 'coverage', '.venv', 'venv',
    '__pycache__', 'vendor', 'target', 'bin', 'obj', '.idea', '.vscode',
    'conversations', 'data',
]);

// Sensitive files that must NEVER be indexed or sent to AI providers
const SENSITIVE_FILE_PATTERNS = [
    /^\.env(\..+)?$/i,
    /\.pem$/i,
    /\.key$/i,
    /\.p12$/i,
    /\.pfx$/i,
    /^id_rsa(\.pub)?$/i,
    /^id_ed25519(\.pub)?$/i,
    /^\.han-secret\.key$/i,
    /credentials\.json$/i,
    /service[-_]?account.*\.json$/i,
    /^secrets?\.(json|ya?ml|toml|txt)$/i,
    /^config\.json$/i,
];

const EXT_TO_LANGUAGE = {
    '.js': 'JavaScript', '.mjs': 'JavaScript', '.cjs': 'JavaScript', '.jsx': 'JavaScript',
    '.ts': 'TypeScript', '.tsx': 'TypeScript',
    '.py': 'Python',
    '.go': 'Go',
    '.rs': 'Rust',
    '.php': 'PHP',
    '.java': 'Java',
    '.kt': 'Kotlin',
    '.cs': 'C#',
    '.rb': 'Ruby',
    '.dart': 'Dart',
    '.html': 'HTML', '.css': 'CSS', '.scss': 'SCSS',
    '.sql': 'SQL',
};

function isSensitiveFile(fileName) {
    const base = path.basename(String(fileName || ''));
    return SENSITIVE_FILE_PATTERNS.some(re => re.test(base));
}

function loadGitignoreMatchers(rootDir) {
    const p = path.join(rootDir, '.gitignore');
    if (!fs.existsSync(p)) return [];
    try {
        const lines = fs.readFileSync(p, 'utf8').split(/\r?\n/);
        return lines
            .map(l => l.trim())
            .filter(l => l && !l.startsWith('#') && !l.startsWith('!'))
            .map(pattern => {
                const dirOnly = pattern.endsWith('/');
                const clean = pattern.replace(/^\/+|\/+$/g, '');
                const escaped = clean.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
                return { dirOnly, re: new RegExp(`(^|/)${escaped}($|/)`, 'i') };
            });
    } catch {
        return [];
    }
}

function isIgnored(relPosix, isDir, gitignoreMatchers, extraExclusions = []) {
    const base = path.posix.basename(relPosix);
    if (isDir && DEFAULT_EXCLUDED_DIRS.has(base)) return true;
    if (!isDir && isSensitiveFile(base)) return true;
    for (const ex of extraExclusions) {
        if (base === ex || relPosix.startsWith(ex + '/')) return true;
    }
    for (const m of gitignoreMatchers) {
        if (m.dirOnly && !isDir) continue;
        if (m.re.test(relPosix)) return true;
    }
    return false;
}

function fingerprintFile(absPath, stat) {
    // Fast hybrid fingerprint: size + mtime + short hash for small files (< 128 KB)
    if (stat.size <= 131072) {
        try {
            const buf = fs.readFileSync(absPath);
            return crypto.createHash('sha1').update(buf).digest('hex').slice(0, 12);
        } catch { /* fallback */ }
    }
    return `${stat.size}:${Math.floor(stat.mtimeMs)}`;
}

function detectStackAndManifests(rootDir, files) {
    const fileSet = new Set(files.map(f => f.rel));
    let runtime = null;
    let packageManager = null;
    const frameworks = new Set();
    const entryPoints = [];
    const scripts = {};
    let dependencies = [];
    let devDependencies = [];

    // Node.js / JS / TS
    if (fileSet.has('package.json')) {
        runtime = 'Node.js';
        if (fileSet.has('pnpm-lock.yaml')) packageManager = 'pnpm';
        else if (fileSet.has('yarn.lock')) packageManager = 'yarn';
        else if (fileSet.has('bun.lockb') || fileSet.has('bun.lock')) packageManager = 'bun';
        else packageManager = 'npm';

        try {
            const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
            if (pkg.main) entryPoints.push(pkg.main);
            if (pkg.bin) {
                if (typeof pkg.bin === 'string') entryPoints.push(pkg.bin);
                else if (typeof pkg.bin === 'object') entryPoints.push(...Object.values(pkg.bin));
            }
            if (pkg.scripts && typeof pkg.scripts === 'object') Object.assign(scripts, pkg.scripts);
            dependencies = Object.keys(pkg.dependencies || {});
            devDependencies = Object.keys(pkg.devDependencies || {});
            const allDeps = new Set([...dependencies, ...devDependencies]);
            if (allDeps.has('express')) frameworks.add('Express');
            if (allDeps.has('next')) frameworks.add('Next.js');
            if (allDeps.has('react')) frameworks.add('React');
            if (allDeps.has('vue')) frameworks.add('Vue');
            if (allDeps.has('svelte')) frameworks.add('Svelte');
            if (allDeps.has('tailwindcss')) frameworks.add('Tailwind CSS');
            if (allDeps.has('@modelcontextprotocol/sdk')) frameworks.add('MCP SDK');
            if (allDeps.has('typescript')) frameworks.add('TypeScript');
        } catch { /* ignore malformed package.json */ }
    }

    // Python
    if (fileSet.has('pyproject.toml') || fileSet.has('requirements.txt')) {
        runtime = runtime || 'Python';
        packageManager = packageManager || (fileSet.has('poetry.lock') ? 'poetry' : (fileSet.has('uv.lock') ? 'uv' : 'pip'));
        if (fileSet.has('manage.py')) { frameworks.add('Django'); entryPoints.push('manage.py'); }
        if (fileSet.has('main.py')) entryPoints.push('main.py');
        if (fileSet.has('app.py')) entryPoints.push('app.py');
    }

    // Go
    if (fileSet.has('go.mod')) {
        runtime = runtime || 'Go';
        packageManager = packageManager || 'go modules';
        if (fileSet.has('main.go')) entryPoints.push('main.go');
    }

    // Rust
    if (fileSet.has('Cargo.toml')) {
        runtime = runtime || 'Rust';
        packageManager = packageManager || 'cargo';
        if (fileSet.has('src/main.rs')) entryPoints.push('src/main.rs');
    }

    // PHP
    if (fileSet.has('composer.json')) {
        runtime = runtime || 'PHP';
        packageManager = packageManager || 'composer';
        if (fileSet.has('artisan')) frameworks.add('Laravel');
    }

    // Static Web
    if (!runtime && fileSet.has('index.html')) {
        runtime = 'Browser / Static Web';
        entryPoints.push('index.html');
    }

    return {
        runtime,
        packageManager,
        frameworks: [...frameworks],
        entryPoints: [...new Set(entryPoints)],
        scripts,
        dependencies,
        devDependencies,
    };
}

/**
 * Analyze a project directory incrementally.
 */
function analyzeProjectStructure(rootDir, {
    previousHashes = {},
    maxDepth = 5,
    maxFiles = 800,
    exclude = [],
    signal = null,
} = {}) {
    const resolved = path.resolve(rootDir);
    if (!fs.existsSync(resolved)) {
        throw new Error(`Project directory not found: ${resolved}`);
    }

    const gitignore = loadGitignoreMatchers(resolved);
    const files = [];
    const topLevelDirs = [];
    const configFiles = [];
    const docFiles = [];
    const testFiles = [];
    const languageCounts = {};
    const newHashes = {};
    const addedFiles = [];
    const modifiedFiles = [];
    const skippedSensitive = [];

    function walk(dir, depth) {
        if (signal?.aborted) {
            const err = new Error('Project analysis cancelled');
            err.code = 'ABORTED';
            throw err;
        }
        if (depth > maxDepth || files.length >= maxFiles) return;
        let entries;
        try {
            entries = fs.readdirSync(dir, { withFileTypes: true });
        } catch {
            return;
        }

        for (const entry of entries) {
            if (signal?.aborted) {
                const err = new Error('Project analysis cancelled');
                err.code = 'ABORTED';
                throw err;
            }
            if (files.length >= maxFiles) return;

            const abs = path.join(dir, entry.name);
            const rel = path.relative(resolved, abs).replace(/\\/g, '/');

            if (entry.isFile() && isSensitiveFile(entry.name)) {
                skippedSensitive.push(rel);
                continue;
            }
            if (isIgnored(rel, entry.isDirectory(), gitignore, exclude)) {
                continue;
            }

            if (entry.isDirectory()) {
                if (depth === 0) topLevelDirs.push(entry.name);
                walk(abs, depth + 1);
            } else if (entry.isFile()) {
                let stat;
                try { stat = fs.statSync(abs); } catch { continue; }
                const hash = fingerprintFile(abs, stat);
                newHashes[rel] = hash;

                if (!previousHashes[rel]) addedFiles.push(rel);
                else if (previousHashes[rel] !== hash) modifiedFiles.push(rel);

                const ext = path.extname(entry.name).toLowerCase();
                if (EXT_TO_LANGUAGE[ext]) {
                    languageCounts[EXT_TO_LANGUAGE[ext]] = (languageCounts[EXT_TO_LANGUAGE[ext]] || 0) + 1;
                }
                if (/\.(md|rst|txt)$/i.test(entry.name) && (/readme|doc|guide|changelog|contributing/i.test(rel))) {
                    docFiles.push(rel);
                }
                if (/(^|\/)(test|tests|__tests__|spec|scripts\/verify-)/i.test(rel) || /\.(test|spec)\.[jt]sx?$/i.test(entry.name)) {
                    testFiles.push(rel);
                }
                if (/^(package\.json|tsconfig\.json|pyproject\.toml|requirements\.txt|Cargo\.toml|go\.mod|composer\.json|Dockerfile|docker-compose\.ya?ml|\.gitignore)$/i.test(entry.name)) {
                    configFiles.push(rel);
                }

                files.push({ rel, size: stat.size, mtimeMs: stat.mtimeMs, hash });
            }
        }
    }

    walk(resolved, 0);

    const removedFiles = Object.keys(previousHashes).filter(k => !newHashes[k]);
    const languages = Object.entries(languageCounts)
        .sort((a, b) => b[1] - a[1])
        .map(([lang]) => lang);

    const manifest = detectStackAndManifests(resolved, files);
    const git = readGitIdentity(resolved);

    const profile = {
        analyzedAt: new Date().toISOString(),
        runtime: manifest.runtime,
        languages,
        frameworks: manifest.frameworks,
        packageManager: manifest.packageManager,
        topLevelDirs: topLevelDirs.sort(),
        entryPoints: manifest.entryPoints,
        configFiles: configFiles.sort(),
        documentationFiles: docFiles.sort(),
        testFiles: testFiles.sort(),
        scripts: manifest.scripts,
        dependencyCount: manifest.dependencies.length,
        devDependencyCount: manifest.devDependencies.length,
        dependencies: manifest.dependencies.slice(0, 40),
        totalIndexedFiles: files.length,
        excludedSensitiveCount: skippedSensitive.length,
        git,
        changes: {
            incremental: Object.keys(previousHashes).length > 0,
            addedFiles: addedFiles.slice(0, 50),
            modifiedFiles: modifiedFiles.slice(0, 50),
            removedFiles: removedFiles.slice(0, 50),
            unchangedCount: Math.max(0, files.length - addedFiles.length - modifiedFiles.length),
        },
    };

    return { profile, fileHashes: newHashes, files };
}

module.exports = {
    analyzeProjectStructure,
    isSensitiveFile,
    DEFAULT_EXCLUDED_DIRS,
    SENSITIVE_FILE_PATTERNS,
};
