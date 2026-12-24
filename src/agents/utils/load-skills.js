'use strict';

/**
 * Backward-compatible facade over `src/skills/skill-service.js`.
 * Preserves existing exports used by `insturctor.js`, `agent.js`, `response.js`,
 * `introduction.js`, and `server.js` without duplicating skill logic.
 */
const { skillService } = require('../../skills/skill-service');

async function listSkillsWithState() {
    return skillService.listSkills();
}

function toggleSkill(name, desiredState = null) {
    return skillService.toggleSkill(name, desiredState);
}

/** Full concatenated content (kept for legacy non-tool callers like insturctor.js). */
async function getSkillsContext() {
    return skillService.getLegacyFullContext();
}

/** Level 1 Progressive Disclosure catalog (lightweight metadata only, used by loop.js). */
function getSkillCatalogContext() {
    return skillService.getSkillCatalogPrompt();
}

/** Auto-active root `skills/*.md` full instructions (always injected into loop.js). */
function getAutoActiveSkillsContext() {
    return skillService.getAutoActiveSkillsPrompt();
}

async function createNewSkill(name, content) {
    if (!name || !content) throw new Error('Skill name and content are required.');
    const created = skillService.createSkill({
        name,
        description: `Custom skill: ${name}`,
        body: content,
    });
    return created;
}

function invalidateCache(name = null) {
    skillService.invalidateCache(name);
}

module.exports = {
    getSkillsContext,
    getSkillCatalogContext,
    getAutoActiveSkillsContext,
    createNewSkill,
    invalidateCache,
    listSkillsWithState,
    toggleSkill,
    skillService,
};
