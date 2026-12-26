'use strict';

const { buildActiveWorkspaceContext } = require('../tools/project-tools');
const { projectIntelligence } = require('../../projects');

function getWorkspaceContext(cwd = process.cwd()) {
    return {
        workspacePrompt: buildActiveWorkspaceContext(cwd),
        projectPrompt: projectIntelligence.buildPromptContextForCwd(cwd),
    };
}

module.exports = { getWorkspaceContext };
