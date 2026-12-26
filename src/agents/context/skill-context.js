'use strict';

const { getSkillsContext, getSkillCatalogContext, getAutoActiveSkillsContext } = require('../utils/load-skills');

function getAgentSkillContext() {
    return {
        catalog: getSkillCatalogContext(),
        autoSkills: getAutoActiveSkillsContext(),
    };
}

async function getPlainChatSkillContext() {
    return getSkillsContext();
}

module.exports = {
    getAgentSkillContext,
    getPlainChatSkillContext,
};
