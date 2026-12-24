'use strict';

const { skillService: defaultSkillService } = require('../../skills/skill-service');

function registerSkillTools(registry, service = defaultSkillService) {
    registry.register({
        name: 'list_skills',
        description: 'List installed Agent Skills with their name, description, tags, enabled status, and available resource counts.',
        riskLevel: 'read',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                onlyEnabled: { type: 'boolean', description: 'If true (default), return only enabled and valid skills.' },
            },
        },
        handler: ({ onlyEnabled = true } = {}) => {
            const all = service.listSkills();
            const filtered = onlyEnabled ? all.filter(s => s.enabled && s.valid) : all;
            return {
                count: filtered.length,
                skills: filtered.map(s => ({
                    name: s.name,
                    description: s.description,
                    version: s.version,
                    tags: s.tags,
                    enabled: s.enabled,
                    valid: s.valid,
                    resourceCount: s.resourceCount,
                })),
            };
        },
    });

    registry.register({
        name: 'load_skill',
        description: 'Load the full SKILL.md instructions, metadata, and available resource file paths for an enabled skill. Call this when the user task matches a skill from the catalog.',
        riskLevel: 'read',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                name: { type: 'string', description: 'Exact skill name from the skill catalog (e.g. "code-review")' },
            },
            required: ['name'],
        },
        handler: ({ name }, ctx) => {
            const key = String(name || '').trim().toLowerCase();
            return service.loadSkill(name, {
                allowDisabled: Boolean(ctx?.loadedSkills?.has(key)),
                sessionLoadedSet: ctx?.loadedSkills || null,
            });
        },
    });

    registry.register({
        name: 'list_skill_resources',
        description: 'List supporting resource files (references, assets, scripts) inside a specific enabled skill directory.',
        riskLevel: 'read',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                name: { type: 'string', description: 'Skill name' },
            },
            required: ['name'],
        },
        handler: ({ name }, ctx) => service.listSkillResources(name, {
            allowDisabled: Boolean(ctx?.loadedSkills?.has(String(name || '').trim().toLowerCase())),
        }),
    });

    registry.register({
        name: 'read_skill_resource',
        description: 'Read a specific supporting resource file (e.g. "references/security-checklist.md" or "assets/report-template.md") inside an enabled skill directory.',
        riskLevel: 'read',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                name: { type: 'string', description: 'Skill name' },
                path: { type: 'string', description: 'Relative path inside the skill directory (must be under references/, assets/, or scripts/)' },
            },
            required: ['name', 'path'],
        },
        handler: ({ name, path: resourcePath }, ctx) => service.readSkillResource(name, resourcePath, {
            allowDisabled: Boolean(ctx?.loadedSkills?.has(String(name || '').trim().toLowerCase())),
        }),
    });

    registry.register({
        name: 'run_skill_script',
        description: 'Execute a script located inside an enabled skill\'s scripts/ directory. Disabled by default; requires global opt-in, skill frontmatter opt-in, and explicit human approval.',
        riskLevel: 'dangerous',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                name: { type: 'string', description: 'Skill name' },
                scriptPath: { type: 'string', description: 'Relative path under scripts/ (e.g. "scripts/analyze.js")' },
                args: { type: 'array', items: { type: 'string' }, description: 'Optional command-line arguments' },
            },
            required: ['name', 'scriptPath'],
        },
        handler: async ({ name, scriptPath, args = [] }) => {
            return service.runSkillScript(name, scriptPath, args);
        },
    });
}

module.exports = { registerSkillTools };
