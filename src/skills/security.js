'use strict';

/**
 * Security boundaries for HAN Agent Skills:
 *  - Strict path traversal & symlink escape prevention (fs.realpathSync verification)
 *  - Explicit opt-in script execution policy (disabled by default!)
 *  - Constrained child_process.execFile execution (no shell interpolation, minimal env, timeout, output cap)
 */
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { loadConfig } = require('../agents/utils/config');
const { writeAudit } = require('../autonomous/policy');

const ALLOWED_RESOURCE_DIRS = new Set(['references', 'assets', 'scripts']);
const ALLOWED_SCRIPT_EXTS = {
    '.js': process.execPath,
    '.mjs': process.execPath,
    '.cjs': process.execPath,
};
const MAX_SCRIPT_OUTPUT_BYTES = 16 * 1024;
const DEFAULT_SCRIPT_TIMEOUT_MS = 15000;

/**
 * Safely resolve a relative path strictly inside `skillRootDir`.
 * Blocks:
 *  - null bytes, empty paths, absolute paths, drive-letter paths
 *  - `..` traversal
 *  - symlinks pointing outside `skillRootDir` (checked via realpathSync)
 */
function resolveSafeSkillPath(skillRootDir, relPath, { requireExists = true, allowedTopDirs = null } = {}) {
    if (!skillRootDir || !fs.existsSync(skillRootDir)) {
        throw new Error('Skill directory does not exist.');
    }
    const raw = String(relPath || '').trim();
    if (!raw || raw.includes('\0')) {
        throw new Error('Invalid resource path.');
    }
    if (path.isAbsolute(raw) || /^[a-zA-Z]:/.test(raw) || raw.startsWith('\\\\')) {
        throw new Error(`Absolute paths are forbidden in skill resources: "${raw}"`);
    }

    const normalized = path.posix.normalize(raw.replace(/\\/g, '/'));
    if (normalized === '.' || normalized === '..' || normalized.startsWith('../') || normalized.includes('/../')) {
        throw new Error(`Path traversal detected: "${raw}"`);
    }

    if (allowedTopDirs) {
        const top = normalized.split('/')[0];
        if (!allowedTopDirs.has(top)) {
            throw new Error(`Resource must be inside one of [${Array.from(allowedTopDirs).join(', ')}], got "${normalized}"`);
        }
    }

    const realRoot = fs.realpathSync(skillRootDir);
    const candidate = path.resolve(realRoot, normalized);

    // Pre-existence lexical check
    const relFromRoot = path.relative(realRoot, candidate);
    if (!relFromRoot || relFromRoot.startsWith('..') || path.isAbsolute(relFromRoot)) {
        throw new Error(`Path escapes skill directory: "${raw}"`);
    }

    if (!fs.existsSync(candidate)) {
        if (requireExists) throw new Error(`Skill resource not found: "${normalized}"`);
        return { fullPath: candidate, relativePath: normalized };
    }

    // Realpath check defeats symbolic link escapes (including symlinks inside subdirectories)
    const realTarget = fs.realpathSync(candidate);
    const realRel = path.relative(realRoot, realTarget);
    if (!realRel || realRel.startsWith('..') || path.isAbsolute(realRel)) {
        throw new Error(`Symbolic link escapes skill directory: "${raw}"`);
    }

    return { fullPath: realTarget, relativePath: normalized };
}

/**
 * Check whether a skill is allowed to execute scripts.
 * Disabled by default: requires BOTH global config opt-in AND explicit skill metadata opt-in.
 */
function checkScriptPermission(skill, config = loadConfig()) {
    const globalAllowed = Boolean(config?.skills?.allowScripts);
    if (!globalAllowed) {
        return {
            allowed: false,
            reason: 'Skill script execution is disabled by default. Set "skills": { "allowScripts": true } in config.json to opt in.',
        };
    }

    if (!skill || skill.isLegacy) {
        return { allowed: false, reason: 'Legacy .md skills cannot execute scripts.' };
    }

    if (!skill.enabled) {
        return { allowed: false, reason: `Skill "${skill.name}" is disabled.` };
    }

    const skillOptIn = Boolean(skill.meta?.allow_scripts === true || skill.meta?.scripts_enabled === true);
    if (!skillOptIn) {
        return {
            allowed: false,
            reason: `Skill "${skill.name}" does not declare "allow_scripts: true" in SKILL.md frontmatter.`,
        };
    }

    return { allowed: true };
}

/**
 * Constrained script execution inside `skillDir/scripts/`:
 *  - No shell interpolation (`execFile` directly)
 *  - Only whitelisted script extensions (.js/.mjs/.cjs)
 *  - Minimal sanitized environment (no API keys or secrets leaked!)
 *  - Working directory pinned to skillDir
 *  - Strict timeout & output size cap
 */
function executeSkillScript({ skill, scriptPath, args = [], timeoutMs = DEFAULT_SCRIPT_TIMEOUT_MS, config = loadConfig() }) {
    const perm = checkScriptPermission(skill, config);
    if (!perm.allowed) {
        writeAudit({ event: 'skill_script_denied', skill: skill?.name, scriptPath, reason: perm.reason });
        return Promise.reject(new Error(perm.reason));
    }

    const { fullPath, relativePath } = resolveSafeSkillPath(skill.dirPath, scriptPath, {
        requireExists: true,
        allowedTopDirs: new Set(['scripts']),
    });

    const ext = path.extname(fullPath).toLowerCase();
    const runner = ALLOWED_SCRIPT_EXTS[ext];
    if (!runner) {
        throw new Error(`Unsupported script extension "${ext}". Allowed: ${Object.keys(ALLOWED_SCRIPT_EXTS).join(', ')}`);
    }

    const safeArgs = Array.isArray(args) ? args.map(a => String(a)).slice(0, 20) : [];
    const safeTimeout = Math.min(Math.max(Number(timeoutMs) || DEFAULT_SCRIPT_TIMEOUT_MS, 1000), 30000);

    // Strip all API keys / tokens from child env!
    const minimalEnv = {
        PATH: process.env.PATH || '',
        SYSTEMROOT: process.env.SYSTEMROOT || '',
        TEMP: process.env.TEMP || '',
        TMP: process.env.TMP || '',
        NODE_ENV: 'production',
        HAN_SKILL_NAME: skill.name,
    };

    const started = Date.now();
    return new Promise((resolve) => {
        execFile(
            runner,
            [fullPath, ...safeArgs],
            {
                cwd: skill.dirPath,
                env: minimalEnv,
                timeout: safeTimeout,
                maxBuffer: MAX_SCRIPT_OUTPUT_BYTES * 2,
                windowsHide: true,
            },
            (err, stdout, stderr) => {
                const durationMs = Date.now() - started;
                const trunc = s => {
                    const str = String(s || '');
                    return str.length > MAX_SCRIPT_OUTPUT_BYTES
                        ? str.slice(0, MAX_SCRIPT_OUTPUT_BYTES) + '\n…[truncated]'
                        : str;
                };
                const result = {
                    ok: !err,
                    skill: skill.name,
                    script: relativePath,
                    exitCode: err ? (typeof err.code === 'number' ? err.code : 1) : 0,
                    timedOut: Boolean(err?.killed),
                    durationMs,
                    stdout: trunc(stdout),
                    stderr: trunc(stderr),
                };
                writeAudit({
                    event: 'skill_script_executed',
                    skill: skill.name,
                    script: relativePath,
                    ok: result.ok,
                    exitCode: result.exitCode,
                    durationMs,
                });
                resolve(result);
            }
        );
    });
}

module.exports = {
    ALLOWED_RESOURCE_DIRS,
    resolveSafeSkillPath,
    checkScriptPermission,
    executeSkillScript,
};
