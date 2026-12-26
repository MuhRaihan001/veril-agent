'use strict';

const memory = require('../../autonomous/memory');
const { buildAwarenessContext } = require('../../autonomous/awareness');
const { projectIntelligence } = require('../../projects');

function getMemoryContext({ goal = '', cwd = process.cwd(), limit = 8 } = {}) {
    const activeProject = projectIntelligence.registry.identifyByPath(cwd);
    return memory.getMemoryContextString(limit, {
        query: goal,
        projectId: activeProject ? activeProject.id : null,
    });
}

function getAwarenessContext({ sinceHours = 24, maxChars = 1600 } = {}) {
    return buildAwarenessContext({ sinceHours, maxChars });
}

module.exports = { getMemoryContext, getAwarenessContext };
