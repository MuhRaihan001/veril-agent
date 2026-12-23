'use strict';

/**
 * Strict, zero-dependency YAML frontmatter parser & validator for SKILL.md files.
 * Supports scalars, quoted strings, booleans, numbers, inline arrays ([a, b]),
 * and block lists (- item). Rejects malformed frontmatter cleanly.
 */

const SKILL_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

function parseScalar(raw) {
    const s = String(raw).trim();
    if (!s) return '';
    if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
        return s.slice(1, -1);
    }
    if (s === 'true') return true;
    if (s === 'false') return false;
    if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
    if (s.startsWith('[') && s.endsWith(']')) {
        const inner = s.slice(1, -1).trim();
        if (!inner) return [];
        return inner.split(',').map(part => parseScalar(part));
    }
    return s;
}

/**
 * Parse YAML frontmatter from SKILL.md text.
 * Returns { hasFrontmatter, meta, body, error }.
 */
function parseFrontmatter(rawText) {
    const text = String(rawText ?? '').replace(/^\uFEFF/, '');
    const lines = text.split(/\r?\n/);

    if (lines[0]?.trim() !== '---') {
        return { hasFrontmatter: false, meta: {}, body: text, error: null };
    }

    let endIdx = -1;
    for (let i = 1; i < lines.length; i++) {
        if (lines[i].trim() === '---') {
            endIdx = i;
            break;
        }
    }

    if (endIdx === -1) {
        return { hasFrontmatter: true, meta: {}, body: '', error: 'Malformed frontmatter: missing closing "---" delimiter.' };
    }

    const fmLines = lines.slice(1, endIdx);
    const meta = {};
    let currentArrayKey = null;

    for (let i = 0; i < fmLines.length; i++) {
        const rawLine = fmLines[i];
        const trimmed = rawLine.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;

        // Block list item: "  - value"
        const listMatch = rawLine.match(/^\s+-\s+(.*)$/);
        if (listMatch) {
            if (!currentArrayKey) {
                return { hasFrontmatter: true, meta: {}, body: '', error: `Malformed frontmatter at line ${i + 2}: list item without parent key.` };
            }
            if (!Array.isArray(meta[currentArrayKey])) meta[currentArrayKey] = [];
            meta[currentArrayKey].push(parseScalar(listMatch[1]));
            continue;
        }

        // Key: value pair
        const kvMatch = rawLine.match(/^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/);
        if (!kvMatch) {
            return { hasFrontmatter: true, meta: {}, body: '', error: `Malformed frontmatter at line ${i + 2}: "${trimmed}"` };
        }

        const key = kvMatch[1].trim();
        const valRaw = kvMatch[2].trim();

        if (valRaw === '') {
            meta[key] = [];
            currentArrayKey = key;
        } else {
            meta[key] = parseScalar(valRaw);
            currentArrayKey = null;
        }
    }

    const body = lines.slice(endIdx + 1).join('\n').trim();
    return { hasFrontmatter: true, meta, body, error: null };
}

/**
 * Validate parsed SKILL.md metadata against directory name and schema rules.
 */
function validateSkillMetadata({ meta, hasFrontmatter, parseError, dirName, isLegacy = false }) {
    const errors = [];
    const warnings = [];

    if (parseError) {
        errors.push(parseError);
        return { valid: false, errors, warnings };
    }

    if (!isLegacy) {
        if (!hasFrontmatter) {
            errors.push('SKILL.md must start with YAML frontmatter ("---").');
        }
        const name = String(meta.name || '').trim();
        const desc = String(meta.description || '').trim();

        if (!name) errors.push('Required frontmatter field "name" is missing.');
        else if (!SKILL_NAME_RE.test(name)) {
            errors.push(`Invalid skill name "${name}". Must match /^[a-z0-9][a-z0-9_-]{0,63}$/.`);
        }

        if (dirName && name && name !== dirName) {
            errors.push(`Directory name "${dirName}" does not match declared skill name "${name}".`);
        }

        if (!desc) errors.push('Required frontmatter field "description" is missing.');
        else if (desc.length < 5) warnings.push('Skill description is very short.');

        if (meta.tags !== undefined && !Array.isArray(meta.tags)) {
            errors.push('Frontmatter field "tags" must be a list.');
        }
    }

    return { valid: errors.length === 0, errors, warnings };
}

/** Synthesize metadata for legacy flat `skills/<name>.md` files without frontmatter. */
function buildLegacyMetadata(fileBaseName, content) {
    const lines = String(content || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    const firstNonHeading = lines.find(l => !l.startsWith('#') && !l.startsWith('---')) || '';
    const heading = lines.find(l => l.startsWith('# '))?.replace(/^#\s+/, '') || fileBaseName;
    const description = (firstNonHeading || `Legacy markdown skill: ${heading}`).slice(0, 180);

    return {
        name: fileBaseName.toLowerCase(),
        description,
        version: '0.0.0-legacy',
        author: 'legacy',
        tags: ['legacy'],
        allow_scripts: false,
    };
}

/** Render a SKILL.md file with valid YAML frontmatter. */
function buildSkillMarkdown({ name, description, version = '1.0.0', author = 'HAN User', tags = [], allowScripts = false, body = '' }) {
    const lines = [
        '---',
        `name: ${name}`,
        `description: ${String(description || '').replace(/\r?\n/g, ' ').trim()}`,
        `version: ${version}`,
        `author: ${author}`,
    ];
    const cleanTags = Array.isArray(tags) ? tags.map(t => String(t).trim()).filter(Boolean) : [];
    if (cleanTags.length) {
        lines.push('tags:');
        for (const t of cleanTags) lines.push(`  - ${t}`);
    }
    if (allowScripts) {
        lines.push('allow_scripts: true');
    }
    lines.push('---', '', body || `# ${name}\n\n## Instructions\n\nDescribe the workflow steps here.\n`);
    return lines.join('\n');
}

module.exports = {
    SKILL_NAME_RE,
    parseFrontmatter,
    validateSkillMetadata,
    buildLegacyMetadata,
    buildSkillMarkdown,
};
