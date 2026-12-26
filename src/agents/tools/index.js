'use strict';

const { registerReadFileTools } = require('./filesystem/read-file');
const { registerWriteFileTool } = require('./filesystem/write-file');
const { registerEditFileTool } = require('./filesystem/edit-file');
const { registerSearchFileTools } = require('./filesystem/search-files');
const { registerShellTool } = require('./system/shell');
const { registerDataTools } = require('./system/data-tools');
const { registerMemoryAndAwarenessTools } = require('./system/memory-tools');

const { registerEmailTools } = require('./email-tools');
const { registerWebTools } = require('./web-tools');
const { registerSkillTools } = require('./skill-tools');
const { registerDesktopTools } = require('./desktop-tools');
const { registerProjectTools } = require('./project-tools');
const { registerAutonomousTools } = require('./autonomous-tools');
const { registerCalendarTools } = require('./calendar-tools');

/**
 * Central registration entry point for all Veril built-in tools.
 * Each domain module registers its own tools into the provided ToolRegistry.
 */
function registerBuiltinTools(registry) {
    // Filesystem
    registerReadFileTools(registry);
    registerWriteFileTool(registry);
    registerEditFileTool(registry);
    registerSearchFileTools(registry);

    // System, Data & Memory
    registerShellTool(registry);
    registerDataTools(registry);
    registerMemoryAndAwarenessTools(registry);

    // Domain Integrations
    registerEmailTools(registry);
    registerWebTools(registry);
    registerSkillTools(registry);
    registerDesktopTools(registry);
    registerProjectTools(registry);
    registerAutonomousTools(registry);
    registerCalendarTools(registry);
}

module.exports = { registerBuiltinTools };
